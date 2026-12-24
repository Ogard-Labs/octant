import {
  CANVAS_MAX_SPREADSHEET_CELL_FORMATS,
  CANVAS_MAX_SPREADSHEET_COLUMNS,
  CANVAS_MAX_SPREADSHEET_CONDITIONAL_FORMATS,
  CANVAS_MAX_SPREADSHEET_DATA_BARS,
  CANVAS_MAX_SPREADSHEET_NAMES,
  CANVAS_MAX_SPREADSHEET_ROWS,
  CANVAS_MAX_SPREADSHEET_SHEETS,
  CANVAS_SCHEMA_VERSION,
  canvasSpreadsheetNameIsValid,
  canvasSpreadsheetNamedRangeIsValid,
  decodeCanvasBlockId,
  decodeCanvasSpreadsheetBlock,
  type CanvasDefinition,
  type CanvasScalar,
  type CanvasSpreadsheetBlock,
  type CanvasSpreadsheetCellFormat,
  type CanvasSpreadsheetCellValue,
  type CanvasSpreadsheetColumn,
  type CanvasSpreadsheetConditionalFormat,
  type CanvasSpreadsheetDataBars,
  type CanvasSpreadsheetRow,
  type CanvasSpreadsheetSheet,
  type CanvasSpreadsheetTotal,
} from "@octant/contracts/canvas";
import {
  CANVAS_HTML_FILE_MAX_BYTES,
  canvasExportBodyByteLength,
} from "@octant/contracts/canvas-export";
import { isCanvasShareSafeText } from "@octant/contracts/canvas-share";
import { canvasExportStem } from "./canvasExportFolderPolicy";
import { canvasPaperLook, type CanvasPaperLook } from "./canvasLooks";
import { buildSupportBundleZip } from "./supportBundlePolicy";
import {
  ooxmlAttribute,
  ooxmlEachElement,
  ooxmlTags,
  ooxmlText,
  ooxmlTexts,
  readOoxmlArchive,
} from "./canvasOoxmlArchive";
import { spreadsheetSheetTotals, spreadsheetTotalsLabel } from "./canvasSpreadsheetSheetTools";
import {
  escapeXlsxText,
  excelSerialToIsoDate,
  isoDateToExcelSerial,
  readXlsxCellFormats,
  readXlsxDifferentialFills,
  readXlsxSheetParts,
  readXlsxStyleClasses,
  readXlsxRangeNames,
  readXlsxTotalsRows,
  xlsxCellFormatDefinedName,
  xlsxColsXml,
  xlsxConditionalFormattingXml,
  xlsxDataValidationsXml,
  xlsxFormulaWithoutPrefixes,
  xlsxFormulaWithPrefixes,
  xlsxSheetViewXml,
  xlsxStyleBook,
  xlsxTotalFormula,
  xlsxTotalOfFormula,
  xlsxRangeDefinedName,
  xlsxTotalsDefinedName,
  xlsxToneOfFill,
  type XlsxFormatClass,
} from "./canvasSpreadsheetXlsxParts";
import {
  columnLettersToIndex,
  evaluateCanvasSpreadsheet,
  extractFormulaFunctionNames,
  indexToColumnLetters,
  isFormulaCell,
  isValidSpreadsheetFormulaSyntax,
  parseRangeRef,
  rewriteFormulaSheetNames,
  shiftFormulaRowRefs,
  spreadsheetCellDisplayValue,
  spreadsheetNamedRanges,
  SUPPORTED_SPREADSHEET_FUNCTIONS,
  type SpreadsheetNamedRanges,
} from "./canvasSpreadsheetFormula";

export const SPREADSHEET_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const SPREADSHEET_IMPORT_MAX_INFLATED_BYTES = 16 * 1024 * 1024;
export const SPREADSHEET_IMPORT_MAX_ZIP_ENTRIES = 64;
export const SPREADSHEET_IMPORT_MAX_ZIP_RATIO = 50;

export function canvasSpreadsheetExportText(raw: string): string {
  return isCanvasShareSafeText(raw) ? raw : "[redacted]";
}

const escapeXml = escapeXlsxText;
const EMPTY_SHEET_HEADER = "Octant.EmptySheetHeader";

function csvCell(raw: string): string {
  const safe = canvasSpreadsheetExportText(raw);
  // Neutralize CSV formula injection for non-numeric text starting with =, +, -, @
  const neutralized = /^[=+\-@]/.test(safe) && !/^-?\d+(?:\.\d+)?$/.test(safe) ? `'${safe}` : safe;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replaceAll('"', '""')}"`;
  }
  return neutralized;
}

/**
 * Serialize one sheet (or the first sheet) of a `spreadsheet` block to RFC-4180
 * CSV, with secret/path redaction and formula-injection neutralization. An
 * explicit ID must match exactly one sheet. Evaluate with its siblings so
 * cross-sheet references retain their values.
 */
export function serializeCanvasSpreadsheetCsv(
  block: CanvasSpreadsheetBlock,
  sheetId?: string,
): string | undefined {
  const csv = buildCanvasSpreadsheetCsv(block, sheetId);
  return csv.kind === "ready" ? csv.text : undefined;
}

/** Count UTF-8 after evaluating and escaping each record. Repeated formula
 * results can outgrow the download limit even in a small source workbook. */
export function buildCanvasSpreadsheetCsv(
  block: CanvasSpreadsheetBlock,
  sheetId?: string,
):
  | { readonly kind: "unavailable" }
  | { readonly kind: "too-large" }
  | { readonly kind: "ready"; readonly text: string; readonly sample: string } {
  const { sheets } = evaluateCanvasSpreadsheet(block);
  const matches =
    sheetId === undefined ? [sheets[0]] : sheets.filter((sheet) => sheet.sheetId === sheetId);
  const sheet = matches.length === 1 ? matches[0] : undefined;
  if (sheet === undefined) return { kind: "unavailable" };
  const header = sheet.columns.map((col) => csvCell(col.label)).join(",");
  const lines = [header];
  let size = canvasExportBodyByteLength(header) + 2;
  if (size > CANVAS_HTML_FILE_MAX_BYTES) return { kind: "too-large" };
  for (const row of sheet.rows) {
    const line = sheet.columns
      .map((_, idx) => {
        const val = spreadsheetCellDisplayValue(row.cells[idx]);
        return csvCell(val === null ? "" : String(val));
      })
      .join(",");
    size += canvasExportBodyByteLength(line) + 2;
    if (size > CANVAS_HTML_FILE_MAX_BYTES) return { kind: "too-large" };
    lines.push(line);
  }
  // Slice records before joining so quoted line breaks don't end a record.
  const first = lines.slice(0, 4).join("\r\n");
  const sample = Array.from(first.slice(0, 1024).toWellFormed()).slice(0, 512).join("");
  return {
    kind: "ready",
    text: `${lines.join("\r\n")}\r\n`,
    sample: lines.length > 4 || sample.length < first.length ? `${sample}\n…` : sample,
  };
}

/** Keep the full worksheet in this window for comparison, including the final CRLF. */
export function canvasSpreadsheetCsvPreview(
  block: CanvasSpreadsheetBlock,
  sheetId: string,
  title: string,
) {
  const csv = buildCanvasSpreadsheetCsv(block, sheetId);
  if (csv.kind !== "ready") return csv;
  const expected = new TextEncoder().encode(csv.text);
  return {
    kind: "ready" as const,
    fileName: canvasSpreadsheetFileName(title, "csv"),
    byteLength: expected.byteLength,
    sample: csv.sample,
    matches: (bytes: Uint8Array) =>
      bytes.byteLength === expected.byteLength && bytes.every((byte, i) => byte === expected[i]),
  };
}

