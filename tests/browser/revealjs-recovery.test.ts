import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import { parseHTML } from "linkedom";
import type * as diag from "../../src/browser/revealjs-diagnostics.ts";
import { initRevealJsDemoExpand } from "../../src/browser/revealjs-expand.ts";

const RUNTIME_STATE_SYMBOL = Symbol.for(
  "@marimo-team/islands-bridge/runtime-state",
);

type ObserverCtor = typeof MutationObserver;

interface MockRuntimeModule {
  canReplaceApp(): boolean;
  initialize(): Promise<void> | void;
}

interface MockRuntimeState {
  activeApp?: {
    app?: { id: string; notebookCode?: string };
    hosts?: unknown[];
    replaceable?: boolean;
  };
  resolvedModules: Map<string, MockRuntimeModule>;
}

interface RecoveryHarness {
  document: Document;
  window: Window;
  runtimeState: MockRuntimeState;
  exportContext: { trusted: boolean; notebookCode: string };
  activeTimers: number;
  activeObservers: number;
  getDiagnostics(): diag.RevealJsDiagnosticsApi | undefined;
}

function createRecoveryHarness(
  html: string,
  notebookCode = "import marimo\napp = marimo.App()\n",
): RecoveryHarness {
  const parsed = parseHTML(html);
  const doc = parsed.document as Document;
  const win = parsed.window as unknown as Window & {
    MutationObserver: ObserverCtor;
  };
  const RealMutationObserver = win.MutationObserver;

  const runtimeState: MockRuntimeState = {
    resolvedModules: new Map(),
  };
  const exportContext = {
    trusted: true,
    notebookCode,
  };
  const timerIds = new Set<number>();
  let diagnosticsApi: diag.RevealJsDiagnosticsApi | undefined;

  const harness: RecoveryHarness = {
    document: doc,
    window: win,
    runtimeState,
    exportContext,
    activeTimers: 0,
    activeObservers: 0,
    getDiagnostics: () => diagnosticsApi,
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
      }
    }

    takeRecords(): MutationRecord[] {
      return this.#inner.takeRecords();
    }
  }

  const navProxy = { onLine: true };

  const proxiedWin = new Proxy(win, {
    get(target, prop) {
      if (prop === "MutationObserver") {
        return SpyMutationObserver;
      }
      if (prop === "navigator") {
        return navProxy;
      }
      if (prop === RUNTIME_STATE_SYMBOL) {
        return runtimeState;
      }
      if (prop === "__MARIMO_EXPORT_CONTEXT__") {
        return exportContext;
      }
      if (prop === "__MARIMO_REVEALJS_DIAGNOSTICS__") {
        return diagnosticsApi;
      }
      if (prop === "setTimeout") {
        return (fn: () => void, ms?: number): number => {
          const id = globalThis.setTimeout(() => {
            timerIds.delete(id);
            harness.activeTimers = timerIds.size;
            fn();
          }, ms);
          timerIds.add(id);
          harness.activeTimers = timerIds.size;
          return id;
        };
      }
      if (prop === "clearTimeout") {
        return (id: number): void => {
          if (timerIds.delete(id)) {
            harness.activeTimers = timerIds.size;
          }
          globalThis.clearTimeout(id);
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
    set(_target, prop, value) {
      if (prop === "__MARIMO_REVEALJS_DIAGNOSTICS__") {
        diagnosticsApi = value as diag.RevealJsDiagnosticsApi | undefined;
        return true;
      }
      return true;
    },
    deleteProperty(_target, prop) {
      if (prop === "__MARIMO_REVEALJS_DIAGNOSTICS__") {
        diagnosticsApi = undefined;
        return true;
      }
      return true;
    },
  });

  harness.window = proxiedWin;
  return harness;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

async function flushMutations(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function getStatusBadge(group: Element): HTMLElement {
  const badge = group.querySelector<HTMLElement>(
    "[data-marimo-demo-toolbar='true'] .marimo-demo-status",
  );
  assert(badge, "expected .marimo-demo-status");
  return badge;
}

function setStuckEmptyHidden(doc: Document, island: Element): void {
  for (const child of Array.from(island.children)) {
    child.remove();
  }
  const wrapper = doc.createElement("div");
  wrapper.setAttribute("class", "relative min-h-6 empty:hidden");
  island.appendChild(wrapper);
  island.setAttribute("data-status", "idle");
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
  span.textContent = "Live output";
  wrapper.appendChild(span);
  island.appendChild(wrapper);
  island.setAttribute("data-status", "idle");
}

const SIBLING_GROUPS_HTML = `<!DOCTYPE html>
<html>
  <head></head>
  <body class="quarto-light">
    <div class="reveal">
      <div class="slides">
        <section id="reactive-demos" class="present">
          <div class="demo-marimo" id="demo-1">
            <h3>Demo 1</h3>
            <marimo-quarto-island id="host-1" data-marimo-app-id="marimo-shared">
              <marimo-island data-app-id="marimo-shared" data-cell-id="c1" data-reactive="true">
                <marimo-cell-output><span>Rendered output 30</span></marimo-cell-output>
              </marimo-island>
            </marimo-quarto-island>
          </div>
          <div class="demo-marimo" id="demo-2">
            <h3>Demo 2</h3>
            <marimo-quarto-island id="host-2" data-marimo-app-id="marimo-shared">
              <marimo-island data-app-id="marimo-shared" data-cell-id="c2" data-reactive="true">
                <marimo-cell-output><span>Rendered output 104</span></marimo-cell-output>
              </marimo-island>
            </marimo-quarto-island>
          </div>
        </section>
      </div>
    </div>
  </body>
</html>`;

Deno.test("healthy slow boot reaches Lista without recovery", async () => {
  const env = createRecoveryHarness(SIBLING_GROUPS_HTML);
  let recoveryCalls = 0;
  env.runtimeState.resolvedModules.set("https://cdn.example/main.js", {
    canReplaceApp: () => true,
    initialize: () => {
      recoveryCalls += 1;
    },
  });

  const handle = initRevealJsDemoExpand(env.document, env.window, {
    recovery: {
      postActivationGraceMs: 80,
      postRecoveryWaitMs: 120,
      startupDeadlineMs: 300,
      postActivationPollMs: 15,
    },
  });

  const demo1 = env.document.getElementById("demo-1")!;
  const demo2 = env.document.getElementById("demo-2")!;
  const badge1 = getStatusBadge(demo1);
  const badge2 = getStatusBadge(demo2);

  assertEquals(badge1.textContent, "Cargando");
  assertEquals(badge2.textContent, "Cargando");

  // Simulate slow online load: still Cargando at 40ms, then hydrates cleanly.
  await waitMs(40);
  assertEquals(badge1.textContent, "Cargando");
  assertEquals(badge2.textContent, "Cargando");

  env.runtimeState.activeApp = {
    app: { id: "marimo-shared" },
    hosts: [],
    replaceable: true,
  };
  hydrateIsland(env.document, demo1.querySelector("marimo-island")!);
  hydrateIsland(env.document, demo2.querySelector("marimo-island")!);
  await flushMutations();

  assertEquals(badge1.textContent, "Lista");
  assertEquals(badge2.textContent, "Lista");
  assertEquals(recoveryCalls, 0);
  assertEquals(env.activeTimers, 0);

  const events = env.getDiagnostics()?.getEvents() ?? [];
  assertFalse(events.some((ev) => ev.to === "static"));
  assertFalse(events.some((ev) => ev.type === "recovery-attempt"));

  handle.destroy();
  assertEquals(env.activeObservers, 0);
  assertEquals(env.activeTimers, 0);
});

Deno.test("deduplicated recovery heals stuck empty:hidden", async () => {
  const env = createRecoveryHarness(SIBLING_GROUPS_HTML);
  let initializeCalls = 0;

  const demo1 = env.document.getElementById("demo-1")!;
  const demo2 = env.document.getElementById("demo-2")!;
  const island1 = demo1.querySelector("marimo-island")!;
  const island2 = demo2.querySelector("marimo-island")!;

  env.runtimeState.resolvedModules.set("https://cdn.example/main.js", {
    canReplaceApp: () => true,
    initialize: () => {
      initializeCalls += 1;
      // Recovery triggers replaceSession -> genuine completed-run hydration.
      hydrateIsland(env.document, island1);
      hydrateIsland(env.document, island2);
    },
  });

  const handle = initRevealJsDemoExpand(env.document, env.window, {
    recovery: {
      postActivationGraceMs: 25,
      postRecoveryWaitMs: 120,
      startupDeadlineMs: 400,
      postActivationPollMs: 10,
    },
  });

  const badge1 = getStatusBadge(demo1);
  const badge2 = getStatusBadge(demo2);

  // Reproduce confirmed trace: activeApp is set, data-status="idle", yet
  // MarimoOutputWrapper stays stuck in div.empty:hidden (no completed-run).
  setStuckEmptyHidden(env.document, island1);
  setStuckEmptyHidden(env.document, island2);
  env.runtimeState.activeApp = {
    app: { id: "marimo-shared" },
    hosts: [],
    replaceable: true,
  };
  await flushMutations();
  assertEquals(badge1.textContent, "Cargando");
  assertEquals(badge2.textContent, "Cargando");

  // Wait past grace window so bounded recovery fires once for shared appId.
  await waitMs(65);
  await flushMutations();

  assertEquals(initializeCalls, 1);
  assertStringIncludes(
    env.exportContext.notebookCode,
    "\n# marimo-session-recovery\n",
  );
  assertEquals(badge1.textContent, "Lista");
  assertEquals(badge2.textContent, "Lista");
  assertEquals(env.activeTimers, 0);

  const events = env.getDiagnostics()?.getEvents() ?? [];
  const attempts = events.filter((ev) => ev.type === "recovery-attempt");
  assertEquals(attempts.length, 1);

  handle.destroy();
  assertEquals(env.activeObservers, 0);
  assertEquals(env.activeTimers, 0);
});

Deno.test("failed/timed-out recovery falls back then heals", async () => {
  // Case A: recovery initialize() rejects -> Vista estática -> late Lista.
  const envReject = createRecoveryHarness(SIBLING_GROUPS_HTML);
  envReject.runtimeState.resolvedModules.set("https://cdn.example/main.js", {
    canReplaceApp: () => true,
    initialize: () => Promise.reject(new Error("replaceSession failed")),
  });
  const handleA = initRevealJsDemoExpand(envReject.document, envReject.window, {
    recovery: {
      postActivationGraceMs: 20,
      postRecoveryWaitMs: 80,
      startupDeadlineMs: 300,
      postActivationPollMs: 10,
    },
  });

  const demoA1 = envReject.document.getElementById("demo-1")!;
  const demoA2 = envReject.document.getElementById("demo-2")!;
  const islandA1 = demoA1.querySelector("marimo-island")!;
  const islandA2 = demoA2.querySelector("marimo-island")!;
  const badgeA1 = getStatusBadge(demoA1);
  const badgeA2 = getStatusBadge(demoA2);

  setStuckEmptyHidden(envReject.document, islandA1);
  setStuckEmptyHidden(envReject.document, islandA2);
  envReject.runtimeState.activeApp = {
    app: { id: "marimo-shared" },
    hosts: [],
    replaceable: true,
  };
  await waitMs(55);
  await flushMutations();

  assertEquals(badgeA1.textContent, "Vista estática");
  assertEquals(badgeA2.textContent, "Vista estática");
  assertEquals(demoA1.getAttribute("data-marimo-demo-static"), "true");
  assertStringIncludes(
    demoA1.querySelector(".marimo-demo-static-view")?.textContent ?? "",
    "Rendered output 30",
  );
  assertEquals(envReject.activeTimers, 0);

  // Late genuine hydration recovers cleanly to real Lista.
  hydrateIsland(envReject.document, islandA1);
  await flushMutations();
  assertEquals(badgeA1.textContent, "Lista");
  assertEquals(demoA1.getAttribute("data-marimo-demo-static"), null);
  assertEquals(badgeA2.textContent, "Vista estática");

  handleA.destroy();
  assertEquals(envReject.activeTimers, 0);

  // Case B: recovery resolves but completed-run never arrives -> timeout.
  const envTimeout = createRecoveryHarness(SIBLING_GROUPS_HTML);
  envTimeout.runtimeState.resolvedModules.set("https://cdn.example/main.js", {
    canReplaceApp: () => true,
    initialize: () => Promise.resolve(),
  });
  const handleB = initRevealJsDemoExpand(
    envTimeout.document,
    envTimeout.window,
    {
      recovery: {
        postActivationGraceMs: 15,
        postRecoveryWaitMs: 30,
        startupDeadlineMs: 300,
        postActivationPollMs: 10,
      },
    },
  );

  const demoB1 = envTimeout.document.getElementById("demo-1")!;
  const islandB1 = demoB1.querySelector("marimo-island")!;
  const badgeB1 = getStatusBadge(demoB1);

  setStuckEmptyHidden(envTimeout.document, islandB1);
  envTimeout.runtimeState.activeApp = {
    app: { id: "marimo-shared" },
    hosts: [],
    replaceable: true,
  };
  await waitMs(80);
  await flushMutations();

  assertEquals(badgeB1.textContent, "Vista estática");
  assertEquals(envTimeout.activeTimers, 0);

  hydrateIsland(envTimeout.document, islandB1);
  await flushMutations();
  assertEquals(badgeB1.textContent, "Lista");

  handleB.destroy();
  assertEquals(envTimeout.activeTimers, 0);
});

Deno.test("startup deadline falls back then heals", async () => {
  const env = createRecoveryHarness(SIBLING_GROUPS_HTML);
  const handle = initRevealJsDemoExpand(env.document, env.window, {
    recovery: {
      postActivationGraceMs: 25,
      postRecoveryWaitMs: 60,
      startupDeadlineMs: 45,
      postActivationPollMs: 15,
    },
  });

  const demo1 = env.document.getElementById("demo-1")!;
  const island1 = demo1.querySelector("marimo-island")!;
  const badge1 = getStatusBadge(demo1);

  assertEquals(badge1.textContent, "Cargando");

  // Neither activeApp nor .marimo-island-error appears before deadline.
  await waitMs(75);
  await flushMutations();

  assertEquals(badge1.textContent, "Vista estática");
  assertEquals(demo1.getAttribute("data-marimo-demo-static"), "true");
  assertStringIncludes(
    demo1.querySelector(".marimo-demo-static-view")?.textContent ?? "",
    "Rendered output 30",
  );
  assertEquals(env.activeTimers, 0);

  const events = env.getDiagnostics()?.getEvents() ?? [];
  assert(events.some((ev) => ev.type === "stall-fallback"));

  // Late genuine hydration still recovers cleanly to real Lista.
  hydrateIsland(env.document, island1);
  await flushMutations();
  assertEquals(badge1.textContent, "Lista");
  assertEquals(demo1.getAttribute("data-marimo-demo-static"), null);

  handle.destroy();
  assertEquals(env.activeObservers, 0);
  assertEquals(env.activeTimers, 0);
});

Deno.test("destroy cancels all pending recovery and deadline timers", () => {
  const env = createRecoveryHarness(SIBLING_GROUPS_HTML);
  const handle = initRevealJsDemoExpand(env.document, env.window, {
    recovery: {
      postActivationGraceMs: 5_000,
      postRecoveryWaitMs: 15_000,
      startupDeadlineMs: 45_000,
      postActivationPollMs: 1_000,
    },
  });

  assert(env.activeTimers > 0);
  assert(env.activeObservers > 0);

  handle.destroy();

  assertEquals(env.activeTimers, 0);
  assertEquals(env.activeObservers, 0);
  assertEquals(env.getDiagnostics(), undefined);
});
