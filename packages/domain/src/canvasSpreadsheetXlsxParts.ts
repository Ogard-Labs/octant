import {
  CANVAS_MAX_SPREADSHEET_COLUMNS,
  CANVAS_MAX_SPREADSHEET_VALIDATION_VALUES,
  CanvasSpreadsheetCurrencyCode,
  type CanvasNumberFormat,
  type CanvasSpreadsheetColumn,
  type CanvasSpreadsheetSheet,
  type CanvasSpreadsheetTotal,
  type CanvasSpreadsheetValidation,
} from "@octant/contracts/canvas";
import type { CanvasPaperLook } from "./canvasLooks";
import {
  ooxmlAttribute,
  ooxmlEachElement,
  ooxmlFirstElement,
  ooxmlStartTag,
  ooxmlTags,
  ooxmlText,
  ooxmlTexts,
} from "./canvasOoxmlArchive";
import {
  columnLettersToIndex,
  indexToColumnLetters,
  parseRangeRef,
} from "./canvasSpreadsheetFormula";

/**
 * The parts of an XLSX workbook that carry a sheet's look and tools: number
 * formats and dates, the header, banding, the totals row, frozen panes, column
 * widths, data bars, and validation. Each is written by one function and read
 * back by its pair, so a workbook Octant writes reopens as the sheet it was.
 *
 * The readers are pure string work over XML the importer has already bounded
 * and checked; nothing here follows a reference out of the file. They read
 * through the Office scanner, which finds each tag with indexOf and never
 * returns to text it has read, so a part costs its length however it is
 * written.
 */

export function escapeXlsxText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** Each start tag named `name` in `xml`, whole, in order. */
function* startTags(xml: string, name: string): Generator<string, void, undefined> {
  for (const tag of ooxmlTags(xml)) {
    if (tag.name === name && tag.kind !== "close") yield xml.slice(tag.start, tag.end);
  }
}

// ── Dates ──────────────────────────────────────────────────────────────────

const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;
/**
 * Excel counts 1900 as a leap year, so a serial below 61 (1 March 1900) is not
 * the day it names. Earlier dates travel as text.
 */
const FIRST_FAITHFUL_SERIAL = 61;
const LAST_SERIAL = 2_958_465;

/** The serial Excel stores for an ISO calendar date, when it can store it faithfully. */
export function isoDateToExcelSerial(text: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  const serial = Math.round((time - EXCEL_EPOCH_UTC) / DAY_MS);
  return serial >= FIRST_FAITHFUL_SERIAL && serial <= LAST_SERIAL ? serial : undefined;
}

/** The ISO calendar date an Excel serial names; a time of day is dropped. */
export function excelSerialToIsoDate(serial: number): string | undefined {
  if (!Number.isFinite(serial)) return undefined;
  const whole = Math.floor(serial);
  if (whole < FIRST_FAITHFUL_SERIAL || whole > LAST_SERIAL) return undefined;
  return new Date(EXCEL_EPOCH_UTC + whole * DAY_MS).toISOString().slice(0, 10);
}

// ── Number formats ─────────────────────────────────────────────────────────

const CURRENCY_SYMBOLS: ReadonlyArray<readonly [CanvasSpreadsheetCurrencyCode, string]> = [
  ["USD", "$"],
  ["EUR", "€"],
  ["GBP", "£"],
  ["JPY", "¥"],
];
const DATE_FORMAT = "yyyy-mm-dd";
const PERCENT_FORMAT = "0.0%";
const COMPACT_FORMAT = '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0';

/**
 * The Excel number format a column's values are drawn in, the way the grid
 * draws them; undefined for General. `wholeNumbers` says whether every number
 * in the column is whole, so a grouped format shows no decimals it never needs.
 */
export function xlsxColumnNumberFormat(
  column: CanvasSpreadsheetColumn,
  wholeNumbers: boolean,
): string | undefined {
  switch (column.type) {
    case "date":
      return DATE_FORMAT;
    case "percent":
      return PERCENT_FORMAT;
    case "currency": {
      const code = column.currencyCode ?? "USD";
      const digits = code === "JPY" ? "#,##0" : "#,##0.00";
      const symbol = CURRENCY_SYMBOLS.find(([each]) => each === code)?.[1];
      return symbol === undefined ? `"${code} "${digits}` : `"${symbol}"${digits}`;
    }
    case "number":
      switch (column.format) {
        case "number":
          return wholeNumbers ? "#,##0" : "#,##0.00";
        case "compact":
          return COMPACT_FORMAT;
        case "percent":
          return PERCENT_FORMAT;
        default:
          return undefined;
      }
    default:
      return undefined;
  }
}