function parseDelimitedRows(
  text: string,
  delimiter: "," | "\t",
): ReadonlyArray<ReadonlyArray<string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        field += ch;
        i += 1;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      row.push(field);
      field = "";
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      if (ch === "\r" && text[i + 1] === "\n") i += 2;
      else i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

function parseScalarString(raw: string): CanvasScalar {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (trimmed.toUpperCase() === "TRUE") return true;
  if (trimmed.toUpperCase() === "FALSE") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed.slice(0, 512);
}

function inferColumnType(
  cells: ReadonlyArray<CanvasSpreadsheetCellValue>,
): CanvasSpreadsheetColumn["type"] {
  let hasNum = false;
  let hasBool = false;
  let hasText = false;
  for (const cell of cells) {
    const v = spreadsheetCellDisplayValue(cell);
    if (v === null) continue;
    if (typeof v === "number") hasNum = true;
    else if (typeof v === "boolean") hasBool = true;
    else hasText = true;
  }
  if (hasNum && !hasText && !hasBool) return "number";
  if (hasBool && !hasText && !hasNum) return "boolean";
  return "text";
}

export interface SpreadsheetImportOutcome {
  readonly ok: true;
  readonly block: CanvasSpreadsheetBlock;
  readonly warnings: ReadonlyArray<string>;
}

export interface SpreadsheetImportFailure {
  readonly ok: false;
  readonly message: string;
}

/**
 * Parse RFC-4180 CSV or TSV text into a validated, bounded `spreadsheet` block.
 */
export function parseCanvasSpreadsheetCsv(
  text: string,
  options: {
    readonly blockId: string;
    readonly title: string;
    readonly format?: "csv" | "tsv";
  },
): SpreadsheetImportOutcome | SpreadsheetImportFailure {
  if (new TextEncoder().encode(text).byteLength > SPREADSHEET_IMPORT_MAX_BYTES) {
    return { ok: false, message: "Spreadsheet file exceeds the 5 MiB import limit." };
  }
  const delimiter: "," | "\t" =
    options.format === "tsv"
      ? "\t"
      : options.format === "csv"
        ? ","
        : (text.split(/\r?\n/, 1)[0] ?? "").includes("\t")
          ? "\t"
          : ",";
  const parsed = parseDelimitedRows(text.replace(/^\uFEFF/, ""), delimiter);
  if (parsed.length === 0) {
    return { ok: false, message: "The uploaded file contains no rows." };
  }
  const warnings: string[] = [];
  const rawHeader = parsed[0] ?? [];
  const colCount = Math.min(rawHeader.length, CANVAS_MAX_SPREADSHEET_COLUMNS);
  if (rawHeader.length > CANVAS_MAX_SPREADSHEET_COLUMNS) {
    warnings.push(
      `Truncated ${String(rawHeader.length - CANVAS_MAX_SPREADSHEET_COLUMNS)} columns past the ${String(CANVAS_MAX_SPREADSHEET_COLUMNS)}-column limit.`,
    );
  }
  if (colCount === 0) {
    return { ok: false, message: "The uploaded file contains no columns." };
  }
  const dataRows = parsed.slice(1, 1 + CANVAS_MAX_SPREADSHEET_ROWS);
  if (parsed.length - 1 > CANVAS_MAX_SPREADSHEET_ROWS) {
    warnings.push(
      `Truncated ${String(parsed.length - 1 - CANVAS_MAX_SPREADSHEET_ROWS)} rows past the ${String(CANVAS_MAX_SPREADSHEET_ROWS)}-row limit.`,
    );
  }
  const rows: CanvasSpreadsheetRow[] = dataRows.map((rawRow, rIdx) => ({
    id: `r${String(rIdx + 1)}` as CanvasSpreadsheetRow["id"],
    cells: Array.from({ length: colCount }, (_, cIdx) => parseScalarString(rawRow[cIdx] ?? "")),
  }));
  const columns: CanvasSpreadsheetColumn[] = Array.from({ length: colCount }, (_, cIdx) => ({
    id: `c${String(cIdx + 1)}` as CanvasSpreadsheetColumn["id"],
    label: (rawHeader[cIdx] ?? "").trim().slice(0, 120) || indexToColumnLetters(cIdx),
    type: inferColumnType(rows.map((r) => r.cells[cIdx] ?? null)),
  }));
  const firstCol = columns[0];
  if (firstCol === undefined) {
    return { ok: false, message: "The uploaded file contains no columns." };
  }
  try {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: decodeCanvasBlockId(options.blockId),
      kind: "spreadsheet",
      title: options.title.trim().slice(0, 120) || "Imported spreadsheet",
      sheets: [
        {
          sheetId: "sheet-1",
          name: "Sheet 1",
          columns: [firstCol, ...columns.slice(1)],
          rows,
        },
      ],
    });
    return { ok: true, block: evaluateCanvasSpreadsheet(block), warnings };
  } catch {
    return { ok: false, message: "Imported CSV data could not be validated as a spreadsheet." };
  }
}

/** Use the exported names in both the download preview and the workbook.
 * Excel limits names to 31 characters and compares them without case. */
export function canvasSpreadsheetXlsxSheetNames(
  block: CanvasSpreadsheetBlock,
): ReadonlyArray<string> {
  const usedLowerNames = new Set<string>();
  return block.sheets.map((sheet, idx) => {
    const normalized =
      canvasSpreadsheetExportText(sheet.name)
        .replace(/[:\\/?*[\]]/g, " ")
        .trim() || `Sheet ${String(idx + 1)}`;
    // Replacing punctuation can itself produce a credential-shaped name.
    const cleaned = isCanvasShareSafeText(normalized) ? normalized : "redacted";
    const prefix = (length: number) => cleaned.slice(0, length).trim().toWellFormed();
    let candidate = prefix(31);
    let suffix = 2;
    while (usedLowerNames.has(candidate.toLowerCase())) {
      const tag = ` (${String(suffix)})`;
      candidate = `${prefix(31 - tag.length)}${tag}`;
      suffix += 1;
    }
    usedLowerNames.add(candidate.toLowerCase());
    return candidate;
  });
}

// Apply this to evaluated cells. Redacting only the cache would let recalculation
// restore its contents. An unsafe formula must also hide a seemingly safe result.
function xlsxCell(cell: CanvasSpreadsheetCellValue): CanvasSpreadsheetCellValue {
  if (typeof cell === "string") return canvasSpreadsheetExportText(cell);
  if (
    isFormulaCell(cell) &&
    (!isCanvasShareSafeText(cell.formula) ||
      (typeof cell.cached === "string" && !isCanvasShareSafeText(cell.cached)))
  ) {
    return "[redacted]";
  }
  return cell;
}

/**
 * Write a spreadsheet block as an XLSX workbook, in stored ZIP entries
 * (`buildSupportBundleZip`), with secrets and host paths redacted and formula
 * rows moved down one for the header row.
 *
 * The workbook carries the sheet as the grid draws it: the header held in
 * place with the sheet's frozen rows and columns, column widths, each
 * column's number format (dates as real dates), banding and data bars as
 * conditional formats, validation as data validation, and the totals row,
 * marked with a hidden name so the importer reads it back as totals. A look
 * lends its faces and colours. A workbook with no look and nothing to format
 * carries values only, as it always has.
 */
export function buildCanvasSpreadsheetXlsx(
  block: CanvasSpreadsheetBlock,
  timestamp: Date = new Date("2026-01-01T00:00:00.000Z"),
  look: CanvasPaperLook = {},
): Uint8Array {
  return buildSupportBundleZip(xlsxParts(evaluateCanvasSpreadsheet(block), look), timestamp);
}

