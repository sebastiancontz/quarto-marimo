import { setDemoIcon } from "./revealjs-icons.ts";
import { MARIMO_ELEMENT_NAME } from "../island-element.ts";
import {
  extractLeadingSourceBlock,
  extractStaticHtmlFromCellOutput,
  STATIC_FALLBACK_ATTR,
  STATIC_LABEL,
} from "../static-fallback.ts";
import { registerGroupDiagnostics } from "./revealjs-diagnostics.ts";

export const STATUS_CLASS = "marimo-demo-status";
export const STATUS_ATTR = "data-marimo-demo-status";

export type ReadinessStatus = "loading" | "ready" | "static";

export interface ReadinessRecoveryOptions {
  postActivationGraceMs?: number;
  postRecoveryWaitMs?: number;
  startupDeadlineMs?: number;
  postActivationPollMs?: number;
}

const STATUS_LOADING: ReadinessStatus = "loading";
const STATUS_READY: ReadinessStatus = "ready";
const STATUS_STATIC: ReadinessStatus = "static";
const LABEL_LOADING = "Cargando";
const LABEL_READY = "Lista";
const LABEL_STATIC = STATIC_LABEL;

const STATIC_GROUP_ATTR = "data-marimo-demo-static";
const STATIC_VIEW_CLASS = "marimo-demo-static-view";
const STATIC_VIEW_ATTR = "data-marimo-static-view";
const STATIC_EMPTY_ATTR = "data-marimo-static-empty";

const MARIMO_ISLAND_TAG = "marimo-island";
const MARIMO_CELL_OUTPUT_TAG = "marimo-cell-output";
const MARIMO_ERROR_CLASS = "marimo-island-error";
const PRE_HYDRATION_CLASS = "empty:hidden";

const RUNTIME_STATE_SYMBOL = Symbol.for(
  "@marimo-team/islands-bridge/runtime-state",
);
const RECOVERY_COMMENT_SUFFIX = "\n# marimo-session-recovery\n";

const DEFAULT_POST_ACTIVATION_GRACE_MS = 5_000;
const DEFAULT_POST_RECOVERY_WAIT_MS = 15_000;
const DEFAULT_STARTUP_DEADLINE_MS = 45_000;
const DEFAULT_POST_ACTIVATION_POLL_MS = 1_000;

const OBSERVER_OPTIONS: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["data-status", "data-cell-role", "data-reactive", "class"],
};

export const READINESS_STYLES = `
.marimo-demo-retry {
  font: 600 0.875rem/1.25 system-ui, sans-serif;
  padding: .35rem .75rem;
  cursor: pointer;
  color: #102e40;
  background: #f1f5f9;
  border: 1px solid #94a3b8;
  border-radius: 6px;
}
.demo-marimo:not([data-marimo-demo-static]) > .marimo-summary,
.demo-marimo[data-marimo-demo-static]:has(> .marimo-summary) ${MARIMO_ELEMENT_NAME},
.marimo-demo-retry[hidden],
.marimo-demo-noscript {
  display: none !important;
}

.${STATUS_CLASS} {
  margin-inline-end: auto;
  user-select: none;
}

.marimo-demo-toolbar svg[data-marimo-icon],
.marimo-deck-progress svg[data-marimo-icon] {
  display: block;
  width: 20px;
  height: 20px;
  margin: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.2;
  stroke-linejoin: round;
  stroke-linecap: round;
  pointer-events: none;
}

.marimo-demo-toolbar .marimo-icon-label,
.marimo-deck-progress .marimo-icon-label {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.${STATUS_CLASS}, .marimo-deck-progress {
  box-sizing: border-box;
  width: 32px;
  height: 32px;
  padding: 6px;
  border-radius: 50%;
  background: #e0efff;
  color: #145bb0;
}

.${STATUS_CLASS}[${STATUS_ATTR}="ready"], .marimo-deck-progress[data-state="ready"] {
  background: #dcfce7;
  color: #157044;
}

.${STATUS_CLASS}[${STATUS_ATTR}="static"], .marimo-deck-progress[data-state="static"] {
  background: #fef3c7;
  color: #974805;
}

.quarto-dark .${STATUS_CLASS}, .quarto-dark .marimo-deck-progress {
  background: #183757;
  color: #a5d5ff;
}
.quarto-dark .${STATUS_CLASS}[${STATUS_ATTR}="ready"],
.quarto-dark .marimo-deck-progress[data-state="ready"] {
  background: #124635;
  color: #91edba;
}
.quarto-dark .${STATUS_CLASS}[${STATUS_ATTR}="static"],
.quarto-dark .marimo-deck-progress[data-state="static"] {
  background: #573310;
  color: #ffda85;
}

@keyframes marimo-demo-spin {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: no-preference) {
  svg[data-marimo-icon="loading"] {
    animation: marimo-demo-spin 1s linear infinite;
  }
}

.demo-marimo[${STATIC_GROUP_ATTR}="true"] ${MARIMO_ISLAND_TAG},
.demo-marimo[${STATIC_GROUP_ATTR}="true"] .${MARIMO_ERROR_CLASS},
.demo-marimo[${STATIC_GROUP_ATTR}="true"] ${MARIMO_ELEMENT_NAME}[${STATIC_EMPTY_ATTR}="true"],
.demo-marimo[${STATIC_GROUP_ATTR}="true"] marimo-ui-element,
.demo-marimo[${STATIC_GROUP_ATTR}="true"] marimo-slider,
.demo-marimo[${STATIC_GROUP_ATTR}="true"] input[type="range"],
.demo-marimo[${STATIC_GROUP_ATTR}="true"] [role="slider"] {
  display: none !important;
}

.${STATIC_VIEW_CLASS} {
  display: block;
}

.${STATIC_VIEW_CLASS} pre.marimo-static-plain,
.${STATIC_VIEW_CLASS} pre.marimo-static-json {
  margin: 0.5rem 0;
  padding: 0.5rem 0.75rem;
  border-radius: 6px;
  overflow-x: auto;
  background: rgba(241, 245, 249, 0.85);
  color: #0f172a;
}

.quarto-dark .${STATIC_VIEW_CLASS} pre.marimo-static-plain,
.quarto-dark .${STATIC_VIEW_CLASS} pre.marimo-static-json {
  background: rgba(30, 41, 59, 0.85);
  color: #f8fafc;
}
`;

