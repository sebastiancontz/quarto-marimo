import { MARIMO_ELEMENT_NAME } from "../island-element.ts";

const DIAGNOSTICS_GLOBAL_KEY = "__MARIMO_REVEALJS_DIAGNOSTICS__";
const RUNTIME_STATE_SYMBOL = Symbol.for(
  "@marimo-team/islands-bridge/runtime-state",
);
const MAX_EVENTS = 200;

export interface IslandDiagnosticSnapshot {
  connected: boolean;
  appId: string | null;
  cellId: string | null;
  cellIdx: string | null;
  reactive: string | null;
  status: string | null;
  hasCellOutput: boolean;
  hasEmptyHidden: boolean;
  hasRoleOutput: boolean;
  hasError: boolean;
  hasSlider: boolean;
  hasShadowRoot: boolean;
}

export interface HostDiagnosticSnapshot {
  id: string | null;
  connected: boolean;
  appId: string | null;
  cellIndex: string | null;
  hasError: boolean;
  hasShadowRoot: boolean;
  hasStaticView: boolean;
  staticEmpty: boolean;
  islands: IslandDiagnosticSnapshot[];
}

export interface GroupDiagnosticSnapshot {
  id: string | null;
  status: string;
  badgeText: string;
  staticMode: boolean;
  hosts: HostDiagnosticSnapshot[];
  standaloneIslands: IslandDiagnosticSnapshot[];
}

export interface RuntimeStateSummary {
  present: boolean;
  key: string | null;
  firstInitializedAppId: string | null;
  hasActiveApp: boolean;
  activeAppId: string | null;
  activeAppHostCount: number;
  activeAppReplaceable: boolean;
  loadedModules: string[];
  resolvedModules: string[];
  appAssets: Array<{
    appId: string;
    leaseCount: number;
    hasModules: boolean;
  }>;
  hasExportContext: boolean;
  hasMountConfig: boolean;
}

export type DiagnosticEventType =
  | "init"
  | "transition"
  | "recovery-attempt"
  | "recovery-failed"
  | "stall-fallback"
  | "destroy";

export interface DiagnosticEvent {
  timeMs: number;
  groupId: string | null;
  type: DiagnosticEventType;
  from: string | null;
  to: string;
  reason?: string;
}

export interface RevealJsDiagnosticsSnapshot {
  timestampMs: number;
  readyState: string;
  onLine: boolean | null;
  marimoQuartoIslandDefined: boolean;
  marimoIslandDefined: boolean;
  marimoSliderDefined: boolean;
  hasLoadingToast: boolean;
  runtimeState: RuntimeStateSummary;
  documentHosts: HostDiagnosticSnapshot[];
  groups: GroupDiagnosticSnapshot[];
  events: DiagnosticEvent[];
}

export interface RevealJsDiagnosticsApi {
  getSnapshot(): RevealJsDiagnosticsSnapshot;
  getEvents(): DiagnosticEvent[];
}

export interface GroupDiagnosticHandle {
  recordTransition(from: string | null, to: string, reason?: string): void;
  recordEvent(
    type: "recovery-attempt" | "recovery-failed" | "stall-fallback",
    status: string,
    reason?: string,
  ): void;
  destroy(): void;
}

interface TrackedGroupEntry {
  group: HTMLElement;
  getStatus: () => string;
  getBadgeText: () => string;
}

interface DiagnosticsRegistry {
  doc: Document;
  win: Window;
  groups: Set<TrackedGroupEntry>;
  events: DiagnosticEvent[];
  api: RevealJsDiagnosticsApi;
}

interface BridgeAppAssetState {
  leases?: Set<unknown>;
  modules?: unknown[];
}

interface BridgeActiveApp {
  app?: { id?: string };
  hosts?: unknown[];
  replaceable?: boolean;
}

interface BridgeRuntimeState {
  key?: string;
  firstInitializedAppId?: string;
  activeApp?: BridgeActiveApp;
  loadedModules?: Map<string, unknown>;
  resolvedModules?: Map<string, unknown>;
  appAssets?: Map<string, BridgeAppAssetState>;
}

interface PerfHost {
  performance?: { now?: () => number };
}

const registriesByWindow = new WeakMap<Window, DiagnosticsRegistry>();

/**
 * Registers a `.demo-marimo` group with a lightweight, read-only diagnostics
 * hook on `window.__MARIMO_REVEALJS_DIAGNOSTICS__`. Adds zero DOM event
 * listeners and removes itself cleanly when all tracked groups are destroyed.
 */
