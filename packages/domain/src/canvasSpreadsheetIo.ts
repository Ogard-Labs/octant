import {
  CANVAS_MAX_SPREADSHEET_COLUMNS,
  CANVAS_MAX_SPREADSHEET_ROWS,
  CANVAS_MAX_SPREADSHEET_SHEETS,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlockId,
  decodeCanvasSpreadsheetBlock,
  type CanvasScalar,
  type CanvasSpreadsheetBlock,
  type CanvasSpreadsheetCellValue,
  type CanvasSpreadsheetColumn,
  type CanvasSpreadsheetRow,
  type CanvasSpreadsheetSheet,
} from "@octant/contracts/canvas";
import { isCanvasShareSafeText } from "@octant/contracts/canvas-share";
import type { CanvasPaperLook } from "./canvasLooks";
import { buildSupportBundleZip } from "./supportBundlePolicy";
import {
  columnLettersToIndex,
  evaluateCanvasSpreadsheet,
  extractFormulaFunctionNames,
  indexToColumnLetters,
  isFormulaCell,
  isValidSpreadsheetFormulaSyntax,
  rewriteFormulaSheetNames,
  shiftFormulaRowRefs,
  spreadsheetCellDisplayValue,
  SUPPORTED_SPREADSHEET_FUNCTIONS,
} from "./canvasSpreadsheetFormula";

export const SPREADSHEET_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const SPREADSHEET_IMPORT_MAX_INFLATED_BYTES = 16 * 1024 * 1024;
export const SPREADSHEET_IMPORT_MAX_ZIP_ENTRIES = 64;
export const SPREADSHEET_IMPORT_MAX_ZIP_RATIO = 50;

function redactCellText(raw: string): string {
  return isCanvasShareSafeText(raw) ? raw : "[redacted]";
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function unescapeXml(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function csvCell(raw: string): string {
  const safe = redactCellText(raw);
  // Neutralize CSV formula injection for non-numeric text starting with =, +, -, @
  const neutralized = /^[=+\-@]/.test(safe) && !/^-?\d+(?:\.\d+)?$/.test(safe) ? `'${safe}` : safe;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replaceAll('"', '""')}"`;
  }
  return neutralized;
}

/**
 * Serialize one sheet (or the first sheet) of a `spreadsheet` block to RFC-4180
 * CSV, with secret/path redaction and formula-injection neutralization.
 */
