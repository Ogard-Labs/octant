import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  type CanvasDefinition,
} from "@octant/contracts/canvas";
import {
  canvasCrossReferences,
  canvasCssString,
  canvasDiffLanguage,
  canvasDocumentChecks,
  canvasDocumentDateLabel,
  canvasDocumentFootnotes,
  canvasDocumentOutline,
  canvasDocumentProse,
  canvasDocumentShowsContents,
  canvasFigureNumbers,
  canvasInlineReference,
  canvasInlineReferenceHref,
  canvasFileReferenceName,
  canvasMalformedInlineReferences,
  canvasPageContentWidthPx,
  canvasPlainInlineReferences,
  canvasPlainProse,
  canvasPlainReading,
  canvasPrintPageCss,
  canvasPseudocodeRuns,
  canvasResolvedProse,
  canvasUnknownCrossReferences,
} from "./canvasDocumentPolicy";

const v = CANVAS_SCHEMA_VERSION;

function documentOf(
  blocks: ReadonlyArray<unknown>,
  document?: CanvasDefinition["document"],
): CanvasDefinition {
  return decodeCanvasDefinition({
    schemaVersion: v,
    title: "Quarterly review",
    blocks,
    sourceManifest: [],
    ...(document === undefined ? {} : { document }),
    provenance: {
      hostId: "33333333-3333-4333-8333-333333333333",
      mode: "chat",
      projectId: null,
      threadId: "44444444-4444-4444-8444-444444444444",
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
      providerInstanceId: "55555555-5555-4555-8555-555555555555",
      modelId: "model-1",
      createdAt: "2026-11-28T12:00:00.000Z",
    },
  });
}

const chart = (blockId: string, caption?: string) => ({
  blockId,
  schemaVersion: v,
  kind: "chart",
  chartType: "line",
  series: [{ seriesId: "s", label: "Signups", points: [{ x: "Q1", y: 3 }] }],
  ...(caption === undefined ? {} : { figure: { caption } }),
});

const table = (blockId: string, caption?: string, cells = ["Latency", "42ms"]) => ({
  blockId,
  schemaVersion: v,
  kind: "table",
  columns: cells.map((_cell, index) => ({
    id: `c${String(index)}`,
    label: `Column ${String(index)}`,
    type: "text",
  })),
  rows: [{ id: "r1", cells }],
  ...(caption === undefined ? {} : { figure: { caption } }),
});

const text = (blockId: string, body: string) => ({
  blockId,
  schemaVersion: v,
  kind: "rich-text",
  text: body,
});

const heading = (blockId: string, level: number, body: string) => ({
  blockId,
  schemaVersion: v,
  kind: "heading",
  level,
  text: body,
});

describe("figure numbers", () => {
  it("counts figures and tables apart, in reading order, and leaves uncaptioned blocks out", () => {
    const definition = documentOf([
      chart("growth", "Signups by quarter"),
      table("costs", "Costs by team"),
      chart("plain"),
      chart("churn", "Churn by quarter"),
    ]);
    const figures = canvasFigureNumbers(definition.blocks);
    expect([...figures.values()].map((figure) => [figure.blockId, figure.label])).toEqual([
      ["growth", "Figure 1"],
      ["costs", "Table 1"],
      ["churn", "Figure 2"],
    ]);
  });

  it("renumbers as blocks move, so a reference always reads the number shown", () => {
    const before = documentOf([chart("a", "First"), chart("b", "Second")]);
    const after = documentOf([chart("b", "Second"), chart("a", "First")]);
    expect(canvasFigureNumbers(before.blocks).get("a")?.label).toBe("Figure 1");
    expect(canvasFigureNumbers(after.blocks).get("a")?.label).toBe("Figure 2");
  });
});

