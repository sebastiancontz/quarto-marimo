import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import { parseHTML } from "linkedom";
import { initRevealJsDemoExpand } from "../../src/browser/revealjs-expand.ts";

type ObserverCtor = typeof MutationObserver;

interface ReadinessHarness {
  document: Document;
  window: Window;
  activeObservers: number;
  totalObserversCreated: number;
  totalDisconnects: number;
}

function createReadinessHarness(html: string): ReadinessHarness {
  const parsed = parseHTML(html);
  const doc = parsed.document as Document;
  const win = parsed.window as unknown as Window & {
    MutationObserver: ObserverCtor;
  };
  const RealMutationObserver = win.MutationObserver;

  const harness: ReadinessHarness = {
    document: doc,
    window: win,
    activeObservers: 0,
    totalObserversCreated: 0,
    totalDisconnects: 0,
  };

  class SpyMutationObserver {
    #inner: MutationObserver;
    #connected = false;

    constructor(callback: MutationCallback) {
      harness.totalObserversCreated += 1;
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

  const proxiedWin = new Proxy(win, {
    get(target, prop) {
      if (prop === "MutationObserver") {
        return SpyMutationObserver;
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

function createStaticSsrIsland(
  doc: Document,
  appId: string,
  cellId: string,
  reactive = true,
): Element {
  const island = doc.createElement("marimo-island");
  island.setAttribute("data-app-id", appId);
  island.setAttribute("data-cell-id", cellId);
  island.setAttribute("data-reactive", String(reactive));

  const output = doc.createElement("marimo-cell-output");
  const placeholder = doc.createElement("span");
  placeholder.textContent = `SSR ${cellId}`;
  output.appendChild(placeholder);

  const code = doc.createElement("marimo-cell-code");
  code.setAttribute("hidden", "");
  code.textContent = "x%20%3D%201";

  island.appendChild(output);
  island.appendChild(code);
  return island;
}

function enterPreHydrationFallback(
  doc: Document,
  island: Element,
  options?: { status?: string; withEditor?: boolean },
): HTMLDivElement {
  for (const child of Array.from(island.children)) {
    child.remove();
  }
  const wrapper = doc.createElement("div");
  wrapper.setAttribute("class", "relative min-h-6 empty:hidden");
  const text = doc.createElement("span");
  text.textContent = "Pre-hydration static fallback";
  wrapper.appendChild(text);
  island.appendChild(wrapper);

  if (options?.withEditor) {
    const editor = doc.createElement("div");
    editor.setAttribute("class", "marimo-editor-wrapper");
    island.appendChild(editor);
  }

  island.setAttribute("data-status", options?.status ?? "idle");
  return wrapper;
}

function hydrateIsland(
  doc: Document,
  island: Element,
  mode: "v026" | "v023" | "empty" = "v026",
  status = "idle",
): HTMLDivElement {
  for (const child of Array.from(island.children)) {
    child.remove();
  }
  const wrapper = doc.createElement("div");
  if (mode === "v026") {
    wrapper.setAttribute("id", "output-live");
    wrapper.setAttribute("data-cell-role", "output");
    wrapper.setAttribute("class", "relative min-h-6");
    const content = doc.createElement("span");
    content.textContent = "Live output";
    wrapper.appendChild(content);
  } else if (mode === "v023") {
    wrapper.setAttribute("class", "relative min-h-6");
    const content = doc.createElement("span");
    content.textContent = "Live output 0.23";
    wrapper.appendChild(content);
  }
  island.appendChild(wrapper);
  island.setAttribute("data-status", status);
  return wrapper;
}

function getStatusBadge(group: Element): HTMLElement {
  const toolbar = group.querySelector("[data-marimo-demo-toolbar='true']");
  assert(toolbar, "expected .marimo-demo-toolbar");
  const badge = toolbar.querySelector<HTMLElement>(".marimo-demo-status");
  assert(badge, "expected .marimo-demo-status inside toolbar");
  return badge;
}

const TWO_GROUPS_SSR_HTML = `<!DOCTYPE html>
<html>
  <head></head>
  <body class="quarto-light">
    <div class="reveal">
      <div class="slides">
        <section id="reactive-demos" class="present">
          <h2>Reactive Demos</h2>
          <div class="columns">
            <div class="column">
              <div class="demo-marimo" id="demo-1">
                <h3>Scale Demo</h3>
                <marimo-quarto-island id="host-1a">
                  <marimo-island data-app-id="marimo-app" data-cell-id="c1" data-reactive="true">
                    <marimo-cell-output><marimo-slider></marimo-slider></marimo-cell-output>
                    <marimo-cell-code hidden>scale = 3</marimo-cell-code>
                  </marimo-island>
                </marimo-quarto-island>
                <marimo-quarto-island id="host-1b">
                  <marimo-island data-app-id="marimo-app" data-cell-id="c2" data-reactive="true">
                    <marimo-cell-output><span>Scale total: 30</span></marimo-cell-output>
                    <marimo-cell-code hidden>scale * 10</marimo-cell-code>
                  </marimo-island>
                </marimo-quarto-island>
                <div class="demo-marimo" id="nested-demo">
                  <span>Nested demo</span>
                </div>
              </div>
            </div>
            <div class="column">
              <div class="demo-marimo" id="demo-2">
                <h3>Offset Demo</h3>
                <marimo-quarto-island id="host-2a">
                  <marimo-island data-app-id="marimo-app" data-cell-id="c3" data-reactive="true">
                    <marimo-cell-output><marimo-slider></marimo-slider></marimo-cell-output>
                    <marimo-cell-code hidden>offset = 4</marimo-cell-code>
                  </marimo-island>
                </marimo-quarto-island>
                <marimo-quarto-island id="host-2b">
                  <marimo-island data-app-id="marimo-app" data-cell-id="c4" data-reactive="true">
                    <marimo-cell-output><span>Offset total: 104</span></marimo-cell-output>
                    <marimo-cell-code hidden>offset + 100</marimo-cell-code>
                  </marimo-island>
                </marimo-quarto-island>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  </body>
</html>`;

Deno.test("stays Cargando for SSR and empty:hidden fallback", async () => {
  const env = createReadinessHarness(TWO_GROUPS_SSR_HTML);
  const handle = initRevealJsDemoExpand(env.document, env.window);

  const demo1 = env.document.getElementById("demo-1")!;
  const demo2 = env.document.getElementById("demo-2")!;
  const nested = env.document.getElementById("nested-demo")!;
  const badge1 = getStatusBadge(demo1);
  const badge2 = getStatusBadge(demo2);

  // Accessible badge attributes and exact initial Spanish label.
  assertEquals(badge1.textContent, "Cargando");
  assertEquals(badge1.getAttribute("role"), "status");
  assertEquals(badge1.getAttribute("aria-live"), "polite");
  assertEquals(badge1.getAttribute("aria-atomic"), "true");
  assertEquals(badge1.getAttribute("data-marimo-demo-status"), "loading");
  assertEquals(badge1.getAttribute("tabindex"), null);
  assertEquals(badge2.textContent, "Cargando");

  // Nested .demo-marimo must not get its own toolbar or status badge.
  assertEquals(nested.querySelector(".marimo-demo-status"), null);
  assertEquals(nested.querySelector(".marimo-demo-toolbar"), null);

  // Post-kernel-ready, pre-completed-run: data-status="idle" is already set
  // on <marimo-island>, but MarimoOutputWrapper still renders div.empty:hidden
  // (even with an optional sibling editor div). Must stay Cargando!
  const island1a = demo1.querySelector("#host-1a marimo-island")!;
  const island1b = demo1.querySelector("#host-1b marimo-island")!;
  enterPreHydrationFallback(env.document, island1a, {
    status: "idle",
    withEditor: true,
  });
  enterPreHydrationFallback(env.document, island1b, { status: "idle" });
  await flushMutations();

  assertEquals(badge1.textContent, "Cargando");
  assertEquals(badge1.getAttribute("data-marimo-demo-status"), "loading");
  assertEquals(badge2.textContent, "Cargando");

  // Verify light and .quarto-dark styles exist in the single injected style.
  const styleEl = env.document.querySelector(
    "style[data-marimo-revealjs-expand]",
  );
  assert(styleEl);
  assertStringIncludes(styleEl.textContent ?? "", ".marimo-demo-status");
  assertStringIncludes(
    styleEl.textContent ?? "",
    ".quarto-dark .marimo-demo-status",
  );

  handle.destroy();
});

Deno.test("partial readiness stays Cargando; groups flip alone", async () => {
  const env = createReadinessHarness(TWO_GROUPS_SSR_HTML);
  const handle = initRevealJsDemoExpand(env.document, env.window);

  const demo1 = env.document.getElementById("demo-1")!;
  const demo2 = env.document.getElementById("demo-2")!;
  const badge1 = getStatusBadge(demo1);
  const badge2 = getStatusBadge(demo2);

  const island1a = demo1.querySelector("#host-1a marimo-island")!;
  const island1b = demo1.querySelector("#host-1b marimo-island")!;
  const island2a = demo2.querySelector("#host-2a marimo-island")!;
  const island2b = demo2.querySelector("#host-2b marimo-island")!;

  const widget = env.document.createElement("marimo-ui-element");
  const disabled = env.document.createElement("marimo-ui-element");
  disabled.setAttribute("inert", "");
  // Hydrate only 1 of 2 islands in Group 1 -> must remain Cargando.
  hydrateIsland(env.document, island1a, "v026", "idle");
  island1a.append(widget, disabled);
  await flushMutations();
  assert(widget.hasAttribute("inert"));
  assertEquals(badge1.textContent, "Cargando");
  assertEquals(badge2.textContent, "Cargando");

  // Hydrate 2nd island in Group 1 (0.23.x non-empty wrapper) -> Group 1
  // flips to Lista while Group 2 stays Cargando.
  hydrateIsland(env.document, island1b, "v023", "idle");
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");
  assertFalse(widget.hasAttribute("inert"));
  assert(disabled.hasAttribute("inert"));
  assertEquals(badge1.getAttribute("data-marimo-demo-status"), "ready");
  assertEquals(badge2.textContent, "Cargando");
  assertEquals(badge2.getAttribute("data-marimo-demo-status"), "loading");

  // Hydrate Group 2: first island empty output + idle, second still running.
  hydrateIsland(env.document, island2a, "empty", "idle");
  hydrateIsland(env.document, island2b, "v026", "running");
  await flushMutations();
  assertEquals(badge2.textContent, "Cargando");

  // Second island completes initial run (data-status="idle") -> Group 2
  // transitions to Lista.
  island2b.setAttribute("data-status", "idle");
  await flushMutations();
  assertEquals(badge2.textContent, "Lista");
  assertEquals(badge2.getAttribute("data-marimo-demo-status"), "ready");

  handle.destroy();
});

Deno.test("latches Lista on re-runs; reverts on error or SSR", async () => {
  const env = createReadinessHarness(TWO_GROUPS_SSR_HTML);
  const handle = initRevealJsDemoExpand(env.document, env.window);

  const demo1 = env.document.getElementById("demo-1")!;
  const host1a = env.document.getElementById("host-1a")!;
  const island1a = host1a.querySelector("marimo-island")!;
  const island1b = demo1.querySelector("#host-1b marimo-island")!;
  const badge1 = getStatusBadge(demo1);

  hydrateIsland(env.document, island1a, "v026", "idle");
  hydrateIsland(env.document, island1b, "v026", "idle");
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");

  // Subsequent reactive re-runs (slider drags) must NOT flicker back.
  island1b.setAttribute("data-status", "queued");
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");

  island1b.setAttribute("data-status", "running");
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");

  island1b.setAttribute("data-status", "idle");
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");

  // Runtime error details appended to host transitions to Vista estática.
  const errorEl = env.document.createElement("details");
  errorEl.className = "marimo-island-error";
  host1a.appendChild(errorEl);
  await flushMutations();
  assertEquals(badge1.textContent, "Vista estática");
  assertEquals(badge1.getAttribute("data-marimo-demo-status"), "static");

  // Clearing error restores Lista once islands are idle.
  errorEl.remove();
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");
  assertEquals(badge1.getAttribute("data-marimo-demo-status"), "ready");

  // Reverting an island to unhydrated SSR (<marimo-cell-output>) reverts.
  const ssrOut = env.document.createElement("marimo-cell-output");
  island1b.appendChild(ssrOut);
  await flushMutations();
  assertEquals(badge1.textContent, "Cargando");

  ssrOut.remove();
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");

  // Reverting to pre-hydration div.empty:hidden reverts to Cargando.
  const fallback = enterPreHydrationFallback(env.document, island1b, {
    status: "idle",
  });
  await flushMutations();
  assertEquals(badge1.textContent, "Cargando");

  // Removing empty:hidden in-place (React class update) restores Lista.
  fallback.setAttribute("class", "relative min-h-6");
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");

  // Adding a new unready <marimo-quarto-island> reverts until it hydrates.
  const host1c = env.document.createElement("marimo-quarto-island");
  const island1c = createStaticSsrIsland(env.document, "marimo-app", "c9");
  host1c.appendChild(island1c);
  demo1.appendChild(host1c);
  await flushMutations();
  assertEquals(badge1.textContent, "Cargando");

  hydrateIsland(env.document, island1c, "v026", "idle");
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");

  handle.destroy();
});

Deno.test("handles pre-ready, zero-island, non-reactive groups", async () => {
  const env = createReadinessHarness(`<!DOCTYPE html>
    <html>
      <head></head>
      <body>
        <div class="reveal">
          <div class="slides">
            <section>
              <div class="demo-marimo" id="already-ready">
                <marimo-quarto-island>
                  <marimo-island data-app-id="a" data-cell-id="1" data-reactive="true" data-status="idle">
                    <div id="output-1" data-cell-role="output" class="relative min-h-6"><span>Ready</span></div>
                  </marimo-island>
                </marimo-quarto-island>
              </div>
              <div class="demo-marimo" id="zero-islands">
                <p>Plain content without marimo islands</p>
              </div>
              <div class="demo-marimo" id="non-reactive-only">
                <marimo-quarto-island>
                  <marimo-island data-app-id="a" data-cell-id="2" data-reactive="false">
                    <marimo-cell-output><span>Static disabled cell</span></marimo-cell-output>
                  </marimo-island>
                </marimo-quarto-island>
              </div>
              <div class="demo-marimo" id="unmounted-host">
                <marimo-quarto-island id="pending-host"></marimo-quarto-island>
              </div>
            </section>
          </div>
        </div>
      </body>
    </html>`);

  const handle = initRevealJsDemoExpand(env.document, env.window);

  const alreadyReady = env.document.getElementById("already-ready")!;
  const zeroIslands = env.document.getElementById("zero-islands")!;
  const nonReactiveOnly = env.document.getElementById("non-reactive-only")!;
  const unmountedGroup = env.document.getElementById("unmounted-host")!;
  const pendingHost = env.document.getElementById("pending-host")!;

  assertEquals(getStatusBadge(alreadyReady).textContent, "Lista");
  assertEquals(getStatusBadge(zeroIslands).textContent, "Lista");
  assertEquals(getStatusBadge(nonReactiveOnly).textContent, "Lista");

  // Unmounted <marimo-quarto-island> starts Cargando until inner island mounts.
  assertEquals(getStatusBadge(unmountedGroup).textContent, "Cargando");

  const staticIsland = createStaticSsrIsland(env.document, "a", "3", false);
  pendingHost.appendChild(staticIsland);
  await flushMutations();
  assertEquals(getStatusBadge(unmountedGroup).textContent, "Lista");

  handle.destroy();
});

Deno.test("updates Cargando to Lista while expanded", async () => {
  const env = createReadinessHarness(TWO_GROUPS_SSR_HTML);
  const handle = initRevealJsDemoExpand(env.document, env.window);

  const demo1 = env.document.getElementById("demo-1")!;
  const expandBtn = demo1.querySelector<HTMLButtonElement>(
    ".marimo-demo-expand-btn",
  )!;
  const closeBtn = demo1.querySelector<HTMLButtonElement>(
    ".marimo-demo-close-btn",
  )!;
  const badge1 = getStatusBadge(demo1);

  assertEquals(badge1.textContent, "Cargando");

  // Expand while Cargando.
  clickElement(env.window, expandBtn);
  assert(demo1.classList.contains("marimo-demo-expanded"));
  assertEquals(demo1.getAttribute("role"), "dialog");
  assertEquals(demo1.getAttribute("aria-modal"), "true");
  assertEquals(badge1.textContent, "Cargando");
  assertFalse(closeBtn.hasAttribute("hidden"));

  // Transition to Lista while expanded.
  const island1a = demo1.querySelector("#host-1a marimo-island")!;
  const island1b = demo1.querySelector("#host-1b marimo-island")!;
  hydrateIsland(env.document, island1a, "v026", "idle");
  hydrateIsland(env.document, island1b, "v026", "idle");
  await flushMutations();

  assert(demo1.classList.contains("marimo-demo-expanded"));
  assertEquals(badge1.textContent, "Lista");
  assertEquals(badge1.getAttribute("data-marimo-demo-status"), "ready");

  // Close dialog cleanly; badge stays Lista.
  clickElement(env.window, closeBtn);
  assertFalse(demo1.classList.contains("marimo-demo-expanded"));
  assertEquals(badge1.textContent, "Lista");

  handle.destroy();
});

Deno.test("shadowRoot fallback, idempotence, and destroy", async () => {
  // Non-RevealJS page stays untouched with zero observers.
  const nonReveal = createReadinessHarness(`<!DOCTYPE html>
    <html><head></head><body>
      <div class="demo-marimo"><marimo-quarto-island></marimo-quarto-island></div>
    </body></html>`);
  const nonRevealHandle = initRevealJsDemoExpand(
    nonReveal.document,
    nonReveal.window,
  );
  assertEquals(nonReveal.document.querySelector(".marimo-demo-status"), null);
  assertEquals(nonReveal.totalObserversCreated, 0);
  nonRevealHandle.destroy();

  // RevealJS deck without .demo-marimo stays untouched with zero observers.
  const noDemos = createReadinessHarness(`<!DOCTYPE html>
    <html><head></head><body>
      <div class="reveal"><div class="slides"><section><p>Hi</p></section></div></div>
    </body></html>`);
  const noDemosHandle = initRevealJsDemoExpand(
    noDemos.document,
    noDemos.window,
  );
  assertEquals(noDemos.document.querySelector(".marimo-demo-status"), null);
  assertEquals(noDemos.totalObserversCreated, 0);
  noDemosHandle.destroy();

  // ShadowRoot fallback + idempotence + full destroy cleanup.
  const env = createReadinessHarness(`<!DOCTYPE html>
    <html>
      <head></head>
      <body class="quarto-dark">
        <div class="reveal">
          <div class="slides">
            <section>
              <div class="demo-marimo" id="shadow-demo">
                <marimo-quarto-island id="shadow-host"></marimo-quarto-island>
              </div>
            </section>
          </div>
        </div>
      </body>
    </html>`);

  const shadowHost = env.document.getElementById("shadow-host")!;
  const shadowContainer = env.document.createElement("div");
  const shadowIsland = createStaticSsrIsland(env.document, "s-app", "s1");
  shadowContainer.appendChild(shadowIsland);
  Object.defineProperty(shadowHost, "shadowRoot", {
    configurable: true,
    get: () => shadowContainer,
  });

  const firstHandle = initRevealJsDemoExpand(env.document, env.window);
  const secondHandle = initRevealJsDemoExpand(env.document, env.window);

  const group = env.document.getElementById("shadow-demo")!;
  assertEquals(group.querySelectorAll(".marimo-demo-status").length, 1);
  assertEquals(group.querySelectorAll(".marimo-demo-toolbar").length, 1);
  // 1 group observer + 1 shadow observer; second init did not duplicate.
  assertEquals(env.activeObservers, 2);

  const badge = getStatusBadge(group);
  assertEquals(badge.textContent, "Cargando");

  hydrateIsland(env.document, shadowIsland, "v026", "idle");
  await flushMutations();
  assertEquals(badge.textContent, "Lista");

  secondHandle.destroy();
  firstHandle.destroy();

  assertEquals(env.activeObservers, 0);
  assertEquals(env.totalDisconnects, 2);
  assertEquals(env.document.querySelector(".marimo-demo-status"), null);
  assertEquals(env.document.querySelector(".marimo-demo-toolbar"), null);
  assertEquals(
    env.document.querySelector("style[data-marimo-revealjs-expand]"),
    null,
  );

  // Post-destroy mutations must not throw or re-attach anything.
  shadowIsland.setAttribute("data-status", "running");
  await flushMutations();
  assertEquals(env.document.querySelector(".marimo-demo-status"), null);
});

Deno.test("deck progress counts groups, waits for chart output and recovers", async () => {
  const env = createReadinessHarness(TWO_GROUPS_SSR_HTML);
  const doc = env.document;
  const first = doc.getElementById("demo-1")!;
  const second = doc.getElementById("demo-2")!;
  second.setAttribute("data-marimo-ready-selector", ".chart-ready");
  const handle = initRevealJsDemoExpand(doc, env.window);
  const progress = doc.querySelector(".marimo-deck-progress")!;
  try {
    assertStringIncludes(progress.textContent!, "0/2");
    for (const island of doc.querySelectorAll("marimo-island")) {
      hydrateIsland(doc, island, "v026", "idle");
    }
    await flushMutations();
    assertStringIncludes(progress.textContent!, "1/2");
    assertEquals(getStatusBadge(second).textContent, "Cargando");
    const chart = doc.createElement("div");
    chart.attachShadow({ mode: "open" }).innerHTML =
      '<svg class="chart-ready"></svg>';
    second.appendChild(chart);
    await flushMutations();
    assertEquals(progress.textContent, "Demostraciones listas");
    const failure = doc.createElement("details");
    failure.className = "marimo-island-error";
    first.appendChild(failure);
    await flushMutations();
    assertEquals(progress.textContent, "1/2 · 1 en vista estática");
    const retry = first.querySelector<HTMLButtonElement>(".marimo-demo-retry")!;
    assertFalse(retry.hidden);
    failure.remove();
    await flushMutations();
    assert(retry.hidden);
    assertEquals(progress.textContent, "Demostraciones listas");
  } finally {
    handle.destroy();
  }
  assertEquals(doc.querySelector(".marimo-deck-progress"), null);
  assertEquals(doc.querySelector(".marimo-demo-retry"), null);
});