export interface GroupReadinessTracker {
  badge: HTMLSpanElement;
  destroy(): void;
}

interface ObserverHost {
  MutationObserver?: typeof MutationObserver;
}

interface NavigatorHost {
  navigator?: { onLine?: boolean };
}

interface TimerHost {
  setTimeout?: typeof globalThis.setTimeout;
  clearTimeout?: typeof globalThis.clearTimeout;
}

interface RuntimeModuleLike {
  initialize?: () => Promise<unknown> | unknown;
  canReplaceApp?: () => boolean;
}

interface BridgeRuntimeState {
  activeApp?: {
    app?: {
      id?: string;
      notebookCode?: string;
    };
  };
  resolvedModules?: Map<string, RuntimeModuleLike>;
}

interface ExportContextLike {
  trusted?: boolean;
  notebookCode?: unknown;
}

type RecoveryListener = (succeeded: boolean, reason?: string) => void;

interface AppRecoveryRecord {
  status: "in-flight" | "succeeded" | "failed" | "unavailable";
  failureReason?: string;
  listeners: Set<RecoveryListener>;
}

interface GroupEvaluation {
  status: ReadinessStatus;
  allReady: boolean;
  hasError: boolean;
  offline: boolean;
  appIds: Set<string>;
  shadowRoots: ShadowRoot[];
  hosts: Element[];
  standaloneIslands: Element[];
}

const recoveryByDocument = new WeakMap<
  Document,
  Map<string, AppRecoveryRecord>
>();

/**
 * Tracks actual Marimo reactive readiness for one top-level `.demo-marimo`
 * group and renders an accessible Spanish status badge (`Cargando`, `Lista`,
 * or `Vista estática`) inside its `.marimo-demo-toolbar`.
 *
 * Readiness follows the real `@marimo-team/islands` lifecycle (0.23.x & 0.26.x):
 * 1. Pre-`kernel-ready` SSR keeps `<marimo-cell-output>` and has no
 *    `data-status` -> stays `Cargando` while online.
 * 2. Post-`kernel-ready`, pre-`completed-run` (`islandsHydratedAtom === false`)
 *    sets `data-status` (often `"idle"`) while `MarimoOutputWrapper` still
 *    renders `<div class="relative min-h-6 empty:hidden">` -> stays `Cargando`.
 * 3. Post-`completed-run` (`islandsHydratedAtom === true`) replaces the
 *    `empty:hidden` fallback with a hydrated output wrapper
 *    (`[data-cell-role="output"]` or non-`empty:hidden` direct child `<div>`)
 *    and `data-status="idle"` -> flips that group independently to `Lista`.
 * 4. Genuine runtime load failure (`.marimo-island-error`) or offline browser
 *    state (`navigator.onLine === false`) before reactive hydration transitions
 *    the group to `Vista estática`, rendering compiled static output while
 *    suppressing unusable interactive widget shells and raw error clutter.
 * 5. Bounded recovery: if the runtime sets `activeApp` (e.g. after a 20s RPC
 *    timeout leaves a leaked `RuntimeContext` and stuck `empty:hidden`), runs
 *    at most one deduplicated `replaceSession` recovery per `(doc, appId)`
 *    after a grace window; if recovery fails/times out or overall startup
 *    stalls, falls back safely to `Vista estática` while keeping live recovery
 *    to `Lista` open if genuine hydration completes later.
 */
