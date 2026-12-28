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
import { MAX_PREVIEW_CHUNK_TEXT_BYTES } from "./previewFormatBudget";
import {
  computeWorkbookBounds,
  parseWorkbook,
  produceWorkbookChunks,
  DEFAULT_WORKBOOK_BUDGET,
} from "./previewWorkbookChunker";
import { writeWorkZip } from "../folder/workZipPort";
import {
  buildStyledWorkbookFixture,
  buildReviewWorkbookFixture,
  buildXlsxFixture,
} from "./previewTestFixtures";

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

describe("local worksheet panes", () => {
  const frozen = '<pane state="frozen" ySplit="1"/>';
  const view = (pane: string) =>
    '<sheetViews><sheetView workbookViewId="0">' + pane + "</sheetView></sheetViews>";
  function chunks(views: string, maxRenderBytes = 4096, includeCellDetails = true) {
    writeFileSync(
      filePath,
      buildXlsxFixture(
        [
          ["A", "B"],
          ["1", "2"],
          ["3", "4"],
        ],
        { views },
      ),
    );
    return [
      ...produceWorkbookChunks({
        filePath,
        chunkId,
        targetId,
        sourceVersion: versionOfFile(),
        includeCellDetails,
        budget: { ...DEFAULT_WORKBOOK_BUDGET, maxRowsPerChunk: 1, maxRenderBytes },
      }),
    ].map((chunk) => chunk.payload);
  }

  it.each([
    [frozen, { rows: 1, columns: 0 }],
    ['<pane state="frozenSplit" xSplit="1.0"/>', { rows: 0, columns: 1 }],
    [
      '<s:pane xmlns:s="http://purl.oclc.org/ooxml/spreadsheetml/main" state="frozen" xSplit="1" ySplit="2" topLeftCell="G89"/>',
      { rows: 2, columns: 1 },
    ],
  ] as const)("keeps only the counts on the first local window for %s", (xml, frozenPane) => {
    const local = chunks(view(xml));
    expect(local[0]).toEqual({
      kind: "workbook",
      worksheetName: "Sheet1",
      sheetId: 1,
      rows: [["A", "B"]],
      frozenPane,
    });
    expect(local).toHaveLength(3);
    for (const payload of [...local.slice(1), ...chunks(view(xml), 4096, false)]) {
      expect(payload).not.toHaveProperty("frozenPane");
      expect(payload).not.toHaveProperty("sheetId");
    }
  });

  it("keeps cells when optional pane data cannot fit and counts it toward the total when it can", () => {
    expect(chunks(view(frozen), 4)).toEqual([
      { kind: "workbook", worksheetName: "Sheet1", sheetId: 1, rows: [["A", "B"]] },
    ]);
    const size = Buffer.byteLength(JSON.stringify({ frozenPane: { rows: 1, columns: 0 } }));
    const limited = chunks(view(frozen), size + 4);
    expect(limited).toHaveLength(1);
    expect(limited[0]).toHaveProperty("frozenPane");
  });

  it("keeps the grid but marks ambiguous, out-of-range and non-frozen views unsupported", () => {
    for (const views of [
      view(frozen + frozen),
      view(frozen + '</sheetView><sheetView workbookViewId="1">'),
      view(frozen).replace('workbookViewId="0"', 'rightToLeft="1"'),
      view('<pane xSplit="1" state="split"/>'),
      view('<pane ySplit="1"/>'),
      view('<pane state="frozen" topLeftCell="B2"/>'),
      ...["-1", "0.75", "1.00000000000000001", "Infinity", "0x1", "1e1000", "3", "1001", ""].map(
        (value) => view('<pane state="frozen" ySplit="1" xSplit="' + value + '"/>'),
      ),
    ]) {
      expect(chunks(views)[0], views).toMatchObject({
        rows: [["A", "B"]],
        frozenPane: "unsupported",
      });
    }
  });

  it("ignores lookalikes outside the sheet's own view", () => {
    for (const views of [
      frozen,
      view('<pane xmlns="urn:other" state="frozen" xSplit="1"/>'),
      "<extLst>" + view(frozen) + "</extLst>",
      "<customSheetViews><customSheetView>" + frozen + "</customSheetView></customSheetViews>",
    ]) {
      expect(chunks(views)[0]).not.toHaveProperty("frozenPane");
    }
  });
});