describe("cross-references", () => {
  it("writes a reference to a numbered block as its number and keeps other words", () => {
    const definition = documentOf([
      text("intro", "See [the chart](#block-growth) and [the notes](#block-notes)."),
      chart("growth", "Signups"),
      text("notes", "Notes."),
    ]);
    const prose = canvasDocumentProse(definition.blocks);
    expect(
      canvasPlainProse(
        "intro",
        "See [the chart](#block-growth) and [the notes](#block-notes).",
        prose,
      ),
    ).toBe("See Figure 1 and the notes.");
    expect(canvasResolvedProse("intro", "See [the chart](#block-growth).", prose)).toBe(
      "See [Figure 1](#block-growth).",
    );
  });

  it("leaves a link inside code alone and finds a reference to a block that is not there", () => {
    const definition = documentOf([
      text("intro", "Use `[x](#block-gone)` literally, but [this](#block-missing) is broken."),
    ]);
    expect(canvasUnknownCrossReferences(definition.blocks)).toEqual([
      { blockId: "intro", target: "missing" },
    ]);
  });
});

describe("footnotes", () => {
  it("numbers notes across the document by first citation and takes definitions out of the text", () => {
    const definition = documentOf([
      text(
        "one",
        "Growth held.[^fx] Costs fell.[^ops]\n\n[^ops]: Operations only.\n[^fx]: At constant\n  exchange rates.",
      ),
      text("two", "Churn rose.[^a]\n\n[^a]: Two large accounts."),
    ]);
    const footnotes = canvasDocumentFootnotes(definition.blocks);
    expect(footnotes.notes.map((note) => [note.number, note.label, note.text])).toEqual([
      [1, "fx", "At constant\nexchange rates."],
      [2, "ops", "Operations only."],
      [3, "a", "Two large accounts."],
    ]);
    const prose = canvasDocumentProse(definition.blocks);
    const body = definition.blocks[0]?.kind === "rich-text" ? definition.blocks[0].text : "";
    expect(canvasPlainProse("one", body, prose)).toBe("Growth held.[1] Costs fell.[2]");
    expect(canvasResolvedProse("one", body, prose)).toBe(
      "Growth held.[1](#footnote-1) Costs fell.[2](#footnote-2)",
    );
  });

  it("keeps a call with no note as written and reports it", () => {
    const definition = documentOf([text("one", "A claim.[^nowhere]")]);
    expect(canvasDocumentFootnotes(definition.blocks).missing).toEqual([
      { blockId: "one", label: "nowhere" },
    ]);
    expect(canvasDocumentChecks(definition)).toContainEqual({
      kind: "footnote-missing",
      blockId: "one",
      label: "nowhere",
    });
  });

  it("lists a note no text calls after the cited ones, so nothing written disappears", () => {
    const definition = documentOf([text("one", "Body.[^b]\n\n[^a]: Uncited.\n[^b]: Cited.")]);
    expect(canvasDocumentFootnotes(definition.blocks).notes.map((note) => note.label)).toEqual([
      "b",
      "a",
    ]);
  });
});

describe("contents and outline", () => {
  it("lists headings in reading order and shows contents only when asked and there are two", () => {
    const one = documentOf([heading("h1", 2, "Summary")], { contents: true });
    const two = documentOf([heading("h1", 2, "Summary"), heading("h2", 3, "Detail")], {
      contents: true,
    });
    expect(canvasDocumentOutline(two.blocks).map((entry) => entry.text)).toEqual([
      "Summary",
      "Detail",
    ]);
    expect(canvasDocumentShowsContents(one)).toBe(false);
    expect(canvasDocumentShowsContents(two)).toBe(true);
    expect(
      canvasDocumentShowsContents(documentOf([heading("a", 2, "A"), heading("b", 2, "B")])),
    ).toBe(false);
  });
});

