import { MARIMO_ELEMENT_NAME } from "./island-element.ts";

export const STATIC_FALLBACK_CLASS = "marimo-static-fallback";
export const STATIC_FALLBACK_ATTR = "data-marimo-static-fallback";
export const STATIC_LABEL = "Vista estática";

export interface StaticOutputRecord {
  mimetype: string;
  data: unknown;
  html?: string;
}

export interface StaticCellInput {
  html: string;
  options?: {
    render?: {
      source?: boolean;
      output?: boolean;
      include?: boolean;
      error?: boolean;
      serverOutput?: boolean;
    };
  };
  output?: StaticOutputRecord | null;
}

const STRIP_PAIRED_TAGS = new Set([
  "button",
  "marimo-anywidget",
  "marimo-audio-recorder",
  "marimo-button",
  "marimo-cell-code",
  "marimo-chat",
  "marimo-checkbox",
  "marimo-code-editor",
  "marimo-date",
  "marimo-dropdown",
  "marimo-file",
  "marimo-file-browser",
  "marimo-form",
  "marimo-microphone",
  "marimo-multiselect",
  "marimo-number",
  "marimo-radio",
  "marimo-range-slider",
  "marimo-refresh",
  "marimo-run-button",
  "marimo-slider",
  "marimo-switch",
  "marimo-text",
  "marimo-text-area",
  "marimo-ui-element",
  "script",
  "select",
  "textarea",
]);

const STRIP_VOID_TAGS = new Set(["input"]);

const MIMEBUNDLE_PRIORITY = [
  "image/svg+xml",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/markdown",
  "text/html",
  "text/plain",
] as const;

const ERROR_MIMETYPES = new Set([
  "application/vnd.marimo+error",
  "application/vnd.marimo+traceback",
]);

const VISUAL_MEDIA_TAG_RE =
  /<(?:img|svg|canvas|table|pre|code|hr|video|audio|iframe)\b/i;

/**
 * Renders the wrapped static fallback HTML placed inside a
 * `<marimo-quarto-island>` element for JS-disabled and offline fallback views.
 * Returns `""` when the cell has no meaningful static output (for example,
 * a slider-only cell whose widget cannot react without the live runtime).
 */
export function renderCellStaticFallbackHtml(cell: StaticCellInput): string {
  const render = cell.options?.render;
  if (render?.include === false) {
    return "";
  }

  const parts: string[] = [];

  if (render?.source === true) {
    const sourceBlock = extractLeadingSourceBlock(cell.html);
    if (sourceBlock) {
      parts.push(sourceBlock);
    }
  }

  const outputEnabled = render?.output !== false;
  const serverOutputEnabled = render?.serverOutput !== false;
  if (outputEnabled && serverOutputEnabled) {
    let renderedOutput = "";
    if (cell.output) {
      const isError = ERROR_MIMETYPES.has(cell.output.mimetype);
      if (!isError || render?.error !== false) {
        renderedOutput = renderCompiledMimeStaticHtml(
          cell.output.mimetype,
          cell.output.data,
        );
      }
    } else {
      renderedOutput = extractStaticHtmlFromIslandMarkup(cell.html);
    }
    if (renderedOutput && hasMeaningfulStaticContent(renderedOutput)) {
      parts.push(renderedOutput);
    }
  }

  const combined = parts.join("\n").trim();
  if (!combined || !hasMeaningfulStaticContent(combined)) {
    return "";
  }
  return `<div class="${STATIC_FALLBACK_CLASS}" ${STATIC_FALLBACK_ATTR}="true">${combined}</div>`;
}

/**
 * Extracts meaningful static HTML from a pre-hydration `<marimo-cell-output>`
 * inner HTML string, decoding `<marimo-mime-renderer>` / `<marimo-json-output>`
 * payloads and suppressing unusable interactive controls.
 */
export function extractStaticHtmlFromCellOutput(html: string): string {
  const cleaned = sanitizeStaticHtml(html).trim();
  if (!cleaned || !hasMeaningfulStaticContent(cleaned)) {
    return "";
  }
  return cleaned;
}

/**
 * Extracts meaningful static HTML from compiled `<marimo-island>` markup
 * (including any leading `<pre><code ...>` source block when present).
 */
