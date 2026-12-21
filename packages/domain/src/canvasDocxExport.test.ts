import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import { buildCanvasDocx } from "./canvasDocxExport";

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