/** What a cell's number format says its numbers are, as the importer reads it back. */
export type XlsxFormatClass =
  | { readonly kind: "date" }
  | { readonly kind: "percent" }
  | { readonly kind: "currency"; readonly code: CanvasSpreadsheetCurrencyCode }
  | { readonly kind: "number"; readonly format: Extract<CanvasNumberFormat, "number" | "compact"> };

const BUILTIN_DATE_FORMATS: ReadonlySet<number> = new Set([14, 15, 16, 17, 22]);
const BUILTIN_PERCENT_FORMATS: ReadonlySet<number> = new Set([9, 10]);
const BUILTIN_GROUPED_FORMATS: ReadonlySet<number> = new Set([3, 4]);

export function xlsxFormatClass(id: number, code: string | undefined): XlsxFormatClass | undefined {
  if (BUILTIN_DATE_FORMATS.has(id)) return { kind: "date" };
  if (BUILTIN_PERCENT_FORMATS.has(id)) return { kind: "percent" };
  if (BUILTIN_GROUPED_FORMATS.has(id)) return { kind: "number", format: "number" };
  if (code === undefined) return undefined;
  if (/0,{1,2}"[KM]"/u.test(code)) return { kind: "number", format: "compact" };
  // Quoted text, bracketed conditions and locales, and escaped characters are
  // read for a currency only, never as the parts of a date.
  const bare = code
    .replace(/"[^"]*"/gu, "")
    .replace(/\[[^\]]*\]/gu, "")
    .replace(/\\./gu, "");
  if (bare.includes("%")) return { kind: "percent" };
  if (/[yd]/iu.test(bare)) return { kind: "date" };
  const symbol = CURRENCY_SYMBOLS.find(([, each]) => code.includes(each));
  if (symbol !== undefined) return { kind: "currency", code: symbol[0] };
  const quotedCode = CanvasSpreadsheetCurrencyCode.literals.find((each) =>
    new RegExp(`"\\s*${each}\\s*"`, "u").test(code),
  );
  if (quotedCode !== undefined) return { kind: "currency", code: quotedCode };
  if (bare.includes("#,#")) return { kind: "number", format: "number" };
  return undefined;
}

const MAX_NUMBER_FORMATS = 256;
const MAX_CELL_STYLES = 4096;

/**
 * The format class of each cell style in a workbook's styles part, by the
 * index a cell's `s` attribute names.
 */
export function readXlsxStyleClasses(
  stylesXml: string | undefined,
): ReadonlyArray<XlsxFormatClass | undefined> {
  if (stylesXml === undefined) return [];
  const codes = new Map<number, string>();
  for (const tag of startTags(stylesXml, "numFmt")) {
    if (codes.size >= MAX_NUMBER_FORMATS) break;
    const id = Number.parseInt(ooxmlAttribute(tag, "numFmtId") ?? "", 10);
    const code = ooxmlAttribute(tag, "formatCode");
    if (Number.isInteger(id) && code !== undefined) codes.set(id, code);
  }
  const cellXfs = ooxmlFirstElement(stylesXml, "cellXfs")?.inner ?? "";
  const classes: Array<XlsxFormatClass | undefined> = [];
  for (const tag of startTags(cellXfs, "xf")) {
    if (classes.length >= MAX_CELL_STYLES) break;
    const id = Number.parseInt(ooxmlAttribute(tag, "numFmtId") ?? "0", 10);
    classes.push(Number.isInteger(id) ? xlsxFormatClass(id, codes.get(id)) : undefined);
  }
  return classes;
}

// ── Styles ─────────────────────────────────────────────────────────────────

const DEFAULT_BAND = "F2F2F2";
const DEFAULT_TOTAL_RULE = "A6A6A6";
const DEFAULT_BAR = "638EC6";
const FIRST_CUSTOM_FORMAT = 164;

