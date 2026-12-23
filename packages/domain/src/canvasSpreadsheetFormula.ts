import type {
  CanvasBlock,
  CanvasChartBlock,
  CanvasScalar,
  CanvasSpreadsheetBlock,
  CanvasSpreadsheetCellValue,
  CanvasSpreadsheetColumn,
  CanvasSpreadsheetConditionalFormat,
  CanvasSpreadsheetErrorCode,
  CanvasSpreadsheetFormulaCell,
  CanvasSpreadsheetRow,
  CanvasSpreadsheetSheet,
  CanvasSpreadsheetToolEdit,
} from "@octant/contracts/canvas";
import {
  CANVAS_MAX_SPREADSHEET_COLUMNS,
  CANVAS_MAX_SPREADSHEET_ROWS,
  CANVAS_MAX_SPREADSHEET_SHEETS,
  canvasSpreadsheetNamedRangeIsValid,
  decodeCanvasTableRowId,
} from "@octant/contracts/canvas";
import {
  ADOPTED_SPREADSHEET_FUNCTION_NAMES,
  callAdoptedSpreadsheetFunction,
  isAdoptedSpreadsheetFunction,
  type SpreadsheetFunctionArgument,
} from "./canvasSpreadsheetFunctions";

export const SPREADSHEET_MAX_EVAL_STEPS = 50_000;
export const SPREADSHEET_MAX_CALL_DEPTH = 64;
export const SPREADSHEET_MAX_RESULT_STRING_CHARS = 512;

/**
 * Every function a formula may call: the host's own, then the pure ones it
 * adopts from formula.js (`canvasSpreadsheetFunctions`), aliases included.
 */
export const SUPPORTED_SPREADSHEET_FUNCTIONS: ReadonlySet<string> = new Set([
  ...ADOPTED_SPREADSHEET_FUNCTION_NAMES,
  "SUM",
  "AVERAGE",
  "MIN",
  "MAX",
  "COUNT",
  "COUNTA",
  "ROUND",
  "FLOOR",
  "CEILING",
  "ABS",
  "POWER",
  "MOD",
  "IF",
  "IFERROR",
  "AND",
  "OR",
  "NOT",
  "SUMIF",
  "COUNTIF",
  "AVERAGEIF",
  "INDEX",
  "MATCH",
  "VLOOKUP",
  "XLOOKUP",
  "CONCAT",
  "LEN",
  "LEFT",
  "RIGHT",
  "TRIM",
  "IFNA",
  "IFS",
  "SWITCH",
  "CHOOSE",
  "DAYS",
  "COMBIN",
]);

export type SpreadsheetEvalValue =
  | { readonly kind: "value"; readonly value: CanvasScalar }
  | { readonly kind: "error"; readonly code: CanvasSpreadsheetErrorCode };

function okVal(value: CanvasScalar): SpreadsheetEvalValue {
  return { kind: "value", value };
}

function errVal(code: CanvasSpreadsheetErrorCode): SpreadsheetEvalValue {
  return { kind: "error", code };
}

export function isFormulaCell(
  cell: CanvasSpreadsheetCellValue,
): cell is CanvasSpreadsheetFormulaCell {
  return typeof cell === "object" && cell !== null && "formula" in cell;
}

export function columnLettersToIndex(letters: string): number {
  let index = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    const code = upper.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    index = index * 26 + (code - 64);
  }
  return index - 1;
}

