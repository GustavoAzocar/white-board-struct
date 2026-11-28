from playwright.sync_api import expect


def check_selection_clipboard(browser, url):
    ctx = browser.new_context(permissions=["clipboard-read", "clipboard-write"])
    try:
        def editor():
            page = ctx.new_page()
            page.goto(url)
            page.get_by_role("button", name="Abrir biblioteca").click()
            page.get_by_role("button", name="Novo quadro", exact=True).click()
            return page

        source = editor()
        source.get_by_role("button", name="Fluxograma", exact=True).click()
        source.mouse.click(400, 400)
        source.get_by_role("button", name="Selecionar", exact=True).click()
        source.mouse.click(400, 400)
        shapes = source.locator('[data-kind="shape"]')
        source.keyboard.press("Control+d")
        expect(shapes).to_have_count(2)
        source.keyboard.press("Control+z")
        expect(shapes).to_have_count(1)
        source.mouse.click(400, 400)
        source.keyboard.press("Control+c")
        source.wait_for_function("async () => (await navigator.clipboard.readText()).startsWith('WhiteboardStruct/selection-v1:')")
        dest = editor()
        dest.mouse.move(420, 370)
        dest.keyboard.press("Control+v")
        expect(dest.locator('[data-kind="shape"]')).to_have_count(1)
        field = dest.get_by_label("Título do quadro")
        field.fill("Texto da aula")
        field.press("Control+a")
        field.press("Control+c")
        dest.wait_for_function("async () => (await navigator.clipboard.readText()) === 'Texto da aula'")
        field.press("Enter")
        source.bring_to_front()
        source.evaluate("""() => Object.defineProperty(navigator.clipboard, 'writeText', {
          configurable: true, value: () => Promise.reject(new DOMException('Bloqueado', 'NotAllowedError'))
        })""")
        source.keyboard.press("Control+x")
        expect(source.get_by_text("O recorte foi bloqueado.", exact=False)).to_be_visible()
        expect(shapes).to_have_count(1)
        source.keyboard.press("Control+Alt+v")
        expect(shapes).to_have_count(2)
        source.evaluate("delete navigator.clipboard.writeText")
        source.keyboard.press("Control+x")
        expect(shapes).to_have_count(1)
        source.keyboard.press("Control+z")
        expect(shapes).to_have_count(2)
    finally:
        ctx.close()