/** The `s` attributes a workbook's cells wear and the styles part that defines them. */
export interface XlsxStyleBook {
  /** Undefined when the workbook needs no styles part: values only, as before. */
  readonly stylesXml: string | undefined;
  readonly header: string;
  readonly body: (sheetIndex: number, col: number) => string;
  readonly total: (sheetIndex: number, col: number) => string;
  /** The differential style a banded sheet's rows wear, when any sheet is banded. */
  readonly bandStyle: number | undefined;
  readonly barColor: string;
}

function wholeNumbersIn(sheet: CanvasSpreadsheetSheet, col: number): boolean {
  return sheet.rows.every((row) => {
    const cell = row.cells[col];
    return typeof cell !== "number" || Number.isInteger(cell);
  });
}

/**
 * Builds the cell styles for a workbook: the look's faces and colours, the
 * header, each column's number format, and the totals row in bold above a
 * rule. A workbook with no look and nothing to format needs none.
 */
export function xlsxStyleBook(
  look: CanvasPaperLook,
  sheets: ReadonlyArray<CanvasSpreadsheetSheet>,
): XlsxStyleBook {
  const formats = sheets.map((sheet) =>
    sheet.columns.map((column, col) => xlsxColumnNumberFormat(column, wholeNumbersIn(sheet, col))),
  );
  const anyFormat = formats.some((sheet) => sheet.some((format) => format !== undefined));
  const anyTotal = sheets.some((sheet) =>
    sheet.columns.some((column) => column.total !== undefined),
  );
  const anyBand = sheets.some((sheet) => sheet.banded === true);
  const barColor = look.link ?? DEFAULT_BAR;
  if (Object.keys(look).length === 0 && !anyFormat && !anyTotal && !anyBand) {
    return {
      stylesXml: undefined,
      header: "",
      body: () => "",
      total: () => "",
      bandStyle: undefined,
      barColor,
    };
  }

  const customFormats = new Map<string, number>();
  const formatId = (code: string | undefined): number => {
    if (code === undefined) return 0;
    const known = customFormats.get(code);
    if (known !== undefined) return known;
    const id = FIRST_CUSTOM_FORMAT + customFormats.size;
    customFormats.set(code, id);
    return id;
  };

  const headerRule = look.rule === undefined ? undefined : 1;
  const totalRule = headerRule === undefined ? 1 : 2;
  const headerFill = look.band === undefined ? 0 : 2;
  const xfs: string[] = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    `<xf numFmtId="0" fontId="1" fillId="${String(headerFill)}" borderId="${String(headerRule ?? 0)}" xfId="0" applyFont="1" applyFill="${headerFill === 0 ? "0" : "1"}" applyBorder="${headerRule === undefined ? "0" : "1"}"/>`,
  ];
  const xfIndex = new Map<string, number>();
  const style = (numFmtId: number, totalRow: boolean): number => {
    if (numFmtId === 0 && !totalRow) return 0;
    const key = `${String(numFmtId)}:${totalRow ? "total" : "body"}`;
    const known = xfIndex.get(key);
    if (known !== undefined) return known;
    const index = xfs.length;
    xfs.push(
      totalRow
        ? `<xf numFmtId="${String(numFmtId)}" fontId="2" fillId="0" borderId="${String(totalRule)}" xfId="0" applyNumberFormat="${numFmtId === 0 ? "0" : "1"}" applyFont="1" applyBorder="1"/>`
        : `<xf numFmtId="${String(numFmtId)}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`,
    );
    xfIndex.set(key, index);
    return index;
  };
  const bodyStyles = formats.map((sheet) => sheet.map((code) => style(formatId(code), false)));
  const totalStyles = formats.map((sheet) => sheet.map((code) => style(formatId(code), true)));
  const attr = (index: number | undefined) =>
    index === undefined || index === 0 ? "" : ` s="${String(index)}"`;

  const font = (face: string | undefined, ink: string | undefined, bold: boolean) =>
    `<font>${bold ? "<b/>" : ""}<sz val="11"/>${ink === undefined ? "" : `<color rgb="FF${ink}"/>`}<name val="${escapeXlsxText(face ?? "Calibri")}"/></font>`;
  const fill = (color: string) =>
    `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  const fills = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    ...(look.band === undefined ? [] : [fill(look.band)]),
  ];
  const borders = [
    "<border><left/><right/><top/><bottom/><diagonal/></border>",
    ...(look.rule === undefined
      ? []
      : [
          `<border><left/><right/><top/><bottom style="thin"><color rgb="FF${look.rule}"/></bottom><diagonal/></border>`,
        ]),
    `<border><left/><right/><top style="thin"><color rgb="FF${look.rule ?? DEFAULT_TOTAL_RULE}"/></top><bottom/><diagonal/></border>`,
  ];
  const numFmts = [...customFormats.entries()]
    .map(([code, id]) => `<numFmt numFmtId="${String(id)}" formatCode="${escapeXlsxText(code)}"/>`)
    .join("");
  const dxfs = anyBand
    ? `<dxfs count="1"><dxf><fill><patternFill patternType="solid"><bgColor rgb="FF${look.band ?? DEFAULT_BAND}"/></patternFill></fill></dxf></dxfs>`
    : "";

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${customFormats.size === 0 ? "" : `<numFmts count="${String(customFormats.size)}">${numFmts}</numFmts>`}
  <fonts count="3">${font(look.bodyFont, look.text, false)}${font(look.headingFont ?? look.bodyFont, look.heading, true)}${font(look.bodyFont, look.text, true)}</fonts>
  <fills count="${String(fills.length)}">${fills.join("")}</fills>
  <borders count="${String(borders.length)}">${borders.join("")}</borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="${String(xfs.length)}">${xfs.join("")}</cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  ${dxfs}
</styleSheet>`;

  return {
    stylesXml,
    header: ' s="1"',
    body: (sheetIndex, col) => attr(bodyStyles[sheetIndex]?.[col]),
    total: (sheetIndex, col) => attr(totalStyles[sheetIndex]?.[col]),
    bandStyle: anyBand ? 0 : undefined,
    barColor,
  };
}