interface XlsxPart {
  readonly path: string;
  readonly contents: string;
}

function xlsxParts(
  evaluated: CanvasSpreadsheetBlock,
  look: CanvasPaperLook,
): ReadonlyArray<XlsxPart>;
function xlsxParts(
  evaluated: CanvasSpreadsheetBlock,
  look: CanvasPaperLook,
  limit: number,
): ReadonlyArray<XlsxPart> | undefined;
function xlsxParts(
  evaluated: CanvasSpreadsheetBlock,
  look: CanvasPaperLook,
  limit = Infinity,
): ReadonlyArray<XlsxPart> | undefined {
  const entries: XlsxPart[] = [];
  const book = xlsxStyleBook(look, evaluated.sheets);
  const styled = book.stylesXml !== undefined;

  const sheetOverrides =
    evaluated.sheets
      .map(
        (_, idx) =>
          `<Override PartName="/xl/worksheets/sheet${String(idx + 1)}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join("") +
    (styled
      ? '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      : "");

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${sheetOverrides}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const exportedSheetNames = canvasSpreadsheetXlsxSheetNames(evaluated);
  // Qualified formulas must refer to the same names as the sheet declarations.
  const namesByTitle = new Map<string, string>();
  const namesById = new Map<string, string>();
  evaluated.sheets.forEach((sheet, idx) => {
    const name = exportedSheetNames[idx];
    if (name === undefined) return;
    namesByTitle.set(sheet.name.toLowerCase(), name);
    namesById.set(sheet.sheetId, name);
  });

  const workbookSheetsXml = evaluated.sheets
    .map(
      (_, idx) =>
        `<sheet name="${escapeXml(exportedSheetNames[idx] ?? `Sheet ${String(idx + 1)}`)}" sheetId="${String(idx + 1)}" r:id="rId${String(idx + 1)}"/>`,
    )
    .join("");

  const totalsNames = evaluated.sheets.flatMap((sheet, idx) =>
    sheet.rows.length > 0 && spreadsheetSheetTotals(sheet) !== undefined
      ? [
          xlsxTotalsDefinedName(
            idx,
            exportedSheetNames[idx] ?? `Sheet ${String(idx + 1)}`,
            sheet.columns.length,
            sheet.rows.length + 2,
          ),
        ]
      : [],
  );

  // The block's named ranges become the workbook's own names, so a formula
  // that reads one by name reads the same range in the file.
  const rangeNames = (evaluated.names ?? []).flatMap((entry) => {
    if (!isCanvasShareSafeText(entry.name)) return [];
    const sheetIdx = evaluated.sheets.findIndex(
      (sheet) => String(sheet.sheetId) === String(entry.sheetId),
    );
    const range = parseRangeRef(entry.range);
    if (sheetIdx < 0 || range === undefined) return [];
    return [
      xlsxRangeDefinedName(
        entry.name,
        exportedSheetNames[sheetIdx] ?? `Sheet ${String(sheetIdx + 1)}`,
        range,
      ),
    ];
  });
  // Each range of cells in its own format, marked so the importer reads it back.
  const cellFormatNames = evaluated.sheets.flatMap((sheet, idx) =>
    (sheet.cellFormats ?? []).flatMap((entry, order) => {
      const name = xlsxCellFormatDefinedName(
        idx,
        exportedSheetNames[idx] ?? `Sheet ${String(idx + 1)}`,
        entry,
        order,
      );
      return name === undefined ? [] : [name];
    }),
  );
  // A sheet with headers alone otherwise looks like a single row of text.
  const headerNames = evaluated.sheets.flatMap((sheet, index) =>
    sheet.rows.length === 0
      ? [
          `<definedName name="${EMPTY_SHEET_HEADER}" localSheetId="${String(index)}" hidden="1">1</definedName>`,
        ]
      : [],
  );
  const definedNames = [...rangeNames, ...totalsNames, ...cellFormatNames, ...headerNames];

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <bookViews><workbookView/></bookViews>
  <sheets>${workbookSheetsXml}</sheets>${definedNames.length === 0 ? "" : `\n  <definedNames>${definedNames.join("")}</definedNames>`}
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${evaluated.sheets
    .map(
      (_, idx) =>
        `<Relationship Id="rId${String(idx + 1)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${String(idx + 1)}.xml"/>`,
    )
    .join("")}${
    styled
      ? `<Relationship Id="rId${String(evaluated.sheets.length + 1)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
      : ""
  }
</Relationships>`;

  entries.push({ path: "[Content_Types].xml", contents: contentTypesXml });
  entries.push({ path: "_rels/.rels", contents: rootRelsXml });
  entries.push({ path: "xl/workbook.xml", contents: workbookXml });
  entries.push({ path: "xl/_rels/workbook.xml.rels", contents: workbookRelsXml });
  if (book.stylesXml !== undefined)
    entries.push({ path: "xl/styles.xml", contents: book.stylesXml });

  const namedRanges = spreadsheetNamedRanges(evaluated);
  const formulaXml = (formula: string): string => {
    // Excel may know functions Octant cannot evaluate. Keep the displayed
    // result or error in those cells without asking Excel to run the formula.
    if (
      !isValidSpreadsheetFormulaSyntax(formula, namedRanges) ||
      extractFormulaFunctionNames(formula).some((fn) => !SUPPORTED_SPREADSHEET_FUNCTIONS.has(fn))
    )
      return "";
    const renamed = rewriteFormulaSheetNames(formula, namesByTitle, namesById);
    return `<f>${escapeXml(xlsxFormulaWithPrefixes(shiftFormulaRowRefs(renamed, 1).slice(1)))}</f>`;
  };

  // A short formula can repeat a long string thousands of times. Stop the
  // preview as soon as the rows alone exceed the byte budget, before joining
  // a whole sheet. Each UTF-16 code unit takes at least one byte in UTF-8.
  let rowLength = 0;
  for (const [sheetIdx, sheet] of evaluated.sheets.entries()) {
    const rowXmls: string[] = [];
    // Row 1: column headers
    const headerCells = sheet.columns
      .map((col, cIdx) => {
        const ref = `${indexToColumnLetters(cIdx)}1`;
        return `<c r="${ref}"${book.header} t="inlineStr"><is><t>${escapeXml(canvasSpreadsheetExportText(col.label))}</t></is></c>`;
      })
      .join("");
    rowXmls.push(`<row r="1">${headerCells}</row>`);

    for (const [rIdx, row] of sheet.rows.entries()) {
      const excelRow = rIdx + 2;
      const cellXmls = sheet.columns
        .map((column, cIdx) => {
          const ref = `${indexToColumnLetters(cIdx)}${String(excelRow)}`;
          const style = book.cell(sheetIdx, rIdx, cIdx);
          const cell = xlsxCell(row.cells[cIdx] ?? null);
          if (cell === null) return "";
          if (isFormulaCell(cell)) {
            const cachedXml =
              cell.error !== undefined
                ? `<v>${escapeXml(cell.error)}</v>`
                : cell.cached === undefined || cell.cached === null
                  ? ""
                  : typeof cell.cached === "number"
                    ? `<v>${String(cell.cached)}</v>`
                    : typeof cell.cached === "boolean"
                      ? `<v>${cell.cached ? "1" : "0"}</v>`
                      : `<v>${escapeXml(cell.cached)}</v>`;
            const typeAttr =
              cell.error !== undefined
                ? ' t="e"'
                : typeof cell.cached === "string"
                  ? ' t="str"'
                  : typeof cell.cached === "boolean"
                    ? ' t="b"'
                    : "";
            return `<c r="${ref}"${style}${typeAttr}>${formulaXml(cell.formula)}${cachedXml}</c>`;
          }
          if (typeof cell === "number") {
            return `<c r="${ref}"${style}><v>${String(cell)}</v></c>`;
          }
          if (typeof cell === "boolean") {
            return `<c r="${ref}"${style} t="b"><v>${cell ? "1" : "0"}</v></c>`;
          }
          const serial = column.type === "date" ? isoDateToExcelSerial(cell) : undefined;
          if (serial !== undefined) {
            return `<c r="${ref}"${style}><v>${String(serial)}</v></c>`;
          }
          return `<c r="${ref}"${style} t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`;
        })
        .filter((chunk) => chunk.length > 0)
        .join("");
      rowLength += cellXmls.length;
      if (rowLength > limit) return undefined;
      rowXmls.push(`<row r="${String(excelRow)}">${cellXmls}</row>`);
    }

    const totals = sheet.rows.length === 0 ? undefined : spreadsheetSheetTotals(sheet);
    if (totals !== undefined) {
      const excelRow = sheet.rows.length + 2;
      const label = spreadsheetTotalsLabel(sheet);
      const cellXmls = sheet.columns
        .map((column, cIdx) => {
          const ref = `${indexToColumnLetters(cIdx)}${String(excelRow)}`;
          const style = book.total(sheetIdx, cIdx);
          if (column.total === undefined) {
            return label?.col === cIdx
              ? `<c r="${ref}"${style} t="inlineStr"><is><t>${escapeXml(label.text)}</t></is></c>`
              : "";
          }
          const total = totals[cIdx];
          const cached =
            typeof total === "number" && Number.isFinite(total) ? `<v>${String(total)}</v>` : "";
          return `<c r="${ref}"${style}><f>${xlsxTotalFormula(column.total, cIdx, sheet.rows.length)}</f>${cached}</c>`;
        })
        .filter((chunk) => chunk.length > 0)
        .join("");
      rowXmls.push(`<row r="${String(excelRow)}">${cellXmls}</row>`);
    }

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${xlsxSheetViewXml(sheet)}${xlsxColsXml(sheet)}
  <sheetData>${rowXmls.join("")}</sheetData>${xlsxConditionalFormattingXml(sheet, book.bandStyle, book.barColor, book.toneStyle)}${xlsxDataValidationsXml(sheet)}
</worksheet>`;
    entries.push({
      path: `xl/worksheets/sheet${String(sheetIdx + 1)}.xml`,
      contents: sheetXml,
    });
  }

  return entries;
}

