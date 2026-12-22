import { assert, assertEquals, assertFalse } from "@std/assert";
import { parseHTML } from "linkedom";
import { initRevealJsDemoExpand } from "../../src/browser/revealjs-expand.ts";
import * as nav from "../../src/browser/revealjs-navigation.ts";

interface RecordedListener {
  type: string;
  listener: EventListenerOrEventListenerObject;
  capture: boolean;
  once: boolean;
}

interface MutableLocation {
  origin: string;
  pathname: string;
  search: string;
  hash: string;
}

interface NavHarness {
  document: Document;
  window: Window;
  location: MutableLocation;
  dispatchWindow(type: string): { immediateStopped: boolean };
  dispatchDocument(type: string): void;
  click(element: Element): void;
  countListeners(target: EventTarget, type?: string): number;
  cleanup(): void;
}

function createNavHarness(
  html: string,
  initialLocation: MutableLocation = {
    origin: "http://localhost:8000",
    pathname: "/history-demos.html",
    search: "",
    hash: "#/overview",
  },
): NavHarness {
  const parsed = parseHTML(html);
  const doc = parsed.document as Document;
  const win = parsed.window as unknown as Window;
  const location: MutableLocation = { ...initialLocation };

  const listenersByTarget = new Map<EventTarget, RecordedListener[]>();
  const patchedOwners: Array<{
    owner: Record<string, unknown>;
    add: unknown;
    remove: unknown;
  }> = [];
  const seenOwners = new Set<object>();

  const register = (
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

  const unregister = (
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
      register(this, type, listener, options);
    };
    rec.removeEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ): void {
      unregister(this, type, listener, options);
    };
  };

  patchOwner(doc.body ?? doc.documentElement);
  patchOwner(doc);

  const proxiedWin = new Proxy(win, {
    get(target, prop) {
      if (prop === "location") {
        return location;
      }
      if (prop === "addEventListener") {
        return (
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | AddEventListenerOptions,
        ): void => {
          register(proxiedWin, type, listener, options);
        };
      }
      if (prop === "removeEventListener") {
        return (
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | EventListenerOptions,
        ): void => {
          unregister(proxiedWin, type, listener, options);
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

  const dispatchOnTarget = (
    target: EventTarget,
    type: string,
  ): { immediateStopped: boolean } => {
    let immediateStopped = false;
    const ev = {
      type,
      target,
      currentTarget: target,
      stopPropagation() {},
      stopImmediatePropagation() {
        immediateStopped = true;
      },
      preventDefault() {},
    };
    const entries = [...(listenersByTarget.get(target) ?? [])];
    for (const entry of entries) {
      if (immediateStopped) {
        break;
      }
      if (entry.type !== type) {
        continue;
      }
      if (entry.once) {
        unregister(target, entry.type, entry.listener, entry.capture);
      }
      if (typeof entry.listener === "function") {
        entry.listener.call(target, ev as unknown as Event);
      } else {
        entry.listener.handleEvent(ev as unknown as Event);
      }
    }
    return { immediateStopped };
  };

  return {
    document: doc,
    window: proxiedWin,
    location,
    dispatchWindow(type: string) {
      return dispatchOnTarget(proxiedWin, type);
    },
    dispatchDocument(type: string) {
      dispatchOnTarget(doc, type);
    },
    click(element: Element) {
      dispatchOnTarget(element, "click");
    },
    countListeners(target: EventTarget, type?: string): number {
      const list = listenersByTarget.get(target) ?? [];
      if (!type) {
        return list.length;
      }
      return list.filter((entry) => entry.type === type).length;
    },
    cleanup(): void {
      for (const patched of patchedOwners) {
        patched.owner.addEventListener = patched.add;
        patched.owner.removeEventListener = patched.remove;
      }
    },
  };
}

const REVEAL_DECK_HTML = `<!DOCTYPE html>
<html>
  <head></head>
  <body class="quarto-light">
    <div id="banner">Banner</div>
    <div class="reveal">
      <div class="slides">
        <section id="overview"><h2>Overview</h2></section>
        <section id="reactive-demos" class="present">
          <h2>Reactive Demos</h2>
          <div class="demo-marimo" id="demo-1">
            <h3>Scale Demo</h3>
            <marimo-quarto-island id="island-1"></marimo-quarto-island>
          </div>
        </section>
        <section id="summary"><h2>Summary</h2></section>
      </div>
    </div>
  </body>
</html>`;

Deno.test("same-document RevealJS popstate blocks reload", () => {
  const env = createNavHarness(REVEAL_DECK_HTML);
  try {
    // Guard registers first (just like src/browser/index.ts before mdx-marimo).
    const guard = nav.initRevealJsNavigationGuard(env.document, env.window);

    // Simulate mdx-marimo's retainDocumentNavigation capture popstate reloader.
    let reloadCalls = 0;
    const mdxPopState = (event: Event): void => {
      event.stopImmediatePropagation();
      reloadCalls += 1;
    };
    env.window.addEventListener("popstate", mdxPopState, true);

    // Simulate Reveal.js hashchange handler.
    const seenHashes: string[] = [];
    env.window.addEventListener("hashchange", () => {
      seenHashes.push(env.location.hash);
    });

    // Hash-to-hash, hash-to-empty, and empty-to-hash all stay same-document.
    for (const nextHash of ["#/reactive-demos", "", "#/summary"]) {
      env.location.hash = nextHash;
      const result = env.dispatchWindow("popstate");
      assert(result.immediateStopped);
      env.dispatchWindow("hashchange");
    }

    assertEquals(reloadCalls, 0);
    assertEquals(seenHashes, ["#/reactive-demos", "", "#/summary"]);

    guard.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("cross-document popstate passes through to reload listener", () => {
  const env = createNavHarness(REVEAL_DECK_HTML);
  try {
    const guard = nav.initRevealJsNavigationGuard(env.document, env.window);

    let reloadCalls = 0;
    env.window.addEventListener(
      "popstate",
      (event) => {
        event.stopImmediatePropagation();
        reloadCalls += 1;
      },
      true,
    );

    // Pathname changed -> must NOT block reload.
    env.location.pathname = "/other-deck.html";
    env.dispatchWindow("popstate");
    assertEquals(reloadCalls, 1);

    // Search query changed -> must NOT block reload.
    env.location.pathname = "/history-demos.html";
    env.location.search = "?view=print";
    env.dispatchWindow("popstate");
    assertEquals(reloadCalls, 2);

    guard.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("non-RevealJS pages attach zero listeners and pass popstate", () => {
  const readyEnv = createNavHarness(
    "<!DOCTYPE html><html><body><main><p>Plain page</p></main></body></html>",
  );
  try {
    const guard = nav.initRevealJsNavigationGuard(
      readyEnv.document,
      readyEnv.window,
    );
    assertEquals(readyEnv.countListeners(readyEnv.window, "popstate"), 0);

    let reloadCalls = 0;
    readyEnv.window.addEventListener(
      "popstate",
      () => {
        reloadCalls += 1;
      },
      true,
    );
    readyEnv.dispatchWindow("popstate");
    assertEquals(reloadCalls, 1);
    guard.destroy();
  } finally {
    readyEnv.cleanup();
  }

  // When document is still loading, non-RevealJS cleans up on DOMContentLoaded.
  const loadingEnv = createNavHarness(
    "<!DOCTYPE html><html><body><main><p>Loading page</p></main></body></html>",
  );
  try {
    let readyState: DocumentReadyState = "loading";
    Object.defineProperty(loadingEnv.document, "readyState", {
      configurable: true,
      get: () => readyState,
    });

    const guard = nav.initRevealJsNavigationGuard(
      loadingEnv.document,
      loadingEnv.window,
    );
    assertEquals(loadingEnv.countListeners(loadingEnv.window, "popstate"), 1);

    readyState = "interactive";
    loadingEnv.dispatchDocument("DOMContentLoaded");
    assertEquals(loadingEnv.countListeners(loadingEnv.window, "popstate"), 0);
    assertEquals(
      loadingEnv.countListeners(loadingEnv.document, "DOMContentLoaded"),
      0,
    );
    guard.destroy();
  } finally {
    loadingEnv.cleanup();
  }
});

Deno.test("expanded dialog closes cleanly on hashchange", () => {
  const env = createNavHarness(REVEAL_DECK_HTML);
  try {
    const expandHandle = initRevealJsDemoExpand(env.document, env.window);
    const demo1 = env.document.getElementById("demo-1")!;
    const banner = env.document.getElementById("banner")!;
    const overview = env.document.getElementById("overview")!;
    const expandBtn = demo1.querySelector<HTMLButtonElement>(
      ".marimo-demo-expand-btn",
    )!;

    // Collapsed: zero window listeners (Phase 1 invariant).
    assertEquals(env.countListeners(env.window), 0);

    // Expand demo.
    env.click(expandBtn);
    assert(demo1.classList.contains("marimo-demo-expanded"));
    assertEquals(demo1.getAttribute("role"), "dialog");
    assert(banner.hasAttribute("inert"));
    assert(overview.hasAttribute("inert"));
    assert(env.document.querySelector(".marimo-demo-backdrop"));
    assertEquals(env.countListeners(env.window, "hashchange"), 1);

    // Browser Back/Forward fires hashchange -> closes dialog cleanly.
    env.location.hash = "#/overview";
    env.dispatchWindow("hashchange");

    assertFalse(demo1.classList.contains("marimo-demo-expanded"));
    assertEquals(demo1.getAttribute("role"), null);
    assertFalse(banner.hasAttribute("inert"));
    assertFalse(overview.hasAttribute("inert"));
    assertEquals(env.document.querySelector(".marimo-demo-backdrop"), null);
    assertEquals(env.countListeners(env.window), 0);

    expandHandle.destroy();
  } finally {
    env.cleanup();
  }
});

Deno.test("navigation guard is idempotent and cleans up on destroy", () => {
  const env = createNavHarness(REVEAL_DECK_HTML);
  try {
    const first = nav.initRevealJsNavigationGuard(env.document, env.window);
    const second = nav.initRevealJsNavigationGuard(env.document, env.window);

    assertEquals(env.countListeners(env.window, "popstate"), 1);

    // Destroying the no-op second handle must not disarm the active guard.
    second.destroy();
    assertEquals(env.countListeners(env.window, "popstate"), 1);

    // Destroying the active handle removes the listener cleanly.
    first.destroy();
    assertEquals(env.countListeners(env.window, "popstate"), 0);

    // Re-initializing after destroy works cleanly.
    const third = nav.initRevealJsNavigationGuard(env.document, env.window);
    assertEquals(env.countListeners(env.window, "popstate"), 1);
    third.destroy();
    assertEquals(env.countListeners(env.window, "popstate"), 0);
  } finally {
    env.cleanup();
  }
});