// ── Worksheet parts ────────────────────────────────────────────────────────

/**
 * The sheet's view: the header row is always held in place, as the grid holds
 * it, with the sheet's own frozen rows under it and frozen columns beside it.
 */
export function xlsxSheetViewXml(sheet: CanvasSpreadsheetSheet): string {
  const ySplit = 1 + (sheet.frozenRows ?? 0);
  const xSplit = sheet.frozenColumns ?? 0;
  const pane = xSplit > 0 ? "bottomRight" : "bottomLeft";
  const topLeft = `${indexToColumnLetters(xSplit)}${String(ySplit + 1)}`;
  return `<sheetViews><sheetView workbookViewId="0"><pane${xSplit > 0 ? ` xSplit="${String(xSplit)}"` : ""} ySplit="${String(ySplit)}" topLeftCell="${topLeft}" activePane="${pane}" state="frozen"/><selection pane="${pane}"/></sheetView></sheetViews>`;
}

/** Pixels to Excel's column width, counted in the default face's digit widths. */
const PIXELS_PER_WIDTH_UNIT = 7;

export function xlsxColsXml(sheet: CanvasSpreadsheetSheet): string {
  const cols = sheet.columns.flatMap((column, index) =>
    column.widthPx === undefined
      ? []
      : [
          `<col min="${String(index + 1)}" max="${String(index + 1)}" width="${String(Math.round((column.widthPx / PIXELS_PER_WIDTH_UNIT) * 100) / 100)}" customWidth="1"/>`,
        ],
  );
  return cols.length === 0 ? "" : `<cols>${cols.join("")}</cols>`;
}

/** Excel's band rule: every other row from the third, as the grid bands them. */
const BAND_FORMULA = "MOD(ROW(),2)=1";

/**
 * Banding and data bars as conditional formats. A sheet's ranges count its
 * first data row as row 1, and the workbook puts the header there, so every
 * range moves down one row.
 */