export interface CanvasSpreadsheetXlsxSheetPreview {
  readonly name: string;
  readonly columnCount: number;
  readonly rowCount: number;
  readonly labels: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<CanvasScalar>>;
}

export type CanvasSpreadsheetXlsxPreview =
  | { readonly kind: "too-large" }
  | {
      readonly kind: "ready";
      readonly fileName: string;
      readonly byteLength: number;
      readonly sheets: ReadonlyArray<CanvasSpreadsheetXlsxSheetPreview>;
      readonly matches: (bytes: Uint8Array) => boolean;
    };

/** Clip only after checking the whole value, including text beyond the preview. */
function sampleText(text: string): string {
  const limit = 48;
  // Read at most two code units per character, plus one to detect truncation.
  const characters = Array.from(text.slice(0, limit * 2 + 1).toWellFormed());
  return characters.length > limit
    ? `${characters.slice(0, limit).join("")}…`
    : characters.join("");
}

/** File-system punctuation changes can reveal a secret absent from the raw title. */
export function canvasSpreadsheetXlsxDownloadName(fileName: string): string {
  return isCanvasShareSafeText(fileName) ? fileName : "canvas.xlsx";
}

export function canvasSpreadsheetFileName(title: string, format: "csv" | "xlsx"): string {
  const stem = isCanvasShareSafeText(title) ? canvasExportStem(title).toWellFormed() : "canvas";
  const name = `${stem}.${format}`;
  return isCanvasShareSafeText(name) ? name : `canvas.${format}`;
}

/** The preview shows values, never formula sources, row IDs or other Canvas content. */
export function canvasSpreadsheetXlsxPreview(
  block: CanvasSpreadsheetBlock,
  source: Pick<CanvasDefinition, "title" | "designSystem">,
): CanvasSpreadsheetXlsxPreview {
  const evaluated = evaluateCanvasSpreadsheet(block);
  const files = xlsxParts(
    evaluated,
    canvasPaperLook(source.designSystem),
    CANVAS_HTML_FILE_MAX_BYTES,
  );
  if (files === undefined) return { kind: "too-large" };
  const byteLength = buildSupportBundleZip(files, new Date(0)).byteLength;
  if (byteLength > CANVAS_HTML_FILE_MAX_BYTES) return { kind: "too-large" };
  const names = canvasSpreadsheetXlsxSheetNames(evaluated);
  return {
    kind: "ready",
    fileName: canvasSpreadsheetFileName(source.title, "xlsx"),
    byteLength,
    sheets: evaluated.sheets.map((sheet, index) => {
      const columns = sheet.columns.slice(0, 3);
      return {
        name: names[index] ?? `Sheet ${String(index + 1)}`,
        columnCount: sheet.columns.length,
        rowCount: sheet.rows.length,
        labels: columns.map((column) => sampleText(canvasSpreadsheetExportText(column.label))),
        rows: sheet.rows.slice(0, 3).map((row) =>
          columns.map((_, col) => {
            const value = spreadsheetCellDisplayValue(xlsxCell(row.cells[col] ?? null));
            return typeof value === "string" ? sampleText(value) : value;
          }),
        ),
      };
    }),
    // Only the host knows the ZIP timestamp. Check all the parts, including
    // rows and sheets outside the sample, before handing off the download.
    matches: (bytes) => {
      if (bytes.byteLength !== byteLength) return false;
      const archive = readOoxmlArchive(
        bytes,
        {
          label: "Excel workbook",
          maxBytes: CANVAS_HTML_FILE_MAX_BYTES,
          maxPartBytes: CANVAS_HTML_FILE_MAX_BYTES,
          maxInflatedBytes: CANVAS_HTML_FILE_MAX_BYTES,
          maxEntries: files.length,
          maxRatio: 1,
        },
        undefined,
      );
      return (
        archive.ok &&
        archive.xml.size === files.length &&
        files.every(({ path, contents }) => archive.xml.get(path) === contents.toWellFormed())
      );
    },
  };
}

/** One cell as the importer read it, with the number format its style names. */
interface ParsedCell {
  readonly cell: CanvasSpreadsheetCellValue;
  readonly hasFormula: boolean;
  readonly format: XlsxFormatClass | undefined;
}

export type ZipInflateRaw = (compressed: Uint8Array, maxOutputBytes: number) => Uint8Array;

interface ZipEntry {
  readonly name: string;
  readonly compressionMethod: number;
  readonly compressedBytes: Uint8Array;
  readonly uncompressedSize: number;
}