export function indexToColumnLetters(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export interface ParsedCellAddress {
  readonly sheetName?: string;
  readonly col: number;
  readonly row: number;
}

export interface ParsedRangeAddress {
  readonly sheetName?: string;
  readonly startCol: number;
  readonly startRow: number;
  readonly endCol: number;
  readonly endRow: number;
}

const SINGLE_CELL_RE = /^\$?([A-Za-z]{1,3})\$?(\d{1,5})$/;

export function parseCellRef(raw: string): ParsedCellAddress | undefined {
  const trimmed = raw.trim();
  const bang = trimmed.lastIndexOf("!");
  let sheetName: string | undefined;
  let refPart = trimmed;
  if (bang !== -1) {
    let rawSheet = trimmed.slice(0, bang).trim();
    if (rawSheet.startsWith("'") && rawSheet.endsWith("'") && rawSheet.length >= 2) {
      rawSheet = rawSheet.slice(1, -1).replaceAll("''", "'");
    }
    sheetName = rawSheet;
    refPart = trimmed.slice(bang + 1).trim();
  }
  const match = SINGLE_CELL_RE.exec(refPart);
  if (match === null) return undefined;
  const colLetters = match[1];
  const rowDigits = match[2];
  if (colLetters === undefined || rowDigits === undefined) return undefined;
  const col = columnLettersToIndex(colLetters);
  const rowNum = Number.parseInt(rowDigits, 10);
  if (col < 0 || !Number.isInteger(rowNum) || rowNum < 1) return undefined;
  return {
    ...(sheetName === undefined ? {} : { sheetName }),
    col,
    row: rowNum - 1,
  };
}

export function parseRangeRef(raw: string): ParsedRangeAddress | undefined {
  const trimmed = raw.trim();
  const colon = trimmed.indexOf(":");
  if (colon === -1) {
    const single = parseCellRef(trimmed);
    if (single === undefined) return undefined;
    return {
      ...(single.sheetName === undefined ? {} : { sheetName: single.sheetName }),
      startCol: single.col,
      startRow: single.row,
      endCol: single.col,
      endRow: single.row,
    };
  }
  const left = parseCellRef(trimmed.slice(0, colon));
  const right = parseCellRef(trimmed.slice(colon + 1));
  if (left === undefined || right === undefined) return undefined;
  const sheetName = left.sheetName ?? right.sheetName;
  return {
    ...(sheetName === undefined ? {} : { sheetName }),
    startCol: Math.min(left.col, right.col),
    startRow: Math.min(left.row, right.row),
    endCol: Math.max(left.col, right.col),
    endRow: Math.max(left.row, right.row),
  };
}

/**
 * Where each of a block's names points, keyed in lower case: its range with
 * its sheet's name, or undefined for a name whose sheet the block no longer
 * holds, which a formula reads as `#REF!`.
 */
export type SpreadsheetNamedRanges = ReadonlyMap<string, ParsedRangeAddress | undefined>;

const NO_NAMED_RANGES: SpreadsheetNamedRanges = new Map();

export function spreadsheetNamedRanges(
  block: Pick<CanvasSpreadsheetBlock, "sheets" | "names">,
): SpreadsheetNamedRanges {
  if (block.names === undefined || block.names.length === 0) return NO_NAMED_RANGES;
  const named = new Map<string, ParsedRangeAddress | undefined>();
  for (const entry of block.names) {
    const sheet = block.sheets.find((candidate) => String(candidate.sheetId) === entry.sheetId);
    const range = parseRangeRef(entry.range);
    named.set(
      entry.name.toLowerCase(),
      sheet === undefined || range === undefined ? undefined : { ...range, sheetName: sheet.name },
    );
  }
  return named;
}

/**
 * A range a sheet-bound chart reads on its own sheet: an address such as
 * `B2:B13`, or the name of a range on that sheet. Undefined for anything
 * else, a name on another sheet included, because a chart reads one sheet.
 */
export function spreadsheetRangeOnSheet(
  raw: string,
  block: Pick<CanvasSpreadsheetBlock, "names">,
  sheetId: string,
): ParsedRangeAddress | undefined {
  const address = parseRangeRef(raw);
  if (address !== undefined) return address;
  const key = raw.trim().toLowerCase();
  const entry = block.names?.find((candidate) => candidate.name.toLowerCase() === key);
  if (entry === undefined || entry.sheetId !== sheetId) return undefined;
  return parseRangeRef(entry.range);
}

/**
 * Shift 1-based row numbers inside a formula's A1 cell references by `delta`
 * (or a per-sheet delta resolver for cross-sheet references, where `undefined`
 * denotes the formula's own sheet). Leaves string literals untouched.
 */
export function shiftFormulaRowRefs(
  formula: string,
  delta: number | ((sheetName: string | undefined) => number),
): string {
  if (!formula.startsWith("=")) return formula;
  if (typeof delta === "number" && delta === 0) return formula;
  const resolveDelta = typeof delta === "function" ? delta : () => delta;
  return mapFormulaCellRefs(formula, (ref) => {
    const shifted = Math.max(1, ref.row + resolveDelta(ref.sheetName));
    return `${ref.colAbsolute ? "$" : ""}${ref.colLetters}${ref.rowAbsolute ? "$" : ""}${String(shifted)}`;
  });
}

/**
 * Copies a formula `rowDelta` rows down and `colDelta` columns across, the way
 * a fill or a paste moves it: a reference moves unless its row or column is
 * fixed with `$`, and one that would move off the sheet's top or left edge
 * becomes `#REF!`.
 */
export function fillSpreadsheetFormula(
  formula: string,
  rowDelta: number,
  colDelta: number,
): string {
  if (!formula.startsWith("=")) return formula;
  if (rowDelta === 0 && colDelta === 0) return formula;
  return mapFormulaCellRefs(formula, (ref) => {
    const row = ref.rowAbsolute ? ref.row : ref.row + rowDelta;
    const col = ref.colAbsolute
      ? columnLettersToIndex(ref.colLetters)
      : columnLettersToIndex(ref.colLetters) + colDelta;
    if (row < 1 || col < 0) return "#REF!";
    return `${ref.colAbsolute ? "$" : ""}${indexToColumnLetters(col)}${ref.rowAbsolute ? "$" : ""}${String(row)}`;
  });
}

/** One A1 cell reference inside a formula, as `mapFormulaCellRefs` finds it. */
interface FormulaCellRef {
  /** The sheet the reference names, or undefined for the formula's own sheet. */
  readonly sheetName: string | undefined;
  readonly colAbsolute: boolean;
  readonly colLetters: string;
  readonly rowAbsolute: boolean;
  /** The 1-based row number as written. */
  readonly row: number;
}

/**
 * Rewrites each A1 cell reference in a formula through `rewrite`, leaving
 * string literals, function names, and everything else as written. A range's
 * two ends are rewritten one at a time, with the sheet named before the first
 * applying to both.
 */
function mapFormulaCellRefs(formula: string, rewrite: (ref: FormulaCellRef) => string): string {
  let out = "=";
  let i = 1;
  let activeSheetName: string | undefined = undefined;
  while (i < formula.length) {
    const ch = formula[i] ?? "";
    if (ch === '"') {
      activeSheetName = undefined;
      out += ch;
      i += 1;
      while (i < formula.length) {
        const c = formula[i] ?? "";
        out += c;
        i += 1;
        if (c === '"') {
          if (formula[i] === '"') {
            out += '"';
            i += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }
    if (ch === "'") {
      const start = i;
      let rawName = "";
      out += ch;
      i += 1;
      while (i < formula.length) {
        const c = formula[i] ?? "";
        out += c;
        i += 1;
        if (c === "'") {
          if (formula[i] === "'") {
            out += "'";
            rawName += "'";
            i += 1;
          } else {
            break;
          }
        } else {
          rawName += c;
        }
      }
      if (formula[i] === "!") {
        out += "!";
        i += 1;
        activeSheetName = rawName;
      } else if (start >= 0) {
        activeSheetName = undefined;
      }
      continue;
    }
    const prev = i > 1 ? (formula[i - 1] ?? "") : "";
    if (!/[A-Za-z0-9_.]/.test(prev)) {
      const rest = formula.slice(i);
      const sheetMatch = /^([A-Za-z_][A-Za-z0-9_.]*)!/.exec(rest);
      if (sheetMatch !== null) {
        const sheetName = sheetMatch[1] ?? "";
        out += sheetMatch[0];
        i += sheetMatch[0].length;
        activeSheetName = sheetName;
        continue;
      }
      const match = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5})(?![A-Za-z0-9_(])/.exec(rest);
      if (match !== null) {
        out += rewrite({
          sheetName: activeSheetName,
          colAbsolute: (match[1] ?? "") === "$",
          colLetters: match[2] ?? "",
          rowAbsolute: (match[3] ?? "") === "$",
          row: Number.parseInt(match[4] ?? "0", 10),
        });
        i += match[0].length;
        if (formula[i] !== ":") {
          activeSheetName = undefined;
        }
        continue;
      }
    }
    if (ch !== ":") {
      activeSheetName = undefined;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Rewrite qualified sheet references (`OldName!A1`, `'Old Name'!A1:B2`) inside
 * a formula in a single pass, preserving string literals verbatim. An export
 * resolves a case-insensitive name before an exact sheet ID, as evaluation does.
 */
export function rewriteFormulaSheetNames(
  formula: string,
  renamesByLowerName: ReadonlyMap<string, string>,
  namesBySheetId?: ReadonlyMap<string, string>,
): string {
  if (!formula.startsWith("=")) return formula;
  const mappedName = (name: string) =>
    renamesByLowerName.get(name.toLowerCase()) ?? namesBySheetId?.get(name);
  const formatPrefix = (nextName: string): string =>
    /^[A-Za-z_][A-Za-z0-9_.]*$/.test(nextName)
      ? `${nextName}!`
      : `'${nextName.replaceAll("'", "''")}'!`;
  let out = "=";
  let i = 1;
  while (i < formula.length) {
    const ch = formula[i] ?? "";
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < formula.length) {
        const c = formula[i] ?? "";
        out += c;
        i += 1;
        if (c === '"') {
          if (formula[i] === '"') {
            out += '"';
            i += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }
    if (ch === "'") {
      const start = i;
      let rawName = "";
      i += 1;
      while (i < formula.length) {
        const c = formula[i] ?? "";
        i += 1;
        if (c === "'") {
          if (formula[i] === "'") {
            rawName += "'";
            i += 1;
          } else {
            break;
          }
        } else {
          rawName += c;
        }
      }
      if (formula[i] === "!") {
        i += 1;
        const mapped = mappedName(rawName);
        out += mapped === undefined ? formula.slice(start, i) : formatPrefix(mapped);
      } else {
        out += formula.slice(start, i);
      }
      continue;
    }
    const prev = i > 1 ? (formula[i - 1] ?? "") : "";
    if (!/[A-Za-z0-9_.]/.test(prev)) {
      const rest = formula.slice(i);
      const sheetMatch = /^([A-Za-z_][A-Za-z0-9_.]*)!/.exec(rest);
      if (sheetMatch !== null) {
        const name = sheetMatch[1] ?? "";
        const mapped = mappedName(name);
        out += mapped === undefined ? sheetMatch[0] : formatPrefix(mapped);
        i += sheetMatch[0].length;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Rewrite qualified sheet references (`OldName!A1`, `'Old Name'!A1:B2`) inside
 * a formula when a sheet is renamed, preserving string literals verbatim.
 */
export function rewriteFormulaSheetName(formula: string, oldName: string, newName: string): string {
  if (!formula.startsWith("=") || oldName.toLowerCase() === newName.toLowerCase()) return formula;
  return rewriteFormulaSheetNames(formula, new Map([[oldName.toLowerCase(), newName]]));
}

/**
 * Rename one sheet in a spreadsheet block and update all qualified formula
 * references across every sheet in the workbook before re-evaluating.
 */
export function renameSpreadsheetSheetInBlock(
  block: CanvasSpreadsheetBlock,
  sheetId: string,
  nextName: string,
): CanvasSpreadsheetBlock {
  const target = block.sheets.find((sheet) => String(sheet.sheetId) === sheetId);
  if (target === undefined) return block;
  const trimmed = nextName.trim().slice(0, 40);
  if (trimmed.length === 0 || trimmed === target.name) return block;
  const oldName = target.name;
  const updatedSheets = block.sheets.map((sheet) => ({
    ...sheet,
    name: String(sheet.sheetId) === sheetId ? trimmed : sheet.name,
    rows: sheet.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) =>
        isFormulaCell(cell)
          ? { ...cell, formula: rewriteFormulaSheetName(cell.formula, oldName, trimmed) }
          : cell,
      ),
    })),
  }));
  const first = updatedSheets[0];
  if (first === undefined) return block;
  return evaluateCanvasSpreadsheet({
    ...block,
    sheets: [first, ...updatedSheets.slice(1)],
  });
}

/**
 * Rewrite formula cell and range references after deleting 1-based row
 * `deletedRow` on sheet `targetSheetName`. Unqualified refs are adjusted only
 * when `isOwnSheet` is true; qualified refs (`Sheet!A2`, `'My Sheet'!A1:B3`)
 * are adjusted when they name `targetSheetName`. References pointing exclusively
 * at the deleted row become `#REF!`.
 */
export function adjustFormulaForDeletedRow(
  formula: string,
  deletedRow: number,
  targetSheetName: string,
  isOwnSheet: boolean,
): string {
  if (!formula.startsWith("=") || deletedRow < 1) return formula;
  const targetLower = targetSheetName.toLowerCase();
  const targetsDeletedSheet = (sheetName: string | undefined): boolean =>
    sheetName === undefined ? isOwnSheet : sheetName.trim().toLowerCase() === targetLower;

  let out = "=";
  let i = 1;
  while (i < formula.length) {
    const ch = formula[i] ?? "";
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < formula.length) {
        const c = formula[i] ?? "";
        out += c;
        i += 1;
        if (c === '"') {
          if (formula[i] === '"') {
            out += '"';
            i += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }

    // Parse an optional sheet prefix (`'Sheet Name'!` or `SheetName!`) immediately
    // followed by a cell ref or range (`A1` or `A1:B3`).
    const prev = i > 1 ? (formula[i - 1] ?? "") : "";
    let prefixText = "";
    let sheetName: string | undefined = undefined;
    let refStart = i;

    if (ch === "'") {
      let j = i + 1;
      let rawName = "";
      let closed = false;
      while (j < formula.length) {
        const c = formula[j] ?? "";
        j += 1;
        if (c === "'") {
          if (formula[j] === "'") {
            rawName += "'";
            j += 1;
          } else {
            closed = true;
            break;
          }
        } else {
          rawName += c;
        }
      }
      if (closed && formula[j] === "!") {
        prefixText = formula.slice(i, j + 1);
        sheetName = rawName;
        refStart = j + 1;
      } else {
        out += formula.slice(i, j);
        i = j;
        continue;
      }
    } else if (!/[A-Za-z0-9_.]/.test(prev)) {
      const sheetMatch = /^([A-Za-z_][A-Za-z0-9_.]*)!/.exec(formula.slice(i));
      if (sheetMatch !== null) {
        prefixText = sheetMatch[0];
        sheetName = sheetMatch[1];
        refStart = i + sheetMatch[0].length;
      }
    }

    const canMatchRef = prefixText.length > 0 || !/[A-Za-z0-9_.]/.test(prev);
    if (canMatchRef) {
      const rest = formula.slice(refStart);
      const rangeMatch =
        /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5}):(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5})(?![A-Za-z0-9_(])/.exec(
          rest,
        );
      if (rangeMatch !== null) {
        if (!targetsDeletedSheet(sheetName)) {
          out += prefixText + rangeMatch[0];
        } else {
          const c1Abs = rangeMatch[1] ?? "";
          const c1 = rangeMatch[2] ?? "";
          const r1Abs = rangeMatch[3] ?? "";
          const r1 = Number.parseInt(rangeMatch[4] ?? "0", 10);
          const c2Abs = rangeMatch[5] ?? "";
          const c2 = rangeMatch[6] ?? "";
          const r2Abs = rangeMatch[7] ?? "";
          const r2 = Number.parseInt(rangeMatch[8] ?? "0", 10);
          const minR = Math.min(r1, r2);
          const maxR = Math.max(r1, r2);
          if (minR === deletedRow && maxR === deletedRow) {
            out += "#REF!";
          } else {
            const adj = (r: number, isMax: boolean): number => {
              if (r > deletedRow) return r - 1;
              if (r === deletedRow && isMax) return r - 1;
              return r;
            };
            const nextR1 = r1 <= r2 ? adj(r1, false) : adj(r1, true);
            const nextR2 = r1 <= r2 ? adj(r2, true) : adj(r2, false);
            out += `${prefixText}${c1Abs}${c1}${r1Abs}${String(nextR1)}:${c2Abs}${c2}${r2Abs}${String(nextR2)}`;
          }
        }
        i = refStart + rangeMatch[0].length;
        continue;
      }

      const cellMatch = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5})(?![A-Za-z0-9_(])/.exec(rest);
      if (cellMatch !== null) {
        if (!targetsDeletedSheet(sheetName)) {
          out += prefixText + cellMatch[0];
        } else {
          const cAbs = cellMatch[1] ?? "";
          const cLetters = cellMatch[2] ?? "";
          const rAbs = cellMatch[3] ?? "";
          const r = Number.parseInt(cellMatch[4] ?? "0", 10);
          if (r === deletedRow) {
            out += "#REF!";
          } else {
            const nextR = r > deletedRow ? r - 1 : r;
            out += `${prefixText}${cAbs}${cLetters}${rAbs}${String(nextR)}`;
          }
        }
        i = refStart + cellMatch[0].length;
        continue;
      }
    }

    if (prefixText.length > 0) {
      out += prefixText;
      i = refStart;
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

/**
 * The block's names after row `deletedRow` (counted from 1) of a sheet is
 * deleted: a range below it moves up, a range across it shrinks, and a name
 * whose whole range was that row is dropped, as a formula that read only that
 * row reads `#REF!`.
 */
function namesAfterDeletedRow(
  names: CanvasSpreadsheetBlock["names"],
  sheetId: string,
  sheetName: string,
  deletedRow: number,
): CanvasSpreadsheetBlock["names"] {
  if (names === undefined) return undefined;
  return names.flatMap((entry) => {
    if (entry.sheetId !== sheetId) return [entry];
    const range = adjustFormulaForDeletedRow(`=${entry.range}`, deletedRow, sheetName, true).slice(
      1,
    );
    return canvasSpreadsheetNamedRangeIsValid(range) ? [{ ...entry, range }] : [];
  });
}

/** The block with these names, or with none when the list is empty. */
export function withSpreadsheetNames(
  block: CanvasSpreadsheetBlock,
  names: CanvasSpreadsheetBlock["names"],
): CanvasSpreadsheetBlock {
  const { names: _names, ...rest } = block;
  return names === undefined || names.length === 0 ? rest : { ...rest, names };
}

/** The block's names without those on a sheet it no longer holds. */
export function spreadsheetNamesWithoutSheet(
  names: CanvasSpreadsheetBlock["names"],
  sheetId: string,
): CanvasSpreadsheetBlock["names"] {
  return names?.filter((entry) => entry.sheetId !== sheetId);
}

/**
 * Delete one row by 0-based index from a sheet and update all workbook formula
 * references targeting that sheet, and the names on it, before re-evaluating.
 */
export function deleteSpreadsheetRowInBlock(
  block: CanvasSpreadsheetBlock,
  sheetId: string,
  rowIndex: number,
): CanvasSpreadsheetBlock {
  const target = block.sheets.find((sheet) => String(sheet.sheetId) === sheetId);
  if (target === undefined || rowIndex < 0 || rowIndex >= target.rows.length) return block;
  const deletedRow1Based = rowIndex + 1;
  const targetName = target.name;
  const updatedSheets = block.sheets.map((sheet) => {
    const isTarget = String(sheet.sheetId) === sheetId;
    const keptRows = isTarget ? sheet.rows.filter((_, idx) => idx !== rowIndex) : sheet.rows;
    return {
      ...sheet,
      rows: keptRows.map((row) => ({
        ...row,
        cells: row.cells.map((cell) =>
          isFormulaCell(cell)
            ? {
                ...cell,
                formula: adjustFormulaForDeletedRow(
                  cell.formula,
                  deletedRow1Based,
                  targetName,
                  isTarget,
                ),
              }
            : cell,
        ),
      })),
    };
  });
  const first = updatedSheets[0];
  if (first === undefined) return block;
  return evaluateCanvasSpreadsheet(
    withSpreadsheetNames(
      { ...block, sheets: [first, ...updatedSheets.slice(1)] },
      namesAfterDeletedRow(block.names, sheetId, targetName, deletedRow1Based),
    ),
  );
}

/**
 * Return whether a formula tokenizes and parses cleanly under the supported
 * syntax, reading `names` as the ranges they name.
 */
export function isValidSpreadsheetFormulaSyntax(
  formula: string,
  names: SpreadsheetNamedRanges = NO_NAMED_RANGES,
): boolean {
  if (!formula.startsWith("=")) return false;
  const tokens = tokenizeFormula(formula.slice(1));
  if (!tokens.ok) return false;
  return new FormulaParser(tokens.tokens, names).parse().ok;
}

/** Extract all function names referenced in a formula (uppercased). */
export function extractFormulaFunctionNames(formula: string): ReadonlyArray<string> {
  if (!formula.startsWith("=")) return [];
  const tokens = tokenizeFormula(formula.slice(1));
  if (!tokens.ok) return [];
  const names: string[] = [];
  for (let i = 0; i < tokens.tokens.length; i += 1) {
    const token = tokens.tokens[i];
    const next = tokens.tokens[i + 1];
    if (token?.kind === "ident" && next?.kind === "lparen") {
      names.push(token.value.toUpperCase());
    }
  }
  return names;
}

type Token =
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "error"; readonly code: CanvasSpreadsheetErrorCode }
  | { readonly kind: "ident"; readonly value: string }
  | { readonly kind: "quoted-sheet"; readonly value: string }
  | { readonly kind: "op"; readonly value: string }
  | { readonly kind: "lparen" }
  | { readonly kind: "rparen" }
  | { readonly kind: "comma" }
  | { readonly kind: "colon" }
  | { readonly kind: "bang" }
  | { readonly kind: "eof" };

const ERROR_LITERALS: ReadonlyArray<CanvasSpreadsheetErrorCode> = [
  "#DIV/0!",
  "#VALUE!",
  "#CYCLE!",
  "#NAME?",
  "#REF!",
  "#NUM!",
  "#N/A",
];

function tokenizeFormula(
  source: string,
):
  | { readonly ok: true; readonly tokens: ReadonlyArray<Token> }
  | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i] ?? "";
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma" });
      i += 1;
      continue;
    }
    if (ch === ":") {
      tokens.push({ kind: "colon" });
      i += 1;
      continue;
    }
    if (ch === "!") {
      tokens.push({ kind: "bang" });
      i += 1;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (two === "<>" || two === "<=" || two === ">=") {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/^&=<>".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      let str = "";
      let closed = false;
      while (i < source.length) {
        const c = source[i] ?? "";
        if (c === '"') {
          if (source[i + 1] === '"') {
            str += '"';
            i += 2;
          } else {
            i += 1;
            closed = true;
            break;
          }
        } else {
          str += c;
          i += 1;
        }
      }
      if (!closed) return { ok: false, error: "#VALUE!" };
      tokens.push({ kind: "string", value: str });
      continue;
    }
    if (ch === "'") {
      i += 1;
      let sheet = "";
      let closed = false;
      while (i < source.length) {
        const c = source[i] ?? "";
        if (c === "'") {
          if (source[i + 1] === "'") {
            sheet += "'";
            i += 2;
          } else {
            i += 1;
            closed = true;
            break;
          }
        } else {
          sheet += c;
          i += 1;
        }
      }
      if (!closed) return { ok: false, error: "#REF!" };
      tokens.push({ kind: "quoted-sheet", value: sheet });
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const start = i;
      while (i < source.length && /[0-9.]/.test(source[i] ?? "")) i += 1;
      // An exponent is an E, an optional sign, and at least one digit; an E
      // without them starts the next token.
      if (
        (source[i] === "e" || source[i] === "E") &&
        /^[-+]?\d/u.test(source.slice(i + 1, i + 3))
      ) {
        i += 1;
        if (source[i] === "+" || source[i] === "-") i += 1;
        while (i < source.length && /[0-9]/.test(source[i] ?? "")) i += 1;
      }
      const num = Number(source.slice(start, i));
      if (!Number.isFinite(num)) return { ok: false, error: "#NUM!" };
      tokens.push({ kind: "number", value: num });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      while (i < source.length && /[A-Za-z0-9_.$]/.test(source[i] ?? "")) i += 1;
      const ident = source.slice(start, i);
      const upper = ident.toUpperCase();
      if (upper === "TRUE" && source[i] !== "(" && source[i] !== "!") {
        tokens.push({ kind: "bool", value: true });
      } else if (upper === "FALSE" && source[i] !== "(" && source[i] !== "!") {
        tokens.push({ kind: "bool", value: false });
      } else {
        tokens.push({ kind: "ident", value: ident });
      }
      continue;
    }
    if (ch === "#") {
      const upperRest = source.slice(i).toUpperCase();
      const matched = ERROR_LITERALS.find((code) => upperRest.startsWith(code));
      if (matched !== undefined) {
        tokens.push({ kind: "error", code: matched });
        i += matched.length;
        continue;
      }
      return { ok: false, error: "#VALUE!" };
    }
    return { ok: false, error: "#VALUE!" };
  }
  tokens.push({ kind: "eof" });
  return { ok: true, tokens };
}

type Expr =
  | { readonly kind: "literal"; readonly value: CanvasScalar }
  | { readonly kind: "error"; readonly code: CanvasSpreadsheetErrorCode }
  | {
      readonly kind: "cell";
      readonly sheetName?: string;
      readonly col: number;
      readonly row: number;
    }
  | {
      readonly kind: "range";
      readonly sheetName?: string;
      readonly startCol: number;
      readonly startRow: number;
      readonly endCol: number;
      readonly endRow: number;
    }
  | { readonly kind: "unary"; readonly op: "+" | "-"; readonly operand: Expr }
  | { readonly kind: "binary"; readonly op: string; readonly left: Expr; readonly right: Expr }
  | { readonly kind: "call"; readonly name: string; readonly args: ReadonlyArray<Expr> };

class FormulaParser {
  readonly #tokens: ReadonlyArray<Token>;
  readonly #names: SpreadsheetNamedRanges;
  #pos = 0;

  constructor(tokens: ReadonlyArray<Token>, names: SpreadsheetNamedRanges = NO_NAMED_RANGES) {
    this.#tokens = tokens;
    this.#names = names;
  }

  #peek(offset = 0): Token {
    return this.#tokens[this.#pos + offset] ?? { kind: "eof" };
  }

  #consume(): Token {
    const token = this.#peek();
    this.#pos += 1;
    return token;
  }

  parse():
    | { readonly ok: true; readonly expr: Expr }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } {
    const expr = this.#parseComparison();
    if (!expr.ok) return expr;
    if (this.#peek().kind !== "eof") return { ok: false, error: "#VALUE!" };
    return expr;
  }

  #parseComparison():
    | { readonly ok: true; readonly expr: Expr }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } {
    let left = this.#parseConcat();
    if (!left.ok) return left;
    while (true) {
      const tok = this.#peek();
      if (tok.kind === "op" && ["=", "<>", "<", "<=", ">", ">="].includes(tok.value)) {
        this.#consume();
        const right = this.#parseConcat();
        if (!right.ok) return right;
        left = {
          ok: true,
          expr: { kind: "binary", op: tok.value, left: left.expr, right: right.expr },
        };
      } else {
        return left;
      }
    }
  }

  #parseConcat():
    | { readonly ok: true; readonly expr: Expr }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } {
    let left = this.#parseAdditive();
    if (!left.ok) return left;
    while (true) {
      const tok = this.#peek();
      if (tok.kind === "op" && tok.value === "&") {
        this.#consume();
        const right = this.#parseAdditive();
        if (!right.ok) return right;
        left = { ok: true, expr: { kind: "binary", op: "&", left: left.expr, right: right.expr } };
      } else {
        return left;
      }
    }
  }

  #parseAdditive():
    | { readonly ok: true; readonly expr: Expr }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } {
    let left = this.#parseMultiplicative();
    if (!left.ok) return left;
    while (true) {
      const tok = this.#peek();
      if (tok.kind === "op" && (tok.value === "+" || tok.value === "-")) {
        this.#consume();
        const right = this.#parseMultiplicative();
        if (!right.ok) return right;
        left = {
          ok: true,
          expr: { kind: "binary", op: tok.value, left: left.expr, right: right.expr },
        };
      } else {
        return left;
      }
    }
  }

  #parseMultiplicative():
    | { readonly ok: true; readonly expr: Expr }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } {
    let left = this.#parsePower();
    if (!left.ok) return left;
    while (true) {
      const tok = this.#peek();
      if (tok.kind === "op" && (tok.value === "*" || tok.value === "/")) {
        this.#consume();
        const right = this.#parsePower();
        if (!right.ok) return right;
        left = {
          ok: true,
          expr: { kind: "binary", op: tok.value, left: left.expr, right: right.expr },
        };
      } else {
        return left;
      }
    }
  }

  #parsePower():
    | { readonly ok: true; readonly expr: Expr }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } {
    const base = this.#parseUnary();
    if (!base.ok) return base;
    const tok = this.#peek();
    if (tok.kind === "op" && tok.value === "^") {
      this.#consume();
      const exp = this.#parsePower();
      if (!exp.ok) return exp;
      return { ok: true, expr: { kind: "binary", op: "^", left: base.expr, right: exp.expr } };
    }
    return base;
  }

  #parseUnary():
    | { readonly ok: true; readonly expr: Expr }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } {
    const tok = this.#peek();
    if (tok.kind === "op" && (tok.value === "+" || tok.value === "-")) {
      this.#consume();
      const operand = this.#parseUnary();
      if (!operand.ok) return operand;
      return { ok: true, expr: { kind: "unary", op: tok.value, operand: operand.expr } };
    }
    return this.#parsePrimary();
  }

  #parsePrimary():
    | { readonly ok: true; readonly expr: Expr }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } {
    const tok = this.#peek();
    if (tok.kind === "number" || tok.kind === "string" || tok.kind === "bool") {
      this.#consume();
      return { ok: true, expr: { kind: "literal", value: tok.value } };
    }
    if (tok.kind === "error") {
      this.#consume();
      return { ok: true, expr: { kind: "error", code: tok.code } };
    }
    if (tok.kind === "lparen") {
      this.#consume();
      const inner = this.#parseComparison();
      if (!inner.ok) return inner;
      if (this.#peek().kind !== "rparen") return { ok: false, error: "#VALUE!" };
      this.#consume();
      return inner;
    }
    if (tok.kind === "quoted-sheet") {
      const sheetName = tok.value;
      this.#consume();
      if (this.#peek().kind !== "bang") return { ok: false, error: "#REF!" };
      this.#consume();
      return this.#parseRefAfterOptionalSheet(sheetName);
    }
    if (tok.kind === "ident") {
      if (this.#peek(1).kind === "lparen") {
        const name = tok.value.toUpperCase();
        this.#consume();
        this.#consume(); // (
        const args: Expr[] = [];
        if (this.#peek().kind !== "rparen") {
          while (true) {
            const arg = this.#parseComparison();
            if (!arg.ok) return arg;
            args.push(arg.expr);
            if (this.#peek().kind === "comma") {
              this.#consume();
              continue;
            }
            break;
          }
        }
        if (this.#peek().kind !== "rparen") return { ok: false, error: "#VALUE!" };
        this.#consume();
        return { ok: true, expr: { kind: "call", name, args } };
      }
      if (this.#peek(1).kind === "bang") {
        const sheetName = tok.value;
        this.#consume();
        this.#consume(); // !
        return this.#parseRefAfterOptionalSheet(sheetName);
      }
      return this.#parseRefAfterOptionalSheet(undefined);
    }
    return { ok: false, error: "#VALUE!" };
  }

  #parseRefAfterOptionalSheet(
    sheetName: string | undefined,
  ):
    | { readonly ok: true; readonly expr: Expr }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } {
    const startTok = this.#peek();
    if (startTok.kind !== "ident") return { ok: false, error: "#REF!" };
    const startRef = parseCellRef(startTok.value);
    if (startRef === undefined) {
      // A name reads as the range it names, on its own sheet; a name whose
      // sheet is gone reads `#REF!`, which `IFERROR` can still catch.
      const key = startTok.value.toLowerCase();
      if (sheetName !== undefined || !this.#names.has(key) || this.#peek(1).kind === "colon") {
        return { ok: false, error: "#NAME?" };
      }
      this.#consume();
      const named = this.#names.get(key);
      if (named === undefined) return { ok: true, expr: { kind: "error", code: "#REF!" } };
      if (named.startRow === named.endRow && named.startCol === named.endCol) {
        return {
          ok: true,
          expr: {
            kind: "cell",
            ...(named.sheetName === undefined ? {} : { sheetName: named.sheetName }),
            col: named.startCol,
            row: named.startRow,
          },
        };
      }
      return { ok: true, expr: { kind: "range", ...named } };
    }
    this.#consume();
    if (this.#peek().kind === "colon") {
      this.#consume();
      const endTok = this.#peek();
      if (endTok.kind !== "ident") return { ok: false, error: "#REF!" };
      const endRef = parseCellRef(endTok.value);
      if (endRef === undefined) return { ok: false, error: "#REF!" };
      this.#consume();
      return {
        ok: true,
        expr: {
          kind: "range",
          ...(sheetName === undefined ? {} : { sheetName }),
          startCol: Math.min(startRef.col, endRef.col),
          startRow: Math.min(startRef.row, endRef.row),
          endCol: Math.max(startRef.col, endRef.col),
          endRow: Math.max(startRef.row, endRef.row),
        },
      };
    }
    return {
      ok: true,
      expr: {
        kind: "cell",
        ...(sheetName === undefined ? {} : { sheetName }),
        col: startRef.col,
        row: startRef.row,
      },
    };
  }
}

