const paths = {
  expand: "M9 4H4v5 M15 4h5v5 M4 15v5h5 M20 15v5h-5",
  close: "M6 6l12 12 M18 6L6 18",
  reset: "M3 4v6h6 M3.5 10a8.5 8.5 0 1 1 1 7",
  loading: "M12 3a9 9 0 1 1-9 9",
  ready: "M4.5 12.5l5 5 10-11",
  static: "M12 3 2 20h20L12 3Z M12 9v4 M12 16.5v.1",
};

export function setDemoIcon(
  host: HTMLElement,
  name: keyof typeof paths,
  label: string,
) {
  const doc = host.ownerDocument;
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("data-marimo-icon", name);
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", paths[name]);
  svg.appendChild(path);
  // Keep the live region's text and the native button name available.
  const text = doc.createElement("span");
  text.className = "marimo-icon-label";
  text.textContent = label;
  host.setAttribute("title", label);
  host.replaceChildren(svg, text);
}
