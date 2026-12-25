"""Opt-in Playwright measurements. Keep tracing and page screenshots off the hot path."""

import json
import math
import os
import platform
import re
from pathlib import Path
from statistics import median

from playwright.sync_api import expect

RESULTS = Path("test-results")
PROBE = Path(__file__).with_name("latency.js").read_text(encoding="utf-8")


def action(page, slide, name, i):
    """Prepare before starting the clock. Alternate targets to require a new result."""
    odd = i % 2
    key = "Home" if odd else "End"
    event = "keydown"
    if name in ("patio", "comparacion", "curva", "intervalo"):
        slider = slide.get_by_role("slider")
        if name == "intervalo":
            slider = slide.get_by_role("slider", name="Maximum")
            key = "ArrowLeft" if odd else "ArrowRight"
        expected = {
            "patio": ("36 metros cuadrados", "9 metros cuadrados"),
            "comparacion": ("suelo por 9", "suelo por 1"),
            "curva": ("lado por 3", "lado por 1"),
            "intervalo": ("añaden 40 metros", "añaden 27 metros"),
        }[name][odd]

        def send():
            return slider.press(key)
    elif name == "reproduccion":
        expected = "paused" if odd else "running"
        event = "click"
        send = slide.get_by_role("switch").click
    elif name == "dimensiones":
        control = slide.get_by_role("radio", name="Altura" if odd else "Base")
        expected = "6 por 3" if odd else "3 por 6"
        key = "ArrowLeft" if odd else "ArrowRight"

        def send():
            return control.press(key)
    elif name == "copias":
        expected = f"Paso {(i + 1) % 4 + 1} de 4"
        event = "click"
        send = slide.get_by_role("button", name="Siguiente paso").click
    elif name == "valla":
        slide.get_by_role("button", name="Forma del patio").click()
        combo = page.get_by_role("combobox")
        expect(combo).to_be_focused()
        combo.press("ArrowUp" if odd else "ArrowDown")
        expected = "área de 20" if odd else "área de 27"

        def send():
            return combo.press("Enter")
    elif name == "capas":
        if not page.get_by_role("dialog").is_visible():
            slide.get_by_role("button", name="Capas").click()
        expected = "visible de 15" if odd else "visible de 21"
        event = "click"
        send = (
            page.get_by_role("dialog")
            .get_by_text("Franja lateral", exact=True)
            .filter(visible=True)
            .last.click
        )
    elif name == "impares":
        number = slide.get_by_role("textbox", name=re.compile("Baldosas por lado"))
        expected = "añade 7" if odd else "añade 9"

        def send():
            return number.press("ArrowDown" if odd else "ArrowUp")
    elif name == "altair":
        chart = slide.frame_locator("iframe")
        base, expected = (6, "36") if odd else (4, "32")
        event = "mousemove"
        send = chart.locator(f'[aria-label^="Base (m): {base};"]').first.hover
    else:
        assert name == "plotly"
        plot = slide.locator(".nsewdrag")
        box = plot.bounding_box()
        assert box
        mouse = page.mouse
        mouse.move(box["x"] + box["width"] * 0.35, box["y"] + box["height"] * 0.2)
        mouse.down()
        mouse.move(
            box["x"] + box["width"] * 0.75, box["y"] + box["height"] * 0.8, steps=8
        )
        event, expected, send = "mouseup", "zoom", mouse.up
    return event, expected, send


def test_interaction_latency(browser, url):
    count = int(os.getenv("DEMO_SAMPLES", "20"))
    assert count >= 2
    RESULTS.mkdir(exist_ok=True)
    report = {
        "platform": platform.system(),
        "version": browser.version,
        "channel": os.getenv("DEMO_BROWSER", "chromium"),
        "samples": count,
        "results": {},
    }
    path = RESULTS / "latency.json"
    page = browser.new_page(viewport={"width": 1366, "height": 768})
    page.set_default_timeout(6500)
    page.on("pageerror", lambda err: print("pageerror", err))
    try:
        page.goto(url, wait_until="domcontentloaded")
        expect(page.locator(".marimo-deck-progress")).to_have_attribute(
            "data-state", "ready", timeout=90000
        )
        expect(page.locator(".slides > section").first).to_have_class(
            re.compile("present")
        )
        report["cover_ready_ms"] = page.evaluate(
            'performance.getEntriesByName("marimo-demos-ready")[0].startTime'
        )
        names = page.locator("section:has(.demo-marimo)").evaluate_all(
            "els=>els.map(el=>el.id)"
        )
        assert len(names) == 12
        expect(page.locator(".marimo-deck-progress")).to_be_hidden()
        for name in names:
            page.goto(f"{url}#/{name}", wait_until="commit")
            slide = page.locator(f"#{name}.present")
            expect(slide).to_be_visible()
            samples = []
            print(name, flush=True)
            for i in range(count + 1):
                event, expected, send = action(page, slide, name, i)
                slide.evaluate(PROBE, [name, event, expected, i == 0])
                send()
                result = page.evaluate("window.demoSample")
                assert "error" not in result, (name, i, result)
                samples.append(result)
                if name == "plotly":
                    slide.get_by_role("button", name="Reset axes").click()
                    expect(slide.locator(".xtick text").last).to_have_text("9")
            if name == "capas":
                page.keyboard.press("Escape")
            values = sorted(item["frame"] for item in samples[1:])
            row = {
                "first": samples[0]["frame"],
                "median": median(values),
                "p95": values[math.ceil(0.95 * count) - 1],
                "max": max(values),
                "raw": samples,
            }
            report["results"][name] = row
            print({k: v for k, v in row.items() if k != "raw"}, flush=True)
            path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    except Exception:
        page.screenshot(path=RESULTS / "latency-failure.png")
        raise
    finally:
        page.close()
