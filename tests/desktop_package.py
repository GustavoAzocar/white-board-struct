"""Exercita o NSIS instalado ou o AppImage integrado, pelo abridor real do sistema."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from zipfile import ZipFile

FIXTURE = Path(__file__).parent / "fixtures" / "whiteboardstruct-0.1.0.wbs"
MIME = "application/vnd.openstruct.whiteboard"
APP_ID = "br.com.openstruct.whiteboardstruct"
WINDOWS = sys.platform == "win32"


def until(probe, description, seconds=55):
    limit = time.monotonic() + seconds
    last = None
    while time.monotonic() < limit:
        try:
            result = probe()
            if result is not None and result is not False:
                return result
        except Exception as exc:  # A janela e a árvore acessível mudam durante a abertura.
            last = exc
        time.sleep(.25)
    raise AssertionError(f"Tempo esgotado aguardando {description}. Último erro: {last}")


class LinuxWindow:
    def __init__(self):
        import pyatspi
        self.desktop = pyatspi.Registry.getDesktop(0)

    def elements(self):
        todo = list(self.desktop)
        while todo:
            item = todo.pop()
            try:
                todo.extend(child for child in item if child is not None)
                yield item
            except Exception:
                continue

    def find(self, name, contains=False):
        for item in self.elements():
            try:
                if not contains:
                    if item.name == name:
                        return item
                else:
                    # WebKit may expose a message through its accessible description
                    # or Text interface instead of the name of a static element.
                    if name in (item.name or "") or name in (item.description or ""):
                        return item
                    if name in item.queryText().getText(0, -1):
                        return item
            except Exception:
                continue
        return None

    def diagnostics(self):
        for item in self.elements():
            try:
                name = item.name or ""
                description = item.description or ""
                if name or description:
                    print(item.getRoleName(), name[:160], description[:220], flush=True)
            except Exception:
                continue

    def click(self, name):
        item = until(lambda: self.find(name), name)
        assert item.queryAction().doAction(0), name

    def title(self):
        text = self.find("Título do quadro")
        return text.queryText().getText(0, -1) if text is not None else None


class WindowsWindow:
    def __init__(self):
        from pywinauto import Desktop
        self.desktop = Desktop(backend="uia")

    def find(self, name, contains=False):
        for window in self.desktop.windows(title_re=".*WhiteboardStruct.*"):
            for item in window.descendants():
                label = item.element_info.name or ""
                if (name in label if contains else name == label):
                    return item
        return None

    def click(self, name):
        until(lambda: self.find(name), name).invoke()

    def title(self):
        item = self.find("Título do quadro")
        return item.get_value() if item is not None else None


def make_lesson(path, title, version=1):
    with ZipFile(FIXTURE) as src, ZipFile(path, "w") as dest:
        for entry in src.infolist():
            data = src.read(entry)
            if entry.filename in ("board.json", "card.json"):
                obj = json.loads(data)
                if entry.filename == "board.json":
                    obj["board"]["title"] = title
                    obj["version"] = version
                else:
                    obj["title"] = title
                data = json.dumps(obj, ensure_ascii=False).encode()
            dest.writestr(entry, data)


def launch(path):
    if WINDOWS:
        os.startfile(str(path))  # ShellExecute, como no Explorador.
    else:
        subprocess.run(["gio", "open", str(path)], check=True)


def integrate(package, root, sample):
    if WINDOWS:
        import winreg
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = "--force-renderer-accessibility"
        subprocess.run([str(package), "/S"], check=True, timeout=150)
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, ".wbs") as key:
            assert winreg.QueryValueEx(key, "")[0] == "WhiteboardStruct.Board"
            assert winreg.QueryValueEx(key, "Content Type")[0] == MIME
        return Path(os.environ["APPDATA"])
    app = root / "Quadro – 100% OpenStruct.AppImage"
    shutil.copy2(package, app)
    app.chmod(0o755)
    os.environ.update(XDG_DATA_HOME=str(root / "data"), XDG_CONFIG_HOME=str(root / "config"),
                      APPIMAGE_EXTRACT_AND_RUN="1", NO_AT_BRIDGE="0")
    subprocess.run([str(app), "--integrar"], check=True, timeout=120)
    assert MIME in subprocess.check_output(["gio", "info", "-a", "standard::content-type", str(sample)], text=True)
    assert APP_ID + ".desktop" in subprocess.check_output(["xdg-mime", "query", "default", MIME], text=True)
    return root / "config"


def check(package, root):
    library = root / "Biblioteca"
    library.mkdir()
    external = root / "Aula – seção 2.wbs"
    member = library / external.name
    invalid = root / "Versão futura.wbs"
    make_lesson(external, "Recebida de outra turma")
    make_lesson(member, "Aula da biblioteca")
    make_lesson(invalid, "Mais recente", 97)
    original = external.read_bytes()
    config = integrate(package, root, external) / APP_ID / "workspace.json"
    config.parent.mkdir(parents=True, exist_ok=True)
    old = config.read_bytes() if config.exists() else None
    config.write_text(json.dumps(str(library)), encoding="utf-8")
    ui = WindowsWindow() if WINDOWS else LinuxWindow()
    try:
        launch(external)
        ui.click("Abrir biblioteca")
        until(lambda: ui.title() == "Recebida de outra turma", "aula externa após escolher a pasta")
        launch(member)
        ui.click("Continuar editando")
        until(lambda: ui.title() == "Recebida de outra turma", "edição preservada após cancelar")
        assert list(library.glob("*.wbs")) == [member]
        launch(member)
        ui.click("Salvar e abrir")
        until(lambda: ui.title() == "Aula da biblioteca", "abertura da entrada da biblioteca")
        copies = [f for f in library.glob("*.wbs") if f != member]
        assert len(copies) == 1
        with ZipFile(copies[0]) as archive:
            assert json.loads(archive.read("board.json"))["board"]["title"] == "Recebida de outra turma"
        assert external.read_bytes() == original
        launch(invalid)
        until(lambda: ui.find("Fechar aviso"), "aviso ao abrir arquivo incompatível")
        until(lambda: ui.find("v97", contains=True), "motivo da incompatibilidade")
        ui.click("Fechar aviso")
        until(lambda: ui.title() == "Aula da biblioteca", "aula preservada após o aviso")
        launch(external)
        until(lambda: ui.title() == "Recebida de outra turma", "segundo arquivo externo")
        launch(member)
        ui.click("Descartar")
        until(lambda: ui.title() == "Aula da biblioteca", "retorno à aula original")
        ui.click("Voltar para Meus quadros")
        until(lambda: ui.find("Novo quadro"), "biblioteca acessível")
        assert len(list(library.glob("*.wbs"))) == 2
        print("Pacote verificado com abertura inicial e segunda ativação, cancelamento, cópia, descarte e versão incompatível.")
    except Exception:
        if not WINDOWS:
            ui.diagnostics()
        raise
    finally:
        if old is None:
            config.unlink(missing_ok=True)
        else:
            config.write_bytes(old)


if __name__ == "__main__":
    matches = list(Path("src-tauri/target/release/bundle").glob("nsis/*.exe" if WINDOWS else "appimage/*.AppImage"))
    assert len(matches) == 1, matches
    with tempfile.TemporaryDirectory(prefix="wbs-desktop-") as temp:
        check(matches[0].resolve(), Path(temp))
