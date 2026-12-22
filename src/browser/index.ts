import { defineMarimoIslandElement } from "@marimo-team/mdx-marimo/bridge/element";
import { MARIMO_ELEMENT_NAME } from "../island-element.ts";
import { initRevealJsDemoExpand } from "./revealjs-expand.ts";
import { initRevealJsNavigationGuard } from "./revealjs-navigation.ts";

// Register capture-phase popstate guard before mdx-marimo defines the island
// element so same-document RevealJS hash Back/Forward never reloads the page.
initRevealJsNavigationGuard();

defineMarimoIslandElement({
  name: MARIMO_ELEMENT_NAME,
  host: "quarto",
  themeResolver: resolveQuartoTheme,
});

initRevealJsDemoExpand();

function resolveQuartoTheme(
  host: HTMLElement,
): "light" | "dark" | undefined {
  let element: Element | null = host;
  while (element) {
    if (element.classList.contains("quarto-dark")) return "dark";
    if (element.classList.contains("quarto-light")) return "light";
    element = element.parentElement;
  }
  return undefined;
}