function toNumber(v: CanvasScalar): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null) return 0;
  const trimmed = v.trim();
  if (trimmed === "") return 0;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

function toBool(v: CanvasScalar): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (v === null) return false;
  const upper = v.trim().toUpperCase();
  if (upper === "TRUE") return true;
  if (upper === "FALSE") return false;
  return undefined;
}

function toText(v: CanvasScalar): string {
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return String(v);
}

function compareScalars(a: CanvasScalar, b: CanvasScalar): number {
  if (a === b) return 0;
  if (a === null) return typeof b === "number" ? (0 < b ? -1 : 0 > b ? 1 : 0) : -1;
  if (b === null) return typeof a === "number" ? (a < 0 ? -1 : a > 0 ? 1 : 0) : 1;
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : 1;
  if (typeof a === "boolean" && typeof b === "boolean") return a ? 1 : -1;
  // A paired browser and the host may have different default locales.
  return toText(a).toLowerCase().localeCompare(toText(b).toLowerCase(), "en");
}

function matchesCriterion(value: CanvasScalar, criterion: CanvasScalar): boolean {
  if (typeof criterion === "string") {
    const trimmed = criterion.trim();
    const opMatch = /^(<=|>=|<>|=|<|>)(.*)$/.exec(trimmed);
    if (opMatch !== null) {
      const op = opMatch[1] ?? "=";
      const rhsRaw = (opMatch[2] ?? "").trim();
      const rhsNum = Number(rhsRaw);
      const rhs: CanvasScalar = rhsRaw !== "" && Number.isFinite(rhsNum) ? rhsNum : rhsRaw;
      const cmp = compareScalars(value, rhs);
      if (op === "=") return cmp === 0;
      if (op === "<>") return cmp !== 0;
      if (op === "<") return cmp < 0;
      if (op === "<=") return cmp <= 0;
      if (op === ">") return cmp > 0;
      if (op === ">=") return cmp >= 0;
    }
    return toText(value).toLowerCase() === trimmed.toLowerCase();
  }
  return compareScalars(value, criterion) === 0;
}

