import { describe, expect, it } from "vitest";
import {
  excelSerialToIsoDate,
  isoDateToExcelSerial,
  readXlsxCellFormats,
  readXlsxDifferentialFills,
  readXlsxSheetParts,
  readXlsxStyleClasses,
  readXlsxToneRuleFormula,
  readXlsxTotalsRows,
  xlsxFormatClass,
  xlsxFormulaWithoutPrefixes,
  xlsxFormulaWithPrefixes,
  xlsxTotalOfFormula,
} from "./canvasSpreadsheetXlsxParts";

describe("XLSX dates", () => {
  it("writes a calendar date as Excel's serial and reads it back", () => {
    expect(isoDateToExcelSerial("2026-03-01")).toBe(46082);
    expect(excelSerialToIsoDate(46082)).toBe("2026-03-01");
    expect(excelSerialToIsoDate(45000.75)).toBe("2023-03-15");
    expect(isoDateToExcelSerial("1900-03-01")).toBe(61);
  });

  it("keeps dates Excel cannot store faithfully, and non-dates, as they are", () => {
    expect(isoDateToExcelSerial("1900-02-28")).toBeUndefined();
    expect(isoDateToExcelSerial("2026-02-30")).toBeUndefined();
    expect(isoDateToExcelSerial("March 1")).toBeUndefined();
    expect(excelSerialToIsoDate(60)).toBeUndefined();
    expect(excelSerialToIsoDate(3_000_000)).toBeUndefined();
  });
});

describe("XLSX number formats", () => {
  it("reads what a format says its numbers are", () => {
    expect(xlsxFormatClass(14, undefined)).toEqual({ kind: "date" });
    expect(xlsxFormatClass(10, undefined)).toEqual({ kind: "percent" });
    expect(xlsxFormatClass(4, undefined)).toEqual({ kind: "number", format: "number" });
    expect(xlsxFormatClass(164, "yyyy-mm-dd")).toEqual({ kind: "date" });
    expect(xlsxFormatClass(164, "[$-409]mmmm d, yyyy")).toEqual({ kind: "date" });
    expect(xlsxFormatClass(164, "0.0%")).toEqual({ kind: "percent" });
    expect(xlsxFormatClass(164, '"€"#,##0.00')).toEqual({ kind: "currency", code: "EUR" });
    expect(xlsxFormatClass(164, "[$$-409]#,##0.00")).toEqual({ kind: "currency", code: "USD" });
    expect(xlsxFormatClass(164, '"NOK "#,##0.00')).toEqual({ kind: "currency", code: "NOK" });
    expect(xlsxFormatClass(164, '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0')).toEqual({
      kind: "number",
      format: "compact",
    });
    expect(xlsxFormatClass(164, '0.00 "days"')).toBeUndefined();
    expect(xlsxFormatClass(164, "h:mm:ss")).toBeUndefined();
    expect(xlsxFormatClass(0, undefined)).toBeUndefined();
  });

  it("maps each cell style to its format's class", () => {
    const styles = `<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;£&quot;#,##0.00"/></numFmts><cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0"/><xf numFmtId="14" fontId="0" applyNumberFormat="1"/><xf numFmtId="164"/></cellXfs></styleSheet>`;
    expect(readXlsxStyleClasses(styles)).toEqual([
      undefined,
      { kind: "date" },
      { kind: "currency", code: "GBP" },
    ]);
    expect(readXlsxStyleClasses(undefined)).toEqual([]);
  });
});

/**
 * How long reading the unclosed parts below may take. Each part repeats a
 * tag hundreds of thousands of times, so a read whose time grows with the
 * square of its length runs for minutes on them; a read that grows with the
 * length took about two seconds on a loaded Windows runner. Ten seconds
 * leaves that runner room and still fails a read that scales badly.
 */
const UNCLOSED_PARTS_READ_CEILING_MS = 10_000;