export function extractStaticHtmlFromIslandMarkup(html: string): string {
  const parts: string[] = [];
  const sourceBlock = extractLeadingSourceBlock(html);
  if (sourceBlock) {
    parts.push(sourceBlock);
  }
  const outputMatch = html.match(
    /<marimo-cell-output\b[^>]*>([\s\S]*?)<\/marimo-cell-output>/i,
  );
  if (outputMatch) {
    const cleaned = extractStaticHtmlFromCellOutput(outputMatch[1]);
    if (cleaned) {
      parts.push(cleaned);
    }
  }
  const combined = parts.join("\n").trim();
  if (!combined || !hasMeaningfulStaticContent(combined)) {
    return "";
  }
  return combined;
}

/**
 * Renders a compiled marimo `(mimetype, data)` output into clean static HTML
 * with interactive widget shells suppressed.
 */
export function renderCompiledMimeStaticHtml(
  mimetype: string,
  data: unknown,
  depth = 0,
): string {
  if (depth > 4 || data === null || data === undefined) {
    return "";
  }

  if (mimetype === "image/svg+xml") {
    const svg = String(data).trim();
    if (!svg) {
      return "";
    }
    if (svg.startsWith("data:image/svg+xml;")) {
      return `<img src="${escapeAttr(svg)}" alt="" />`;
    }
    return sanitizeStaticHtml(svg, depth + 1);
  }

  if (mimetype.startsWith("image/")) {
    const src = normalizeImageSource(mimetype, data);
    if (!src) {
      return "";
    }
    return `<img src="${escapeAttr(src)}" alt="" />`;
  }

  if (mimetype === "application/vnd.marimo+mimebundle") {
    return renderMimebundleStaticHtml(data, depth + 1);
  }

  if (mimetype === "text/markdown") {
    const value = String(data).trim();
    if (!value) {
      return "";
    }
    if (/<[a-z][\s\S]*>/i.test(value)) {
      return sanitizeStaticHtml(value, depth + 1);
    }
    return `<p>${escapeHtml(value)}</p>`;
  }

  if (mimetype === "text/html") {
    return sanitizeStaticHtml(String(data), depth + 1);
  }

  if (mimetype === "text/plain") {
    const text = String(data);
    if (!text.trim()) {
      return "";
    }
    return `<pre class="marimo-static-plain">${escapeHtml(text)}</pre>`;
  }

  if (mimetype === "application/json") {
    const formatted = formatJsonStatic(data);
    if (!formatted) {
      return "";
    }
    return `<pre class="marimo-static-json">${escapeHtml(formatted)}</pre>`;
  }

  if (ERROR_MIMETYPES.has(mimetype)) {
    const message = formatMarimoError(data).trim();
    if (!message) {
      return "";
    }
    const escaped = escapeHtml(message);
    return `<blockquote class="marimo-static-error">${escaped}</blockquote>`;
  }

  if (typeof data === "string") {
    return sanitizeStaticHtml(data, depth + 1);
  }
  return "";
}

/**
 * Strips interactive widget shells and expands static custom elements such as
 * `<marimo-mime-renderer>` and `<marimo-json-output>`.
 */
export function sanitizeStaticHtml(html: string, depth = 0): string {
  if (!html || depth > 4) {
    return "";
  }
  const stripped = stripInteractiveElements(html);
  return expandStaticCustomElements(stripped, depth).trim();
}

export function hasMeaningfulStaticContent(html: string): boolean {
  if (!html.trim()) {
    return false;
  }
  if (VISUAL_MEDIA_TAG_RE.test(html)) {
    return true;
  }
  const textOnly = decodeHtmlEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\u00a0/g, " ")
    .trim();
  return textOnly.length > 0;
}

export function extractLeadingSourceBlock(html: string): string {
  const islandIndex = html.search(/<marimo-island\b/i);
  const prefix = islandIndex >= 0 ? html.slice(0, islandIndex) : html;
  const match = prefix.match(
    /<pre\b[^>]*><code\b[^>]*>[\s\S]*?<\/code><\/pre>/i,
  );
  return match ? match[0] : "";
}

function renderMimebundleStaticHtml(data: unknown, depth: number): string {
  let bundle: unknown = data;
  if (typeof data === "string") {
    try {
      bundle = JSON.parse(data);
    } catch {
      return "";
    }
  }
  if (!isRecord(bundle)) {
    return "";
  }
  for (const mime of MIMEBUNDLE_PRIORITY) {
    if (mime in bundle) {
      const rendered = renderCompiledMimeStaticHtml(mime, bundle[mime], depth);
      if (rendered && hasMeaningfulStaticContent(rendered)) {
        return rendered;
      }
    }
  }
  return "";
}

