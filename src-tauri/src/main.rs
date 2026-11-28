#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use percent_encoding::percent_decode_str;
use serde::Serialize;
use std::{
    fs::{self, File, Metadata},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};
use tauri::{ipc::{InvokeBody, Request, Response}, AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;
mod recovery;

const MAX_FILE: u64 = 128 * 1024 * 1024;
const PREFIX: u64 = 65536;
type Result<T> = std::result::Result<T, String>;
#[derive(Default)]
struct Workspace(Mutex<Option<PathBuf>>);

#[derive(Serialize)]
struct Options { default: String, recent: Option<PathBuf> }
#[derive(Serialize)]
struct ActiveFolder { label: String, id: String }
#[derive(Serialize)]
struct Entry { name: String, modified: u64, size: u64, revision: String }

fn message(e: impl std::fmt::Display) -> String { e.to_string() }
fn settings(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_config_dir().map_err(message)?.join("workspace.json"))
}
fn default_folder(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().document_dir().or_else(|_| app.path().home_dir()).map_err(message)?.join("WhiteboardStruct"))
}
fn recent_folder(app: &AppHandle) -> Option<PathBuf> {
    fs::read(settings(app).ok()?).ok().and_then(|b| serde_json::from_slice::<PathBuf>(&b).ok()).filter(|p| p.is_absolute())
}
#[tauri::command]
fn workspace_options(app: AppHandle) -> Result<Options> {
    Ok(Options { default: default_folder(&app)?.display().to_string(), recent: recent_folder(&app) })
}
fn atomic_write(path: &Path, bytes: &[u8], replace: bool) -> Result<()> {
    let parent = path.parent().ok_or("Diretório inválido.")?;
    let mut temp = NamedTempFile::new_in(parent).map_err(message)?;
    temp.write_all(bytes).map_err(message)?;
    temp.as_file().sync_all().map_err(message)?;
    if replace { temp.persist(path) } else { temp.persist_noclobber(path) }.map_err(message)?;
    Ok(())
}
#[tauri::command]
async fn open_workspace(app: AppHandle, state: State<'_, Workspace>, mode: String) -> Result<Option<ActiveFolder>> {
    let dir = match mode.as_str() {
        "default" => {
            let p = default_folder(&app)?;
            fs::create_dir_all(&p).map_err(message)?;
            p
        }
        "recent" => recent_folder(&app).ok_or("A pasta anterior está indisponível.")?,
        "choose" => match app.dialog().file().set_title("Escolher pasta de quadros").blocking_pick_folder() {
            Some(p) => p.into_path().map_err(message)?,
            None => return Ok(None),
        },
        _ => return Err("Escolha de pasta inválida.".into()),
    };
    let root = fs::canonicalize(&dir).map_err(message)?;
    fs::read_dir(&root).map_err(message)?;
    let config = settings(&app)?;
    fs::create_dir_all(config.parent().ok_or("Configuração inválida.")?).map_err(message)?;
    atomic_write(&config, &serde_json::to_vec(&dir).map_err(message)?, true)?;
    let folder = ActiveFolder { label: dir.display().to_string(), id: root.display().to_string() };
    *state.0.lock().map_err(message)? = Some(root);
    Ok(Some(folder))
}
fn entry_path(root: &Path, name: &str) -> Result<PathBuf> {
    let p = Path::new(name);
    if !matches!((p.components().next(), p.components().nth(1)), (Some(Component::Normal(_)), None))
        || name.contains(['/', '\\', ':']) || !name.to_ascii_lowercase().ends_with(".wbs") {
        return Err("Nome de arquivo inválido.".into());
    }
    let path = root.join(name);
    if let Ok(m) = fs::symlink_metadata(&path) {
        if !m.is_file() { return Err("O item precisa ser um arquivo regular.".into()); }
    }
    Ok(path)
}
fn entry(name: String, m: Metadata) -> Result<Entry> {
    let time = m.modified().map_err(message)?.duration_since(UNIX_EPOCH).unwrap_or_default();
    Ok(Entry { name, size: m.len(), modified: time.as_millis() as u64, revision: format!("{}-{}", time.as_nanos(), m.len()) })
}
fn with_root<T>(state: &Workspace, f: impl FnOnce(&Path) -> Result<T>) -> Result<T> {
    let guard = state.0.lock().map_err(message)?;
    f(guard.as_deref().ok_or("Escolha uma pasta para os quadros.")?)
}
#[tauri::command]
async fn list_boards(state: State<'_, Workspace>) -> Result<Vec<Entry>> {
    with_root(&state, |root| {
        let mut entries = Vec::new();
        for item in fs::read_dir(root).map_err(message)? {
            let item = item.map_err(message)?;
            let name = item.file_name().to_string_lossy().into_owned();
            if name.to_ascii_lowercase().ends_with(".wbs") && item.file_type().map_err(message)?.is_file() {
                entries.push(entry(name, item.metadata().map_err(message)?)?);
            }
        }
        Ok(entries)
    })
}
#[tauri::command]
async fn read_board(state: State<'_, Workspace>, name: String, prefix: bool) -> Result<Response> {
    with_root(&state, |root| {
        let f = File::open(entry_path(root, &name)?).map_err(message)?;
        if !prefix && f.metadata().map_err(message)?.len() > MAX_FILE { return Err("O arquivo excede 128 MiB.".into()); }
        let mut bytes = Vec::new();
        f.take(if prefix { PREFIX } else { MAX_FILE + 1 }).read_to_end(&mut bytes).map_err(message)?;
        if bytes.len() as u64 > MAX_FILE { return Err("O arquivo excede 128 MiB.".into()); }
        Ok(Response::new(bytes))
    })
}
fn raw<'a>(request: &'a Request<'_>) -> Result<&'a [u8]> {
    match request.body() {
        InvokeBody::Raw(bytes) if bytes.len() as u64 <= MAX_FILE => Ok(bytes),
        _ => Err("Pacote inválido ou maior que 128 MiB.".into()),
    }
}
fn header<'a>(request: &'a Request<'_>, key: &str) -> Result<&'a str> {
    request.headers().get(key).ok_or("Cabeçalho ausente.")?.to_str().map_err(message)
}
#[tauri::command]
async fn write_board(state: State<'_, Workspace>, request: Request<'_>) -> Result<Entry> {
    let name = percent_decode_str(header(&request, "x-board-name")?).decode_utf8().map_err(message)?.into_owned();
    let expected = header(&request, "x-board-revision")?;
    let bytes = raw(&request)?;
    with_root(&state, |root| {
        let path = entry_path(root, &name)?;
        if expected != "new" {
            let m = fs::metadata(&path).map_err(|_| "O arquivo foi movido. Exporte uma cópia do quadro.")?;
            if entry(name.clone(), m)?.revision != expected {
                return Err("O arquivo mudou no disco. Exporte uma cópia para preservar suas alterações.".into());
            }
        }
        atomic_write(&path, bytes, expected != "new")?;
        entry(name, fs::metadata(&path).map_err(message)?)
    })
}
#[tauri::command]
async fn export_board(app: AppHandle, request: Request<'_>) -> Result<bool> {
    let name = percent_decode_str(header(&request, "x-board-name")?).decode_utf8().map_err(message)?;
    let bytes = raw(&request)?;
    let choice = app.dialog().file().set_title("Exportar quadro").set_file_name(name.as_ref())
        .add_filter("Quadro WhiteboardStruct", &["wbs"]).blocking_save_file();
    if let Some(choice) = choice {
        let mut path = choice.into_path().map_err(message)?;
        let has_extension = path.extension().is_some_and(|s| s.eq_ignore_ascii_case("wbs"));
        if !has_extension { path.set_extension("wbs"); }
        // The dialog only confirmed replacement of the exact selected filename.
        let replace = has_extension && path.exists();
        atomic_write(&path, bytes, replace)?;
        return Ok(true);
    }
    Ok(false)
}
fn main() {
    tauri::Builder::default().manage(Workspace::default()).plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![workspace_options, open_workspace, list_boards, read_board, write_board, export_board,
            recovery::list_drafts, recovery::read_draft, recovery::write_draft, recovery::remove_draft])
        .run(tauri::generate_context!()).expect("Falha ao iniciar WhiteboardStruct");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_replaces_and_protects_existing_packages() {
        let dir = tempfile::tempdir().unwrap();
        let path = entry_path(dir.path(), "Aula ção.wbs").unwrap();
        atomic_write(&path, b"primeira", false).unwrap();
        assert!(atomic_write(&path, b"conflito", false).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"primeira");
        atomic_write(&path, b"segunda", true).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"segunda");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn only_regular_board_files_can_be_addressed_in_the_active_folder() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["../externo.wbs", "/externo.wbs", "sub/p.wbs", "sub\\p.wbs", "a.txt"] {
            assert!(entry_path(dir.path(), name).is_err());
        }
        fs::create_dir(dir.path().join("pasta.wbs")).unwrap();
        assert!(entry_path(dir.path(), "pasta.wbs").is_err());
        #[cfg(unix)]
        {
            let target = dir.path().join("outro.wbs");
            fs::write(&target, b"dados").unwrap();
            std::os::unix::fs::symlink(&target, dir.path().join("link.wbs")).unwrap();
            assert!(entry_path(dir.path(), "link.wbs").is_err());
        }
    }
}