describe("XLSX worksheet parts", () => {
  it("reads frozen panes, custom widths, banding, data bars, and validation", () => {
    const sheet = `<worksheet><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="3" topLeftCell="B4" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="22.86" customWidth="1"/><col min="2" max="3" width="9.14"/></cols><sheetData/><conditionalFormatting sqref="A2:C9"><cfRule type="expression" dxfId="0" priority="1"><formula>MOD(ROW(),2)=1</formula></cfRule></conditionalFormatting><conditionalFormatting sqref="C2:C9"><cfRule type="dataBar" priority="2"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar></cfRule></conditionalFormatting><dataValidations count="4"><dataValidation type="list" sqref="A2:A9"><formula1>&quot;Design, Platform,Design&quot;</formula1></dataValidation><dataValidation type="decimal" operator="between" sqref="C2:C9"><formula1>0</formula1><formula2>100</formula2></dataValidation><dataValidation type="list" sqref="B2:B9"><formula1>$F$1:$F$4</formula1></dataValidation><dataValidation type="whole" operator="lessThanOrEqual" sqref="D2:E9"><formula1>5</formula1></dataValidation></dataValidations></worksheet>`;
    const parts = readXlsxSheetParts(sheet);
    expect(parts.frozenRows).toBe(3);
    expect(parts.frozenColumns).toBe(1);
    expect([...parts.widths]).toEqual([[0, 160]]);
    expect(parts.banded).toBe(true);
    expect(parts.dataBars).toEqual(["C2:C9"]);
    // A list read from cells and a rule over two columns are not a column's rule.
    expect(parts.validations).toEqual([
      { col: 0, firstRow: 1, rule: { kind: "list", values: ["Design", "Platform"] } },
      { col: 2, firstRow: 1, rule: { kind: "range", minimum: 0, maximum: 100 } },
    ]);
  });

  it("reads nothing from a worksheet without those parts", () => {
    const parts = readXlsxSheetParts("<worksheet><sheetData/></worksheet>");
    expect(parts).toEqual({
      frozenRows: 0,
      frozenColumns: 0,
      widths: new Map(),
      banded: false,
      dataBars: [],
      toneRules: [],
      validations: [],
    });
  });

  it(
    "reads a worksheet written to repeat an unclosed part in time that grows with its length",
    () => {
      const parts = [
        "<numFmt numFmtId='1'".repeat(100_000),
        `<cellXfs>${"<xf numFmtId='14'".repeat(100_000)}`,
        "<col min='1'".repeat(100_000),
        "<pane state='frozen'".repeat(100_000),
        "<conditionalFormatting sqref='A1'><cfRule type='dataBar'>".repeat(50_000),
        "<dataValidation type='list' sqref='A1'><formula1>".repeat(50_000),
        "<definedName name='OctantTotals'>".repeat(100_000),
        "<conditionalFormatting sqref='A1'><cfRule type='expression' dxfId='0'><formula>".repeat(
          50_000,
        ),
        `<dxfs>${"<dxf><fill><patternFill><bgColor".repeat(100_000)}`,
        "<definedName name='OctantFormat_percent_1'>".repeat(100_000),
      ];
      const started = performance.now();
      for (const part of parts) {
        readXlsxStyleClasses(part);
        readXlsxSheetParts(part);
        readXlsxTotalsRows(part);
        readXlsxDifferentialFills(part);
        readXlsxCellFormats(part);
      }
      readXlsxToneRuleFormula(`${"NOT(".repeat(100_000)}LEN(A2)=0${")".repeat(100_000)}`);
      readXlsxToneRuleFormula(`ISNUMBER(SEARCH("${'""'.repeat(100_000)}",A2))`);
      expect(performance.now() - started).toBeLessThan(UNCLOSED_PARTS_READ_CEILING_MS);
      // The test's own time limit sits past the ceiling, so a slow read fails
      // on the ceiling with its time rather than on the runner's limit.
    },
    3 * UNCLOSED_PARTS_READ_CEILING_MS,
  );

  it("leaves out a tone rule whose words a sheet's label cannot hold", () => {
    expect(readXlsxToneRuleFormula('ISNUMBER(SEARCH("kr",B2))')).toEqual({
      predicate: "contains",
      value: "kr",
    });
    expect(readXlsxToneRuleFormula('ISNUMBER(SEARCH(" kr",B2))')).toBeUndefined();
    expect(readXlsxToneRuleFormula('LOWER(C2&"")="done "')).toBeUndefined();
    // A label holds 512 bytes, so 200 three-byte characters are too many.
    expect(readXlsxToneRuleFormula(`ISNUMBER(SEARCH("${"€".repeat(200)}",B2))`)).toBeUndefined();
  });

  it("reads a part's attributes in either quote, as XML allows", () => {
    const parts = readXlsxSheetParts(
      "<worksheet><sheetViews><sheetView><pane ySplit='2' state='frozen'/></sheetView></sheetViews></worksheet>",
    );
    expect(parts.frozenRows).toBe(2);
  });

  it("finds a sheet's totals row by its name and reads its totals", () => {
    const workbook = `<workbook><sheets/><definedNames><definedName name="OctantTotals" localSheetId="1" hidden="1">'Q1 &amp; Q2'!$A$9:$D$9</definedName><definedName name="Other" localSheetId="0">Plan!$A$1:$A$4</definedName></definedNames></workbook>`;
    expect([...readXlsxTotalsRows(workbook)]).toEqual([[1, 9]]);
    expect(xlsxTotalOfFormula("=SUM(C2:C8)")).toBe("sum");
    expect(xlsxTotalOfFormula("=COUNTA($B$2:$B$8)")).toBe("count");
    expect(xlsxTotalOfFormula("=SUM(C2:D8)")).toBeUndefined();
    expect(xlsxTotalOfFormula("=SUM(C2:C8)*2")).toBeUndefined();
    expect(xlsxTotalOfFormula("=MEDIAN(C2:C8)")).toBeUndefined();
  });
});

describe("XLSX function names", () => {
  it("prefixes Excel's newer functions and takes the prefix off again", () => {
    const formula = "IFS(A2>0,STDEV.S(B2:B9),TRUE,SUM(C2:C9))&\"IFS(x)\"&'XOR(1)'!A1";
    const written = xlsxFormulaWithPrefixes(formula);
    expect(written).toBe(
      "_xlfn.IFS(A2>0,_xlfn.STDEV.S(B2:B9),TRUE,SUM(C2:C9))&\"IFS(x)\"&'XOR(1)'!A1",
    );
    expect(xlsxFormulaWithoutPrefixes(written)).toBe(formula);
    expect(xlsxFormulaWithoutPrefixes("_xlfn._xlws.SORT(A1:A3)")).toBe("SORT(A1:A3)");
  });

  it("leaves the 2007 format's own functions unprefixed", () => {
    const formula = 'AVERAGEIFS(B2:B9,A2:A9,">1")+SUMIFS(B2:B9,A2:A9,1)+COUNTIFS(A2:A9,1)';
    expect(xlsxFormulaWithPrefixes(formula)).toBe(formula);
  });
});