/**
 * Deterministically evaluates every formula cell across all sheets of a
 * `spreadsheet` block without `eval` or `Function`. Detects dependency cycles
 * with 3-color DFS and bounds execution by `SPREADSHEET_MAX_EVAL_STEPS` and
 * `SPREADSHEET_MAX_CALL_DEPTH`.
 */
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;
const SERIAL_EPOCH_UTC = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

/**
 * A date as a whole day count, the way a spreadsheet's serial numbers count
 * them: an ISO date (YYYY-MM-DD) counts from 30 December 1899 in UTC, so the
 * count is the same on every host, and a number is taken as a serial already.
 */
function spreadsheetDaySerial(value: CanvasScalar): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? Math.trunc(value) : undefined;
  if (typeof value !== "string") return undefined;
  const match = ISO_DAY.exec(value.trim());
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const check = new Date(time);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return undefined;
  return Math.round((time - SERIAL_EPOCH_UTC) / DAY_MS);
}

/** A whole day count as its ISO date; a count with a part of a day stays a number. */
function spreadsheetDayOf(serial: number): CanvasScalar {
  if (!Number.isInteger(serial)) return serial;
  const date = new Date(SERIAL_EPOCH_UTC + serial * DAY_MS);
  const year = date.getUTCFullYear();
  // An invalid date's year is NaN, which no bound admits.
  if (!(year >= 1 && year <= 9999)) return serial;
  return date.toISOString().slice(0, 10);
}

