import { join } from "path";

const EXTENSION_CONFIG = "_extension.yml";

// Active only when JavaScript is disabled: unfolds RevealJS slides into a
// scrollable static document flow (overriding reveal.css's `display: none` on
// slides without `.present`), styles the `Vista estática` badge for light and
// `.quarto-dark` themes, and suppresses unusable interactive controls.
const NOSCRIPT_STYLES = `
html.reveal-full-page,
html:has(.reveal),
body:has(.reveal) {
  height: auto !important;
  overflow: auto !important;
}
.reveal {
  position: static !important;
  height: auto !important;
  overflow: visible !important;
}
.reveal .slides {
  position: static !important;
  width: auto !important;
  height: auto !important;
  max-width: 64rem;
  margin: 0 auto !important;
  padding: 2rem 1.5rem !important;
  text-align: left !important;
  pointer-events: auto !important;
  transform: none !important;
  perspective: none !important;
}
.reveal .slides > section,
.reveal .slides > section > section {
  display: block !important;
  position: static !important;
  opacity: 1 !important;
  visibility: visible !important;
  pointer-events: auto !important;
  transform: none !important;
  margin-bottom: 2.5rem !important;
  padding-bottom: 2rem !important;
  border-bottom: 1px solid rgba(148, 163, 184, 0.35);
}
.reveal .slides .demo-marimo {
  margin-block: 1rem;
}
.reveal .slides .marimo-demo-noscript {
  display: block;
}
.reveal .slides .marimo-demo-noscript-toolbar {
  display: flex;
  justify-content: flex-start;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}
.reveal .slides .marimo-demo-status[data-marimo-demo-status="static"],
.reveal .slides .demo-marimo:not(:has(> .marimo-demo-noscript))::before {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font: inherit;
  font-size: 0.8125rem;
  font-weight: 600;
  line-height: 1.25;
  padding: 0.25rem 0.65rem;
  border-radius: 9999px;
  border: 1px solid rgba(100, 116, 139, 0.45);
  background: rgba(241, 245, 249, 0.94);
  color: #334155;
  white-space: nowrap;
}
.reveal .slides .demo-marimo:not(:has(> .marimo-demo-noscript))::before {
  content: "Vista est\\00e1tica";
  margin-bottom: 0.5rem;
}
.reveal .slides .demo-marimo .demo-marimo::before {
  content: none !important;
  display: none !important;
}
.reveal .slides .marimo-demo-status[data-marimo-demo-status="static"]::before {
  content: "";
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 9999px;
  flex: none;
  background: #64748b;
}
.quarto-dark .reveal .slides .marimo-demo-status[data-marimo-demo-status="static"],
.reveal .slides .demo-marimo.quarto-dark .marimo-demo-status[data-marimo-demo-status="static"],
.quarto-dark .reveal .slides .demo-marimo:not(:has(> .marimo-demo-noscript))::before,
.reveal .slides .demo-marimo.quarto-dark:not(:has(> .marimo-demo-noscript))::before {
  border-color: rgba(148, 163, 184, 0.45);
  background: rgba(51, 65, 85, 0.85);
  color: #e2e8f0;
}
.quarto-dark .reveal .slides .marimo-demo-status[data-marimo-demo-status="static"]::before,
.reveal .slides .demo-marimo.quarto-dark .marimo-demo-status[data-marimo-demo-status="static"]::before {
  background: #94a3b8;
}
marimo-quarto-island {
  display: block;
}
marimo-quarto-island:empty,
.reveal .slides .demo-marimo marimo-ui-element,
.reveal .slides .demo-marimo marimo-slider,
.reveal .slides .demo-marimo input[type="range"],
.reveal .slides .demo-marimo [role="slider"] {
  display: none !important;
}
.marimo-static-fallback {
  display: block;
}
.marimo-static-fallback pre.marimo-static-plain,
.marimo-static-fallback pre.marimo-static-json {
  margin: 0.5rem 0;
  padding: 0.5rem 0.75rem;
  border-radius: 6px;
  overflow-x: auto;
  background: rgba(241, 245, 249, 0.85);
  color: #0f172a;
}
.quarto-dark .marimo-static-fallback pre.marimo-static-plain,
.quarto-dark .marimo-static-fallback pre.marimo-static-json {
  background: rgba(30, 41, 59, 0.85);
  color: #f8fafc;
}
`.trim();

export function writeBrowserHeader(
  extensionDir: string,
  tempDir: string,
): string {
  const version = extensionVersion(extensionDir);
  const assetsDir = join(extensionDir, "assets");
  const browser = Deno.readTextFileSync(
    join(assetsDir, `browser-v${version}.js`),
  )
    .replace(/<\/script/gi, "<\\/script");
  const styles = Deno.readTextFileSync(
    join(assetsDir, `islands-bridge-v${version}.css`),
  )
    .replace(/<\/style/gi, "<\\/style");
  const header = [
    `<style data-marimo-islands>${styles}</style>`,
    `<noscript><style data-marimo-noscript>${NOSCRIPT_STYLES}</style></noscript>`,
    `<script type="module" data-marimo-islands>${browser}</script>`,
  ].join("\n");
  const path = Deno.makeTempFileSync({
    dir: tempDir,
    prefix: "marimo-header-",
    suffix: ".html",
  });
  Deno.writeTextFileSync(path, header);
  return path;
}

function extensionVersion(extensionDir: string): string {
  const config = Deno.readTextFileSync(join(extensionDir, EXTENSION_CONFIG));
  const match = config.match(/^version:\s*["']?([^"'\s#]+)["']?\s*$/m);
  if (!match) throw new Error("marimo extension version is missing");
  return match[1];
}
