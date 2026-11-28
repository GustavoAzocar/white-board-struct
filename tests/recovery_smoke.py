"""Recuperação após queda real do renderizador Chromium, usando IndexedDB."""
import base64
import json
import re

from playwright.sync_api import expect


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def open_library(context, url):
    page = context.new_page()
    page.goto(url)
    button(page, "Abrir biblioteca").click()
    return page


def crash(browser, page):
    tab = page.context.new_cdp_session(page)
    target = tab.send("Target.getTargetInfo")["targetInfo"]["targetId"]
    control = browser.new_browser_cdp_session()
    session = control.send("Target.attachToTarget", {"targetId": target, "flatten": False})["sessionId"]
    with page.expect_event("crash", timeout=10000):
        control.send("Target.sendMessageToTarget", {
            "sessionId": session, "message": json.dumps({"id": 1, "method": "Page.crash"}),
        })
    control.detach()
    page.close()


def confirmed(page):
    expect(page.get_by_text(re.compile("^Rascunho recuperável às"))).to_be_visible(timeout=12000)


def rename(page, value):
    title = page.get_by_label("Título do quadro")
    title.fill(value)
    title.press("Enter")


def saved_files(page):
    return page.evaluate("""async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('whiteboardstruct-library');
        req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
      });
      const rows = await new Promise((resolve, reject) => {
        const req = db.transaction('files').objectStore('files').getAll();
        req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
      });
      db.close();
      return Promise.all(rows.map(async r => [r.name, r.revision,
        Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await r.data.arrayBuffer()))) ]));
    }""")


def check_recovery(browser, url, png):
    with browser.new_context(viewport={"width": 1280, "height": 800}) as context:
        page = open_library(context, url)
        button(page, "Novo quadro").click()
        rename(page, "Aula inédita")
        page.get_by_label("Arquivo de imagem").set_input_files(
            {"name": "esquema.png", "mimeType": "image/png", "buffer": png})
        expect(page.locator('[data-kind="image"]')).to_have_count(1)
        button(page, "Aumentar zoom").click()
        button(page, "Texto").click()
        page.mouse.click(350, 320)
        text = page.get_by_label("Texto no quadro")
        # Mantenha a primeira transação aberta enquanto outra edição é digitada.
        page.evaluate("""() => {
          const transaction = IDBDatabase.prototype.transaction;
          IDBDatabase.prototype.transaction = function(names, mode, ...args) {
            const tx = transaction.call(this, names, mode, ...args);
            if (names === 'drafts' && mode === 'readwrite') {
              IDBDatabase.prototype.transaction = transaction;
              window.holdDraft = true;
              const hold = () => {
                if (window.holdDraft) tx.objectStore('drafts').get('test-gate').onsuccess = hold;
              };
              hold();
            }
            return tx;
          };
        }""")
        text.fill("Versão em gravação")
        page.wait_for_function("window.holdDraft === true")
        text.fill("Primeira linha\nAnotação ainda em edição")
        page.evaluate("window.holdDraft = false")
        confirmed(page)
        expect(text).to_be_focused()
        view = page.locator('[data-testid="canvas"] > g').get_attribute("transform")
        assert saved_files(page) == []
        crash(browser, page)

        page = open_library(context, url)
        rows = page.locator(".recovery-row")
        expect(rows.filter(has_text="Aula inédita")).to_be_visible()
        button(page, "Novo quadro").click()
        rename(page, "Aula existente")
        button(page, "Salvar").click()
        expect(page.locator(".doc-title small")).to_have_text("Salvo na pasta")
        original = saved_files(page)
        rename(page, "Aula existente revisada")
        confirmed(page)
        crash(browser, page)

        page = open_library(context, url)
        rows = page.locator(".recovery-row")
        expect(rows).to_have_count(2)
        button(rows.filter(has_text="Aula inédita"), "Restaurar").click()
        expect(page.locator('[data-kind="text"] tspan')).to_have_text(["Primeira linha", "Anotação ainda em edição"])
        expect(page.locator('[data-kind="image"] image')).to_have_count(1)
        expect(page.locator('[data-testid="canvas"] > g')).to_have_attribute("transform", view)

        # Abortamos uma transação real de rascunho. A biblioteca continua disponível.
        page.evaluate("""() => {
          const transaction = IDBDatabase.prototype.transaction;
          IDBDatabase.prototype.transaction = function(names, mode, ...args) {
            const tx = transaction.call(this, names, mode, ...args);
            if (names === 'drafts' && mode === 'readwrite') {
              IDBDatabase.prototype.transaction = transaction;
              queueMicrotask(() => tx.abort());
            }
            return tx;
          };
        }""")
        rename(page, "Aula inédita revisada")
        expect(page.get_by_role("alert")).to_contain_text("Falha no rascunho", timeout=10000)
        button(page, "Tentar novamente").click()
        confirmed(page)
        crash(browser, page)

        page = open_library(context, url)
        rows = page.locator(".recovery-row")
        expect(rows).to_have_count(2)
        button(rows.filter(has_text="Aula existente revisada"), "Restaurar").click()
        expect(page.get_by_label("Título do quadro")).to_have_value("Aula existente revisada")
        expect(page.locator(".doc-title small")).to_have_text("Alterações por salvar")
        assert saved_files(page) == original
        button(page, "Salvar").click()
        expect(page.locator(".doc-title small")).to_have_text("Salvo na pasta")
        updated = saved_files(page)
        assert len(updated) == 1 and updated[0][0] == original[0][0]
        assert updated[0][1] != original[0][1] and updated[0][2] != original[0][2]
        button(page, "Voltar para Meus quadros").click()
        expect(rows).to_have_count(1)
        expect(rows).to_contain_text("Aula inédita revisada")
        button(rows, "Descartar").click()
        button(page, "Manter rascunho").click()
        expect(rows).to_have_count(1)
        button(rows, "Descartar").click()
        button(page, "Descartar rascunho").click()
        expect(rows).to_have_count(0)
        expect(page.locator(".board-card h3")).to_have_text("Aula existente revisada")
        assert saved_files(page) == updated


