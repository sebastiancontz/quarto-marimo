import {
  assert,
  assertEquals,
  assertFalse,
  assertStrictEquals,
} from "@std/assert";
import { parseHTML } from "linkedom";
import { initRevealJsDemoExpand } from "../../src/browser/revealjs-expand.ts";

interface RecordedListener {
  type: string;
  listener: EventListenerOrEventListenerObject;
  capture: boolean;
  once: boolean;
}

interface SyntheticEvent {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  composed: boolean;
  defaultPrevented: boolean;
  target: EventTarget | null;
  currentTarget: EventTarget | null;
  key?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation(): void;
  composedPath(): EventTarget[];
}

interface EventInitOptions {
  bubbles?: boolean;
  cancelable?: boolean;
  composed?: boolean;
  key?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

interface TestHarness {
  document: Document;
  window: Window;
  focusCalls: Array<{ element: Element; options?: FocusOptions }>;
  scrollToCalls: Array<{ x: number; y: number }>;
  dispatch(
    target: EventTarget,
    type: string,
    init?: EventInitOptions,
  ): SyntheticEvent;
  click(element: Element): SyntheticEvent;
  countListeners(target: EventTarget, type?: string): number;
  totalListeners(): number;
  setActiveElement(element: Element | null): void;
  cleanup(): void;
}

function createHarness(html: string): TestHarness {
  const parsed = parseHTML(html);
  const doc = parsed.document as Document;
  const win = parsed.window as unknown as Window & {
    scrollX: number;
    scrollY: number;
    HTMLElement: typeof HTMLElement;
    addEventListener: Window["addEventListener"];
    removeEventListener: Window["removeEventListener"];
  };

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
    const once = typeof options === "object" && options !== null
      ? Boolean(options.once)
      : false;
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
      list.push({ type, listener, capture, once });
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

  const findMethodOwner = (obj: object, prop: string): object | null => {
    let cur: object | null = obj;
    while (cur) {
      if (Object.prototype.hasOwnProperty.call(cur, prop)) {
        return cur;
      }
      cur = Object.getPrototypeOf(cur);
    }
    return null;
  };

  const patchTargetOwner = (sample: object): void => {
    const owner = findMethodOwner(sample, "addEventListener");
    if (!owner || seenOwners.has(owner)) {
      return;
    }
    seenOwners.add(owner);
    const record = owner as Record<string, unknown>;
    patchedOwners.push({
      owner: record,
      add: record.addEventListener,
      remove: record.removeEventListener,
    });

    record.addEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ): void {
      registerListener(this, type, listener, options);
    };

    record.removeEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ): void {
      unregisterListener(this, type, listener, options);
    };
  };

  patchTargetOwner(doc.body ?? doc.documentElement);
  patchTargetOwner(doc);

  // Patch window directly so linkedom's window Proxy always binds listeners to
  // win rather than forwarding them onto document.
  const winRecord = win as unknown as Record<string, unknown>;
  const origWinAdd = winRecord.addEventListener;
  const origWinRemove = winRecord.removeEventListener;
  winRecord.addEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void => {
    registerListener(win, type, listener, options);
  };
  winRecord.removeEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void => {
    unregisterListener(win, type, listener, options);
  };

  let activeEl: Element | null = doc.body ?? null;
  Object.defineProperty(doc, "activeElement", {
    configurable: true,
    get: () => activeEl,
  });

  const focusCalls: Array<{ element: Element; options?: FocusOptions }> = [];
  const htmlProto = win.HTMLElement.prototype as unknown as Record<
    string,
    unknown
  >;
  const origFocusDesc = Object.getOwnPropertyDescriptor(htmlProto, "focus");
  htmlProto.focus = function (this: Element, options?: FocusOptions): void {
    activeEl = this;
    focusCalls.push({ element: this, options });
  };

  const scrollToCalls: Array<{ x: number; y: number }> = [];
  win.scrollX = 0;
  win.scrollY = 0;
  function scrollToShim(options?: ScrollToOptions): void;
  function scrollToShim(x: number, y: number): void;
  function scrollToShim(
    xOrOptions?: number | ScrollToOptions,
    y?: number,
  ): void {
    let nextX = win.scrollX;
    let nextY = win.scrollY;
    if (typeof xOrOptions === "number") {
      nextX = xOrOptions;
      nextY = y ?? win.scrollY;
    } else if (xOrOptions) {
      nextX = xOrOptions.left ?? win.scrollX;
      nextY = xOrOptions.top ?? win.scrollY;
    }
    win.scrollX = nextX;
    win.scrollY = nextY;
    scrollToCalls.push({ x: nextX, y: nextY });
  }
  win.scrollTo = scrollToShim;

  const buildPath = (target: EventTarget): EventTarget[] => {
    const path: EventTarget[] = [];
    let current: unknown = target;
    while (current) {
      path.push(current as EventTarget);
      if (current === win) {
        break;
      }
      if (current === doc) {
        current = win;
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

  const invokeListeners = (
    node: EventTarget,
    event: SyntheticEvent,
    phase: "capture" | "target" | "bubble",
    state: { stopped: boolean; immediateStopped: boolean },
  ): void => {
    const entries = [...(listenersByTarget.get(node) ?? [])];
    for (const entry of entries) {
      if (state.immediateStopped) {
        return;
      }
      if (entry.type !== event.type) {
        continue;
      }
      if (phase === "capture" && !entry.capture) {
        continue;
      }
      if (phase === "bubble" && entry.capture) {
        continue;
      }
      if (entry.once) {
        unregisterListener(node, entry.type, entry.listener, entry.capture);
      }
      event.currentTarget = node;
      if (typeof entry.listener === "function") {
        entry.listener.call(node, event as unknown as Event);
      } else {
        entry.listener.handleEvent(event as unknown as Event);
      }
    }
  };

  const dispatch: TestHarness["dispatch"] = (target, type, init = {}) => {
    const path = buildPath(target);
    const state = { stopped: false, immediateStopped: false };
    const event: SyntheticEvent = {
      type,
      bubbles: init.bubbles ?? true,
      cancelable: init.cancelable ?? true,
      composed: init.composed ?? true,
      defaultPrevented: false,
      target,
      currentTarget: null,
      key: init.key,
      shiftKey: init.shiftKey ?? false,
      ctrlKey: init.ctrlKey ?? false,
      metaKey: init.metaKey ?? false,
      altKey: init.altKey ?? false,
      preventDefault() {
        if (this.cancelable) {
          this.defaultPrevented = true;
        }
      },
      stopPropagation() {
        state.stopped = true;
      },
      stopImmediatePropagation() {
        state.stopped = true;
        state.immediateStopped = true;
      },
      composedPath() {
        return path.slice();
      },
    };

    // Phase 1: Capture (window -> document -> ... -> parent of target).
    for (let i = path.length - 1; i >= 1; i -= 1) {
      if (state.stopped) {
        break;
      }
      invokeListeners(path[i], event, "capture", state);
    }

    // Phase 2: Target.
    if (!state.stopped) {
      invokeListeners(target, event, "target", state);
    }

    // Phase 3: Bubble (parent of target -> ... -> document -> window).
    if (event.bubbles && !state.stopped) {
      for (let i = 1; i < path.length; i += 1) {
        if (state.stopped) {
          break;
        }
        invokeListeners(path[i], event, "bubble", state);
      }
    }

    return event;
  };

  const click = (element: Element): SyntheticEvent =>
    dispatch(element, "click", { bubbles: true, cancelable: true });

  const countListeners = (target: EventTarget, type?: string): number => {
    const list = listenersByTarget.get(target) ?? [];
    if (!type) {
      return list.length;
    }
    return list.filter((entry) => entry.type === type).length;
  };

  const totalListeners = (): number => {
    let total = 0;
    for (const list of listenersByTarget.values()) {
      total += list.length;
    }
    return total;
  };

  const cleanup = (): void => {
    winRecord.addEventListener = origWinAdd;
    winRecord.removeEventListener = origWinRemove;
    for (const patched of patchedOwners) {
      patched.owner.addEventListener = patched.add;
      patched.owner.removeEventListener = patched.remove;
    }
    if (origFocusDesc) {
      Object.defineProperty(htmlProto, "focus", origFocusDesc);
    } else {
      delete htmlProto.focus;
    }
  };

  return {
    document: doc,
    window: win,
    focusCalls,
    scrollToCalls,
    dispatch,
    click,
    countListeners,
    totalListeners,
    setActiveElement(element: Element | null) {
      activeEl = element;
    },
    cleanup,
  };
}

const TWO_DEMOS_DECK_HTML = `<!DOCTYPE html>
<html>
  <head></head>
  <body class="quarto-light">
    <div id="external-banner">External banner</div>
    <div class="reveal">
      <div class="slides">
        <section id="overview" aria-hidden="true">
          <h2>Overview</h2>
        </section>
        <section id="reactive-demos" class="present">
          <h2>Reactive Demos</h2>
          <div class="columns">
            <div class="column" id="col-1">
              <div class="demo-marimo" id="demo-1">
                <h3 id="scale-demo">Scale Demo</h3>
                <marimo-quarto-island id="island-1">
                  <input id="slider-1" type="range" min="1" max="10" value="3">
                </marimo-quarto-island>
                <div class="demo-marimo" id="nested-demo">
                  <span>Nested demo should not get its own toolbar</span>
                </div>
              </div>
            </div>
            <div class="column" id="col-2">
              <div class="demo-marimo" id="demo-2">
                <h3>Offset Demo</h3>
                <marimo-quarto-island id="island-2">
                  <span id="radix-slider-2" role="slider" tabindex="0"></span>
                </marimo-quarto-island>
              </div>
            </div>
          </div>
        </section>
        <section id="summary" aria-hidden="true" inert="inert">
          <h2>Summary</h2>
        </section>
      </div>
      <div class="controls" aria-hidden="false"></div>
    </div>
  </body>
</html>`;

Deno.test("non-RevealJS HTML page with .demo-marimo stays untouched", () => {
  const env = createHarness(`<!DOCTYPE html>
    <html>
      <head></head>
      <body>
        <main>
          <div class="demo-marimo">
            <h2>Standalone Demo</h2>
            <marimo-quarto-island></marimo-quarto-island>
          </div>
        </main>
      </body>
    </html>`);

  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    assertEquals(
      env.document.querySelector("style[data-marimo-revealjs-expand]"),
      null,
    );
    assertEquals(env.document.querySelector(".marimo-demo-toolbar"), null);
    assertEquals(env.document.querySelector(".marimo-demo-expand-btn"), null);
    assertEquals(env.totalListeners(), 0);
    handle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("RevealJS deck without .demo-marimo stays untouched", () => {
  const env = createHarness(`<!DOCTYPE html>
    <html>
      <head></head>
      <body>
        <div class="reveal">
          <div class="slides">
            <section><h2>Overview</h2><p>Plain slide</p></section>
            <section><h2>Static Content</h2></section>
          </div>
        </div>
      </body>
    </html>`);

  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    assertEquals(
      env.document.querySelector("style[data-marimo-revealjs-expand]"),
      null,
    );
    assertEquals(env.document.querySelector(".marimo-demo-toolbar"), null);
    assertEquals(env.totalListeners(), 0);
    handle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("expands one .demo-marimo in-place without reparenting", () => {
  const env = createHarness(TWO_DEMOS_DECK_HTML);
  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    // Idempotence: second init call must not duplicate styles or toolbars.
    const secondHandle = initRevealJsDemoExpand(env.document, env.window);

    assertEquals(
      env.document.querySelectorAll("style[data-marimo-revealjs-expand]")
        .length,
      1,
    );
    assertEquals(
      env.document.querySelectorAll("[data-marimo-demo-toolbar='true']").length,
      2,
    );

    const demo1 = env.document.getElementById("demo-1")!;
    const demo2 = env.document.getElementById("demo-2")!;
    const nested = env.document.getElementById("nested-demo")!;
    const island1 = env.document.getElementById("island-1")!;
    const col1 = env.document.getElementById("col-1")!;
    const col2 = env.document.getElementById("col-2")!;
    const overview = env.document.getElementById("overview")!;
    const banner = env.document.getElementById("external-banner")!;
    const reveal = env.document.querySelector(".reveal")!;

    assertEquals(
      nested.querySelector("[data-marimo-demo-toolbar='true']"),
      null,
    );

    const expand1 = demo1.querySelector<HTMLButtonElement>(
      ".marimo-demo-expand-btn",
    )!;
    const close1 = demo1.querySelector<HTMLButtonElement>(
      ".marimo-demo-close-btn",
    )!;
    const expand2 = demo2.querySelector<HTMLButtonElement>(
      ".marimo-demo-expand-btn",
    )!;
    const close2 = demo2.querySelector<HTMLButtonElement>(
      ".marimo-demo-close-btn",
    )!;

    assertEquals(expand1.textContent, "Ampliar");
    assertEquals(expand1.getAttribute("aria-expanded"), "false");
    assertEquals(expand1.getAttribute("aria-describedby"), "scale-demo");
    assert(close1.hasAttribute("hidden"));

    // Group 2 heading had no id; a deterministic id must be generated.
    const heading2 = demo2.querySelector("h3")!;
    assertEquals(heading2.id, "marimo-demo-heading-1");
    assertEquals(
      expand2.getAttribute("aria-describedby"),
      "marimo-demo-heading-1",
    );
    assert(close2.hasAttribute("hidden"));

    // When collapsed, zero global/group blocking listeners are attached.
    assertEquals(env.countListeners(env.window), 0);
    assertEquals(env.countListeners(env.document), 0);
    assertEquals(env.countListeners(demo1), 0);

    env.setActiveElement(expand1);
    env.click(expand1);

    // Zero DOM reparenting: exact same node references and parents.
    assertStrictEquals(demo1.parentElement, col1);
    assertStrictEquals(island1.parentElement, demo1);
    assert(demo1.classList.contains("marimo-demo-expanded"));
    assertFalse(demo2.classList.contains("marimo-demo-expanded"));

    // Dialog ARIA attributes on Group 1.
    assertEquals(demo1.getAttribute("role"), "dialog");
    assertEquals(demo1.getAttribute("aria-modal"), "true");
    assertEquals(demo1.getAttribute("aria-labelledby"), "scale-demo");
    assertEquals(demo1.getAttribute("tabindex"), "-1");
    assertEquals(expand1.getAttribute("aria-expanded"), "true");
    assert(expand1.hasAttribute("hidden"));
    assertFalse(close1.hasAttribute("hidden"));

    // Ancestors up to .reveal are marked to neutralize transforms/stacking.
    assertEquals(col1.getAttribute("data-marimo-expand-ancestor"), "true");
    assertEquals(reveal.getAttribute("data-marimo-expand-ancestor"), "true");

    // Siblings along ancestor chain up to body get inert + aria-hidden.
    assert(col2.hasAttribute("inert"));
    assertEquals(col2.getAttribute("aria-hidden"), "true");
    assert(overview.hasAttribute("inert"));
    assertEquals(overview.getAttribute("aria-hidden"), "true");
    assert(banner.hasAttribute("inert"));
    assertEquals(banner.getAttribute("aria-hidden"), "true");

    // Backdrop is NOT inert so click-to-close works.
    const backdrop = env.document.querySelector(".marimo-demo-backdrop")!;
    assert(backdrop);
    assertFalse(backdrop.hasAttribute("inert"));

    // Focus moves to Cerrar with preventScroll: true.
    assertStrictEquals(env.document.activeElement, close1);
    assertEquals(env.focusCalls.at(-1)?.options, { preventScroll: true });

    secondHandle.destroy();
    handle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("Esc closes before overview and restores focus and scroll", () => {
  const env = createHarness(TWO_DEMOS_DECK_HTML);
  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    const demo1 = env.document.getElementById("demo-1")!;
    const col2 = env.document.getElementById("col-2")!;
    const overview = env.document.getElementById("overview")!;
    const summary = env.document.getElementById("summary")!;
    const controls = env.document.querySelector(".controls")!;
    const expand1 = demo1.querySelector<HTMLButtonElement>(
      ".marimo-demo-expand-btn",
    )!;
    const close1 = demo1.querySelector<HTMLButtonElement>(
      ".marimo-demo-close-btn",
    )!;

    // Simulate RevealJS's document keydown overview handler.
    const revealEscKeys: string[] = [];
    env.document.addEventListener("keydown", (event) => {
      const keyEvent = event as KeyboardEvent;
      if (keyEvent.key === "Escape") {
        revealEscKeys.push(keyEvent.key);
      }
    });

    // Set initial scroll positions before expanding.
    (env.window as unknown as { scrollX: number }).scrollX = 12;
    (env.window as unknown as { scrollY: number }).scrollY = 48;
    demo1.scrollTop = 30;
    demo1.scrollLeft = 5;

    env.setActiveElement(expand1);
    env.click(expand1);

    // Mutate scroll while expanded to verify restoration.
    (env.window as unknown as { scrollX: number }).scrollX = 99;
    (env.window as unknown as { scrollY: number }).scrollY = 250;
    demo1.scrollTop = 180;
    demo1.scrollLeft = 20;

    // Dispatch Escape from inside the expanded demo.
    const escExpanded = env.dispatch(close1, "keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });

    assert(escExpanded.defaultPrevented);
    assertEquals(revealEscKeys, []);
    assertFalse(demo1.classList.contains("marimo-demo-expanded"));
    assertEquals(env.document.querySelector(".marimo-demo-backdrop"), null);
    assertEquals(demo1.getAttribute("role"), null);
    assertEquals(demo1.getAttribute("aria-modal"), null);
    assertEquals(expand1.getAttribute("aria-expanded"), "false");
    assertFalse(expand1.hasAttribute("hidden"));
    assert(close1.hasAttribute("hidden"));

    // Sibling inert/aria-hidden restored verbatim (overview kept "true",
    // summary kept inert="inert", controls kept "false", col2 cleared).
    assertFalse(col2.hasAttribute("inert"));
    assertEquals(col2.getAttribute("aria-hidden"), null);
    assertFalse(overview.hasAttribute("inert"));
    assertEquals(overview.getAttribute("aria-hidden"), "true");
    assertEquals(summary.getAttribute("inert"), "inert");
    assertEquals(summary.getAttribute("aria-hidden"), "true");
    assertFalse(controls.hasAttribute("inert"));
    assertEquals(controls.getAttribute("aria-hidden"), "false");

    // Scroll positions and focus restored cleanly.
    assertEquals(demo1.scrollTop, 30);
    assertEquals(demo1.scrollLeft, 5);
    assertEquals(env.scrollToCalls.at(-1), { x: 12, y: 48 });
    assertStrictEquals(env.document.activeElement, expand1);
    assertEquals(env.focusCalls.at(-1)?.options, { preventScroll: true });

    // Pressing Escape again while collapsed MUST reach RevealJS overview.
    const escCollapsed = env.dispatch(env.document.body, "keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    assertFalse(escCollapsed.defaultPrevented);
    assertEquals(revealEscKeys, ["Escape"]);

    handle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("slider End/Arrow/Home work expanded; collapsed plugins intact", () => {
  const env = createHarness(TWO_DEMOS_DECK_HTML);
  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    const demo1 = env.document.getElementById("demo-1")!;
    const slider1 = env.document.getElementById("slider-1")!;
    const reveal = env.document.querySelector(".reveal")!;
    const expand1 = demo1.querySelector<HTMLButtonElement>(
      ".marimo-demo-expand-btn",
    )!;

    const revealKeys: string[] = [];
    env.document.addEventListener("keydown", (event) => {
      revealKeys.push((event as KeyboardEvent).key);
    });

    const revealAltClicks: boolean[] = [];
    reveal.addEventListener("mousedown", (event) => {
      if ((event as MouseEvent).altKey) {
        revealAltClicks.push(true);
      }
    });

    const revealWheels: number[] = [];
    reveal.addEventListener("wheel", () => {
      revealWheels.push(1);
    });

    const revealMoves: string[] = [];
    reveal.addEventListener("pointermove", () => {
      revealMoves.push("pointermove");
    });
    reveal.addEventListener("mousemove", () => {
      revealMoves.push("mousemove");
    });

    const sliderKeys: Array<{ key: string; defaultPrevented: boolean }> = [];
    slider1.addEventListener("keydown", (event) => {
      const keyEvent = event as KeyboardEvent;
      sliderKeys.push({
        key: keyEvent.key,
        defaultPrevented: keyEvent.defaultPrevented,
      });
    });

    // Collapsed: normal navigation, laser (q), chalkboard (b/c), Alt+Click
    // all pass straight through to document / .reveal.
    for (const key of ["ArrowRight", "q", "b", "c"]) {
      env.dispatch(env.document.body, "keydown", { key });
    }
    env.dispatch(slider1, "mousedown", { altKey: true });
    assertEquals(revealKeys, ["ArrowRight", "q", "b", "c"]);
    assertEquals(revealAltClicks, [true]);

    revealKeys.length = 0;
    revealAltClicks.length = 0;
    sliderKeys.length = 0;

    // Expand Group 1.
    env.click(expand1);

    // End, ArrowRight, and Home on slider must reach the slider untouched
    // (defaultPrevented === false) and NEVER bubble to document (RevealJS).
    for (const key of ["End", "ArrowRight", "Home"]) {
      const ev = env.dispatch(slider1, "keydown", { key });
      assertFalse(ev.defaultPrevented);
    }
    assertEquals(sliderKeys, [
      { key: "End", defaultPrevented: false },
      { key: "ArrowRight", defaultPrevented: false },
      { key: "Home", defaultPrevented: false },
    ]);
    assertEquals(revealKeys, []);

    // Wheel inside expanded group stops before RevealJS without preventDefault.
    const wheelEv = env.dispatch(slider1, "wheel");
    assertFalse(wheelEv.defaultPrevented);
    assertEquals(revealWheels, []);

    // pointermove and mousemove remain unblocked while expanded (slider drag).
    const pointerEv = env.dispatch(slider1, "pointermove");
    const mouseEv = env.dispatch(slider1, "mousemove");
    assertFalse(pointerEv.defaultPrevented);
    assertFalse(mouseEv.defaultPrevented);
    assertEquals(revealMoves, ["pointermove", "mousemove"]);

    // Alt+Click inside expanded group does not trigger RevealJS zoom.
    env.dispatch(slider1, "mousedown", { altKey: true });
    assertEquals(revealAltClicks, []);

    // Browser shortcuts (Ctrl/Meta/F-keys) are not blocked.
    env.dispatch(slider1, "keydown", { key: "r", metaKey: true });
    assertEquals(revealKeys, ["r"]);

    handle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("Cerrar/backdrop close cleanly and Group 2 expands with Tab", () => {
  const env = createHarness(TWO_DEMOS_DECK_HTML);
  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    const demo1 = env.document.getElementById("demo-1")!;
    const demo2 = env.document.getElementById("demo-2")!;
    const expand1 = demo1.querySelector<HTMLButtonElement>(
      ".marimo-demo-expand-btn",
    )!;
    const close1 = demo1.querySelector<HTMLButtonElement>(
      ".marimo-demo-close-btn",
    )!;
    const expand2 = demo2.querySelector<HTMLButtonElement>(
      ".marimo-demo-expand-btn",
    )!;
    const close2 = demo2.querySelector<HTMLButtonElement>(
      ".marimo-demo-close-btn",
    )!;
    const slider2 = env.document.getElementById("radix-slider-2")!;

    // Open Group 1, close via Cerrar button.
    env.setActiveElement(expand1);
    env.click(expand1);
    assert(demo1.classList.contains("marimo-demo-expanded"));
    env.click(close1);
    assertFalse(demo1.classList.contains("marimo-demo-expanded"));
    assertStrictEquals(env.document.activeElement, expand1);

    // Open Group 2 independently.
    env.setActiveElement(expand2);
    env.click(expand2);
    assert(demo2.classList.contains("marimo-demo-expanded"));
    assertFalse(demo1.classList.contains("marimo-demo-expanded"));
    assertStrictEquals(env.document.activeElement, close2);

    // Tab from last focusable (Radix slider) wraps back to Cerrar; Shift+Tab
    // from Cerrar wraps to last focusable.
    env.setActiveElement(slider2);
    const forwardTab = env.dispatch(slider2, "keydown", { key: "Tab" });
    assert(forwardTab.defaultPrevented);
    assertStrictEquals(env.document.activeElement, close2);

    const backwardTab = env.dispatch(close2, "keydown", {
      key: "Tab",
      shiftKey: true,
    });
    assert(backwardTab.defaultPrevented);
    assertStrictEquals(env.document.activeElement, slider2);

    // Close Group 2 via backdrop click.
    const backdrop = env.document.querySelector(".marimo-demo-backdrop")!;
    env.click(backdrop);
    assertFalse(demo2.classList.contains("marimo-demo-expanded"));
    assertEquals(env.document.querySelector(".marimo-demo-backdrop"), null);
    assertStrictEquals(env.document.activeElement, expand2);

    handle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("waits for DOMContentLoaded when document is loading", () => {
  const env = createHarness(TWO_DEMOS_DECK_HTML);
  try {
    let readyState: DocumentReadyState = "loading";
    Object.defineProperty(env.document, "readyState", {
      configurable: true,
      get: () => readyState,
    });

    const handle = initRevealJsDemoExpand(env.document, env.window);
    assertEquals(env.document.querySelector(".marimo-demo-toolbar"), null);
    assertEquals(env.countListeners(env.document, "DOMContentLoaded"), 1);

    readyState = "interactive";
    env.dispatch(env.document, "DOMContentLoaded", { bubbles: false });

    assertEquals(
      env.document.querySelectorAll("[data-marimo-demo-toolbar='true']").length,
      2,
    );
    assertEquals(env.countListeners(env.document, "DOMContentLoaded"), 0);

    handle.destroy();
    assertEquals(env.document.querySelector(".marimo-demo-toolbar"), null);
    assertEquals(
      env.document.querySelector("style[data-marimo-revealjs-expand]"),
      null,
    );
  } finally {
    env.cleanup();
  }
});

Deno.test("Tab focus trap traverses open shadowRoot controls", () => {
  const env = createHarness(TWO_DEMOS_DECK_HTML);
  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    const demo2 = env.document.getElementById("demo-2")!;
    const island2 = env.document.getElementById("island-2")!;
    const expand2 = demo2.querySelector<HTMLButtonElement>(
      ".marimo-demo-expand-btn",
    )!;
    const close2 = demo2.querySelector<HTMLButtonElement>(
      ".marimo-demo-close-btn",
    )!;

    // Replace light-DOM slider with an open shadowRoot hosting a slider so
    // focus-trap traversal crosses the shadow boundary.
    island2.innerHTML = "";
    const shadowSlider = env.document.createElement("input");
    shadowSlider.setAttribute("type", "range");
    let shadowActive: Element | null = null;
    const mockShadowRoot = {
      host: island2,
      children: [shadowSlider],
      get activeElement(): Element | null {
        return shadowActive;
      },
    };
    Object.defineProperty(shadowSlider, "parentNode", {
      configurable: true,
      get: () => mockShadowRoot,
    });
    shadowSlider.focus = (options?: FocusOptions): void => {
      shadowActive = shadowSlider;
      env.setActiveElement(island2);
      env.focusCalls.push({ element: shadowSlider, options });
    };
    const origCloseFocus = close2.focus.bind(close2);
    close2.focus = (options?: FocusOptions): void => {
      shadowActive = null;
      origCloseFocus(options);
    };
    Object.defineProperty(island2, "shadowRoot", {
      configurable: true,
      get: () => mockShadowRoot,
    });

    env.setActiveElement(expand2);
    env.click(expand2);
    assertStrictEquals(env.document.activeElement, close2);

    // Shift+Tab from Cerrar wraps into shadowSlider inside island2.shadowRoot.
    const backward = env.dispatch(close2, "keydown", {
      key: "Tab",
      shiftKey: true,
    });
    assert(backward.defaultPrevented);
    assertStrictEquals(mockShadowRoot.activeElement, shadowSlider);
    assertStrictEquals(env.focusCalls.at(-1)?.element, shadowSlider);

    // Forward Tab from shadowSlider wraps back to Cerrar.
    const forward = env.dispatch(shadowSlider, "keydown", { key: "Tab" });
    assert(forward.defaultPrevented);
    assertStrictEquals(env.document.activeElement, close2);
    assertEquals(mockShadowRoot.activeElement, null);

    handle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("inline slider keys reach the widget but not Reveal", () => {
  const env = createHarness(TWO_DEMOS_DECK_HTML);
  try {
    const handle = initRevealJsDemoExpand(env.document, env.window);
    const deck: string[] = [];
    env.document.addEventListener("keydown", (e) => deck.push(e.key));
    for (const id of ["slider-1", "radix-slider-2"]) {
      const control = env.document.getElementById(id)!;
      const received: string[] = [];
      control.addEventListener("keydown", (e) => received.push(e.key));
      const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
      for (const key of keys) {
        assertFalse(env.dispatch(control, "keydown", { key }).defaultPrevented);
      }
      assertEquals(received, keys);
    }
    env.dispatch(env.document.getElementById("island-1")!, "keydown", {
      key: "ArrowRight",
    });
    env.dispatch(env.document.getElementById("slider-1")!, "keydown", {
      key: "r",
      metaKey: true,
    });
    assertEquals(deck, ["ArrowRight", "r"]);
    handle.destroy();
    env.dispatch(env.document.getElementById("slider-1")!, "keydown", {
      key: "End",
    });
    assertEquals(deck.at(-1), "End");
  } finally {
    env.cleanup();
  }
});

Deno.test("Reveal radio arrows select once, skip disabled options and stay on the slide", () => {
  const env = createHarness(TWO_DEMOS_DECK_HTML);
  try {
    const island = env.document.getElementById("island-1")!;
    island.innerHTML = `<div role="radiogroup">
      <button role="radio">A</button>
      <button role="radio" disabled>B</button>
      <button role="radio">C</button>
    </div>`;
    const buttons = island.querySelectorAll("button");
    const selected: string[] = [];
    for (const button of buttons) {
      button.click = () => selected.push(button.textContent!);
    }
    const handle = initRevealJsDemoExpand(env.document, env.window);
    let advances = 0;
    env.document.addEventListener("keydown", () => advances++);
    env.dispatch(buttons[0], "keydown", { key: "ArrowRight" });
    env.dispatch(buttons[2], "keydown", { key: "ArrowDown" });
    env.dispatch(buttons[0], "keydown", { key: "ArrowLeft" });
    env.dispatch(buttons[2], "keydown", { key: "ArrowUp" });
    assertEquals(selected, ["C", "A", "C", "A"]);
    assertEquals(advances, 0);
    handle.destroy();
    env.dispatch(buttons[0], "keydown", { key: "ArrowRight" });
    assertEquals(advances, 1);
    assertEquals(selected.length, 4);
  } finally {
    env.cleanup();
  }
});

Deno.test("expanded demo allows keys only in its own external dropdown dialog", () => {
  const env = createHarness(TWO_DEMOS_DECK_HTML);
  const handle = initRevealJsDemoExpand(env.document, env.window);
  try {
    const group = env.document.getElementById("demo-1")!;
    const shadow = env.document.getElementById("island-1")!.attachShadow({
      mode: "open",
    });
    shadow.innerHTML =
      '<button aria-expanded="true" aria-controls="menu">Forma</button>';
    const popup = env.document.createElement("div");
    popup.id = "menu";
    popup.setAttribute("role", "dialog");
    const input = env.document.createElement("input");
    popup.appendChild(input);
    env.document.body.appendChild(popup);
    let overview = false;
    env.document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") overview = true;
    });
    env.document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        shadow.querySelector("button")!.setAttribute("aria-expanded", "false");
      }
    }, true);
    env.click(group.querySelector(".marimo-demo-expand-btn")!);
    env.dispatch(input, "focusin");
    for (const key of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) {
      assertFalse(env.dispatch(input, "keydown", { key }).defaultPrevented);
    }
    assertFalse(overview);
    assertEquals(group.getAttribute("aria-modal"), "true");
    shadow.querySelector("button")!.setAttribute("aria-expanded", "true");
    popup.id = "unrelated";
    assert(
      env.dispatch(input, "keydown", { key: "ArrowDown" }).defaultPrevented,
    );
  } finally {
    handle.destroy();
    env.cleanup();
  }
});
