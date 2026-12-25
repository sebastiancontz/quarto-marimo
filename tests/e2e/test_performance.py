import json
import os
import platform
import re
from pathlib import Path
from statistics import median
from urllib.parse import urlsplit

from playwright.sync_api import expect

RESULTS = Path("test-results")


def measure(page, url):
    timing = {}
    page.set_default_timeout(90000)
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_function("window.Reveal?.isReady()")
    page.keyboard.press("ArrowRight")
    slide = page.locator("#patio.present")
    expect(slide).to_be_visible()
    timing["navigation"] = page.evaluate("performance.now()")
    slide.locator('[data-marimo-demo-status="ready"]').wait_for()
    slide.get_by_role("slider").press("End")
    slide.get_by_role("img", name=re.compile("36 metros cuadrados")).wait_for()
    timing["first_response"] = page.evaluate("performance.now()")
    expect(page.locator('[data-marimo-demo-status="ready"]')).to_have_count(
        12, timeout=90000
    )
    timing["all_ready"] = page.evaluate(
        """() => performance.getEntriesByName("marimo-demos-ready")[0]?.startTime"""
    )
    assert timing["all_ready"] is not None
    timing["requests"] = page.evaluate(
        "performance.getEntriesByType('resource').length"
    )
    return timing


def test_startup(browser, url):
    RESULTS.mkdir(exist_ok=True)
    samples = []
    report = {
        "platform": platform.system(),
        "browser": os.getenv("DEMO_BROWSER", "chromium"),
        "version": browser.version,
        "samples": samples,
        "host": urlsplit(url).hostname,
        "path": urlsplit(url).path,
    }
    runs = int(os.getenv("DEMO_RUNS", "1"))
    assert runs > 0
    for _ in range(runs):
        context = browser.new_context(viewport={"width": 1280, "height": 720})
        try:
            for cache in ("cold", "warm"):
                page = context.new_page()
                page.add_init_script("performance.setResourceTimingBufferSize(2000)")
                try:
                    timing = measure(page, url)
                except Exception:
                    page.screenshot(path=RESULTS / f"startup-{cache}.png")
                    raise
                samples.append(dict(cache=cache, **timing))
                page.close()
                (RESULTS / "performance.json").write_text(json.dumps(report, indent=2))
        finally:
            context.close()
    for cache in ("cold", "warm"):
        report[cache] = {}
        for key, target in (("first_response", 10000), ("all_ready", 30000)):
            values = [s[key] for s in samples if s["cache"] == cache]
            report[cache][key] = {
                "median_ms": median(values),
                "worst_ms": max(values),
                "target_ms": target,
                "met": max(values) < target,
            }
    (RESULTS / "performance.json").write_text(json.dumps(report, indent=2))
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with Path(os.environ["GITHUB_STEP_SUMMARY"]).open(
            "a", encoding="utf-8"
        ) as summary:
            for cache in ("cold", "warm"):
                for key, metric in report[cache].items():
                    state = "met" if metric["met"] else "missed"
                    print(
                        f"- {cache}, {key}: median {metric['median_ms']:.0f} ms, "
                        f"worst {metric['worst_ms']:.0f} ms, "
                        f"{metric['target_ms']} ms target {state}",
                        file=summary,
                    )
    print(report)
    if os.getenv("DEMO_STRICT_PERF") == "1":
        assert all(m["met"] for k in ("cold", "warm") for m in report[k].values()), (
            report
        )