export function xlsxConditionalFormattingXml(
  sheet: CanvasSpreadsheetSheet,
  bandStyle: number | undefined,
  barColor: string,
): string {
  const parts: string[] = [];
  let priority = 1;
  if (sheet.banded === true && bandStyle !== undefined) {
    const last = indexToColumnLetters(sheet.columns.length - 1);
    parts.push(
      `<conditionalFormatting sqref="A2:${last}${String(Math.max(2, sheet.rows.length + 1))}"><cfRule type="expression" dxfId="${String(bandStyle)}" priority="${String(priority)}"><formula>${BAND_FORMULA}</formula></cfRule></conditionalFormatting>`,
    );
    priority += 1;
  }
  for (const rule of sheet.dataBars ?? []) {
    const range = parseRangeRef(rule.range);
    if (range === undefined || range.sheetName !== undefined) continue;
    const sqref = `${indexToColumnLetters(range.startCol)}${String(range.startRow + 2)}:${indexToColumnLetters(range.endCol)}${String(range.endRow + 2)}`;
    parts.push(
      `<conditionalFormatting sqref="${sqref}"><cfRule type="dataBar" priority="${String(priority)}"><dataBar><cfvo type="num" val="0"/><cfvo type="max"/><color rgb="FF${barColor}"/></dataBar></cfRule></conditionalFormatting>`,
    );
    priority += 1;
  }
  return parts.join("");
}

/** Excel's list rule is one quoted, comma-separated literal of at most this many characters. */
const MAX_LIST_LITERAL = 255;

/**
 * Each column's rule over its data rows. A value outside one is warned about
 * and kept, as the grid marks it and keeps it. A list whose values hold a comma
 * or a quote cannot be written as Excel's literal and is left out.
 */
export function xlsxDataValidationsXml(sheet: CanvasSpreadsheetSheet): string {
  const lastRow = Math.max(2, sheet.rows.length + 1);
  const items = sheet.columns.flatMap((column, index) => {
    const rule = column.validation;
    if (rule === undefined) return [];
    const letters = indexToColumnLetters(index);
    const sqref = `${letters}2:${letters}${String(lastRow)}`;
    if (rule.kind === "list") {
      const literal = rule.values.join(",");
      if (
        literal.length > MAX_LIST_LITERAL ||
        rule.values.some((value) => value.includes(",") || value.includes('"'))
      ) {
        return [];
      }
      return [
        `<dataValidation type="list" errorStyle="warning" allowBlank="1" showErrorMessage="1" sqref="${sqref}"><formula1>${escapeXlsxText(`"${literal}"`)}</formula1></dataValidation>`,
      ];
    }
    const [operator, first, second] =
      rule.minimum !== undefined && rule.maximum !== undefined
        ? (["between", rule.minimum, rule.maximum] as const)
        : rule.minimum !== undefined
          ? (["greaterThanOrEqual", rule.minimum, undefined] as const)
          : (["lessThanOrEqual", rule.maximum, undefined] as const);
    return [
      `<dataValidation type="decimal" operator="${operator}" errorStyle="warning" allowBlank="1" showErrorMessage="1" sqref="${sqref}"><formula1>${String(first)}</formula1>${second === undefined ? "" : `<formula2>${String(second)}</formula2>`}</dataValidation>`,
    ];
  });
  return items.length === 0
    ? ""
    : `<dataValidations count="${String(items.length)}">${items.join("")}</dataValidations>`;
}

const TOTAL_FUNCTIONS: ReadonlyArray<readonly [CanvasSpreadsheetTotal, string]> = [
  ["sum", "SUM"],
  ["average", "AVERAGE"],
  ["count", "COUNTA"],
  ["min", "MIN"],
  ["max", "MAX"],
];

/** A totals cell's formula over its column's data rows. */
export function xlsxTotalFormula(
  total: CanvasSpreadsheetTotal,
  col: number,
  rowCount: number,
): string {
  const name = TOTAL_FUNCTIONS.find(([each]) => each === total)?.[1] ?? "SUM";
  const letters = indexToColumnLetters(col);
  return `${name}(${letters}2:${letters}${String(rowCount + 1)})`;
}

/**
 * The workbook name that marks a sheet's totals row, so the importer reads it
 * back as totals rather than as a row of data. Hidden, scoped to its sheet.
 */
export const XLSX_TOTALS_NAME = "OctantTotals";

export function xlsxTotalsDefinedName(
  sheetIndex: number,
  sheetName: string,
  columnCount: number,
  row: number,
): string {
  const quoted = `'${sheetName.replaceAll("'", "''")}'`;
  const last = indexToColumnLetters(columnCount - 1);
  return `<definedName name="${XLSX_TOTALS_NAME}" localSheetId="${String(sheetIndex)}" hidden="1">${escapeXlsxText(`${quoted}!$A$${String(row)}:$${last}$${String(row)}`)}</definedName>`;
}