export function attachGroupReadinessTracker(
  group: HTMLElement,
  toolbar: HTMLElement,
  doc: Document,
  win: Window | undefined,
  onUpdate?: (status: ReadinessStatus) => void,
  recoveryOptions?: ReadinessRecoveryOptions,
): GroupReadinessTracker {
  const badge = doc.createElement("span");
  badge.className = STATUS_CLASS;
  badge.setAttribute("role", "status");
  badge.setAttribute("aria-live", "polite");
  badge.setAttribute("aria-atomic", "true");
  badge.setAttribute(STATUS_ATTR, STATUS_LOADING);
  setDemoIcon(badge, STATUS_LOADING, LABEL_LOADING);

  toolbar.insertBefore(badge, toolbar.firstChild);
  const retry = doc.createElement("button");
  retry.type = "button";
  retry.className = "marimo-demo-retry";
  retry.textContent = "Reintentar";
  retry.hidden = true;
  toolbar.insertBefore(retry, badge.nextSibling);
  const outputSelector = group.getAttribute("data-marimo-ready-selector");
  // Some control fonts are requested only when Reveal exposes a slide.
  // Resolve optional fonts during startup; system fonts remain a valid fallback.
  const font = group.getAttribute("data-marimo-font");
  let fontStarted = false;
  let fontTimer: number | null = null;
  let fontDone = !font || !doc.fonts;
  let outputTimer: number | null = null;
  let outputStarted: number | null = null;
  let outputRetried = false;
  let outputReady = false;

  const graceMs = Math.max(
    0,
    recoveryOptions?.postActivationGraceMs ?? DEFAULT_POST_ACTIVATION_GRACE_MS,
  );
  const postRecoveryWaitMs = Math.max(
    0,
    recoveryOptions?.postRecoveryWaitMs ?? DEFAULT_POST_RECOVERY_WAIT_MS,
  );
  const startupDeadlineMs = Math.max(
    0,
    recoveryOptions?.startupDeadlineMs ?? DEFAULT_STARTUP_DEADLINE_MS,
  );
  const defaultPollMs = Math.min(
    DEFAULT_POST_ACTIVATION_POLL_MS,
    Math.max(10, Math.floor(graceMs / 2)),
  );
  const pollMs = Math.max(
    5,
    recoveryOptions?.postActivationPollMs ?? defaultPollMs,
  );

  let destroyed = false;
  let currentStatus: ReadinessStatus = STATUS_LOADING;
  let stalledStatic = false;
  let recoveryRequested = false;

  let postActivationPollTimer: number | null = null;
  let postActivationGraceTimer: number | null = null;
  let postRecoveryWaitTimer: number | null = null;
  let startupDeadlineTimer: number | null = null;
  let subscribedRecord: AppRecoveryRecord | null = null;
  let recoveryListener: RecoveryListener | null = null;

  const latchedReadyIslands = new WeakSet<Element>();
  const capturedFallbacks = new WeakMap<Element, string>();
  const shadowObservers = new Map<ShadowRoot, MutationObserver>();
  const standaloneViews = new Map<Element, HTMLDivElement>();
  const ObserverCtor = getMutationObserverCtor(win);
  const diagnostics = registerGroupDiagnostics(
    doc,
    win,
    group,
    () => currentStatus,
    () => badge.textContent ?? "",
  );

  const clearRecoverySubscription = (): void => {
    if (subscribedRecord && recoveryListener) {
      subscribedRecord.listeners.delete(recoveryListener);
    }
    subscribedRecord = null;
    recoveryListener = null;
  };

  const clearTimerRef = (id: number | null): null => {
    if (id !== null) {
      cancelTimer(win, id);
    }
    return null;
  };

  const clearAllTimers = (): void => {
    postActivationPollTimer = clearTimerRef(postActivationPollTimer);
    postActivationGraceTimer = clearTimerRef(postActivationGraceTimer);
    postRecoveryWaitTimer = clearTimerRef(postRecoveryWaitTimer);
    startupDeadlineTimer = clearTimerRef(startupDeadlineTimer);
    clearRecoverySubscription();
  };

  const applyStatus = (nextStatus: ReadinessStatus, reason?: string): void => {
    if (nextStatus === currentStatus) {
      return;
    }
    const prevStatus = currentStatus;
    currentStatus = nextStatus;
    retry.hidden = nextStatus !== STATUS_STATIC;
    badge.setAttribute(STATUS_ATTR, nextStatus);
    setDemoIcon(
      badge,
      nextStatus,
      {
        ready: LABEL_READY,
        static: LABEL_STATIC,
        loading: LABEL_LOADING,
      }[nextStatus],
    );
    diagnostics.recordTransition(prevStatus, nextStatus, reason);
  };

  const enterStalledStatic = (
    eventType: "recovery-failed" | "stall-fallback",
    reason: string,
  ): void => {
    if (destroyed || currentStatus !== STATUS_LOADING) {
      return;
    }
    stalledStatic = true;
    clearAllTimers();
    diagnostics.recordEvent(eventType, STATUS_STATIC, reason);
    evaluate(reason);
  };

  const initiateGroupRecovery = (appId: string): void => {
    if (destroyed || currentStatus !== STATUS_LOADING) {
      return;
    }
    recoveryRequested = true;
    startupDeadlineTimer = clearTimerRef(startupDeadlineTimer);
    postActivationPollTimer = clearTimerRef(postActivationPollTimer);
    postActivationGraceTimer = clearTimerRef(postActivationGraceTimer);

    const { record, triggered } = triggerBoundedAppRecovery(doc, win, appId);
    if (triggered) {
      diagnostics.recordEvent("recovery-attempt", STATUS_LOADING, appId);
    }

    if (record.status === "unavailable" || record.status === "failed") {
      enterStalledStatic(
        "recovery-failed",
        record.failureReason ?? "recovery-unavailable",
      );
      return;
    }

    if (record.status === "in-flight") {
      clearRecoverySubscription();
      const listener = (succeeded: boolean, reason?: string): void => {
        if (destroyed || currentStatus !== STATUS_LOADING) {
          return;
        }
        if (!succeeded) {
          enterStalledStatic("recovery-failed", reason ?? "recovery-rejected");
        }
      };
      subscribedRecord = record;
      recoveryListener = listener;
      record.listeners.add(listener);
    }

    if (postRecoveryWaitTimer === null) {
      postRecoveryWaitTimer = scheduleTimer(win, () => {
        postRecoveryWaitTimer = null;
        enterStalledStatic("recovery-failed", "post-recovery-timeout");
      }, postRecoveryWaitMs);
    }
  };

  const syncRecoveryTimers = (evaluation: GroupEvaluation): void => {
    if (destroyed) {
      return;
    }
    if (evaluation.status !== STATUS_LOADING) {
      clearAllTimers();
      return;
    }

    if (!recoveryRequested && startupDeadlineTimer === null) {
      startupDeadlineTimer = scheduleTimer(win, () => {
        startupDeadlineTimer = null;
        enterStalledStatic("stall-fallback", "startup-deadline");
      }, startupDeadlineMs);
    }

    if (recoveryRequested) {
      return;
    }

    const activeAppId = getActiveAppIdForGroup(win, evaluation.appIds);
    if (activeAppId !== null) {
      postActivationPollTimer = clearTimerRef(postActivationPollTimer);
      if (postActivationGraceTimer === null) {
        postActivationGraceTimer = scheduleTimer(win, () => {
          postActivationGraceTimer = null;
          if (destroyed || currentStatus !== STATUS_LOADING) {
            return;
          }
          const latestId = getActiveAppIdForGroup(win, evaluation.appIds);
          if (latestId !== null) {
            initiateGroupRecovery(latestId);
          } else {
            evaluate();
          }
        }, graceMs);
      }
      return;
    }

    postActivationGraceTimer = clearTimerRef(postActivationGraceTimer);
    if (postActivationPollTimer === null) {
      postActivationPollTimer = scheduleTimer(win, () => {
        postActivationPollTimer = null;
        evaluate();
      }, pollMs);
    }
  };

  const clearStaticPresentation = (): void => {
    group.removeAttribute(STATIC_GROUP_ATTR);
    const hosts = Array.from(group.querySelectorAll(MARIMO_ELEMENT_NAME));
    for (const host of hosts) {
      host.removeAttribute(STATIC_EMPTY_ATTR);
      const view = findDirectStaticView(host);
      if (view) {
        view.remove();
      }
    }
    for (const view of standaloneViews.values()) {
      view.remove();
    }
    standaloneViews.clear();
  };

  const syncStaticPresentation = (evaluation: GroupEvaluation): void => {
    if (evaluation.status !== STATUS_STATIC) {
      clearStaticPresentation();
      return;
    }

    if (group.getAttribute(STATIC_GROUP_ATTR) !== "true") {
      group.setAttribute(STATIC_GROUP_ATTR, "true");
    }

    // Authored summaries can replace embeds that need the failed resource.
    if (group.querySelector(":scope > .marimo-summary")) return;
    for (const host of evaluation.hosts) {
      const staticHtml = resolveStaticFallback(host, capturedFallbacks);
      const existing = findDirectStaticView(host);
      if (staticHtml) {
        host.removeAttribute(STATIC_EMPTY_ATTR);
        if (!existing) {
          const view = doc.createElement("div");
          view.className = STATIC_VIEW_CLASS;
          view.setAttribute(STATIC_VIEW_ATTR, "true");
          view.innerHTML = staticHtml;
          host.appendChild(view);
        } else if (existing.innerHTML !== staticHtml) {
          existing.innerHTML = staticHtml;
        }
      } else {
        if (existing) {
          existing.remove();
        }
        host.setAttribute(STATIC_EMPTY_ATTR, "true");
      }
    }

    const activeStandalone = new Set(evaluation.standaloneIslands);
    for (const [island, view] of standaloneViews) {
      if (!activeStandalone.has(island)) {
        view.remove();
        standaloneViews.delete(island);
      }
    }
    for (const island of evaluation.standaloneIslands) {
      const staticHtml = resolveStaticFallback(island, capturedFallbacks);
      const existing = standaloneViews.get(island);
      if (staticHtml && island.parentNode) {
        if (!existing) {
          const view = doc.createElement("div");
          view.className = STATIC_VIEW_CLASS;
          view.setAttribute(STATIC_VIEW_ATTR, "true");
          view.innerHTML = staticHtml;
          island.parentNode.insertBefore(view, island.nextSibling);
          standaloneViews.set(island, view);
        } else if (existing.innerHTML !== staticHtml) {
          existing.innerHTML = staticHtml;
        }
      } else if (existing) {
        existing.remove();
        standaloneViews.delete(island);
      }
    }
  };

  const syncShadowObservers = (activeRoots: ShadowRoot[]): void => {
    if (!ObserverCtor || destroyed) {
      return;
    }
    const activeSet = new Set(activeRoots);
    for (const [root, observer] of shadowObservers) {
      if (!activeSet.has(root)) {
        observer.disconnect();
        shadowObservers.delete(root);
      }
    }
    for (const root of activeSet) {
      if (shadowObservers.has(root)) {
        continue;
      }
      const observer = new ObserverCtor(() => {
        evaluate();
      });
      try {
        observer.observe(root, OBSERVER_OPTIONS);
        shadowObservers.set(root, observer);
      } catch {
        // Ignore non-Node shadowRoot mocks in unit tests.
        observer.disconnect();
      }
    }
  };

  // SSR widgets can accept input before Python has subscribed to changes.
  // Keep the output readable and only unlock controls we locked ourselves.
  const lockedControls = new Set<Element>();
  const unlockControls = (): void => {
    for (const control of lockedControls) control.removeAttribute("inert");
    lockedControls.clear();
  };

  // A cell can be idle before its chart has rendered. Same-origin srcdoc
  // frames have independent DOMs, so host mutation observers cannot see them.
  const outputRoots = (): ParentNode[] => {
    const roots: ParentNode[] = [group];
    for (const root of roots) {
      for (const child of root.querySelectorAll("*")) {
        if (child.shadowRoot) roots.push(child.shadowRoot);
      }
    }
    return roots;
  };
  const outputFrames = () =>
    outputRoots().flatMap((root) =>
      Array.from(root.querySelectorAll<HTMLIFrameElement>("iframe[srcdoc]"))
        .filter((frame) => !frame.closest(".marimo-demo-static-view"))
    );
  const checkOutput = () => {
    if (!fontDone && font && !fontStarted) {
      fontStarted = true;
      const finish = () => {
        if (fontDone || destroyed) return;
        fontTimer = clearTimerRef(fontTimer);
        fontDone = true;
        evaluate();
      };
      fontTimer = scheduleTimer(win, finish, 3000);
      void doc.fonts.load(font).then(finish, finish);
    }
    if (!outputSelector || outputReady) return fontDone;
    const frames = outputFrames();
    try {
      outputReady = outputRoots().some((root) =>
        root.querySelector(outputSelector)
      ) ||
        frames.some((frame) =>
          frame.contentDocument?.querySelector(outputSelector)
        );
    } catch {
      // A malformed authored selector should affect only this group.
      stalledStatic = true;
    }
    if (outputReady) return fontDone;
    outputStarted ??= Date.now();
    const elapsed = Date.now() - outputStarted;
    if (elapsed >= startupDeadlineMs) stalledStatic = true;
    if (
      !stalledStatic && !outputRetried && frames.length &&
      elapsed >= postRecoveryWaitMs
    ) {
      outputRetried = true;
      for (const frame of frames) frame.setAttribute("srcdoc", frame.srcdoc);
    }
    if (!stalledStatic && outputTimer === null) {
      outputTimer = scheduleTimer(win, () => {
        outputTimer = null;
        evaluate();
      }, 200);
    }
    return false;
  };

  const evaluate = (reason?: string): void => {
    if (destroyed) {
      return;
    }
    const evaluation = evaluateGroupReadiness(
      group,
      win,
      latchedReadyIslands,
      capturedFallbacks,
      stalledStatic,
    );
    const waitingForOutput = evaluation.allReady && !checkOutput();
    if (waitingForOutput) {
      evaluation.status = stalledStatic || evaluation.offline
        ? STATUS_STATIC
        : STATUS_LOADING;
    } else if (evaluation.allReady && stalledStatic) {
      stalledStatic = false;
    }
    if (evaluation.status === STATUS_LOADING) {
      for (const root of [group, ...evaluation.shadowRoots]) {
        for (
          const control of root.querySelectorAll(
            "marimo-ui-element:not([inert])",
          )
        ) {
          control.setAttribute("inert", "");
          lockedControls.add(control);
        }
      }
    } else {
      unlockControls();
    }
    syncShadowObservers(evaluation.shadowRoots);
    syncStaticPresentation(evaluation);
    applyStatus(evaluation.status, reason);
    if (waitingForOutput) clearAllTimers();
    else syncRecoveryTimers(evaluation);
    onUpdate?.(evaluation.status);
  };

  const onRetry = () => {
    if (destroyed || currentStatus !== STATUS_STATIC) return;
    evaluate();
    if (currentStatus !== STATUS_STATIC) return;
    const frames = outputSelector && !outputReady ? outputFrames() : [];
    if (frames.length) {
      stalledStatic = false;
      outputStarted = null;
      outputRetried = false;
      for (const frame of frames) frame.setAttribute("srcdoc", frame.srcdoc);
      evaluate();
      return;
    }
    // An import failure can leave no active runtime. Reload only on
    // explicit confirmation because the document shares one Python app.
    if (
      win?.confirm(
        "Para reintentar se recargará la presentación en esta diapositiva. Se perderán los cambios en las demostraciones. ¿Continuar?",
      )
    ) {
      win.location.reload();
    }
  };
  retry.addEventListener("click", onRetry);
  let groupObserver: MutationObserver | null = null;
  if (ObserverCtor) {
    groupObserver = new ObserverCtor((records) => {
      if (destroyed) {
        return;
      }
      if (
        records.length > 0 &&
        records.every((record) => isSelfManagedMutation(record, toolbar))
      ) {
        return;
      }
      evaluate();
    });
    groupObserver.observe(group, OBSERVER_OPTIONS);
  }

  evaluate();

  return {
    badge,
    destroy(): void {
      if (destroyed) {
        return;
      }
      destroyed = true;
      clearAllTimers();
      if (groupObserver) {
        groupObserver.disconnect();
        groupObserver = null;
      }
      for (const observer of shadowObservers.values()) {
        observer.disconnect();
      }
      shadowObservers.clear();
      clearStaticPresentation();
      unlockControls();
      outputTimer = clearTimerRef(outputTimer);
      fontTimer = clearTimerRef(fontTimer);
      retry.removeEventListener("click", onRetry);
      retry.remove();
      diagnostics.destroy();
      badge.remove();
    },
  };
}

