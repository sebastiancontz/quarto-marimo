from pathlib import Path

import pytest
from playwright.sync_api import expect


@pytest.mark.parametrize("persistent", [False, True], ids=["transient", "persistent"])
def test_chart_recovery(browser, url, persistent):
    """Fail a real dependency while keeping the shared Python session alive."""
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    attempts = []
    blocked = True

    def intercept(route):
        attempts.append(route.request.url)
        if blocked:
            route.abort()
        else:
            route.continue_()

    page.route("**/npm/vega-embed@*", intercept)
    try:
        page.goto(url + "#/altair", wait_until="domcontentloaded")
        slide = page.locator("#altair.present")
        progress = page.locator(".marimo-deck-progress")
        expect(progress).to_be_visible()
        expect(slide).to_be_visible()
        expect(page.locator('[data-marimo-demo-status="ready"]')).to_have_count(
            11, timeout=90000
        )
        expect(progress).not_to_have_attribute("data-state", "ready")
        blocked = persistent
        if persistent:
            expect(progress).to_have_attribute("data-state", "static", timeout=65000)
            expect(progress.locator('[data-marimo-icon="static"]')).to_be_visible()
            expect(slide.locator('[data-marimo-icon="static"]')).to_be_visible()
            expect(slide.locator(".marimo-summary")).to_be_visible()
            expect(slide.locator("iframe")).to_be_hidden()
            page.screenshot(path=Path("test-results/projection/fallback.png"))
            blocked = False
            slide.get_by_role("button", name="Reintentar").click()
        expect(progress).to_have_attribute("data-state", "ready", timeout=45000)
        assert len(attempts) >= 2
        expect(slide.frame_locator("iframe").locator(".mark-rect path")).to_have_count(
            11
        )
        expect(slide.locator(".marimo-summary")).to_be_hidden()
        expect(slide.get_by_role("button", name="Reintentar")).to_be_hidden()
        assert (
            page.evaluate("performance.getEntriesByType('navigation')[0].type")
            == "navigate"
        )
    except Exception:
        print("Vega requests", attempts)
        print(page.locator(".marimo-deck-progress").text_content())
        page.screenshot(path=Path(f"test-results/recovery-{persistent}.png"))
        raise
    finally:
        page.close()