export function evaluateCanvasSpreadsheet(block: CanvasSpreadsheetBlock): CanvasSpreadsheetBlock {
  const names = spreadsheetNamedRanges(block);
  const sheetsByName = new Map<string, number>();
  const sheetsById = new Map<string, number>();
  block.sheets.forEach((sheet, idx) => {
    sheetsByName.set(sheet.name.toLowerCase(), idx);
    sheetsById.set(String(sheet.sheetId), idx);
  });

  // 0 = unvisited, 1 = visiting (in stack), 2 = done
  const state = new Map<string, 1 | 2>();
  const memo = new Map<string, SpreadsheetEvalValue>();
  let steps = 0;

  const cellKey = (sheetIdx: number, row: number, col: number) =>
    `${String(sheetIdx)}:${String(row)}:${String(col)}`;

  const resolveSheetIndex = (currentIdx: number, name: string | undefined): number => {
    if (name === undefined) return currentIdx;
    const byName = sheetsByName.get(name.toLowerCase());
    if (byName !== undefined) return byName;
    const byId = sheetsById.get(name);
    if (byId !== undefined) return byId;
    return -1;
  };

  const evaluateCell = (
    sheetIdx: number,
    row: number,
    col: number,
    depth: number,
  ): SpreadsheetEvalValue => {
    steps += 1;
    if (steps > SPREADSHEET_MAX_EVAL_STEPS || depth > SPREADSHEET_MAX_CALL_DEPTH) {
      return errVal("#VALUE!");
    }
    const sheet = block.sheets[sheetIdx];
    if (
      sheet === undefined ||
      row < 0 ||
      col < 0 ||
      col >= sheet.columns.length ||
      row >= sheet.rows.length
    ) {
      return errVal("#REF!");
    }
    const key = cellKey(sheetIdx, row, col);
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    if (state.get(key) === 1) return errVal("#CYCLE!");

    const cell = sheet.rows[row]?.cells[col];
    if (cell === undefined) return okVal(null);
    if (!isFormulaCell(cell)) {
      const result = okVal(cell);
      memo.set(key, result);
      return result;
    }

    state.set(key, 1);
    const tokens = tokenizeFormula(cell.formula.slice(1));
    let outcome: SpreadsheetEvalValue;
    if (!tokens.ok) {
      outcome = errVal(tokens.error);
    } else {
      const parsed = new FormulaParser(tokens.tokens, names).parse();
      if (!parsed.ok) {
        outcome = errVal(parsed.error);
      } else {
        outcome = evaluateExpr(parsed.expr, sheetIdx, depth + 1);
      }
    }
    state.set(key, 2);
    memo.set(key, outcome);
    return outcome;
  };

  const evaluateRange2D = (
    expr: Extract<Expr, { readonly kind: "range" }>,
    currentSheetIdx: number,
    depth: number,
  ):
    | { readonly ok: true; readonly matrix: ReadonlyArray<ReadonlyArray<SpreadsheetEvalValue>> }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } => {
    const targetSheetIdx = resolveSheetIndex(currentSheetIdx, expr.sheetName);
    if (targetSheetIdx < 0) return { ok: false, error: "#REF!" };
    const sheet = block.sheets[targetSheetIdx];
    if (sheet === undefined) return { ok: false, error: "#REF!" };
    // Reject out-of-bounds or over-budget ranges before allocating any matrix
    // entries so formulas like =SUM(A1:ZZZ99999) fail in O(1) without OOM/hang.
    if (
      expr.startRow < 0 ||
      expr.startCol < 0 ||
      expr.endRow >= sheet.rows.length ||
      expr.endCol >= sheet.columns.length
    ) {
      return { ok: false, error: "#REF!" };
    }
    const rowCount = expr.endRow - expr.startRow + 1;
    const colCount = expr.endCol - expr.startCol + 1;
    const remainingBudget = SPREADSHEET_MAX_EVAL_STEPS - steps;
    if (remainingBudget <= 0 || rowCount * colCount > remainingBudget) {
      steps = SPREADSHEET_MAX_EVAL_STEPS + 1;
      return { ok: false, error: "#VALUE!" };
    }
    const matrix: SpreadsheetEvalValue[][] = [];
    for (let r = expr.startRow; r <= expr.endRow; r += 1) {
      const rowVals: SpreadsheetEvalValue[] = [];
      for (let c = expr.startCol; c <= expr.endCol; c += 1) {
        if (steps >= SPREADSHEET_MAX_EVAL_STEPS) {
          steps = SPREADSHEET_MAX_EVAL_STEPS + 1;
          return { ok: false, error: "#VALUE!" };
        }
        rowVals.push(evaluateCell(targetSheetIdx, r, c, depth + 1));
      }
      matrix.push(rowVals);
    }
    return { ok: true, matrix };
  };

  const collectFlatValues = (
    args: ReadonlyArray<Expr>,
    sheetIdx: number,
    depth: number,
  ):
    | { readonly ok: true; readonly values: ReadonlyArray<CanvasScalar> }
    | { readonly ok: false; readonly error: CanvasSpreadsheetErrorCode } => {
    const values: CanvasScalar[] = [];
    for (const arg of args) {
      if (arg.kind === "range") {
        const range = evaluateRange2D(arg, sheetIdx, depth + 1);
        if (!range.ok) return range;
        for (const row of range.matrix) {
          for (const item of row) {
            if (item.kind === "error") return { ok: false, error: item.code };
            values.push(item.value);
          }
        }
      } else {
        const item = evaluateExpr(arg, sheetIdx, depth + 1);
        if (item.kind === "error") return { ok: false, error: item.code };
        values.push(item.value);
      }
    }
    return { ok: true, values };
  };

  const evaluateExpr = (expr: Expr, sheetIdx: number, depth: number): SpreadsheetEvalValue => {
    steps += 1;
    if (steps > SPREADSHEET_MAX_EVAL_STEPS || depth > SPREADSHEET_MAX_CALL_DEPTH) {
      return errVal("#VALUE!");
    }
    switch (expr.kind) {
      case "literal":
        return okVal(expr.value);
      case "error":
        return errVal(expr.code);
      case "cell": {
        const targetSheetIdx = resolveSheetIndex(sheetIdx, expr.sheetName);
        if (targetSheetIdx < 0) return errVal("#REF!");
        return evaluateCell(targetSheetIdx, expr.row, expr.col, depth + 1);
      }
      case "range":
        return errVal("#VALUE!");
      case "unary": {
        const operand = evaluateExpr(expr.operand, sheetIdx, depth + 1);
        if (operand.kind === "error") return operand;
        const n = toNumber(operand.value);
        if (n === undefined) return errVal("#VALUE!");
        return okVal(expr.op === "-" ? -n : n);
      }
      case "binary": {
        const left = evaluateExpr(expr.left, sheetIdx, depth + 1);
        if (left.kind === "error") return left;
        const right = evaluateExpr(expr.right, sheetIdx, depth + 1);
        if (right.kind === "error") return right;
        if (expr.op === "&") {
          const leftText = toText(left.value);
          const rightText = toText(right.value);
          if (leftText.length + rightText.length > SPREADSHEET_MAX_RESULT_STRING_CHARS) {
            return errVal("#VALUE!");
          }
          return okVal(`${leftText}${rightText}`);
        }
        if (["=", "<>", "<", "<=", ">", ">="].includes(expr.op)) {
          const cmp = compareScalars(left.value, right.value);
          if (expr.op === "=") return okVal(cmp === 0);
          if (expr.op === "<>") return okVal(cmp !== 0);
          if (expr.op === "<") return okVal(cmp < 0);
          if (expr.op === "<=") return okVal(cmp <= 0);
          if (expr.op === ">") return okVal(cmp > 0);
          return okVal(cmp >= 0);
        }
        // A date reads as its day count, as a spreadsheet's serial does: one
        // date from another is the days between them, and days added to or
        // taken from a date give a date.
        const leftDay =
          typeof left.value === "string" ? spreadsheetDaySerial(left.value) : undefined;
        const rightDay =
          typeof right.value === "string" ? spreadsheetDaySerial(right.value) : undefined;
        const a = leftDay ?? toNumber(left.value);
        const b = rightDay ?? toNumber(right.value);
        if (a === undefined || b === undefined) return errVal("#VALUE!");
        if (expr.op === "+") {
          return okVal(
            (leftDay === undefined) !== (rightDay === undefined) ? spreadsheetDayOf(a + b) : a + b,
          );
        }
        if (expr.op === "-") {
          return okVal(
            leftDay !== undefined && rightDay === undefined ? spreadsheetDayOf(a - b) : a - b,
          );
        }
        if (expr.op === "*") return okVal(a * b);
        if (expr.op === "/") {
          if (b === 0) return errVal("#DIV/0!");
          const q = a / b;
          return Number.isFinite(q) ? okVal(q) : errVal("#NUM!");
        }
        if (expr.op === "^") {
          const p = Math.pow(a, b);
          return Number.isFinite(p) ? okVal(p) : errVal("#NUM!");
        }
        return errVal("#VALUE!");
      }
      case "call":
        return evaluateCall(expr.name, expr.args, sheetIdx, depth + 1);
    }
  };

  const evaluateCall = (
    name: string,
    args: ReadonlyArray<Expr>,
    sheetIdx: number,
    depth: number,
  ): SpreadsheetEvalValue => {
    if (!SUPPORTED_SPREADSHEET_FUNCTIONS.has(name)) return errVal("#NAME?");

    // Short-circuit / error-trapping functions first
    if (name === "IF") {
      if (args.length < 2 || args.length > 3) return errVal("#VALUE!");
      const condExpr = args[0];
      const trueExpr = args[1];
      if (condExpr === undefined || trueExpr === undefined) return errVal("#VALUE!");
      const cond = evaluateExpr(condExpr, sheetIdx, depth + 1);
      if (cond.kind === "error") return cond;
      const truth = toBool(cond.value);
      if (truth === undefined) return errVal("#VALUE!");
      if (truth) return evaluateExpr(trueExpr, sheetIdx, depth + 1);
      const falseExpr = args[2];
      return falseExpr === undefined ? okVal(false) : evaluateExpr(falseExpr, sheetIdx, depth + 1);
    }

    if (name === "IFNA") {
      if (args.length !== 2) return errVal("#VALUE!");
      const primary = args[0];
      const fallback = args[1];
      if (primary === undefined || fallback === undefined) return errVal("#VALUE!");
      const result = evaluateExpr(primary, sheetIdx, depth + 1);
      return result.kind === "error" && result.code === "#N/A"
        ? evaluateExpr(fallback, sheetIdx, depth + 1)
        : result;
    }

    if (name === "IFS") {
      if (args.length < 2 || args.length % 2 !== 0) return errVal("#VALUE!");
      for (let index = 0; index < args.length; index += 2) {
        const condExpr = args[index];
        const valueExpr = args[index + 1];
        if (condExpr === undefined || valueExpr === undefined) return errVal("#VALUE!");
        const cond = evaluateExpr(condExpr, sheetIdx, depth + 1);
        if (cond.kind === "error") return cond;
        const truth = toBool(cond.value);
        if (truth === undefined) return errVal("#VALUE!");
        if (truth) return evaluateExpr(valueExpr, sheetIdx, depth + 1);
      }
      return errVal("#N/A");
    }

    if (name === "SWITCH") {
      if (args.length < 3 || args[0] === undefined) return errVal("#VALUE!");
      const subject = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (subject.kind === "error") return subject;
      const pairs = args.length - 1;
      const pairCount = Math.floor(pairs / 2);
      for (let pair = 0; pair < pairCount; pair += 1) {
        const caseExpr = args[1 + pair * 2];
        const valueExpr = args[2 + pair * 2];
        if (caseExpr === undefined || valueExpr === undefined) return errVal("#VALUE!");
        const candidate = evaluateExpr(caseExpr, sheetIdx, depth + 1);
        if (candidate.kind === "error") return candidate;
        if (compareScalars(subject.value, candidate.value) === 0) {
          return evaluateExpr(valueExpr, sheetIdx, depth + 1);
        }
      }
      const fallback = pairs % 2 === 1 ? args[args.length - 1] : undefined;
      return fallback === undefined ? errVal("#N/A") : evaluateExpr(fallback, sheetIdx, depth + 1);
    }

    if (name === "CHOOSE") {
      if (args.length < 2 || args[0] === undefined) return errVal("#VALUE!");
      const pick = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (pick.kind === "error") return pick;
      const index = toNumber(pick.value);
      if (index === undefined) return errVal("#VALUE!");
      const chosen = args[Math.trunc(index)];
      if (Math.trunc(index) < 1 || chosen === undefined) return errVal("#VALUE!");
      return evaluateExpr(chosen, sheetIdx, depth + 1);
    }

    if (name === "IFERROR") {
      if (args.length !== 2) return errVal("#VALUE!");
      const primary = args[0];
      const fallback = args[1];
      if (primary === undefined || fallback === undefined) return errVal("#VALUE!");
      const result = evaluateExpr(primary, sheetIdx, depth + 1);
      return result.kind === "error" ? evaluateExpr(fallback, sheetIdx, depth + 1) : result;
    }

    if (
      name === "SUM" ||
      name === "AVERAGE" ||
      name === "MIN" ||
      name === "MAX" ||
      name === "COUNT"
    ) {
      const flat = collectFlatValues(args, sheetIdx, depth + 1);
      if (!flat.ok) return errVal(flat.error);
      const nums = flat.values.filter(
        (v): v is number => typeof v === "number" && Number.isFinite(v),
      );
      if (name === "COUNT") return okVal(nums.length);
      if (name === "SUM") return okVal(nums.reduce((acc, n) => acc + n, 0));
      if (name === "AVERAGE") {
        if (nums.length === 0) return errVal("#DIV/0!");
        return okVal(nums.reduce((acc, n) => acc + n, 0) / nums.length);
      }
      if (nums.length === 0) return okVal(0);
      return okVal(name === "MIN" ? Math.min(...nums) : Math.max(...nums));
    }

    if (name === "COUNTA") {
      const flat = collectFlatValues(args, sheetIdx, depth + 1);
      if (!flat.ok) return errVal(flat.error);
      return okVal(flat.values.filter((v) => v !== null && v !== "").length);
    }

    if (name === "AND" || name === "OR") {
      const flat = collectFlatValues(args, sheetIdx, depth + 1);
      if (!flat.ok) return errVal(flat.error);
      const bools: boolean[] = [];
      for (const v of flat.values) {
        if (v === null) continue;
        const b = toBool(v);
        if (b !== undefined) bools.push(b);
      }
      if (bools.length === 0) return errVal("#VALUE!");
      return okVal(name === "AND" ? bools.every(Boolean) : bools.some(Boolean));
    }

    if (name === "NOT") {
      if (args.length !== 1 || args[0] === undefined) return errVal("#VALUE!");
      const val = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (val.kind === "error") return val;
      const b = toBool(val.value);
      return b === undefined ? errVal("#VALUE!") : okVal(!b);
    }

    if (name === "ABS") {
      if (args.length !== 1 || args[0] === undefined) return errVal("#VALUE!");
      const val = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (val.kind === "error") return val;
      const n = toNumber(val.value);
      return n === undefined ? errVal("#VALUE!") : okVal(Math.abs(n));
    }

    if (
      name === "ROUND" ||
      name === "FLOOR" ||
      name === "CEILING" ||
      name === "POWER" ||
      name === "MOD"
    ) {
      if (args.length < 1 || args.length > 2 || args[0] === undefined) return errVal("#VALUE!");
      const first = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (first.kind === "error") return first;
      const a = toNumber(first.value);
      if (a === undefined) return errVal("#VALUE!");
      const second =
        args[1] === undefined
          ? okVal(name === "ROUND" ? 0 : 1)
          : evaluateExpr(args[1], sheetIdx, depth + 1);
      if (second.kind === "error") return second;
      const b = toNumber(second.value);
      if (b === undefined) return errVal("#VALUE!");
      if (name === "ROUND") {
        const digits = Math.trunc(b);
        let roundedAbs: number;
        if (digits === 0) {
          roundedAbs = Math.floor(Math.abs(a) + 0.5);
        } else if (digits > 0) {
          const factor = Math.pow(10, digits);
          if (!Number.isFinite(factor)) return errVal("#NUM!");
          const scaled = Math.abs(a) * factor;
          if (!Number.isFinite(scaled)) return errVal("#NUM!");
          roundedAbs = Math.floor(scaled + 0.5 + Number.EPSILON * Math.max(1, scaled)) / factor;
        } else {
          const invFactor = Math.pow(10, -digits);
          if (!Number.isFinite(invFactor)) return okVal(0);
          const scaled = Math.abs(a) / invFactor;
          roundedAbs = Math.floor(scaled + 0.5 + Number.EPSILON * Math.max(1, scaled)) * invFactor;
        }
        // Spreadsheets round halfway values away from zero rather than toward +Infinity.
        const signed = a < 0 && roundedAbs !== 0 ? -roundedAbs : roundedAbs;
        return Number.isFinite(signed) ? okVal(signed) : errVal("#NUM!");
      }
      if (name === "FLOOR") {
        if (b === 0) return errVal("#DIV/0!");
        return okVal(Math.floor(a / b) * b);
      }
      if (name === "CEILING") {
        if (b === 0) return errVal("#DIV/0!");
        return okVal(Math.ceil(a / b) * b);
      }
      if (name === "POWER") {
        const p = Math.pow(a, b);
        return Number.isFinite(p) ? okVal(p) : errVal("#NUM!");
      }
      if (b === 0) return errVal("#DIV/0!");
      return okVal(((a % b) + b) % b);
    }

    if (name === "SUMIF" || name === "COUNTIF" || name === "AVERAGEIF") {
      if (args.length < 2 || args.length > 3 || args[0] === undefined || args[1] === undefined) {
        return errVal("#VALUE!");
      }
      const rangeArg = args[0];
      if (rangeArg.kind !== "range") return errVal("#VALUE!");
      const rangeRes = evaluateRange2D(rangeArg, sheetIdx, depth + 1);
      if (!rangeRes.ok) return errVal(rangeRes.error);
      const critRes = evaluateExpr(args[1], sheetIdx, depth + 1);
      if (critRes.kind === "error") return critRes;
      let sumValues: ReadonlyArray<SpreadsheetEvalValue> | undefined;
      if (args[2] !== undefined) {
        if (args[2].kind !== "range") return errVal("#VALUE!");
        const sumRes = evaluateRange2D(args[2], sheetIdx, depth + 1);
        if (!sumRes.ok) return errVal(sumRes.error);
        sumValues = sumRes.matrix.flat();
      }
      const flatRange = rangeRes.matrix.flat();
      let sum = 0;
      let count = 0;
      for (let i = 0; i < flatRange.length; i += 1) {
        const cell = flatRange[i];
        if (cell === undefined) continue;
        if (cell.kind === "error") return cell;
        if (!matchesCriterion(cell.value, critRes.value)) continue;
        if (name === "COUNTIF") {
          count += 1;
          continue;
        }
        const target = sumValues === undefined ? cell : sumValues[i];
        if (target === undefined) continue;
        if (target.kind === "error") return target;
        if (typeof target.value === "number" && Number.isFinite(target.value)) {
          sum += target.value;
          count += 1;
        }
      }
      if (name === "COUNTIF") return okVal(count);
      if (name === "SUMIF") return okVal(sum);
      return count === 0 ? errVal("#DIV/0!") : okVal(sum / count);
    }

    if (name === "INDEX") {
      if (args.length < 2 || args.length > 3 || args[0] === undefined || args[1] === undefined) {
        return errVal("#VALUE!");
      }
      if (args[0].kind !== "range") return errVal("#VALUE!");
      const rangeRes = evaluateRange2D(args[0], sheetIdx, depth + 1);
      if (!rangeRes.ok) return errVal(rangeRes.error);
      const rowRes = evaluateExpr(args[1], sheetIdx, depth + 1);
      if (rowRes.kind === "error") return rowRes;
      const rNum = toNumber(rowRes.value);
      if (rNum === undefined || !Number.isInteger(rNum) || rNum < 1) return errVal("#VALUE!");
      let cNum = 1;
      if (args[2] !== undefined) {
        const colRes = evaluateExpr(args[2], sheetIdx, depth + 1);
        if (colRes.kind === "error") return colRes;
        const parsedC = toNumber(colRes.value);
        if (parsedC === undefined || !Number.isInteger(parsedC) || parsedC < 1)
          return errVal("#VALUE!");
        cNum = parsedC;
      }
      const picked = rangeRes.matrix[rNum - 1]?.[cNum - 1];
      return picked ?? errVal("#REF!");
    }

    if (name === "MATCH") {
      if (args.length < 2 || args.length > 3 || args[0] === undefined || args[1] === undefined) {
        return errVal("#VALUE!");
      }
      const needle = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (needle.kind === "error") return needle;
      if (args[1].kind !== "range") return errVal("#VALUE!");
      const rangeRes = evaluateRange2D(args[1], sheetIdx, depth + 1);
      if (!rangeRes.ok) return errVal(rangeRes.error);
      // Excel MATCH defaults match_type to 1 (ascending approximate match) when omitted.
      let matchType = 1;
      if (args[2] !== undefined) {
        const modeRes = evaluateExpr(args[2], sheetIdx, depth + 1);
        if (modeRes.kind === "error") return modeRes;
        const parsedMode = toNumber(modeRes.value);
        if (parsedMode === undefined) return errVal("#VALUE!");
        matchType = parsedMode === 0 ? 0 : parsedMode > 0 ? 1 : -1;
      }
      const flat = rangeRes.matrix.flat();
      if (matchType === 0) {
        for (let i = 0; i < flat.length; i += 1) {
          const item = flat[i];
          if (item === undefined || item.kind === "error") continue;
          if (compareScalars(item.value, needle.value) === 0) return okVal(i + 1);
        }
        return errVal("#N/A");
      }
      let bestIndex = -1;
      for (let i = 0; i < flat.length; i += 1) {
        const item = flat[i];
        if (item === undefined || item.kind === "error" || item.value === null) continue;
        if (typeof item.value !== typeof needle.value) continue;
        const cmp = compareScalars(item.value, needle.value);
        if (matchType > 0) {
          if (cmp <= 0) bestIndex = i;
          else break;
        } else {
          if (cmp >= 0) bestIndex = i;
          else break;
        }
      }
      return bestIndex >= 0 ? okVal(bestIndex + 1) : errVal("#N/A");
    }

    if (name === "VLOOKUP") {
      if (
        args.length < 3 ||
        args.length > 4 ||
        args[0] === undefined ||
        args[1] === undefined ||
        args[2] === undefined
      ) {
        return errVal("#VALUE!");
      }
      const needle = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (needle.kind === "error") return needle;
      if (args[1].kind !== "range") return errVal("#VALUE!");
      const rangeRes = evaluateRange2D(args[1], sheetIdx, depth + 1);
      if (!rangeRes.ok) return errVal(rangeRes.error);
      const colIdxRes = evaluateExpr(args[2], sheetIdx, depth + 1);
      if (colIdxRes.kind === "error") return colIdxRes;
      const colIdx = toNumber(colIdxRes.value);
      if (colIdx === undefined || !Number.isInteger(colIdx) || colIdx < 1) return errVal("#VALUE!");
      // Excel VLOOKUP defaults range_lookup to TRUE (approximate sorted match)
      // when omitted and requires FALSE/0 for exact match.
      let approximate = true;
      if (args[3] !== undefined) {
        const modeRes = evaluateExpr(args[3], sheetIdx, depth + 1);
        if (modeRes.kind === "error") return modeRes;
        const parsedMode = toBool(modeRes.value);
        if (parsedMode === undefined) return errVal("#VALUE!");
        approximate = parsedMode;
      }
      if (!approximate) {
        for (const row of rangeRes.matrix) {
          const first = row[0];
          if (first === undefined || first.kind === "error") continue;
          if (compareScalars(first.value, needle.value) === 0) {
            return row[colIdx - 1] ?? errVal("#REF!");
          }
        }
        return errVal("#N/A");
      }
      let bestRow: ReadonlyArray<SpreadsheetEvalValue> | undefined;
      for (const row of rangeRes.matrix) {
        const first = row[0];
        if (first === undefined || first.kind === "error" || first.value === null) continue;
        if (typeof first.value !== typeof needle.value) continue;
        const cmp = compareScalars(first.value, needle.value);
        if (cmp <= 0) {
          bestRow = row;
        } else {
          break;
        }
      }
      if (bestRow === undefined) return errVal("#N/A");
      return bestRow[colIdx - 1] ?? errVal("#REF!");
    }

    if (name === "XLOOKUP") {
      if (
        args.length < 3 ||
        args.length > 4 ||
        args[0] === undefined ||
        args[1] === undefined ||
        args[2] === undefined
      ) {
        return errVal("#VALUE!");
      }
      const needle = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (needle.kind === "error") return needle;
      if (args[1].kind !== "range" || args[2].kind !== "range") return errVal("#VALUE!");
      const lookupRes = evaluateRange2D(args[1], sheetIdx, depth + 1);
      if (!lookupRes.ok) return errVal(lookupRes.error);
      const returnRes = evaluateRange2D(args[2], sheetIdx, depth + 1);
      if (!returnRes.ok) return errVal(returnRes.error);
      const lookupFlat = lookupRes.matrix.flat();
      const returnFlat = returnRes.matrix.flat();
      for (let i = 0; i < lookupFlat.length; i += 1) {
        const item = lookupFlat[i];
        if (item === undefined || item.kind === "error") continue;
        if (compareScalars(item.value, needle.value) === 0) {
          return returnFlat[i] ?? errVal("#REF!");
        }
      }
      if (args[3] !== undefined) return evaluateExpr(args[3], sheetIdx, depth + 1);
      return errVal("#N/A");
    }

    if (name === "CONCAT") {
      const flat = collectFlatValues(args, sheetIdx, depth + 1);
      if (!flat.ok) return errVal(flat.error);
      let totalLength = 0;
      const parts: string[] = [];
      for (const value of flat.values) {
        const text = toText(value);
        totalLength += text.length;
        if (totalLength > SPREADSHEET_MAX_RESULT_STRING_CHARS) {
          return errVal("#VALUE!");
        }
        parts.push(text);
      }
      return okVal(parts.join(""));
    }

    if (name === "LEN" || name === "TRIM") {
      if (args.length !== 1 || args[0] === undefined) return errVal("#VALUE!");
      const val = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (val.kind === "error") return val;
      const text = toText(val.value);
      return okVal(name === "LEN" ? text.length : text.trim().replace(/\s+/g, " "));
    }

    if (name === "LEFT" || name === "RIGHT") {
      if (args.length < 1 || args.length > 2 || args[0] === undefined) return errVal("#VALUE!");
      const textRes = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (textRes.kind === "error") return textRes;
      const text = toText(textRes.value);
      let count = 1;
      if (args[1] !== undefined) {
        const nRes = evaluateExpr(args[1], sheetIdx, depth + 1);
        if (nRes.kind === "error") return nRes;
        const n = toNumber(nRes.value);
        if (n === undefined || n < 0) return errVal("#VALUE!");
        count = Math.trunc(n);
      }
      return okVal(name === "LEFT" ? text.slice(0, count) : count === 0 ? "" : text.slice(-count));
    }

    if (name === "DAYS") {
      if (args.length !== 2 || args[0] === undefined || args[1] === undefined) {
        return errVal("#VALUE!");
      }
      const end = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (end.kind === "error") return end;
      const start = evaluateExpr(args[1], sheetIdx, depth + 1);
      if (start.kind === "error") return start;
      const endDay = spreadsheetDaySerial(end.value);
      const startDay = spreadsheetDaySerial(start.value);
      if (endDay === undefined || startDay === undefined) return errVal("#VALUE!");
      return okVal(endDay - startDay);
    }

    if (name === "COMBIN") {
      if (args.length !== 2 || args[0] === undefined || args[1] === undefined) {
        return errVal("#VALUE!");
      }
      const total = evaluateExpr(args[0], sheetIdx, depth + 1);
      if (total.kind === "error") return total;
      const chosen = evaluateExpr(args[1], sheetIdx, depth + 1);
      if (chosen.kind === "error") return chosen;
      const n = toNumber(total.value);
      const k = toNumber(chosen.value);
      if (n === undefined || k === undefined) return errVal("#VALUE!");
      const whole = Math.trunc(n);
      const picked = Math.trunc(k);
      if (whole < 0 || picked < 0 || picked > whole) return errVal("#NUM!");
      // The product form stays finite as long as the answer does, and the
      // smaller side bounds its steps; past the step budget it is refused.
      const side = Math.min(picked, whole - picked);
      if (side > SPREADSHEET_MAX_EVAL_STEPS - steps) return errVal("#NUM!");
      steps += side;
      let result = 1;
      for (let index = 1; index <= side; index += 1) {
        result = (result * (whole - side + index)) / index;
        if (!Number.isFinite(result)) return errVal("#NUM!");
      }
      return okVal(Math.round(result));
    }

    if (isAdoptedSpreadsheetFunction(name)) {
      const given: SpreadsheetFunctionArgument[] = [];
      for (const arg of args) {
        if (arg.kind === "range") {
          const range = evaluateRange2D(arg, sheetIdx, depth + 1);
          if (!range.ok) return errVal(range.error);
          const rows: CanvasScalar[][] = [];
          for (const row of range.matrix) {
            const values: CanvasScalar[] = [];
            for (const item of row) {
              if (item.kind === "error") return item;
              values.push(item.value);
            }
            rows.push(values);
          }
          given.push(rows);
        } else {
          const item = evaluateExpr(arg, sheetIdx, depth + 1);
          if (item.kind === "error") return item;
          given.push(item.value);
        }
      }
      return callAdoptedSpreadsheetFunction(name, given);
    }

    return errVal("#NAME?");
  };

  const evaluatedSheets = block.sheets.map((sheet, sheetIdx) => ({
    ...sheet,
    rows: sheet.rows.map((row, rowIdx) => ({
      ...row,
      cells: row.cells.map((cell, colIdx): CanvasSpreadsheetCellValue => {
        if (!isFormulaCell(cell)) return cell;
        const result = evaluateCell(sheetIdx, rowIdx, colIdx, 0);
        if (result.kind === "error") {
          return { formula: cell.formula, error: result.code };
        }
        return { formula: cell.formula, cached: result.value };
      }),
    })),
  }));

  const first = evaluatedSheets[0];
  if (first === undefined) return block;
  return {
    ...block,
    sheets: [first, ...evaluatedSheets.slice(1)],
  };
}

