from __future__ import annotations

import os
import re
from pathlib import Path
from urllib.parse import urljoin

import pytest
from playwright.sync_api import Page, expect

RESULTS = Path("test-results")
SIZES = [(1280, 720), (1366, 768), (1920, 1080)]


@pytest.fixture(scope="module", params=["online", "offline"])
def deck(browser, url, request):
    # Disconnect only on the cover, before any interactive slide is visited.
    offline = request.param == "offline"
    folder = RESULTS / request.param
    errors = []
    failures = request.session.testsfailed
    context = browser.new_context(viewport={"width": 1280, "height": 720})
    page = context.new_page()
    page.set_default_timeout(10000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on(
        "console", lambda msg: errors.append(msg.text) if msg.type == "error" else None
    )
    page.on(
        "response",
        lambda r: errors.append(f"{r.status} {r.url}") if r.status >= 400 else None,
    )
    context.tracing.start(screenshots=True, snapshots=True, sources=True)
    failed = True
    try:
        if offline or os.getenv("DEMO_URL"):
            page.goto(url, wait_until="domcontentloaded")
        else:
            page.goto(urljoin(url, "../"), wait_until="domcontentloaded")
            page.get_by_role("link", name="Ver", exact=True).click()
            expect(page).to_have_url(re.compile(re.escape(url)))
        expect(page.locator(".slides > section")).to_have_count(14)
        page.wait_for_function("window.Reveal?.isReady()")
        progress = page.locator(".marimo-deck-progress")
        expect(progress).to_be_visible()
        if not offline:
            inside_screen(progress)
            expect(progress.locator('[data-marimo-icon="loading"]')).to_be_visible()
            cover = page.locator(".slides > section").first.get_by_role("heading")
            expect(cover).to_be_visible()
            indicator = progress.bounding_box()
            heading = cover.bounding_box()
            assert indicator
            assert heading
            assert indicator["y"] + indicator["height"] <= heading["y"]
            page.screenshot(path=RESULTS / "projection" / "startup.png")
        expect(progress).to_have_attribute("data-state", "ready", timeout=90000)
        expect(page.locator(".demo-marimo [data-marimo-demo-status]")).to_have_text(
            ["Lista"] * 12
        )
        expect(page.locator(".slides > section").first).to_have_class(
            re.compile("present")
        )
        if offline:
            context.set_offline(True)
            page.on("requestfailed", lambda r: errors.append(f"{r.failure} {r.url}"))
        expect(progress).to_be_hidden()
        yield page
        assert not errors, errors
        failed = request.session.testsfailed > failures
    finally:
        if failed:
            folder.mkdir(parents=True, exist_ok=True)
            print("Browser errors:", errors)
            context.tracing.stop(path=folder / "deck.zip")
            page.screenshot(path=folder / "deck.png")
        context.close()


@pytest.fixture
def slide(deck: Page, url, request):
    name = request.param
    failures = request.session.testsfailed
    deck.goto(f"{url}#/{name}", wait_until="commit")
    current = deck.locator(f"section#{name}.present")
    expect(current).to_be_visible()
    yield current
    if request.session.testsfailed > failures:
        mode = "online" if deck.evaluate("navigator.onLine") else "offline"
        deck.screenshot(path=RESULTS / mode / f"{name}.png")


@pytest.mark.parametrize("slide", ["patio"], indirect=True)
def test_slider_navigation_and_reset(slide):
    toolbar = slide.locator(".marimo-demo-toolbar")
    expect(toolbar.locator('[data-marimo-icon="ready"]')).to_be_visible()
    for name, icon in [("Reiniciar", "reset"), ("Ampliar", "expand")]:
        button = toolbar.get_by_role("button", name=name, exact=True)
        expect(button).to_have_attribute("title", name)
        expect(button.locator(f'[data-marimo-icon="{icon}"]')).to_be_visible()
        assert button.locator(".marimo-icon-label").bounding_box()["width"] <= 2
    slider = slide.get_by_role("slider")
    slider.press("End")
    area = slide.get_by_role("img", name=re.compile("36 metros cuadrados"))
    expect(area).to_be_visible()
    slide.get_by_role("heading").click()
    slide.page.keyboard.press("ArrowRight")
    expect(slide.page.locator("#reproduccion.present")).to_be_visible()
    slide.page.keyboard.press("ArrowLeft")
    expect(area).to_be_visible()
    slide.get_by_role("button", name="Reiniciar").click()
    expect(slider).to_have_attribute("aria-valuenow", "3")
    expect(
        slide.get_by_role("img", name=re.compile("9 metros cuadrados"))
    ).to_be_visible()


@pytest.mark.parametrize("slide", ["reproduccion"], indirect=True)
def test_pause_on_slide_change(slide):
    shape = slide.page.locator("#reproduccion .ampliacion")
    slide.get_by_role("switch").click()
    expect(shape).to_have_css("animation-play-state", "running")
    slide.get_by_role("heading").click()
    slide.page.keyboard.press("ArrowRight")
    expect(shape).to_have_css("animation-play-state", "paused")
    slide.page.keyboard.press("ArrowLeft")
    expect(shape).to_have_css("animation-play-state", "running")
    slide.get_by_role("switch").click()


@pytest.mark.parametrize("slide", ["dimensiones"], indirect=True)
def test_radio_keyboard(slide):
    slide.get_by_role("radio", name="Base").press("ArrowRight")
    expect(slide.get_by_role("radio", name="Altura")).to_be_checked()
    slide.page.keyboard.press("ArrowRight")
    expect(slide.get_by_role("radio", name="Ambas")).to_be_checked()
    expect(
        slide.get_by_role("img", name=re.compile("36 metros cuadrados"))
    ).to_be_visible()


@pytest.mark.parametrize("slide", ["copias"], indirect=True)
def test_step_button(slide):
    button = slide.get_by_role("button", name="Siguiente paso")
    button.click()
    button.press("Space")
    button.press("Enter")
    expect(slide.get_by_role("img", name=re.compile("Paso 4 de 4"))).to_be_visible()


@pytest.mark.parametrize("slide", ["comparacion"], indirect=True)
def test_scale(slide):
    slide.get_by_role("slider").press("End")
    expect(
        slide.get_by_role("img", name="La valla se multiplica por 3 y el suelo por 9")
    ).to_be_visible()


@pytest.mark.parametrize("slide", ["valla"], indirect=True)
def test_expanded_dropdown(slide):
    page = slide.page
    slide.get_by_role("checkbox").check()
    slide.get_by_role("button", name="Ampliar").click()
    trigger = slide.get_by_role("button", name="Forma del patio")
    trigger.click()
    menu = page.get_by_role("combobox")
    expect(menu).to_be_focused()
    menu.press("ArrowDown")
    menu.press("ArrowDown")
    menu.press("Enter")
    expect(
        slide.get_by_role("img", name=re.compile("32 metros cuadrados"))
    ).to_be_visible()
    trigger.click()
    menu.press("Escape")
    expect(menu).to_be_hidden()
    expect(page.locator(".reveal.overview")).to_have_count(0)
    expect(slide.get_by_role("button", name="Cerrar")).to_be_visible()
    page.keyboard.press("Escape")
    expect(slide.get_by_role("button", name="Ampliar")).to_be_visible()


@pytest.mark.parametrize("slide", ["intervalo"], indirect=True)
def test_range(slide):
    slide.get_by_role("slider", name="Maximum").press("End")
    for _ in range(3):
        slide.get_by_role("slider", name="Minimum").press("ArrowRight")
    expect(
        slide.get_by_role("img", name=re.compile("45 metros cuadrados"))
    ).to_be_visible()


@pytest.mark.parametrize("slide", ["capas"], indirect=True)
def test_layers(slide):
    slide.get_by_role("button", name="Capas").click()
    for label, area in [("Franja lateral", 21), ("Esquina", 25)]:
        slide.page.get_by_text(label, exact=True).filter(visible=True).click()
        expect(
            slide.get_by_role("img", name=re.compile(f"Área visible de {area} "))
        ).to_be_visible()
    slide.page.keyboard.press("Escape")
    expect(slide.page.locator(".reveal.overview")).to_have_count(0)


@pytest.mark.parametrize("slide", ["impares"], indirect=True)
def test_number(slide):
    number = slide.get_by_role("textbox", name=re.compile("Baldosas por lado"))
    number.press("ArrowUp")
    number.press("ArrowUp")
    expect(
        slide.get_by_role("img", name=re.compile("añade 11 baldosas"))
    ).to_be_visible()


@pytest.mark.parametrize("slide", ["curva"], indirect=True)
def test_curve(slide):
    slide.get_by_role("slider").press("End")
    expect(slide.get_by_text("Valla × 3", exact=True)).to_be_visible()
    expect(slide.get_by_text("Suelo × 9", exact=True)).to_be_visible()


@pytest.mark.parametrize("slide", ["altair"], indirect=True)
def test_altair_tooltips(slide):
    chart = slide.frame_locator("iframe")
    for base in (4, 8):
        chart.locator(f'[aria-label^="Base (m): {base};"]').first.hover()
        expect(chart.get_by_text("32", exact=True)).to_be_visible()


@pytest.mark.parametrize("slide", ["plotly"], indirect=True)
def test_plotly_zoom(slide):
    graph = slide.locator(".js-plotly-plot")
    ticks = graph.locator(".xtick text")
    expect(ticks.last).to_have_text("9")
    plot = graph.locator(".nsewdrag")
    box = plot.bounding_box()
    assert box
    mouse = slide.page.mouse
    mouse.move(box["x"] + box["width"] * 0.35, box["y"] + box["height"] * 0.2)
    mouse.down()
    mouse.move(box["x"] + box["width"] * 0.75, box["y"] + box["height"] * 0.8, steps=10)
    mouse.up()
    expect(ticks.last).not_to_have_text("9")
    plot.dblclick()
    expect(ticks.last).to_have_text("9")


def inside_screen(locator):
    expect(locator).to_be_visible()
    box = locator.bounding_box()
    size = locator.page.viewport_size
    assert box, locator
    assert size
    for axis, span in (("x", "width"), ("y", "height")):
        assert -1 <= box[axis] <= size[span] - box[span] + 1, (locator, box, size)


@pytest.mark.parametrize(("width", "height"), SIZES)
def test_projection(deck, url, width, height):
    if not deck.evaluate("navigator.onLine"):
        # The interaction suite already covers these slides without network.
        # Exercise the history guard before checking the offline layout.
        deck.goto(url + "#/patio", wait_until="commit")
        expect(deck.locator("#patio.present")).to_be_visible()
        deck.goto(url + "#/curva", wait_until="commit")
        expect(deck.locator("#curva.present")).to_be_visible()
        deck.go_back(wait_until="commit")
        expect(deck.locator("#patio.present")).to_be_visible()
        deck.go_forward(wait_until="commit")
        expect(deck.locator("#curva.present")).to_be_visible()
    deck.set_viewport_size({"width": width, "height": height})
    names = deck.locator("section:has(.demo-marimo)").evaluate_all(
        "slides=>slides.map(s=>s.id)"
    )
    assert len(names) == 12
    for name in names:
        deck.goto(f"{url}#/{name}", wait_until="commit")
        slide = deck.locator(f"#{name}.present")
        expect(slide).to_be_visible()
        inside_screen(slide.get_by_role("heading"))
        for expanded in (False, True):
            if expanded:
                slide.get_by_role("button", name="Ampliar").click()
            inside_screen(slide.locator(".marimo-demo-toolbar"))
            for element in slide.locator(
                'marimo-ui-element :is(button, input, [role=slider], [role=radio]):visible, svg[role="img"]:visible, iframe:visible, .js-plotly-plot:visible'
            ).all():
                inside_screen(element)
            if name == "valla":
                slide.get_by_role("button", name="Forma del patio").click()
                inside_screen(
                    deck.get_by_role("dialog")
                    .filter(has=deck.get_by_role("combobox"))
                    .last
                )
                deck.keyboard.press("Escape")
                expect(deck.get_by_role("combobox")).to_be_hidden()
            if name in {"plotly", "valla", "altair"} and deck.evaluate(
                "navigator.onLine"
            ):
                deck.screenshot(
                    path=RESULTS
                    / "projection"
                    / f"{width}-{name}-{'expanded' if expanded else 'normal'}.png"
                )
            if expanded:
                slide.get_by_role("button", name="Cerrar").click()
    deck.set_viewport_size({"width": 1280, "height": 720})