/**
 * A workbook name for one of the block's named ranges, scoped to the whole
 * workbook as the block's names are. A sheet's first row is the header, so
 * the range's rows sit one further down than the sheet counts them.
 */
export function xlsxRangeDefinedName(
  name: string,
  sheetName: string,
  range: {
    readonly startCol: number;
    readonly startRow: number;
    readonly endCol: number;
    readonly endRow: number;
  },
): string {
  const quoted = `'${sheetName.replaceAll("'", "''")}'`;
  const corner = (col: number, row: number) => `$${indexToColumnLetters(col)}$${String(row + 2)}`;
  const reference =
    range.startCol === range.endCol && range.startRow === range.endRow
      ? corner(range.startCol, range.startRow)
      : `${corner(range.startCol, range.startRow)}:${corner(range.endCol, range.endRow)}`;
  return `<definedName name="${escapeXlsxText(name)}">${escapeXlsxText(`${quoted}!${reference}`)}</definedName>`;
}

/** A workbook-wide name for a range of one sheet, as the workbook writes it; rows count from 1. */
export interface XlsxRangeName {
  readonly name: string;
  readonly sheetName: string;
  readonly startCol: number;
  readonly startRow: number;
  readonly endCol: number;
  readonly endRow: number;
}

/**
 * The workbook's own names for ranges: workbook-wide, shown, and naming a
 * cell or a rectangle on one sheet. A name scoped to a sheet, a hidden one
 * (such as a print area or Octant's totals marker), or one that names a
 * formula or a constant is left out.
 */
export function readXlsxRangeNames(workbookXml: string): ReadonlyArray<XlsxRangeName> {
  const names: XlsxRangeName[] = [];
  for (const element of ooxmlEachElement(workbookXml, "definedName")) {
    const name = ooxmlAttribute(element.startTag, "name");
    if (
      name === undefined ||
      name.startsWith("_xlnm.") ||
      ooxmlAttribute(element.startTag, "localSheetId") !== undefined ||
      ooxmlAttribute(element.startTag, "hidden") === "1"
    ) {
      continue;
    }
    const reference = ooxmlText(element.inner).trim();
    const bang = reference.lastIndexOf("!");
    if (bang <= 0) continue;
    let sheetName = reference.slice(0, bang);
    if (sheetName.startsWith("'") && sheetName.endsWith("'") && sheetName.length >= 2) {
      sheetName = sheetName.slice(1, -1).replaceAll("''", "'");
    }
    const range = parseRangeRef(reference.slice(bang + 1));
    if (range === undefined) continue;
    names.push({
      name,
      sheetName,
      startCol: range.startCol,
      startRow: range.startRow + 1,
      endCol: range.endCol,
      endRow: range.endRow + 1,
    });
  }
  return names;
}

// ── Reading a worksheet's parts back ────────────────────────────────────────

/** The rows each sheet's totals name marks, by sheet index, counted from 1. */
export function readXlsxTotalsRows(workbookXml: string): ReadonlyMap<number, number> {
  const rows = new Map<number, number>();
  for (const element of ooxmlEachElement(workbookXml, "definedName")) {
    if (ooxmlAttribute(element.startTag, "name") !== XLSX_TOTALS_NAME) continue;
    const sheetIndex = Number.parseInt(ooxmlAttribute(element.startTag, "localSheetId") ?? "", 10);
    const ref = ooxmlText(element.inner);
    const rowMatch = /!\$?[A-Z]{1,3}\$?(\d{1,7})(?::\$?[A-Z]{1,3}\$?(\d{1,7}))?$/u.exec(ref);
    if (!Number.isInteger(sheetIndex) || rowMatch === null) continue;
    if (rowMatch[2] !== undefined && rowMatch[2] !== rowMatch[1]) continue;
    rows.set(sheetIndex, Number(rowMatch[1]));
  }
  return rows;
}

/** The total a totals cell's formula reads, when it is one Octant writes. */
export function xlsxTotalOfFormula(formula: string): CanvasSpreadsheetTotal | undefined {
  const match =
    /^=\s*([A-Z]+)\(\s*\$?([A-Z]{1,3})\$?\d+\s*:\s*\$?([A-Z]{1,3})\$?\d+\s*\)\s*$/iu.exec(formula);
  if (match === null || match[2]?.toUpperCase() !== match[3]?.toUpperCase()) return undefined;
  const name = match[1]?.toUpperCase();
  return TOTAL_FUNCTIONS.find(([, each]) => each === name)?.[0];
}