function readU16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function readZipEntries(
  bytes: Uint8Array,
):
  | { readonly ok: true; readonly entries: ReadonlyArray<ZipEntry> }
  | { readonly ok: false; readonly message: string } {
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end
  let eocdOffset = -1;
  const searchStart = Math.max(0, bytes.length - 65_557);
  for (let pos = bytes.length - 22; pos >= searchStart; pos -= 1) {
    if (readU32(bytes, pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) return { ok: false, message: "Invalid XLSX archive: missing ZIP directory." };

  const entryCount = readU16(bytes, eocdOffset + 10);
  if (entryCount > SPREADSHEET_IMPORT_MAX_ZIP_ENTRIES) {
    return {
      ok: false,
      message: `XLSX archive has ${String(entryCount)} entries, exceeding the ${String(SPREADSHEET_IMPORT_MAX_ZIP_ENTRIES)}-entry safety limit.`,
    };
  }
  const cdOffset = readU32(bytes, eocdOffset + 16);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > bytes.length || readU32(bytes, cursor) !== 0x02014b50) {
      return { ok: false, message: "Invalid XLSX archive: corrupted ZIP directory." };
    }
    const compressionMethod = readU16(bytes, cursor + 10);
    const compressedSize = readU32(bytes, cursor + 20);
    const uncompressedSize = readU32(bytes, cursor + 24);
    const nameLen = readU16(bytes, cursor + 28);
    const extraLen = readU16(bytes, cursor + 30);
    const commentLen = readU16(bytes, cursor + 32);
    const localHeaderOffset = readU32(bytes, cursor + 42);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > bytes.length || readU32(bytes, localHeaderOffset) !== 0x04034b50) {
      return { ok: false, message: "Invalid XLSX archive: corrupted local entry header." };
    }
    const localNameLen = readU16(bytes, localHeaderOffset + 26);
    const localExtraLen = readU16(bytes, localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > bytes.length) {
      return { ok: false, message: "Invalid XLSX archive: truncated entry data." };
    }
    entries.push({
      name,
      compressionMethod,
      compressedBytes: bytes.subarray(dataStart, dataStart + compressedSize),
      uncompressedSize,
    });
  }
  return { ok: true, entries };
}

function rejectUnsafeXml(xml: string): boolean {
  return /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml);
}

/**
 * The workbook's shared strings, each its runs' text joined, read in the
 * scanner's one pass, so a string that never closes costs its length once
 * rather than once for every string that follows it.
 */
function parseSharedStrings(xml: string): ReadonlyArray<string> {
  const result: string[] = [];
  for (const item of ooxmlEachElement(xml, "si")) {
    result.push(ooxmlTexts(item.inner, "t").join(""));
  }
  return result;
}

/** Each start tag named `name` in `xml`, whole, in order, read in one pass. */
function* xmlStartTags(xml: string, name: string): Generator<string, void, undefined> {
  for (const tag of ooxmlTags(xml)) {
    if (tag.name === name && tag.kind !== "close") yield xml.slice(tag.start, tag.end);
  }
}

/** What a cell's first `name` element holds, as written, or undefined when it has none. */
function cellPart(body: string, name: string): string | undefined {
  for (const element of ooxmlEachElement(body, name)) {
    if (!element.startTag.endsWith("/>")) return element.inner;
  }
  return undefined;
}

/**
 * Bounded zero-dependency `.xlsx` ZIP/XML importer. Enforces upload size,
 * inflated byte cap, zip-bomb ratio cap, entry count cap, and XXE refusal.
 * Preserves formulas whose functions belong to `SUPPORTED_SPREADSHEET_FUNCTIONS`
 * and degrades unsupported Excel functions to their cached value with warnings.
 */