describe("document checks", () => {
  it("warns about a skipped heading level, a long paragraph, a wide table, and an image without a description", () => {
    const long = Array.from({ length: 160 }, (_word, index) => `word${String(index)}`).join(" ");
    const definition = documentOf([
      heading("h2", 2, "Summary"),
      heading("h4", 4, "Too deep"),
      text("long", long),
      text("alt", "![](https://example.com/a.png) and ![photo.png](https://example.com/b.png)"),
      table(
        "wide",
        undefined,
        Array.from({ length: 12 }, () => "A fairly long value in a cell"),
      ),
      {
        blockId: "pic",
        schemaVersion: v,
        kind: "image",
        generatedImageId: "66666666-6666-4666-8666-666666666666",
        alt: "image",
      },
    ]);
    const kinds = canvasDocumentChecks(definition).map((check) => [check.kind, check.blockId]);
    expect(kinds).toEqual([
      ["heading-level-skipped", "h4"],
      ["paragraph-too-long", "long"],
      ["image-without-alt", "alt"],
      ["image-without-alt", "alt"],
      ["table-too-wide", "wide"],
      ["image-without-alt", "pic"],
    ]);
  });

  it("measures a table against the page a page setup names", () => {
    // Three columns of 26 characters measure 618px: inside A4's narrow
    // margins (702px), past its wide ones (582px).
    const blocks = [
      table(
        "t",
        undefined,
        Array.from({ length: 3 }, () => "A value of moderate length"),
      ),
    ];
    const a4Narrow = canvasDocumentChecks(
      documentOf(blocks, { page: { size: "a4", margins: "narrow" } }),
    );
    const a4Wide = canvasDocumentChecks(
      documentOf(blocks, { page: { size: "a4", margins: "wide" } }),
    );
    expect(a4Narrow).toEqual([]);
    expect(a4Wide.map((check) => check.kind)).toEqual(["table-too-wide"]);
  });

  it("says nothing about a clean document", () => {
    const definition = documentOf([
      heading("h2", 2, "Summary"),
      text(
        "p",
        "A short paragraph with ![a chart of signups by quarter](https://example.com/c.png).",
      ),
      heading("h3", 3, "Detail"),
    ]);
    expect(canvasDocumentChecks(definition)).toEqual([]);
  });
});

describe("the printed page", () => {
  it("writes the paper, margins, running text and page numbers as page rules", () => {
    const css = canvasPrintPageCss({
      page: {
        size: "letter",
        margins: "wide",
        cover: true,
        header: "Board pack",
        footer: "Internal",
        pageNumbers: true,
      },
    });
    expect(css).toContain("@page { size: Letter; margin: 28mm;");
    expect(css).toContain('@top-center { content: "Board pack";');
    expect(css).toContain('@bottom-left { content: "Internal";');
    expect(css).toContain('@bottom-right { content: counter(page) " / " counter(pages);');
    expect(css).toContain("@page :first { @top-center { content: none; }");
    expect(canvasPrintPageCss(undefined)).toBe("");
    expect(canvasPrintPageCss({ subtitle: "No page" })).toBe("");
  });

  it("escapes running text so it can never close the style or start a rule", () => {
    const quoted = canvasCssString('a"b\\c</style>{x}@import;');
    expect(quoted).not.toContain("</style>");
    expect(quoted).not.toMatch(/[{};@<>]/u);
    expect(quoted).toBe('"a\\"b\\\\c\\3c /style\\3e \\7b x\\7d \\40 import\\3b "');
  });

  it("gives the width a page's text runs in", () => {
    expect(canvasPageContentWidthPx({ size: "a4", margins: "narrow" })).toBe(702);
    expect(canvasPageContentWidthPx({ size: "a4" })).toBe(642);
    expect(canvasPageContentWidthPx({ size: "letter", margins: "wide" })).toBe(604);
  });

  it("writes a date in the reader's long form", () => {
    expect(canvasDocumentDateLabel("2026-10-04")).toBe("4 October 2026");
    expect(canvasDocumentDateLabel("2026-10-04", "en-US")).toBe("October 4, 2026");
  });
});

