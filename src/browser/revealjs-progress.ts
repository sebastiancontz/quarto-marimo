import { setDemoIcon } from "./revealjs-icons.ts";
import type { ReadinessStatus } from "./revealjs-readiness.ts";

export const PROGRESS_STYLES = `
.marimo-deck-progress {
  position: fixed;
  top: 0.4rem;
  left: 0.55rem;
  z-index: 20;
  box-shadow: 0 0 0 1px #ffffff70, 0 1px 4px #102e4026;
}
`;

// Count top-level demonstrations, not the individual cells within them.
export function createDeckProgress(doc: Document, total: number) {
  const badge = doc.createElement("div");
  badge.className = "marimo-deck-progress";
  badge.setAttribute("role", "status");
  badge.setAttribute("aria-atomic", "true");
  doc.body.appendChild(badge);
  const states = new Map<Element, ReadinessStatus>();
  let timer: number | undefined;
  return {
    update(group: Element, status: ReadinessStatus) {
      if (states.get(group) === status) return;
      states.set(group, status);
      let ready = 0, fallback = 0;
      for (const state of states.values()) {
        if (state === "ready") ready++;
        if (state === "static") fallback++;
      }
      if (timer !== undefined) clearTimeout(timer);
      badge.hidden = false;
      badge.dataset.state = ready === total
        ? "ready"
        : fallback
        ? "static"
        : "loading";
      if (ready === total) {
        doc.defaultView?.performance?.mark?.("marimo-demos-ready");
        setDemoIcon(badge, "ready", "Demostraciones listas");
        timer = setTimeout(() => {
          badge.hidden = true;
        }, 2000);
      } else {
        setDemoIcon(
          badge,
          fallback ? "static" : "loading",
          fallback
            ? `${ready}/${total} · ${fallback} en vista estática`
            : `Preparando demostraciones · ${ready}/${total}`,
        );
      }
    },
    destroy() {
      if (timer !== undefined) clearTimeout(timer);
      badge.remove();
      states.clear();
    },
  };
}
