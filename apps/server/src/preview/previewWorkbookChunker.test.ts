import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decodePreviewChunkId,
  decodePreviewTargetId,
  type PreviewChunkId,
  type PreviewTargetId,
} from "@octant/contracts/previews";
import { computePreviewSourceVersion } from "./previewSourceVersion";
import {
  computeWorkbookBounds,
  parseWorkbook,
  produceWorkbookChunks,
  DEFAULT_WORKBOOK_BUDGET,
} from "./previewWorkbookChunker";
import { writeWorkZip } from "../work/workZipPort";
import { buildReviewWorkbookFixture, buildXlsxFixture } from "./previewTestFixtures";

const root = mkdtempSync(join(tmpdir(), "preview-workbook-"));
const filePath = join(root, "sheet.xlsx");
const targetId = decodePreviewTargetId("11111111-1111-4111-8111-111111111111") as PreviewTargetId;
const chunkId = decodePreviewChunkId("22222222-2222-4222-8222-222222222222") as PreviewChunkId;

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function versionOfFile() {
  const v = computePreviewSourceVersion(filePath);
  if (!v.ok) throw new Error("source version unavailable");
  return v.sourceVersion;
}

describe("parseWorkbook", () => {
  it("decodes inline-string cells into a worksheet grid", () => {
    const bytes = buildXlsxFixture([
      ["name", "age"],
      ["Ada", "36"],
    ]);
    const parsed = parseWorkbook(bytes, {
      maxRows: 100,
      maxColumns: 100,
      maxWorksheets: 16,
    });
    expect(parsed).toBeDefined();
    expect(parsed?.worksheets).toHaveLength(1);
    expect(parsed?.worksheets[0]?.name).toBe("Sheet1");
    expect(parsed?.worksheets[0]?.rows).toEqual([
      ["name", "age"],
      ["Ada", "36"],
    ]);
  });

  it("preserves shared strings and a sheet with no cells", () => {
    expect(
      parseWorkbook(
        buildXlsxFixture(
          [
            ["007", "A & B"],
            ["A & B", "007"],
          ],
          { sharedStrings: true },
        ),
        DEFAULT_WORKBOOK_BUDGET,
      )?.worksheets[0]?.rows,
    ).toEqual([
      ["007", "A & B"],
      ["A & B", "007"],
    ]);
    const bytes = buildXlsxFixture([]);
    expect(computeWorkbookBounds(bytes)).toEqual({ worksheets: 1 });
    writeFileSync(filePath, bytes);
    expect([
      ...produceWorkbookChunks({
        filePath,
        chunkId,
        targetId,
        sourceVersion: versionOfFile(),
        budget: DEFAULT_WORKBOOK_BUDGET,
      }),
    ]).toMatchObject([{ payload: { worksheetName: "Sheet1", rows: [] }, isFinal: true }]);
  });

  it("returns undefined for a malformed ZIP container", () => {
    const parsed = parseWorkbook(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]), {
      maxRows: 100,
      maxColumns: 100,
      maxWorksheets: 16,
    });
    expect(parsed).toBeUndefined();
  });
});

describe("computeWorkbookBounds", () => {
  it("reports worksheet, row, and column counts", () => {
    const bytes = buildXlsxFixture([
      ["a", "b", "c"],
      ["1", "2"],
    ]);
    const bounds = computeWorkbookBounds(bytes);
    expect(bounds.worksheets).toBe(1);
    expect(bounds.rows).toBe(2);
    expect(bounds.columns).toBe(3);
  });

  it("returns empty bounds for a malformed container", () => {
    const bounds = computeWorkbookBounds(Buffer.from("not a zip"));
    expect(bounds).toEqual({});
  });
});