describe("code", () => {
  it("names a diff's language from the file in its hunk header", () => {
    expect(canvasDiffLanguage("@@ -1,3 +1,4 @@ src/app.ts")).toBe("ts");
    expect(canvasDiffLanguage("--- a/README.md")).toBe("md");
    expect(canvasDiffLanguage("@@ -1 +1 @@")).toBeUndefined();
  });

  it("splits pseudocode into keywords, comments, strings, numbers, and text", () => {
    const runs = canvasPseudocodeRuns('if total > 10 then\n  return "done" // finished');
    expect(runs.filter((run) => run.kind !== "text")).toEqual([
      { kind: "keyword", text: "if" },
      { kind: "number", text: "10" },
      { kind: "keyword", text: "then" },
      { kind: "keyword", text: "return" },
      { kind: "string", text: '"done"' },
      { kind: "comment", text: "// finished" },
    ]);
    expect(runs.map((run) => run.text).join("")).toBe(
      'if total > 10 then\n  return "done" // finished',
    );
  });

  it("reads quotes, escapes, numbers, and words as before, and an unpartnered quote as text", () => {
    const code = `say 'it\\'s' then "a \\"b\\"" 1.5 x2 12ab 3.4.5 "open`;
    const runs = canvasPseudocodeRuns(code);
    expect(runs.filter((run) => run.kind !== "text")).toEqual([
      { kind: "string", text: "'it\\'s'" },
      { kind: "keyword", text: "then" },
      { kind: "string", text: '"a \\"b\\""' },
      { kind: "number", text: "1.5" },
      { kind: "number", text: "3.4" },
      { kind: "number", text: "5" },
    ]);
    expect(runs.map((run) => run.text).join("")).toBe(code);
  });

  it("reads a long run of escaped quotes in time that grows with its length", () => {
    for (const quote of ['"', "'"]) {
      const code = `${quote}${`\\${quote}`.repeat(100_000)}`;
      const started = performance.now();
      const runs = canvasPseudocodeRuns(code);
      expect(performance.now() - started).toBeLessThan(500);
      expect(runs.map((run) => run.text).join("")).toBe(code);
      expect(runs.some((run) => run.kind === "string")).toBe(false);
    }
  });
});

describe("code spans", () => {
  it("reads a link's text as the words after its last open bracket, as Markdown does", () => {
    expect(canvasCrossReferences("see [a [b](#block-x)")).toEqual([
      { start: 7, end: 20, text: "b", blockId: "x" },
    ]);
  });

  it("reads a reference outside code and never one inside a span of any length", () => {
    const text =
      "`[a](#block-x)` ``a`[b](#block-y)`` ``` [c](#block-z) and [d](#block-w) `[e](#block-v)`";
    expect(canvasCrossReferences(text).map((reference) => reference.blockId)).toEqual(["z", "w"]);
  });

  it("masks long runs of backticks in time that grows with their length", () => {
    for (const text of [
      "`".repeat(200_000),
      "`_".repeat(100_000),
      `\`${"_`".repeat(100_000)}`,
      "[".repeat(200_000),
      "[a".repeat(100_000),
    ]) {
      // Words lead, so a run of backticks is never a line's code fence, which
      // would hold the rest of the text as code.
      const started = performance.now();
      expect(canvasCrossReferences(`see ${text} [x](#block-x)`)).toHaveLength(1);
      expect(performance.now() - started).toBeLessThan(500);
    }
  });
});