export function parseCanvasSpreadsheetXlsx(
  bytes: Uint8Array,
  options: {
    readonly blockId: string;
    readonly title: string;
    readonly inflateRaw?: ZipInflateRaw;
  },
): SpreadsheetImportOutcome | SpreadsheetImportFailure {
  if (bytes.byteLength > SPREADSHEET_IMPORT_MAX_BYTES) {
    return { ok: false, message: "XLSX file exceeds the 5 MiB import limit." };
  }
  const zip = readZipEntries(bytes);
  if (!zip.ok) return zip;

  const decoder = new TextDecoder();
  const xmlFiles = new Map<string, string>();
  let totalInflated = 0;

  for (const entry of zip.entries) {
    if (entry.name.endsWith("/")) continue;
    let raw: Uint8Array;
    if (entry.compressionMethod === 0) {
      raw = entry.compressedBytes;
    } else if (entry.compressionMethod === 8) {
      if (options.inflateRaw === undefined) {
        return { ok: false, message: "Deflate decompression is unavailable in this environment." };
      }
      const remaining = SPREADSHEET_IMPORT_MAX_INFLATED_BYTES - totalInflated;
      if (remaining <= 0) {
        return { ok: false, message: "XLSX archive exceeds the 16 MiB inflated safety limit." };
      }
      try {
        raw = options.inflateRaw(entry.compressedBytes, remaining);
      } catch {
        return {
          ok: false,
          message: "XLSX archive exceeded the inflated size limit or was corrupted.",
        };
      }
    } else {
      return {
        ok: false,
        message: `Unsupported ZIP compression method (${String(entry.compressionMethod)}).`,
      };
    }

    totalInflated += raw.byteLength;
    if (totalInflated > SPREADSHEET_IMPORT_MAX_INFLATED_BYTES) {
      return { ok: false, message: "XLSX archive exceeds the 16 MiB inflated safety limit." };
    }
    const ratio =
      entry.compressedBytes.byteLength === 0
        ? 1
        : raw.byteLength / entry.compressedBytes.byteLength;
    if (ratio > SPREADSHEET_IMPORT_MAX_ZIP_RATIO && raw.byteLength > 64 * 1024) {
      return {
        ok: false,
        message: "XLSX archive rejected: compression ratio exceeds safety limit.",
      };
    }
    if (entry.name.endsWith(".xml") || entry.name.endsWith(".rels")) {
      const text = decoder.decode(raw);
      if (rejectUnsafeXml(text)) {
        return {
          ok: false,
          message: "XLSX archive rejected: unsafe XML DOCTYPE or ENTITY declaration.",
        };
      }
      xmlFiles.set(entry.name.replace(/^\/+/, ""), text);
    }
  }

  const workbookXml = xmlFiles.get("xl/workbook.xml");
  if (workbookXml === undefined) {
    return { ok: false, message: "Invalid XLSX archive: missing xl/workbook.xml." };
  }
  const relsXml = xmlFiles.get("xl/_rels/workbook.xml.rels") ?? "";
  const relTargets = new Map<string, string>();
  for (const relationship of xmlStartTags(relsXml, "Relationship")) {
    const id = ooxmlAttribute(relationship, "Id");
    const target = ooxmlAttribute(relationship, "Target");
    if (id !== undefined && target !== undefined) {
      const resolvedTarget = target.startsWith("/")
        ? target.replace(/^\/+/, "")
        : target.startsWith("xl/")
          ? target
          : `xl/${target}`;
      relTargets.set(id, resolvedTarget);
    }
  }

  const sharedStringsXml = xmlFiles.get("xl/sharedStrings.xml");
  const sharedStrings = sharedStringsXml === undefined ? [] : parseSharedStrings(sharedStringsXml);
  const styleClasses = readXlsxStyleClasses(xmlFiles.get("xl/styles.xml"));
  const differentialFills = readXlsxDifferentialFills(xmlFiles.get("xl/styles.xml"));
  const totalsRows = readXlsxTotalsRows(workbookXml);
  const emptySheetHeaders = new Set<string>();
  for (const marker of ooxmlEachElement(workbookXml, "definedName")) {
    if (
      ooxmlAttribute(marker.startTag, "name") !== EMPTY_SHEET_HEADER ||
      ooxmlAttribute(marker.startTag, "hidden") !== "1" ||
      marker.inner !== "1"
    )
      continue;
    const index = ooxmlAttribute(marker.startTag, "localSheetId");
    if (index !== undefined) emptySheetHeaders.add(index);
  }
  const cellFormatsBySheet = readXlsxCellFormats(workbookXml);
  // The workbook's names for ranges come back as the block's names when they
  // are names Octant can hold; a formula may read only those by name.
  const workbookNames = readXlsxRangeNames(workbookXml).filter((entry) =>
    canvasSpreadsheetNameIsValid(entry.name),
  );
  const nameKeys: SpreadsheetNamedRanges = new Map(
    workbookNames.map((entry) => [entry.name.toLowerCase(), undefined]),
  );

  const warnings: string[] = [];
  const sheetSpecs: Array<{ readonly name: string; readonly path: string }> = [];
  for (const sheetTag of xmlStartTags(workbookXml, "sheet")) {
    const name = ooxmlAttribute(sheetTag, "name") ?? `Sheet ${String(sheetSpecs.length + 1)}`;
    const rId = ooxmlAttribute(sheetTag, "r:id");
    const path =
      (rId === undefined ? undefined : relTargets.get(rId)) ??
      `xl/worksheets/sheet${String(sheetSpecs.length + 1)}.xml`;
    sheetSpecs.push({ name, path });
  }
  if (sheetSpecs.length === 0) {
    return { ok: false, message: "XLSX workbook contains no sheets." };
  }
  if (sheetSpecs.length > CANVAS_MAX_SPREADSHEET_SHEETS) {
    warnings.push(
      `Imported the first ${String(CANVAS_MAX_SPREADSHEET_SHEETS)} of ${String(sheetSpecs.length)} sheets.`,
    );
  }

  interface ParsedRawSheet {
    readonly sIdx: number;
    readonly name: string;
    readonly grid: Map<number, Map<number, ParsedCell>>;
    readonly maxRow: number;
    readonly colCount: number;
    readonly hasHeaderRow: boolean;
    readonly totals: ReadonlyMap<number, CanvasSpreadsheetTotal>;
    readonly parts: ReturnType<typeof readXlsxSheetParts>;
  }

  const parsedRawSheets: ParsedRawSheet[] = [];
  const sheetHeaderOffsetByName = new Map<string, number>();

  for (const [sIdx, spec] of sheetSpecs.slice(0, CANVAS_MAX_SPREADSHEET_SHEETS).entries()) {
    const sheetXml = xmlFiles.get(spec.path);
    if (sheetXml === undefined) continue;
    const grid = new Map<number, Map<number, ParsedCell>>();
    let maxRow = -1;
    let maxCol = -1;

    // Parse both self-closing blank cells (`<c r="A1" s="1"/>`) and paired
    // cells (`<c r="B1"><v>42</v></c>`) linearly so a blank self-closing cell
    // never consumes the following cell's body.
    let cellPos = 0;
    while (cellPos < sheetXml.length) {
      const openIdx = sheetXml.indexOf("<c", cellPos);
      if (openIdx === -1) break;
      const afterTag = sheetXml[openIdx + 2] ?? "";
      if (
        afterTag !== " " &&
        afterTag !== "\t" &&
        afterTag !== "\n" &&
        afterTag !== "\r" &&
        afterTag !== ">" &&
        afterTag !== "/"
      ) {
        cellPos = openIdx + 2;
        continue;
      }
      const tagEnd = sheetXml.indexOf(">", openIdx + 2);
      if (tagEnd === -1) break;
      const selfClosing = sheetXml[tagEnd - 1] === "/";
      const startTag = sheetXml.slice(openIdx, tagEnd + 1);
      let body = "";
      if (selfClosing) {
        cellPos = tagEnd + 1;
      } else {
        const closeIdx = sheetXml.indexOf("</c>", tagEnd + 1);
        if (closeIdx === -1) break;
        body = sheetXml.slice(tagEnd + 1, closeIdx);
        cellPos = closeIdx + 4;
      }
      const refAttr = ooxmlAttribute(startTag, "r");
      if (refAttr === undefined) continue;
      const refParts = /^([A-Za-z]{1,3})(\d{1,6})$/.exec(refAttr);
      if (refParts === null) continue;
      const col = columnLettersToIndex(refParts[1] ?? "");
      const row = Number.parseInt(refParts[2] ?? "0", 10) - 1;
      if (col < 0 || row < 0) continue;
      if (col >= CANVAS_MAX_SPREADSHEET_COLUMNS || row > CANVAS_MAX_SPREADSHEET_ROWS + 1) continue;

      const type = ooxmlAttribute(startTag, "t");
      const styleIndex = Number.parseInt(ooxmlAttribute(startTag, "s") ?? "", 10);
      const format = Number.isInteger(styleIndex) ? styleClasses[styleIndex] : undefined;
      // The cell's parts are read in the scanner's one pass, so a part that
      // never closes costs the cell's length once.
      const formulaText = cellPart(body, "f");
      const valueText = cellPart(body, "v");
      const inlineText = cellPart(body, "is");

      let scalar: CanvasScalar = null;
      if (type === "inlineStr" && inlineText !== undefined) {
        scalar = ooxmlTexts(inlineText, "t").join("").slice(0, 512);
      } else if (type === "s" && valueText !== undefined) {
        const idx = Number.parseInt(valueText, 10);
        scalar = (sharedStrings[idx] ?? "").slice(0, 512);
      } else if (type === "b" && valueText !== undefined) {
        scalar = valueText.trim() === "1";
      } else if (type === "str" && valueText !== undefined) {
        scalar = ooxmlText(valueText).slice(0, 512);
      } else if (type === "e" && valueText !== undefined) {
        scalar = ooxmlText(valueText).slice(0, 32);
      } else if (valueText !== undefined) {
        const rawNum = Number(valueText.trim());
        scalar = Number.isFinite(rawNum) ? rawNum : ooxmlText(valueText).slice(0, 512);
      }
      if (scalar === null && formulaText === undefined) continue;
      maxCol = Math.max(maxCol, col);
      maxRow = Math.max(maxRow, row);

      let cellValue: CanvasSpreadsheetCellValue = scalar;
      let hasFormula = false;
      if (formulaText !== undefined && formulaText.trim().length > 0) {
        const rawFormula = `=${xlsxFormulaWithoutPrefixes(ooxmlText(formulaText).trim())}`;
        if (!isValidSpreadsheetFormulaSyntax(rawFormula, nameKeys)) {
          warnings.push(
            `Sheet "${spec.name}" cell ${refAttr}: unsupported formula syntax replaced with its cached value.`,
          );
          cellValue = scalar;
        } else {
          const fns = extractFormulaFunctionNames(rawFormula);
          const unsupported = fns.filter((fn) => !SUPPORTED_SPREADSHEET_FUNCTIONS.has(fn));
          if (unsupported.length > 0) {
            warnings.push(
              `Sheet "${spec.name}" cell ${refAttr}: unsupported function ${unsupported.join(", ")} replaced with its cached value.`,
            );
            cellValue = scalar;
          } else {
            hasFormula = true;
            cellValue = { formula: rawFormula, ...(scalar === null ? {} : { cached: scalar }) };
          }
        }
      }

      const rowMap = grid.get(row) ?? new Map<number, ParsedCell>();
      rowMap.set(col, { cell: cellValue, hasFormula, format });
      grid.set(row, rowMap);
    }

    // A row the workbook names as this sheet's totals, when it is the last
    // row and its formulas are totals Octant reads, becomes the columns'
    // totals rather than a row of data.
    const totals = new Map<number, CanvasSpreadsheetTotal>();
    const totalsRow = totalsRows.get(sIdx);
    if (totalsRow !== undefined && totalsRow - 1 === maxRow && maxRow >= 1) {
      for (const [col, entry] of grid.get(maxRow) ?? new Map<number, ParsedCell>()) {
        if (!entry.hasFormula || !isFormulaCell(entry.cell)) continue;
        const total = xlsxTotalOfFormula(entry.cell.formula);
        if (total !== undefined) totals.set(col, total);
      }
      if (totals.size > 0) {
        grid.delete(maxRow);
        maxRow = Math.max(-1, ...grid.keys());
      }
    }

    if (maxCol < 0 || maxRow < 0) continue;
    if (maxRow > CANVAS_MAX_SPREADSHEET_ROWS) maxRow = CANVAS_MAX_SPREADSHEET_ROWS;
    const colCount = Math.min(maxCol + 1, CANVAS_MAX_SPREADSHEET_COLUMNS);
    // A lone text row is data unless the exporter marked it as headers.
    const row0 = grid.get(0);
    const hasHeaderRow =
      (maxRow >= 1 || emptySheetHeaders.has(String(sIdx))) &&
      row0 !== undefined &&
      Array.from(row0.values()).every(
        (entry) => !entry.hasFormula && typeof entry.cell === "string",
      );
    const sheetName = spec.name.trim().slice(0, 40) || `Sheet ${String(sIdx + 1)}`;
    const rowOffset = hasHeaderRow ? -1 : 0;
    sheetHeaderOffsetByName.set(spec.name.trim().toLowerCase(), rowOffset);
    sheetHeaderOffsetByName.set(sheetName.toLowerCase(), rowOffset);
    parsedRawSheets.push({
      sIdx,
      name: sheetName,
      grid,
      maxRow,
      colCount,
      hasHeaderRow,
      totals,
      parts: readXlsxSheetParts(sheetXml),
    });
  }

  // The names the block keeps are settled before any formula is kept. A name
  // on a sheet the import leaves out, one that starts in a header row, a
  // repeat ignoring case, or one past the limit is dropped, and a formula that
  // reads a dropped name keeps its cached value with a warning, as any formula
  // Octant cannot read does. A row that held formulas stays a row of data.
  const importedSheetsByName = new Map<
    string,
    { readonly sheetId: CanvasSpreadsheetSheet["sheetId"]; readonly headerRows: number }
  >();
  for (const rawSheet of parsedRawSheets) {
    const sheetId = `sheet-${String(rawSheet.sIdx + 1)}` as CanvasSpreadsheetSheet["sheetId"];
    const headerRows = rawSheet.hasHeaderRow ? 1 : 0;
    const workbookName = sheetSpecs[rawSheet.sIdx]?.name.trim().toLowerCase();
    if (workbookName !== undefined) importedSheetsByName.set(workbookName, { sheetId, headerRows });
    importedSheetsByName.set(rawSheet.name.toLowerCase(), { sheetId, headerRows });
  }
  const seenNames = new Set<string>();
  const names = workbookNames
    .flatMap((entry) => {
      const sheet = importedSheetsByName.get(entry.sheetName.trim().toLowerCase());
      const key = entry.name.toLowerCase();
      if (sheet === undefined || seenNames.has(key)) return [];
      // The workbook counts its header row; the sheet starts after it.
      const startRow = entry.startRow - sheet.headerRows;
      const endRow = entry.endRow - sheet.headerRows;
      if (startRow < 1) return [];
      const start = `${indexToColumnLetters(entry.startCol)}${String(startRow)}`;
      const end = `${indexToColumnLetters(entry.endCol)}${String(endRow)}`;
      const range = start === end ? start : `${start}:${end}`;
      if (!canvasSpreadsheetNamedRangeIsValid(range)) return [];
      seenNames.add(key);
      return [{ name: entry.name, sheetId: sheet.sheetId, range }];
    })
    .slice(0, CANVAS_MAX_SPREADSHEET_NAMES);
  const keptNames: SpreadsheetNamedRanges = new Map(
    names.map((entry) => [entry.name.toLowerCase(), undefined]),
  );
  if (keptNames.size < nameKeys.size) {
    for (const rawSheet of parsedRawSheets) {
      const workbookName = sheetSpecs[rawSheet.sIdx]?.name ?? rawSheet.name;
      for (const [row, rowMap] of rawSheet.grid) {
        for (const [col, entry] of rowMap) {
          if (!entry.hasFormula || !isFormulaCell(entry.cell)) continue;
          if (isValidSpreadsheetFormulaSyntax(entry.cell.formula, keptNames)) continue;
          warnings.push(
            `Sheet "${workbookName}" cell ${indexToColumnLetters(col)}${String(row + 1)}: a formula reading a name Octant leaves out replaced with its cached value.`,
          );
          rowMap.set(col, { ...entry, cell: entry.cell.cached ?? null, hasFormula: false });
        }
      }
    }
  }

  const importedSheets: CanvasSpreadsheetSheet[] = [];
  for (const rawSheet of parsedRawSheets) {
    const row0 = rawSheet.grid.get(0);
    const dataStartRow = rawSheet.hasHeaderRow ? 1 : 0;
    const ownOffset = rawSheet.hasHeaderRow ? -1 : 0;
    const resolveSheetOffset = (refSheet: string | undefined): number => {
      if (refSheet === undefined) return ownOffset;
      return sheetHeaderOffsetByName.get(refSheet.trim().toLowerCase()) ?? 0;
    };
    const lastDataRow = Math.min(rawSheet.maxRow, dataStartRow + CANVAS_MAX_SPREADSHEET_ROWS - 1);
    // A cell in a format of its own says nothing of its column's type.
    const ownFormats = cellFormatsBySheet.get(rawSheet.sIdx) ?? [];
    const ownFormat = (row: number, col: number) =>
      ownFormats.some(
        (entry) =>
          row + 1 >= entry.startRow &&
          row + 1 <= entry.endRow &&
          col >= entry.startCol &&
          col <= entry.endCol,
      );
    const formats = Array.from({ length: rawSheet.colCount }, (_, c) =>
      sharedColumnFormat(rawSheet.grid, c, dataStartRow, lastDataRow, ownFormat),
    );

    const rows: CanvasSpreadsheetRow[] = [];
    for (let r = dataStartRow; r <= lastDataRow; r += 1) {
      const rowMap = rawSheet.grid.get(r);
      const cells: CanvasSpreadsheetCellValue[] = Array.from(
        { length: rawSheet.colCount },
        (_, c) => {
          const entry = rowMap?.get(c);
          if (entry === undefined) return null;
          if (isFormulaCell(entry.cell)) {
            return {
              ...entry.cell,
              formula: shiftFormulaRowRefs(entry.cell.formula, resolveSheetOffset),
            };
          }
          if (formats[c]?.kind === "date" && typeof entry.cell === "number") {
            return excelSerialToIsoDate(entry.cell) ?? entry.cell;
          }
          return entry.cell;
        },
      );
      rows.push({ id: `r${String(rows.length + 1)}` as CanvasSpreadsheetRow["id"], cells });
    }

    const { parts } = rawSheet;
    const columns: CanvasSpreadsheetColumn[] = Array.from({ length: rawSheet.colCount }, (_, c) => {
      const headerCell = rawSheet.hasHeaderRow ? row0?.get(c)?.cell : undefined;
      const label =
        typeof headerCell === "string" && headerCell.trim().length > 0
          ? headerCell.trim().slice(0, 120)
          : indexToColumnLetters(c);
      const widthPx = parts.widths.get(c);
      const validation = parts.validations.find(
        (each) => each.col === c && each.firstRow === dataStartRow,
      )?.rule;
      const total = rawSheet.totals.get(c);
      return {
        id: `c${String(c + 1)}` as CanvasSpreadsheetColumn["id"],
        label,
        ...columnTypeOf(
          formats[c],
          rows.map((r) => r.cells[c] ?? null),
        ),
        ...(widthPx === undefined ? {} : { widthPx }),
        ...(validation === undefined ? {} : { validation }),
        ...(total === undefined ? {} : { total }),
      };
    });
    const firstCol = columns[0];
    if (firstCol === undefined) continue;
    const headerRows = rawSheet.hasHeaderRow ? 1 : 0;
    const frozenRows = Math.min(10, Math.max(0, parts.frozenRows - headerRows));
    const frozenColumns = Math.min(6, parts.frozenColumns);
    const dataBars = parts.dataBars
      .flatMap((sqref) => {
        const range = sheetRangeFromWorkbook(sqref, headerRows);
        return range === undefined ? [] : [range];
      })
      .slice(0, CANVAS_MAX_SPREADSHEET_DATA_BARS)
      .map((range, index) => ({
        ruleId: `bars-${String(index + 1)}` as CanvasSpreadsheetDataBars["ruleId"],
        range,
      }));
    // Cell formats come back in the sheet's own rows, under the header. A
    // range running past what a sheet holds is cut to fit, and one wholly
    // past it is left out, with a warning each, as rows past the limit are.
    // The limit on formats counts only those kept, so formats left out never
    // crowd out one the sheet can hold, and a format past the limit is only
    // dropped, never said to be cut.
    const limit = `${String(CANVAS_MAX_SPREADSHEET_ROWS)}-row, ${String(CANVAS_MAX_SPREADSHEET_COLUMNS)}-column limit`;
    let leftOut = false;
    let cut = false;
    let pastLimit = false;
    const cellFormats: CanvasSpreadsheetCellFormat[] = [];
    for (const entry of ownFormats) {
      const row = (workbookRow: number) => Math.max(1, workbookRow - headerRows);
      const lastCol = CANVAS_MAX_SPREADSHEET_COLUMNS - 1;
      if (entry.startCol > lastCol || row(entry.startRow) > CANVAS_MAX_SPREADSHEET_ROWS) {
        leftOut = true;
        continue;
      }
      if (cellFormats.length >= CANVAS_MAX_SPREADSHEET_CELL_FORMATS) {
        pastLimit = true;
        continue;
      }
      const endCol = Math.min(entry.endCol, lastCol);
      const endRow = Math.min(row(entry.endRow), CANVAS_MAX_SPREADSHEET_ROWS);
      if (endCol < entry.endCol || endRow < row(entry.endRow)) cut = true;
      const start = `${indexToColumnLetters(entry.startCol)}${String(row(entry.startRow))}`;
      const end = `${indexToColumnLetters(endCol)}${String(endRow)}`;
      cellFormats.push({
        range: start === end ? start : `${start}:${end}`,
        format: entry.format,
        ...(entry.currencyCode === undefined ? {} : { currencyCode: entry.currencyCode }),
      });
    }
    if (cut) {
      warnings.push(
        `Sheet "${rawSheet.name}": a cell format running past the sheet's ${limit} cut to fit.`,
      );
    }
    if (leftOut) {
      warnings.push(
        `Sheet "${rawSheet.name}": a cell format wholly past the sheet's ${limit} left out.`,
      );
    }
    if (pastLimit) {
      warnings.push(
        `Sheet "${rawSheet.name}": cell formats past the ${String(CANVAS_MAX_SPREADSHEET_CELL_FORMATS)} a sheet keeps left out.`,
      );
    }
    // A tone rule Octant wrote comes back as the rule, its tone read from its fill.
    const conditionalFormats = parts.toneRules
      .flatMap((rule) => {
        const range = sheetRangeFromWorkbook(rule.sqref, headerRows);
        return range === undefined ? [] : [{ ...rule, range }];
      })
      .slice(0, CANVAS_MAX_SPREADSHEET_CONDITIONAL_FORMATS)
      .map(
        ({ sqref: _sqref, dxfId, ...rule }, index): CanvasSpreadsheetConditionalFormat => ({
          ...rule,
          ruleId: `tone-${String(index + 1)}` as CanvasSpreadsheetConditionalFormat["ruleId"],
          tone: xlsxToneOfFill(differentialFills[dxfId]),
        }),
      );
    const sheetId = `sheet-${String(rawSheet.sIdx + 1)}` as CanvasSpreadsheetSheet["sheetId"];
    importedSheets.push({
      sheetId,
      name: rawSheet.name,
      columns: [firstCol, ...columns.slice(1)],
      rows,
      ...(frozenRows > 0 ? { frozenRows } : {}),
      ...(frozenColumns > 0 ? { frozenColumns } : {}),
      ...(parts.banded ? { banded: true } : {}),
      ...(dataBars.length > 0 ? { dataBars } : {}),
      ...(conditionalFormats.length > 0 ? { conditionalFormats } : {}),
      ...(cellFormats.length > 0 ? { cellFormats } : {}),
    });
  }

  const firstSheet = importedSheets[0];
  if (firstSheet === undefined) {
    return { ok: false, message: "XLSX workbook contained no readable cells." };
  }
  try {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: decodeCanvasBlockId(options.blockId),
      kind: "spreadsheet",
      title: options.title.trim().slice(0, 120) || "Imported workbook",
      sheets: [firstSheet, ...importedSheets.slice(1)],
      ...(names.length === 0 ? {} : { names }),
    });
    return { ok: true, block: evaluateCanvasSpreadsheet(block), warnings };
  } catch {
    return { ok: false, message: "Imported XLSX workbook could not be validated." };
  }
}

