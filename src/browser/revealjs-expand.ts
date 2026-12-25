import { setDemoIcon } from "./revealjs-icons.ts";
import { MARIMO_ELEMENT_NAME } from "../island-element.ts";
import {
  attachGroupReadinessTracker,
  type GroupReadinessTracker,
  READINESS_STYLES,
  type ReadinessRecoveryOptions,
} from "./revealjs-readiness.ts";
import {
  createResetButton,
  RESET_BTN_CLASS,
  resetDemoGroup,
  syncResetButtonState,
} from "./revealjs-reset.ts";

import { createDeckProgress, PROGRESS_STYLES } from "./revealjs-progress.ts";

const STYLE_ATTR = "data-marimo-revealjs-expand";
const INITIALIZED_ATTR = "data-marimo-expand-initialized";
const TOOLBAR_ATTR = "data-marimo-demo-toolbar";
const ANCESTOR_ATTR = "data-marimo-expand-ancestor";

const EXPANDED_CLASS = "marimo-demo-expanded";
const BACKDROP_CLASS = "marimo-demo-backdrop";
const TOOLBAR_CLASS = "marimo-demo-toolbar";
const EXPAND_BTN_CLASS = "marimo-demo-expand-btn";
const CLOSE_BTN_CLASS = "marimo-demo-close-btn";

const DEFAULT_DIALOG_LABEL = "Demo marimo ampliada";
const SCROLL_TOUCH_EVENTS = [
  "wheel",
  "touchstart",
  "touchmove",
  "touchend",
] as const;

const EXPAND_STYLES = `
[${ANCESTOR_ATTR}="true"] {
  transform: none !important;
  transform-style: flat !important;
  translate: none !important;
  rotate: none !important;
  scale: none !important;
  zoom: 1 !important;
  perspective: none !important;
  filter: none !important;
  backdrop-filter: none !important;
  clip-path: none !important;
  mask: none !important;
  contain: none !important;
  container-type: normal !important;
  isolation: auto !important;
  mix-blend-mode: normal !important;
  opacity: 1 !important;
  overflow: visible !important;
  will-change: auto !important;
  z-index: auto !important;
  transition: none !important;
}

/* marimo mounts searchable dropdowns outside the transformed slide. */
body:has(.${EXPANDED_CLASS}) > .marimo > [data-radix-popper-content-wrapper] {
  z-index: 10002 !important;
}

.${BACKDROP_CLASS} {
  position: fixed;
  inset: 0;
  z-index: 10000;
  background: rgba(15, 23, 42, 0.72);
}

.demo-marimo.${EXPANDED_CLASS} {
  position: fixed !important;
  inset: 1.5rem !important;
  width: auto !important;
  height: auto !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 1.25rem 1.5rem 1.5rem !important;
  z-index: 10001 !important;
  overflow: auto !important;
  box-sizing: border-box !important;
  border-radius: 12px !important;
  border: 1px solid rgba(148, 163, 184, 0.4) !important;
  background: var(--r-background-color, #ffffff) !important;
  color: var(--r-main-color, #111827) !important;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45) !important;
  font-size: 16px !important;
  line-height: 1.5 !important;
  text-align: left !important;
  transform: none !important;
  transition: none !important;
}

.quarto-dark .demo-marimo.${EXPANDED_CLASS},
.demo-marimo.${EXPANDED_CLASS}.quarto-dark {
  background: var(--r-background-color, #111827) !important;
  color: var(--r-main-color, #f8fafc) !important;
}

.${TOOLBAR_CLASS} {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}

.demo-marimo.${EXPANDED_CLASS} > .${TOOLBAR_CLASS} {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 0.25rem 0 0.75rem;
  margin-bottom: 0.75rem;
  background: inherit;
}

.${RESET_BTN_CLASS},
.${EXPAND_BTN_CLASS},
.${CLOSE_BTN_CLASS} {
  appearance: none;
  cursor: pointer;
  display: inline-grid;
  place-items: center;
  box-sizing: border-box;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 6px;
  border: 1px solid rgba(100, 116, 139, 0.45);
  background: rgba(248, 250, 252, 0.92);
  color: #0f172a;
}

.${RESET_BTN_CLASS}:hover,
.${EXPAND_BTN_CLASS}:hover,
.${CLOSE_BTN_CLASS}:hover {
  background: rgba(226, 232, 240, 0.98);
}

.${RESET_BTN_CLASS}:focus-visible,
.${EXPAND_BTN_CLASS}:focus-visible,
.${CLOSE_BTN_CLASS}:focus-visible {
  outline: 2px solid #2563eb;
  outline-offset: 2px;
}

.quarto-dark .${RESET_BTN_CLASS},
.quarto-dark .${EXPAND_BTN_CLASS},
.quarto-dark .${CLOSE_BTN_CLASS} {
  background: rgba(30, 41, 59, 0.92);
  color: #f8fafc;
  border-color: rgba(148, 163, 184, 0.45);
}

.quarto-dark .${RESET_BTN_CLASS}:hover,
.quarto-dark .${EXPAND_BTN_CLASS}:hover,
.quarto-dark .${CLOSE_BTN_CLASS}:hover {
  background: rgba(51, 65, 85, 0.98);
}

.${RESET_BTN_CLASS}:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.${RESET_BTN_CLASS}[hidden],
.${EXPAND_BTN_CLASS}[hidden],
.${CLOSE_BTN_CLASS}[hidden] {
  display: none !important;
}
${READINESS_STYLES}
${PROGRESS_STYLES}
`;

