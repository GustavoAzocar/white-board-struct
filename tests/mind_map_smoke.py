"""Percurso de um mapa mental no editor e no arquivo portátil."""

import json
import re
from zipfile import ZipFile

from playwright.sync_api import expect


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def map_on(page):
    return page.locator('[data-kind="mind-map"]')


def topic_on(page, label):
    return map_on(page).get_by_role("treeitem", name=label, exact=True)


def name_topic(page, label):
    field = page.get_by_role("textbox", name="Nome do tópico")
    expect(field).to_be_focused()
    field.fill(label)
    field.press("Enter")
    expect(page.get_by_role("dialog")).to_have_count(0)


def build_example(page):
    button(page, "Novo quadro").click()
    title = page.get_by_label("Título do quadro")
    title.fill("Aula de fundações")
    title.press("Enter")
    canvas = page.get_by_test_id("canvas")
    ink = page.locator('[data-kind="ink"]')
    origin = canvas.bounding_box()
    x, y = origin["x"] + 200, origin["y"] + 160
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 35, y - 30, steps=5)
    page.mouse.move(x + 70, y, steps=5)
    page.mouse.move(x, y, steps=5)
    page.mouse.up()
    expect(ink).to_have_count(1)
    stroke = ink.get_attribute("data-item")

    button(page, "Mapa mental").click()
    canvas.click(position={"x": 365, "y": 330})
    field = page.get_by_role("textbox", name="Nome do tópico")
    field.fill("Tema cancelado")
    field.press("Escape")
    expect(map_on(page)).to_have_count(0)
    canvas.click(position={"x": 365, "y": 330})
    name_topic(page, "Fundações de edifícios")
    topic_on(page, "Fundações de edifícios").click()
    page.keyboard.press("F2")
    name_topic(page, "Fundações")
    expect(topic_on(page, "Fundações")).to_be_visible()
    button(page, "Adicionar ramo").click()
    name_topic(page, "Rasas")
    topic_on(page, "Fundações").click()
    button(page, "Adicionar ramo").click()
    name_topic(page, "Profundas")
    topic_on(page, "Rasas").dblclick()
    name_topic(page, "Rasas e diretas")
    expect(topic_on(page, "Rasas e diretas")).to_be_visible()
    expect(topic_on(page, "Fundações")).to_be_visible()

    page.keyboard.press("Control+z")
    expect(topic_on(page, "Rasas")).to_be_visible()
    expect(topic_on(page, "Rasas e diretas")).to_have_count(0)
    expect(ink).to_have_attribute("data-item", stroke)
    page.keyboard.press("Control+Shift+z")
    expect(topic_on(page, "Rasas e diretas")).to_be_visible()
    names = map_on(page).locator("[data-topic]").evaluate_all(
        "(nodes) => nodes.map((node) => [node.getAttribute('aria-label'), node.getAttribute('transform')])"
    )
    assert [name for name, _ in names] == ["Fundações", "Rasas e diretas", "Profundas"], names
    assert topic_on(page, "Rasas e diretas").bounding_box()["y"] < topic_on(page, "Profundas").bounding_box()["y"]

    original = map_on(page).get_attribute("transform")
    root = topic_on(page, "Fundações").bounding_box()
    x, y = root["x"] + root["width"] / 2, root["y"] + root["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 40, y + 28, steps=8)
    page.mouse.up()
    assert map_on(page).get_attribute("transform") != original
    expect(ink).to_have_attribute("data-item", stroke)
    return stroke


def package_map(path, stroke):
    with ZipFile(path) as archive:
        manifest = json.loads(archive.read("board.json"))
        card = json.loads(archive.read("card.json"))
    assert manifest["version"] == 2
    items = manifest["board"]["items"]
    assert items[0]["id"] == stroke and items[0]["kind"] == "ink"
    map_item = next(item for item in items if item["kind"] == "mind-map")
    root, shallow, deep = map_item["topics"]
    assert root["id"] == map_item["rootId"] and root["parentId"] is None
    assert shallow["parentId"] == deep["parentId"] == root["id"]
    assert [topic["label"] for topic in map_item["topics"]] == ["Fundações", "Rasas e diretas", "Profundas"]
    assert card["count"] == 2 and card["preview"].startswith("data:image/")
    return map_item


def expect_package_on(page, map_item, stroke):
    expect(map_on(page)).to_have_attribute("data-item", map_item["id"])
    expect(page.locator('[data-kind="ink"]')).to_have_attribute("data-item", stroke)
    x, y = map_item["x"], map_item["y"]
    transform = map_on(page).get_attribute("transform")
    coordinates = tuple(float(value) for value in transform.removeprefix("translate(").removesuffix(")").split())
    assert coordinates == (x, y)
    for topic in map_item["topics"]:
        expect(topic_on(page, topic["label"])).to_have_attribute("data-topic", topic["id"])


def check_mind_map(browser, url, output):
    errors = []
    with browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True) as first:
        page = first.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        button(page, "Abrir biblioteca").click()
        stroke = build_example(page)
        button(page, "Salvar").click()
        expect(page.get_by_text("Salvo na pasta", exact=True)).to_be_visible()
        with page.expect_download() as exported:
            button(page, "Exportar").click()
        path = output / exported.value.suggested_filename
        exported.value.save_as(path)
        map_item = package_map(path, stroke)
        button(page, "Voltar para Meus quadros").click()
        saved = page.get_by_role("button", name=re.compile("Aula de fundações"))
        expect(saved.locator('img[src^="data:image/"]')).to_be_visible()
        saved.click()
        expect_package_on(page, map_item, stroke)

    with browser.new_context(viewport={"width": 1024, "height": 768}) as other:
        page = other.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        button(page, "Abrir biblioteca").click()
        other.set_offline(True)
        page.get_by_label("Abrir arquivo de quadro").set_input_files(str(path))
        expect_package_on(page, map_item, stroke)
        button(page, "Salvar").click()
        expect(page.get_by_text("Salvo na pasta", exact=True)).to_be_visible()
    assert not errors, errors


