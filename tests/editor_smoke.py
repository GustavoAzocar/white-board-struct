"""Validação de ponta a ponta do editor. Requer a versão web compilada e Playwright."""
import base64
from io import BytesIO
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import urllib.request
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=")


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def drag(page, start, end):
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(*end, steps=12)
    page.mouse.up()


def editor_on(page, url):
    page.goto(url)
    button(page, "Abrir biblioteca").click()


def run(browser, url, output):
    context = browser.new_context(viewport={"width": 1280, "height": 800},
                                  permissions=["clipboard-read", "clipboard-write"], accept_downloads=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(6500)
    editor_on(page, url)
    button(page, "Novo quadro").click()
    page.get_by_label("Título do quadro").fill("Aula de geometria")
    page.get_by_label("Título do quadro").press("Enter")
    button(page, "Cor Coral").click()
    page.get_by_label("Espessura do traço").select_option("7")
    drag(page, (220, 225), (390, 280))
    expect(page.locator('[data-kind="ink"]')).to_have_count(1)
    button(page, "Marca-texto").click()
    drag(page, (240, 265), (360, 265))
    expect(page.locator('[data-kind="ink"]')).to_have_count(2)
    button(page, "Borracha").click()
    page.mouse.click(300, 265)
    expect(page.locator('[data-kind="ink"]')).to_have_count(1)
    page.keyboard.press("Control+z")
    expect(page.locator('[data-kind="ink"]')).to_have_count(2)
    button(page, "Texto").click()
    page.mouse.click(270, 325)
    text = page.get_by_label("Texto no quadro")
    text.fill("Triângulo retângulo\na² + b² = c²")
    text.press("Control+Enter")
    expect(page.locator('[data-kind="text"]')).to_have_count(1)
    for kind, x in (("Processo", 450), ("Decisão", 850)):
        button(page, "Fluxograma").click()
        button(page, kind).click()
        page.mouse.click(x, 470)
    expect(page.locator('[data-kind="shape"]')).to_have_count(2)
    page.mouse.dblclick(450, 470)
    page.get_by_label("Rótulo da forma").fill("Calcular")
    page.get_by_label("Rótulo da forma").press("Control+Enter")
    button(page, "Fluxograma").click()
    button(page, "Conectar").click()
    page.mouse.click(450, 470)
    page.mouse.click(850, 470)
    edge = page.locator('[data-kind="edge"] path').first
    old_line = edge.get_attribute("d")
    button(page, "Selecionar").click()
    drag(page, (850, 470), (910, 570))
    assert edge.get_attribute("d") != old_line

    # Primeiro pelo seletor de arquivos. Depois pelo clipboard do sistema.
    page.get_by_label("Arquivo de imagem").set_input_files({"name": "foto.png", "mimeType": "image/png", "buffer": PNG})
    expect(page.locator('[data-kind="image"]')).to_have_count(1)
    page.evaluate("""async () => {
      const canvas = document.createElement('canvas'); canvas.width=48;canvas.height=32;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#208267';ctx.fillRect(0,0,48,32);
      const img = await new Promise(r=>canvas.toBlob(r));
      await navigator.clipboard.write([new ClipboardItem({'image/png':img})]);
    }""")
    page.mouse.move(1030, 320)
    page.keyboard.press("Control+v")
    expect(page.locator('[data-kind="image"]')).to_have_count(2)
    resize = page.locator("[data-resize]").bounding_box()
    assert resize
    drag(page, (resize["x"]+5, resize["y"]+5), (resize["x"]+80, resize["y"]+45))
    # Objeto bem além do primeiro enquadramento.
    button(page, "Mover quadro").click()
    for _ in range(3):
        drag(page, (1000, 340), (200, 340))
    button(page, "Caneta").click()
    drag(page, (550, 300), (650, 345))
    button(page, "Aumentar zoom").click()
    page.keyboard.press("Control+s")
    expect(page.get_by_text("Salvo na pasta", exact=True)).to_be_visible()
    with page.expect_download() as download:
        button(page, "Exportar").click()
    package = output / download.value.suggested_filename
    download.value.save_as(package)
    with ZipFile(package) as z:
        manifest = json.loads(z.read("board.json"))
        assert manifest["board"]["title"] == "Aula de geometria"
        assert len([n for n in z.namelist() if n.startswith("assets/")]) == 2
        assert any(i.get("x", 0)>1900 for i in manifest["board"]["items"])
        assert manifest["camera"]["zoom"] == 1.25
        assert z.testzip() is None

    button(page, "Voltar para Meus quadros").click()
    saved = page.get_by_role("button", name=re.compile("Aula de geometria"))
    expect(saved).to_have_count(1)
    # Reabrir o aplicativo e confirmar a pasta/recarregamento da lista.
    page.reload()
    button(page, "Abrir biblioteca").click()
    saved.click()
    expect(page.locator("[data-item]")).to_have_count(len(manifest["board"]["items"]))
    expect(page.locator('[data-kind="image"]')).to_have_count(2)
    expect(page.get_by_label("Restaurar zoom de 100%")).to_have_text("125%")
    button(page, "Enquadrar conteúdo").click()
    button(page, "Apresentar").click()
    expect(button(page, "Salvar")).to_have_count(0)
    button(page, "Sair da apresentação").click()
    button(page, "Voltar para Meus quadros").click()
    expect(page.get_by_role("dialog")).to_be_visible()
    button(page, "Descartar").click()

    # Nova instância sem a pasta, imagens ou dados da primeira.
    other = browser.new_context(viewport={"width": 1024, "height": 768})
    portable = other.new_page()
    portable.on("pageerror", lambda e: errors.append(str(e)))
    editor_on(portable, url)
    portable.get_by_label("Abrir arquivo de quadro").set_input_files(str(package))
    expect(portable.locator("[data-item]")).to_have_count(len(manifest["board"]["items"]))
    expect(portable.locator('[data-kind="image"] image')).to_have_count(2)
    urls=portable.locator('[data-kind="image"] image').evaluate_all("(imgs)=>imgs.map(i=>i.getAttribute('href'))")
    for image_url in urls:
        assert portable.evaluate("async u => { const img=new Image();img.src=u;await img.decode();return img.naturalWidth>0; }",image_url)
    button(portable, "Salvar").click()
    expect(portable.get_by_text("Salvo na pasta", exact=True)).to_be_visible()
    button(portable, "Voltar para Meus quadros").click()
    expect(portable.get_by_role("button", name=re.compile("Aula de geometria"))).to_be_visible()
    assert not errors, errors
    other.close()
    context.close()



def check_workspace_switching(browser, url):
    # O seletor nativo exige interação humana. Só a escolha do diretório é substituída.
    # Os handles, arquivos, permissões e gravações usam a API real do Chromium.
    context = browser.new_context(viewport={"width": 1120, "height": 720})
    page = context.new_page()
    page.set_default_timeout(6500)
    page.add_init_script("""window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle(sessionStorage.getItem('test-folder') || 'Sala A', {create:true});
    }""")
    page.goto(url)
    button(page, "Escolher outra pasta").click()
    button(page, "Novo quadro").click()
    page.get_by_label("Título do quadro").fill("Aula na pasta A")
    page.get_by_label("Título do quadro").press("Enter")
    button(page, "Salvar").click()
    expect(page.get_by_text("Salvo na pasta", exact=True)).to_be_visible()
    button(page, "Voltar para Meus quadros").click()
    expect(page.get_by_role("button", name=re.compile("Aula na pasta A"))).to_be_visible()
    page.reload()
    expect(page.get_by_text("Sala A",exact=True)).to_be_visible()
    button(page, "Abrir biblioteca").click()
    expect(page.get_by_role("button", name=re.compile("Aula na pasta A"))).to_be_visible()
    button(page, "Trocar pasta").click()
    page.evaluate("sessionStorage.setItem('test-folder','Sala B')")
    button(page, "Escolher outra pasta").click()
    expect(page.get_by_text("Sala B",exact=True)).to_be_visible()
    expect(page.get_by_role("button", name=re.compile("Aula na pasta A"))).to_have_count(0)
    counts=page.evaluate("""async () => {
      const root=await navigator.storage.getDirectory();
      const names=async folder=>{const d=await root.getDirectoryHandle(folder);const items=[];for await(const k of d.keys())items.push(k);return items;};
      return [await names('Sala A'),await names('Sala B')];
    }""")
    assert len(counts[0])==1 and counts[0][0].endswith(".wbs") and not counts[1]
    context.close()


def check_legacy_board(browser, url, output):
    fixture = ROOT / "tests" / "fixtures" / "whiteboardstruct-0.1.0.wbs"
    with ZipFile(fixture) as package:
        original = json.loads(package.read("board.json"))
        image = package.read("assets/esquema.png")
    future = BytesIO()
    with ZipFile(future, "w") as package:
        package.writestr("board.json", json.dumps({"format": "WhiteboardStruct", "version": 72}))

    with browser.new_context(accept_downloads=True) as first:
        page = first.new_page()
        editor_on(page, url)
        picker = page.get_by_label("Abrir arquivo de quadro")
        picker.set_input_files(str(fixture))
        title = page.get_by_label("Título do quadro")
        expect(title).to_have_value(original["board"]["title"])
        revised = "Revisão da turma B"
        title.fill(revised)
        title.press("Enter")
        for data, message in [(future.getvalue(), "v72"), (fixture.read_bytes()[:-1], "incompleto")]:
            picker.set_input_files({"name": "outro.wbs", "mimeType": "application/zip", "buffer": data})
            expect(page.get_by_role("status")).to_contain_text(message)
            expect(title).to_have_value(revised)
            expect(page.get_by_role("dialog")).to_have_count(0)
            expect(page.locator("[data-item]")).to_have_count(7)
            expect(page.get_by_label("Restaurar zoom de 100%")).to_have_text("125%")
        picker.set_input_files(str(fixture))
        button(page, "Continuar editando").click()
        expect(title).to_have_value(revised)
        picker.set_input_files(str(fixture))
        button(page, "Salvar e abrir").click()
        expect(title).to_have_value(original["board"]["title"])
        button(page, "Voltar para Meus quadros").click()
        button(page, "Descartar").click()
        card = page.locator(".board-card").filter(has_text=revised)
        expect(card.locator("img")).to_be_visible()
        card.click()
        with page.expect_download() as download:
            button(page, "Exportar").click()
        transferred = output / "revisao-portatil.wbs"
        download.value.save_as(transferred)
    with ZipFile(transferred) as package:
        assert package.testzip() is None
        assert package.namelist().count("assets/esquema.png") == 1
        assert package.read("assets/esquema.png") == image
        assert json.loads(package.read("board.json")) == {
            **original, "board": {**original["board"], "title": revised},
        }

    with browser.new_context() as other:
        page = other.new_page()
        editor_on(page, url)
        for _ in range(2):
            page.get_by_label("Abrir arquivo de quadro").set_input_files(str(transferred))
            expect(page.get_by_label("Título do quadro")).to_have_value(revised)
            expect(page.locator('[data-kind="image"] image')).to_have_count(2)
            expect(page.get_by_label("Ativar ou desativar grade")).to_have_attribute("aria-pressed", "false")
            expect(page.get_by_label("Restaurar zoom de 100%")).to_have_text("125%")
            button(page, "Salvar").click()
            expect(page.get_by_text("Salvo na pasta", exact=True)).to_be_visible()
            button(page, "Voltar para Meus quadros").click()
        expect(page.locator(".board-card").filter(has_text=revised)).to_have_count(2)



def check_touch_viewport(browser, url):
    context = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True)
    page = context.new_page()
    page.set_default_timeout(6500)
    editor_on(page, url)
    button(page, "Novo quadro").click()
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    touch = context.new_cdp_session(page)

    def dispatch(kind, points):
        touch.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [
            {"id": i + 1, "x": x, "y": y} for i, (x, y) in enumerate(points)
        ]})

    dispatch("touchStart", [(130, 380), (250, 380)])
    dispatch("touchMove", [(100, 402), (285, 402)])
    dispatch("touchEnd", [])
    assert int(page.get_by_label("Restaurar zoom de 100%").inner_text().strip("%")) > 100
    expect(page.locator('[data-kind="ink"]')).to_have_count(0)
    for title in ("Aula móvel", "Aula revisada"):
        name = page.get_by_label("Título do quadro")
        name.fill(title)
        name.press("Enter")
        button(page, "Salvar").click()
        expect(page.get_by_text("Salvo na pasta", exact=True)).to_be_visible()
    button(page, "Voltar para Meus quadros").click()
    expect(page.locator(".board-card")).to_have_count(1)
    expect(page.locator(".board-card h3")).to_have_text("Aula revisada")
    context.close()


def main():
    url = "http://127.0.0.1:4383"
    server = subprocess.Popen(["node", "node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "4383", "--strictPort"], cwd=ROOT)
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for _ in range(100):
            try:
                with opener.open(url, timeout=1):
                    break
            except OSError:
                time.sleep(.05)
        with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
            browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or None, args=["--no-sandbox", "--disable-dev-shm-usage"])
            run(browser, url, Path(tmp))
            check_legacy_board(browser, url, Path(tmp))
            check_workspace_switching(browser, url)
            check_touch_viewport(browser, url)
            browser.close()
        print("Editor, biblioteca, clipboard e portabilidade verificados.")
    finally:
        server.terminate()
        server.wait(timeout=10)


if __name__ == "__main__":
    main()