export function registerGroupDiagnostics(
  doc: Document,
  win: Window | undefined,
  group: HTMLElement,
  getStatus: () => string,
  getBadgeText: () => string,
): GroupDiagnosticHandle {
  if (!win) {
    return {
      recordTransition() {},
      recordEvent() {},
      destroy() {},
    };
  }

  let registry = registriesByWindow.get(win);
  if (!registry) {
    const groups = new Set<TrackedGroupEntry>();
    const events: DiagnosticEvent[] = [];
    const api: RevealJsDiagnosticsApi = {
      getSnapshot: () => buildSnapshot(doc, win, groups, events),
      getEvents: () => events.slice(),
    };
    registry = { doc, win, groups, events, api };
    registriesByWindow.set(win, registry);
    exposeDiagnosticsGlobal(win, api);
  }

  const entry: TrackedGroupEntry = { group, getStatus, getBadgeText };
  registry.groups.add(entry);

  const pushEvent = (event: DiagnosticEvent): void => {
    registry.events.push(event);
    if (registry.events.length > MAX_EVENTS) {
      registry.events.shift();
    }
  };

  pushEvent({
    timeMs: nowMs(win),
    groupId: group.id || null,
    type: "init",
    from: null,
    to: getStatus(),
  });

  let destroyed = false;
  return {
    recordTransition(from: string | null, to: string, reason?: string): void {
      if (destroyed) {
        return;
      }
      pushEvent({
        timeMs: nowMs(win),
        groupId: group.id || null,
        type: "transition",
        from,
        to,
        ...(reason ? { reason } : {}),
      });
    },
    recordEvent(
      type: "recovery-attempt" | "recovery-failed" | "stall-fallback",
      status: string,
      reason?: string,
    ): void {
      if (destroyed) {
        return;
      }
      pushEvent({
        timeMs: nowMs(win),
        groupId: group.id || null,
        type,
        from: getStatus(),
        to: status,
        ...(reason ? { reason } : {}),
      });
    },
    destroy(): void {
      if (destroyed) {
        return;
      }
      destroyed = true;
      pushEvent({
        timeMs: nowMs(win),
        groupId: group.id || null,
        type: "destroy",
        from: getStatus(),
        to: "destroyed",
      });
      registry.groups.delete(entry);
      if (registry.groups.size === 0) {
        registriesByWindow.delete(win);
        clearDiagnosticsGlobal(win, registry.api);
      }
    },
  };
}

function buildSnapshot(
  doc: Document,
  win: Window,
  groups: Set<TrackedGroupEntry>,
  events: DiagnosticEvent[],
): RevealJsDiagnosticsSnapshot {
  const winRec = win as unknown as Record<PropertyKey, unknown>;
  const nav = winRec.navigator as { onLine?: boolean } | undefined;
  const ce = winRec.customElements as
    | { get?: (name: string) => unknown }
    | undefined;
  const allHosts = Array.from(doc.querySelectorAll(MARIMO_ELEMENT_NAME));
  const documentHosts = allHosts.map((host) => inspectHost(host));

  const groupSnapshots: GroupDiagnosticSnapshot[] = [];
  for (const entry of groups) {
    const groupEl = entry.group;
    const hosts = Array.from(groupEl.querySelectorAll(MARIMO_ELEMENT_NAME));
    const hostOwned = new Set<Element>();
    const hostSnapshots = hosts.map((host) => inspectHost(host, hostOwned));
    const standaloneIslands: IslandDiagnosticSnapshot[] = [];
    const groupIslands = Array.from(groupEl.querySelectorAll("marimo-island"));
    for (const island of groupIslands) {
      if (!hostOwned.has(island)) {
        standaloneIslands.push(inspectIsland(island));
      }
    }
    const staticAttr = groupEl.getAttribute("data-marimo-demo-static");
    groupSnapshots.push({
      id: groupEl.id || null,
      status: entry.getStatus(),
      badgeText: entry.getBadgeText(),
      staticMode: staticAttr === "true",
      hosts: hostSnapshots,
      standaloneIslands,
    });
  }

  const toast = doc.querySelector(".marimo-islands-loading-toast");

  return {
    timestampMs: nowMs(win),
    readyState: String(doc.readyState ?? ""),
    onLine: typeof nav?.onLine === "boolean" ? nav.onLine : null,
    marimoQuartoIslandDefined: Boolean(ce?.get?.(MARIMO_ELEMENT_NAME)),
    marimoIslandDefined: Boolean(ce?.get?.("marimo-island")),
    marimoSliderDefined: Boolean(ce?.get?.("marimo-slider")),
    hasLoadingToast: toast !== null,
    runtimeState: inspectRuntimeState(winRec),
    documentHosts,
    groups: groupSnapshots,
    events: events.slice(),
  };
}

function inspectHost(
  host: Element,
  ownedIslands?: Set<Element>,
): HostDiagnosticSnapshot {
  const shadow = getQueryableShadow(host);
  let islands = Array.from(host.querySelectorAll("marimo-island"));
  if (islands.length === 0 && shadow) {
    islands = Array.from(shadow.querySelectorAll("marimo-island"));
  }
  if (ownedIslands) {
    for (const island of islands) {
      ownedIslands.add(island);
    }
  }
  const hasError = host.querySelector(".marimo-island-error") !== null ||
    (shadow !== null && shadow.querySelector(".marimo-island-error") !== null);
  const staticView = host.querySelector('[data-marimo-static-view="true"]');
  return {
    id: host.id || null,
    connected: Boolean(host.isConnected),
    appId: host.getAttribute("data-marimo-app-id"),
    cellIndex: host.getAttribute("data-marimo-cell-index"),
    hasError,
    hasShadowRoot: Boolean(host.shadowRoot),
    hasStaticView: staticView !== null,
    staticEmpty: host.getAttribute("data-marimo-static-empty") === "true",
    islands: islands.map(inspectIsland),
  };
}

