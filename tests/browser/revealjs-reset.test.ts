import {
  assert,
  assertEquals,
  assertFalse,
  assertStrictEquals,
  assertStringIncludes,
} from "@std/assert";
import { parseHTML } from "linkedom";
import { initRevealJsDemoExpand } from "../../src/browser/revealjs-expand.ts";

type ObserverCtor = typeof MutationObserver;
type ResetEl = HTMLElement & { reset(): void };
type MaybeResetEl = Element & { reset?: () => void };

interface RecordedListener {
  type: string;
  listener: EventListenerOrEventListenerObject;
  capture: boolean;
}

interface ResetHarness {
  document: Document;
  window: Window;
  activeObservers: number;
  totalDisconnects: number;
  focusCalls: Element[];
  setOnline(online: boolean): void;
  setActiveElement(element: Element | null): void;
  click(element: Element): void;
  dispatchKey(
    target: EventTarget,
    key: string,
    opts?: { shiftKey?: boolean },
  ): { defaultPrevented: boolean };
  countListeners(target: EventTarget, type?: string): number;
  totalListeners(): number;
  cleanup(): void;
}

interface MockSliderControl {
  uiElement: ResetEl;
  sliderElement: ResetEl;
  outputElement: HTMLElement;
  getValue(): number;
  setValue(next: number): void;
  getUiResetCalls(): number;
  getSliderResetCalls(): number;
}