/** A worksheet's own parts, as the importer reads them back; rows and columns count from 0. */
export interface XlsxSheetParts {
  readonly frozenRows: number;
  readonly frozenColumns: number;
  readonly widths: ReadonlyMap<number, number>;
  readonly banded: boolean;
  /** Each data bar rule's range as the workbook writes it, such as `C2:C9`. */
  readonly dataBars: ReadonlyArray<string>;
  readonly validations: ReadonlyArray<{
    readonly col: number;
    readonly firstRow: number;
    readonly rule: CanvasSpreadsheetValidation;
  }>;
}

const MAX_PART_ITEMS = 256;
const MIN_WIDTH_PX = 48;
const MAX_WIDTH_PX = 480;

function finite(text: string | undefined): number | undefined {
  if (text === undefined || !/^\s*-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\s*$/u.test(text)) {
    return undefined;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

function readListLiteral(formula: string | undefined): ReadonlyArray<string> | undefined {
  if (formula === undefined) return undefined;
  const literal = /^\s*"([^"]*)"\s*$/u.exec(formula)?.[1];
  if (literal === undefined) return undefined;
  const values = [
    ...new Set(
      literal
        .split(",")
        .map((value) => value.trim().slice(0, 120))
        .filter((value) => value.length > 0),
    ),
  ];
  return values.length === 0
    ? undefined
    : values.slice(0, CANVAS_MAX_SPREADSHEET_VALIDATION_VALUES);
}

function readRangeRule(
  operator: string | undefined,
  first: number | undefined,
  second: number | undefined,
): CanvasSpreadsheetValidation | undefined {
  switch (operator ?? "between") {
    case "between":
      return first === undefined || second === undefined || first > second
        ? undefined
        : { kind: "range", minimum: first, maximum: second };
    case "greaterThanOrEqual":
      return first === undefined ? undefined : { kind: "range", minimum: first };
    case "lessThanOrEqual":
      return first === undefined ? undefined : { kind: "range", maximum: first };
    default:
      return undefined;
  }
}

/** The rule Octant writes for banded rows: every other row by its parity. */
const BANDING_FORMULA = /^\s*MOD\(\s*ROW\(\s*\)\s*,\s*2\s*\)\s*=\s*[01]\s*$/iu;

