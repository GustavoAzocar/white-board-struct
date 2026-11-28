use super::{atomic_write, header, message, AppHandle, File, InvokeBody, Manager, Path, PathBuf, Read, Request, Response, Result, MAX_FILE, PREFIX};
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{Cursor, ErrorKind};

#[derive(Serialize, Deserialize)]
pub(crate) struct DraftMeta {
    id: String,
    version: String,
    workspace: String,
    #[serde(flatten)]
    details: serde_json::Map<String, serde_json::Value>,
}

fn folder(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_local_data_dir().map_err(message)?.join("recovery-v1"))
}

fn valid_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().enumerate().all(|(n, b)| {
        if matches!(n, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() }
    })
}

fn draft_path(root: &Path, id: &str) -> Result<PathBuf> {
    if !valid_id(id) { return Err("Identificador de rascunho inválido.".into()); }
    Ok(root.join(format!("{id}.draft")))
}

// A length-prefixed JSON header and a .wbs payload are replaced as a single file.
fn read_meta(reader: &mut impl Read) -> Result<DraftMeta> {
    let mut len = [0; 4];
    reader.read_exact(&mut len).map_err(message)?;
    let length = u32::from_le_bytes(len);
    if length == 0 || u64::from(length) > PREFIX { return Err("Cabeçalho de rascunho inválido.".into()); }
    let mut bytes = vec![0; length as usize];
    reader.read_exact(&mut bytes).map_err(message)?;
    let meta: DraftMeta = serde_json::from_slice(&bytes).map_err(message)?;
    if !valid_id(&meta.id) || !valid_id(&meta.version) || meta.workspace.is_empty() {
        return Err("Identificação do rascunho inválida.".into());
    }
    Ok(meta)
}

fn current_version(path: &Path) -> Result<Option<String>> {
    match File::open(path) {
        Ok(mut file) => Ok(Some(read_meta(&mut file)?.version)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(message(e)),
    }
}

// The OS releases the lock on process exit, including after an interrupted write.
fn lock(root: &Path) -> Result<File> {
    fs::create_dir_all(root).map_err(message)?;
    let file = OpenOptions::new().read(true).write(true).create(true).truncate(false)
        .open(root.join("drafts.lock")).map_err(message)?;
    file.lock().map_err(message)?;
    Ok(file)
}

fn put(root: &Path, body: &[u8], expected: Option<&str>) -> Result<bool> {
    let mut input = Cursor::new(body);
    let meta = read_meta(&mut input)?;
    let size = body.len() as u64 - input.position();
    if size == 0 || size > MAX_FILE { return Err("Tamanho de rascunho inválido.".into()); }
    let path = draft_path(root, &meta.id)?;
    let _lock = lock(root)?;
    if current_version(&path)?.as_deref() != expected { return Ok(false); }
    atomic_write(&path, body, expected.is_some())?;
    Ok(true)
}

fn remove(root: &Path, id: &str, version: &str) -> Result<bool> {
    let path = draft_path(root, id)?;
    let _lock = lock(root)?;
    match current_version(&path)? {
        None => Ok(true),
        Some(v) if v == version => { fs::remove_file(path).map_err(message)?; Ok(true) }
        _ => Ok(false),
    }
}

fn list(root: &Path, workspace: &str) -> Result<Vec<DraftMeta>> {
    let items = match fs::read_dir(root) {
        Ok(items) => items,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(message(e)),
    };
    let mut drafts = Vec::new();
    for item in items {
        let item = item.map_err(message)?;
        let path = item.path();
        if path.extension().and_then(|e| e.to_str()) != Some("draft") || !item.file_type().map_err(message)?.is_file() { continue; }
        let mut file = match File::open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(message(e)),
        };
        let meta = read_meta(&mut file)?;
        if meta.workspace == workspace && path.file_stem().and_then(|e| e.to_str()) == Some(meta.id.as_str()) {
            drafts.push(meta);
        }
    }
    Ok(drafts)
}

fn read(root: &Path, id: &str, version: &str) -> Result<Vec<u8>> {
    let mut file = File::open(draft_path(root, id)?).map_err(message)?;
    let meta = read_meta(&mut file)?;
    if meta.id != id || meta.version != version { return Err("O rascunho mudou. Atualize a lista.".into()); }
    let mut bytes = Vec::new();
    file.take(MAX_FILE + 1).read_to_end(&mut bytes).map_err(message)?;
    if bytes.is_empty() || bytes.len() as u64 > MAX_FILE { return Err("Tamanho de rascunho inválido.".into()); }
    Ok(bytes)
}