describe("local workbook merges", () => {
  const range = { startRow: 1, startColumn: 1, endRow: 2, endColumn: 2 };
  const valid =
    '<mergeCells count="1"><s:mergeCell xmlns:s="http://purl.oclc.org/ooxml/spreadsheetml/main" ref="A1:B2"/></mergeCells>';
  const grid = [["Budget"], [], ["Cost", "Revenue"]];
  function chunks(merges: string, maxRenderBytes = 4096, includeCellDetails = true) {
    writeFileSync(filePath, buildXlsxFixture(grid, { merges }));
    return [
      ...produceWorkbookChunks({
        filePath,
        chunkId,
        targetId,
        sourceVersion: versionOfFile(),
        includeCellDetails,
        budget: { ...DEFAULT_WORKBOOK_BUDGET, maxRowsPerChunk: 1, maxRenderBytes },
      }),
    ].map((chunk) => chunk.payload);
  }

  it("preserves sparse rows and sends only the first local window the normalized range", () => {
    const local = chunks(valid);
    expect(local).toMatchObject([
      { rows: [["Budget"]], mergedCells: [range] },
      { rows: [[]] },
      { rows: [["Cost", "Revenue"]] },
    ]);
    expect(computeWorkbookBounds(buildXlsxFixture(grid, { merges: valid }))).toEqual({
      worksheets: 1,
      rows: 3,
      columns: 2,
    });
    for (const payload of [...local.slice(1), ...chunks(valid, 4096, false)]) {
      expect(payload).not.toHaveProperty("mergedCells");
    }
  });

  it("spends only the bytes left after every window on a range or its warning", () => {
    const dataBytes = 7 + 5 + 8; // Budget, Cost and Revenue.
    const bytes = Buffer.byteLength(JSON.stringify({ mergedCells: [range] }));
    const full = chunks(valid, dataBytes + bytes);
    expect(full).toHaveLength(3);
    expect(full[0]).toHaveProperty("mergedCells", [range]);
    const warning = chunks(valid, dataBytes + bytes - 1);
    expect(warning).toHaveLength(3);
    expect(warning[0]).toHaveProperty("mergedCells", "unsupported");
    expect(chunks(valid, dataBytes)).toEqual(chunks("", dataBytes));
  });

  it("keeps row 8192 when a merge spanning the final two rows would exceed 4 MiB", () => {
    // Each row costs 512 bytes except the last, which leaves 32 for a warning.
    const rows = Array.from({ length: 8191 }, () => ["x".repeat(511)]);
    rows.push(["", "y".repeat(478)]);
    writeFileSync(
      filePath,
      buildXlsxFixture(rows, {
        sharedStrings: true,
        merges: '<mergeCells><mergeCell ref="A8191:A8192"/></mergeCells>',
      }),
    );
    const windows = [
      ...produceWorkbookChunks({
        filePath,
        chunkId,
        targetId,
        sourceVersion: versionOfFile(),
        includeCellDetails: true,
        budget: { ...DEFAULT_WORKBOOK_BUDGET, maxRenderBytes: 4 * 1024 * 1024 },
      }),
    ];
    expect(windows.at(-1)?.descriptor).toMatchObject({ endRow: 8192 });
    expect(windows.at(-1)?.isFinal).toBe(true);
    expect(windows[0]?.payload).toHaveProperty("mergedCells", "unsupported");
  });

  it("reserves later sheets' pane counts, formulas and formatted rows before any merge hints", () => {
    writeFileSync(filePath, buildXlsxFixture(grid, { merges: valid }));
    const sourceVersion = versionOfFile();
    const frozenPane = { rows: 1, columns: 0 };
    const formula = [{ row: 2, column: 1, formula: "1-1", result: "cached" as const }];
    const numericColumns = [2, [1]] as const;
    const cellBytes = 20 + 7 + 5; // First grid, Total plus its blank, and cached 0.00.
    const dataBytes =
      cellBytes +
      Buffer.byteLength(JSON.stringify([numericColumns])) +
      Buffer.byteLength(JSON.stringify(formula)) +
      Buffer.byteLength(JSON.stringify({ frozenPane }));
    const warningBytes = Buffer.byteLength(JSON.stringify({ mergedCells: "unsupported" }));
    for (const spare of [0, warningBytes - 1, warningBytes, 2 * warningBytes]) {
      const windows = [
        ...produceWorkbookChunks({
          filePath,
          chunkId,
          targetId,
          sourceVersion,
          includeCellDetails: true,
          parsed: {
            truncated: false,
            worksheets: [
              { name: "Budget", rows: grid, mergedCells: [range], details: new Map() },
              {
                name: "Sales",
                rows: [["Total", ""], ["0.00"]],
                numericColumns: new Map([[2, numericColumns]]),
                frozenPane,
                mergedCells: [{ ...range, endRow: 1 }],
                details: new Map([[2, formula]]),
              },
            ],
          },
          budget: { ...DEFAULT_WORKBOOK_BUDGET, maxRenderBytes: dataBytes + spare },
        }),
      ];
      expect(windows[1]?.payload).toMatchObject({
        frozenPane,
        rows: [["Total", ""], ["0.00"]],
        numericColumns: [numericColumns],
        cellDetails: formula,
      });
      for (const [index, { payload }] of windows.entries()) {
        if (spare < (index + 1) * warningBytes) expect(payload).not.toHaveProperty("mergedCells");
        else expect(payload).toHaveProperty("mergedCells", "unsupported");
      }
    }
  });

  it("ignores foreign and nested containers and never infers a merge from blanks", () => {
    for (const xml of [
      "",
      "<extLst>" + valid + "</extLst>",
      '<mergeCells xmlns="urn:other"><mergeCell ref="A1:B1"/></mergeCells>',
    ]) {
      expect(chunks(xml)[0]).not.toHaveProperty("mergedCells");
    }
  });

  it("charges pane counts and merged cells together at the chunk limit", () => {
    const frozenPane = { rows: 2, columns: 0 };
    const bytes =
      Buffer.byteLength(JSON.stringify({ frozenPane })) +
      Buffer.byteLength(JSON.stringify({ mergedCells: [range] }));
    const title = "a".repeat(MAX_PREVIEW_CHUNK_TEXT_BYTES - bytes);
    writeFileSync(
      filePath,
      buildXlsxFixture([[title], [], ["Cost", "Revenue"]], {
        views: '<sheetViews><sheetView><pane state="frozen" ySplit="2"/></sheetView></sheetViews>',
        merges: valid,
      }),
    );
    const [first] = produceWorkbookChunks({
      filePath,
      chunkId,
      targetId,
      sourceVersion: versionOfFile(),
      includeCellDetails: true,
      budget: { ...DEFAULT_WORKBOOK_BUDGET, maxRowsPerChunk: 1 },
    });
    expect(first?.payload).toMatchObject({
      frozenPane,
      mergedCells: "unsupported",
      rows: [[title]],
    });
  });

  it("keeps the ordinary cells for malformed, overlapping, out-of-grid or excessive ranges", () => {
    for (const xml of [
      ...[
        "",
        "A1",
        "A1:A1",
        "B2:A1",
        "A0:B1",
        "A1:B3",
        "A1:C1",
        "A1:A4",
        "A1:XFD1048576",
        "A1:B2 C4:D4",
        "Sheet!A1:B2",
      ].map((ref) => valid.replace("A1:B2", ref)),
      valid + valid,
      valid.replace('count="1"', 'count="2"'),
      "<mergeCells><mergeCell/></mergeCells>",
      '<mergeCells><mergeCell ref="A1:B2"/><mergeCell ref="B1:B2"/></mergeCells>',
      "<mergeCells>" + '<mergeCell ref="A1:B1"/>'.repeat(1025) + "</mergeCells>",
    ]) {
      expect(chunks(xml), xml.slice(0, 160)).toMatchObject([
        { rows: [["Budget"]], mergedCells: "unsupported" },
        { rows: [[]] },
        { rows: [["Cost", "Revenue"]] },
      ]);
    }
  });

  it("never hides a formula without a cached result, zero, false or an error", () => {
    for (const covered of [
      "<c><f>1+1</f></c>",
      "<c><v>0</v></c>",
      '<c t="b"><v>0</v></c>',
      '<c t="e"/>',
    ]) {
      const xml =
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row><c/>' +
        covered +
        '</row></sheetData><mergeCells><mergeCell ref="A1:B1"/></mergeCells></worksheet>';
      const bytes = writeWorkZip([
        { name: "xl/worksheets/sheet1.xml", data: new TextEncoder().encode(xml) },
      ]);
      expect(
        parseWorkbook(bytes, DEFAULT_WORKBOOK_BUDGET, "document")?.worksheets[0],
      ).toHaveProperty("mergedCells", "unsupported");
    }
  });
});

