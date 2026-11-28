use super::{atomic_write_io, board_name, entry, entry_path, header, raw, Entry, Workspace, MAX_FILE, PREFIX};
use percent_encoding::percent_decode_str;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{ipc::{Request, Response}, State};

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", content = "message", rename_all = "lowercase")]
pub(crate) enum BoardError { Changed, Missing, Unavailable, Exists, Io(String) }
type Result<T> = std::result::Result<T, BoardError>;
impl From<String> for BoardError {
    fn from(message: String) -> Self { Self::Io(message) }
}
fn io_error(root: &Path, e: io::Error) -> BoardError {
    if matches!(e.kind(), ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem | ErrorKind::NotConnected)
        || fs::read_dir(root).is_err() { return BoardError::Unavailable; }
    if e.kind() == ErrorKind::NotFound { return BoardError::Missing; }
    BoardError::Io(e.to_string())
}
fn root_of(state: &Workspace, workspace: &str) -> Result<PathBuf> {
    state.folder(workspace).map(|g| g.root).map_err(|_| BoardError::Unavailable)
}
fn digest(bytes: &[u8]) -> String { format!("sha256:{:x}", Sha256::digest(bytes)) }

fn read_file(root: &Path, name: &str, prefix: bool) -> Result<(Entry, Vec<u8>)> {
    let path = entry_path(root, name)?;
    let file = File::open(path).map_err(|e| io_error(root, e))?;
    let m = file.metadata().map_err(|e| io_error(root, e))?;
    let mut info = entry(name.to_owned(), m)?;
    if !prefix && info.size > MAX_FILE { return Err(BoardError::Io("O arquivo excede 128 MiB.".into())); }
    let mut bytes = Vec::new();
    file.take(if prefix { PREFIX } else { MAX_FILE + 1 }).read_to_end(&mut bytes).map_err(|e| io_error(root, e))?;
    if bytes.len() as u64 > MAX_FILE { return Err(BoardError::Io("O arquivo excede 128 MiB.".into())); }
    if !prefix {
        info.revision = digest(&bytes);
        info.size = bytes.len() as u64;
    }
    Ok((info, bytes))
}

// Keep the lock on a stable file: saving a board replaces its inode. Two desktop
// processes must compare and replace under the same lock even on a removable drive.
fn save(root: &Path, name: &str, expected: &str, bytes: &[u8]) -> Result<Entry> {
    let path = board_name(root, name)?;
    let lock = OpenOptions::new().read(true).write(true).create(true).truncate(false)
        .open(root.join(".whiteboardstruct.lock")).map_err(|e| io_error(root, e))?;
    lock.lock().map_err(|e| io_error(root, e))?;
    match fs::symlink_metadata(&path) {
        Ok(_) if expected == "new" => return Err(BoardError::Exists),
        Ok(m) => {
            if !m.is_file() || m.len() > MAX_FILE { return Err(BoardError::Changed); }
            let revision = if expected.starts_with("sha256:") {
                let file = File::open(&path).map_err(|e| io_error(root, e))?;
                let mut hash = Sha256::new();
                let size = io::copy(&mut file.take(MAX_FILE + 1), &mut hash).map_err(|e| io_error(root, e))?;
                if size > MAX_FILE { return Err(BoardError::Changed); }
                format!("sha256:{:x}", hash.finalize())
            } else {
                // Drafts produced before WBS-04 carry a timestamp and a byte count.
                entry(name.to_owned(), m)?.revision
            };
            if revision != expected { return Err(BoardError::Changed); }
        }
        Err(e) if e.kind() == ErrorKind::NotFound && expected == "new" => {}
        Err(e) => return Err(io_error(root, e)),
    }
    atomic_write_io(&path, bytes, expected != "new").map_err(|e| {
        if e.kind() == ErrorKind::AlreadyExists { BoardError::Exists } else { io_error(root, e) }
    })?;
    Ok(Entry {
        name: name.to_owned(), size: bytes.len() as u64, revision: digest(bytes),
        modified: SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64,
    })
}