export function serializeCanvasSpreadsheetCsv(
  block: CanvasSpreadsheetBlock,
  sheetId?: string,
): string {
  const evaluated = evaluateCanvasSpreadsheet(block);
  const sheet =
    (sheetId === undefined
      ? evaluated.sheets[0]
      : evaluated.sheets.find((s) => String(s.sheetId) === sheetId)) ?? evaluated.sheets[0];
  if (sheet === undefined) return "";
  const lines: string[] = [];
  lines.push(sheet.columns.map((col) => csvCell(col.label)).join(","));
  for (const row of sheet.rows) {
    lines.push(
      sheet.columns
        .map((_, idx) => {
          const val = spreadsheetCellDisplayValue(row.cells[idx]);
          return csvCell(val === null ? "" : String(val));
        })
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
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

/**
 * Build a zero-dependency OOXML `.xlsx` archive from a `spreadsheet` block
 * using stored ZIP entries (`buildSupportBundleZip`). Redacts secrets/host
 * paths and shifts formula row refs by +1 to account for row 1 headers.
 */
/**
 * A workbook's styles for a look: body cells in its face and text ink, and the
 * header row (style 1) bold in its heading face on its band, ruled beneath.
 */
function xlsxStylesXml(look: CanvasPaperLook): string {
  const font = (face: string | undefined, ink: string | undefined, bold: boolean) =>
    `<font>${bold ? "<b/>" : ""}<sz val="11"/>${ink === undefined ? "" : `<color rgb="FF${ink}"/>`}<name val="${escapeXml(face ?? "Calibri")}"/></font>`;
  const band =
    look.band === undefined
      ? ""
      : `<fill><patternFill patternType="solid"><fgColor rgb="FF${look.band}"/><bgColor indexed="64"/></patternFill></fill>`;
  const rule =
    look.rule === undefined
      ? ""
      : `<border><left/><right/><top/><bottom style="thin"><color rgb="FF${look.rule}"/></bottom><diagonal/></border>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">${font(look.bodyFont, look.text, false)}${font(look.headingFont ?? look.bodyFont, look.heading, true)}</fonts>
  <fills count="${band === "" ? "2" : "3"}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${band}</fills>
  <borders count="${rule === "" ? "1" : "2"}"><border><left/><right/><top/><bottom/><diagonal/></border>${rule}</borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="${band === "" ? "0" : "2"}" borderId="${rule === "" ? "0" : "1"}" xfId="0" applyFont="1" applyFill="${band === "" ? "0" : "1"}" applyBorder="${rule === "" ? "0" : "1"}"/></cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

/**
 * Write a spreadsheet block as an XLSX workbook. A look that lends faces or
 * colours adds a styles part; with none, the workbook carries values only, as
 * it always has.
 */
export function buildCanvasSpreadsheetXlsx(
  block: CanvasSpreadsheetBlock,
  timestamp: Date = new Date("2026-01-01T00:00:00.000Z"),
  look: CanvasPaperLook = {},
): Uint8Array {
  const evaluated = evaluateCanvasSpreadsheet(block);
  const entries: Array<{ readonly path: string; readonly contents: string }> = [];
  const styled = Object.keys(look).length > 0;
  const headerStyle = styled ? ' s="1"' : "";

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

  // Excel caps worksheet names at 31 characters and requires uniqueness
  // case-insensitively. Build a collision-free exported-name map and apply it
  // to both workbook sheet declarations and qualified formula references.
  const usedLowerNames = new Set<string>();
  const exportedSheetNames: string[] = [];
  const exportedRenames = new Map<string, string>();
  evaluated.sheets.forEach((sheet, idx) => {
    const cleaned =
      redactCellText(sheet.name)
        .replace(/[:\\/?*[\]]/g, " ")
        .trim() || `Sheet ${String(idx + 1)}`;
    let candidate = cleaned.slice(0, 31).trim() || `Sheet ${String(idx + 1)}`;
    let suffix = 2;
    while (usedLowerNames.has(candidate.toLowerCase())) {
      const tag = ` (${String(suffix)})`;
      candidate = `${cleaned.slice(0, Math.max(1, 31 - tag.length)).trim()}${tag}`;
      suffix += 1;
    }
    usedLowerNames.add(candidate.toLowerCase());
    exportedSheetNames.push(candidate);
    if (candidate !== sheet.name) {
      exportedRenames.set(sheet.name.toLowerCase(), candidate);
    }
  });

  const workbookSheetsXml = evaluated.sheets
    .map(
      (_, idx) =>
        `<sheet name="${escapeXml(exportedSheetNames[idx] ?? `Sheet ${String(idx + 1)}`)}" sheetId="${String(idx + 1)}" r:id="rId${String(idx + 1)}"/>`,
    )
    .join("");

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${workbookSheetsXml}</sheets>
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
  if (styled) entries.push({ path: "xl/styles.xml", contents: xlsxStylesXml(look) });

  evaluated.sheets.forEach((sheet, sheetIdx) => {
    const rowXmls: string[] = [];
    // Row 1: column headers
    const headerCells = sheet.columns
      .map((col, cIdx) => {
        const ref = `${indexToColumnLetters(cIdx)}1`;
        return `<c r="${ref}"${headerStyle} t="inlineStr"><is><t>${escapeXml(redactCellText(col.label))}</t></is></c>`;
      })
      .join("");
    rowXmls.push(`<row r="1">${headerCells}</row>`);

    sheet.rows.forEach((row, rIdx) => {
      const excelRow = rIdx + 2;
      const cellXmls = sheet.columns
        .map((_, cIdx) => {
          const ref = `${indexToColumnLetters(cIdx)}${String(excelRow)}`;
          const cell = row.cells[cIdx];
          if (cell === undefined || cell === null) return "";
          if (isFormulaCell(cell)) {
            if (!isCanvasShareSafeText(cell.formula)) {
              return `<c r="${ref}" t="inlineStr"><is><t>[redacted]</t></is></c>`;
            }
            const renamed = rewriteFormulaSheetNames(cell.formula, exportedRenames);
            const shifted = shiftFormulaRowRefs(renamed, 1).slice(1);
            const cachedXml =
              cell.error !== undefined
                ? `<v>${escapeXml(cell.error)}</v>`
                : cell.cached === undefined || cell.cached === null
                  ? ""
                  : typeof cell.cached === "number"
                    ? `<v>${String(cell.cached)}</v>`
                    : typeof cell.cached === "boolean"
                      ? `<v>${cell.cached ? "1" : "0"}</v>`
                      : `<v>${escapeXml(redactCellText(cell.cached))}</v>`;
            const typeAttr =
              cell.error !== undefined
                ? ' t="e"'
                : typeof cell.cached === "string"
                  ? ' t="str"'
                  : typeof cell.cached === "boolean"
                    ? ' t="b"'
                    : "";
            return `<c r="${ref}"${typeAttr}><f>${escapeXml(shifted)}</f>${cachedXml}</c>`;
          }
          if (typeof cell === "number") {
            return `<c r="${ref}"><v>${String(cell)}</v></c>`;
          }
          if (typeof cell === "boolean") {
            return `<c r="${ref}" t="b"><v>${cell ? "1" : "0"}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(redactCellText(cell))}</t></is></c>`;
        })
        .filter((chunk) => chunk.length > 0)
        .join("");
      rowXmls.push(`<row r="${String(excelRow)}">${cellXmls}</row>`);
    });

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXmls.join("")}</sheetData>
</worksheet>`;
    entries.push({
      path: `xl/worksheets/sheet${String(sheetIdx + 1)}.xml`,
      contents: sheetXml,
    });
  });

  return buildSupportBundleZip(entries, timestamp);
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

function parseSharedStrings(xml: string): ReadonlyArray<string> {
  const result: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let match: RegExpExecArray | null;
  while ((match = siRegex.exec(xml)) !== null) {
    const body = match[1] ?? "";
    const parts: string[] = [];
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(body)) !== null) {
      parts.push(unescapeXml(tMatch[1] ?? ""));
    }
    result.push(parts.join(""));
  }
  return result;
}