function evaluateGroupReadiness(
  group: HTMLElement,
  win: Window | undefined,
  latchedReadyIslands: WeakSet<Element>,
  capturedFallbacks: WeakMap<Element, string>,
  stalledStatic: boolean,
): GroupEvaluation {
  const hosts = Array.from(group.querySelectorAll(MARIMO_ELEMENT_NAME));
  const shadowRoots: ShadowRoot[] = [];
  const islands = new Set<Element>();
  const hostOwnedIslands = new Set<Element>();
  const failedIslands = new Set<Element>();
  const appIds = new Set<string>();
  let hasError = hasErrorElement(group);
  let allReady = !hasError;

  for (const host of hosts) {
    captureStaticFallback(host, capturedFallbacks);
    const hostAppId = host.getAttribute("data-marimo-app-id");
    if (hostAppId) {
      appIds.add(hostAppId);
    }

    const shadow = getQueryableShadowRoot(host);
    let hostFailed = hasErrorElement(host);
    if (shadow) {
      shadowRoots.push(shadow);
      if (hasErrorElement(shadow)) {
        hostFailed = true;
      }
    }
    if (hostFailed) {
      hasError = true;
      allReady = false;
    }

    let hostIslands = Array.from(host.querySelectorAll(MARIMO_ISLAND_TAG));
    if (hostIslands.length === 0 && shadow) {
      hostIslands = Array.from(shadow.querySelectorAll(MARIMO_ISLAND_TAG));
    }

    if (hostIslands.length === 0) {
      allReady = false;
    } else {
      for (const island of hostIslands) {
        hostOwnedIslands.add(island);
        const islandAppId = island.getAttribute("data-app-id");
        if (islandAppId) {
          appIds.add(islandAppId);
        }
        if (hostFailed) {
          failedIslands.add(island);
          latchedReadyIslands.delete(island);
        }
        islands.add(island);
      }
    }
  }

  const standaloneIslands: Element[] = [];
  for (const island of Array.from(group.querySelectorAll(MARIMO_ISLAND_TAG))) {
    islands.add(island);
    const islandAppId = island.getAttribute("data-app-id");
    if (islandAppId) {
      appIds.add(islandAppId);
    }
    if (!hostOwnedIslands.has(island)) {
      captureStaticFallback(island, capturedFallbacks);
      standaloneIslands.push(island);
    }
  }

  const offline = isOffline(win);

  // A .demo-marimo group with zero <marimo-quarto-island> and zero
  // <marimo-island> elements has nothing waiting on Pyodide reactivity.
  if (hosts.length === 0 && islands.size === 0) {
    return {
      status: hasError ? STATUS_STATIC : STATUS_READY,
      allReady: !hasError,
      hasError,
      offline,
      appIds,
      shadowRoots,
      hosts,
      standaloneIslands,
    };
  }

  for (const island of islands) {
    if (failedIslands.has(island)) {
      allReady = false;
      continue;
    }
    if (hasErrorElement(island)) {
      hasError = true;
      allReady = false;
      latchedReadyIslands.delete(island);
      continue;
    }
    // Non-reactive cells (e.g. eval: false / disabled) do not need Pyodide.
    if (island.getAttribute("data-reactive") === "false") {
      continue;
    }
    if (!isReactiveIslandReady(island, latchedReadyIslands)) {
      allReady = false;
    }
  }

  let status: ReadinessStatus;
  if (allReady) {
    status = STATUS_READY;
  } else if (hasError || offline || stalledStatic) {
    status = STATUS_STATIC;
  } else {
    status = STATUS_LOADING;
  }

  return {
    status,
    allReady,
    hasError,
    offline,
    appIds,
    shadowRoots,
    hosts,
    standaloneIslands,
  };
}

