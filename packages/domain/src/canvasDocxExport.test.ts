import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import { buildCanvasDocx, canvasDocxPreview } from "./canvasDocxExport";
import { parseCanvasSpreadsheetCsv } from "./canvasSpreadsheetIo";

function sampleDocument(blocks: ReadonlyArray<unknown>, document?: unknown) {
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Q3 Launch Plan",
    blocks,
    ...(document === undefined ? {} : { document }),
    sourceManifest: [],
    provenance: {
      hostId: "33333333-3333-4333-8333-333333333333",
      mode: "chat",
      projectId: null,
      threadId: "44444444-4444-4444-8444-444444444444",
      actor: {
        kind: "local-user",
        actorId: "00000000-0000-4000-8000-000000000002",
      },
      providerInstanceId: "55555555-5555-4555-8555-555555555555",
      modelId: "model-1",
      createdAt: "2026-11-28T12:00:00.000Z",
    },
  });
}

describe("buildCanvasDocx", () => {
  it("produces a valid OOXML ZIP archive with headings, inline formatting, tables, and escaped XML", () => {
    const bytes = buildCanvasDocx(
      sampleDocument([
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "heading",
          blockId: "h1",
          level: 1,
          text: "Summary & Risks <v1>",
        },
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          blockId: "p1",
          text: "Ship **fast** with *care*, `strict` types, and [docs](https://example.com/spec).\n- [x] Verify export\n- [ ] Announce",
        },
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "table",
          blockId: "t1",
          columns: [
            { id: "name", label: "Metric", type: "text" },
            { id: "value", label: "Value", type: "text" },
          ],
          rows: [{ id: "r1", cells: ["Latency", "42ms"] }],
        },
      ]),
    );

    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("[Content_Types].xml");
    expect(text).toContain("_rels/.rels");
    expect(text).toContain("word/_rels/document.xml.rels");
    expect(text).toContain("word/styles.xml");
    expect(text).toContain("word/document.xml");
    expect(text).toContain("Summary &amp; Risks &lt;v1&gt;");
    expect(text).toContain("<w:b/>");
    expect(text).toContain("<w:i/>");
    expect(text).toContain("Latency");
    expect(text).toContain("42ms");
  });

  it("reviews the outgoing Word runs, fields, links and table cells after filtering", () => {
    const schemaVersion = CANVAS_SCHEMA_VERSION;
    const chart = {
      schemaVersion,
      kind: "chart",
      chartType: "line",
      series: [
        {
          seriesId: "s",
          label: "Private series",
          points: [
            { x: 1, y: 2 },
            { x: 2, y: 3 },
          ],
        },
      ],
    };
    const source = sampleDocument(
      [
        { schemaVersion, kind: "heading", blockId: "one", level: 1, text: "North & South" },
        { schemaVersion, kind: "heading", blockId: "old", level: 2, text: "Discarded heading" },
        { schemaVersion, kind: "heading", blockId: "two", level: 2, text: "Costs" },
        {
          schemaVersion,
          kind: "rich-text",
          blockId: "secret",
          text: "Discarded text.[^old]\n\n[^old]: Discarded note.",
        },
        {
          schemaVersion,
          kind: "rich-text",
          blockId: "p",
          text: "- [x] **Review** [chart](#block-trend).[^n]\n[Report](https://example.org/a?x=1&b=2)\n/private/details.txt\n\n[^n]: See [source](https://example.org/n).",
        },
        { schemaVersion, kind: "rich-text", blockId: "notes", text: "[^extra]: Other note." },
        { ...chart, blockId: "trend", figure: { caption: "Price <trend>" } },
        { ...chart, blockId: "other", title: "Left behind" },
        {
          schemaVersion,
          kind: "metric",
          blockId: "metric",
          label: "Open orders",
          value: 2345,
          delta: 12,
          target: 3000,
          caption: "Since May",
        },
        {
          schemaVersion,
          kind: "metric",
          blockId: "share",
          label: "Paid on time",
          value: 0.925,
          format: "percent",
          delta: -0.01,
        },
        { schemaVersion, kind: "progress", blockId: "left", label: "Private bar", value: 0.4 },
        {
          schemaVersion,
          kind: "table",
          blockId: "t",
          figure: { caption: "Teams" },
          columns: [
            { id: "name", label: "Team", type: "text" },
            { id: "code", label: "Code", type: "text" },
          ],
          rows: [["Café", "sk-1234567890abcdefghijklmnop"]],
        },
      ],
      {
        subtitle: "Q3",
        contents: true,
        page: { size: "letter", header: "For review", footer: "/private/report.txt" },
      },
    );
    const definition = decodeCanvasDefinition({
      ...source,
      directions: [
        {
          directionId: "old",
          name: "Discarded idea",
          status: "discarded",
          origin: {
            versionId: "22222222-2222-4222-8222-222222222222",
            sequence: 1,
            blockId: "one",
          },
          blockIds: ["old", "secret"],
          createdAt: source.provenance.createdAt,
        },
      ],
    });
    const preview = canvasDocxPreview(definition);
    expect(preview.kind).toBe("ready");
    if (preview.kind !== "ready") return;
    expect(preview.text).toEqual(
      [
        "Header · For review",
        "Q3 Launch Plan",
        "Q3",
        "Contents",
        "North & South",
        "Costs",
        "North & South",
        "Costs",
        "☑ Review Figure 1.[1]",
        "Report (https://example.org/a?x=1&b=2)",
        "[redacted]",
        "Figure 1. Price <trend>",
        "Open orders: 2,345 · +12 · Goal 3,000 · Since May",
        "Paid on time: 92.5% · -1%",
        "Table 1. Teams",
        "Team | Code",
        "Café | [redacted]",
        "Notes",
        "2. Other note.",
        "[1] See source (https://example.org/n).",
        "Footer · [redacted]",
      ].join("\n"),
    );
    expect(preview.parts).toContainEqual({
      kind: "paragraph",
      style: "Title",
      text: "Q3 Launch Plan",
    });
    expect(preview.parts).toContainEqual({
      kind: "table",
      rows: [
        ["Team", "Code"],
        ["Café", "[redacted]"],
      ],
    });
    expect(preview.captionOnly).toEqual(["chart"]);
    expect(preview.omitted).toEqual(["chart", "progress"]);
    expect(preview.discarded).toBe(2);
    const bytes = buildCanvasDocx(definition);
    expect(preview.byteLength).toBe(bytes.byteLength);
    expect(preview.matches(bytes)).toBe(true);
    const changed = buildCanvasDocx({ ...definition, title: "Q4 Launch Plan" });
    expect(changed.byteLength).toBe(bytes.byteLength);
    expect(preview.matches(changed)).toBe(false);
    expect(new TextDecoder().decode(bytes)).not.toMatch(
      /Discarded|Private series|Left behind|Private bar|private\/|sk-1234567890/,
    );
  });

  it("checks the final reading across formatting and removes links belonging to redacted text", () => {
    const definition = {
      ...sampleDocument([
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          blockId: "p",
          text: "**/Users/alice/private/report.pdf**\n*sk-12**3456789012345678* [link](https://example.org/dropped)\n[Keep](https://example.org/kept)",
        },
      ]),
      title: "**/Users/alice/report.pdf**",
    };
    const preview = canvasDocxPreview(definition);
    expect(preview).toMatchObject({
      kind: "ready",
      fileName: "canvas.docx",
      text: "[redacted]\n[redacted]\n[redacted]\nKeep (https://example.org/kept)",
    });
    const file = new TextDecoder().decode(buildCanvasDocx(definition));
    expect(file).not.toMatch(/alice|sk-12|dropped/);
    expect(file).toContain("https://example.org/kept");
  });

  it.each(["Notes\f/Users/example/report.pdf", "sk-12345\u00006789012345"])(
    "redacts the title, file name and cells if text is unsafe before or after XML cleanup",
    (value) => {
      const definition = {
        ...sampleDocument([
          {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "table",
            blockId: "table",
            columns: [{ id: "name", label: "Name", type: "text" }],
            rows: [{ id: "r1", cells: [value] }],
          },
        ]),
        title: value,
      };
      expect(canvasDocxPreview(definition)).toMatchObject({
        kind: "ready",
        fileName: "canvas.docx",
        text: "[redacted]\nName\n[redacted]",
      });
      expect(new TextDecoder().decode(buildCanvasDocx(definition))).not.toMatch(
        /report\.pdf|sk-12345/,
      );
    },
  );

  it("matches the downloaded Word file when an imported cell ends inside an emoji", () => {
    const prefix = "x".repeat(511);
    const imported = parseCanvasSpreadsheetCsv(`Name\n${prefix}🚀\nLaunch 🚀`, {
      title: "Schedule",
      blockId: "schedule",
    });
    if (!imported.ok) throw new Error(imported.message);
    const stem = "a".repeat(79);
    const definition = { ...sampleDocument([imported.block]), title: `${stem}🚀` };
    const preview = canvasDocxPreview(definition);
    expect(preview.kind).toBe("ready");
    if (preview.kind !== "ready") return;
    expect(preview.matches(buildCanvasDocx(definition))).toBe(true);
    expect(preview.fileName).toBe(`${stem}\uFFFD.docx`);
    expect(preview.text).toContain(`${stem}🚀`);
    expect(preview.text).toContain(`${prefix}\uFFFD\nLaunch 🚀`);
  });

  it("refuses an oversized Word file instead of offering a truncated review", () => {
    const definition = sampleDocument(
      Array.from({ length: 48 }, (_, index) => ({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "code-excerpt",
        blockId: `snippet-${String(index)}`,
        language: "text",
        code: "&".repeat(32_768),
      })),
    );
    expect(canvasDocxPreview(definition)).toEqual({ kind: "too-large" });
  });

  it("writes a look's faces and colours into the styles, links, and tables", () => {
    const blocks = [
      {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "rich-text",
        blockId: "p1",
        text: "See [the plan](https://example.com/plan).",
      },
      {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "table",
        blockId: "t1",
        columns: [{ id: "name", label: "Metric", type: "text" }],
        rows: [{ id: "r1", cells: ["Latency"] }],
      },
    ];
    const plain = new TextDecoder().decode(buildCanvasDocx(sampleDocument(blocks)));
    expect(plain).toContain('w:color w:val="1D4ED8"');
    expect(plain).toContain('w:color="CBD5E1"');
    expect(plain).toContain('w:ascii="Courier New"');
    expect(plain).not.toContain("Fraunces");

    const worn = new TextDecoder().decode(
      buildCanvasDocx(sampleDocument(blocks), undefined, {
        headingFont: "Fraunces",
        bodyFont: "Plus Jakarta Sans",
        monoFont: "Geist Mono",
        heading: "1F1A14",
        text: "1F1A14",
        link: "9A3412",
        rule: "E2E8F0",
      }),
    );
    expect(worn).toContain(
      'w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:rFonts w:ascii="Fraunces"',
    );
    expect(worn).toContain('<w:rFonts w:ascii="Plus Jakarta Sans"');
    expect(worn).toContain('<w:rFonts w:ascii="Geist Mono"');
    expect(worn).toContain('<w:color w:val="1F1A14"/>');
    expect(worn).toContain('w:color w:val="9A3412"');
    expect(worn).not.toContain("1D4ED8");
    // A look's rule that matches one default colour replaces both, in one pass.
    expect(worn).toContain('<w:top w:val="single" w:sz="4" w:color="E2E8F0"/>');
    expect(worn).toContain('<w:insideH w:val="single" w:sz="4" w:color="E2E8F0"/>');
    expect(worn).not.toContain("CBD5E1");
  });

  it("redacts secret tokens and host file paths before writing OOXML XML", () => {
    const bytes = buildCanvasDocx(
      sampleDocument([
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          blockId: "p-secret",
          text: "Token sk-1234567890abcdefghijklmnop at /Users/alice/private/key.pem",
        },
      ]),
    );
    const text = new TextDecoder().decode(bytes);
    expect(text).not.toContain("sk-1234567890abcdefghijklmnop");
    expect(text).not.toContain("/Users/alice/private/key.pem");
    expect(text).toContain("[redacted]");
  });

  it("writes a finished document: header, contents field, numbered captions, Word footnotes, and the page", () => {
    const text = new TextDecoder().decode(
      buildCanvasDocx(
        sampleDocument(
          [
            {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "heading",
              blockId: "h1",
              level: 2,
              text: "Summary",
            },
            {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "rich-text",
              blockId: "p1",
              text: "Costs fell ([the table](#block-t1)).[^ops]\n\n[^ops]: Operations only.",
            },
            {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "heading",
              blockId: "h2",
              level: 3,
              text: "Detail",
            },
            {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "table",
              blockId: "t1",
              columns: [{ id: "team", label: "Team", type: "text" }],
              rows: [{ id: "r1", cells: ["Ops"] }],
              figure: { caption: "Costs by team" },
            },
          ],
          {
            subtitle: "What changed",
            byline: "Finance",
            date: "2026-10-04",
            status: { label: "Draft", tone: "info" },
            contents: true,
            page: {
              size: "letter",
              margins: "narrow",
              cover: true,
              header: "Board pack",
              pageNumbers: true,
            },
          },
        ),
      ),
    );
    expect(text).toContain('<w:pStyle w:val="Subtitle"/>');
    expect(text).toContain("Finance · 4 October 2026 · Draft");
    expect(text).toContain('<w:br w:type="page"/>');
    expect(text).toContain('TOC \\o "1-4" \\h \\z \\u');
    // The reference reads as the table's number, and the call is Word's own footnote.
    expect(text).toContain("Costs fell (Table 1).");
    expect(text).toContain('<w:footnoteReference w:id="1"/>');
    expect(text).toContain("word/footnotes.xml");
    expect(text).toContain("Operations only.");
    expect(text).not.toContain("[^ops]");
    expect(text).toContain('w:instr=" SEQ Table \\* ARABIC "');
    expect(text).toContain("<w:tblHeader/>");
    expect(text).toContain('<w:tblStyle w:val="CanvasTable"/>');
    // Letter paper inside narrow margins, a running header, page numbers, and no running text on the cover.
    expect(text).toContain('<w:pgSz w:w="12240" w:h="15840"/>');
    expect(text).toContain('w:top="680"');
    expect(text).toContain("<w:titlePg/>");
    expect(text).toContain("word/header1.xml");
    expect(text).toContain("Board pack");
    expect(text).toContain("NUMPAGES");
    expect(text).toContain(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml",
    );
  });

  it("writes a plain document as it always was, with no parts it does not need", () => {
    const text = new TextDecoder().decode(
      buildCanvasDocx(
        sampleDocument([
          {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "rich-text",
            blockId: "p1",
            text: "Plain.",
          },
        ]),
      ),
    );
    expect(text).toContain("<w:sectPr/>");
    expect(text).not.toContain("word/footnotes.xml");
    expect(text).not.toContain("word/header1.xml");
  });

  it("writes a Canvas or a thread named inline as its name", () => {
    const id = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
    const text = new TextDecoder().decode(
      buildCanvasDocx(
        sampleDocument([
          {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "rich-text",
            blockId: "p1",
            text: `As [the plan](octant:canvas/${id}) and [the review](octant:thread/${id}) say.`,
          },
        ]),
      ),
    );
    expect(text).toContain("As the plan and the review say.");
    expect(text).not.toContain("octant:");
  });

  it("writes a sheet's summaries under it as tables, ending with the row over every group", () => {
    const text = new TextDecoder().decode(
      buildCanvasDocx(
        sampleDocument([
          {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "spreadsheet",
            blockId: "costs",
            title: "Costs",
            sheets: [
              {
                sheetId: "plan",
                name: "Plan",
                columns: [
                  { id: "team", label: "Team", type: "text" },
                  { id: "cost", label: "Cost", type: "number" },
                ],
                rows: [
                  { id: "r1", cells: ["North", 120] },
                  { id: "r2", cells: ["South", 80] },
                  { id: "r3", cells: ["North", 60] },
                ],
                summaries: [
                  {
                    summaryId: "by-team",
                    groupBy: ["team"],
                    values: [{ columnId: "cost", total: "sum" }],
                  },
                ],
              },
            ],
          },
        ]),
      ),
    );
    const summary = text.slice(text.indexOf("Cost by Team"));
    expect(text.indexOf("Cost by Team")).toBeGreaterThan(text.indexOf(">Plan<"));
    expect(text).toContain('<w:pStyle w:val="Heading4"/>');
    for (const words of ["Total of Cost", "North", "180", "South", "All rows", "260"]) {
      expect(summary).toContain(`>${words}<`);
    }
  });
});