export function spreadsheetCellDisplayValue(
  cell: CanvasSpreadsheetCellValue | undefined,
): CanvasScalar {
  if (cell === undefined) return null;
  if (!isFormulaCell(cell)) return cell;
  if (cell.error !== undefined) return cell.error;
  return cell.cached ?? null;
}

/**
 * Evaluate conditional formatting rules for one cell at `(colIndex, rowIndex)`.
 * Returns the first matching rule's semantic tone and optional accessible badge.
 */
export function evaluateSpreadsheetConditionalFormat(
  value: CanvasScalar,
  colIndex: number,
  rowIndex: number,
  rules: ReadonlyArray<CanvasSpreadsheetConditionalFormat> | undefined,
):
  | { readonly tone: CanvasSpreadsheetConditionalFormat["tone"]; readonly badge?: string }
  | undefined {
  if (rules === undefined || rules.length === 0) return undefined;
  for (const rule of rules) {
    const range = parseRangeRef(rule.range);
    if (range === undefined) continue;
    if (
      colIndex < range.startCol ||
      colIndex > range.endCol ||
      rowIndex < range.startRow ||
      rowIndex > range.endRow
    ) {
      continue;
    }
    if (matchesConditionalRule(value, rule)) {
      return {
        tone: rule.tone,
        ...(rule.badge === undefined ? {} : { badge: rule.badge }),
      };
    }
  }
  return undefined;
}