def check_mind_map_keyboard(browser, url, output):
    with browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True) as context:
        page = context.new_page()
        page.goto(url)
        button(page, "Abrir biblioteca").click()
        button(page, "Novo quadro").click()
        canvas = page.get_by_test_id("canvas")
        button(page, "Mapa mental").click()
        canvas.click(position={"x": 365, "y": 330})
        name_topic(page, "Materiais")
        root = topic_on(page, "Materiais")
        expect(root).to_be_focused()
        expect(root).to_have_attribute("aria-level", "1")

        button(page, "Diminuir zoom").click()
        button(page, "Diminuir zoom").click()
        expect(button(page, "Restaurar zoom de 100%")).to_have_text("64%")
        canvas.press("Tab")
        expect(root).to_be_focused()

        def create(shortcut, label, level):
            page.keyboard.press(shortcut)
            name_topic(page, label)
            topic = topic_on(page, label)
            expect(topic).to_be_focused()
            expect(topic).to_have_attribute("aria-level", str(level))
            expect(topic).to_have_attribute("aria-selected", "true")
            return topic

        concrete = create("Enter", "Concreto", 2)
        create("Enter", "Aço", 2)
        page.keyboard.press("ArrowUp")
        expect(concrete).to_be_focused()
        aggregate = create("Tab", "Agregados", 3)
        page.keyboard.press("ArrowLeft")
        expect(concrete).to_be_focused()
        wood = create("Shift+Enter", "Madeira", 2)
        assert wood.bounding_box()["y"] < concrete.bounding_box()["y"]
        expect(wood).to_have_attribute("aria-posinset", "1")
        expect(concrete).to_have_attribute("aria-posinset", "2")
        expect(concrete).to_have_attribute("aria-setsize", "3")

        page.keyboard.press("ArrowDown")
        expect(concrete).to_be_focused()
        page.keyboard.press("ArrowRight")
        expect(aggregate).to_be_focused()
        page.keyboard.press("ArrowLeft")
        expect(concrete).to_be_focused()
        page.keyboard.press("F2")
        field = page.get_by_role("textbox", name="Nome do tópico")
        expect(field).to_be_focused()
        field.fill("tensão")
        field.press("Shift+Enter")
        field.press("d")
        expect(field).to_have_value("tensão\nd")
        field.dispatch_event("keydown", {"key": "Enter", "isComposing": True, "bubbles": True})
        expect(field).to_be_focused()
        field.press("Escape")
        expect(concrete).to_be_focused()
        expect(topic_on(page, "tensão d")).to_have_count(0)
        page.keyboard.press("F2")
        field.fill("tensão")
        field.press("Shift+Enter")
        field.press("d")
        field.press("Enter")
        tension = topic_on(page, re.compile("tensão\\s+d"))
        expect(tension).to_be_focused()

        expect(map_on(page).locator("[data-topic]")).to_have_count(5)
        page.keyboard.press("Control+z")
        expect(concrete).to_be_focused()
        page.keyboard.press("Control+Shift+z")
        expect(tension).to_be_focused()
        page.keyboard.press("Shift+Tab")
        expect(canvas).to_be_focused()
        page.keyboard.press("Tab")
        expect(tension).to_be_focused()
        page.keyboard.press("Escape")
        expect(button(page, "Selecionar")).to_be_focused()
        page.keyboard.press("Tab")
        expect(button(page, "Mover quadro")).to_be_focused()
        button(page, "Texto").click()
        canvas.click(position={"x": 200, "y": 270})
        regular = page.get_by_label("Texto no quadro")
        regular.fill("linha")
        regular.press("Enter")
        regular.press("b")
        expect(regular).to_have_value("linha\nb")
        regular.press("Control+Enter")
        expect(page.locator('[data-kind="text"] tspan')).to_have_text(["linha", "b"])

        with page.expect_download() as exported:
            button(page, "Exportar").click()
        path = output / exported.value.suggested_filename
        exported.value.save_as(path)
        with ZipFile(path) as archive:
            manifest = json.loads(archive.read("board.json"))
        map_item = next(item for item in manifest["board"]["items"] if item["kind"] == "mind-map")
        root_topic, wood_topic, concrete_topic, steel_topic, aggregate_topic = map_item["topics"]
        assert [topic["label"] for topic in map_item["topics"]] == ["Materiais", "Madeira", "tensão\nd", "Aço", "Agregados"]
        assert wood_topic["parentId"] == concrete_topic["parentId"] == steel_topic["parentId"] == root_topic["id"]
        assert aggregate_topic["parentId"] == concrete_topic["id"]
        button(page, "Voltar para Meus quadros").click()
        button(page, "Descartar").click()
        page.get_by_label("Abrir arquivo de quadro").set_input_files(str(path))
        reopened = topic_on(page, re.compile("tensão\\s+d"))
        expect(reopened).to_have_attribute("data-topic", concrete_topic["id"])
        expect(reopened).to_have_attribute("aria-level", "2")


def check_mind_map_touch(browser, url):
    with browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True) as context:
        page = context.new_page()
        page.goto(url)
        button(page, "Abrir biblioteca").tap()
        button(page, "Novo quadro").tap()
        button(page, "Mapa mental").tap()
        page.get_by_test_id("canvas").tap(position={"x": 165, "y": 330})
        name_topic(page, "Materiais")
        button(page, "Adicionar ramo").tap()
        name_topic(page, "Concreto")
        button(page, "Irmão abaixo").tap()
        name_topic(page, "Aço")
        expect(topic_on(page, "Concreto")).to_have_attribute("aria-level", "2")
        expect(topic_on(page, "Aço")).to_have_attribute("aria-level", "2")