interface GroupState {
  group: HTMLElement;
  toolbar: HTMLDivElement;
  resetBtn: HTMLButtonElement;
  expandBtn: HTMLButtonElement;
  closeBtn: HTMLButtonElement;
  readiness: GroupReadinessTracker;
  heading: Element | null;
  headingId: string | null;
  generatedHeadingId: boolean;
  onResetClick: () => void;
  onExpandClick: () => void;
  onCloseClick: () => void;
}

interface ScrollSnapshot {
  element: Element;
  top: number;
  left: number;
}

interface SavedAncestorState {
  element: Element;
  prevAttr: string | null;
}

interface SavedSiblingState {
  element: Element;
  hadInertAttr: boolean;
  prevInertAttr: string | null;
  prevAriaHidden: string | null;
}

interface SavedDialogAttrs {
  role: string | null;
  ariaModal: string | null;
  ariaLabelledBy: string | null;
  ariaLabel: string | null;
  tabIndex: string | null;
}

interface ActiveExpansion {
  state: GroupState;
  backdrop: HTMLDivElement;
  previouslyFocused: Element | null;
  windowScrollX: number;
  windowScrollY: number;
  scrollSnapshots: ScrollSnapshot[];
  ancestors: SavedAncestorState[];
  siblings: SavedSiblingState[];
  savedDialogAttrs: SavedDialogAttrs;
  onBackdropClick: () => void;
  onWindowHashChange: () => void;
  onWindowKeyDownCapture: (event: Event) => void;
  onGroupKeyDownBubble: (event: Event) => void;
  onGroupScrollOrTouchBubble: (event: Event) => void;
  onGroupMouseDownBubble: (event: Event) => void;
}

export interface RevealJsDemoExpandHandle {
  destroy(): void;
}

export interface RevealJsDemoExpandOptions {
  recovery?: ReadinessRecoveryOptions;
}