function matchesConditionalRule(
  value: CanvasScalar,
  rule: CanvasSpreadsheetConditionalFormat,
): boolean {
  if (rule.predicate === "is-empty") return value === null || value === "";
  if (rule.predicate === "contains") {
    if (typeof rule.value !== "string") return false;
    return toText(value).toLowerCase().includes(rule.value.toLowerCase());
  }
  if (rule.predicate === "between") {
    if (
      typeof value !== "number" ||
      typeof rule.value !== "number" ||
      typeof rule.upperValue !== "number"
    ) {
      return false;
    }
    return value >= rule.value && value <= rule.upperValue;
  }
  if (rule.value === undefined) return false;
  const cmp = compareScalars(value, rule.value);
  if (rule.predicate === "eq") return cmp === 0;
  if (rule.predicate === "neq") return cmp !== 0;
  if (rule.predicate === "gt")
    return typeof value === "number" && typeof rule.value === "number" && value > rule.value;
  if (rule.predicate === "gte")
    return typeof value === "number" && typeof rule.value === "number" && value >= rule.value;
  if (rule.predicate === "lt")
    return typeof value === "number" && typeof rule.value === "number" && value < rule.value;
  if (rule.predicate === "lte")
    return typeof value === "number" && typeof rule.value === "number" && value <= rule.value;
  return false;
}

const CHART_SOURCE_RANGE_MAX_CELLS = 500;

/**
 * Whether a range a chart reads lies on its sheet and within the cells a
 * chart draws from; a chart whose range does not is drawn from its own
 * readings, unfiltered, and a share's filters leave it out the same way.
 */
export function isBoundedSheetRange(
  range: {
    readonly startRow: number;
    readonly endRow: number;
    readonly startCol: number;
    readonly endCol: number;
  },
  sheet: CanvasSpreadsheetSheet,
): boolean {
  if (
    range.startRow < 0 ||
    range.startCol < 0 ||
    range.endRow >= sheet.rows.length ||
    range.endCol >= sheet.columns.length
  ) {
    return false;
  }
  const cellCount = (range.endRow - range.startRow + 1) * (range.endCol - range.startCol + 1);
  return cellCount > 0 && cellCount <= CHART_SOURCE_RANGE_MAX_CELLS;
}

/**
 * Resolve a chart block's optional `sourceSheet` against the artifact's
 * spreadsheet blocks so linked charts stay synchronized on screen, in exports,
 * and in shared snapshots. `keepRow`, a dashboard filter's, drops the
 * categories down a column whose rows it does not keep, with their values.
 */
