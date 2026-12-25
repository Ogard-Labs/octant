import { describe, expect, it } from "vitest";
import {
  CANVAS_MAX_SPREADSHEET_CELL_FORMATS,
  CANVAS_MAX_SPREADSHEET_COLUMNS,
  CANVAS_MAX_SPREADSHEET_ROWS,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasSpreadsheetBlock,
} from "@octant/contracts/canvas";
import { buildSupportBundleZip } from "./supportBundlePolicy";
import {
  buildCanvasSpreadsheetXlsx,
  canvasSpreadsheetCsvPreview,
  canvasSpreadsheetXlsxPreview,
  parseCanvasSpreadsheetCsv,
  parseCanvasSpreadsheetXlsx,
  serializeCanvasSpreadsheetCsv,
} from "./canvasSpreadsheetIo";
import { evaluateCanvasSpreadsheet, spreadsheetCellDisplayValue } from "./canvasSpreadsheetFormula";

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
  it("samples CSV records after redaction and checks bytes beyond the sample", () => {
    const base = sampleSpreadsheet();
    const book = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        {
          ...base.sheets[0],
          rows: [
            { id: "first", cells: ["Café,\r\nOslo", 1] },
            { id: "second", cells: ["/private/notes.txt", 2] },
            { id: "third", cells: ["=literal", 3] },
            { id: "last", cells: ["Hidden", 4] },
          ],
        },
      ],
    });
    const preview = canvasSpreadsheetCsvPreview(book, "s1", "/private/notes.txt");
    if (preview.kind !== "ready") throw new Error("Expected a CSV preview.");
    const first = 'Item,Amount\r\n"Café,\r\nOslo",1\r\n[redacted],2\r\n\'=literal,3';
    expect(preview.fileName).toBe("canvas.csv");
    expect(preview.sample).toBe(first + "\n…");
    const bytes = (end: string) => new TextEncoder().encode(first + "\r\nHidden," + end);
    expect(preview.byteLength).toBe(bytes("4\r\n").length);
    expect(preview.matches(bytes("4\r\n"))).toBe(true);
    expect(preview.matches(bytes("5\r\n"))).toBe(false);
    expect(preview.matches(bytes("4"))).toBe(false);
    expect(canvasSpreadsheetCsvPreview(book, "missing", "Costs")).toEqual({ kind: "unavailable" });
  });

  it("keeps the reviewed CSV filename well formed when the stem ends inside an emoji", () => {
    const title = "a".repeat(79) + "😃";
    const preview = canvasSpreadsheetCsvPreview(sampleSpreadsheet(), "s1", title);
    if (preview.kind !== "ready") throw new Error("Expected a CSV preview.");
    expect(preview.fileName).toBe("a".repeat(79) + "\uFFFD.csv");
  });

  it("bounds the UTF-8 CSV before offering a download with repeated formula results", () => {
    const base = sampleSpreadsheet();
    const book = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        {
          ...base.sheets[0],
          rows: [
            { id: "first", cells: ["é".repeat(32_000)] },
            ...Array.from({ length: 115 }, (_, i) => ({
              id: `copy${i}`,
              cells: [{ formula: "=A1" }],
            })),
          ],
        },
      ],
    });
    expect(canvasSpreadsheetCsvPreview(book, "s1", "Costs")).toEqual({ kind: "too-large" });
  });

  it("samples the outgoing cells, including safe cross-sheet results, and verifies every sheet", () => {
    const base = sampleSpreadsheet();
    const sheet = base.sheets[0];
    const block = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        sheet,
        {
          sheetId: "results",
          name: "Plan?",
          columns: [
            { id: "text", label: "/private/report.txt", type: "text" },
            { id: "amount", label: "Amount", type: "number" },
            { id: "checked", label: "Checked", type: "boolean" },
          ],
          rows: [
            { id: "net", cells: ["R&D <net>", { formula: "=Plan!B3*2", cached: 9 }, false] },
            { id: "path", cells: [{ formula: '="/private/"&"file.txt"' }, { formula: "=RAND()" }] },
            {
              id: "source",
              cells: ["sk-1234567890abcdef", { formula: '=IF(TRUE,7,"/private/id.txt")' }, null],
            },
          ],
        },
        { ...sheet, name: "/private/plan.txt", sheetId: "empty", rows: [] },
      ],
    });
    const preview = canvasSpreadsheetXlsxPreview(block, { title: "/private/plan.txt" });
    if (preview.kind !== "ready") throw new Error("Expected an Excel preview");
    expect(preview.fileName).toBe("canvas.xlsx");
    const bytes = buildCanvasSpreadsheetXlsx(block, new Date("2026-04-05T06:07:08Z"));
    expect(preview.byteLength).toBe(bytes.length);
    expect(preview.matches(bytes)).toBe(true);
    const other = decodeCanvasSpreadsheetBlock({
      ...block,
      sheets: [{ ...sheet, name: "Cost" }, ...block.sheets.slice(1)],
    });
    expect(preview.matches(buildCanvasSpreadsheetXlsx(other))).toBe(false);
    const reopened = parseCanvasSpreadsheetXlsx(bytes, { blockId: "fresh", title: "Report" });
    if (!reopened.ok) throw new Error(reopened.message);
    expect(preview.sheets).toEqual(
      reopened.block.sheets.map((item) => ({
        name: item.name,
        columnCount: item.columns.length,
        rowCount: item.rows.length,
        labels: item.columns.map((column) => column.label),
        rows: item.rows.map((row) => row.cells.map(spreadsheetCellDisplayValue)),
      })),
    );
    expect(preview.sheets[1]).toMatchObject({
      name: "Plan (2)",
      labels: ["[redacted]", "Amount", "Checked"],
      rows: [
        ["R&D <net>", 300, false],
        ["[redacted]", "#NAME?", null],
        ["[redacted]", "[redacted]", null],
      ],
    });
    expect(JSON.stringify(preview)).not.toMatch(/private|sk-|cached|formula|RAND/);
  });

  it("limits each sample after redaction and checks even cells beyond the sample", () => {
    const base = sampleSpreadsheet();
    const label = "a".repeat(47) + "🌍";
    const book = (last: string) =>
      decodeCanvasSpreadsheetBlock({
        ...base,
        sheets: [
          {
            ...base.sheets[0],
            columns: [label + "more", "B", "C", "Outside"].map((text, i) => ({
              id: "col" + i,
              label: text,
              type: "text",
            })),
            rows: [
              {
                id: "first",
                cells: [label + "more", label + " /private/id.txt", "=text", "Outside"],
              },
              { id: "second", cells: ["A"] },
              { id: "third", cells: ["B"] },
              { id: "fourth", cells: [last] },
            ],
          },
        ],
      });
    const preview = canvasSpreadsheetXlsxPreview(book("outside"), base);
    if (preview.kind !== "ready") throw new Error("Expected an Excel preview");
    expect(preview.sheets[0]).toEqual({
      name: "Plan",
      columnCount: 4,
      rowCount: 4,
      labels: [label + "…", "B", "C"],
      rows: [
        [label + "…", "[redacted]", "=text"],
        ["A", null, null],
        ["B", null, null],
      ],
    });
    const changed = buildCanvasSpreadsheetXlsx(book("changed"));
    expect(changed.byteLength).toBe(preview.byteLength);
    expect(preview.matches(changed)).toBe(false);
  });

  it("withholds a workbook when repeated formula results exceed the download limit", () => {
    const base = sampleSpreadsheet();
    const book = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        {
          ...base.sheets[0],
          rows: [
            { id: "original", cells: ["&".repeat(32_000)] },
            ...Array.from({ length: 50 }, (_, i) => ({
              id: `copy${i}`,
              cells: [{ formula: "=A1" }],
            })),
          ],
        },
      ],
    });
    expect(canvasSpreadsheetXlsxPreview(book, base)).toEqual({ kind: "too-large" });
  });

  it("checks names after Excel punctuation changes and matches the text encoded in the file", () => {
    const base = sampleSpreadsheet();
    const sheet = base.sheets[0];
    const title = "Bearer:abcdefghijklm";
    const book = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        { ...sheet, name: title },
        {
          ...sheet,
          name: "a".repeat(30) + "🌍",
          sheetId: "second",
          rows: [{ id: "bad", cells: ["\ud800"] }],
        },
      ],
    });
    const preview = canvasSpreadsheetXlsxPreview(book, { title });
    if (preview.kind !== "ready") throw new Error("Expected an Excel preview");
    expect(preview.fileName).toBe("canvas.xlsx");
    expect(preview.sheets[0]?.name).toBe("redacted");
    expect(preview.sheets[1]?.name.isWellFormed()).toBe(true);
    expect(preview.sheets[1]?.rows[0]?.[0]).toBe("\ufffd");
    const bytes = buildCanvasSpreadsheetXlsx(book);
    expect(new TextDecoder().decode(bytes)).not.toContain("abcdefghijklm");
    expect(preview.matches(bytes)).toBe(true);
  });

  it("uses English text order for CSV formulas regardless of the reader's locale", () => {
    const base = sampleSpreadsheet();
    const book = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        {
          ...base.sheets[0],
          rows: [
            { id: "order", cells: ["ä", { formula: '=IF(A1<"z",1,0)' }] },
            { id: "case", cells: ["Ä", { formula: "=IF(A1=A2,1,0)" }] },
            { id: "accent", cells: ["a", { formula: "=IF(A1=A3,1,0)" }] },
          ],
        },
      ],
    });
    expect(serializeCanvasSpreadsheetCsv(book, "s1")).toBe("Item,Amount\r\nä,1\r\nÄ,1\r\na,0\r\n");
  });

  it("evaluates the whole workbook but never substitutes a sheet for a missing or ambiguous CSV choice", () => {
    const base = sampleSpreadsheet();
    const sheet = base.sheets[0];
    const book = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        sheet,
        {
          ...sheet,
          sheetId: "result",
          name: "Result",
          rows: [{ id: "r1", cells: ["Total", { formula: "=Plan!B3" }] }],
        },
      ],
    });
    expect(serializeCanvasSpreadsheetCsv(book, "result")).toBe("Item,Amount\r\nTotal,150\r\n");
    expect(serializeCanvasSpreadsheetCsv(book, "gone")).toBeUndefined();
    expect(
      serializeCanvasSpreadsheetCsv({ ...base, sheets: [sheet, sheet] }, "s1"),
    ).toBeUndefined();
  });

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

  it("styles the header row in a look's faces, band, and rule, and still imports", () => {
    const plain = new TextDecoder().decode(buildCanvasSpreadsheetXlsx(sampleSpreadsheet()));
    expect(plain).not.toContain("xl/styles.xml");
    expect(plain).not.toContain(' s="1"');

    const xlsx = buildCanvasSpreadsheetXlsx(sampleSpreadsheet(), undefined, {
      headingFont: "Fraunces",
      bodyFont: "Plus Jakarta Sans",
      heading: "1F1A14",
      text: "1F1A14",
      rule: "DDD3C4",
      band: "F3EDE3",
    });
    const text = new TextDecoder().decode(xlsx);
    expect(text).toContain('<Override PartName="/xl/styles.xml"');
    expect(text).toContain(
      'Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"',
    );
    expect(text).toContain(
      '<font><sz val="11"/><color rgb="FF1F1A14"/><name val="Plus Jakarta Sans"/></font>',
    );
    expect(text).toContain(
      '<font><b/><sz val="11"/><color rgb="FF1F1A14"/><name val="Fraunces"/></font>',
    );
    expect(text).toContain('<fgColor rgb="FFF3EDE3"/>');
    expect(text).toContain('<bottom style="thin"><color rgb="FFDDD3C4"/></bottom>');
    expect(text).toContain('<c r="A1" s="1" t="inlineStr">');

    const parsed = parseCanvasSpreadsheetXlsx(xlsx, { blockId: "reimported", title: "Budget" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.block.sheets[0]?.columns.map((column) => column.label)).toEqual([
      "Item",
      "Amount",
    ]);
    expect(spreadsheetCellDisplayValue(parsed.block.sheets[0]?.rows[2]?.cells[1])).toBe(150);
  });

  it("reopens a styled workbook as the sheet it was", () => {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "ledger",
      kind: "spreadsheet",
      title: "Ledger",
      sheets: [
        {
          sheetId: "s1",
          name: "Costs",
          columns: [
            {
              id: "c1",
              label: "Team",
              type: "text",
              widthPx: 160,
              validation: { kind: "list", values: ["Design", "Platform"] },
            },
            { id: "c2", label: "Due", type: "date" },
            {
              id: "c3",
              label: "Cost",
              type: "currency",
              currencyCode: "EUR",
              validation: { kind: "range", minimum: 0 },
              total: "sum",
            },
            { id: "c4", label: "Share", type: "percent", total: "average" },
            { id: "c5", label: "Seats", type: "number", format: "number", total: "max" },
            { id: "c6", label: "Spread", type: "number" },
          ],
          rows: [
            { id: "r1", cells: ["Design", "2026-03-01", 1200.5, 0.25, 4, null] },
            { id: "r2", cells: ["Platform", "2026-04-15", 800, 0.75, 12, null] },
            {
              id: "r3",
              cells: [
                "Design",
                "2026-05-30",
                { formula: "=C1+C2" },
                0.5,
                7,
                { formula: "=STDEV.S(E1:E3)" },
              ],
            },
          ],
          frozenRows: 1,
          frozenColumns: 1,
          banded: true,
          dataBars: [{ ruleId: "bars-1", range: "C1:C3" }],
        },
      ],
    });
    const xlsx = buildCanvasSpreadsheetXlsx(block);
    const text = new TextDecoder().decode(xlsx);
    expect(text).toContain('<pane xSplit="1" ySplit="2" topLeftCell="B3"');
    expect(text).toContain('formatCode="yyyy-mm-dd"');
    expect(text).toContain("<v>46082</v>");
    expect(text).toContain("<formula>MOD(ROW(),2)=1</formula>");
    expect(text).toContain('<conditionalFormatting sqref="C2:C4"><cfRule type="dataBar"');
    expect(text).toContain('<dataValidation type="list" errorStyle="warning"');
    expect(text).toContain("<f>SUM(C2:C4)</f><v>4001</v>");
    expect(text).toContain("<f>_xlfn.STDEV.S(E2:E4)</f>");
    expect(text).toContain('<definedName name="OctantTotals" localSheetId="0" hidden="1">');

    const reopened = parseCanvasSpreadsheetXlsx(xlsx, { blockId: "ledger", title: "Ledger" });
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.warnings).toEqual([]);
    const original = block.sheets[0];
    const sheet = reopened.block.sheets[0];
    expect(sheet?.columns).toEqual(original?.columns);
    expect(sheet?.rows).toEqual(evaluateCanvasSpreadsheet(block).sheets[0]?.rows);
    expect(sheet?.frozenRows).toBe(1);
    expect(sheet?.frozenColumns).toBe(1);
    expect(sheet?.banded).toBe(true);
    expect(sheet?.dataBars).toEqual(original?.dataBars);
  });

  it("writes tone rules and cells in their own format, and reads both back", () => {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "pipeline",
      kind: "spreadsheet",
      title: "Pipeline",
      sheets: [
        {
          sheetId: "s1",
          name: "Deals",
          columns: [
            { id: "c1", label: "Deal", type: "text" },
            { id: "c2", label: "Value", type: "currency", currencyCode: "EUR" },
            { id: "c3", label: "Stage", type: "text" },
          ],
          rows: [
            { id: "r1", cells: ["North", 1200, "Won"] },
            { id: "r2", cells: ["South", 0.4, "Lost"] },
            { id: "r3", cells: ["East", 300, "Open"] },
          ],
          conditionalFormats: [
            { ruleId: "big", range: "B1:B3", predicate: "gt", value: 1000, tone: "success" },
            { ruleId: "lost", range: "C1:C3", predicate: "eq", value: "Lost", tone: "danger" },
            { ruleId: "say", range: "A1:A3", predicate: "contains", value: "*th", tone: "accent" },
          ],
          cellFormats: [{ range: "B2", format: "percent" }],
        },
      ],
    });
    const xlsx = buildCanvasSpreadsheetXlsx(block);
    const text = new TextDecoder().decode(xlsx);
    // The rules come first, each testing the range's first cell as the grid tests every cell.
    expect(text).toContain(
      '<conditionalFormatting sqref="B2:B4"><cfRule type="expression" dxfId="1" priority="1"><formula>AND(ISNUMBER(B2),B2&gt;1000)</formula>',
    );
    expect(text).toContain("<formula>LOWER(C2&amp;&quot;&quot;)=LOWER(&quot;Lost&quot;)</formula>");
    expect(text).toContain("<formula>ISNUMBER(SEARCH(&quot;~*th&quot;,A2))</formula>");
    expect(text).toContain('formatCode="0.0%"');
    expect(text).toContain(
      '<definedName name="OctantFormat_percent_1" localSheetId="0" hidden="1">',
    );

    const reopened = parseCanvasSpreadsheetXlsx(xlsx, { blockId: "pipeline", title: "Pipeline" });
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    const sheet = reopened.block.sheets[0];
    // The percent cell does not make the column anything but currency.
    expect(sheet?.columns[1]).toMatchObject({ type: "currency", currencyCode: "EUR" });
    expect(sheet?.cellFormats).toEqual([{ range: "B2", format: "percent" }]);
    expect(sheet?.conditionalFormats).toEqual([
      { ruleId: "tone-1", range: "B1:B3", predicate: "gt", value: 1000, tone: "success" },
      { ruleId: "tone-2", range: "C1:C3", predicate: "eq", value: "Lost", tone: "danger" },
      { ruleId: "tone-3", range: "A1:A3", predicate: "contains", value: "*th", tone: "accent" },
    ]);
  });

  it("cuts a cell format running past the sheet's limits to fit, and leaves out one wholly past them", () => {
    const text = (ref: string, value: string) =>
      `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
    const format = (name: string, reference: string) =>
      `<definedName name="${name}" localSheetId="0" hidden="1">${reference}</definedName>`;
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents: `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets><definedNames>${[
            // Down the whole column, as another program writes it.
            format("OctantFormat_percent_1", "Sheet1!$B$2:$B$1048576"),
            format("OctantFormat_compact_2", "Sheet1!$A$2:$ZZ$3"),
            // A column past the last one a sheet holds.
            format("OctantFormat_number_3", "Sheet1!$BA$2"),
          ].join("")}</definedNames></workbook>`,
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents: `<worksheet><sheetData><row r="1">${text("A1", "Month")}${text("B1", "Share")}</row><row r="2">${text("A2", "Jan")}<c r="B2"><v>0.4</v></c></row><row r="3">${text("A3", "Feb")}<c r="B3"><v>0.6</v></c></row></sheetData></worksheet>`,
        },
      ],
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, { blockId: "shares", title: "Shares" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.block.sheets[0]?.cellFormats).toEqual([
      { range: `B1:B${String(CANVAS_MAX_SPREADSHEET_ROWS)}`, format: "percent" },
      { range: "A1:AZ2", format: "compact" },
    ]);
    const limit = `${String(CANVAS_MAX_SPREADSHEET_ROWS)}-row, ${String(CANVAS_MAX_SPREADSHEET_COLUMNS)}-column limit`;
    expect(parsed.warnings).toEqual(
      expect.arrayContaining([
        `Sheet "Sheet1": a cell format running past the sheet's ${limit} cut to fit.`,
        `Sheet "Sheet1": a cell format wholly past the sheet's ${limit} left out.`,
      ]),
    );
  });

  it("keeps a format the sheet holds even when more formats than it may hold lie past it", () => {
    const format = (name: string, reference: string) =>
      `<definedName name="${name}" localSheetId="0" hidden="1">${reference}</definedName>`;
    const pastTheSheet = Array.from({ length: CANVAS_MAX_SPREADSHEET_CELL_FORMATS }, (_, index) =>
      format(`OctantFormat_number_${String(index + 1)}`, "Sheet1!$BA$2"),
    );
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents: `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets><definedNames>${[
            ...pastTheSheet,
            format(
              `OctantFormat_percent_${String(CANVAS_MAX_SPREADSHEET_CELL_FORMATS + 1)}`,
              "Sheet1!$B$2",
            ),
          ].join("")}</definedNames></workbook>`,
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents: `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Month</t></is></c><c r="B1" t="inlineStr"><is><t>Share</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Jan</t></is></c><c r="B2"><v>0.4</v></c></row></sheetData></worksheet>`,
        },
      ],
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, { blockId: "shares", title: "Shares" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.block.sheets[0]?.cellFormats).toEqual([{ range: "B1", format: "percent" }]);
    // One warning says what was left out, however many formats it covers.
    const limit = `${String(CANVAS_MAX_SPREADSHEET_ROWS)}-row, ${String(CANVAS_MAX_SPREADSHEET_COLUMNS)}-column limit`;
    expect(
      parsed.warnings.filter(
        (warning) =>
          warning === `Sheet "Sheet1": a cell format wholly past the sheet's ${limit} left out.`,
      ),
    ).toHaveLength(1);
  });

  it("says formats past the limit were left out, and never that one it dropped was cut", () => {
    const format = (name: string, reference: string) =>
      `<definedName name="${name}" localSheetId="0" hidden="1">${reference}</definedName>`;
    const held = Array.from({ length: CANVAS_MAX_SPREADSHEET_CELL_FORMATS }, (_, index) =>
      format(`OctantFormat_number_${String(index + 1)}`, `Sheet1!$B$${String(index + 2)}`),
    );
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents: `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets><definedNames>${[
            ...held,
            // Past the limit, and running past the sheet's rows besides.
            format(
              `OctantFormat_percent_${String(CANVAS_MAX_SPREADSHEET_CELL_FORMATS + 1)}`,
              "Sheet1!$B$2:$B$1048576",
            ),
          ].join("")}</definedNames></workbook>`,
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents: `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Month</t></is></c><c r="B1" t="inlineStr"><is><t>Share</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Jan</t></is></c><c r="B2"><v>0.4</v></c></row></sheetData></worksheet>`,
        },
      ],
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, { blockId: "shares", title: "Shares" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.block.sheets[0]?.cellFormats).toHaveLength(CANVAS_MAX_SPREADSHEET_CELL_FORMATS);
    expect(parsed.warnings.filter((warning) => warning.includes("cut to fit"))).toEqual([]);
    expect(
      parsed.warnings.filter(
        (warning) =>
          warning ===
          `Sheet "Sheet1": cell formats past the ${String(CANVAS_MAX_SPREADSHEET_CELL_FORMATS)} a sheet keeps left out.`,
      ),
    ).toHaveLength(1);
  });

  it("keeps a date column's dates under a range in a number format of its own", () => {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "orders",
      kind: "spreadsheet",
      title: "Orders",
      sheets: [
        {
          sheetId: "s1",
          name: "Orders",
          columns: [
            { id: "c1", label: "Placed", type: "date" },
            { id: "c2", label: "Amount", type: "number" },
          ],
          rows: [
            { id: "r1", cells: ["2026-01-01", 1200] },
            { id: "r2", cells: ["2026-02-15", 980.5] },
          ],
          // The range covers every date in the column as well as the amounts.
          cellFormats: [{ range: "A1:B2", format: "compact" }],
        },
      ],
    });
    const xlsx = buildCanvasSpreadsheetXlsx(block);

    const reopened = parseCanvasSpreadsheetXlsx(xlsx, { blockId: "orders", title: "Orders" });
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    const sheet = reopened.block.sheets[0];
    expect(sheet?.columns[0]).toMatchObject({ type: "date" });
    expect(sheet?.rows.map((row) => row.cells[0])).toEqual(["2026-01-01", "2026-02-15"]);
    expect(sheet?.rows.map((row) => row.cells[1])).toEqual([1200, 980.5]);
    expect(sheet?.cellFormats).toEqual([{ range: "A1:B2", format: "compact" }]);
  });

  it("opens another program's workbook whose tone rule tests padded words, leaving that rule out", () => {
    const text = (ref: string, value: string) =>
      `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
    const rule = (sqref: string, formula: string) =>
      `<conditionalFormatting sqref="${sqref}"><cfRule type="expression" dxfId="0" priority="1"><formula>${formula}</formula></cfRule></conditionalFormatting>`;
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents:
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Deals" sheetId="1" r:id="rId1"/></sheets></workbook>',
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/styles.xml",
          contents:
            '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dxfs count="1"><dxf><fill><patternFill><bgColor rgb="FFDDEEFF"/></patternFill></fill></dxf></dxfs></styleSheet>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents: `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${text("A1", "Deal")}${text("B1", "Price")}${text("C1", "Stage")}</row><row r="2">${text("A2", "North")}${text("B2", "12 kr")}${text("C2", "done")}</row></sheetData>${rule("B2", "ISNUMBER(SEARCH(&quot; kr&quot;,B2))")}${rule("C2", "LOWER(C2&amp;&quot;&quot;)=&quot;done &quot;")}${rule("A2", "ISNUMBER(SEARCH(&quot;north&quot;,A2))")}</worksheet>`,
        },
      ],
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, { blockId: "deals", title: "Deals" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    // Only the rule whose words a sheet can hold comes back.
    expect(parsed.block.sheets[0]?.conditionalFormats).toEqual([
      { ruleId: "tone-1", range: "A1:A1", predicate: "contains", value: "north", tone: "accent" },
    ]);
  });

  it("works out a workbook's date arithmetic from its dates", () => {
    const cell = (ref: string, inner: string, style = "") =>
      `<c r="${ref}"${style === "" ? "" : ` s="${style}"`}>${inner}</c>`;
    const header = (ref: string, text: string) =>
      `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents:
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Dates" sheetId="1" r:id="rId1"/></sheets></workbook>',
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/styles.xml",
          contents:
            '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents: `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${header("A1", "Start")}${header("B1", "End")}${header("C1", "Days")}${header("D1", "Week on")}</row><row r="2">${cell("A2", "<v>45000</v>", "1")}${cell("B2", "<v>45010</v>", "1")}${cell("C2", "<f>B2-A2</f><v>10</v>")}${cell("D2", "<f>A2+7</f><v>45007</v>", "1")}</row></sheetData></worksheet>`,
        },
      ],
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, { blockId: "dates", title: "Dates" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const row = parsed.block.sheets[0]?.rows[0]?.cells ?? [];
    expect(row.slice(0, 2)).toEqual(["2023-03-15", "2023-03-25"]);
    expect(row[2]).toMatchObject({ cached: 10 });
    expect(row[3]).toMatchObject({ cached: "2023-03-22" });
  });

  it("writes no totals row for a sheet with no rows, and reads an Excel date column as dates", () => {
    const empty = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "empty",
      kind: "spreadsheet",
      title: "Empty",
      sheets: [
        {
          sheetId: "s1",
          name: "Plan",
          columns: [{ id: "c1", label: "Cost", type: "number", total: "sum" }],
          rows: [],
        },
      ],
    });
    expect(new TextDecoder().decode(buildCanvasSpreadsheetXlsx(empty))).not.toContain(
      "OctantTotals",
    );

    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents:
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Dates" sheetId="1" r:id="rId1"/></sheets></workbook>',
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/styles.xml",
          contents:
            '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents:
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Shipped</t></is></c></row><row r="2"><c r="A2" s="1"><v>45000</v></c></row><row r="3"><c r="A3" s="1"><v>46082</v></c></row></sheetData></worksheet>',
        },
      ],
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, { blockId: "dates", title: "Dates" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.block.sheets[0]?.columns[0]).toEqual({
      id: "c1",
      label: "Shipped",
      type: "date",
    });
    expect(parsed.block.sheets[0]?.rows.map((row) => row.cells[0])).toEqual([
      "2023-03-15",
      "2026-03-01",
    ]);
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

  it("leaves sensitive validation, formatting and range names out of the workbook", () => {
    const base = sampleSpreadsheet();
    const path = "/private/forecast.txt";
    const key = "ghp_" + "a".repeat(24);
    const block = decodeCanvasSpreadsheetBlock({
      ...base,
      names: [
        { name: key, sheetId: "s1", range: "A1" },
        { name: "Items", sheetId: "s1", range: "A1:A2" },
      ],
      sheets: [
        {
          ...base.sheets[0],
          columns: [
            {
              id: "c1",
              label: "Item",
              type: "text",
              validation: { kind: "list", values: ["Hosting", path] },
            },
            { id: "c2", label: "Amount", type: "number" },
          ],
          conditionalFormats: [
            {
              ruleId: "private",
              range: "A1:A2",
              predicate: "contains",
              value: path,
              tone: "warning",
            },
            { ruleId: "safe", range: "A1:A2", predicate: "eq", value: "Hosting", tone: "success" },
          ],
        },
      ],
    });
    const bytes = buildCanvasSpreadsheetXlsx(block, undefined, { bodyFont: path });
    const text = new TextDecoder().decode(bytes);
    expect(text).not.toContain(path);
    expect(text).not.toContain(key);
    const reopened = parseCanvasSpreadsheetXlsx(bytes, { blockId: "fresh", title: "Report" });
    if (!reopened.ok) throw new Error(reopened.message);
    expect(reopened.block.names).toMatchObject([{ name: "Items" }]);
    expect(reopened.block.sheets[0]?.columns[0]?.validation).toBeUndefined();
    expect(reopened.block.sheets[0]?.conditionalFormats).toMatchObject([{ value: "Hosting" }]);
  });

  it("keeps redacted results and unsupported formulas inert when reopened", () => {
    const base = sampleSpreadsheet();
    const block = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        {
          ...base.sheets[0],
          rows: [
            { id: "path", cells: ["Plan", { formula: '="/private/"&"plan.txt"' }] },
            { id: "unknown", cells: ["Random", { formula: "=RAND()" }] },
            { id: "syntax", cells: ["Invalid", { formula: "=1+" }] },
            { id: "safe", cells: ["Total", { formula: "=2+3" }] },
          ],
        },
      ],
    });
    const bytes = buildCanvasSpreadsheetXlsx(block);
    const xml = new TextDecoder().decode(bytes);
    expect(xml).not.toContain("/private/");
    expect(xml).not.toContain("RAND(");
    expect(xml).not.toContain("<f>1+</f>");
    const reopened = parseCanvasSpreadsheetXlsx(bytes, { blockId: "fresh", title: "Report" });
    if (!reopened.ok) throw new Error(reopened.message);
    expect(reopened.warnings).toEqual([]);
    expect(reopened.block.sheets[0].rows.map((row) => row.cells[1])).toEqual([
      "[redacted]",
      "#NAME?",
      "#VALUE!",
      { formula: "=2+3", cached: 5 },
    ]);
  });

  it("exports references by exact sheet ID only when no sheet name matches", () => {
    const base = sampleSpreadsheet();
    const inputs = {
      name: "Input data",
      sheetId: "source",
      columns: [{ id: "value", label: "Value", type: "number" }],
      rows: [{ id: "data", cells: [42] }],
    };
    const block = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        inputs,
        { ...inputs, sheetId: "shadow", name: "Other", rows: [{ id: "data", cells: [5] }] },
        { ...inputs, sheetId: "SOURCE", name: "Shadow", rows: [{ id: "data", cells: [7] }] },
        {
          ...inputs,
          sheetId: "results",
          name: "Results",
          rows: [
            { id: "id", cells: [{ formula: "=source!A1" }] },
            { id: "case", cells: [{ formula: "='SOURCE'!A1" }] },
            { id: "name", cells: [{ formula: "=shadow!A1" }] },
          ],
        },
      ],
    });
    const bytes = buildCanvasSpreadsheetXlsx(block);
    const reopened = parseCanvasSpreadsheetXlsx(bytes, { blockId: "fresh", title: "Results" });
    if (!reopened.ok) throw new Error(reopened.message);
    expect(reopened.warnings).toEqual([]);
    expect(reopened.block.sheets[3]?.rows.map((row) => row.cells[0])).toEqual([
      { formula: "='Input data'!A1", cached: 42 },
      { formula: "=Shadow!A1", cached: 7 },
      { formula: "=Shadow!A1", cached: 7 },
    ]);
  });

  it("keeps a lone text row as data without an exported header marker", () => {
    const bytes = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents: '<workbook><sheets><sheet name="Notes" sheetId="1"/></sheets></workbook>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents:
            '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Note</t></is></c></row></sheetData></worksheet>',
        },
      ],
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const reopened = parseCanvasSpreadsheetXlsx(bytes, { blockId: "other", title: "Notes" });
    if (!reopened.ok) throw new Error(reopened.message);
    expect(reopened.block.sheets[0].columns[0].label).toBe("A");
    expect(reopened.block.sheets[0].rows[0]?.cells).toEqual(["Note"]);
  });

  it("redacts unsafe formula source in XLSX exports instead of emitting secret formulas", () => {
    const base = sampleSpreadsheet();
    const baseSheet = base.sheets[0];
    if (baseSheet === undefined) throw new Error("expected base sheet");
    const block = decodeCanvasSpreadsheetBlock({
      ...base,
      sheets: [
        {
          ...baseSheet,
          rows: [
            { id: "r1", cells: ["Key", { formula: '="sk-1234567890abcdefghijklmnop"' }] },
            { id: "r2", cells: ["Path", { formula: '="/Users/alice/private/key.pem"' }] },
            { id: "r3", cells: ["Safe", { formula: "=1+2" }] },
          ],
        },
      ],
    });
    const xlsxText = new TextDecoder().decode(buildCanvasSpreadsheetXlsx(block));
    expect(xlsxText).not.toContain("sk-1234567890abcdefghijklmnop");
    expect(xlsxText).not.toContain("/Users/alice/private/key.pem");
    expect(xlsxText).toContain("[redacted]");
    expect(xlsxText).toContain("<f>1+2</f>");
  });

  it("shifts imported cross-sheet formula row refs using each referenced sheet's own header offset", () => {
    const fixedDate = new Date("2026-01-01T00:00:00.000Z");
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents:
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Calc" sheetId="1" r:id="rId1"/><sheet name="Data" sheetId="2" r:id="rId2"/></sheets></workbook>',
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="worksheet" Target="worksheets/sheet2.xml"/></Relationships>',
        },
        {
          // Calc HAS a text header row on row 1; row 2 sums Data!A1:A2 and adds own B2
          path: "xl/worksheets/sheet1.xml",
          contents:
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Total</t></is></c><c r="B1" t="inlineStr"><is><t>Bonus</t></is></c></row><row r="2"><c r="A2"><f>SUM(Data!A1:A2)+B2</f><v>35</v></c><c r="B2"><v>5</v></c></row></sheetData></worksheet>',
        },
        {
          // Data has NO header row (numeric values start at A1); A3 references Calc!B2
          path: "xl/worksheets/sheet2.xml",
          contents:
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>10</v></c></row><row r="2"><c r="A2"><v>20</v></c></row><row r="3"><c r="A3"><f>Calc!B2*2</f><v>10</v></c></row></sheetData></worksheet>',
        },
      ],
      fixedDate,
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, {
      blockId: "mixed-headers",
      title: "Mixed Headers",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const calcSheet = parsed.block.sheets[0];
    const dataSheet = parsed.block.sheets[1];
    expect(spreadsheetCellDisplayValue(calcSheet?.rows[0]?.cells[0])).toBe(35);
    expect(spreadsheetCellDisplayValue(dataSheet?.rows[2]?.cells[0])).toBe(10);
  });

  it("resolves root-relative /xl/worksheets/ relationship targets cleanly on XLSX import", () => {
    const fixedDate = new Date("2026-01-01T00:00:00.000Z");
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents:
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="RootRel" sheetId="1" r:id="rId1"/></sheets></workbook>',
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="/xl/worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents:
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Metric</t></is></c></row><row r="2"><c r="A2"><v>77</v></c></row></sheetData></worksheet>',
        },
      ],
      fixedDate,
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, {
      blockId: "root-rel",
      title: "Root Relative",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.block.sheets[0]?.rows[0]?.cells[0]).toBe(77);
  });

  it("disambiguates >31-char sheet names on XLSX export and rewrites qualified formula refs", () => {
    const longA = "Quarterly Revenue Forecast North Zone A";
    const longB = "Quarterly Revenue Forecast North Zone B";
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "long-names",
      kind: "spreadsheet",
      title: "Long Sheet Names",
      sheets: [
        {
          sheetId: "s1",
          name: longA,
          columns: [{ id: "c1", label: "Val", type: "number" }],
          rows: [{ id: "r1", cells: [12] }],
        },
        {
          sheetId: "s2",
          name: longB,
          columns: [{ id: "c1", label: "Val", type: "number" }],
          rows: [{ id: "r1", cells: [30] }],
        },
        {
          sheetId: "s3",
          name: "Total",
          columns: [{ id: "c1", label: "Sum", type: "number" }],
          rows: [
            {
              id: "r1",
              cells: [
                {
                  formula: `='${longA}'!A1+'${longB}'!A1`,
                },
              ],
            },
          ],
        },
      ],
    });
    const xlsx = buildCanvasSpreadsheetXlsx(block);
    const reimported = parseCanvasSpreadsheetXlsx(xlsx, {
      blockId: "reimported-long",
      title: "Reimported Long",
    });
    expect(reimported.ok).toBe(true);
    if (!reimported.ok) return;
    const names = reimported.block.sheets.map((s) => s.name);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(3);
    expect(names.every((n) => n.length <= 31)).toBe(true);
    expect(spreadsheetCellDisplayValue(reimported.block.sheets[2]?.rows[0]?.cells[0])).toBe(42);
  });

  it("writes the block's named ranges as the workbook's names and reads them back", () => {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "named",
      kind: "spreadsheet",
      title: "Named",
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
            { id: "r3", cells: ["Total", { formula: "=SUM(Costs)" }] },
          ],
        },
      ],
      names: [
        { name: "Costs", sheetId: "s1", range: "B1:B2" },
        { name: "Grand", sheetId: "s1", range: "B3" },
      ],
    });
    const xlsx = buildCanvasSpreadsheetXlsx(block);
    // The workbook counts its header row, so the sheet's first row is its second.
    expect(new TextDecoder().decode(xlsx)).toContain(
      '<definedName name="Costs">&apos;Plan&apos;!$B$2:$B$3</definedName><definedName name="Grand">&apos;Plan&apos;!$B$4</definedName>',
    );
    const reopened = parseCanvasSpreadsheetXlsx(xlsx, { blockId: "named", title: "Named" });
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.block.names).toEqual([
      { name: "Costs", sheetId: "sheet-1", range: "B1:B2" },
      { name: "Grand", sheetId: "sheet-1", range: "B3" },
    ]);
    const total = reopened.block.sheets[0]?.rows[2]?.cells[1];
    expect(total).toMatchObject({ formula: "=SUM(Costs)" });
    expect(spreadsheetCellDisplayValue(total)).toBe(150);
  });

  it("settles a workbook's names before keeping formulas, so one reading a dropped name keeps its cached value", () => {
    const definedName = (name: string, reference: string) =>
      `<definedName name="${name}">${reference}</definedName>`;
    const kept = Array.from({ length: 31 }, (_, index) =>
      definedName(`Range_${String(index + 1)}`, "Sheet1!$B$2"),
    );
    const text = (ref: string, value: string) =>
      `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
    const formula = (ref: string, body: string, cached: number) =>
      `<c r="${ref}"><f>${body}</f><v>${String(cached)}</v></c>`;
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents: `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets><definedNames>${[
            // Starts in the header row, which the sheet does not hold.
            definedName("Revenue", "Sheet1!$B$1:$B$13"),
            // Names a sheet the import leaves out.
            definedName("Elsewhere", "Missing!$B$2:$B$3"),
            definedName("Costs", "Sheet1!$B$2:$B$3"),
            // A repeat ignoring case: the first is kept, and a formula reads it.
            definedName("COSTS", "Sheet1!$B$4"),
            ...kept,
            // Past the limit of names.
            definedName("Extra", "Sheet1!$B$5"),
          ].join("")}</definedNames></workbook>`,
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents: `<worksheet><sheetData><row r="1">${text("A1", "Month")}${text("B1", "Revenue")}${text("C1", "Read")}</row><row r="2">${text("A2", "Jan")}<c r="B2"><v>100</v></c>${formula("C2", "SUM(Revenue)", 1200)}</row><row r="3">${text("A3", "Feb")}<c r="B3"><v>200</v></c>${formula("C3", "SUM(Elsewhere)", 7)}</row><row r="4">${text("A4", "Mar")}<c r="B4"><v>300</v></c>${formula("C4", "SUM(COSTS)", 300)}</row><row r="5">${text("A5", "Apr")}<c r="B5"><v>400</v></c>${formula("C5", "SUM(Extra)", 9)}</row></sheetData></worksheet>`,
        },
      ],
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, { blockId: "named", title: "Named" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const names = parsed.block.names ?? [];
    expect(names).toHaveLength(32);
    expect(names[0]).toEqual({ name: "Costs", sheetId: "sheet-1", range: "B1:B2" });
    for (const dropped of ["Revenue", "Elsewhere", "COSTS", "Extra"]) {
      expect(names.map((entry) => entry.name)).not.toContain(dropped);
    }
    const read = parsed.block.sheets[0]?.rows.map((row) => row.cells[2]);
    expect(read?.[0]).toBe(1200);
    expect(read?.[1]).toBe(7);
    expect(read?.[2]).toMatchObject({ formula: "=SUM(COSTS)" });
    expect(spreadsheetCellDisplayValue(read?.[2])).toBe(300);
    expect(read?.[3]).toBe(9);
    for (const cell of ["C2", "C3", "C5"]) {
      expect(parsed.warnings).toContain(
        `Sheet "Sheet1" cell ${cell}: a formula reading a name Octant leaves out replaced with its cached value.`,
      );
    }
    expect(parsed.warnings.some((warning) => warning.includes("cell C4"))).toBe(false);
  });

  it("reads XLSX parts that open elements they never close in time that grows with their length", () => {
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents: `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Open" sheetId="1" r:id="rId1"/></sheets>${"<sheet ".repeat(50_000)}</workbook>`,
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents: `<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/>${"<Relationship ".repeat(50_000)}</Relationships>`,
        },
        {
          path: "xl/sharedStrings.xml",
          contents: `<sst><si><r><t>Na</t></r><r><t>me</t></r></si>${"<si>".repeat(100_000)}</sst>`,
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents: `<worksheet><sheetData><row r="1">${["A", "B", "C", "D"].map((column) => `<c r="${column}1" t="inlineStr"><is><t>${column}</t></is></c>`).join("")}</row><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2">${"<f>".repeat(100_000)}</c><c r="C2" t="inlineStr">${"<is><t>".repeat(50_000)}</c><c r="D2" t="inlineStr"><is><r><t>a &amp; </t></r><r><t>b&#33;</t></r></is></c></row></sheetData></worksheet>`,
        },
      ],
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const started = performance.now();
    const parsed = parseCanvasSpreadsheetXlsx(workbook, { blockId: "open", title: "Open" });
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.block.sheets[0]?.rows[0]?.cells).toEqual(["Name", null, null, "a & b!"]);
  });

  it("parses self-closing blank XLSX cells without consuming the next populated cell", () => {
    const fixedDate = new Date("2026-01-01T00:00:00.000Z");
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents:
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sparse" sheetId="1" r:id="rId1"/></sheets></workbook>',
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents:
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" s="1"/><c r="B1"><v>42</v></c></row></sheetData></worksheet>',
        },
      ],
      fixedDate,
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, {
      blockId: "sparse",
      title: "Sparse",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.block.sheets[0]?.rows[0]?.cells).toEqual([null, 42]);
  });

  it("preserves cached values with a warning when an XLSX formula uses unsupported syntax", () => {
    const fixedDate = new Date("2026-01-01T00:00:00.000Z");
    const workbook = buildSupportBundleZip(
      [
        {
          path: "xl/workbook.xml",
          contents:
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Rates" sheetId="1" r:id="rId1"/></sheets></workbook>',
        },
        {
          path: "xl/_rels/workbook.xml.rels",
          contents:
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        },
        {
          path: "xl/worksheets/sheet1.xml",
          contents:
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><f>100*10%</f><v>10</v></c></row></sheetData></worksheet>',
        },
      ],
      fixedDate,
    );
    const parsed = parseCanvasSpreadsheetXlsx(workbook, {
      blockId: "unsupported-syntax",
      title: "Rates",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.warnings.some((w) => w.includes("unsupported formula syntax"))).toBe(true);
    expect(spreadsheetCellDisplayValue(parsed.block.sheets[0]?.rows[0]?.cells[0])).toBe(10);
  });
});