def check_recovery_folders(browser, url, fixture):
    with browser.new_context() as context:
        context.add_init_script("""window.showDirectoryPicker = async () => {
          const root = await navigator.storage.getDirectory();
          const parent = await root.getDirectoryHandle(localStorage.parentFolder || 'A', {create:true});
          return parent.getDirectoryHandle('Aulas', {create:true});
        }""")
        page = context.new_page()
        page.goto(url + "/socrates-icone.png")
        # Simule a biblioteca v1 instalada antes da atualização com seu arquivo original.
        page.evaluate("""async data => {
          const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
          await new Promise((resolve, reject) => {
            const req = indexedDB.open('whiteboardstruct-library', 1);
            req.onupgradeneeded = () => {
              req.result.createObjectStore('settings');
              req.result.createObjectStore('files', {keyPath: 'name'}).put({
                name: 'histórico.wbs', size: bytes.length, revision: 'v1', modified: 100, data: new Blob([bytes])
              });
            };
            req.onsuccess = () => { req.result.close(); resolve(); }; req.onerror = () => reject(req.error);
          });
        }""", base64.b64encode(fixture.read_bytes()).decode())
        page.goto(url)
        button(page, "Abrir biblioteca").click()
        expect(page.locator(".board-card")).to_have_count(1)
        assert saved_files(page)[0][:2] == ["histórico.wbs", "v1"]
        button(page, "Trocar pasta").click()
        button(page, "Escolher outra pasta").click()
        button(page, "Novo quadro").click()
        rename(page, "Somente na pasta A")
        confirmed(page)
        crash(browser, page)
        page = context.new_page()
        page.goto(url)
        page.evaluate("localStorage.parentFolder = 'B'")
        button(page, "Escolher outra pasta").click()
        expect(page.locator(".library-location")).to_contain_text("Aulas")
        expect(page.locator(".recovery-row")).to_have_count(0)
        button(page, "Trocar pasta").click()
        page.evaluate("localStorage.parentFolder = 'A'")
        button(page, "Escolher outra pasta").click()
        expect(page.locator(".recovery-row")).to_have_text(re.compile("Somente na pasta A"))
