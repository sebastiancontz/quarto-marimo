import {
  type CompiledMarimoCell,
  type CompiledMarimoPage,
  encodePageCellPayload,
  type MarimoPageSerializedCellPayload,
  projectPageCellPayloads,
} from "@marimo-team/mdx-marimo/bridge/protocol";

import type { StaticMarimoOutput } from "./process.ts";
import { MARIMO_ELEMENT_NAME } from "../island-element.ts";
import {
  renderCellStaticFallbackHtml,
  STATIC_LABEL,
} from "../static-fallback.ts";

const NOSCRIPT_DEMO_BADGE_HTML = [
  '<noscript class="marimo-demo-noscript">',
  '<div class="marimo-demo-toolbar marimo-demo-noscript-toolbar">',
  '<span class="marimo-demo-status" role="status"',
  ` data-marimo-demo-status="static">${STATIC_LABEL}</span>`,
  "</div></noscript>",
].join("");

export function projectInteractivePage(page: CompiledMarimoPage): string[] {
  const payloads = projectPageCellPayloads(page);
  return payloads.map((payload, index) =>
    payload ? rawHtml(renderIsland(payload, page.cells[index])) : ""
  );
}

/**
 * Injects a `<noscript>` `Vista estática` badge right inside every top-level
 * `.demo-marimo` Pandoc fenced div so RevealJS decks viewed with JavaScript
 * disabled show an accessible static indicator per demo group (ignoring nested
 * `.demo-marimo` divs and fenced code blocks).
 */
export function injectRevealJsNoscriptBadges(markdown: string): string {
  const lines = markdown.split("\n");
  const output: string[] = [];
  const divStack: Array<{ isDemo: boolean }> = [];
  let codeFence: { char: string; length: number } | null = null;

  for (const line of lines) {
    if (codeFence) {
      output.push(line);
      const closeMatch = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
      if (
        closeMatch &&
        closeMatch[1][0] === codeFence.char &&
        closeMatch[1].length >= codeFence.length
      ) {
        codeFence = null;
      }
      continue;
    }

    const fenceMatch = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const info = fenceMatch[2];
      // Backtick info strings cannot contain backticks in CommonMark/Pandoc.
      if (marker[0] !== "`" || !info.includes("`")) {
        codeFence = { char: marker[0], length: marker.length };
        output.push(line);
        continue;
      }
    }

    const closeDivMatch = line.match(/^[ \t]*(:{3,})[ \t]*$/);
    if (closeDivMatch) {
      if (divStack.length > 0) {
        divStack.pop();
      }
      output.push(line);
      continue;
    }

    const openDivMatch = line.match(/^[ \t]*(:{3,})[ \t]*([^\s:].*?)[ \t]*$/);
    if (openDivMatch) {
      const attrs = openDivMatch[2].replace(/[ \t]+:+$/, "");
      const isDemo = hasDemoMarimoClass(attrs);
      const insideDemo = divStack.some((entry) => entry.isDemo);
      divStack.push({ isDemo });
      output.push(line);
      if (isDemo && !insideDemo) {
        output.push("");
        output.push("```{=html}");
        output.push(NOSCRIPT_DEMO_BADGE_HTML);
        output.push("```");
        output.push("");
      }
      continue;
    }

    output.push(line);
  }

  return output.join("\n");
}

export async function projectStaticPage(
  outputs: StaticMarimoOutput[],
  htmlToMarkdown: (html: string) => Promise<string>,
): Promise<string[]> {
  return await Promise.all(
    outputs.map((output) => renderStaticOutput(output, htmlToMarkdown)),
  );
}

export function validateProjectionCount(
  projected: readonly unknown[],
  actualCellCount: number,
): void {
  if (projected.length !== actualCellCount) {
    throw new Error(
      `marimo compiler returned ${projected.length} cells for ${actualCellCount} source blocks`,
    );
  }
}

function renderIsland(
  payload: MarimoPageSerializedCellPayload,
  cell?: CompiledMarimoCell,
): string {
  const fallback = cell ? renderCellStaticFallbackHtml(cell) : "";
  const inner = fallback
    ? `<noscript class="marimo-static-noscript">${fallback}</noscript>`
    : "";
  return [
    `<${MARIMO_ELEMENT_NAME}`,
    ` data-marimo-payload="${encodePageCellPayload(payload)}"`,
    ' data-marimo-payload-encoding="base64url"',
    ' data-marimo-theme-mode="auto"',
    `>${inner}</${MARIMO_ELEMENT_NAME}>`,
  ].join("");
}

function hasDemoMarimoClass(attrs: string): boolean {
  const trimmed = attrs.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const inner = trimmed.slice(1, -1);
    return /(?:^|\s)\.demo-marimo(?=$|\s)/.test(inner);
  }
  return /^\.?demo-marimo$/.test(trimmed);
}

async function renderStaticOutput(
  output: StaticMarimoOutput,
  htmlToMarkdown: (html: string) => Promise<string>,
): Promise<string> {
  let result = "";
  if (output.displayCode && output.code) {
    result += fencedCode(output.code, output.language);
  }
  if (!output.value) return result;

  switch (output.type) {
    case "figure":
      return `${result}![Generated Figure](<${output.value}>)\n\n`;
    case "para":
      return `${result}${output.value}\n\n`;
    case "plain":
      return `${result}${fencedCode(output.value)}`;
    case "blockquote":
      return `${result}> ${output.value.replace(/\r?\n/g, "\n> ")}\n\n`;
    case "html":
      if (/<table[\s>]/i.test(output.value)) {
        return `${result}${rawHtml(output.value)}`;
      }
      return `${result}${await htmlToMarkdown(output.value)}\n\n`;
  }
}

function fencedCode(value: string, language = ""): string {
  const longestRun = Math.max(
    0,
    ...Array.from(value.matchAll(/`+/g), (match) => match[0].length),
  );
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}${language}\n${value}\n${fence}\n\n`;
}

function rawHtml(value: string): string {
  return fencedCode(value, "{=html}");
}
