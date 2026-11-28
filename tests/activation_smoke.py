"""A fila nativa aguarda a escolha de pasta e as decisões do editor."""
import base64
import json

from playwright.sync_api import expect
from recovery_smoke import button, confirmed, rename


def check_activation_queue(browser, url, fixture):
    with browser.new_context() as context:
        page = context.new_page()
        sample = json.dumps(base64.b64encode(fixture.read_bytes()).decode())
        page.add_init_script("""(() => {
          const sample = Uint8Array.from(atob(SAMPLE), c => c.charCodeAt(0));
          const name = 'Aula – seção 2.wbs';
          function frame(data, bytes) {
            const meta = new TextEncoder().encode(JSON.stringify(data));
            const result = new Uint8Array(4 + meta.length + bytes.length);
            new DataView(result.buffer).setUint32(0, meta.length, true);
            result.set(meta, 4); result.set(bytes, 4 + meta.length); return result.buffer;
          }
          const requests = [{id: 1, type: 'external'}];
          const listeners = new Set();
          let serial = 1;
          window.openedRequests = [];
          window.addRequests = (...types) => {
            for (const type of types) requests.push({id: ++serial, type});
            listeners.forEach(fn => fn());
          };
          window.__TAURI__ = {
            window: { getCurrentWindow: () => ({
              async listen(_, fn) { listeners.add(fn); return () => listeners.delete(fn); },
              async onCloseRequested() { return () => {}; }
            }) },
            core: { async invoke(cmd, args) {
              switch(cmd) {
                case 'workspace_options': return {default: 'Aulas'};
                case 'open_workspace': return {id: '/aulas', label: 'Aulas'};
                case 'list_boards': case 'list_drafts': return [];
                case 'write_draft': case 'remove_draft': return true;
                case 'next_open_request': return requests[0]?.id ?? null;
                case 'finish_open_request':
                  if (requests[0]?.id !== args.id) throw Error('Confirmação fora de ordem');
                  window.openedRequests.push(requests.shift().id); return;
                case 'read_open_request': {
                  const {id, type} = requests[0];
                  if (args.id !== id) throw Error('Leitura fora de ordem');
                  return frame({name, member: type === 'member'},
                    type === 'invalid' ? new Uint8Array([1]) : type === 'member' ? [] : sample);
                }
                case 'load_board': return frame({name, modified: 1, size: sample.length, revision: 'r1'}, sample);
                default: throw Error(cmd);
              }
            } }
          };
        })()""".replace("SAMPLE", sample))
        page.goto(url)
        expect(button(page, "Abrir biblioteca")).to_be_visible()
        assert page.evaluate("openedRequests") == []
        button(page, "Abrir biblioteca").click()
        title = page.get_by_label("Título do quadro")
        expect(title).to_have_value("Aula de revisão")
        rename(page, "Minha edição em andamento")
        confirmed(page)
        page.evaluate("addRequests('member', 'invalid')")
        dialog = page.get_by_role("dialog", name="Salvar antes de abrir outro quadro?")
        expect(dialog).to_be_visible()
        page.wait_for_function("openedRequests.length === 2")
        button(dialog, "Continuar editando").click()
        aviso = page.get_by_role("dialog", name="Não foi possível abrir o quadro")
        expect(aviso).to_contain_text("incompleto")
        expect(title).to_have_value("Minha edição em andamento")
        page.evaluate("addRequests('member')")
        expect(aviso).to_be_visible()
        button(aviso, "Fechar aviso").click()
        button(dialog, "Descartar").click()
        expect(title).to_have_value("Aula de revisão")
        expect(page.locator(".doc-title small")).to_have_text("Salvo na pasta")
        assert page.evaluate("openedRequests") == [1, 2, 3, 4]