function createResetHarness(html: string, initialOnline = true): ResetHarness {
  const parsed = parseHTML(html);
  const doc = parsed.document as Document;
  const win = parsed.window as unknown as Window & {
    MutationObserver: ObserverCtor;
    HTMLElement: typeof HTMLElement;
    Event: typeof Event;
  };
  const RealMutationObserver = win.MutationObserver;
  let online = initialOnline;

  const listenersByTarget = new Map<EventTarget, RecordedListener[]>();
  const patchedOwners: Array<{
    owner: Record<string, unknown>;
    add: unknown;
    remove: unknown;
  }> = [];
  const seenOwners = new Set<object>();

  const registerListener = (
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void => {
    if (!listener) {
      return;
    }
    const capture = typeof options === "boolean"
      ? options
      : Boolean(options?.capture);
    let list = listenersByTarget.get(target);
    if (!list) {
      list = [];
      listenersByTarget.set(target, list);
    }
    const exists = list.some((entry) =>
      entry.type === type &&
      entry.listener === listener &&
      entry.capture === capture
    );
    if (!exists) {
      list.push({ type, listener, capture });
    }
  };

  const unregisterListener = (
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void => {
    if (!listener) {
      return;
    }
    const capture = typeof options === "boolean"
      ? options
      : Boolean(options?.capture);
    const list = listenersByTarget.get(target);
    if (!list) {
      return;
    }
    const idx = list.findIndex((entry) =>
      entry.type === type &&
      entry.listener === listener &&
      entry.capture === capture
    );
    if (idx !== -1) {
      list.splice(idx, 1);
    }
    if (list.length === 0) {
      listenersByTarget.delete(target);
    }
  };

  const findOwner = (obj: object, prop: string): object | null => {
    let cur: object | null = obj;
    while (cur) {
      if (Object.prototype.hasOwnProperty.call(cur, prop)) {
        return cur;
      }
      cur = Object.getPrototypeOf(cur);
    }
    return null;
  };

  const patchOwner = (sample: object): void => {
    const owner = findOwner(sample, "addEventListener");
    if (!owner || seenOwners.has(owner)) {
      return;
    }
    seenOwners.add(owner);
    const rec = owner as Record<string, unknown>;
    patchedOwners.push({
      owner: rec,
      add: rec.addEventListener,
      remove: rec.removeEventListener,
    });
    rec.addEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ): void {
      registerListener(this, type, listener, options);
    };
    rec.removeEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ): void {
      unregisterListener(this, type, listener, options);
    };
  };

  patchOwner(doc.body ?? doc.documentElement);
  patchOwner(doc);

  let activeEl: Element | null = doc.body ?? null;
  Object.defineProperty(doc, "activeElement", {
    configurable: true,
    get: () => activeEl,
  });

  const focusCalls: Element[] = [];
  const htmlProto = win.HTMLElement.prototype as unknown as Record<
    string,
    unknown
  >;
  const origFocusDesc = Object.getOwnPropertyDescriptor(htmlProto, "focus");
  htmlProto.focus = function (this: Element): void {
    activeEl = this;
    focusCalls.push(this);
  };

  const harness: ResetHarness = {
    document: doc,
    window: win,
    activeObservers: 0,
    totalDisconnects: 0,
    focusCalls,
    setOnline(next: boolean) {
      online = next;
    },
    setActiveElement(element: Element | null) {
      activeEl = element;
    },
    click(element: Element) {
      dispatchEvent(element, "click");
    },
    dispatchKey(target, key, opts) {
      return dispatchEvent(target, "keydown", {
        key,
        shiftKey: opts?.shiftKey ?? false,
      });
    },
    countListeners(target: EventTarget, type?: string): number {
      const list = listenersByTarget.get(target) ?? [];
      if (!type) {
        return list.length;
      }
      return list.filter((entry) => entry.type === type).length;
    },
    totalListeners(): number {
      let total = 0;
      for (const list of listenersByTarget.values()) {
        total += list.length;
      }
      return total;
    },
    cleanup(): void {
      for (const patched of patchedOwners) {
        patched.owner.addEventListener = patched.add;
        patched.owner.removeEventListener = patched.remove;
      }
      if (origFocusDesc) {
        Object.defineProperty(htmlProto, "focus", origFocusDesc);
      } else {
        delete htmlProto.focus;
      }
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
      if (prop === "addEventListener") {
        return (
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | AddEventListenerOptions,
        ): void => {
          registerListener(proxiedWin, type, listener, options);
        };
      }
      if (prop === "removeEventListener") {
        return (
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | EventListenerOptions,
        ): void => {
          unregisterListener(proxiedWin, type, listener, options);
        };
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

  const buildPath = (target: EventTarget): EventTarget[] => {
    const path: EventTarget[] = [];
    let current: unknown = target;
    while (current) {
      path.push(current as EventTarget);
      if (current === proxiedWin) {
        break;
      }
      if (current === doc) {
        current = proxiedWin;
        continue;
      }
      const asNode = current as { parentNode?: unknown; host?: unknown };
      if (asNode.parentNode) {
        current = asNode.parentNode;
      } else if (asNode.host) {
        current = asNode.host;
      } else {
        break;
      }
    }
    return path;
  };

  const dispatchEvent = (
    target: EventTarget,
    type: string,
    extra?: { key?: string; shiftKey?: boolean },
  ): { defaultPrevented: boolean } => {
    const path = buildPath(target);
    let stopped = false;
    let immediateStopped = false;
    const ev = {
      type,
      bubbles: true,
      cancelable: true,
      defaultPrevented: false,
      target,
      currentTarget: null as EventTarget | null,
      key: extra?.key,
      shiftKey: extra?.shiftKey ?? false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      stopImmediatePropagation() {
        stopped = true;
        immediateStopped = true;
      },
      composedPath() {
        return path.slice();
      },
    };

    const run = (node: EventTarget, phase: "capture" | "target" | "bubble") => {
      const entries = [...(listenersByTarget.get(node) ?? [])];
      for (const entry of entries) {
        if (immediateStopped) {
          return;
        }
        if (entry.type !== type) {
          continue;
        }
        if (phase === "capture" && !entry.capture) {
          continue;
        }
        if (phase === "bubble" && entry.capture) {
          continue;
        }
        ev.currentTarget = node;
        if (typeof entry.listener === "function") {
          entry.listener.call(node, ev as unknown as Event);
        } else {
          entry.listener.handleEvent(ev as unknown as Event);
        }
      }
    };

    for (let i = path.length - 1; i >= 1; i -= 1) {
      if (stopped) {
        break;
      }
      run(path[i], "capture");
    }
    if (!stopped) {
      run(target, "target");
    }
    if (!stopped) {
      for (let i = 1; i < path.length; i += 1) {
        if (stopped) {
          break;
        }
        run(path[i], "bubble");
      }
    }
    return { defaultPrevented: ev.defaultPrevented };
  };

  harness.window = proxiedWin;
  return harness;
}

async function flushMutations(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function hydrateSliderDemo(
  doc: Document,
  sliderIsland: Element,
  outputIsland: Element,
  config: {
    objectId: string;
    initialValue: number;
    formatOutput: (value: number) => string;
  },
): MockSliderControl {
  for (const child of Array.from(sliderIsland.children)) {
    child.remove();
  }
  for (const child of Array.from(outputIsland.children)) {
    child.remove();
  }

  let currentValue = config.initialValue;
  let uiResetCalls = 0;
  let sliderResetCalls = 0;

  const sliderWrapper = doc.createElement("div");
  sliderWrapper.setAttribute("data-cell-role", "output");
  sliderWrapper.setAttribute("class", "relative min-h-6");

  const uiElement = doc.createElement("marimo-ui-element") as ResetEl;
  uiElement.setAttribute("object-id", config.objectId);

  const sliderElement = doc.createElement("marimo-slider") as ResetEl;
  sliderElement.setAttribute("data-initial-value", String(config.initialValue));
  sliderElement.setAttribute("role", "slider");
  sliderElement.setAttribute("tabindex", "0");

  const outputWrapper = doc.createElement("div");
  outputWrapper.setAttribute("data-cell-role", "output");
  outputWrapper.setAttribute("class", "relative min-h-6");

  const outputElement = doc.createElement("span");
  const syncOutput = (): void => {
    outputElement.textContent = config.formatOutput(currentValue);
  };
  syncOutput();

  sliderElement.reset = (): void => {
    sliderResetCalls += 1;
    currentValue = Number(sliderElement.getAttribute("data-initial-value"));
    syncOutput();
  };

  uiElement.reset = (): void => {
    uiResetCalls += 1;
    const first = uiElement.firstElementChild as MaybeResetEl | null;
    first?.reset?.();
  };

  uiElement.appendChild(sliderElement);
  sliderWrapper.appendChild(uiElement);
  sliderIsland.appendChild(sliderWrapper);
  sliderIsland.setAttribute("data-status", "idle");

  outputWrapper.appendChild(outputElement);
  outputIsland.appendChild(outputWrapper);
  outputIsland.setAttribute("data-status", "idle");

  return {
    uiElement,
    sliderElement,
    outputElement,
    getValue: () => currentValue,
    setValue(next: number) {
      currentValue = next;
      syncOutput();
    },
    getUiResetCalls: () => uiResetCalls,
    getSliderResetCalls: () => sliderResetCalls,
  };
}

function getResetButton(group: Element): HTMLButtonElement {
  const btn = group.querySelector<HTMLButtonElement>(
    "[data-marimo-demo-toolbar='true'] .marimo-demo-reset-btn",
  );
  assert(btn, "expected .marimo-demo-reset-btn inside toolbar");
  return btn;
}

const TWO_DEMOS_RESET_HTML = `<!DOCTYPE html>
<html>
  <head></head>
  <body class="quarto-light">
    <div class="reveal">
      <div class="slides">
        <section id="reactive-demos" class="present">
          <div class="columns">
            <div class="column">
              <div class="demo-marimo" id="demo-scale">
                <h3 id="scale-heading">Scale Demo</h3>
                <marimo-quarto-island id="scale-slider-host">
                  <marimo-island data-app-id="app" data-cell-id="s1" data-reactive="true">
                    <marimo-cell-output><marimo-ui-element><marimo-slider data-initial-value="3"></marimo-slider></marimo-ui-element></marimo-cell-output>
                  </marimo-island>
                </marimo-quarto-island>
                <marimo-quarto-island id="scale-out-host">
                  <marimo-island data-app-id="app" data-cell-id="s2" data-reactive="true">
                    <marimo-cell-output><span>Scale total: 30</span></marimo-cell-output>
                  </marimo-island>
                </marimo-quarto-island>
              </div>
            </div>
            <div class="column">
              <div class="demo-marimo" id="demo-offset">
                <h3>Offset Demo</h3>
                <marimo-quarto-island id="offset-slider-host">
                  <marimo-island data-app-id="app" data-cell-id="o1" data-reactive="true">
                    <marimo-cell-output><marimo-ui-element><marimo-slider data-initial-value="4"></marimo-slider></marimo-ui-element></marimo-cell-output>
                  </marimo-island>
                </marimo-quarto-island>
                <marimo-quarto-island id="offset-out-host">
                  <marimo-island data-app-id="app" data-cell-id="o2" data-reactive="true">
                    <marimo-cell-output><span>Offset total: 104</span></marimo-cell-output>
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

Deno.test("Reiniciar resets only its own demo once", async () => {
  const env = createResetHarness(TWO_DEMOS_RESET_HTML);
  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    const scaleDemo = env.document.getElementById("demo-scale")!;
    const offsetDemo = env.document.getElementById("demo-offset")!;
    const resetScale = getResetButton(scaleDemo);
    const resetOffset = getResetButton(offsetDemo);

    // Initially Cargando -> Reiniciar is hidden and disabled.
    assertEquals(resetScale.textContent, "Reiniciar");
    assertEquals(resetScale.getAttribute("type"), "button");
    assertEquals(resetScale.getAttribute("aria-describedby"), "scale-heading");
    assert(resetScale.hidden);
    assert(resetScale.hasAttribute("hidden"));
    assert(resetScale.disabled);
    assert(resetScale.hasAttribute("disabled"));
    assert(resetOffset.hidden);
    assert(resetOffset.disabled);
    assertEquals(
      resetOffset.getAttribute("aria-describedby"),
      "marimo-demo-heading-1",
    );

    // Hydrate both demos to Lista with Marimo .reset() controls.
    const scaleCtrl = hydrateSliderDemo(
      env.document,
      scaleDemo.querySelector("#scale-slider-host marimo-island")!,
      scaleDemo.querySelector("#scale-out-host marimo-island")!,
      {
        objectId: "s1-0",
        initialValue: 3,
        formatOutput: (v) => `Scale total: ${v * 10} (${v} * 10)`,
      },
    );
    const offsetCtrl = hydrateSliderDemo(
      env.document,
      offsetDemo.querySelector("#offset-slider-host marimo-island")!,
      offsetDemo.querySelector("#offset-out-host marimo-island")!,
      {
        objectId: "o1-0",
        initialValue: 4,
        formatOutput: (v) => `Offset total: ${v + 100} (${v} + 100)`,
      },
    );
    await flushMutations();

    // Once Lista with resettable controls -> both Reiniciar buttons enabled.
    assertFalse(resetScale.hidden);
    assertFalse(resetScale.hasAttribute("hidden"));
    assertFalse(resetScale.disabled);
    assertFalse(resetScale.hasAttribute("disabled"));
    assertFalse(resetOffset.hidden);
    assertFalse(resetOffset.disabled);

    // Mutate BOTH sliders away from defaults.
    scaleCtrl.setValue(8);
    offsetCtrl.setValue(16);
    assertEquals(
      scaleCtrl.outputElement.textContent,
      "Scale total: 80 (8 * 10)",
    );
    assertEquals(
      offsetCtrl.outputElement.textContent,
      "Offset total: 116 (16 + 100)",
    );

    // Clicking Reiniciar on Scale Demo resets ONLY Scale Demo once.
    env.click(resetScale);
    assertEquals(scaleCtrl.getValue(), 3);
    assertEquals(
      scaleCtrl.outputElement.textContent,
      "Scale total: 30 (3 * 10)",
    );
    assertEquals(scaleCtrl.getUiResetCalls(), 1);
    assertEquals(scaleCtrl.getSliderResetCalls(), 1);
    assertEquals(offsetCtrl.getValue(), 16);
    assertEquals(
      offsetCtrl.outputElement.textContent,
      "Offset total: 116 (16 + 100)",
    );
    assertEquals(offsetCtrl.getUiResetCalls(), 0);
    assertEquals(offsetCtrl.getSliderResetCalls(), 0);

    // Clicking Reiniciar on Offset Demo resets ONLY Offset Demo once.
    env.click(resetOffset);
    assertEquals(offsetCtrl.getValue(), 4);
    assertEquals(
      offsetCtrl.outputElement.textContent,
      "Offset total: 104 (4 + 100)",
    );
    assertEquals(offsetCtrl.getUiResetCalls(), 1);
    assertEquals(offsetCtrl.getSliderResetCalls(), 1);
    assertEquals(scaleCtrl.getUiResetCalls(), 1);

    handle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("Reiniciar gates on Lista, offline, and controls", async () => {
  const env = createResetHarness(`<!DOCTYPE html>
    <html>
      <head></head>
      <body class="quarto-dark">
        <div class="reveal">
          <div class="slides">
            <section class="present">
              <div class="demo-marimo" id="no-controls-demo">
                <h3>Read-only Demo</h3>
                <marimo-quarto-island id="readonly-host">
                  <marimo-island data-app-id="a" data-cell-id="1" data-reactive="true" data-status="idle">
                    <div data-cell-role="output" class="relative min-h-6"><span>Static text</span></div>
                  </marimo-island>
                </marimo-quarto-island>
              </div>
              <div class="demo-marimo" id="offline-demo">
                <h3>Offline Demo</h3>
                <marimo-quarto-island id="off-host">
                  <marimo-island data-app-id="a" data-cell-id="2" data-reactive="true">
                    <marimo-cell-output><marimo-ui-element><marimo-slider data-initial-value="5"></marimo-slider></marimo-ui-element></marimo-cell-output>
                  </marimo-island>
                </marimo-quarto-island>
              </div>
            </section>
          </div>
        </div>
      </body>
    </html>`);

  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    const readonlyDemo = env.document.getElementById("no-controls-demo")!;
    const offlineDemo = env.document.getElementById("offline-demo")!;
    const readonlyReset = getResetButton(readonlyDemo);
    const offlineReset = getResetButton(offlineDemo);

    // Ready (Lista) group with zero resettable controls keeps Reiniciar hidden.
    assert(readonlyReset.hidden);
    assert(readonlyReset.disabled);

    // Dynamically adding a resettable <marimo-ui-element> reveals Reiniciar.
    const dynamicUi = env.document.createElement(
      "marimo-ui-element",
    ) as ResetEl;
    let dynamicResets = 0;
    dynamicUi.reset = () => {
      dynamicResets += 1;
    };
    const outDiv = readonlyDemo.querySelector('[data-cell-role="output"]')!;
    outDiv.appendChild(dynamicUi);
    await flushMutations();

    assertFalse(readonlyReset.hidden);
    assertFalse(readonlyReset.disabled);
    env.click(readonlyReset);
    assertEquals(dynamicResets, 1);

    // Removing the control hides and disables Reiniciar again.
    dynamicUi.remove();
    await flushMutations();
    assert(readonlyReset.hidden);
    assert(readonlyReset.disabled);

    // Offline / .marimo-island-error keeps Reiniciar hidden and disabled.
    const offHost = env.document.getElementById("off-host")!;
    const err = env.document.createElement("details");
    err.className = "marimo-island-error";
    offHost.appendChild(err);
    await flushMutations();
    assert(offlineReset.hidden);
    assert(offlineReset.disabled);

    // Light and .quarto-dark styles include .marimo-demo-reset-btn.
    const styleEl = env.document.querySelector(
      "style[data-marimo-revealjs-expand]",
    );
    const css = styleEl?.textContent ?? "";
    assertStringIncludes(css, ".marimo-demo-reset-btn");
    assertStringIncludes(css, ".quarto-dark .marimo-demo-reset-btn");

    handle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("Reiniciar works expanded and joins Tab focus trap", async () => {
  const env = createResetHarness(TWO_DEMOS_RESET_HTML);
  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    const scaleDemo = env.document.getElementById("demo-scale")!;
    const offsetDemo = env.document.getElementById("demo-offset")!;
    const expandScale = scaleDemo.querySelector<HTMLButtonElement>(
      ".marimo-demo-expand-btn",
    )!;
    const closeScale = scaleDemo.querySelector<HTMLButtonElement>(
      ".marimo-demo-close-btn",
    )!;
    const resetScale = getResetButton(scaleDemo);

    const scaleCtrl = hydrateSliderDemo(
      env.document,
      scaleDemo.querySelector("#scale-slider-host marimo-island")!,
      scaleDemo.querySelector("#scale-out-host marimo-island")!,
      {
        objectId: "s1-0",
        initialValue: 3,
        formatOutput: (v) => `Scale total: ${v * 10}`,
      },
    );
    const offsetCtrl = hydrateSliderDemo(
      env.document,
      offsetDemo.querySelector("#offset-slider-host marimo-island")!,
      offsetDemo.querySelector("#offset-out-host marimo-island")!,
      {
        objectId: "o1-0",
        initialValue: 4,
        formatOutput: (v) => `Offset total: ${v + 100}`,
      },
    );
    await flushMutations();

    scaleCtrl.setValue(9);
    offsetCtrl.setValue(12);

    // Expand Scale Demo; focus lands on Cerrar and Reiniciar stays visible.
    env.setActiveElement(expandScale);
    env.click(expandScale);
    assert(scaleDemo.classList.contains("marimo-demo-expanded"));
    assertStrictEquals(env.document.activeElement, closeScale);
    assertFalse(resetScale.hidden);
    assertFalse(resetScale.disabled);

    // Tab wraps from last focusable (slider) to first focusable (Reiniciar),
    // and Shift+Tab from Reiniciar wraps back to slider.
    env.setActiveElement(scaleCtrl.sliderElement);
    const fwd = env.dispatchKey(scaleCtrl.sliderElement, "Tab");
    assert(fwd.defaultPrevented);
    assertStrictEquals(env.document.activeElement, resetScale);

    const back = env.dispatchKey(resetScale, "Tab", { shiftKey: true });
    assert(back.defaultPrevented);
    assertStrictEquals(env.document.activeElement, scaleCtrl.sliderElement);

    // Clicking Reiniciar while expanded resets Scale Demo without closing.
    env.click(resetScale);
    assert(scaleDemo.classList.contains("marimo-demo-expanded"));
    assertEquals(scaleCtrl.getValue(), 3);
    assertEquals(offsetCtrl.getValue(), 12);
    assertEquals(offsetCtrl.getUiResetCalls(), 0);

    handle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("shadowRoot, standalone, nested isolation, and destroy", () => {
  // Non-RevealJS and no-.demo-marimo decks stay untouched.
  const nonReveal = createResetHarness(
    `<!DOCTYPE html><html><body><div class="demo-marimo"></div></body></html>`,
  );
  const nonRevealHandle = initRevealJsDemoExpand(
    nonReveal.document,
    nonReveal.window,
  );
  assertEquals(
    nonReveal.document.querySelector(".marimo-demo-reset-btn"),
    null,
  );
  assertEquals(nonReveal.totalListeners(), 0);
  nonRevealHandle.destroy();
  nonReveal.cleanup();

  const noDemos = createResetHarness(
    `<!DOCTYPE html><html><body><div class="reveal"><div class="slides"><section><p>Hi</p></section></div></div></body></html>`,
  );
  const noDemosHandle = initRevealJsDemoExpand(
    noDemos.document,
    noDemos.window,
  );
  assertEquals(noDemos.document.querySelector(".marimo-demo-reset-btn"), null);
  assertEquals(noDemos.totalListeners(), 0);
  noDemosHandle.destroy();
  noDemos.cleanup();

  // Open shadowRoot + standalone control + nested .demo-marimo isolation.
  const env = createResetHarness(`<!DOCTYPE html>
    <html>
      <head></head>
      <body>
        <div class="reveal">
          <div class="slides">
            <section class="present">
              <div class="demo-marimo" id="outer-demo">
                <h3>Outer Demo</h3>
                <marimo-quarto-island id="shadow-host"></marimo-quarto-island>
                <marimo-quarto-island id="standalone-host">
                  <marimo-island data-app-id="a" data-cell-id="2" data-reactive="true" data-status="idle">
                    <div data-cell-role="output" class="relative min-h-6" id="standalone-out"></div>
                  </marimo-island>
                </marimo-quarto-island>
                <div class="demo-marimo" id="nested-demo">
                  <div id="nested-slot"></div>
                </div>
              </div>
            </section>
          </div>
        </div>
      </body>
    </html>`);

  try {
    // 1. Control inside an open shadowRoot of shadow-host.
    const shadowHost = env.document.getElementById("shadow-host")!;
    const shadowRoot = env.document.createElement("div");
    const shadowIsland = env.document.createElement("marimo-island");
    shadowIsland.setAttribute("data-reactive", "true");
    shadowIsland.setAttribute("data-status", "idle");
    const shadowOut = env.document.createElement("div");
    shadowOut.setAttribute("data-cell-role", "output");
    const shadowUi = env.document.createElement("marimo-ui-element") as ResetEl;
    let shadowResets = 0;
    shadowUi.reset = () => {
      shadowResets += 1;
    };
    shadowOut.appendChild(shadowUi);
    shadowIsland.appendChild(shadowOut);
    shadowRoot.appendChild(shadowIsland);
    Object.defineProperty(shadowHost, "shadowRoot", {
      configurable: true,
      get: () => shadowRoot,
    });

    // 2. Standalone data-initial-value element (not inside marimo-ui-element).
    const standaloneOut = env.document.getElementById("standalone-out")!;
    const standaloneNum = env.document.createElement(
      "marimo-number",
    ) as ResetEl;
    standaloneNum.setAttribute("data-initial-value", "5");
    let standaloneResets = 0;
    standaloneNum.reset = () => {
      standaloneResets += 1;
    };
    standaloneOut.appendChild(standaloneNum);

    // 3. Control inside nested .demo-marimo must NOT be touched.
    const nestedSlot = env.document.getElementById("nested-slot")!;
    const nestedUi = env.document.createElement("marimo-ui-element") as ResetEl;
    let nestedResets = 0;
    nestedUi.reset = () => {
      nestedResets += 1;
    };
    nestedSlot.appendChild(nestedUi);

    // Idempotent init: second call must not duplicate Reiniciar buttons.
    const firstHandle = initRevealJsDemoExpand(env.document, env.window);
    const secondHandle = initRevealJsDemoExpand(env.document, env.window);

    const outerDemo = env.document.getElementById("outer-demo")!;
    assertEquals(
      outerDemo.querySelectorAll(".marimo-demo-reset-btn").length,
      1,
    );

    const resetBtn = getResetButton(outerDemo);
    assertFalse(resetBtn.hidden);
    assertFalse(resetBtn.disabled);

    env.click(resetBtn);
    assertEquals(shadowResets, 1);
    assertEquals(standaloneResets, 1);
    assertEquals(nestedResets, 0);

    // Complete destroy() cleanup: zero listeners, zero observers, zero buttons.
    secondHandle.destroy();
    firstHandle.destroy();
    assertEquals(env.activeObservers, 0);
    assertEquals(env.totalDisconnects, 2);
    assertEquals(env.totalListeners(), 0);
    assertEquals(env.document.querySelector(".marimo-demo-reset-btn"), null);
  } finally {
    env.cleanup();
  }
});
