import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION, decodeCanvasSpreadsheetBlock } from "@octant/contracts/canvas";
import { buildSupportBundleZip } from "./supportBundlePolicy";
import {
  buildCanvasSpreadsheetXlsx,
  parseCanvasSpreadsheetCsv,
  parseCanvasSpreadsheetXlsx,
  serializeCanvasSpreadsheetCsv,
} from "./canvasSpreadsheetIo";
import { spreadsheetCellDisplayValue } from "./canvasSpreadsheetFormula";

function sampleSpreadsheet() {
  return decodeCanvasSpreadsheetBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "budget",
    kind: "spreadsheet",
    title: "Budget",
    sheets: [
      {
        sheetId: "s1",
        name: "Plan",
        columns: [
          { id: "c1", label: "Item", type: "text" },
          { id: "c2", label: "Amount", type: "number" },
        ],
        rows: [
          { id: "r1", cells: ["Hosting", 120] },
          { id: "r2", cells: ["Domains", 30] },
          { id: "r3", cells: ["Total", { formula: "=SUM(B1:B2)" }] },
        ],
      },
    ],
  });
}

describe("canvasSpreadsheetIo", () => {
  it("round-trips CSV export and import while neutralizing formula-injection text and redacting secrets", () => {
    const base = sampleSpreadsheet();
    const baseSheet = base.sheets[0];
    if (baseSheet === undefined) throw new Error("expected base sheet");
    const block = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        {
          ...baseSheet,
          rows: [
            { id: "r1", cells: ["=CMD|calc", 10] },
            { id: "r2", cells: ["sk-1234567890abcdefghijklmnop", 20] },
            { id: "r3", cells: ["Total", { formula: "=SUM(B1:B2)" }] },
          ],
        },
      ],
    });
    const csv = serializeCanvasSpreadsheetCsv(block);
    expect(csv).toContain("'=CMD|calc");
    expect(csv).not.toContain("sk-1234567890abcdefghijklmnop");
    expect(csv).toContain("[redacted]");
    expect(csv).toContain("Total,30");

    const parsed = parseCanvasSpreadsheetCsv("Name,Score\nAlice,95\nBob,88\n", {
      blockId: "imp-1",
      title: "Scores",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.block.sheets[0]?.columns.map((c) => c.label)).toEqual(["Name", "Score"]);
    expect(parsed.block.sheets[0]?.rows[0]?.cells).toEqual(["Alice", 95]);
  });

  it("round-trips OOXML .xlsx export and import while preserving supported formulas", () => {
    const xlsx = buildCanvasSpreadsheetXlsx(sampleSpreadsheet());
    expect(xlsx[0]).toBe(0x50);
    expect(xlsx[1]).toBe(0x4b);

    const parsed = parseCanvasSpreadsheetXlsx(xlsx, {
      blockId: "reimported",
      title: "Budget Reimport",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.warnings).toEqual([]);
    const totalCell = parsed.block.sheets[0]?.rows[2]?.cells[1];
    expect(spreadsheetCellDisplayValue(totalCell)).toBe(150);
  });

  it("degrades unsupported Excel functions to cached values with a structured warning and rejects XXE XML", () => {
    const fixedDate = new Date("2026-01-01T00:00:00.000Z");
    const workbookWithUnsupported = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents:
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Calc" sheetId="1" r:id="rId1"/></sheets></workbook>',
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents:
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Val</t></is></c></row><row r="2"><c r="A2"><f>WEBSERVICE("https://example.com")</f><v>99</v></c></row></sheetData></worksheet>',
        },
      ],
      fixedDate,
    );
    const degraded = parseCanvasSpreadsheetXlsx(workbookWithUnsupported, {
      blockId: "degraded",
      title: "Degraded",
    });
    expect(degraded.ok).toBe(true);
    if (!degraded.ok) return;
    expect(degraded.warnings.length).toBe(1);
    expect(degraded.warnings[0]).toContain("WEBSERVICE");
    expect(degraded.block.sheets[0]?.rows[0]?.cells[0]).toBe(99);

    const xxeZip = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents: '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><workbook/>',
        },
      ],
      fixedDate,
    );
    const refused = parseCanvasSpreadsheetXlsx(xxeZip, { blockId: "xxe", title: "XXE" });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.message).toContain("DOCTYPE");
  });
});