function stripInteractiveElements(html: string): string {
  let result = "";
  let index = 0;
  let skipTag: string | null = null;
  let skipDepth = 0;

  while (index < html.length) {
    const open = html.indexOf("<", index);
    if (open === -1) {
      if (skipDepth === 0) {
        result += html.slice(index);
      }
      break;
    }

    if (skipDepth === 0 && open > index) {
      result += html.slice(index, open);
    }

    if (html.startsWith("<!--", open)) {
      const commentEnd = html.indexOf("-->", open + 4);
      const next = commentEnd === -1 ? html.length : commentEnd + 3;
      index = next;
      continue;
    }

    const close = findTagEnd(html, open);
    if (close === -1) {
      if (skipDepth === 0) {
        result += html.slice(open);
      }
      break;
    }

    const tagSlice = html.slice(open, close + 1);
    const parsed = parseTagHeader(tagSlice);
    index = close + 1;

    if (!parsed) {
      if (skipDepth === 0) {
        result += tagSlice;
      }
      continue;
    }

    const { name, closing, selfClosing } = parsed;

    if (skipDepth > 0) {
      if (name === skipTag) {
        if (closing) {
          skipDepth -= 1;
          if (skipDepth === 0) {
            skipTag = null;
          }
        } else if (!selfClosing) {
          skipDepth += 1;
        }
      }
      continue;
    }

    if (name === MARIMO_ELEMENT_NAME) {
      continue;
    }

    if (STRIP_VOID_TAGS.has(name)) {
      continue;
    }

    if (STRIP_PAIRED_TAGS.has(name)) {
      if (!closing && !selfClosing) {
        skipTag = name;
        skipDepth = 1;
      }
      continue;
    }

    if (
      name === "details" &&
      !closing &&
      !selfClosing &&
      tagHasClassToken(tagSlice, "marimo-island-error")
    ) {
      skipTag = "details";
      skipDepth = 1;
      continue;
    }

    result += tagSlice;
  }

  return result;
}

function expandStaticCustomElements(html: string, depth: number): string {
  let result = "";
  let index = 0;

  while (index < html.length) {
    const open = html.indexOf("<", index);
    if (open === -1) {
      result += html.slice(index);
      break;
    }
    if (open > index) {
      result += html.slice(index, open);
    }

    const close = findTagEnd(html, open);
    if (close === -1) {
      result += html.slice(open);
      break;
    }

    const tagSlice = html.slice(open, close + 1);
    const parsed = parseTagHeader(tagSlice);

    if (
      parsed &&
      !parsed.closing &&
      (parsed.name === "marimo-mime-renderer" ||
        parsed.name === "marimo-json-output")
    ) {
      const elementEnd = parsed.selfClosing
        ? close + 1
        : findMatchingCloseEnd(html, close + 1, parsed.name);

      if (parsed.name === "marimo-mime-renderer") {
        const mime = parseJsonOrRaw(readAttributeValue(tagSlice, "data-mime"));
        const data = parseJsonOrRaw(readAttributeValue(tagSlice, "data-data"));
        result += renderCompiledMimeStaticHtml(
          typeof mime === "string" ? mime : "",
          data,
          depth + 1,
        );
      } else {
        const jsonData = parseJsonOrRaw(
          readAttributeValue(tagSlice, "data-json-data"),
        );
        result += renderCompiledMimeStaticHtml(
          "application/json",
          jsonData,
          depth + 1,
        );
      }
      index = elementEnd;
      continue;
    }

    result += tagSlice;
    index = close + 1;
  }

  return result;
}

function findMatchingCloseEnd(
  html: string,
  startIndex: number,
  tagName: string,
): number {
  let depth = 1;
  let index = startIndex;

  while (index < html.length) {
    const open = html.indexOf("<", index);
    if (open === -1) {
      return html.length;
    }
    const close = findTagEnd(html, open);
    if (close === -1) {
      return html.length;
    }
    const parsed = parseTagHeader(html.slice(open, close + 1));
    index = close + 1;
    if (parsed && parsed.name === tagName) {
      if (parsed.closing) {
        depth -= 1;
        if (depth === 0) {
          return index;
        }
      } else if (!parsed.selfClosing) {
        depth += 1;
      }
    }
  }

  return html.length;
}

