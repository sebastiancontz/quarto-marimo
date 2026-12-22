import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import { parseHTML } from "linkedom";
import { initRevealJsDemoExpand } from "../../src/browser/revealjs-expand.ts";

type ObserverCtor = typeof MutationObserver;

interface StaticFallbackHarness {
  document: Document;
  window: Window;
  activeObservers: number;
  totalDisconnects: number;
  setOnline(online: boolean): void;
}

function createStaticHarness(
  html: string,
  initialOnline = true,
): StaticFallbackHarness {
  const parsed = parseHTML(html);
  const doc = parsed.document as Document;
  const win = parsed.window as unknown as Window & {
    MutationObserver: ObserverCtor;
  };
  const RealMutationObserver = win.MutationObserver;
  let online = initialOnline;

  const harness: StaticFallbackHarness = {
    document: doc,
    window: win,
    activeObservers: 0,
    totalDisconnects: 0,
    setOnline(next: boolean) {
      online = next;
    },
  };

  class SpyMutationObserver {
    #inner: MutationObserver;
    #connected = false;

    constructor(callback: MutationCallback) {
      this.#inner = new RealMutationObserver(callback);
    }

    observe(target: Node, options?: MutationObserverInit): void {
      this.#inner.observe(target, options);
      if (!this.#connected) {
        this.#connected = true;
        harness.activeObservers += 1;
      }
    }

    disconnect(): void {
      this.#inner.disconnect();
      if (this.#connected) {
        this.#connected = false;
        harness.activeObservers -= 1;
        harness.totalDisconnects += 1;
      }
    }

    takeRecords(): MutationRecord[] {
      return this.#inner.takeRecords();
    }
  }

  const navProxy = {
    get onLine(): boolean {
      return online;
    },
  };

  const proxiedWin = new Proxy(win, {
    get(target, prop) {
      if (prop === "MutationObserver") {
        return SpyMutationObserver;
      }
      if (prop === "navigator") {
        return navProxy;
      }
      const value = Reflect.get(target, prop, target);
      if (
        typeof value === "function" &&
        typeof prop === "string" &&
        /^[a-z]/.test(prop)
      ) {
        return value.bind(target);
      }
      return value;
    },
  });

  harness.window = proxiedWin;
  return harness;
}