function getRuntimeState(win: Window | undefined): BridgeRuntimeState | null {
  if (!win) {
    return null;
  }
  const winRec = win as unknown as Record<PropertyKey, unknown>;
  const raw = winRec[RUNTIME_STATE_SYMBOL];
  if (!raw || typeof raw !== "object") {
    return null;
  }
  return raw as BridgeRuntimeState;
}

function getActiveAppIdForGroup(
  win: Window | undefined,
  groupAppIds: Set<string>,
): string | null {
  const runtimeState = getRuntimeState(win);
  if (!runtimeState?.activeApp) {
    return null;
  }
  const activeId = runtimeState.activeApp.app?.id;
  const resolvedId = typeof activeId === "string" && activeId.length > 0
    ? activeId
    : null;
  if (groupAppIds.size === 0) {
    return resolvedId ?? "__default__";
  }
  if (resolvedId && groupAppIds.has(resolvedId)) {
    return resolvedId;
  }
  return null;
}

function triggerBoundedAppRecovery(
  doc: Document,
  win: Window | undefined,
  appId: string,
): { record: AppRecoveryRecord; triggered: boolean } {
  let docMap = recoveryByDocument.get(doc);
  if (!docMap) {
    docMap = new Map<string, AppRecoveryRecord>();
    recoveryByDocument.set(doc, docMap);
  }
  const existing = docMap.get(appId);
  if (existing) {
    return { record: existing, triggered: false };
  }

  const runtimeState = getRuntimeState(win);
  const replaceableModule = findReplaceableRuntimeModule(runtimeState);
  if (!win || !runtimeState || !replaceableModule) {
    const unavailable: AppRecoveryRecord = {
      status: "unavailable",
      failureReason: "no-replaceable-module",
      listeners: new Set(),
    };
    docMap.set(appId, unavailable);
    return { record: unavailable, triggered: false };
  }

  const winRec = win as unknown as Record<PropertyKey, unknown>;
  if (!bumpExportContextNotebookCode(winRec, runtimeState)) {
    const unavailable: AppRecoveryRecord = {
      status: "unavailable",
      failureReason: "missing-notebook-code",
      listeners: new Set(),
    };
    docMap.set(appId, unavailable);
    return { record: unavailable, triggered: false };
  }

  const record: AppRecoveryRecord = {
    status: "in-flight",
    listeners: new Set(),
  };
  docMap.set(appId, record);

  const notify = (succeeded: boolean, reason?: string): void => {
    const listeners = Array.from(record.listeners);
    record.listeners.clear();
    for (const listener of listeners) {
      listener(succeeded, reason);
    }
  };

  void Promise.resolve()
    .then(() => replaceableModule.initialize?.())
    .then(
      () => {
        record.status = "succeeded";
        notify(true);
      },
      (error: unknown) => {
        record.status = "failed";
        record.failureReason = error instanceof Error
          ? error.message
          : String(error);
        notify(false, record.failureReason);
      },
    );

  return { record, triggered: true };
}