function findTagEnd(html: string, openIndex: number): number {
  let quote: string | null = null;
  for (let i = openIndex + 1; i < html.length; i += 1) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function parseTagHeader(
  tagSlice: string,
): { name: string; closing: boolean; selfClosing: boolean } | null {
  const closeMatch = tagSlice.match(/^<\/\s*([a-z][a-z0-9-]*)(?=[\s/>])/i);
  if (closeMatch) {
    return {
      name: closeMatch[1].toLowerCase(),
      closing: true,
      selfClosing: false,
    };
  }
  const openMatch = tagSlice.match(/^<\s*([a-z][a-z0-9-]*)(?=[\s/>])/i);
  if (openMatch) {
    return {
      name: openMatch[1].toLowerCase(),
      closing: false,
      selfClosing: /\/\s*>$/.test(tagSlice),
    };
  }
  return null;
}

function readAttributeValue(tagSlice: string, attrName: string): string | null {
  const lowerAttr = attrName.toLowerCase();
  const headerMatch = tagSlice.match(/^<\s*[a-z][a-z0-9-]*/i);
  if (!headerMatch) {
    return null;
  }
  let i = headerMatch[0].length;
  const end = tagSlice.length - 1;

  while (i < end) {
    while (i < end && /\s/.test(tagSlice[i])) {
      i += 1;
    }
    if (i >= end || tagSlice[i] === "/") {
      break;
    }

    const nameStart = i;
    while (i < end && !/[\s=/>]/.test(tagSlice[i])) {
      i += 1;
    }
    const name = tagSlice.slice(nameStart, i).toLowerCase();

    while (i < end && /\s/.test(tagSlice[i])) {
      i += 1;
    }

    let rawValue = "";
    if (i < end && tagSlice[i] === "=") {
      i += 1;
      while (i < end && /\s/.test(tagSlice[i])) {
        i += 1;
      }
      if (i < end && (tagSlice[i] === '"' || tagSlice[i] === "'")) {
        const quote = tagSlice[i];
        i += 1;
        const valStart = i;
        while (i < end && tagSlice[i] !== quote) {
          i += 1;
        }
        rawValue = tagSlice.slice(valStart, i);
        if (i < end && tagSlice[i] === quote) {
          i += 1;
        }
      } else {
        const valStart = i;
        while (i < end && !/[\s/>]/.test(tagSlice[i])) {
          i += 1;
        }
        rawValue = tagSlice.slice(valStart, i);
      }
    }

    if (name === lowerAttr) {
      return decodeHtmlEntities(rawValue);
    }
  }

  return null;
}

function tagHasClassToken(tagSlice: string, token: string): boolean {
  const classAttr = readAttributeValue(tagSlice, "class");
  if (!classAttr) {
    return false;
  }
  return classAttr.trim().split(/\s+/).includes(token);
}

function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/g,
    (
      match,
      dec: string | undefined,
      hex: string | undefined,
      named?: string,
    ) => {
      if (dec !== undefined) {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      switch (named) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        case "nbsp":
          return "\u00a0";
        default:
          return match;
      }
    },
  );
}

function parseJsonOrRaw(value: string | null): unknown {
  if (value === null) {
    return null;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function normalizeImageSource(mimetype: string, value: unknown): string {
  const source = String(value ?? "").trim();
  if (!source) {
    return "";
  }
  if (
    source.startsWith("data:") ||
    source.startsWith("http://") ||
    source.startsWith("https://") ||
    source.startsWith("./") ||
    source.startsWith("../")
  ) {
    return source;
  }
  return `data:${mimetype};base64,${source}`;
}

function formatJsonStatic(data: unknown): string {
  if (typeof data === "string") {
    const trimmed = data.trim();
    if (!trimmed) {
      return "";
    }
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return trimmed;
    }
  }
  try {
    return JSON.stringify(data, null, 2) ?? "";
  } catch {
    return String(data);
  }
}

function formatMarimoError(value: unknown): string {
  if (Array.isArray(value)) {
    const lines = value
      .filter(isRecord)
      .map(formatSingleMarimoError)
      .filter((line) => line.length > 0);
    if (lines.length > 0) {
      return lines.join("\n");
    }
  }
  if (isRecord(value)) {
    return formatSingleMarimoError(value);
  }
  return String(value ?? "");
}

function formatSingleMarimoError(error: Record<string, unknown>): string {
  const errorType = error.type;
  if (errorType === "cycle") {
    return "This cell is in a cycle";
  }
  if (errorType === "multiple-defs") {
    const name = String(error.name ?? "");
    return `The variable '${name}' was defined by another cell`;
  }
  if (errorType === "setup-refs") {
    return "The setup cell cannot have references";
  }
  const message = error.msg;
  if (typeof message === "string" && message.length > 0) {
    const kind = error.exception_type ?? error.error_type;
    return typeof kind === "string" && kind.length > 0
      ? `${kind}: ${message}`
      : message;
  }
  return String(errorType ?? "marimo error");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
