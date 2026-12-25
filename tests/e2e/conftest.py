import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "_site/demo-site"


@pytest.fixture(scope="session")
def url():
    external = os.getenv("DEMO_URL")
    if external:
        yield external
        return
    path = "quarto-marimo/ediciones/2026/clases/cuadrados.html"
    if not (SITE / path).is_file():
        pytest.fail("Run pixi run render-demo or provide DEMO_URL")
    handler = partial(SimpleHTTPRequestHandler, directory=str(SITE))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/{path}"
        finally:
            server.shutdown()
            thread.join()


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=os.getenv("DEMO_BROWSER"))
        yield browser
        browser.close()
