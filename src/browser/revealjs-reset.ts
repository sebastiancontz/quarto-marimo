import { setDemoIcon } from "./revealjs-icons.ts";
export const RESET_BTN_CLASS = "marimo-demo-reset-btn";

const RESET_LABEL = "Reiniciar";
const TOOLBAR_ATTR = "data-marimo-demo-toolbar";
const STATIC_VIEW_ATTR = "data-marimo-static-view";
const UI_ELEMENT_TAG = "marimo-ui-element";
const INITIAL_VALUE_ATTR = "data-initial-value";

export interface ResettableElement extends Element {
  reset(): void;
}

/**
 * Creates the accessible Spanish `Reiniciar` toolbar button, initially hidden
 * and disabled until its `.demo-marimo` group reaches `Lista` with at least
 * one resettable Marimo UI control.
 */
export function createResetButton(
  doc: Document,
  headingId: string | null,
): HTMLButtonElement {
  const button = doc.createElement("button");
  button.setAttribute("type", "button");
  button.className = RESET_BTN_CLASS;
  setDemoIcon(button, "reset", RESET_LABEL);
  if (headingId) {
    button.setAttribute("aria-describedby", headingId);
  }
  setResetButtonAvailable(button, false);
  return button;
}

/**
 * Synchronizes `Reiniciar` visibility and disabled state: visible and enabled
 * strictly when the group is reactively ready (`Lista`) AND contains at least
 * one resettable control scoped to this `.demo-marimo` group.
 */
export function syncResetButtonState(
  button: HTMLButtonElement,
  group: HTMLElement,
  isReady: boolean,
): void {
  const available = isReady && findResettableControls(group).length > 0;
  setResetButtonAvailable(button, available);
}

/**
 * Finds all resettable Marimo UI controls belonging strictly to `group`
 * (traversing light DOM and open `shadowRoot` trees, stopping before any
 * nested `.demo-marimo`, and never double-collecting a child plugin inside an
 * already-collected `<marimo-ui-element>`).
 */
export function findResettableControls(
  group: HTMLElement,
): ResettableElement[] {
  const controls: ResettableElement[] = [];
  const seen = new Set<Element>();

  const visit = (container: { children?: ArrayLike<Element> }): void => {
    if (!container.children) {
      return;
    }
    for (const child of Array.from(container.children)) {
      if (child !== group && child.classList?.contains("demo-marimo")) {
        continue;
      }
      if (
        child.getAttribute(TOOLBAR_ATTR) === "true" ||
        child.getAttribute(STATIC_VIEW_ATTR) === "true"
      ) {
        continue;
      }

      const tag = child.tagName.toLowerCase();
      if (tag === UI_ELEMENT_TAG && isResettableElement(child)) {
        if (!seen.has(child)) {
          seen.add(child);
          controls.push(child);
        }
        // <marimo-ui-element>.reset() delegates to its child plugin; do not
        // descend or we would double-reset the inner widget.
        continue;
      }

      if (
        tag !== UI_ELEMENT_TAG &&
        child.hasAttribute(INITIAL_VALUE_ATTR) &&
        isResettableElement(child)
      ) {
        if (!seen.has(child)) {
          seen.add(child);
          controls.push(child);
        }
        continue;
      }

      if (child.shadowRoot) {
        visit(child.shadowRoot);
      }
      visit(child);
    }
  };

  visit(group);
  return controls;
}

/**
 * Resets every resettable Marimo UI control inside `group` (and ONLY `group`)
 * back to its declared `data-initial-value` default via Marimo's `.reset()`
 * runtime method.
 */
export function resetDemoGroup(group: HTMLElement): number {
  const controls = findResettableControls(group);
  let resetCount = 0;
  for (const control of controls) {
    try {
      control.reset();
      resetCount += 1;
    } catch {
      // Keep resetting remaining controls if one custom widget throws.
    }
  }
  return resetCount;
}

function isResettableElement(element: Element): element is ResettableElement {
  return typeof (element as Partial<ResettableElement>).reset === "function";
}

function setResetButtonAvailable(
  button: HTMLButtonElement,
  available: boolean,
): void {
  const shouldHide = !available;
  if (button.hidden !== shouldHide) {
    button.hidden = shouldHide;
  }
  if (shouldHide) {
    if (!button.hasAttribute("hidden")) {
      button.setAttribute("hidden", "");
    }
  } else if (button.hasAttribute("hidden")) {
    button.removeAttribute("hidden");
  }

  if (button.disabled !== shouldHide) {
    button.disabled = shouldHide;
  }
  if (shouldHide) {
    if (!button.hasAttribute("disabled")) {
      button.setAttribute("disabled", "");
    }
  } else if (button.hasAttribute("disabled")) {
    button.removeAttribute("disabled");
  }
}