export function initRevealJsDemoExpand(
  doc?: Document,
  win?: Window,
  options?: RevealJsDemoExpandOptions,
): RevealJsDemoExpandHandle {
  const defaultDoc = typeof document !== "undefined" ? document : undefined;
  const targetDoc = doc ?? defaultDoc;
  if (!targetDoc) {
    return { destroy() {} };
  }
  const defaultWin = typeof window !== "undefined" ? window : undefined;
  const targetWin = win ?? targetDoc.defaultView ?? defaultWin;
  const captureTarget: EventTarget = targetWin ?? targetDoc;

  let destroyed = false;
  let waitingForReady = false;
  let injectedStyle: HTMLStyleElement | null = null;
  let islands: Element[] = [];
  // Radix may remove the trigger's aria-controls during keydown capture.
  // Identify portalled menus on focus, while their trigger is still open.
  const popups = new WeakSet<EventTarget>();
  const rememberPopup = (event: Event): void => {
    const popup = (event.target as Element | null)?.closest?.(
      '[role="dialog"][id]',
    );
    if (!popup || popups.has(popup)) return;
    if (islands.some((island) => ownsPopup(island, event, targetWin))) {
      popups.add(popup);
    }
  };
  const stopPopupEscape = (event: Event): void => {
    if (
      (event as KeyboardEvent).key === "Escape" &&
      event.composedPath().some((node) => popups.has(node))
    ) {
      event.stopPropagation();
    }
  };
  let progress: ReturnType<typeof createDeckProgress> | undefined;
  const groups: GroupState[] = [];
  let active: ActiveExpansion | null = null;

  const close = (): void => {
    if (!active) {
      return;
    }
    const current = active;
    active = null;
    const { group, expandBtn, closeBtn } = current.state;

    captureTarget.removeEventListener(
      "keydown",
      current.onWindowKeyDownCapture,
      true,
    );
    captureTarget.removeEventListener("hashchange", current.onWindowHashChange);
    group.removeEventListener("keydown", current.onGroupKeyDownBubble);
    for (const eventType of SCROLL_TOUCH_EVENTS) {
      group.removeEventListener(eventType, current.onGroupScrollOrTouchBubble);
    }
    group.removeEventListener("mousedown", current.onGroupMouseDownBubble);
    current.backdrop.removeEventListener("click", current.onBackdropClick);
    current.backdrop.remove();

    for (const saved of current.siblings) {
      if ("inert" in saved.element) {
        (saved.element as HTMLElement).inert = saved.hadInertAttr;
      }
      if (saved.hadInertAttr) {
        saved.element.setAttribute("inert", saved.prevInertAttr ?? "");
      } else {
        saved.element.removeAttribute("inert");
      }
      restoreAttribute(saved.element, "aria-hidden", saved.prevAriaHidden);
    }

    for (const ancestor of current.ancestors) {
      restoreAttribute(ancestor.element, ANCESTOR_ATTR, ancestor.prevAttr);
    }

    group.classList.remove(EXPANDED_CLASS);
    restoreAttribute(group, "role", current.savedDialogAttrs.role);
    restoreAttribute(group, "aria-modal", current.savedDialogAttrs.ariaModal);
    restoreAttribute(
      group,
      "aria-labelledby",
      current.savedDialogAttrs.ariaLabelledBy,
    );
    restoreAttribute(group, "aria-label", current.savedDialogAttrs.ariaLabel);
    restoreAttribute(group, "tabindex", current.savedDialogAttrs.tabIndex);

    setElementHidden(closeBtn, true);
    setElementHidden(expandBtn, false);
    expandBtn.setAttribute("aria-expanded", "false");

    for (const snapshot of current.scrollSnapshots) {
      snapshot.element.scrollTop = snapshot.top;
      snapshot.element.scrollLeft = snapshot.left;
    }
    if (typeof targetWin?.scrollTo === "function") {
      targetWin.scrollTo(current.windowScrollX, current.windowScrollY);
    }

    const canRestore = canRestoreFocus(
      current.previouslyFocused,
      targetDoc,
      targetWin,
    );
    const focusTarget = canRestore ? current.previouslyFocused : expandBtn;
    if (focusTarget) {
      focusElement(focusTarget);
    }
  };

  const open = (state: GroupState): void => {
    if (destroyed) {
      return;
    }
    if (active?.state === state) {
      return;
    }
    if (active) {
      close();
    }

    const { group, expandBtn, closeBtn, headingId } = state;

    const windowScrollX = typeof targetWin?.scrollX === "number"
      ? targetWin.scrollX
      : 0;
    const windowScrollY = typeof targetWin?.scrollY === "number"
      ? targetWin.scrollY
      : 0;
    const scrollSnapshots = captureScrollSnapshots(group, targetDoc);
    const previouslyFocused = getDeepActiveElement(targetDoc);

    // Neutralize RevealJS transforms/filters/stacking contexts on ancestors so
    // the in-place fixed dialog escapes slide scaling without DOM reparenting.
    const ancestors: SavedAncestorState[] = [];
    let ancestor: Element | null = group.parentElement;
    while (ancestor) {
      ancestors.push({
        element: ancestor,
        prevAttr: ancestor.getAttribute(ANCESTOR_ATTR),
      });
      ancestor.setAttribute(ANCESTOR_ATTR, "true");
      if (ancestor.classList.contains("reveal")) {
        break;
      }
      ancestor = ancestor.parentElement;
    }

    // Mark siblings along the ancestor chain inert and hidden before appending
    // the backdrop so background slides and controls stay unreachable.
    const siblings: SavedSiblingState[] = [];
    let branch: Element | null = group;
    while (branch && branch !== targetDoc.body) {
      const parent: HTMLElement | null = branch.parentElement;
      if (!parent) {
        break;
      }
      for (const child of Array.from(parent.children)) {
        if (child === branch || child.classList.contains(BACKDROP_CLASS)) {
          continue;
        }
        siblings.push({
          element: child,
          hadInertAttr: child.hasAttribute("inert"),
          prevInertAttr: child.getAttribute("inert"),
          prevAriaHidden: child.getAttribute("aria-hidden"),
        });
        child.setAttribute("inert", "");
        if ("inert" in child) {
          (child as HTMLElement).inert = true;
        }
        child.setAttribute("aria-hidden", "true");
      }
      branch = parent;
    }

    const backdrop = targetDoc.createElement("div");
    backdrop.className = BACKDROP_CLASS;
    backdrop.setAttribute("aria-hidden", "true");
    const onBackdropClick = (): void => {
      close();
    };
    backdrop.addEventListener("click", onBackdropClick);
    (targetDoc.body ?? targetDoc.documentElement).appendChild(backdrop);

    const savedDialogAttrs: SavedDialogAttrs = {
      role: group.getAttribute("role"),
      ariaModal: group.getAttribute("aria-modal"),
      ariaLabelledBy: group.getAttribute("aria-labelledby"),
      ariaLabel: group.getAttribute("aria-label"),
      tabIndex: group.getAttribute("tabindex"),
    };

    group.classList.add(EXPANDED_CLASS);
    group.setAttribute("role", "dialog");
    group.setAttribute("aria-modal", "true");
    group.setAttribute("tabindex", "-1");
    if (headingId) {
      group.setAttribute("aria-labelledby", headingId);
      group.removeAttribute("aria-label");
    } else {
      group.setAttribute("aria-label", DEFAULT_DIALOG_LABEL);
      group.removeAttribute("aria-labelledby");
    }

    setElementHidden(expandBtn, true);
    expandBtn.setAttribute("aria-expanded", "true");
    setElementHidden(closeBtn, false);

    // Capture-phase window handler closes on Esc before RevealJS overview sees
    // it, traps Tab focus inside the expanded demo, and blocks stray shortcuts
    // dispatched outside the expanded group.
    const onWindowKeyDownCapture = (rawEvent: Event): void => {
      const event = rawEvent as KeyboardEvent;
      // Give the active widget's portalled dialog first use of arrows,
      // Enter and Escape, without enabling unrelated controls behind the demo.
      if (
        !isEventInsideGroup(event, group) && ownsPopup(group, event, targetWin)
      ) return;
      if (event.key === "Escape" || event.key === "Esc") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        close();
        return;
      }
      if (event.key === "Tab") {
        handleFocusTrap(event, group, targetDoc, targetWin);
        return;
      }
      if (!isEventInsideGroup(event, group) && !isBrowserShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    // Bubble-phase handler lets native inputs and Radix sliders handle End,
    // Home, Arrow keys, etc., then stops propagation before RevealJS's
    // document keydown listener can change slides or invoke deck shortcuts.
    const onGroupKeyDownBubble = (rawEvent: Event): void => {
      const event = rawEvent as KeyboardEvent;
      if (!isBrowserShortcut(event)) {
        event.stopPropagation();
      }
    };

    const onGroupScrollOrTouchBubble = (event: Event): void => {
      event.stopPropagation();
    };

    const onGroupMouseDownBubble = (rawEvent: Event): void => {
      const event = rawEvent as MouseEvent;
      if (event.altKey) {
        event.stopPropagation();
      }
    };

    const onWindowHashChange = (): void => {
      close();
    };

    captureTarget.addEventListener("keydown", onWindowKeyDownCapture, true);
    captureTarget.addEventListener("hashchange", onWindowHashChange);
    group.addEventListener("keydown", onGroupKeyDownBubble);
    for (const eventType of SCROLL_TOUCH_EVENTS) {
      group.addEventListener(eventType, onGroupScrollOrTouchBubble, {
        capture: false,
        passive: true,
      });
    }
    group.addEventListener("mousedown", onGroupMouseDownBubble);

    active = {
      state,
      backdrop,
      previouslyFocused,
      windowScrollX,
      windowScrollY,
      scrollSnapshots,
      ancestors,
      siblings,
      savedDialogAttrs,
      onBackdropClick,
      onWindowHashChange,
      onWindowKeyDownCapture,
      onGroupKeyDownBubble,
      onGroupScrollOrTouchBubble,
      onGroupMouseDownBubble,
    };

    focusElement(closeBtn);
  };

  const initialize = (): void => {
    if (destroyed) {
      return;
    }
    const slidesRoot = targetDoc.querySelector(".reveal .slides");
    if (!slidesRoot) {
      return;
    }

    const candidates = Array.from(
      slidesRoot.querySelectorAll<HTMLElement>(".demo-marimo"),
    );
    const topLevelGroups = candidates.filter((el) =>
      !hasDemoMarimoAncestor(el, slidesRoot) &&
      el.getAttribute(INITIALIZED_ATTR) !== "true"
    );
    islands = Array.from(slidesRoot.querySelectorAll(MARIMO_ELEMENT_NAME));
    if (islands.length) {
      targetDoc.body.addEventListener("focusin", rememberPopup, true);
      targetDoc.body.addEventListener("keydown", stopPopupEscape);
    }
    for (const island of islands) {
      island.addEventListener("keydown", onRadioKeyDown, true);
      island.addEventListener("keydown", onControlKeyDown);
    }
    if (!islands.length && topLevelGroups.length === 0) {
      return;
    }

    if (!targetDoc.querySelector(`style[${STYLE_ATTR}]`)) {
      const styleEl = targetDoc.createElement("style");
      styleEl.setAttribute(STYLE_ATTR, "");
      styleEl.textContent = EXPAND_STYLES;
      (targetDoc.head ?? targetDoc.documentElement).appendChild(styleEl);
      injectedStyle = styleEl;
    }

    if (topLevelGroups.length) {
      progress = createDeckProgress(targetDoc, topLevelGroups.length);
    }
    let headingCounter = 0;
    for (const group of topLevelGroups) {
      group.setAttribute(INITIALIZED_ATTR, "true");

      const heading = group.querySelector("h1, h2, h3, h4, h5, h6");
      let headingId: string | null = null;
      let generatedHeadingId = false;
      if (heading) {
        if (heading.id) {
          headingId = heading.id;
        } else {
          headingCounter += 1;
          headingId = createDeterministicHeadingId(targetDoc, headingCounter);
          heading.id = headingId;
          generatedHeadingId = true;
        }
      }

      const toolbar = targetDoc.createElement("div");
      toolbar.className = TOOLBAR_CLASS;
      toolbar.setAttribute(TOOLBAR_ATTR, "true");

      const resetBtn = createResetButton(targetDoc, headingId);

      const expandBtn = targetDoc.createElement("button");
      expandBtn.setAttribute("type", "button");
      expandBtn.className = EXPAND_BTN_CLASS;
      setDemoIcon(expandBtn, "expand", "Ampliar");
      expandBtn.setAttribute("aria-expanded", "false");
      if (headingId) {
        expandBtn.setAttribute("aria-describedby", headingId);
      }

      const closeBtn = targetDoc.createElement("button");
      closeBtn.setAttribute("type", "button");
      closeBtn.className = CLOSE_BTN_CLASS;
      setDemoIcon(closeBtn, "close", "Cerrar");
      setElementHidden(closeBtn, true);

      toolbar.appendChild(resetBtn);
      toolbar.appendChild(expandBtn);
      toolbar.appendChild(closeBtn);
      group.insertBefore(toolbar, group.firstChild);

      const readiness = attachGroupReadinessTracker(
        group,
        toolbar,
        targetDoc,
        targetWin,
        (status) => {
          progress?.update(group, status);
          syncResetButtonState(resetBtn, group, status === "ready");
        },
        options?.recovery,
      );

      const state: GroupState = {
        group,
        toolbar,
        resetBtn,
        expandBtn,
        closeBtn,
        readiness,
        heading,
        headingId,
        generatedHeadingId,
        onResetClick: () => {
          if (destroyed || resetBtn.disabled || resetBtn.hidden) {
            return;
          }
          resetDemoGroup(group);
        },
        onExpandClick: () => open(state),
        onCloseClick: () => close(),
      };

      resetBtn.addEventListener("click", state.onResetClick);
      expandBtn.addEventListener("click", state.onExpandClick);
      closeBtn.addEventListener("click", state.onCloseClick);
      groups.push(state);
    }
  };

  const onDomContentLoaded = (): void => {
    waitingForReady = false;
    initialize();
  };

  if (targetDoc.readyState === "loading") {
    waitingForReady = true;
    targetDoc.addEventListener("DOMContentLoaded", onDomContentLoaded, {
      once: true,
    });
  } else {
    initialize();
  }

  return {
    destroy(): void {
      if (destroyed) {
        return;
      }
      destroyed = true;
      targetDoc.body?.removeEventListener("focusin", rememberPopup, true);
      targetDoc.body?.removeEventListener("keydown", stopPopupEscape);
      for (const island of islands) {
        island.removeEventListener("keydown", onRadioKeyDown, true);
        island.removeEventListener("keydown", onControlKeyDown);
      }
      islands = [];
      if (waitingForReady) {
        waitingForReady = false;
        targetDoc.removeEventListener("DOMContentLoaded", onDomContentLoaded);
      }
      close();
      for (const state of groups) {
        state.readiness.destroy();
        state.resetBtn.removeEventListener("click", state.onResetClick);
        state.expandBtn.removeEventListener("click", state.onExpandClick);
        state.closeBtn.removeEventListener("click", state.onCloseClick);
        state.toolbar.remove();
        state.group.removeAttribute(INITIALIZED_ATTR);
        if (state.generatedHeadingId && state.heading) {
          state.heading.removeAttribute("id");
        }
      }
      progress?.destroy();
      groups.length = 0;
      if (
        injectedStyle &&
        !targetDoc.querySelector(`[${INITIALIZED_ATTR}="true"]`)
      ) {
        injectedStyle.remove();
      }
      injectedStyle = null;
    },
  };
}

function hasDemoMarimoAncestor(element: Element, stopAt: Element): boolean {
  let parent = element.parentElement;
  while (parent && parent !== stopAt) {
    if (parent.classList.contains("demo-marimo")) {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

function createDeterministicHeadingId(doc: Document, start: number): string {
  let index = start;
  let candidate = `marimo-demo-heading-${index}`;
  while (doc.getElementById(candidate)) {
    index += 1;
    candidate = `marimo-demo-heading-${index}`;
  }
  return candidate;
}

function setElementHidden(element: HTMLElement, hidden: boolean): void {
  element.hidden = hidden;
  if (hidden) {
    element.setAttribute("hidden", "");
  } else {
    element.removeAttribute("hidden");
  }
}

function restoreAttribute(
  element: Element,
  name: string,
  value: string | null,
): void {
  if (value === null) {
    element.removeAttribute(name);
  } else {
    element.setAttribute(name, value);
  }
}

function captureScrollSnapshots(
  group: Element,
  doc: Document,
): ScrollSnapshot[] {
  const snapshots: ScrollSnapshot[] = [];
  let current: Element | null = group;
  while (current) {
    snapshots.push({
      element: current,
      top: typeof current.scrollTop === "number" ? current.scrollTop : 0,
      left: typeof current.scrollLeft === "number" ? current.scrollLeft : 0,
    });
    if (current === doc.documentElement) {
      break;
    }
    current = current.parentElement;
  }
  return snapshots;
}

// Radix selects on focus using a document keydown listener. Reveal also
// consumes that event, so move focus and select together before either handler.
function onRadioKeyDown(rawEvent: Event): void {
  const event = rawEvent as KeyboardEvent;
  if (event.altKey || event.shiftKey || isBrowserShortcut(event)) return;
  const step = event.key === "ArrowRight" || event.key === "ArrowDown"
    ? 1
    : event.key === "ArrowLeft" || event.key === "ArrowUp"
    ? -1
    : 0;
  if (!step) return;
  const target = event.composedPath()[0] as Element | undefined;
  if (!target?.matches?.('button[role="radio"]')) return;
  const group = target.closest('[role="radiogroup"]');
  if (!group) return;
  const options = Array.from(group.querySelectorAll<HTMLButtonElement>(
    'button[role="radio"]:not([disabled]):not([aria-disabled="true"])',
  ));
  const index = options.findIndex((option) => option === target);
  if (index < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const next = options[(index + step + options.length) % options.length];
  focusElement(next);
  next.click();
}

// Let the widget handle the key first. At the island boundary the target
// can be a shadow host, so inspect the original path before Reveal sees it.
function onControlKeyDown(rawEvent: Event): void {
  const event = rawEvent as KeyboardEvent;
  if (
    isBrowserShortcut(event) || event.key === "Escape" || event.key === "Tab"
  ) return;
  for (const node of event.composedPath()) {
    if (node === event.currentTarget) break;
    if (
      "matches" in node && typeof node.matches === "function" &&
      node.matches(
        'input, textarea, select, button, [contenteditable="true"], [role="slider"], [role="combobox"], [role="spinbutton"], [role="textbox"]',
      )
    ) {
      event.stopPropagation();
      return;
    }
  }
}

function isBrowserShortcut(event: KeyboardEvent): boolean {
  return event.ctrlKey || event.metaKey || /^F\d+$/.test(event.key);
}

function ownsPopup(
  group: Element,
  event: Event,
  win: Window | undefined,
): boolean {
  const target = event.target as Element | null;
  const popup = target?.closest?.('[role="dialog"][id]');
  if (!popup?.id) return false;
  return getFocusableElements(group, win).some((trigger) =>
    trigger.getAttribute("aria-expanded") === "true" &&
    trigger.getAttribute("aria-controls") === popup.id
  );
}

function isEventInsideGroup(event: Event, group: Element): boolean {
  if (typeof event.composedPath === "function") {
    const path = event.composedPath();
    if (Array.isArray(path) && path.length > 0) {
      return path.includes(group);
    }
  }
  const target = event.target;
  if (!target || typeof target !== "object" || !("nodeType" in target)) {
    return false;
  }
  return nodeContains(group, target as Node);
}

function nodeContains(ancestor: Node, descendant: Node | null): boolean {
  if (!descendant) {
    return false;
  }
  if (
    typeof ancestor.contains === "function" &&
    ancestor.contains(descendant)
  ) {
    return true;
  }
  let current: Node | null = descendant;
  while (current) {
    if (current === ancestor) {
      return true;
    }
    if (current.parentNode) {
      current = current.parentNode;
    } else if ("host" in current) {
      current = (current as ShadowRoot).host;
    } else {
      current = null;
    }
  }
  return false;
}

function getDeepActiveElement(doc: Document): Element | null {
  let current: Element | null = doc.activeElement ?? null;
  while (current && current.shadowRoot && current.shadowRoot.activeElement) {
    current = current.shadowRoot.activeElement;
  }
  return current;
}

function focusElement(element: Element): void {
  const focusable = element as Partial<HTMLElement>;
  if (typeof focusable.focus === "function") {
    focusable.focus({ preventScroll: true });
  }
}

function isElementHiddenOrInert(
  element: Element,
  win: Window | undefined,
): boolean {
  const htmlEl = element as Partial<HTMLElement>;
  if (
    element.hasAttribute("hidden") ||
    Boolean(htmlEl.hidden) ||
    element.hasAttribute("inert") ||
    Boolean(htmlEl.inert)
  ) {
    return true;
  }
  if (typeof win?.getComputedStyle === "function") {
    const style = win.getComputedStyle(element);
    if (style && (style.display === "none" || style.visibility === "hidden")) {
      return true;
    }
  }
  return false;
}

function canRestoreFocus(
  element: Element | null,
  doc: Document,
  win: Window | undefined,
): element is Element {
  if (!element || element === doc.body || element === doc.documentElement) {
    return false;
  }
  const connected = typeof element.isConnected === "boolean"
    ? element.isConnected
    : nodeContains(doc, element);
  if (!connected) {
    return false;
  }
  const htmlEl = element as Partial<HTMLButtonElement>;
  if (typeof htmlEl.focus !== "function") {
    return false;
  }
  if (element.hasAttribute("disabled") || Boolean(htmlEl.disabled)) {
    return false;
  }
  let current: Element | null = element;
  while (current) {
    if (isElementHiddenOrInert(current, win)) {
      return false;
    }
    if (current.parentElement) {
      current = current.parentElement;
    } else if (current.parentNode && "host" in current.parentNode) {
      current = (current.parentNode as ShadowRoot).host;
    } else {
      current = null;
    }
  }
  return true;
}

function isTabbableElement(element: Element): boolean {
  const buttonLike = element as Partial<HTMLButtonElement>;
  if (element.hasAttribute("disabled") || Boolean(buttonLike.disabled)) {
    return false;
  }
  if (element.hasAttribute("tabindex")) {
    const raw = element.getAttribute("tabindex")?.trim() ?? "";
    const parsed = Number.parseInt(raw, 10);
    return !Number.isNaN(parsed) && parsed >= 0;
  }
  const tag = element.tagName.toLowerCase();
  if (
    tag === "button" ||
    tag === "select" ||
    tag === "textarea" ||
    tag === "summary" ||
    tag === "iframe"
  ) {
    return true;
  }
  if (tag === "input") {
    return (element.getAttribute("type") ?? "").toLowerCase() !== "hidden";
  }
  if (tag === "a" || tag === "area") {
    return element.hasAttribute("href");
  }
  if (tag === "audio" || tag === "video") {
    return element.hasAttribute("controls");
  }
  const editable = element.getAttribute("contenteditable");
  return editable !== null && editable.toLowerCase() !== "false";
}

function getFocusableElements(
  root: Element,
  win: Window | undefined,
): Element[] {
  const focusables: Element[] = [];
  const seen = new Set<Element>();

  const visit = (container: ParentNode): void => {
    for (const child of Array.from(container.children)) {
      if (isElementHiddenOrInert(child, win)) {
        continue;
      }
      if (isTabbableElement(child) && !seen.has(child)) {
        seen.add(child);
        focusables.push(child);
      }
      if (child.shadowRoot) {
        visit(child.shadowRoot);
      }
      visit(child);
    }
  };

  if (root.shadowRoot) visit(root.shadowRoot);
  visit(root);
  return focusables;
}

function handleFocusTrap(
  event: KeyboardEvent,
  group: HTMLElement,
  doc: Document,
  win: Window | undefined,
): void {
  const focusables = getFocusableElements(group, win);
  if (focusables.length === 0) {
    event.preventDefault();
    event.stopPropagation();
    focusElement(group);
    return;
  }
  const currentActive = getDeepActiveElement(doc);
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const currentIndex = currentActive ? focusables.indexOf(currentActive) : -1;

  if (event.shiftKey) {
    if (currentIndex <= 0) {
      event.preventDefault();
      event.stopPropagation();
      focusElement(last);
    }
    return;
  }
  if (currentIndex === -1 || currentIndex === focusables.length - 1) {
    event.preventDefault();
    event.stopPropagation();
    focusElement(first);
  }
}