export function resolveCanvasChartFromSpreadsheet(
  chart: CanvasChartBlock,
  blocks: ReadonlyArray<CanvasBlock>,
  keepRow?: (row: number) => boolean,
): CanvasChartBlock {
  const source = chart.sourceSheet;
  if (source === undefined) return chart;
  const targetBlock = blocks.find(
    (candidate): candidate is CanvasSpreadsheetBlock =>
      candidate.kind === "spreadsheet" && String(candidate.blockId) === String(source.blockId),
  );
  if (targetBlock === undefined) return chart;
  const evaluated = evaluateCanvasSpreadsheet(targetBlock);
  const sheet = evaluated.sheets.find((s) => String(s.sheetId) === String(source.sheetId));
  if (sheet === undefined) return chart;

  const categoryRange = spreadsheetRangeOnSheet(source.categoryRange, targetBlock, source.sheetId);
  if (categoryRange === undefined || !isBoundedSheetRange(categoryRange, sheet)) return chart;
  const categories: string[] = [];
  for (let r = categoryRange.startRow; r <= categoryRange.endRow; r += 1) {
    for (let c = categoryRange.startCol; c <= categoryRange.endCol; c += 1) {
      const display = spreadsheetCellDisplayValue(sheet.rows[r]?.cells[c]);
      categories.push(display === null ? "" : String(display));
    }
  }
  if (categories.length === 0) return chart;
  // A filter reads rows, so it applies to categories down one column only.
  const kept = categories.map(
    (_category, index) =>
      keepRow === undefined ||
      categoryRange.startCol !== categoryRange.endCol ||
      keepRow(categoryRange.startRow + index),
  );
  const shownCategories = categories.filter((_category, index) => kept[index] === true);
  if (shownCategories.length === 0) return { ...chart, series: [] };

  const resolvedSeries: CanvasChartBlock["series"] = source.series.flatMap((binding, seriesIdx) => {
    const valRange = spreadsheetRangeOnSheet(binding.valueRange, targetBlock, source.sheetId);
    if (valRange === undefined || !isBoundedSheetRange(valRange, sheet)) return [];
    const values: number[] = [];
    for (let r = valRange.startRow; r <= valRange.endRow; r += 1) {
      for (let c = valRange.startCol; c <= valRange.endCol; c += 1) {
        const display = spreadsheetCellDisplayValue(sheet.rows[r]?.cells[c]);
        values.push(typeof display === "number" && Number.isFinite(display) ? display : 0);
      }
    }
    const shownValues = values.filter((_value, index) => kept[index] === true);
    const points = shownCategories.map((x, index) => ({
      x: x || `Row ${String(index + 1)}`,
      y: shownValues[index] ?? 0,
    }));
    const firstPoint = points[0];
    if (firstPoint === undefined) return [];
    const seriesId =
      `series-${String(seriesIdx + 1)}` as CanvasChartBlock["series"][number]["seriesId"];
    return [
      {
        seriesId,
        label: binding.label,
        points: [firstPoint, ...points.slice(1)] as CanvasChartBlock["series"][number]["points"],
        ...(binding.mark === undefined ? {} : { mark: binding.mark }),
      },
    ];
  });

  return {
    ...chart,
    series: resolvedSeries,
  };
}

export type CanvasSpreadsheetEditOp =
  | {
      readonly op: "set-cell";
      readonly sheetId: string;
      readonly cell: string;
      readonly value: CanvasSpreadsheetCellValue;
    }
  | {
      readonly op: "add-row";
      readonly sheetId: string;
      readonly rowId: string;
      readonly cells: ReadonlyArray<CanvasSpreadsheetCellValue>;
    }
  | {
      readonly op: "delete-row";
      readonly sheetId: string;
      readonly rowId: string;
    }
  | {
      readonly op: "add-column";
      readonly sheetId: string;
      readonly column: CanvasSpreadsheetColumn;
      readonly defaultValue?: CanvasScalar;
    }
  | {
      readonly op: "add-sheet";
      readonly sheet: CanvasSpreadsheetSheet;
    }
  | {
      readonly op: "rename-sheet";
      readonly sheetId: string;
      readonly name: string;
    }
  | {
      readonly op: "delete-sheet";
      readonly sheetId: string;
    }
  | CanvasSpreadsheetToolEdit;

/** The value an edit field sets: absent keeps it, null takes it away. */
function withField<T extends object, K extends keyof T>(
  target: T,
  key: K,
  value: T[K] | null | undefined,
): T {
  if (value === undefined) return target;
  if (value === null) {
    const { [key]: _removed, ...rest } = target;
    return rest as T;
  }
  return { ...target, [key]: value };
}

const SHEET_TOOL_FIELDS = [
  "frozenRows",
  "frozenColumns",
  "banded",
  "conditionalFormats",
  "dataBars",
  "summaries",
  "cellFormats",
] as const;

const COLUMN_TOOL_FIELDS = [
  "label",
  "format",
  "currencyCode",
  "widthPx",
  "validation",
  "total",
] as const;

export function applyCanvasSpreadsheetEdits(
  block: CanvasSpreadsheetBlock,
  ops: ReadonlyArray<CanvasSpreadsheetEditOp>,
):
  | { readonly ok: true; readonly block: CanvasSpreadsheetBlock }
  | { readonly ok: false; readonly message: string } {
  let sheets: CanvasSpreadsheetSheet[] = block.sheets.map((s) => ({
    ...s,
    columns: [...s.columns] as [CanvasSpreadsheetColumn, ...CanvasSpreadsheetColumn[]],
    rows: s.rows.map((r) => ({ ...r, cells: [...r.cells] })),
  }));
  let names = block.names;

  for (const op of ops) {
    if (op.op === "set-names") {
      names = op.names.length === 0 ? undefined : op.names;
      continue;
    }
    if (op.op === "add-sheet") {
      if (sheets.length >= CANVAS_MAX_SPREADSHEET_SHEETS) {
        return {
          ok: false,
          message: `At most ${String(CANVAS_MAX_SPREADSHEET_SHEETS)} sheets are allowed.`,
        };
      }
      if (sheets.some((s) => String(s.sheetId) === String(op.sheet.sheetId))) {
        return { ok: false, message: `Sheet "${String(op.sheet.sheetId)}" already exists.` };
      }
      sheets.push(op.sheet);
      continue;
    }
    const idx = sheets.findIndex((s) => String(s.sheetId) === op.sheetId);
    const sheet = sheets[idx];
    if (sheet === undefined) {
      return { ok: false, message: `Sheet "${op.sheetId}" does not exist.` };
    }
    if (op.op === "set-sheet-tools") {
      let next: CanvasSpreadsheetSheet = sheet;
      for (const field of SHEET_TOOL_FIELDS) next = withField(next, field, op[field]);
      sheets[idx] = next;
      continue;
    }
    if (op.op === "set-column") {
      const columnIdx = sheet.columns.findIndex((column) => String(column.id) === op.columnId);
      const column = sheet.columns[columnIdx];
      if (column === undefined) {
        return {
          ok: false,
          message: `Column "${op.columnId}" does not exist on sheet "${sheet.name}".`,
        };
      }
      let nextColumn: CanvasSpreadsheetColumn = column;
      for (const field of COLUMN_TOOL_FIELDS) {
        nextColumn = withField(nextColumn, field, op[field]);
      }
      const columns = [...sheet.columns] as [CanvasSpreadsheetColumn, ...CanvasSpreadsheetColumn[]];
      columns[columnIdx] = nextColumn;
      sheets[idx] = { ...sheet, columns };
      continue;
    }
    if (op.op === "rename-sheet") {
      const oldName = sheet.name;
      sheets = sheets.map((candidate, candidateIdx) => ({
        ...candidate,
        name: candidateIdx === idx ? op.name : candidate.name,
        rows: candidate.rows.map((row) => ({
          ...row,
          cells: row.cells.map((cell) =>
            isFormulaCell(cell)
              ? { ...cell, formula: rewriteFormulaSheetName(cell.formula, oldName, op.name) }
              : cell,
          ),
        })),
      }));
      continue;
    }
    if (op.op === "delete-sheet") {
      if (sheets.length <= 1) return { ok: false, message: "Cannot delete the last sheet." };
      sheets = sheets.filter((_, i) => i !== idx);
      names = spreadsheetNamesWithoutSheet(names, op.sheetId);
      continue;
    }
    if (op.op === "set-cell") {
      const ref = parseCellRef(op.cell);
      if (
        ref === undefined ||
        ref.col < 0 ||
        ref.col >= sheet.columns.length ||
        ref.row < 0 ||
        ref.row >= sheet.rows.length
      ) {
        return {
          ok: false,
          message: `Cell "${op.cell}" is out of range on sheet "${sheet.name}".`,
        };
      }
      const nextRows = sheet.rows.map((row, rIdx) => {
        if (rIdx !== ref.row) return row;
        const nextCells = [...row.cells];
        nextCells[ref.col] = op.value;
        return { ...row, cells: nextCells };
      });
      sheets[idx] = { ...sheet, rows: nextRows };
      continue;
    }
    if (op.op === "add-row") {
      if (sheet.rows.length >= CANVAS_MAX_SPREADSHEET_ROWS) {
        return {
          ok: false,
          message: `At most ${String(CANVAS_MAX_SPREADSHEET_ROWS)} rows are allowed.`,
        };
      }
      const padded: CanvasSpreadsheetCellValue[] = Array.from(
        { length: sheet.columns.length },
        (_, c) => op.cells[c] ?? null,
      );
      const nextRow: CanvasSpreadsheetRow = {
        id: decodeCanvasTableRowId(op.rowId),
        cells: padded,
      };
      sheets[idx] = { ...sheet, rows: [...sheet.rows, nextRow] };
      continue;
    }
    if (op.op === "delete-row") {
      const rowIndex = sheet.rows.findIndex((r) => String(r.id) === op.rowId);
      if (rowIndex === -1) {
        return { ok: false, message: `Row "${op.rowId}" does not exist on sheet "${sheet.name}".` };
      }
      const deletedRow1Based = rowIndex + 1;
      const targetName = sheet.name;
      names = namesAfterDeletedRow(names, op.sheetId, targetName, deletedRow1Based);
      sheets = sheets.map((candidate, candidateIdx) => {
        const isTarget = candidateIdx === idx;
        const keptRows = isTarget
          ? candidate.rows.filter((_, rIdx) => rIdx !== rowIndex)
          : candidate.rows;
        return {
          ...candidate,
          rows: keptRows.map((row) => ({
            ...row,
            cells: row.cells.map((cell) =>
              isFormulaCell(cell)
                ? {
                    ...cell,
                    formula: adjustFormulaForDeletedRow(
                      cell.formula,
                      deletedRow1Based,
                      targetName,
                      isTarget,
                    ),
                  }
                : cell,
            ),
          })),
        };
      });
      continue;
    }
    if (op.op === "add-column") {
      if (sheet.columns.length >= CANVAS_MAX_SPREADSHEET_COLUMNS) {
        return {
          ok: false,
          message: `At most ${String(CANVAS_MAX_SPREADSHEET_COLUMNS)} columns are allowed.`,
        };
      }
      const fill = op.defaultValue ?? null;
      sheets[idx] = {
        ...sheet,
        columns: [...sheet.columns, op.column],
        rows: sheet.rows.map((r) => ({ ...r, cells: [...r.cells, fill] })),
      };
    }
  }

  const first = sheets[0];
  if (first === undefined)
    return { ok: false, message: "Spreadsheet must have at least one sheet." };
  return {
    ok: true,
    block: evaluateCanvasSpreadsheet(
      withSpreadsheetNames({ ...block, sheets: [first, ...sheets.slice(1)] }, names),
    ),
  };
}