#[tauri::command]
pub(crate) async fn list_drafts(app: AppHandle, workspace: String) -> Result<Vec<DraftMeta>> {
    list(&folder(&app)?, &workspace)
}

#[tauri::command]
pub(crate) async fn read_draft(app: AppHandle, id: String, version: String) -> Result<Response> {
    Ok(Response::new(read(&folder(&app)?, &id, &version)?))
}

#[tauri::command]
pub(crate) async fn write_draft(app: AppHandle, request: Request<'_>) -> Result<bool> {
    let expected = header(&request, "x-draft-previous")?;
    match request.body() {
        InvokeBody::Raw(bytes) => put(&folder(&app)?, bytes, (expected != "new").then_some(expected)),
        _ => Err("Pacote de recuperação inválido.".into()),
    }
}

#[tauri::command]
pub(crate) async fn remove_draft(app: AppHandle, id: String, version: String) -> Result<bool> {
    remove(&folder(&app)?, &id, &version)
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: &str = "11111111-1111-4111-8111-111111111111";
    const B: &str = "22222222-2222-4222-8222-222222222222";
    const V1: &str = "33333333-3333-4333-8333-333333333333";
    const V2: &str = "44444444-4444-4444-8444-444444444444";
    const PACKAGE: &[u8] = include_bytes!("../../tests/fixtures/whiteboardstruct-0.1.0.wbs");

    fn envelope(id: &str, version: &str, workspace: &str) -> Vec<u8> {
        let meta = serde_json::to_vec(&serde_json::json!({
            "id": id, "version": version, "workspace": workspace, "title": "Tração",
            "origin": "Turma A.wbs", "updatedAt": 123, "boardId": "aula",
            "entry": { "name": "Turma A.wbs", "revision": "base", "size": 10, "modified": 120 }
        })).unwrap();
        let mut bytes = (meta.len() as u32).to_le_bytes().to_vec();
        bytes.extend_from_slice(&meta);
        bytes.extend_from_slice(PACKAGE);
        bytes
    }

    #[test]
    fn reopens_portable_drafts_by_folder_without_changing_the_saved_file() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("app-data").join("recovery-v1");
        let saved = tmp.path().join("Turma A.wbs");
        fs::write(&saved, b"original").unwrap();
        assert!(list(&root, "pasta A").unwrap().is_empty());
        assert!(put(&root, &envelope(A, V1, "pasta A"), None).unwrap());
        assert!(put(&root, &envelope(B, V1, "pasta B"), None).unwrap());
        let rows = list(&root, "pasta A").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].details["entry"]["revision"], "base");
        assert_eq!(read(&root, &rows[0].id, &rows[0].version).unwrap(), PACKAGE);
        assert!(put(&root, &envelope(A, V2, "pasta A"), Some(V1)).unwrap());
        assert!(!remove(&root, A, V1).unwrap());
        assert!(read(&root, A, V1).is_err());
        assert!(remove(&root, A, V2).unwrap());
        assert_eq!(read(&root, B, V1).unwrap(), PACKAGE);
        assert_eq!(fs::read(saved).unwrap(), b"original");
    }

    #[test]
    fn invalid_or_stale_writes_leave_the_previous_durable_package_intact() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        assert!(put(root, &envelope(A, V1, "pasta"), None).unwrap());
        assert!(put(root, &[255; 8], Some(V1)).is_err());
        assert!(put(root, &envelope("../outro", V2, "pasta"), Some(V1)).is_err());
        assert!(!put(root, &envelope(A, V2, "pasta"), None).unwrap());
        assert_eq!(read(root, A, V1).unwrap(), PACKAGE);
        let invalid = root.join("arquivo");
        fs::write(&invalid, b"ocupado").unwrap();
        assert!(put(&invalid, &envelope(B, V2, "pasta"), None).is_err());
    }

    #[test]
    fn only_one_simultaneous_writer_can_replace_the_same_revision() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        assert!(put(root, &envelope(A, V1, "pasta"), None).unwrap());
        let gate = std::sync::Barrier::new(2);
        let write = |version: &str| {
            gate.wait();
            put(root, &envelope(A, version, "pasta"), Some(V1)).unwrap()
        };
        std::thread::scope(|scope| {
            let first = scope.spawn(|| write(V2));
            let second = write(B);
            assert_ne!(first.join().unwrap(), second);
        });
    }
}