describe("inline references", () => {
  const id = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";

  it("reads what an octant: link names, and writes the link back", () => {
    expect(canvasInlineReference(`octant:canvas/${id}`)).toEqual({ kind: "canvas", id });
    expect(canvasInlineReference(`octant:thread/${id}`)).toEqual({ kind: "thread", id });
    expect(canvasInlineReference(`octant:space/${id}`)).toBeUndefined();
    expect(canvasInlineReferenceHref({ kind: "thread", id })).toBe(`octant:thread/${id}`);
  });

  it("reads a Project file's path from its address, and writes every segment escaped", () => {
    const path = "docs/Q3 (final)/report*.pdf";
    const href = canvasInlineReferenceHref({ kind: "file", path });
    expect(href).toBe("octant:file/docs/Q3%20%28final%29/report%2A.pdf");
    expect(canvasInlineReference(href)).toEqual({ kind: "file", path });
    expect(canvasFileReferenceName(path)).toBe("report*.pdf");
    expect(canvasInlineReference("octant:file/README.md")).toEqual({
      kind: "file",
      path: "README.md",
    });
  });

  it("refuses a file path that climbs, starts at the root, or hides a separator", () => {
    for (const href of [
      "octant:file/../secrets.txt",
      "octant:file/docs/./a.md",
      "octant:file//etc/passwd",
      "octant:file/docs/",
      "octant:file/a%2Fb",
      "octant:file/a%5Cb",
      "octant:file/a%00b",
      "octant:file/a%E0%A4%A",
      "octant:file/a b",
      `octant:file/${"a".repeat(1_025)}`,
    ]) {
      expect(canvasInlineReference(href)).toBeUndefined();
    }
  });

  it("writes each reference as its name alone, and leaves code and other links", () => {
    const text = [
      `See [the **plan**](octant:canvas/${id}) and [the review](octant:thread/${id} "Review") in [notes.md](octant:file/docs/notes.md).`,
      `\`[kept](octant:canvas/${id})\` and [the site](https://example.com).`,
    ].join("\n");
    expect(canvasPlainInlineReferences(text)).toBe(
      [
        "See the **plan** and the review in notes.md.",
        `\`[kept](octant:canvas/${id})\` and [the site](https://example.com).`,
      ].join("\n"),
    );
  });

  it("reads a link's title, and a link that opens inside an address no ) closes", () => {
    const text = [
      `[a](octant:x [b](octant:canvas/${id}) and [c](octant:canvas/${id} "Its title" ).`,
      `[d](octant:canvas/${id} "never closed) [e](octant:canvas/${id}) [f](octant:canvas/${id}`,
    ].join("\n");
    expect(canvasPlainInlineReferences(text)).toBe(
      [
        "[a](octant:x b and c.",
        `[d](octant:canvas/${id} "never closed) e [f](octant:canvas/${id}`,
      ].join("\n"),
    );
  });

  it("reads many links and addresses, closed or not, in time that grows with their length", () => {
    const units = [
      "[](octant:",
      "<octant:",
      "](<octant:",
      "[](octant:x ",
      `[x](octant:canvas/${id} "`,
      `[a](octant:canvas/${id})`,
    ];
    for (const unit of units) {
      const long = unit.repeat(Math.ceil(200_000 / unit.length));
      const started = performance.now();
      canvasPlainInlineReferences(long);
      expect(performance.now() - started).toBeLessThan(500);
      // A block's text has no space at either end.
      const block = unit.repeat(Math.floor(32_000 / unit.length)).trim();
      const document = documentOf(
        ["a", "b", "c", "d"].map((blockId) => ({
          blockId,
          schemaVersion: v,
          kind: "rich-text",
          text: block,
        })),
      );
      const checked = performance.now();
      canvasMalformedInlineReferences(document.blocks);
      expect(performance.now() - checked).toBeLessThan(500);
    }
  });

  it("finds every octant: address that is not a Canvas or a thread named inline", () => {
    const document = documentOf([
      {
        blockId: "a",
        schemaVersion: v,
        kind: "rich-text",
        text: `[ok](octant:canvas/${id}) [bad](octant:file/x) <octant:thread/${id}>\n\n[^n]: octant: a note`,
      },
      {
        blockId: "b",
        schemaVersion: v,
        kind: "callout",
        tone: "info",
        text: `[d]: <octant:canvas/${id}>`,
      },
    ]);
    expect(canvasMalformedInlineReferences(document.blocks)).toEqual([
      { blockId: "a", href: "octant:file/x" },
      { blockId: "a", href: `octant:thread/${id}` },
      { blockId: "b", href: `octant:canvas/${id}` },
    ]);
    // A block that may name a Project file keeps a well-formed one.
    expect(canvasMalformedInlineReferences(document.blocks, (blockId) => blockId === "a")).toEqual([
      { blockId: "a", href: `octant:thread/${id}` },
      { blockId: "b", href: `octant:canvas/${id}` },
    ]);
  });

  it("writes references as names in plain prose, captions, and notes", () => {
    const document = documentOf([
      {
        blockId: "a",
        schemaVersion: v,
        kind: "rich-text",
        text: `As [the plan](octant:canvas/${id}) says.[^1]\n\n[^1]: See [the review](octant:thread/${id}).`,
      },
    ]);
    const prose = canvasDocumentProse(document.blocks);
    expect(canvasPlainProse("a", "As [the plan](octant:canvas/" + id + ") says.", prose)).toBe(
      "As the plan says.",
    );
    expect(canvasPlainReading(prose.footnotes.notes[0]?.text ?? "", prose)).toBe("See the review.");
  });
});
