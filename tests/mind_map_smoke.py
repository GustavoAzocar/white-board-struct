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
    return map_on(page).get_by_role("img", name=label, exact=True)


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
    page.keyboard.press("Enter")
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