function findReplaceableRuntimeModule(
  runtimeState: BridgeRuntimeState | null,
): RuntimeModuleLike | null {
  const modules = runtimeState?.resolvedModules;
  if (!(modules instanceof Map)) {
    return null;
  }
  for (const mod of modules.values()) {
    if (
      mod &&
      typeof mod.initialize === "function" &&
      mod.canReplaceApp?.() === true
    ) {
      return mod;
    }
  }
  return null;
}

function bumpExportContextNotebookCode(
  winRec: Record<PropertyKey, unknown>,
  runtimeState: BridgeRuntimeState,
): boolean {
  const existing = winRec.__MARIMO_EXPORT_CONTEXT__ as
    | ExportContextLike
    | undefined;
  const fallbackCode = runtimeState.activeApp?.app?.notebookCode;
  let baseCode: string | null = null;
  if (typeof existing?.notebookCode === "string") {
    baseCode = existing.notebookCode;
  } else if (typeof fallbackCode === "string") {
    baseCode = fallbackCode;
  }
  if (baseCode === null) {
    return false;
  }
  const nextCode = `${baseCode}${RECOVERY_COMMENT_SUFFIX}`;
  if (existing && typeof existing === "object") {
    existing.trusted = true;
    existing.notebookCode = nextCode;
  } else {
    winRec.__MARIMO_EXPORT_CONTEXT__ = {
      trusted: true,
      notebookCode: nextCode,
    };
  }
  return true;
}

