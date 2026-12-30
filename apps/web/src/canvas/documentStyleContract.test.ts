import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeCanvasBlockKind } from "@octant/contracts/canvas";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { canvasDesignSystemProperties } from "@octant/domain/canvas-design-system-policy";
import { describe, expect, it } from "vitest";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) =>
  readFileSync(join(webRoot, path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const variablesIn = (text: string) =>
  [...text.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1] ?? "");

/** Each token the app declares on its root, with the tokens its values are made from. */
function rootTokens(): ReadonlyMap<string, ReadonlySet<string>> {
  const made = new Map<string, Set<string>>();
  for (const sheet of ["octant.css", "octant-bridge.css", "components.css"]) {
    for (const [, selector, body] of read(`styles/${sheet}`).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/^(?::root|html)/.test(selector?.trim() ?? "")) continue;
      for (const declaration of (body ?? "").split(";")) {
        const name = /^\s*(--[a-z0-9-]+)\s*:/.exec(declaration)?.[1];
        if (name === undefined) continue;
        const from = made.get(name) ?? new Set<string>();
        for (const source of variablesIn(declaration)) from.add(source);
        made.set(name, from);
      }
    }
  }
  return made;
}

describe("a document that wears a look", () => {
  it("states every colour the app mixes from its own inks before the document reads it", () => {
    // A token mixed on the root keeps the root's ink wherever it is read, so a
    // light document in a dark window drew its gridlines white on white.
    const worn = new Set(
      canvasDesignSystemProperties(canvasLookDesignSystem("quiet", "light")).map(([name]) => name),
    );
    const root = rootTokens();
    const mixedFromTheLook = (name: string, seen = new Set<string>()): boolean => {
      if (worn.has(name)) return true;
      if (seen.has(name)) return false;
      seen.add(name);
      return [...(root.get(name) ?? [])].some((source) => mixedFromTheLook(source, seen));
    };
    const readInDocuments = new Set(
      [
        "styles/canvas.css",
        "styles/canvas-dashboard.css",
        "styles/canvas-inline.css",
        "ui/shadcn/badge.tsx",
        "ui/shadcn/button.tsx",
        "ui/shadcn/checkbox.tsx",
        "ui/shadcn/radio-group.tsx",
        "ui/shadcn/toggle-group.tsx",
      ].flatMap((path) => [
        ...variablesIn(read(path)),
        ...[...read(path).matchAll(/-\((--[a-z0-9-]+)/g)].map((match) => match[1] ?? ""),
      ]),
    );

    const kept = [...readInDocuments].filter((name) => !worn.has(name) && mixedFromTheLook(name));
    // A pop-up's shadow and a confirmation's button stand over the document.
    expect(kept.filter((name) => !/^--oct-(?:shadow-float|danger-fill)/.test(name))).toEqual([]);
    expect(worn.has("--oct-wash-ink")).toBe(true);
  });
});

describe("a document's column", () => {
  it("holds what is read with the text, the row of metrics included", () => {
    const column =
      /:has\(\s*> \.canvas-view__body > \.canvas-block\[data-block-kind="rich-text"\]\s*\) \{([\s\S]*?)max-width: 46rem;/.exec(
        read("styles/canvas.css"),
      )?.[1] ?? "";
    const kinds = [...column.matchAll(/\[data-block-kind="([a-z-]+)"\]/g)].map((match) => match[1]);

    expect(column).toContain("> .canvas-view__body > .canvas-metrics");
    for (const kind of ["key-value", "status", "progress", "timeline", "chart", "diff", "choice"]) {
      expect(kinds).toContain(kind);
    }
    for (const kind of kinds) expect(() => decodeCanvasBlockKind(kind)).not.toThrow();
  });
});

describe("a sheet's grid", () => {
  it("turns text selection off on its cells, not only on the table around them", () => {
    // Every table cell is made selectable by a rule of its own, which a value
    // inherited from the table never reaches.
    const off = [...read("styles/canvas.css").matchAll(/([^{}]+)\{\s*user-select: none;\s*\}/g)]
      .flatMap((match) => (match[1] ?? "").split(","))
      .map((selector) => selector.trim());

    expect(off).toContain(".canvas-spreadsheet__grid td");
  });

  it("keeps the sheet to its panel's width, whatever stands in it", () => {
    const css = read("styles/canvas.css");
    for (const part of ["canvas-spreadsheet", "canvas-spreadsheet__summary"]) {
      expect(css).toMatch(
        new RegExp(`\\.${part} \\{[^}]*grid-template-columns: minmax\\(0, 1fr\\);`),
      );
    }
    expect(css).toMatch(/\.canvas-spreadsheet__summary-scroll \{\s*overflow-x: auto;/);
  });
});

describe("a card's controls", () => {
  it("stand across the card's top edge, never over its label or figure", () => {
    // 28px high from 16px over the edge ends 12px in: a card's own padding.
    const css = read("styles/canvas.css");
    expect(css).toMatch(
      /\.canvas-block__card-control \{\s*position: absolute;[^}]*top: calc\(-1 \* var\(--oct-space-4\)\);/,
    );
    expect(css).toMatch(
      /\.canvas-block__metric \{[^}]*padding: var\(--oct-space-3\) var\(--oct-space-4\);/,
    );
  });
});