function parseXmlAttr(tag: string, attr: string): string | undefined {
  const match = new RegExp(`\\b${attr}="([^"]*)"`).exec(tag);
  return match?.[1] === undefined ? undefined : unescapeXml(match[1]);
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
  const relRegex = /<Relationship\b([^>]*)\/?>/g;
  let relMatch: RegExpExecArray | null;
  while ((relMatch = relRegex.exec(relsXml)) !== null) {
    const attrs = relMatch[1] ?? "";
    const id = parseXmlAttr(attrs, "Id");
    const target = parseXmlAttr(attrs, "Target");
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

  const warnings: string[] = [];
  const sheetSpecs: Array<{ readonly name: string; readonly path: string }> = [];
  const sheetTagRegex = /<sheet\b([^>]*)\/?>/g;
  let sheetMatch: RegExpExecArray | null;
  while ((sheetMatch = sheetTagRegex.exec(workbookXml)) !== null) {
    const attrs = sheetMatch[1] ?? "";
    const name = parseXmlAttr(attrs, "name") ?? `Sheet ${String(sheetSpecs.length + 1)}`;
    const rId = parseXmlAttr(attrs, "r:id");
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
    readonly grid: Map<
      number,
      Map<number, { readonly cell: CanvasSpreadsheetCellValue; readonly hasFormula: boolean }>
    >;
    readonly maxRow: number;
    readonly colCount: number;
    readonly hasHeaderRow: boolean;
  }

  const parsedRawSheets: ParsedRawSheet[] = [];
  const sheetHeaderOffsetByName = new Map<string, number>();

  for (const [sIdx, spec] of sheetSpecs.slice(0, CANVAS_MAX_SPREADSHEET_SHEETS).entries()) {
    const sheetXml = xmlFiles.get(spec.path);
    if (sheetXml === undefined) continue;
    const grid = new Map<
      number,
      Map<number, { readonly cell: CanvasSpreadsheetCellValue; readonly hasFormula: boolean }>
    >();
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
      const attrs = sheetXml.slice(openIdx + 2, selfClosing ? tagEnd - 1 : tagEnd);
      let body = "";
      if (selfClosing) {
        cellPos = tagEnd + 1;
      } else {
        const closeIdx = sheetXml.indexOf("</c>", tagEnd + 1);
        if (closeIdx === -1) break;
        body = sheetXml.slice(tagEnd + 1, closeIdx);
        cellPos = closeIdx + 4;
      }
      const refAttr = parseXmlAttr(attrs, "r");
      if (refAttr === undefined) continue;
      const refParts = /^([A-Za-z]{1,3})(\d{1,6})$/.exec(refAttr);
      if (refParts === null) continue;
      const col = columnLettersToIndex(refParts[1] ?? "");
      const row = Number.parseInt(refParts[2] ?? "0", 10) - 1;
      if (col < 0 || row < 0) continue;
      if (col >= CANVAS_MAX_SPREADSHEET_COLUMNS || row > CANVAS_MAX_SPREADSHEET_ROWS) continue;
      maxCol = Math.max(maxCol, col);
      maxRow = Math.max(maxRow, row);

      const type = parseXmlAttr(attrs, "t");
      const formulaMatch = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(body);
      const valueMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
      const inlineMatch = /<is\b[^>]*>[\s\S]*?<t\b[^>]*>([\s\S]*?)<\/t>[\s\S]*?<\/is>/.exec(body);

      let scalar: CanvasScalar = null;
      if (type === "inlineStr" && inlineMatch !== null) {
        scalar = unescapeXml(inlineMatch[1] ?? "").slice(0, 512);
      } else if (type === "s" && valueMatch !== null) {
        const idx = Number.parseInt(valueMatch[1] ?? "-1", 10);
        scalar = (sharedStrings[idx] ?? "").slice(0, 512);
      } else if (type === "b" && valueMatch !== null) {
        scalar = (valueMatch[1] ?? "").trim() === "1";
      } else if (type === "str" && valueMatch !== null) {
        scalar = unescapeXml(valueMatch[1] ?? "").slice(0, 512);
      } else if (type === "e" && valueMatch !== null) {
        scalar = unescapeXml(valueMatch[1] ?? "").slice(0, 32);
      } else if (valueMatch !== null) {
        const rawNum = Number((valueMatch[1] ?? "").trim());
        scalar = Number.isFinite(rawNum) ? rawNum : unescapeXml(valueMatch[1] ?? "").slice(0, 512);
      }

      let cellValue: CanvasSpreadsheetCellValue = scalar;
      let hasFormula = false;
      if (formulaMatch !== null && (formulaMatch[1] ?? "").trim().length > 0) {
        const rawFormula = `=${unescapeXml(formulaMatch[1] ?? "").trim()}`;
        if (!isValidSpreadsheetFormulaSyntax(rawFormula)) {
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

      const rowMap = grid.get(row) ?? new Map();
      rowMap.set(col, { cell: cellValue, hasFormula });
      grid.set(row, rowMap);
    }

    if (maxCol < 0 || maxRow < 0) continue;
    const colCount = Math.min(maxCol + 1, CANVAS_MAX_SPREADSHEET_COLUMNS);
    // Treat row 0 as headers when row 0 has no formulas and row 1 exists
    const row0 = grid.get(0);
    const hasHeaderRow =
      maxRow >= 1 &&
      row0 !== undefined &&
      Array.from(row0.values()).every(
        (entry) => !entry.hasFormula && typeof entry.cell === "string",
      );
    const sheetName = spec.name.trim().slice(0, 40) || `Sheet ${String(sIdx + 1)}`;
    const rowOffset = hasHeaderRow ? -1 : 0;
    sheetHeaderOffsetByName.set(spec.name.trim().toLowerCase(), rowOffset);
    sheetHeaderOffsetByName.set(sheetName.toLowerCase(), rowOffset);
    parsedRawSheets.push({ sIdx, name: sheetName, grid, maxRow, colCount, hasHeaderRow });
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

    const rows: CanvasSpreadsheetRow[] = [];
    for (
      let r = dataStartRow;
      r <= Math.min(rawSheet.maxRow, dataStartRow + CANVAS_MAX_SPREADSHEET_ROWS - 1);
      r += 1
    ) {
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
          return entry.cell;
        },
      );
      rows.push({ id: `r${String(rows.length + 1)}` as CanvasSpreadsheetRow["id"], cells });
    }

    const columns: CanvasSpreadsheetColumn[] = Array.from({ length: rawSheet.colCount }, (_, c) => {
      const headerCell = rawSheet.hasHeaderRow ? row0?.get(c)?.cell : undefined;
      const label =
        typeof headerCell === "string" && headerCell.trim().length > 0
          ? headerCell.trim().slice(0, 120)
          : indexToColumnLetters(c);
      return {
        id: `c${String(c + 1)}` as CanvasSpreadsheetColumn["id"],
        label,
        type: inferColumnType(rows.map((r) => r.cells[c] ?? null)),
      };
    });
    const firstCol = columns[0];
    if (firstCol === undefined) continue;
    importedSheets.push({
      sheetId: `sheet-${String(rawSheet.sIdx + 1)}` as CanvasSpreadsheetSheet["sheetId"],
      name: rawSheet.name,
      columns: [firstCol, ...columns.slice(1)],
      rows,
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
    });
    return { ok: true, block: evaluateCanvasSpreadsheet(block), warnings };
  } catch {
    return { ok: false, message: "Imported XLSX workbook could not be validated." };
  }
}
