use crate::{board_name, message, Result, Workspace, MAX_FILE};
use serde::Serialize;
use std::collections::VecDeque;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{ipc::Response, AppHandle, Emitter, Manager, State, WebviewWindow, WebviewWindowBuilder};

const EVENT: &str = "wbs-file-open";

#[derive(Default)]
pub(crate) struct Inbox(Mutex<Queue>);

#[derive(Default)]
struct Queue {
    serial: u64,
    focused: String,
    files: VecDeque<Request>,
}

struct Request { id: u64, window: String, path: PathBuf }

impl Queue {
    fn enqueue(&mut self, window: &str, paths: impl IntoIterator<Item = PathBuf>) {
        for path in paths {
            self.serial += 1;
            self.files.push_back(Request { id: self.serial, window: window.into(), path });
        }
    }

    fn next(&self, window: &str) -> Option<&Request> {
        self.files.iter().find(|r| r.window == window)
    }

    fn finish(&mut self, window: &str, id: u64) {
        self.files.retain(|r| r.window != window || r.id != id);
    }
}

fn board_arguments(args: impl IntoIterator<Item = OsString>, cwd: &Path) -> Vec<PathBuf> {
    args.into_iter().filter_map(|arg| {
        let path = match arg.to_str() {
            Some(s) if s.starts_with("file:") => tauri::Url::parse(s).ok()?.to_file_path().ok()?,
            _ => PathBuf::from(arg),
        };
        if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("wbs")) { return None; }
        if path.is_absolute() { Some(path) }
        else if cwd.is_absolute() { Some(cwd.join(path)) }
        else { None }
    }).collect()
}

impl Inbox {
    pub(crate) fn startup() -> Self {
        let mut q = Queue::default();
        let cwd = std::env::current_dir().unwrap_or_default();
        q.enqueue("main", board_arguments(std::env::args_os().skip(1), &cwd));
        Self(Mutex::new(q))
    }

    pub(crate) fn focused(&self, label: &str) {
        if let Ok(mut q) = self.0.lock() { q.focused = label.into(); }
    }

    pub(crate) fn closed(&self, label: &str) {
        if let Ok(mut q) = self.0.lock() { q.files.retain(|r| r.window != label); }
    }
}

pub(crate) fn activate(app: &AppHandle, argv: Vec<String>, cwd: String) {
    let inbox = app.state::<Inbox>();
    let Ok(mut q) = inbox.0.lock() else { return; };
    let mut windows = app.webview_windows();
    if argv.len() <= 1 && !windows.is_empty() {
        // A plain application launch still opens an independent editing window.
        q.serial += 1;
        let label = format!("board-{}", q.serial);
        drop(q);
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut config = app.config().app.windows[0].clone();
            config.label = label;
            if let Err(err) = WebviewWindowBuilder::from_config(&app, &config).and_then(|b| b.build()) {
                eprintln!("Falha ao abrir a janela: {err}");
            }
        });
        return;
    }
    let window = windows.remove(&q.focused).or_else(|| windows.remove("main")).or_else(|| windows.into_values().next());
    let label = window.as_ref().map_or("main", |w| w.label());
    q.enqueue(label, board_arguments(argv.into_iter().skip(1).map(OsString::from), Path::new(&cwd)));
    drop(q);
    if let Some(w) = window {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = w.emit_to(w.label(), EVENT, ());
    }
}

#[tauri::command]
pub(crate) fn next_open_request(window: WebviewWindow, inbox: State<'_, Inbox>) -> Result<Option<u64>> {
    Ok(inbox.0.lock().map_err(message)?.next(window.label()).map(|r| r.id))
}

#[tauri::command]
pub(crate) fn finish_open_request(window: WebviewWindow, inbox: State<'_, Inbox>, id: u64) -> Result<()> {
    inbox.0.lock().map_err(message)?.finish(window.label(), id);
    Ok(())
}

#[derive(Serialize)]
struct Source { name: String, member: bool }

fn read_source(path: &Path, library: &Path) -> Result<(Source, Vec<u8>)> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let unavailable = |e: std::io::Error| format!("Não foi possível abrir «{name}». {e}");
    let real = fs::canonicalize(path).map_err(unavailable)?;
    let meta = fs::metadata(&real).map_err(unavailable)?;
    if !meta.is_file() { return Err(format!("«{name}» precisa ser um arquivo regular.")); }
    if meta.len() > MAX_FILE { return Err("O arquivo excede 128 MiB.".into()); }
    if real.parent() == Some(library) {
        if let Some(member) = real.file_name().and_then(|s| s.to_str()) {
            if board_name(library, member).is_ok() {
                return Ok((Source { name: member.into(), member: true }, Vec::new()));
            }
        }
    }
    let mut bytes = Vec::new();
    File::open(&real).map_err(unavailable)?.take(MAX_FILE + 1).read_to_end(&mut bytes).map_err(unavailable)?;
    if bytes.len() as u64 > MAX_FILE { return Err("O arquivo excede 128 MiB.".into()); }
    Ok((Source { name, member: false }, bytes))
}

#[tauri::command]
pub(crate) async fn read_open_request(window: WebviewWindow, inbox: State<'_, Inbox>,
    state: State<'_, Workspace>, id: u64, workspace: String) -> Result<Response> {
    let path = {
        let q = inbox.0.lock().map_err(message)?;
        q.next(window.label()).filter(|r| r.id == id).map(|r| r.path.clone())
            .ok_or("A solicitação de abertura já foi atendida.")?
    };
    let (source, bytes) = read_source(&path, &state.folder(&workspace)?.root)?;
    let meta = serde_json::to_vec(&source).map_err(message)?;
    let mut frame = Vec::with_capacity(4 + meta.len() + bytes.len());
    frame.extend_from_slice(&(meta.len() as u32).to_le_bytes());
    frame.extend_from_slice(&meta);
    frame.extend_from_slice(&bytes);
    Ok(Response::new(frame))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dispatch_preserves_paths_and_window_order() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("Aula – seção 2.wbs");
        let uri = tauri::Url::from_file_path(&file).unwrap();
        let args = ["Aula – seção 2.wbs", "--opcao", uri.as_str()].map(OsString::from);
        let paths = board_arguments(args, tmp.path());
        assert_eq!(paths, vec![file.clone(), file.clone()]);
        let mut q = Queue::default();
        q.enqueue("main", paths);
        q.enqueue("board-2", [file]);
        let id = q.next("main").unwrap().id;
        q.finish("board-2", id);
        assert_eq!(q.next("main").unwrap().id, id);
        q.finish("main", id);
        assert!(q.next("main").unwrap().id > id);
        assert!(q.next("board-2").is_some());
    }

    #[test]
    fn members_are_loaded_by_the_library_and_external_files_are_only_read() {
        let tmp = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(tmp.path()).unwrap();
        let library = root.join("Aulas");
        fs::create_dir(&library).unwrap();
        let name = "Aula – seção 2.WBS";
        for dir in [&root, &library] { fs::write(dir.join(name), b"pacote").unwrap(); }
        let (member, data) = read_source(&library.join(name), &library).unwrap();
        assert!(member.member && data.is_empty());
        assert_eq!(member.name, name);
        let (external, data) = read_source(&root.join(name), &library).unwrap();
        assert!(!external.member);
        assert_eq!(data, b"pacote");
        assert!(read_source(&root.join("sumiu.wbs"), &library).is_err());
        assert!(read_source(&library, &library).is_err());
    }
}
