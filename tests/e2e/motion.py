"""Measure CSS motion and continuous mouse drags in an already loaded deck."""

import itertools
import json
import math
import os
import platform
import re
from pathlib import Path
from statistics import median

from playwright.sync_api import expect

RESULTS = Path("test-results")
ANIMATION = Path(__file__).with_name("animation.js").read_text(encoding="utf-8")
DRAG = Path(__file__).with_name("drag.js").read_text(encoding="utf-8")


def stats(values):
    values = sorted(values)
    if not values:
        return None
    return {
        "count": len(values),
        "median": median(values),
        "p95": values[math.ceil(0.95 * len(values)) - 1],
        "max": max(values),
    }


def cadence(timestamps):
    intervals = [b - a for series in timestamps for a, b in itertools.pairwise(series)]
    period = median(intervals)
    return {
        "fps": 1000 * len(intervals) / sum(intervals),
        "interval_ms": stats(intervals),
        "long_gaps": sum(dt > period * 1.5 for dt in intervals),
        "missed_estimate": sum(max(0, round(dt / period) - 1) for dt in intervals),
    }


def play(slide):
    shape = slide.locator(".ampliacion")
    shape.evaluate(ANIMATION, 12400)
    slide.get_by_role("switch").click()
    result = slide.page.evaluate("window.motionResult")
    frames = result["frames"]
    assert max(f["width"] for f in frames) > 1.98 * result["initial"]
    assert (
        min(f["width"] for f in frames if f["elapsed"] > 11000)
        < 1.1 * result["initial"]
    )
    playing = [f for f in frames if f["running"]]
    return {
        "start_ms": playing[0]["elapsed"],
        "first_pixel_ms": next(
            f["elapsed"] for f in frames if abs(f["width"] - result["initial"]) >= 1
        ),
        **cadence([[f["timestamp"] for f in playing]]),
        "raw": result,
    }


def drag(slide, index, goal, steps):
    thumb = slide.get_by_role("slider").nth(index)
    # The track spans the full scale even though the thumb is inset at both ends.
    track = thumb.locator('xpath=ancestor::*[@data-orientation="horizontal"][1]')
    bar = track.bounding_box()
    box = thumb.bounding_box()
    assert bar
    assert box
    lo = float(thumb.get_attribute("aria-valuemin"))
    hi = float(thumb.get_attribute("aria-valuemax"))
    x = bar["x"] + bar["width"] * (goal - lo) / (hi - lo)
    y = box["y"] + box["height"] / 2
    mouse = slide.page.mouse
    mouse.move(box["x"] + box["width"] / 2, y)
    slide.evaluate(DRAG, [index, goal])
    mouse.down()
    try:
        mouse.move(x, y, steps=steps)
    finally:
        mouse.up()
    result = slide.page.evaluate("window.dragResult")
    assert not result["error"], (goal, result["changes"][-2:], result["outputs"][-2:])
    assert result["changes"][-1]["value"] == goal
    assert result["outputs"][-1]["value"] == goal
    assert result["moves"] > 1
    return result


def summarize(runs):
    delays = []
    count = 0
    for run in runs:
        changes = run["changes"]
        count += len(changes)
        for out in run["outputs"]:
            match = next(
                c
                for c in reversed(changes)
                if c["value"] == out["value"] and c["input"] <= out["detected"]
            )
            delays.append(out["frame"] - match["input"])
    return {
        "inputs": count,
        "during_drag": cadence(
            [[t for t in r["frames"] if r["down"] <= t <= r["up"]] for r in runs]
        ),
        "response_ms": stats(delays),
        "thumb_ms": stats(
            [c["thumb"] - c["input"] for r in runs for c in r["changes"]]
        ),
        "duration_ms": stats([r["up"] - r["down"] for r in runs]),
        "after_release_ms": stats(
            [max(0, r["outputs"][-1]["frame"] - r["up"]) for r in runs]
        ),
        "raw": runs,
    }


def test_motion(browser, url):
    RESULTS.mkdir(exist_ok=True)
    page = browser.new_page(viewport={"width": 1366, "height": 768})
    page.set_default_timeout(8000)
    report = {
        "platform": platform.system(),
        "channel": os.getenv("DEMO_BROWSER", "chromium"),
        "version": browser.version,
        "drags": {},
    }
    try:
        page.goto(url, wait_until="domcontentloaded")
        expect(page.locator(".marimo-deck-progress")).to_have_attribute(
            "data-state", "ready", timeout=90000
        )
        expect(page.locator("section").first).to_have_class(re.compile("present"))
        expect(page.locator(".marimo-deck-progress")).to_be_hidden()
        page.goto(url + "#/reproduccion", wait_until="commit")
        report["animation"] = play(page.locator("#reproduccion.present"))
        print({k: v for k, v in report["animation"].items() if k != "raw"}, flush=True)
        for name, index, lo, hi in [
            ("patio", 0, 3, 6),
            ("comparacion", 0, 1, 3),
            ("curva", 0, 1, 3),
            ("intervalo", 1, 4, 9),
            ("intervalo", 0, 1, 8),
        ]:
            page.goto(url + "#/" + name, wait_until="commit")
            slide = page.locator(f"#{name}.present")
            expect(slide).to_be_visible()
            key = f"{name}-{index}"
            print(key, flush=True)
            thumb = slide.get_by_role("slider").nth(index)
            if float(thumb.get_attribute("aria-valuenow")) != lo:
                drag(slide, index, lo, 20)
            for steps in (60, 18):
                runs = [
                    drag(slide, index, target, steps)
                    for target in (hi, lo) * int(os.getenv("DEMO_SWEEPS", "3"))
                ]
                summary = summarize(runs)
                report["drags"][f"{key}-{steps}"] = summary
                print(
                    steps, {k: v for k, v in summary.items() if k != "raw"}, flush=True
                )
            if name == "intervalo" and index == 1:
                drag(slide, index, hi, 20)
    except Exception:
        page.screenshot(path=RESULTS / "motion-error.png")
        raise
    finally:
        (RESULTS / "motion.json").write_text(
            json.dumps(report, indent=2), encoding="utf-8"
        )
        page.close()
