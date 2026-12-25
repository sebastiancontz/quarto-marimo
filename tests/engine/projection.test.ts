import {
  assertEquals,
  assertFalse,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";

import type {
  CompiledMarimoCell,
  CompiledMarimoPage,
} from "@marimo-team/mdx-marimo/bridge/protocol";

import { writeBrowserHeader } from "../../src/engine/browser-assets.ts";
import {
  injectRevealJsNoscriptBadges,
  projectInteractivePage,
  projectStaticPage,
  validateProjectionCount,
} from "../../src/engine/projection.ts";

const options = {
  language: "python" as const,
  render: {
    source: false,
    output: true,
    include: true,
    editor: false,
    error: true,
    serverOutput: true,
  },
  execution: { enabled: true },
  marimo: { disabled: false, unparsable: false },
};

function cell(index: number): CompiledMarimoCell {
  return {
    index,
    html: `<marimo-island data-cell-id="${index}"></marimo-island>`,
    options,
    output: {
      mimetype: "text/plain",
      data: `output ${index}`,
      html: `<p>output ${index}</p>`,
    },
  };
}

function page(): CompiledMarimoPage {
  return {
    protocolVersion: 2,
    app: {
      id: "marimo-page",
      runtimeCellCount: 2,
      assets: { moduleScripts: [], links: [] },
    },
    cells: [cell(0), cell(1)],
    diagnostics: [],
  };
}

Deno.test("projects one app carrier followed by cell references", () => {
  const projected = projectInteractivePage(page());
  const first = decodePayload(projected[0]);
  const second = decodePayload(projected[1]);

  assertEquals(first.app?.id, "marimo-page");
  assertEquals(first.cell.index, 0);
  assertEquals(second.appId, "marimo-page");
  assertEquals(second.cell.index, 1);
  assertEquals("output" in first.cell, false);
  assertEquals("output" in second.cell, false);
});

Deno.test("preserves verbatim source and plain-text output", async () => {
  const projected = await projectStaticPage(
    [
      {
        type: "plain",
        value: "# Result\n*literal*",
        displayCode: true,
        code: 'value = "```"',
        language: "python",
      },
    ],
    (html) => Promise.resolve(html),
  );

  assertStringIncludes(projected[0], '````python\nvalue = "```"\n````');
  assertStringIncludes(projected[0], "```\n# Result\n*literal*\n```");
});

Deno.test("keeps multiline static errors in one blockquote", async () => {
  const [projected] = await projectStaticPage(
    [{
      type: "blockquote",
      value: "First line\nSecond line",
      displayCode: false,
      code: "",
      language: "python",
    }],
    (html) => Promise.resolve(html),
  );

  assertStringIncludes(projected, "> First line\n> Second line");
});

Deno.test("preserves Markdown characters in figure destinations", async () => {
  const [projected] = await projectStaticPage(
    [{
      type: "figure",
      value: "plots/result (final).png",
      displayCode: false,
      code: "",
      language: "python",
    }],
    (html) => Promise.resolve(html),
  );

  assertStringIncludes(
    projected,
    "![Generated Figure](<plots/result (final).png>)",
  );
});

Deno.test("uses a raw HTML fence longer than its content", async () => {
  const [projected] = await projectStaticPage(
    [{
      type: "html",
      value: "<table><tr><td>```</td></tr></table>",
      displayCode: false,
      code: "",
      language: "python",
    }],
    (html) => Promise.resolve(html),
  );

  assertStringIncludes(
    projected,
    "````{=html}\n<table><tr><td>```</td></tr></table>\n````",
  );
});

Deno.test("rejects mismatched compiler and source cell counts", () => {
  assertThrows(
    () => validateProjectionCount(["one"], 2),
    Error,
    "returned 1 cells for 2 source blocks",
  );
});

Deno.test("projects static noscript fallback without dead widgets", () => {
  const sliderCell: CompiledMarimoCell = {
    index: 0,
    html:
      '<marimo-island data-cell-id="0" data-reactive="true"><marimo-cell-output><marimo-ui-element object-id="0-0"><marimo-slider data-initial-value="3"></marimo-slider></marimo-ui-element></marimo-cell-output></marimo-island>',
    options,
    output: {
      mimetype: "text/html",
      data:
        '<marimo-ui-element object-id="0-0"><marimo-slider data-initial-value="3"></marimo-slider></marimo-ui-element>',
      html:
        '<marimo-ui-element object-id="0-0"><marimo-slider data-initial-value="3"></marimo-slider></marimo-ui-element>',
    },
  };
  const markdownCell: CompiledMarimoCell = {
    index: 1,
    html: '<marimo-island data-cell-id="1"></marimo-island>',
    options,
    output: {
      mimetype: "text/markdown",
      data:
        '<span class="markdown prose"><span class="paragraph">Scale total: <strong>30</strong> (<code>3 * 10</code>)</span></span>',
      html: "<marimo-mime-renderer></marimo-mime-renderer>",
    },
  };
  const mixedCell: CompiledMarimoCell = {
    index: 2,
    html: '<marimo-island data-cell-id="2"></marimo-island>',
    options,
    output: {
      mimetype: "text/html",
      data:
        '<div><marimo-ui-element><marimo-slider></marimo-slider></marimo-ui-element><input type="range" value="3"><table><tr><td>42</td></tr></table></div>',
      html: "",
    },
  };
  const imageCell: CompiledMarimoCell = {
    index: 3,
    html: '<marimo-island data-cell-id="3"></marimo-island>',
    options,
    output: {
      mimetype: "image/png",
      data: "iVBORw0KGgo=",
      html: "",
    },
  };
  const hiddenOutputCell: CompiledMarimoCell = {
    index: 4,
    html: '<marimo-island data-cell-id="4"></marimo-island>',
    options: {
      ...options,
      render: { ...options.render, output: false },
    },
    output: {
      mimetype: "text/plain",
      data: "Hidden output",
      html: "<p>Hidden output</p>",
    },
  };

  const projected = projectInteractivePage({
    protocolVersion: 2,
    app: {
      id: "marimo-fallback",
      runtimeCellCount: 5,
      assets: { moduleScripts: [], links: [] },
    },
    cells: [
      sliderCell,
      markdownCell,
      mixedCell,
      imageCell,
      hiddenOutputCell,
    ],
    diagnostics: [],
  });

  // Base64 payloads still omit `output`.
  for (const item of projected) {
    assertEquals("output" in decodePayload(item).cell, false);
  }

  // Slider-only cell emits no dead widget fallback.
  assertFalse(projected[0].includes("marimo-static-fallback"));
  assertFalse(projected[0].includes("marimo-slider"));

  // Markdown cell emits meaningful static output inside <noscript>.
  assertStringIncludes(projected[1], 'class="marimo-static-noscript"');
  assertStringIncludes(projected[1], "Scale total: <strong>30</strong>");
  assertFalse(projected[1].includes("marimo-mime-renderer"));

  // Mixed cell strips interactive controls while preserving static table.
  assertStringIncludes(projected[2], "<table><tr><td>42</td></tr></table>");
  assertFalse(projected[2].includes("marimo-slider"));
  assertFalse(projected[2].includes("<input"));

  // Image cell emits a data-URI <img>.
  assertStringIncludes(
    projected[3],
    'src="data:image/png;base64,iVBORw0KGgo="',
  );

  // output: false cell emits no static fallback.
  assertFalse(projected[4].includes("Hidden output"));
});

Deno.test("injects noscript Vista estática per top-level demo", () => {
  const source = [
    "## Slide",
    "",
    "::::: {.columns}",
    "",
    ":::: {.column}",
    "::: {.demo-marimo}",
    "Demo 1",
    "::: {.demo-marimo}",
    "Nested demo",
    ":::",
    ":::",
    "::::",
    "",
    ":::: {.column}",
    "::: {.demo-marimo #second}",
    "Demo 2",
    ":::",
    "::::",
    ":::::",
    "",
    "::: {.demo-marimo-other}",
    "Not a demo",
    ":::",
    "",
    "````markdown",
    "::: {.demo-marimo}",
    "Code fence example",
    ":::",
    "````",
  ].join("\n");

  const result = injectRevealJsNoscriptBadges(source);
  const matches = result.match(/class="marimo-demo-noscript"/g) ?? [];
  assertEquals(matches.length, 2);
  assertStringIncludes(result, "Vista estática");

  // Markdown without .demo-marimo stays untouched.
  const plain = "## Overview\n\nPlain text only.\n";
  assertEquals(injectRevealJsNoscriptBadges(plain), plain);
});

Deno.test("writeBrowserHeader includes noscript RevealJS styles", () => {
  const extDir = Deno.makeTempDirSync();
  const tempDir = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(`${extDir}/_extension.yml`, "version: 0.5.0\n");
    Deno.mkdirSync(`${extDir}/assets`, { recursive: true });
    Deno.writeTextFileSync(`${extDir}/assets/browser-v0.5.0.js`, "export {};");
    Deno.writeTextFileSync(
      `${extDir}/assets/islands-bridge-v0.5.0.css`,
      ".x{}",
    );

    const headerPath = writeBrowserHeader(extDir, tempDir);
    const header = Deno.readTextFileSync(headerPath);
    assertStringIncludes(header, "<style data-marimo-islands>");
    assertStringIncludes(header, "<noscript><style data-marimo-noscript>");
    assertStringIncludes(header, ".reveal .slides > section");
    assertStringIncludes(header, "display: block !important");
    assertStringIncludes(header, ".quarto-dark");
    assertStringIncludes(header, "marimo-quarto-island:empty");
    assertStringIncludes(header, '<script type="module" data-marimo-islands>');
  } finally {
    Deno.removeSync(extDir, { recursive: true });
    Deno.removeSync(tempDir, { recursive: true });
  }
});

function decodePayload(markdown: string): {
  app?: { id: string };
  appId?: string;
  cell: { index: number; output?: unknown };
} {
  const match = markdown.match(/data-marimo-payload="([^"]+)"/);
  if (!match) throw new Error("missing marimo payload");
  const base64 = match[1].replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const bytes = Uint8Array.from(atob(padded), (value) => value.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}