describe("local workbook number formats", () => {
  const styles = '<cellXfs><xf/><xf numFmtId="14"/><xf numFmtId="22"/></cellXfs>';
  const decimals = `<cellXfs><xf/><xf numFmtId="1"/><xf numFmtId="2"/>
    <xf numFmtId="3"/><xf numFmtId="4"/></cellXfs>`;
  const percentages = '<cellXfs><xf/><xf numFmtId="9"/><xf numFmtId="10"/></cellXfs>';
  function chunks(
    options: Parameters<typeof buildStyledWorkbookFixture>[0],
    maxRenderBytes = 4096,
  ) {
    writeFileSync(filePath, buildStyledWorkbookFixture(options));
    return [
      ...produceWorkbookChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: { ...DEFAULT_WORKBOOK_BUDGET, maxRowsPerChunk: 1, maxRenderBytes },
        includeCellDetails: true,
      }),
    ].map((chunk) => chunk.payload);
  }

  it.each([
    ["-0.0", "0", "0.00", "0", "0.00"],
    ["-4.999e-3", "0", "0.00", "0", "0.00"],
    ["-.005", "0", "-0.01", "0", "-0.01"],
    ["1.005", "1", "1.01", "1", "1.01"],
    ["+999.5", "1000", "999.50", "1,000", "999.50"],
    ["-1234.5", "-1235", "-1234.50", "-1,235", "-1,234.50"],
    ["999.499999999999999", "999", "999.50", "999", "999.50"],
    ["999.994999999999999", "1000", "999.99", "1,000", "999.99"],
    ["-999.995", "-1000", "-1000.00", "-1,000", "-1,000.00"],
    ["1.234567895E+6", "1234568", "1234567.90", "1,234,568", "1,234,567.90"],
  ])("rounds %s once at each built-in precision with and without grouping", (raw, ...expected) => {
    const cells = [1, 2, 3, 4].map((style) => `<c s="${style}"><v>${raw}</v></c>`).join("");
    const rows = `<row>${cells}</row>`;
    expect(
      chunks({ styles: decimals, rows, properties: '<workbookPr date1904="?"/>' })[0],
    ).toMatchObject({ rows: [expected], numericColumns: [[1, [1, 2, 3, 4]]] });
  });

  it("identifies formatted inputs and cached numbers apart from identical text across windows", () => {
    const rows = `<row><c s="4" t="str"><v>1,234.51</v></c></row>
      <row><c s="4"><v>1234.505</v></c><c s="4" t="inlineStr"><is><t>1,234.51</t></is></c>
      <c s="4"><f>A2</f><v>1234.505</v></c><c s="4"><f>A2</f></c>
      <c s="4"><v>1e600</v></c><c s="4" t="str"><f>A2</f><v>1,234.51</v></c></row>`;
    const local = chunks({ styles: decimals, rows });
    expect(local[0]).not.toHaveProperty("numericColumns");
    expect(local[1]).toMatchObject({
      rows: [
        ["1,234.51", "1,234.51", "1,234.51", "", "1e600 (number format unavailable)", "1,234.51"],
      ],
      numericColumns: [[2, [1, 3]]],
    });
  });

  it("keeps custom decimal patterns unformatted and flags ambiguous built-in overrides", () => {
    const custom = `<numFmts>
      <numFmt numFmtId="1" formatCode="0.00"/>
      <numFmt numFmtId="2" formatCode="0.00"/>
      <numFmt numFmtId="3" formatCode="yyyy"/>
      <numFmt numFmtId="164" formatCode="#,##0.00"/>
      </numFmts><cellXfs><xf/><xf numFmtId="1"/><xf numFmtId="2"/><xf numFmtId="3"/>
      <xf numFmtId="4" applyNumberFormat="false"/><xf numFmtId="164"/>
      <xf numFmtId="4" applyNumberFormat="?"/><xf numFmtId="+4"/></cellXfs>`;
    const cells = Array.from({ length: 9 }, (_, i) => `<c s="${i}"><v>1234.500</v></c>`);
    const unknown = "1234.500 (unknown format)";
    expect(chunks({ styles: custom, rows: `<row>${cells.join("")}</row>` })[0]).toMatchObject({
      rows: [[1234.5, unknown, unknown, unknown, "1,234.50", 1234.5, unknown, unknown, unknown]],
    });
  });

  it.each([
    ["0", "0%", "0.00%"],
    ["-0.0", "0%", "0.00%"],
    ["0E+9999999999999999999999999", "0%", "0.00%"],
    ["1", "100%", "100.00%"],
    ["+.125", "13%", "12.50%"],
    ["-.125", "-13%", "-12.50%"],
    ["0.145", "15%", "14.50%"],
    ["1.2345E-1", "12%", "12.35%"],
    ["-0.12345", "-12%", "-12.35%"],
    ["0.124999999999999999", "12%", "12.50%"],
    ["0.123449999999999999", "12%", "12.34%"],
    ["-4.99e-5", "0%", "0.00%"],
    ["-5e-5", "0%", "-0.01%"],
    ["9.9995e-1", "100%", "100.00%"],
    ["1.25E+1", "1250%", "1250.00%"],
  ])(
    "rounds the stored decimal %s once at each built-in percentage precision",
    (raw, whole, fixed) => {
      const rows = `<row><c s="1"><v>${raw}</v></c><c s="2" t="n"><v>${raw}</v></c></row>`;
      expect(
        chunks({ styles: percentages, rows, properties: '<workbookPr date1904="?"/>' })[0],
      ).toMatchObject({ rows: [[whole, fixed]] });
    },
  );

  it("formats only numeric inputs and cached numbers without calculating or changing other reads", () => {
    const rows = `<row><c><v>0.25</v></c><c s="1" t="str"><v>0.25</v></c>
      <c s="2" t="inlineStr"><is><t>0.25</t></is></c><c s="1" t="b"><v>1</v></c></row>
      <row><c s="2" r="B2"><f>1/2</f><v>0.25</v></c><c s="1"><f/><v>0</v></c>
      <c s="2"><f>A1</f></c><c s="1" t="e"><f>1/0</f><v>#DIV/0!</v></c></row>`;
    const options = { styles: percentages, rows };
    expect(chunks(options)).toMatchObject([
      { rows: [[0.25, "0.25", "0.25", true]] },
      {
        rows: [["", "25.00%", "0%", "", "#DIV/0!"]],
        cellDetails: [
          { column: 2, row: 2, formula: "1/2", result: "cached" },
          { column: 3, row: 2, formula: null, result: "cached" },
          { column: 4, row: 2, formula: "A1", result: "missing" },
          { column: 5, row: 2, formula: "1/0", result: "error" },
        ],
      },
    ]);
    expect(
      parseWorkbook(buildStyledWorkbookFixture(options), DEFAULT_WORKBOOK_BUDGET)?.worksheets[0]
        ?.rows[1],
    ).toEqual(["", 0.25, 0, "", "#DIV/0!"]);
  });

  it("keeps unsafe values visible and charges the full display against the budget", () => {
    for (const raw of [
      "NaN",
      "1,25",
      "1e500",
      "-1e-500",
      "3e-310",
      "9007199254740993",
      "1".padStart(129, "0"),
    ]) {
      const rows = `<row><c s="1"><v>${raw}</v></c></row>`;
      expect(chunks({ styles: percentages, rows })[0]).toMatchObject({
        rows: [[raw + " (percentage unavailable)"]],
      });
      expect(chunks({ styles: decimals, rows })[0]).toMatchObject({
        rows: [[raw + " (number format unavailable)"]],
      });
    }
    const rows = '<row><c s="2"><v>100</v></c></row>';
    const alignment = Buffer.byteLength(JSON.stringify([[1, [1]]]));
    expect(chunks({ styles: percentages, rows }, alignment + 9)).toEqual([]);
    expect(chunks({ styles: percentages, rows }, alignment + 10)[0]).toMatchObject({
      rows: [["10000.00%"]],
      numericColumns: [[1, [1]]],
    });
    const grouped = { styles: decimals, rows: '<row><c s="4"><v>9999.995</v></c></row>' };
    expect(chunks(grouped, alignment + 9)).toEqual([]);
    expect(chunks(grouped, alignment + 10)[0]).toMatchObject({
      rows: [["10,000.00"]],
      numericColumns: [[1, [1]]],
    });
  });

  it("does not infer percentage styles from custom codes, literals, overrides or invalid references", () => {
    const custom = `<numFmts>
      <numFmt numFmtId="9" formatCode="0.00"/>
      <numFmt numFmtId="164" formatCode="0%"/>
      <numFmt numFmtId="165" formatCode="[Red]0.0%;0"/>
      <numFmt numFmtId="166" formatCode="0\\%"/>
      <numFmt numFmtId="167" formatCode="0&quot;%&quot;"/>
      </numFmts><cellXfs><xf/><xf numFmtId="9"/><xf numFmtId="164"/><xf numFmtId="165"/>
      <xf numFmtId="166"/><xf numFmtId="167"/><xf numFmtId="10" applyNumberFormat="?"/>
      <xf numFmtId="10" applyNumberFormat="0"/></cellXfs>`;
    const rows =
      "<row>" +
      Array.from({ length: 9 }, (_, i) => `<c s="${i}"><v>.50</v></c>`).join("") +
      "</row>";
    const unknown = ".50 (unknown format)";
    expect(chunks({ styles: custom, rows })[0]).toMatchObject({
      rows: [[0.5, unknown, unknown, unknown, 0.5, 0.5, unknown, "50.00%", unknown]],
    });
  });

  it("keeps the original decimal when an ambiguous style list could change the format or its index", () => {
    const rows = '<row><c s="1"><v>0.250</v></c></row>';
    for (const ambiguous of [
      "<numFmts/><numFmts/>" + percentages,
      '<numFmts><numFmt numFmtId=" 9 " formatCode="0.00"/></numFmts>' + percentages,
      '<numFmts><numFmt numFmtId="+9" formatCode="0.00"/></numFmts>' + percentages,
      percentages + percentages,
      '<cellXfs><xf/><other:xf xmlns:other="urn:other"/><xf numFmtId="9"/></cellXfs>',
    ]) {
      expect(chunks({ styles: ambiguous, rows })[0]).toMatchObject({
        rows: [["0.250 (unknown format)"]],
      });
    }
  });

  it.each([
    ["", "40729", "2011-07-05"],
    ['<workbookPr date1904="0"/>', "1", "1900-01-01"],
    ['<workbookPr date1904="false"/>', "59", "1900-02-28"],
    ["", "61", "1900-03-01"],
    ["", "6.100E+1", "1900-03-01"],
    ["", "61.000001", "1900-03-01 00:00:00.086"],
    ["", "60.9999999999999999", "60.9999999999999999 (date unavailable)"],
    ["", "2958465", "9999-12-31"],
    ['<workbookPr date1904="true"/>', "39267", "2011-07-05"],
    ['<workbookPr date1904="1"/>', "0", "1904-01-01"],
    ['<workbookPr date1904="1"/>', "1e-500", "1e-500 (date unavailable)"],
    ['<workbookPr date1904="1"/>', "-1e-400", "-1e-400 (date unavailable)"],
    ['<workbookPr date1904="1"/>', "59", "1904-02-29"],
    ['<workbookPr date1904="true"/>', "60", "1904-03-01"],
    ['<workbookPr date1904="1"/>', "2957003", "9999-12-31"],
  ])("reads %s serial %s as %s", (properties, serial, date) => {
    expect(
      chunks({ properties, styles, rows: `<row><c s="1"><v>${serial}</v></c></row>` })[0],
    ).toMatchObject({ rows: [[date]] });
  });

  it("keeps real time parts, formula provenance and sparse columns across row windows", () => {
    const rows = `<row><c s="2"><v>61</v></c><c s="1"><v>61.5</v></c></row>
      <row><c r="B2" s="2"><f>A1+0.25</f><v>6.125E1</v></c><c s="1"><f>TODAY()</f></c><c s="1" t="e"><v>#REF!</v></c></row>`;
    expect(chunks({ styles, rows })).toMatchObject([
      { rows: [["1900-03-01 00:00:00", "1900-03-01 12:00:00"]] },
      {
        rows: [["", "1900-03-01 06:00:00", "", "#REF!"]],
        cellDetails: [
          { column: 2, row: 2, formula: "A1+0.25", result: "cached" },
          { column: 3, row: 2, formula: "TODAY()", result: "missing" },
          { column: 4, row: 2, result: "error" },
        ],
      },
    ]);
  });

  it("reads the stored cell format even when subsequent style changes can override it", () => {
    const inherited = `<cellStyleXfs><xf numFmtId="14"/></cellStyleXfs>
      <cellXfs><xf/><xf xfId="0" numFmtId="14" applyNumberFormat="0"/><xf xfId="0" numFmtId="14" applyNumberFormat="false"/></cellXfs>`;
    const rows = '<row><c s="1"><v>61</v></c><c s="2"><v>59</v></c></row>';
    expect(chunks({ styles: inherited, rows })[0]).toMatchObject({
      rows: [["1900-03-01", "1900-02-28"]],
    });
  });

  it.each(["yyyy", "dddd", "mm", "mmm", "mmmm", "mmmmm", "[$-409]dddd;@"])(
    "recognizes the standalone calendar format %s",
    (code) => {
      const custom = `<numFmts><numFmt numFmtId="164" formatCode="${code}"/></numFmts>
      <cellXfs><xf/><xf numFmtId="164"/></cellXfs>`;
      expect(
        chunks({ styles: custom, rows: '<row><c s="1"><v>61</v></c></row>' })[0],
      ).toMatchObject({ rows: [["1900-03-01"]] });
    },
  );

  it("rejects duplicate numeric values and formulas before displaying a cached date", () => {
    for (const body of ["<f>TODAY()</f><v>60</v><v>61</v>", "<f/><f>TODAY()</f><v>61</v>"]) {
      expect(chunks({ styles, rows: `<row><c s="1">${body}</c></row>` })).toEqual([]);
    }
  });

  it("recognizes calendar formats only in cellXfs, excluding times, escaped text and durations", () => {
    const custom = `<numFmts>
       <numFmt numFmtId="164" formatCode="dd/mm/yyyy"/>
       <numFmt numFmtId="165" formatCode="yyyy-mm-dd&quot;T&quot;hh:mm:ss.000"/>
       <numFmt numFmtId="166" formatCode="0 &quot;days&quot;"/>
       <numFmt numFmtId="167" formatCode="0\\d"/>
       <numFmt numFmtId="168" formatCode="[h]:mm"/>
       <numFmt numFmtId="169" formatCode="[Red]#,##0"/>
       <numFmt numFmtId="170" formatCode="[&gt;100]yyyy-mm-dd;0"/>
       <numFmt numFmtId="171" formatCode="mm:ss.000"/>
       <numFmt numFmtId="172" formatCode="h:mm AM/PM"/>
       </numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs>
       <cellXfs><xf/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="167"/>
       <xf numFmtId="168"/><xf numFmtId="169"/><xf numFmtId="18"/><xf numFmtId="46"/><xf numFmtId="171"/><xf numFmtId="172"/><xf numFmtId="170"/></cellXfs>`;
    const rows =
      "<row>" +
      Array.from({ length: 12 }, (_, i) => `<c s="${i}"><v>61</v></c>`).join("") +
      "</row>";
    expect(chunks({ styles: custom, rows })[0]).toMatchObject({
      rows: [
        [
          61,
          "1900-03-01",
          "1900-03-01 00:00:00",
          61,
          61,
          61,
          61,
          61,
          61,
          61,
          61,
          "61 (unknown format)",
        ],
      ],
    });
  });

  it("preserves uncertain serials, text and booleans without guessing a calendar date", () => {
    const rows = `<row><c s="1"><v>0</v></c><c s="1"><v>-1</v></c><c s="1"><v>60.50</v></c><c s="1"><v>2958466</v></c>
      <c s="1" t="str"><v>61</v></c><c s="1" t="b"><v>1</v></c><c s="1" t="d"><v>2024-02-29</v></c>
      <c s="999"><v>61</v></c><c s="1"><v>1e500</v></c><c s="1"><v>59.9999999999</v></c></row>`;
    expect(chunks({ styles, rows })[0]).toMatchObject({
      rows: [
        [
          "0 (date unavailable)",
          "-1 (date unavailable)",
          "60.50 (invalid Excel leap day)",
          "2958466 (date unavailable)",
          "61",
          true,
          "2024-02-29",
          "61 (unknown format)",
          "1e500 (date unavailable)",
          "59.9999999999 (date unavailable)",
        ],
      ],
    });
  });

  it("never assumes a date system or follows an external style relationship", () => {
    const rows = '<row><c s="1"><v>61</v></c></row>';
    for (const properties of [
      '<workbookPr date1904="other"/>',
      '<workbookPr/><workbookPr date1904="1"/>',
    ]) {
      expect(chunks({ properties, styles, rows })[0]).toMatchObject({
        rows: [["61 (unknown date system)"]],
      });
    }
    expect(chunks({ styles, rows, external: true })[0]).toMatchObject({
      rows: [["61 (unknown format)"]],
    });
    expect(chunks({ styles: styles + styles, rows })[0]).toMatchObject({
      rows: [["61 (unknown format)"]],
    });
    expect(chunks({ styles, rows }, 9)).toEqual([]);
    expect(chunks({ styles, rows }, 11)).toHaveLength(1);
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
      sheetId: 2,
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