function scheduleTimer(
  win: Window | undefined,
  fn: () => void,
  ms: number,
): number {
  const setT = (win as unknown as TimerHost | undefined)?.setTimeout;
  if (typeof setT === "function" && setT !== globalThis.setTimeout) {
    try {
      return setT.call(win, fn, ms);
    } catch {
      // Fall back when linkedom proxies wrap WebIDL globalThis.setTimeout.
    }
  }
  return globalThis.setTimeout(fn, ms);
}

function cancelTimer(win: Window | undefined, id: number): void {
  const clearT = (win as unknown as TimerHost | undefined)?.clearTimeout;
  if (typeof clearT === "function" && clearT !== globalThis.clearTimeout) {
    try {
      clearT.call(win, id);
      return;
    } catch {
      // Fall back when linkedom proxies wrap WebIDL globalThis.clearTimeout.
    }
  }
  globalThis.clearTimeout(id);
}

function captureStaticFallback(
  target: Element,
  capturedFallbacks: WeakMap<Element, string>,
): void {
  if (capturedFallbacks.has(target)) {
    return;
  }

  const directFallback = extractPreRenderedFallback(target);
  if (directFallback !== null) {
    capturedFallbacks.set(target, directFallback);
    return;
  }

  const extracted = extractLiveSsrFallback(target);
  if (extracted !== null) {
    capturedFallbacks.set(target, extracted);
  }
}

function resolveStaticFallback(
  target: Element,
  capturedFallbacks: WeakMap<Element, string>,
): string {
  const cached = capturedFallbacks.get(target);
  if (cached !== undefined) {
    return cached;
  }
  const directFallback = extractPreRenderedFallback(target);
  if (directFallback !== null) {
    capturedFallbacks.set(target, directFallback);
    return directFallback;
  }
  const extracted = extractLiveSsrFallback(target);
  if (extracted !== null) {
    capturedFallbacks.set(target, extracted);
    return extracted;
  }
  return "";
}

