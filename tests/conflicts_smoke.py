"""Conflitos em duas abas e recuperação de uma pasta escolhida no Chromium."""
from playwright.sync_api import expect

from recovery_smoke import button, confirmed, open_library, rename, saved_files


def saved(page):
    expect(page.locator(".doc-title small")).to_have_text("Salvo na pasta")


def check_file_conflicts(browser, url):
    with browser.new_context() as context:
        a = open_library(context, url)
        button(a, "Novo quadro").click()
        rename(a, "Mecânica")
        button(a, "Salvar").click()
        saved(a)
        original = saved_files(a)[0][0]
        b = open_library(context, url)
        b.locator(".board-card").click()
        rename(a, "Aula da turma A")
        button(a, "Salvar").click()
        saved(a)
        revision_a = saved_files(a)[0]
        rename(b, "Aula da turma B")
        b.get_by_label("Título do quadro").press("Control+s")
        dialog = b.get_by_role("dialog", name="O arquivo foi alterado")
        expect(dialog).to_be_visible()
        dialog.get_by_label("Nome da cópia").fill(original)
        button(dialog, "Salvar cópia").click()
        saved(b)
        copy_name = original[:-4] + " (2).wbs"
        assert dict((row[0], row[1:]) for row in saved_files(b))[original] == revision_a[1:]
        rename(b, "Revisão da turma B")
        button(b, "Salvar").click()
        saved(b)
        button(b, "Voltar para Meus quadros").click()
        cards = b.locator(".board-card")
        expect(cards).to_have_count(2)
        copy = cards.filter(has_text="Revisão da turma B")
        expect(copy.locator(".card-filename")).to_have_text(copy_name)
        copy.click()
        expect(b.get_by_label("Título do quadro")).to_have_value("Revisão da turma B")
        button(b, "Voltar para Meus quadros").click()
        cards.filter(has_text="Aula da turma A").click()
        expect(b.get_by_label("Título do quadro")).to_have_value("Aula da turma A")

        # Reabrir o mesmo documento deve criar uma sessão nova, guardando a revisão local.
        rename(a, "Versão do disco")
        button(a, "Salvar").click()
        saved(a)
        rename(b, "Anotações para recuperar")
        button(b, "Salvar").click()
        expect(dialog).to_be_visible()
        database = saved_files(b)
        confirmed(b)
        b.evaluate("""() => {
          const put = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function(...args) {
            if (this.name === 'drafts') { this.transaction.abort(); return; }
            return put.apply(this, args);
          };
          window.restoreDraftWrites = () => { IDBObjectStore.prototype.put = put; };
        }""")
        button(dialog, "Reabrir versão do disco").click()
        expect(dialog.get_by_role("alert")).to_contain_text("edição continua aberta")
        expect(b.get_by_label("Título do quadro")).to_have_value("Anotações para recuperar")
        b.evaluate("window.restoreDraftWrites()")
        button(dialog, "Reabrir versão do disco").click()
        expect(b.get_by_label("Título do quadro")).to_have_value("Versão do disco")
        saved(b)
        button(b, "Voltar para Meus quadros").click()
        row = b.locator(".recovery-row").filter(has_text="Anotações para recuperar")
        expect(row).to_be_visible()
        button(row, "Restaurar").click()
        expect(b.get_by_label("Título do quadro")).to_have_value("Anotações para recuperar")
        assert saved_files(b) == database


def check_folder_conflicts(browser, url):
    with browser.new_context() as context:
        p = context.new_page()
        p.add_init_script("""window.showDirectoryPicker = async () => {
          if (window.cancelPick) throw new DOMException('Cancelado', 'AbortError');
          const root = await navigator.storage.getDirectory();
          return root.getDirectoryHandle(window.pick || 'Sala A', {create: true});
        };
        const get = FileSystemDirectoryHandle.prototype.getFileHandle;
        FileSystemDirectoryHandle.prototype.getFileHandle = function(...args) {
          if (this.name === 'Sala A' && window.revoked)
            return Promise.reject(new DOMException('Permissão revogada', 'NotAllowedError'));
          return get.apply(this, args);
        };
        const write = FileSystemWritableFileStream.prototype.write;
        FileSystemWritableFileStream.prototype.write = function(...args) {
          if (window.failWrite) return Promise.reject(new DOMException('Sem espaço', 'QuotaExceededError'));
          return write.apply(this, args);
        };""")
        p.goto(url)
        button(p, "Escolher outra pasta").click()
        button(p, "Novo quadro").click()
        rename(p, "No pendrive")
        button(p, "Salvar").click()
        saved(p)
        rename(p, "Edição com pasta desconectada")
        p.evaluate("window.revoked = true")
        button(p, "Salvar").click()
        folder = p.get_by_role("dialog", name="A pasta está indisponível")
        expect(folder).to_be_visible()
        p.evaluate("window.cancelPick = true")
        button(folder, "Selecionar pasta novamente").click()
        expect(folder).to_be_visible()
        button(folder, "Continuar editando").click()
        expect(p.get_by_label("Título do quadro")).to_have_value("Edição com pasta desconectada")
        confirmed(p)
        rename(p, "Rascunho após o cancelamento")
        button(p, "Salvar").click()
        expect(folder).to_be_visible()
        p.evaluate("window.revoked = window.cancelPick = false")
        button(folder, "Selecionar pasta novamente").click()
        saved(p)

        # Mover o arquivo remove o nome em uso, mas mantém os bytes da aula já salva.
        original = p.evaluate("""async () => {
          const dir = await window.showDirectoryPicker();
          const {value: name} = await dir.keys().next();
          const handle = await dir.getFileHandle(name);
          const copy = await (await dir.getFileHandle('Movida.wbs', {create:true})).createWritable();
          await copy.write(await handle.getFile()); await copy.close(); await dir.removeEntry(name);
          return name;
        }""")
        rename(p, "Aula em outra biblioteca")
        button(p, "Salvar").click()
        missing = p.get_by_role("dialog", name="O arquivo foi movido ou removido")
        expect(missing).to_contain_text(original)
        p.evaluate("window.pick = 'Sala B'")
        button(missing, "Selecionar pasta novamente").click()
        dest = p.get_by_role("dialog", name="Salvar em outra pasta")
        dest.get_by_label("Nome da cópia").fill("Turma B")
        p.evaluate("window.failWrite = true")
        button(dest, "Salvar cópia").click()
        expect(dest.get_by_role("alert")).to_contain_text("Sem espaço")
        assert p.evaluate("async () => Array.fromAsync((await window.showDirectoryPicker()).keys())") == []

        # Outra janela ainda encontra a pasta original e o rascunho durante uma falha parcial.
        other = open_library(context, url)
        expect(other.locator(".library-location")).to_contain_text("Sala A")
        expect(other.locator(".recovery-row")).to_contain_text("Aula em outra biblioteca")
        old_card = other.locator(".board-card")
        expect(old_card.get_by_text("Movida.wbs", exact=True)).to_be_visible()
        old_card.click()
        expect(other.get_by_label("Título do quadro")).to_have_value("Rascunho após o cancelamento")
        p.evaluate("window.failWrite = false")
        button(dest, "Salvar cópia").click()
        saved(p)
        button(p, "Voltar para Meus quadros").click()
        expect(p.locator(".library-location")).to_contain_text("Sala B")
        expect(p.locator(".board-card .card-filename")).to_have_text("Turma B.wbs")
        p.locator(".board-card").click()
        expect(p.get_by_label("Título do quadro")).to_have_value("Aula em outra biblioteca")
        later = open_library(context, url)
        expect(later.locator(".library-location")).to_contain_text("Sala B")
