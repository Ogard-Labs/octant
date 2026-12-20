import { describe, expect, it } from "vitest";
import { canvasImportBlocks } from "./canvasDocumentImport";
import { CANVAS_MARKDOWN_IMPORT_MAX_BYTES, readCanvasMarkdownImport } from "./canvasMarkdownImport";

describe("reading a Markdown file", () => {
  it("makes headings, tables, code, and rules their own parts and keeps the rest as Markdown", () => {
    const read = readCanvasMarkdownImport(
      [
        "# Launch notes",
        "",
        "We ship on **Friday**. See [the plan](https://octant.test/plan).",
        "",
        "- First",
        "- Second",
        "",
        "| Region | Amount |",
        "| --- | ---: |",
        "| North | 40 |",
        "",
        "```ts",
        "const total = 40;",
        "```",
        "",
        "---",
        "",
        "## Next",
      ].join("\n"),
    );
    if (!read.ok) throw new Error(read.message);
    expect(read.parts).toEqual([
      { kind: "heading", level: 1, text: "Launch notes" },
      {
        kind: "text",
        markdown: "We ship on **Friday**. See [the plan](https://octant.test/plan).",
      },
      { kind: "text", markdown: "- First\n- Second" },
      { kind: "table", header: ["Region", "Amount"], rows: [["North", "40"]] },
      { kind: "code", language: "ts", code: "const total = 40;" },
      { kind: "divider" },
      { kind: "heading", level: 2, text: "Next" },
    ]);
    expect(read.found).toEqual({ images: 0, markup: 0 });
  });

  it("takes out raw HTML and pictures, keeping a picture's description as text", () => {
    const read = readCanvasMarkdownImport(
      [
        '<script>alert("x")</script>',
        "",
        "Before ![the chart](https://pictures.test/a.png) after <b>bold</b>.",
      ].join("\n"),
    );
    if (!read.ok) throw new Error(read.message);
    expect(read.parts).toEqual([{ kind: "text", markdown: "Before the chart after bold." }]);
    expect(read.found).toEqual({ images: 1, markup: 3 });
  });

  it("reads a reference link's address from its definition anywhere in the file", () => {
    const read = readCanvasMarkdownImport(
      [
        "See [the plan][p] and [docs].",
        "",
        "# Later",
        "",
        "| A |",
        "| --- |",
        "| 1 |",
        "",
        "---",
        "",
        '[p]: https://octant.test/plan "Plan"',
        "[docs]: https://octant.test/docs",
        "[p]: https://octant.test/second",
      ].join("\n"),
    );
    if (!read.ok) throw new Error(read.message);
    expect(read.parts).toEqual([
      {
        kind: "text",
        markdown:
          'See [the plan](https://octant.test/plan "Plan") and [docs](https://octant.test/docs).',
      },
      { kind: "heading", level: 1, text: "Later" },
      { kind: "table", header: ["A"], rows: [["1"]] },
      { kind: "divider" },
    ]);
    const blocks = canvasImportBlocks(read.parts, read.found).blocks;
    expect(blocks[0]).toMatchObject({ kind: "rich-text" });
  });

  it("puts a footnote's definition with the text that first cites it", () => {
    const read = readCanvasMarkdownImport(
      [
        "Revenue rose.[^1]",
        "",
        "## Notes",
        "",
        "Costs fell.[^1][^2]",
        "",
        "[^1]: From the ledger.",
        "[^2]: From the budget.",
        "[^3]: Never cited.",
      ].join("\n"),
    );
    if (!read.ok) throw new Error(read.message);
    expect(read.parts).toEqual([
      { kind: "text", markdown: "Revenue rose.[^1]\n\n[^1]: From the ledger." },
      { kind: "heading", level: 2, text: "Notes" },
      { kind: "text", markdown: "Costs fell.[^1][^2]\n\n[^2]: From the budget." },
      { kind: "text", markdown: "[^3]: Never cited." },
    ]);
  });

  it("refuses a file nested past its bound cleanly, and quickly", () => {
    for (const text of [
      `${">".repeat(5_000)} deep`,
      Array.from({ length: 2_000 }, (_, depth) => `${"  ".repeat(depth)}- item`).join("\n"),
      `${"*a ".repeat(3_000)}b${" a*".repeat(3_000)}`,
    ]) {
      const started = performance.now();
      const read = readCanvasMarkdownImport(text);
      expect(performance.now() - started).toBeLessThan(5_000);
      expect(read).toMatchObject({ ok: false, reason: "too-large" });
    }
    expect(readCanvasMarkdownImport(`${"> ".repeat(8)}quoted`).ok).toBe(true);
  });

  it("refuses a file past its bound or with nothing in it", () => {
    expect(
      readCanvasMarkdownImport("x".repeat(CANVAS_MARKDOWN_IMPORT_MAX_BYTES + 1)),
    ).toMatchObject({ ok: false, reason: "too-large" });
    expect(readCanvasMarkdownImport("<!-- only a comment -->")).toMatchObject({
      ok: false,
      reason: "empty",
    });
  });
});