/** Reads a worksheet's frozen panes, column widths, banding, data bars, and validation. */
export function readXlsxSheetParts(sheetXml: string): XlsxSheetParts {
  const pane = ooxmlStartTag(sheetXml, "pane") ?? "";
  const state = ooxmlAttribute(pane, "state");
  const frozen = state === "frozen" || state === "frozenSplit";
  const frozenRows = frozen
    ? Math.max(0, Math.trunc(finite(ooxmlAttribute(pane, "ySplit")) ?? 0))
    : 0;
  const frozenColumns = frozen
    ? Math.max(0, Math.trunc(finite(ooxmlAttribute(pane, "xSplit")) ?? 0))
    : 0;

  const widths = new Map<number, number>();
  for (const tag of startTags(sheetXml, "col")) {
    if (widths.size >= CANVAS_MAX_SPREADSHEET_COLUMNS) break;
    const custom = ooxmlAttribute(tag, "customWidth");
    if (custom !== "1" && custom !== "true") continue;
    const min = Math.trunc(finite(ooxmlAttribute(tag, "min")) ?? 0);
    const max = Math.trunc(finite(ooxmlAttribute(tag, "max")) ?? 0);
    const width = finite(ooxmlAttribute(tag, "width"));
    if (width === undefined || min < 1 || max < min) continue;
    const px = Math.min(
      MAX_WIDTH_PX,
      Math.max(MIN_WIDTH_PX, Math.round(width * PIXELS_PER_WIDTH_UNIT)),
    );
    for (let col = min; col <= Math.min(max, CANVAS_MAX_SPREADSHEET_COLUMNS); col += 1) {
      widths.set(col - 1, px);
    }
  }

  let banded = false;
  const dataBars: string[] = [];
  let formats = 0;
  for (const element of ooxmlEachElement(sheetXml, "conditionalFormatting")) {
    formats += 1;
    if (formats > MAX_PART_ITEMS) break;
    const sqref = (ooxmlAttribute(element.startTag, "sqref") ?? "").trim().split(/\s+/u)[0] ?? "";
    const types = new Set(
      [...startTags(element.inner, "cfRule")].map((rule) => ooxmlAttribute(rule, "type")),
    );
    if (types.has("dataBar") && sqref.length > 0) {
      dataBars.push(sqref);
    } else if (
      types.has("expression") &&
      ooxmlTexts(element.inner, "formula").some((formula) => BANDING_FORMULA.test(formula))
    ) {
      banded = true;
    }
  }

  const validations: Array<XlsxSheetParts["validations"][number]> = [];
  let rules = 0;
  for (const element of ooxmlEachElement(sheetXml, "dataValidation")) {
    rules += 1;
    if (rules > MAX_PART_ITEMS) break;
    const attrs = element.startTag;
    const sqref = (ooxmlAttribute(attrs, "sqref") ?? "").trim();
    const range = /^([A-Z]{1,3})(\d{1,7})(?::([A-Z]{1,3})\d{1,7})?$/u.exec(sqref);
    if (range === null || (range[3] !== undefined && range[3] !== range[1])) continue;
    const formula1 = ooxmlTexts(element.inner, "formula1")[0];
    const formula2 = ooxmlTexts(element.inner, "formula2")[0];
    const type = ooxmlAttribute(attrs, "type");
    let rule: CanvasSpreadsheetValidation | undefined;
    if (type === "list") {
      const values = readListLiteral(formula1);
      const [first, ...rest] = values ?? [];
      rule = first === undefined ? undefined : { kind: "list", values: [first, ...rest] };
    } else if (type === "decimal" || type === "whole") {
      rule = readRangeRule(ooxmlAttribute(attrs, "operator"), finite(formula1), finite(formula2));
    }
    if (rule === undefined) continue;
    validations.push({
      col: columnLettersToIndex(range[1] ?? ""),
      firstRow: Number(range[2]) - 1,
      rule,
    });
  }

  return { frozenRows, frozenColumns, widths, banded, dataBars, validations };
}

// ── Function names ─────────────────────────────────────────────────────────

/**
 * Functions Excel added after its 2007 file format, which a workbook names
 * with the `_xlfn.` prefix so an older reader shows their cached value. The
 * 2007 format's own functions, `AVERAGEIFS`, `SUMIFS`, and `COUNTIFS` among
 * them, take no prefix.
 */
const PREFIXED_FUNCTIONS: ReadonlySet<string> = new Set([
  "CONCAT",
  "DAYS",
  "FORECAST.LINEAR",
  "IFNA",
  "IFS",
  "MAXIFS",
  "MINIFS",
  "MODE.SNGL",
  "PERCENTILE.INC",
  "QUARTILE.INC",
  "RANK.EQ",
  "STDEV.P",
  "STDEV.S",
  "SWITCH",
  "TEXTJOIN",
  "UNICHAR",
  "UNICODE",
  "VAR.P",
  "VAR.S",
  "XLOOKUP",
  "XOR",
]);

/** Applies a change to a formula's code, leaving its quoted text and quoted sheet names as they are. */
function mapFormulaCode(formula: string, change: (code: string) => string): string {
  const parts = formula.split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/u);
  return parts.map((part, index) => (index % 2 === 1 ? part : change(part))).join("");
}

/** A formula as a workbook writes it, with Excel's prefix on its newer functions. */
export function xlsxFormulaWithPrefixes(formula: string): string {
  return mapFormulaCode(formula, (code) =>
    code.replace(
      /(^|[^A-Za-z0-9_.$])([A-Za-z][A-Za-z0-9.]*)(?=\s*\()/gu,
      (whole, lead: string, name: string) =>
        PREFIXED_FUNCTIONS.has(name.toUpperCase()) ? `${lead}_xlfn.${name}` : whole,
    ),
  );
}

/** A workbook's formula with Excel's function prefixes taken off. */
export function xlsxFormulaWithoutPrefixes(formula: string): string {
  return mapFormulaCode(formula, (code) => code.replace(/_xl(?:fn|ws)\./giu, ""));
}