function sameFormat(left: XlsxFormatClass, right: XlsxFormatClass): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "currency" && right.kind === "currency") return left.code === right.code;
  if (left.kind === "number" && right.kind === "number") return left.format === right.format;
  return true;
}

/**
 * The number format every number in a column wears, when they all wear the
 * same one and the column holds no text; otherwise none, and the column's
 * type is read from its values alone.
 */
function sharedColumnFormat(
  grid: ReadonlyMap<number, ReadonlyMap<number, ParsedCell>>,
  col: number,
  firstRow: number,
  lastRow: number,
  ownFormat: (row: number, col: number) => boolean = () => false,
): XlsxFormatClass | undefined {
  let shared: XlsxFormatClass | undefined;
  for (let row = firstRow; row <= lastRow; row += 1) {
    const entry = grid.get(row)?.get(col);
    if (entry === undefined || entry.hasFormula || entry.cell === null) continue;
    // A range's format reaches only numbers, so a date under one still wears
    // its column's date style and says what the column is.
    if (ownFormat(row, col) && entry.format?.kind !== "date") continue;
    if (typeof entry.cell !== "number" || entry.format === undefined) return undefined;
    if (shared === undefined) shared = entry.format;
    else if (!sameFormat(shared, entry.format)) return undefined;
  }
  return shared;
}

function columnTypeOf(
  format: XlsxFormatClass | undefined,
  cells: ReadonlyArray<CanvasSpreadsheetCellValue>,
): Pick<CanvasSpreadsheetColumn, "type" | "format" | "currencyCode"> {
  switch (format?.kind) {
    case "date":
      return { type: "date" };
    case "percent":
      return { type: "percent" };
    case "currency":
      return { type: "currency", currencyCode: format.code };
    case "number":
      return { type: "number", format: format.format };
    default:
      return { type: inferColumnType(cells) };
  }
}

/** A workbook range, header row included, as the sheet counts it from its first data row. */
function sheetRangeFromWorkbook(sqref: string, headerRows: number): string | undefined {
  const match = /^([A-Z]{1,3})(\d{1,7})(?::([A-Z]{1,3})(\d{1,7}))?$/u.exec(sqref);
  if (match === null) return undefined;
  const row = (text: string | undefined) => Math.max(1, Number(text) - headerRows);
  const start = `${match[1] ?? "A"}${String(row(match[2]))}`;
  const end = `${match[3] ?? match[1] ?? "A"}${String(row(match[4] ?? match[2]))}`;
  return `${start}:${end}`;
}
