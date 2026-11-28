use crate::{atomic_write, message, Result};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

const DESKTOP: &str = "br.com.openstruct.whiteboardstruct.desktop";
const MIME: &str = "application/vnd.openstruct.whiteboard";

fn exec_argument(executable: &Path) -> Result<String> {
    let path = executable.to_str().ok_or("O caminho do AppImage deve estar em UTF-8.")?;
    if path.chars().any(char::is_control) { return Err("Caractere de controle no caminho do AppImage.".into()); }
    // Desktop Entry strings and the quoted Exec argument have separate escape rules.
    let mut argument = String::from("\"");
    for ch in path.chars() {
        if matches!(ch, '"' | '$' | '`' | '\\') { argument.push('\\'); }
        if ch == '%' { argument.push('%'); }
        argument.push(ch);
    }
    argument.push('"');
    Ok(argument.replace('\\', "\\\\"))
}

fn put(path: PathBuf, data: &[u8]) -> Result<()> {
    fs::create_dir_all(path.parent().ok_or("Diretório inválido.")?).map_err(message)?;
    atomic_write(&path, data, true)
}

fn update(tool: &str, args: &[&std::ffi::OsStr]) -> Result<()> {
    let status = Command::new(tool).args(args).status().map_err(|e| format!("{tool}: {e}"))?;
    if !status.success() { return Err(format!("{tool} falhou ({status}).")); }
    Ok(())
}

fn user_dir(variable: &str, fallback: &str) -> Result<PathBuf> {
    env::var_os(variable).map(PathBuf::from).filter(|p| p.is_absolute())
        .or_else(|| env::var_os("HOME").map(|h| PathBuf::from(h).join(fallback)))
        .ok_or_else(|| format!("Diretório do usuário indisponível ({variable})."))
}

pub(crate) fn install() -> Result<()> {
    let executable = match env::var_os("APPIMAGE") {
        Some(path) => fs::canonicalize(path).map_err(message)?,
        None => env::current_exe().map_err(message)?,
    };
    let data = user_dir("XDG_DATA_HOME", ".local/share")?;
    fs::create_dir_all(user_dir("XDG_CONFIG_HOME", ".config")?).map_err(message)?;
    let exec = exec_argument(&executable)?;
    // GIO checks the executable before expanding percent escapes. env passes the
    // expanded AppImage path as one argument, even when its name contains '%'.
    let entry = format!("[Desktop Entry]\nType=Application\nName=WhiteboardStruct\nExec=/usr/bin/env -- {exec} %F\nIcon=whiteboard-struct\nTerminal=false\nCategories=Office;Education;\nMimeType={MIME};\n");
    let apps = data.join("applications");
    let mime = data.join("mime");
    put(mime.join("packages/br.com.openstruct.whiteboardstruct.xml"), include_bytes!("../desktop/br.com.openstruct.whiteboardstruct.xml"))?;
    put(data.join("icons/hicolor/128x128/apps/whiteboard-struct.png"), include_bytes!("../icons/128x128.png"))?;
    put(apps.join(DESKTOP), entry.as_bytes())?;
    update("update-mime-database", &[mime.as_os_str()])?;
    update("update-desktop-database", &[apps.as_os_str()])?;
    update("xdg-mime", &["default".as_ref(), DESKTOP.as_ref(), MIME.as_ref()])?;
    println!("WhiteboardStruct registrado para abrir arquivos .wbs neste usuário.");
    Ok(())
}