describe("making an imported document's blocks", () => {
  it("joins text, numbers blocks, sanitises a code language, and puts notes in a callout", () => {
    const imported = canvasImportBlocks(
      [
        { kind: "heading", level: 9, text: "  Plan  " },
        { kind: "text", markdown: "One." },
        { kind: "text", markdown: "Two." },
        { kind: "code", language: "C++", code: "\n  int x = 1;\n" },
        { kind: "code", language: "not a language!", code: "x" },
        { kind: "notes", text: "Say it slowly" },
        { kind: "divider" },
        { kind: "table", header: ["Region", ""], rows: [["North", "40", "extra"]] },
      ],
      { images: 2, markup: 0 },
    );
    expect(imported.blocks).toEqual([
      expect.objectContaining({ blockId: "imported-1", kind: "heading", level: 6, text: "Plan" }),
      expect.objectContaining({ blockId: "imported-2", kind: "rich-text", text: "One.\n\nTwo." }),
      expect.objectContaining({ kind: "code-excerpt", language: "cpp", code: "int x = 1;" }),
      expect.objectContaining({ kind: "code-excerpt", language: "text" }),
      expect.objectContaining({ kind: "callout", tone: "info", title: "Speaker notes" }),
      expect.objectContaining({ kind: "divider" }),
      expect.objectContaining({
        kind: "table",
        columns: [
          { id: "c1", label: "Region", type: "text" },
          { id: "c2", label: "Column 2", type: "text" },
          { id: "c3", label: "Column 3", type: "text" },
        ],
        rows: [["North", "40", "extra"]],
      }),
    ]);
    expect(imported.leftOut).toEqual({ images: 2, markup: 0, truncated: false });
  });

  it("cuts a passage past a block's length and goes on, and stops at the Canvas's text budget", () => {
    const long = Array.from({ length: 5_000 }, () => "word").join(" ");
    const cut = canvasImportBlocks(
      [
        { kind: "text", markdown: `${long} ${long}` },
        { kind: "heading", level: 2, text: "After" },
      ],
      { images: 0, markup: 0 },
    );
    expect(cut.blocks.map((block) => block.kind)).toEqual(["rich-text", "heading"]);
    expect(cut.leftOut.truncated).toBe(true);

    const many = canvasImportBlocks(
      Array.from({ length: 40 }, (_, index) => [
        { kind: "heading" as const, level: 2, text: `Part ${String(index + 1)}` },
        { kind: "text" as const, markdown: long },
      ]).flat(),
      { images: 0, markup: 0 },
    );
    const bytes = new TextEncoder().encode(JSON.stringify(many.blocks)).byteLength;
    expect(bytes).toBeLessThan(256 * 1024);
    expect(many.blocks.length).toBeLessThan(80);
    expect(many.leftOut.truncated).toBe(true);
  });
});