#[tauri::command]
pub(crate) async fn list_boards(state: State<'_, Workspace>, workspace: String) -> Result<Vec<Entry>> {
    let root = root_of(&state, &workspace)?;
    let mut entries = Vec::new();
    for item in fs::read_dir(&root).map_err(|e| io_error(&root, e))? {
        let item = item.map_err(|e| io_error(&root, e))?;
        let name = item.file_name().to_string_lossy().into_owned();
        if name.to_ascii_lowercase().ends_with(".wbs") && item.file_type().map_err(|e| io_error(&root, e))?.is_file() {
            entries.push(entry(name, item.metadata().map_err(|e| io_error(&root, e))?)?);
        }
    }
    Ok(entries)
}
#[tauri::command]
pub(crate) async fn read_board(state: State<'_, Workspace>, workspace: String, name: String, prefix: bool) -> Result<Response> {
    let (_, bytes) = read_file(&root_of(&state, &workspace)?, &name, prefix)?;
    Ok(Response::new(bytes))
}
#[tauri::command]
pub(crate) async fn load_board(state: State<'_, Workspace>, workspace: String, name: String) -> Result<Response> {
    let (entry, bytes) = read_file(&root_of(&state, &workspace)?, &name, false)?;
    let meta = serde_json::to_vec(&entry).map_err(|e| BoardError::Io(e.to_string()))?;
    let mut body = Vec::with_capacity(4 + meta.len() + bytes.len());
    body.extend_from_slice(&(meta.len() as u32).to_le_bytes());
    body.extend_from_slice(&meta);
    body.extend_from_slice(&bytes);
    Ok(Response::new(body))
}
#[tauri::command]
pub(crate) async fn write_board(state: State<'_, Workspace>, request: Request<'_>) -> Result<Entry> {
    let decode = |key| -> Result<String> {
        Ok(percent_decode_str(header(&request, key)?).decode_utf8().map_err(|e| BoardError::Io(e.to_string()))?.into_owned())
    };
    let root = root_of(&state, &decode("x-board-workspace")?)?;
    save(&root, &decode("x-board-name")?, header(&request, "x-board-revision")?, raw(&request)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_writer_missing_file_disconnected_folder_and_duplicate_copy_are_distinct() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let file = "Aula.wbs";
        let original = save(root, file, "new", b"base").unwrap();
        save(root, file, &original.revision, b"nova").unwrap();
        assert!(matches!(save(root, file, &original.revision, b"edicao B"), Err(BoardError::Changed)));
        assert!(matches!(save(root, file, "new", b"colisao"), Err(BoardError::Exists)));
        assert_eq!(read_file(root, file, false).unwrap().1, b"nova");
        fs::remove_file(root.join(file)).unwrap();
        assert!(matches!(save(root, file, &original.revision, b"edicao B"), Err(BoardError::Missing)));
        assert!(matches!(save(&root.join("pendrive"), file, "new", b"aula"), Err(BoardError::Unavailable)));
        assert!(!root.join("pendrive").exists());
    }

    #[test]
    fn concurrent_saves_accept_exactly_one_client_and_support_previous_revisions() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let name = "Aula.wbs";
        save(root, name, "new", b"aula 0").unwrap();
        let legacy = entry(name.into(), fs::metadata(root.join(name)).unwrap()).unwrap().revision;
        let revision = save(root, name, &legacy, b"aula 1").unwrap().revision;
        let gate = std::sync::Barrier::new(2);
        let write = |data: &[u8]| { gate.wait(); save(root, name, &revision, data) };
        std::thread::scope(|scope| {
            let first = scope.spawn(|| write(b"aula A"));
            let second = write(b"aula B");
            let a = first.join().unwrap();
            assert!(matches!((&a, &second), (Ok(_), Err(BoardError::Changed)) | (Err(BoardError::Changed), Ok(_))));
            assert_eq!(fs::read(root.join(name)).unwrap(), if a.is_ok() { b"aula A" } else { b"aula B" });
        });
    }
}
