import { describe, expect, it } from "vitest";
import { canvasImportBlocks } from "./canvasDocumentImport";
import {
  CANVAS_MARKDOWN_IMPORT_MAX_BYTES,
  CANVAS_MARKDOWN_IMPORT_MAX_TABLE_CELLS,
  readCanvasMarkdownImport,
} from "./canvasMarkdownImport";

/**
 * How long a refusal may take. A refusal counts what a file asks for and stops
 * at the bound, so it takes milliseconds on an idle machine, but a loaded
 * Windows runner took 1.2 seconds against a 1-second bound. A read that
 * scaled with the square of these inputs (tens of thousands of marks each)
 * would take minutes, so this headroom still catches one.
 */
const REFUSED_IN_TIME_MS = 4_000;

/**
 * How long reading a file at one of its bounds may take. Each read takes a
 * quarter of a second or so on an idle machine; a loaded Windows runner has
 * taken anywhere from under one to five seconds over the same file. A read
 * that scaled with the square of these inputs (thousands of lines or items
 * each) would take minutes, so this headroom still catches one.
 */
const READ_IN_TIME_MS = 15_000;

const table = (rows: number, columns = 2) =>
  [
    `|${" Head |".repeat(columns)}`,
    `|${" - |".repeat(columns)}`,
    ...Array.from({ length: rows }, (_, row) => `|${` ${String(row)} |`.repeat(columns)}`),
  ].join("\n");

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

  it("copies a footnote's definition into each block of text that cites it, once a block", () => {
    const read = readCanvasMarkdownImport(
      [
        "Revenue rose.[^1]",
        "",
        "Margins held.[^1]",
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
      // Joined into the block above, so the note is there already.
      { kind: "text", markdown: "Margins held.[^1]" },
      { kind: "heading", level: 2, text: "Notes" },
      {
        kind: "text",
        markdown: "Costs fell.[^1][^2]\n\n[^1]: From the ledger.\n\n[^2]: From the budget.",
      },
      { kind: "text", markdown: "[^3]: Never cited." },
    ]);
    const blocks = canvasImportBlocks(read.parts, read.found).blocks;
    expect(blocks.map((block) => ("text" in block ? block.text : block.kind))).toEqual([
      "Revenue rose.[^1]\n\n[^1]: From the ledger.\n\nMargins held.[^1]",
      "Notes",
      "Costs fell.[^1][^2]\n\n[^1]: From the ledger.\n\n[^2]: From the budget.\n\n[^3]: Never cited.",
    ]);
  });

  it("copies a footnote's definition into the next block when text runs past a block's length", () => {
    const long = "word ".repeat(4_000).trim();
    const read = readCanvasMarkdownImport(
      [`${long}[^1]`, "", `${long}[^1]`, "", "[^1]: From the ledger."].join("\n"),
    );
    if (!read.ok) throw new Error(read.message);
    const texts = canvasImportBlocks(read.parts, read.found).blocks.map((block) =>
      "text" in block ? block.text : "",
    );
    expect(texts).toHaveLength(2);
    for (const text of texts) expect(text).toContain("[^1]: From the ledger.");
  });

  it("stops copying a footnote's definition once its copies would pass what a Canvas holds", () => {
    const note = "word ".repeat(2_000).trim();
    const citing = Array.from(
      { length: 200 },
      (_, index) => `## Part ${String(index + 1)}\n\nSee the note.[^1]`,
    );
    const read = readCanvasMarkdownImport([...citing, `[^1]: ${note}`].join("\n\n"));
    if (!read.ok) throw new Error(read.message);
    const texts = read.parts.flatMap((part) => (part.kind === "text" ? [part.markdown] : []));
    expect(texts).toHaveLength(200);
    expect(texts[0]).toContain(note);
    const copies = texts.filter((text) => text.includes(note)).length;
    expect(copies).toBeGreaterThan(1);
    expect((copies - 1) * note.length).toBeLessThanOrEqual(256 * 1024);
  });

  it("refuses a file nested past its bound cleanly, and quickly", () => {
    for (const text of [
      `${">".repeat(5_000)} deep`,
      Array.from({ length: 2_000 }, (_, depth) => `${"  ".repeat(depth)}- item`).join("\n"),
      `${"*a ".repeat(3_000)}b${" a*".repeat(3_000)}`,
    ]) {
      const started = performance.now();
      const read = readCanvasMarkdownImport(text);
      expect(performance.now() - started).toBeLessThan(REFUSED_IN_TIME_MS);
      expect(read).toMatchObject({ ok: false, reason: "too-large" });
    }
    expect(readCanvasMarkdownImport(`${"> ".repeat(8)}quoted`).ok).toBe(true);
  });

  it("refuses a file whose marks ask more than Octant reads before reading them, naming the bound", () => {
    const falling = Array.from({ length: 1_000 }, (_, index) => `${"`".repeat(1_000 - index)} a`);
    const pairs = "pair up";
    const readAhead = "code, links, tags, and web addresses";
    const joins = "possible addresses";
    for (const [text, refusal] of [
      [`${"*a ".repeat(3_000)}b${" a*".repeat(3_000)}`, pairs],
      [`${"_a ".repeat(3_000)}b${" a_".repeat(3_000)}`, pairs],
      [`${"~~a ".repeat(3_000)}b${" a~~".repeat(3_000)}`, pairs],
      [`${"[a ".repeat(10_000)}b${"](x)".repeat(10_000)}`, pairs],
      [`Text ${falling.join(" ")}`, readAhead],
      [`Text ${"<!--".repeat(50_000)}`, readAhead],
      [`Text ${'[x](y "'.repeat(20_000)}`, pairs],
      [`| Head |\n| - |\n| ${"*a ".repeat(3_000)}b${" a*".repeat(3_000)} |`, pairs],
      // Web addresses with no whitespace to end them, each read to the passage's end.
      [`Text ${"(www.a.b".repeat(64_000)}`, readAhead],
      [`Text ${"http://a".repeat(64_000)}`, readAhead],
      // Web addresses each ended by a space: read no further, but each parts the text.
      [`Text ${"www.a.b ".repeat(64_000)}`, joins],
      [`Text ${"http://a.b ".repeat(32_000)}`, joins],
      [`Text ${"a@b.c ".repeat(32_000)}`, joins],
      // Words parted where an email address may start, between marks read.
      [`Words ${"snake_case_name ".repeat(20_000)}a@b.c`, joins],
      // A line break of trailing spaces on every line.
      ["a  \n".repeat(100_000), joins],
      // A web address ending in a long run of closing marks.
      [`http://a.b/${"!".repeat(20_000)}x`, readAhead],
      // Many definitions, each looked up among those before it.
      [
        Array.from({ length: 20_000 }, (_, index) => `[${String(index)}]: x`).join("\n"),
        "link definitions",
      ],
      // An email address's name searched from each mark of a long run.
      [`${"a.".repeat(100_000)}@`, "can link in time"],
      // A text whose every other character is escaped once written.
      ["_1".repeat(50_000), "characters to escape"],
      // A quote carried on by lines without its mark.
      [`> a\n${"a\n".repeat(20_000)}`, "carry on a quote, list item, or footnote"],
    ] as const) {
      const started = performance.now();
      expect(readCanvasMarkdownImport(text)).toMatchObject({
        ok: false,
        reason: "too-large",
        message: expect.stringContaining(refusal),
      });
      expect(performance.now() - started).toBeLessThan(REFUSED_IN_TIME_MS);
    }
  });

  it("reads a paragraph of web addresses, each read only to the whitespace that ends it", () => {
    // Counted on to the passage's end, about 1,350 such lines passed the bound.
    const address = "https://example.com/path/to/page";
    const read = readCanvasMarkdownImport(`${address}\n`.repeat(2_000));
    if (!read.ok) throw new Error(read.message);
    const texts = read.parts.flatMap((part) => (part.kind === "text" ? [part.markdown] : []));
    expect(texts[0]).toContain(address);
  });

  it.each([
    ["marks paired up", () => "a*".repeat(2_827), () => "a*".repeat(2_828), "pair up"],
    [
      "unclosed tags",
      () => `a ${"<".repeat(7_999)}`,
      () => `a ${"<".repeat(8_000)}`,
      "code, links, tags, and web addresses",
    ],
    ["line breaks", () => "a  \n".repeat(16_000), () => "a  \n".repeat(16_001), "line breaks"],
    [
      "lazy lines",
      () => `> ab\n${"ab\n".repeat(7_999)}`,
      () => `> ab\n${"ab\n".repeat(8_000)}`,
      "carry on a quote, list item, or footnote without its marks or indent",
    ],
    [
      "link definitions",
      () => `${"[x]: y\n\n".repeat(4_000)}${"]\n\n".repeat(4_000)}`,
      () => `${"[x]: y\n\n".repeat(4_000)}${"]\n\n".repeat(4_001)}`,
      "link definitions",
    ],
    ["possible addresses", () => "@".repeat(2_529), () => "@".repeat(2_530), "can link in time"],
    [
      "characters to escape",
      () => "_1".repeat(7_999),
      () => "_1".repeat(8_000),
      "characters to escape",
    ],
    [
      "list items",
      () => Array.from({ length: 7_999 }, () => "- a").join("\n"),
      () => Array.from({ length: 8_000 }, () => "- a").join("\n"),
      "more list items",
    ],
    [
      "table cells",
      () => table(68, 59),
      () => `${table(67, 59)}\n|${" 0 |".repeat(60)}`,
      `${CANVAS_MARKDOWN_IMPORT_MAX_TABLE_CELLS.toLocaleString("en-US")} cells`,
    ],
  ])(
    "reads a file at its bound of %s in time and refuses one past it",
    (_name, at, past, refusal) => {
      const text = at();
      const started = performance.now();
      expect(readCanvasMarkdownImport(text).ok).toBe(true);
      expect(performance.now() - started).toBeLessThan(READ_IN_TIME_MS);
      expect(readCanvasMarkdownImport(past())).toMatchObject({
        ok: false,
        reason: "too-large",
        message: expect.stringContaining(refusal),
      });
    },
  );

  it("reads code and tables beside lists, quotes, and text as the parser reads them, in time", () => {
    const json = [
      "```json",
      "[",
      ...Array.from(
        { length: 1_000 },
        (_, id) => `  {"id": ${String(id)}, "tags": ["a", "b"], "next": [${String(id + 1)}]},`,
      ),
      "]",
      "```",
    ];
    const marks = ["**1**", "`1`", "[1](u)", "_1_", "~~1~~"];
    const pipeless = [
      "Name | Value | Note",
      "--- | --- | ---",
      ...Array.from({ length: 1_024 }, (_, row) => `${marks[row % marks.length] ?? ""} | y | z`),
    ];
    for (const [text, parts] of [
      [["- Item", "", "    ```", "    code", "    ```", "", ...json].join("\n"), ["text", "code"]],
      [json.map((line) => `> ${line}`).join("\n"), ["text"]],
      [`Intro\n${table(1_024, 3)}`, ["text", "table of 1024"]],
      [pipeless.join("\n"), ["table of 1024"]],
    ] as const) {
      const started = performance.now();
      const read = readCanvasMarkdownImport(text);
      expect(performance.now() - started).toBeLessThan(READ_IN_TIME_MS);
      if (!read.ok) throw new Error(read.message);
      expect(
        read.parts.map((part) =>
          part.kind === "table" ? `table of ${String(part.rows.length)}` : part.kind,
        ),
      ).toEqual(parts);
    }
  });

  it("refuses tables past their cells before parsing them, however the cells are split", () => {
    const rowsWithoutPipes = [
      "| Head |",
      "| - |",
      ...Array.from({ length: 6_000 }, (_, row) => `row ${String(row)}`),
    ].join("\n");
    for (const text of [
      table(8_000),
      table(8_000).split("\n").join("\r"),
      Array.from({ length: 8 }, () => table(1_000)).join("\n\n"),
      rowsWithoutPipes,
      `> ${table(4_000).split("\n").join("\n> ")}`,
    ]) {
      const started = performance.now();
      expect(readCanvasMarkdownImport(text)).toMatchObject({
        ok: false,
        reason: "too-large",
        message: expect.stringContaining(
          `${CANVAS_MARKDOWN_IMPORT_MAX_TABLE_CELLS.toLocaleString("en-US")} cells`,
        ),
      });
      expect(performance.now() - started).toBeLessThan(1_000);
    }
    // A full Canvas table of three columns, 1,024 rows, is read.
    expect(readCanvasMarkdownImport(table(1_024, 3)).ok).toBe(true);
  });

  it("refuses more list items than Octant reads before parsing them, whatever ends their lines", () => {
    const items = Array.from({ length: 60_000 }, (_, index) => `- item ${String(index)}`);
    for (const text of [items.join("\n"), items.join("\r"), `> ${items.join("\n> ")}`]) {
      const started = performance.now();
      expect(readCanvasMarkdownImport(text)).toMatchObject({
        ok: false,
        reason: "too-large",
        message: expect.stringContaining("more list items"),
      });
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });

  it.each([
    [
      "a table of 1,024 rows with marks in every cell",
      () =>
        [
          "| Name | Link | Code |",
          "| - | - | - |",
          ...Array.from(
            { length: 1_024 },
            (_, index) =>
              `| **Name ${String(index)}** | [link](https://example.com/${String(index)}) | \`code\` |`,
          ),
        ].join("\n"),
    ],
    [
      "a list of 2,000 items with links and emphasis",
      () =>
        Array.from(
          { length: 2_000 },
          (_, index) =>
            `- See [item ${String(index)}](https://example.com/${String(index)}), *more*.`,
        ).join("\n"),
    ],
    ["words joined by _", () => `Words ${"snake_case_name ".repeat(20_000)}`],
    [
      "a long run of address characters beside an email address",
      () => `${"a.".repeat(100_000)} x@y.z`,
    ],
    [
      "an HTML table of 2,000 rows",
      () =>
        [
          "<table>",
          ...Array.from(
            { length: 2_000 },
            (_, index) =>
              `<tr><td><a href="https://example.com/${String(index)}"><b>${String(index)}</b></a></td></tr>`,
          ),
          "</table>",
          "",
          "After",
        ].join("\n"),
    ],
  ])("reads %s in time", (_name, make) => {
    const text = make();
    const started = performance.now();
    expect(readCanvasMarkdownImport(text).ok).toBe(true);
    expect(performance.now() - started).toBeLessThan(READ_IN_TIME_MS);
  });

  it("refuses deep quotes and lists before parsing them, lazy lines and mixed markers included", () => {
    const deep = (depth: number) =>
      Array.from({ length: depth }, (_, level) => `${"  ".repeat(level)}- item\nlazy`).join("\n");
    for (const text of [
      deep(600),
      `${"- > ".repeat(5_000)}deep`,
      Array.from({ length: 4_000 }, (_, level) => `${"> ".repeat(level)}x`).join("\n"),
    ]) {
      const started = performance.now();
      expect(readCanvasMarkdownImport(text)).toMatchObject({ ok: false, reason: "too-large" });
      expect(performance.now() - started).toBeLessThan(1_000);
    }
    expect(readCanvasMarkdownImport(deep(12)).ok).toBe(true);
  });

  it("does not count rules, fenced code, or indented code as nesting", () => {
    const yaml = Array.from({ length: 40 }, (_, level) => `${"  ".repeat(level)}- key`);
    for (const text of [
      ["Before", "", "- - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -"],
      ["```yaml", ...yaml, "```", "", "After"],
      ["- In a list", "", "  ~~~", ...yaml.map((line) => `  ${line}`), "  ~~~"],
      ["> ```", ...yaml.map((line) => `> ${line}`), "> ```"],
      ["Code:", "", ...yaml.map((line) => `    ${line}`)],
    ]) {
      expect(readCanvasMarkdownImport(text.join("\n")).ok).toBe(true);
    }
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

  it("joins many short passages in time that grows with their count", () => {
    const parts = Array.from({ length: 200_000 }, () => ({
      kind: "text" as const,
      markdown: "word",
    }));
    const started = performance.now();
    const imported = canvasImportBlocks(parts, { images: 0, markup: 0 });
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(imported.blocks.length).toBeGreaterThan(1);
    expect(imported.leftOut.truncated).toBe(true);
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