function extractPreRenderedFallback(target: Element): string | null {
  const direct = target.querySelector(`[${STATIC_FALLBACK_ATTR}="true"]`);
  if (direct) {
    return direct.innerHTML.trim();
  }
  const noscript = target.querySelector("noscript.marimo-static-noscript");
  if (!noscript) {
    return null;
  }
  const raw = noscript.textContent ?? "";
  const match = raw.match(
    /<div\b[^>]*data-marimo-static-fallback=["']true["'][^>]*>([\s\S]*)<\/div>/i,
  );
  if (match) {
    return match[1].trim();
  }
  return extractStaticHtmlFromCellOutput(raw);
}

function extractLiveSsrFallback(target: Element): string | null {
  const shadow = getQueryableShadowRoot(target);
  const cellOutput = target.querySelector(MARIMO_CELL_OUTPUT_TAG) ??
    shadow?.querySelector(MARIMO_CELL_OUTPUT_TAG) ??
    null;
  if (!cellOutput) {
    return null;
  }

  const parts: string[] = [];
  if (target.tagName.toLowerCase() === MARIMO_ELEMENT_NAME) {
    const sourceBlock = extractLeadingSourceBlock(target.innerHTML);
    if (sourceBlock) {
      parts.push(sourceBlock);
    }
  }
  const cleaned = extractStaticHtmlFromCellOutput(cellOutput.innerHTML);
  if (cleaned) {
    parts.push(cleaned);
  }
  return parts.join("\n").trim();
}

function findDirectStaticView(container: Element): HTMLDivElement | null {
  for (const child of Array.from(container.children)) {
    if (child.getAttribute(STATIC_VIEW_ATTR) === "true") {
      return child as HTMLDivElement;
    }
  }
  return null;
}

function isStaticViewElement(node: Node): boolean {
  return (
    node.nodeType === 1 &&
    (node as Element).getAttribute(STATIC_VIEW_ATTR) === "true"
  );
}

function isNodeInsideStaticView(node: Node | null): boolean {
  let current: Node | null = node;
  while (current) {
    if (isStaticViewElement(current)) {
      return true;
    }
    current = current.parentNode;
  }
  return false;
}

function isSelfManagedMutation(
  record: MutationRecord,
  toolbar: HTMLElement,
): boolean {
  if (
    isNodeInside(toolbar, record.target) ||
    isNodeInsideStaticView(record.target)
  ) {
    return true;
  }
  if (record.type === "childList") {
    const added = Array.from(record.addedNodes);
    const removed = Array.from(record.removedNodes);
    if (added.length > 0 || removed.length > 0) {
      const addedOnlyViews = added.every(isStaticViewElement);
      const removedOnlyViews = removed.every(isStaticViewElement);
      return addedOnlyViews && removedOnlyViews;
    }
  }
  return false;
}

function isReactiveIslandReady(
  island: Element,
  latchedReadyIslands: WeakSet<Element>,
): boolean {
  if (hasErrorElement(island) || !isIslandStructurallyHydrated(island)) {
    latchedReadyIslands.delete(island);
    return false;
  }

  const status = island.getAttribute("data-status");
  if (status === "idle") {
    latchedReadyIslands.add(island);
    return true;
  }

  // Latch readiness across normal subsequent re-runs (e.g. slider drags) once
  // the island has completed initial hydration and reached "idle".
  if (
    latchedReadyIslands.has(island) &&
    (status === "running" || status === "queued")
  ) {
    return true;
  }

  latchedReadyIslands.delete(island);
  return false;
}

function isIslandStructurallyHydrated(island: Element): boolean {
  if (island.querySelector(MARIMO_CELL_OUTPUT_TAG) !== null) {
    return false;
  }

  const directDivs: Element[] = [];
  for (const child of Array.from(island.children)) {
    if (child.tagName.toLowerCase() === "div") {
      directDivs.push(child);
    }
  }
  if (directDivs.some((div) => hasClassToken(div, PRE_HYDRATION_CLASS))) {
    return false;
  }

  const roleOutput = island.querySelector('[data-cell-role="output"]');
  if (roleOutput && !hasClassToken(roleOutput, PRE_HYDRATION_CLASS)) {
    return true;
  }

  return directDivs.length > 0;
}

function hasErrorElement(root: Element | ShadowRoot): boolean {
  return root.querySelector(`.${MARIMO_ERROR_CLASS}`) !== null;
}

function hasClassToken(element: Element, token: string): boolean {
  if (element.classList && element.classList.contains(token)) {
    return true;
  }
  const classAttr = element.getAttribute("class");
  if (!classAttr) {
    return false;
  }
  return classAttr.trim().split(/\s+/).includes(token);
}

function getQueryableShadowRoot(host: Element): ShadowRoot | null {
  const shadow = host.shadowRoot;
  if (
    !shadow ||
    typeof shadow.querySelector !== "function" ||
    typeof shadow.querySelectorAll !== "function"
  ) {
    return null;
  }
  return shadow;
}

function isOffline(win: Window | undefined): boolean {
  if (win) {
    const onLine = (win as unknown as NavigatorHost).navigator?.onLine;
    if (typeof onLine === "boolean") {
      return !onLine;
    }
  }
  if (typeof globalThis.navigator !== "undefined") {
    return globalThis.navigator.onLine === false;
  }
  return false;
}

function getMutationObserverCtor(
  win: Window | undefined,
): typeof MutationObserver | undefined {
  if (win) {
    const ctor = (win as unknown as ObserverHost).MutationObserver;
    if (typeof ctor === "function") {
      return ctor;
    }
  }
  if (typeof globalThis.MutationObserver === "function") {
    return globalThis.MutationObserver;
  }
  return undefined;
}

function isNodeInside(container: Node, target: Node | null): boolean {
  if (!target) {
    return false;
  }
  if (typeof container.contains === "function") {
    return container.contains(target);
  }
  let current: Node | null = target;
  while (current) {
    if (current === container) {
      return true;
    }
    current = current.parentNode;
  }
  return false;
}