function inspectIsland(island: Element): IslandDiagnosticSnapshot {
  let hasEmptyHidden = false;
  for (const child of Array.from(island.children)) {
    if (child.tagName.toLowerCase() !== "div") {
      continue;
    }
    const cls = child.getAttribute("class") ?? "";
    if (
      child.classList?.contains("empty:hidden") ||
      cls.trim().split(/\s+/).includes("empty:hidden")
    ) {
      hasEmptyHidden = true;
      break;
    }
  }
  const slider = island.querySelector("marimo-slider");
  return {
    connected: Boolean(island.isConnected),
    appId: island.getAttribute("data-app-id"),
    cellId: island.getAttribute("data-cell-id"),
    cellIdx: island.getAttribute("data-cell-idx"),
    reactive: island.getAttribute("data-reactive"),
    status: island.getAttribute("data-status"),
    hasCellOutput: island.querySelector("marimo-cell-output") !== null,
    hasEmptyHidden,
    hasRoleOutput: island.querySelector('[data-cell-role="output"]') !== null,
    hasError: island.querySelector(".marimo-island-error") !== null,
    hasSlider: slider !== null,
    hasShadowRoot: Boolean(island.shadowRoot || slider?.shadowRoot),
  };
}

function inspectRuntimeState(
  winRec: Record<PropertyKey, unknown>,
): RuntimeStateSummary {
  const raw = winRec[RUNTIME_STATE_SYMBOL] as BridgeRuntimeState | undefined;
  const hasExportContext = Boolean(winRec.__MARIMO_EXPORT_CONTEXT__);
  const hasMountConfig = Boolean(winRec.__MARIMO_MOUNT_CONFIG__);
  if (!raw || typeof raw !== "object") {
    return {
      present: false,
      key: null,
      firstInitializedAppId: null,
      hasActiveApp: false,
      activeAppId: null,
      activeAppHostCount: 0,
      activeAppReplaceable: false,
      loadedModules: [],
      resolvedModules: [],
      appAssets: [],
      hasExportContext,
      hasMountConfig,
    };
  }

  const appAssets: RuntimeStateSummary["appAssets"] = [];
  if (raw.appAssets instanceof Map) {
    for (const [appId, state] of raw.appAssets.entries()) {
      appAssets.push({
        appId,
        leaseCount: state?.leases instanceof Set ? state.leases.size : 0,
        hasModules: Array.isArray(state?.modules) && state.modules.length > 0,
      });
    }
  }

  return {
    present: true,
    key: typeof raw.key === "string" ? raw.key : null,
    firstInitializedAppId: typeof raw.firstInitializedAppId === "string"
      ? raw.firstInitializedAppId
      : null,
    hasActiveApp: Boolean(raw.activeApp),
    activeAppId: typeof raw.activeApp?.app?.id === "string"
      ? raw.activeApp.app.id
      : null,
    activeAppHostCount: Array.isArray(raw.activeApp?.hosts)
      ? raw.activeApp.hosts.length
      : 0,
    activeAppReplaceable: Boolean(raw.activeApp?.replaceable),
    loadedModules: raw.loadedModules instanceof Map
      ? Array.from(raw.loadedModules.keys())
      : [],
    resolvedModules: raw.resolvedModules instanceof Map
      ? Array.from(raw.resolvedModules.keys())
      : [],
    appAssets,
    hasExportContext,
    hasMountConfig,
  };
}

function getQueryableShadow(element: Element): ShadowRoot | null {
  const shadow = element.shadowRoot;
  if (
    !shadow ||
    typeof shadow.querySelector !== "function" ||
    typeof shadow.querySelectorAll !== "function"
  ) {
    return null;
  }
  return shadow;
}

function nowMs(win: Window): number {
  const perf = (win as unknown as PerfHost).performance;
  if (typeof perf?.now === "function") {
    return Math.round(perf.now());
  }
  return Date.now();
}

function exposeDiagnosticsGlobal(
  win: Window,
  api: RevealJsDiagnosticsApi,
): void {
  try {
    (win as unknown as Record<string, unknown>)[DIAGNOSTICS_GLOBAL_KEY] = api;
  } catch {
    // Ignore read-only window proxies in unit tests.
  }
}

function clearDiagnosticsGlobal(
  win: Window,
  api: RevealJsDiagnosticsApi,
): void {
  try {
    const rec = win as unknown as Record<string, unknown>;
    if (rec[DIAGNOSTICS_GLOBAL_KEY] === api) {
      delete rec[DIAGNOSTICS_GLOBAL_KEY];
    }
  } catch {
    // Ignore read-only window proxies in unit tests.
  }
}