async function flushMutations(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function clickElement(win: Window, element: Element): void {
  const WinEvent = (win as unknown as { Event?: typeof Event }).Event ?? Event;
  element.dispatchEvent(
    new WinEvent("click", { bubbles: true, cancelable: true }),
  );
}

function getStatusBadge(group: Element): HTMLElement {
  const badge = group.querySelector<HTMLElement>(
    "[data-marimo-demo-toolbar='true'] .marimo-demo-status",
  );
  assert(badge, "expected .marimo-demo-status");
  return badge;
}

function hydrateIsland(doc: Document, island: Element): void {
  for (const child of Array.from(island.children)) {
    child.remove();
  }
  const wrapper = doc.createElement("div");
  wrapper.setAttribute("id", "output-live");
  wrapper.setAttribute("data-cell-role", "output");
  wrapper.setAttribute("class", "relative min-h-6");
  const span = doc.createElement("span");
  span.textContent = "Live reactive output";
  wrapper.appendChild(span);
  island.appendChild(wrapper);
  island.setAttribute("data-status", "idle");
}

const SCALE_MIME_DATA =
  "&quot;&#92;u003cspan class=&#92;&quot;markdown prose&#92;&quot;&#92;u003e" +
  "Scale total: &#92;u003cstrong&#92;u003e30&#92;u003c/strong&#92;u003e " +
  "(&#92;u003ccode&#92;u003e3 * 10&#92;u003c/code&#92;u003e)" +
  "&#92;u003c/span&#92;u003e&quot;";

const OFFSET_MIME_DATA =
  "&quot;&#92;u003cspan class=&#92;&quot;markdown prose&#92;&quot;&#92;u003e" +
  "Offset total: &#92;u003cstrong&#92;u003e104&#92;u003c/strong&#92;u003e " +
  "(&#92;u003ccode&#92;u003e4 + 100&#92;u003c/code&#92;u003e)" +
  "&#92;u003c/span&#92;u003e&quot;";

const MOUNTED_SSR_DECK_HTML = `<!DOCTYPE html>
<html>
  <head></head>
  <body class="quarto-light">
    <div class="reveal">
      <div class="slides">
        <section id="reactive-demos" class="present">
          <div class="demo-marimo" id="demo-1">
            <h3>Scale Demo</h3>
            <marimo-quarto-island id="host-1-slider">
              <marimo-island data-app-id="app-1" data-cell-id="c1" data-reactive="true">
                <marimo-cell-output>
                  <marimo-ui-element object-id="c1-0">
                    <marimo-slider data-initial-value="3"></marimo-slider>
                  </marimo-ui-element>
                </marimo-cell-output>
                <marimo-cell-code hidden>scale = 3</marimo-cell-code>
              </marimo-island>
            </marimo-quarto-island>
            <marimo-quarto-island id="host-1-out">
              <marimo-island data-app-id="app-1" data-cell-id="c2" data-reactive="true">
                <marimo-cell-output>
                  <marimo-mime-renderer data-mime='&quot;text/markdown&quot;' data-data='${SCALE_MIME_DATA}'></marimo-mime-renderer>
                </marimo-cell-output>
                <marimo-cell-code hidden>scale * 10</marimo-cell-code>
              </marimo-island>
            </marimo-quarto-island>
          </div>
          <div class="demo-marimo" id="demo-2">
            <h3>Offset Demo</h3>
            <marimo-quarto-island id="host-2-slider">
              <marimo-island data-app-id="app-1" data-cell-id="c3" data-reactive="true">
                <marimo-cell-output>
                  <marimo-ui-element object-id="c3-0">
                    <marimo-slider data-initial-value="4"></marimo-slider>
                  </marimo-ui-element>
                </marimo-cell-output>
                <marimo-cell-code hidden>offset = 4</marimo-cell-code>
              </marimo-island>
            </marimo-quarto-island>
            <marimo-quarto-island id="host-2-out">
              <marimo-island data-app-id="app-1" data-cell-id="c4" data-reactive="true">
                <marimo-cell-output>
                  <marimo-mime-renderer data-mime='&quot;text/markdown&quot;' data-data='${OFFSET_MIME_DATA}'></marimo-mime-renderer>
                </marimo-cell-output>
                <marimo-cell-code hidden>offset + 100</marimo-cell-code>
              </marimo-island>
            </marimo-quarto-island>
          </div>
        </section>
      </div>
    </div>
  </body>
</html>`;

Deno.test("CDN error switches to Vista estática with output", async () => {
  const env = createStaticHarness(MOUNTED_SSR_DECK_HTML, true);
  const handle = initRevealJsDemoExpand(env.document, env.window);

  const demo1 = env.document.getElementById("demo-1")!;
  const demo2 = env.document.getElementById("demo-2")!;
  const host1Slider = env.document.getElementById("host-1-slider")!;
  const host1Out = env.document.getElementById("host-1-out")!;
  const badge1 = getStatusBadge(demo1);
  const badge2 = getStatusBadge(demo2);

  // While online without error, delayed load stays Cargando (never static).
  assertEquals(badge1.textContent, "Cargando");
  assertEquals(badge2.textContent, "Cargando");
  assertEquals(demo1.getAttribute("data-marimo-demo-static"), null);

  // Runtime import fails on Group 1 -> mdx-marimo appends .marimo-island-error.
  const err = env.document.createElement("details");
  err.className = "marimo-island-error";
  err.textContent = "Failed to load marimo runtime";
  host1Slider.appendChild(err);
  await flushMutations();

  // Group 1 transitions independently to Vista estática; Group 2 stays Cargando.
  assertEquals(badge1.textContent, "Vista estática");
  assertEquals(badge1.getAttribute("data-marimo-demo-status"), "static");
  assertEquals(demo1.getAttribute("data-marimo-demo-static"), "true");
  assertEquals(badge2.textContent, "Cargando");
  assertEquals(demo2.getAttribute("data-marimo-demo-static"), null);

  // Slider-only host is marked empty; output host renders decoded HTML.
  assertEquals(host1Slider.getAttribute("data-marimo-static-empty"), "true");
  assertEquals(host1Slider.querySelector(".marimo-demo-static-view"), null);

  const view1 = host1Out.querySelector(".marimo-demo-static-view");
  assert(view1, "expected decoded static view for markdown output");
  assertStringIncludes(view1.textContent ?? "", "Scale total: 30 (3 * 10)");
  assertEquals(view1.querySelector("marimo-mime-renderer"), null);
  assertEquals(view1.querySelector("marimo-slider"), null);
  assertEquals(view1.querySelector("marimo-ui-element"), null);

  // CSS rules suppress dead sliders, raw errors, and empty hosts in static mode
  // and provide distinct light and .quarto-dark styling for Vista estática.
  const styleEl = env.document.querySelector(
    "style[data-marimo-revealjs-expand]",
  );
  const styleText = styleEl?.textContent ?? "";
  assertStringIncludes(styleText, 'data-marimo-demo-status="static"');
  assertStringIncludes(styleText, 'data-marimo-demo-static="true"');
  assertStringIncludes(styleText, ".marimo-island-error");
  assertStringIncludes(styleText, "marimo-slider");
  assertStringIncludes(styleText, ".quarto-dark");

  // Phase 1 Ampliar/Cerrar dialog remains usable while in Vista estática mode.
  const expandBtn = demo1.querySelector<HTMLButtonElement>(
    ".marimo-demo-expand-btn",
  )!;
  const closeBtn = demo1.querySelector<HTMLButtonElement>(
    ".marimo-demo-close-btn",
  )!;
  clickElement(env.window, expandBtn);
  assert(demo1.classList.contains("marimo-demo-expanded"));
  assertEquals(badge1.textContent, "Vista estática");
  clickElement(env.window, closeBtn);
  assertFalse(demo1.classList.contains("marimo-demo-expanded"));

  // Recovery: clearing error + hydrating both islands transitions to Lista and
  // removes static fallback wrappers so live controls return.
  err.remove();
  hydrateIsland(env.document, host1Slider.querySelector("marimo-island")!);
  hydrateIsland(env.document, host1Out.querySelector("marimo-island")!);
  await flushMutations();

  assertEquals(badge1.textContent, "Lista");
  assertEquals(badge1.getAttribute("data-marimo-demo-status"), "ready");
  assertEquals(demo1.getAttribute("data-marimo-demo-static"), null);
  assertEquals(host1Slider.getAttribute("data-marimo-static-empty"), null);
  assertEquals(host1Out.querySelector(".marimo-demo-static-view"), null);

  handle.destroy();
});

Deno.test("offline navigator enters Vista estática cleanly", async () => {
  const preMountHtml = `<!DOCTYPE html>
    <html>
      <head></head>
      <body class="quarto-dark">
        <div class="reveal">
          <div class="slides">
            <section class="present">
              <div class="demo-marimo" id="offline-demo">
                <h3>Offline Demo</h3>
                <marimo-quarto-island id="offline-slider"></marimo-quarto-island>
                <marimo-quarto-island id="offline-output">
                  <noscript class="marimo-static-noscript">
                    <div class="marimo-static-fallback" data-marimo-static-fallback="true">
                      <span class="markdown">Offset total: <strong>104</strong> (<code>4 + 100</code>)</span>
                    </div>
                  </noscript>
                </marimo-quarto-island>
              </div>
            </section>
          </div>
        </div>
      </body>
    </html>`;

  const env = createStaticHarness(preMountHtml, false);
  const handle = initRevealJsDemoExpand(env.document, env.window);

  const demo = env.document.getElementById("offline-demo")!;
  const sliderHost = env.document.getElementById("offline-slider")!;
  const outputHost = env.document.getElementById("offline-output")!;
  const badge = getStatusBadge(demo);

  assertEquals(badge.textContent, "Vista estática");
  assertEquals(badge.getAttribute("data-marimo-demo-status"), "static");
  assertEquals(demo.getAttribute("data-marimo-demo-static"), "true");
  assertEquals(sliderHost.getAttribute("data-marimo-static-empty"), "true");

  const initialView = outputHost.querySelector(".marimo-demo-static-view");
  assert(initialView);
  assertStringIncludes(
    initialView.textContent ?? "",
    "Offset total: 104 (4 + 100)",
  );

  // Simulate mountMarimoIsland overwriting host children with SSR island and
  // failing runtime import: captured fallback must immediately be restored.
  for (const child of Array.from(outputHost.children)) {
    child.remove();
  }
  const ssrIsland = env.document.createElement("marimo-island");
  ssrIsland.setAttribute("data-reactive", "true");
  outputHost.appendChild(ssrIsland);
  const err = env.document.createElement("details");
  err.className = "marimo-island-error";
  outputHost.appendChild(err);
  await flushMutations();

  assertEquals(badge.textContent, "Vista estática");
  const restoredView = outputHost.querySelector(".marimo-demo-static-view");
  assert(restoredView);
  assertStringIncludes(
    restoredView.textContent ?? "",
    "Offset total: 104 (4 + 100)",
  );

  // destroy() cleans up static attributes, views, badges, and observers.
  handle.destroy();
  assertEquals(env.activeObservers, 0);
  assertEquals(env.totalDisconnects, 1);
  assertEquals(demo.getAttribute("data-marimo-demo-static"), null);
  assertEquals(sliderHost.getAttribute("data-marimo-static-empty"), null);
  assertEquals(outputHost.querySelector(".marimo-demo-static-view"), null);
  assertEquals(env.document.querySelector(".marimo-demo-status"), null);
});

Deno.test("going offline after Lista stays Lista", async () => {
  const env = createStaticHarness(MOUNTED_SSR_DECK_HTML, true);
  const handle = initRevealJsDemoExpand(env.document, env.window);

  const demo1 = env.document.getElementById("demo-1")!;
  const badge1 = getStatusBadge(demo1);
  const island1a = demo1.querySelector("#host-1-slider marimo-island")!;
  const island1b = demo1.querySelector("#host-1-out marimo-island")!;

  hydrateIsland(env.document, island1a);
  hydrateIsland(env.document, island1b);
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");

  // Browser goes offline after Pyodide is already live; slider re-run stays
  // Lista and does not switch to Vista estática.
  env.setOnline(false);
  island1b.setAttribute("data-status", "running");
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");
  assertEquals(demo1.getAttribute("data-marimo-demo-static"), null);

  island1b.setAttribute("data-status", "idle");
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");

  handle.destroy();
});
