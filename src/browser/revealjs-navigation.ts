interface DocumentIdentity {
  origin: string;
  pathname: string;
  search: string;
}

export interface RevealJsNavigationGuardHandle {
  destroy(): void;
}

const activeGuardTargets = new WeakSet<EventTarget>();

/**
 * Guards RevealJS decks against `@marimo-team/mdx-marimo`'s capture-phase
 * `popstate` reload handler during same-document hash Back/Forward navigation.
 *
 * Must be initialized before `defineMarimoIslandElement()` so its capture-phase
 * `popstate` listener runs ahead of `retainDocumentNavigation()` (which binds
 * later during element mount). Cross-document history navigations (`origin`,
 * `pathname`, or `search` changes) pass through untouched.
 */
export function initRevealJsNavigationGuard(
  doc?: Document,
  win?: Window,
): RevealJsNavigationGuardHandle {
  const defaultDoc = typeof document !== "undefined" ? document : undefined;
  const targetDoc = doc ?? defaultDoc;
  if (!targetDoc) {
    return { destroy() {} };
  }
  const defaultWin = typeof window !== "undefined" ? window : undefined;
  const targetWin = win ?? targetDoc.defaultView ?? defaultWin;
  if (!targetWin || typeof targetWin.addEventListener !== "function") {
    return { destroy() {} };
  }

  const isLoading = targetDoc.readyState === "loading";
  if (!isLoading && !isRevealJsDocument(targetDoc)) {
    return { destroy() {} };
  }
  if (activeGuardTargets.has(targetWin)) {
    return { destroy() {} };
  }

  const initialIdentity = readDocumentIdentity(targetWin);
  let destroyed = false;
  let waitingForReady = false;

  const onPopStateCapture = (event: Event): void => {
    if (destroyed || !isRevealJsDocument(targetDoc)) {
      return;
    }
    const currentIdentity = readDocumentIdentity(targetWin);
    if (!isSameDocument(initialIdentity, currentIdentity)) {
      return;
    }
    // Reveal.js handles Back/Forward via `hashchange` (not `popstate`).
    // Stopping propagation here prevents mdx-marimo's later capture-phase
    // `popstate` handler from calling `window.location.reload()`.
    event.stopImmediatePropagation();
  };

  const cleanup = (): void => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    if (waitingForReady) {
      waitingForReady = false;
      targetDoc.removeEventListener("DOMContentLoaded", onDomContentLoaded);
    }
    targetWin.removeEventListener("popstate", onPopStateCapture, true);
    activeGuardTargets.delete(targetWin);
  };

  const onDomContentLoaded = (): void => {
    waitingForReady = false;
    if (!isRevealJsDocument(targetDoc)) {
      cleanup();
    }
  };

  activeGuardTargets.add(targetWin);
  targetWin.addEventListener("popstate", onPopStateCapture, true);

  if (isLoading) {
    waitingForReady = true;
    targetDoc.addEventListener("DOMContentLoaded", onDomContentLoaded, {
      once: true,
    });
  }

  return { destroy: cleanup };
}

function isRevealJsDocument(doc: Document): boolean {
  return doc.querySelector(".reveal .slides") !== null;
}

function readDocumentIdentity(
  win: Window | undefined,
): DocumentIdentity | null {
  const loc = win?.location;
  if (!loc) {
    return null;
  }
  const origin = typeof loc.origin === "string" ? loc.origin : "";
  const pathname = typeof loc.pathname === "string" ? loc.pathname : "";
  const search = typeof loc.search === "string" ? loc.search : "";
  if (!origin && !pathname && !search) {
    return null;
  }
  return { origin, pathname, search };
}

function isSameDocument(
  initial: DocumentIdentity | null,
  current: DocumentIdentity | null,
): boolean {
  if (!initial || !current) {
    return false;
  }
  return (
    initial.origin === current.origin &&
    initial.pathname === current.pathname &&
    initial.search === current.search
  );
}