describe("produceWorkbookChunks", () => {
  it("emits one chunk per row window with worksheet index and name", () => {
    const rows: string[][] = [];
    rows.push(["h1", "h2"]);
    for (let i = 0; i < 3; i += 1) rows.push([`r${i}a`, `r${i}b`]);
    writeFileSync(filePath, buildXlsxFixture(rows));
    const chunks = [
      ...produceWorkbookChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: { ...DEFAULT_WORKBOOK_BUDGET, maxRowsPerChunk: 2 },
      }),
    ];
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.descriptor).toMatchObject({
      kind: "workbook",
      worksheet: 1,
      startRow: 1,
      endRow: 2,
    });
    expect(chunks[0]?.payload).toMatchObject({ kind: "workbook", worksheetName: "Sheet1" });
    expect(chunks[0]?.isFinal).toBe(false);
    expect(chunks.at(-1)?.isFinal).toBe(true);
  });

  it("preserves sparse coordinates, cached zero and false, missing results and errors in their own windows", () => {
    writeFileSync(filePath, buildReviewWorkbookFixture());
    const chunks = [
      ...produceWorkbookChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: { ...DEFAULT_WORKBOOK_BUDGET, maxRowsPerChunk: 2 },
        includeCellDetails: true,
      }),
    ];
    expect(chunks).toHaveLength(5);
    expect(chunks[1]?.payload).toEqual({
      kind: "workbook",
      worksheetName: "Checks & totals",
      rows: [
        ["Review results", 42],
        ["Cached", 0],
      ],
      cellDetails: [{ row: 2, column: 2, formula: "B1-42", result: "cached" }],
    });
    expect(chunks[2]?.descriptor).toMatchObject({
      worksheet: 2,
      startRow: 3,
      endRow: 4,
      startColumn: 1,
      endColumn: 2,
    });
    expect(chunks[2]?.payload).toMatchObject({
      rows: [
        ["Missing", ""],
        ["Error", "#DIV/0!"],
      ],
      cellDetails: [
        { row: 3, column: 2, formula: "SUM(B1:B2)", result: "missing" },
        { row: 4, column: 2, formula: "B1/B2", result: "error" },
      ],
    });
    expect(chunks[3]?.payload).toMatchObject({ rows: [[], []] });
    expect(chunks[4]?.payload).toMatchObject({
      cellDetails: [
        { row: 7, column: 2, formula: "B1<0", result: "cached" },
        { row: 7, column: 4, result: "error" },
        { row: 8, column: 2, formula: 'TEXT(B1,"000")', result: "cached" },
        { row: 8, column: 27, formula: null, result: "cached" },
      ],
    });
    const last = chunks[4]?.payload;
    expect(last?.kind === "workbook" && last.rows[0]).toEqual(["", false, "", "#N/A"]);
    expect(last?.kind === "workbook" && last.rows[1]?.[1]).toBe("042");
    expect(chunks[4]?.descriptor).toMatchObject({ endColumn: 27 });
    expect(chunks[4]?.isFinal).toBe(true);
  });

  it("charges formula text to the render budget and never cuts through a row", () => {
    writeFileSync(filePath, buildReviewWorkbookFixture());
    const chunks = [
      ...produceWorkbookChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: { ...DEFAULT_WORKBOOK_BUDGET, maxRenderBytes: 45 },
        includeCellDetails: true,
      }),
    ];
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.descriptor).toMatchObject({ startRow: 1, endRow: 1 });
    expect(chunks[0]?.payload).not.toHaveProperty("cellDetails");
  });

  it("distinguishes cached empty text from absent values with omitted row and cell indices", () => {
    const body = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
      <row><c r="B3" t="str"><f>IF(A1,"ok","")</f><v/></c><c t="str"><f>IF(A1,"ok","")</f></c></row>
      <row><c><v>0.25E2</v></c><c><v>12345678901234567890</v></c></row>
      </sheetData></worksheet>`;
    const sheet = parseWorkbook(
      writeWorkZip([{ name: "xl/worksheets/sheet1.xml", data: Buffer.from(body) }]),
      DEFAULT_WORKBOOK_BUDGET,
    )?.worksheets[0];
    expect(sheet?.rows).toEqual([[], [], ["", "", ""], [25, "12345678901234567890"]]);
    expect(sheet?.details.get(3)).toMatchObject([
      { column: 2, result: "cached" },
      { column: 3, result: "missing" },
    ]);
  });

  it("refuses declarations and mismatched tags without trying to repair the grid", () => {
    const start = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
    for (const body of [
      "<!DOCTYPE worksheet>" + start + "</worksheet>",
      start + "<sheetData></worksheet>",
      "<worksheet xmlns='urn:other'/>",
      start + "<row>".repeat(128) + "</row>".repeat(128) + "</worksheet>",
    ]) {
      const bytes = writeWorkZip([{ name: "xl/worksheets/sheet1.xml", data: Buffer.from(body) }]);
      expect(parseWorkbook(bytes, DEFAULT_WORKBOOK_BUDGET)).toBeUndefined();
    }
  });

  it("yields nothing for a malformed workbook", () => {
    writeFileSync(filePath, Buffer.from("not a zip"));
    const chunks = [
      ...produceWorkbookChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: DEFAULT_WORKBOOK_BUDGET,
      }),
    ];
    expect(chunks).toHaveLength(0);
  });
});
