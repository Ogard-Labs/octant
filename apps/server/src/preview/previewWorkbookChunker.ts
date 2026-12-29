import { readFileSync } from "node:fs";
import { Schema } from "effect";
import { indexWorkbookMerges } from "@octant/domain/preview-policy";
import {
  MAX_PREVIEW_WORKBOOK_MERGES,
  PreviewChunkSequence,
  decodePreviewChunk,
  type PreviewChunk,
  type PreviewChunkId,
  type PreviewContentBounds,
  type PreviewSourceVersion,
  type PreviewTargetId,
  type PreviewWorkbookCell,
  type WorkbookCellValue,
  type WorkbookCellDetail,
  type WorkbookFrozenPane,
  type WorkbookMergedCells,
  type WorkbookMergedRange,
  type WorkbookNumericColumns,
} from "@octant/contracts/previews";
import { officeRelationships, visitOfficeXml } from "./previewOfficeXml";
import {
  workbookNumberDisplay,
  workbookFormats,
  type WorkbookDateSystem,
} from "./previewWorkbookFormats";
import { columnNumber, readMerge } from "../folder/workWorkbookRange";
import { readWorkZip } from "../folder/workZipPort";
import {
  computePreviewSourceVersionFromBytes,
  samePreviewSourceVersion,
} from "./previewSourceVersion";
import {
  DEFAULT_PREVIEW_ROWS_PER_CHUNK,
  MAX_PREVIEW_CHUNK_TEXT_BYTES,
  MAX_PREVIEW_WORKBOOK_COLUMNS,
  MAX_PREVIEW_WORKBOOK_ROWS,
  MAX_PREVIEW_WORKBOOK_WORKSHEETS,
} from "./previewFormatBudget";

const decodeSequence = Schema.decodeUnknownSync(PreviewChunkSequence);

export interface WorkbookChunkBudget {
  readonly maxRowsPerChunk: number;
  readonly maxRows: number;
  readonly maxColumns: number;
  readonly maxWorksheets: number;
  readonly maxRenderBytes?: number;
}

export interface ProduceWorkbookChunksInput {
  readonly filePath: string;
  readonly targetId: PreviewTargetId;
  readonly chunkId: PreviewChunkId;
  readonly sourceVersion: PreviewSourceVersion;
  readonly budget: WorkbookChunkBudget;
  /** Pre-verified parsed workbook from a caller that already checked `sourceVersion`. */
  readonly parsed?: ParsedWorkbook;
  /** Only local Document reads include formula details and worksheet layout. */
  readonly includeCellDetails?: boolean;
}

export interface WorkbookWorksheet {
  readonly name: string;
  readonly sheetId?: number;
  readonly frozenPane?: WorkbookFrozenPane;
  readonly mergedCells?: WorkbookMergedCells;
  readonly numericColumns?: ReadonlyMap<number, WorkbookNumericColumns>;
  readonly rows: ReadonlyArray<ReadonlyArray<WorkbookCellValue>>;
  readonly details: ReadonlyMap<number, readonly WorkbookCellDetail[]>;
}

export interface ParsedWorkbook {
  readonly worksheets: readonly WorkbookWorksheet[];
  /** True when row, column, or worksheet ceilings truncated the parse. */
  readonly truncated: boolean;
}

function parseSharedStrings(bytes: Uint8Array): string[] {
  const shared: string[] = [];
  let text = "";
  visitOfficeXml(bytes, "x:sst", {
    close(name, value, parent) {
      if (name === "x:t" && (parent === "x:si" || parent === "x:r")) text += value;
      if (name === "x:si") {
        shared.push(text);
        text = "";
      }
    },
  });
  return shared;
}

function resolveWorksheets(entries: ReadonlyMap<string, Uint8Array>, limit: number) {
  const workbook = entries.get("xl/workbook.xml");
  const sheets: Array<{ name: string; path: string; sheetId?: number }> = [];
  if (workbook === undefined) {
    for (const path of entries.keys()) {
      const match = /^xl\/worksheets\/sheet(\d+)\.xml$/.exec(path);
      if (match) sheets.push({ name: "Sheet" + match[1], path });
    }
    sheets.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
    return { sheets, system: "unknown" as const };
  }
  const paths = officeRelationships(entries, "xl/workbook.xml", "worksheet");
  const seen = new Set<string>();
  let system: WorkbookDateSystem | undefined;
  visitOfficeXml(workbook, "x:workbook", {
    open(tag, attrs, parent) {
      if (tag === "x:workbookPr" && parent === "x:workbook") {
        const flag = attrs.get("date1904") ?? "0";
        if (system !== undefined) system = "unknown";
        else if (flag === "0" || flag === "false") system = 1900;
        else if (flag === "1" || flag === "true") system = 1904;
        else system = "unknown";
      }
      if (tag !== "x:sheet" || parent !== "x:sheets" || sheets.length > limit) return;
      const name = attrs.get("name")?.trim();
      const path = paths.get(attrs.get("r:id") ?? "");
      if (!path) return; // Chart sheets have no cell grid.
      if (!name || seen.has(path) || sheets.some((sheet) => sheet.name === name))
        throw new Error("Invalid worksheet");
      seen.add(path);
      const id = attrs.get("sheetId") ?? "";
      const visible = (attrs.get("state") ?? "visible") === "visible";
      const identified =
        visible &&
        name === attrs.get("name") &&
        name.length <= 255 &&
        /^\d+$/.test(id) &&
        Number(id) > 0 &&
        Number(id) <= 0xffffffff;
      sheets.push({ name, path, ...(identified && { sheetId: Number(id) }) });
    },
  });
  return { sheets, system: system ?? 1900 } as const;
}

interface StoredCell {
  readonly type: string;
  readonly column: number;
  readonly style: string | undefined;
  value?: string;
  inline?: string;
  formula?: string;
}

function storedValue(cell: StoredCell, shared: readonly string[]): WorkbookCellValue {
  if (cell.inline !== undefined) return cell.inline;
  const raw = cell.value ?? "";
  if (cell.type === "str") return raw;
  const value = raw.trim();
  if (value === "") return "";
  if (cell.type === "s") return shared[Number(value)] ?? "";
  if (cell.type === "b") {
    if (value === "1" || value === "true") return true;
    if (value === "0" || value === "false") return false;
    throw new Error("Invalid worksheet boolean");
  }
  if (cell.type === "n" && /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && (!Number.isInteger(numeric) || Number.isSafeInteger(numeric)))
      return numeric;
  }
  return value;
}

// In a frozen view the split values are cell counts. In an ordinary split
// they measure distances. The saved scroll position (topLeftCell) is neither.
function readFrozenPane(attrs: ReadonlyMap<string, string>): WorkbookFrozenPane {
  const state = attrs.get("state");
  if (state !== "frozen" && state !== "frozenSplit") return "unsupported";
  const x = attrs.get("xSplit") ?? "0";
  const y = attrs.get("ySplit") ?? "0";
  const whole = /^\d+(?:\.0+)?$/;
  if (!whole.test(x) || !whole.test(y)) return "unsupported";
  const rows = Number(y);
  const columns = Number(x);
  if (
    rows > MAX_PREVIEW_WORKBOOK_ROWS ||
    columns > MAX_PREVIEW_WORKBOOK_COLUMNS ||
    (rows === 0 && columns === 0)
  )
    return "unsupported";
  return { rows, columns };
}

function decodeWorksheet(
  bytes: Uint8Array,
  sharedStrings: readonly string[],
  budget: Pick<WorkbookChunkBudget, "maxRows" | "maxColumns">,
  system: WorkbookDateSystem,
  document: { readonly formats: ReturnType<typeof workbookFormats> } | undefined,
) {
  const rows: WorkbookCellValue[][] = [];
  const details = new Map<number, WorkbookCellDetail[]>();
  const numericColumns = new Map<number, [number, number[]]>();
  let truncated = false;
  let row = 0;
  let cells: WorkbookCellValue[] = [];
  let cell: StoredCell | undefined;
  let implicitRow = false;
  let inSheetView = false;
  let viewCount = 0;
  let unsupportedView = false;
  let protectedSheet = false;
  let hasTables = false;
  let frozenPane: WorkbookFrozenPane | undefined;
  let inMerges = false;
  let mergeCount: string | undefined;
  let mergedCells: WorkbookMergedRange[] | "unsupported" | undefined;
  visitOfficeXml(bytes, "x:worksheet", {
    open(name, attrs, parent, depth) {
      if (name === "x:sheetProtection") protectedSheet = true;
      if (name === "x:tableParts") hasTables = true;
      if (document && depth === 1 && name === "x:mergeCells") {
        inMerges = true;
        mergeCount = attrs.get("count");
        mergedCells = mergedCells === undefined ? [] : "unsupported";
        return;
      }
      if (inMerges) {
        if (mergedCells && mergedCells !== "unsupported") {
          const range =
            depth === 2 && name === "x:mergeCell" ? readMerge(attrs.get("ref") ?? "") : undefined;
          if (!range || mergedCells.length >= MAX_PREVIEW_WORKBOOK_MERGES)
            mergedCells = "unsupported";
          else mergedCells.push(range);
        }
        return;
      }
      if (document && depth === 2) {
        inSheetView = name === "x:sheetView" && parent === "x:sheetViews";
        if (inSheetView) {
          viewCount++;
          const rtl = attrs.get("rightToLeft") ?? "0";
          unsupportedView =
            (rtl !== "0" && rtl !== "false") || (attrs.get("view") ?? "normal") !== "normal";
        }
      }
      if (inSheetView && depth === 3 && name === "x:pane") {
        frozenPane = frozenPane === undefined ? readFrozenPane(attrs) : "unsupported";
      }
      if (name === "x:row" && parent === "x:sheetData") {
        cells = [];
        implicitRow = !attrs.has("r");
        row = implicitRow ? rows.length + 1 : Number(attrs.get("r"));
        if (!Number.isSafeInteger(row) || row <= rows.length)
          throw new Error("Invalid worksheet row");
        if (row > budget.maxRows) truncated = true;
      }
      if (name !== "x:c" || parent !== "x:row" || row === 0 || row > budget.maxRows) return;
      const ref = attrs.get("r");
      let column = cells.length + 1;
      if (ref !== undefined) {
        const match = /^([A-Z]{1,3})([1-9]\d*)$/.exec(ref);
        if (!match) throw new Error("Invalid cell reference");
        const cellRow = Number(match[2]);
        if (implicitRow && cells.length === 0 && cellRow > rows.length) row = cellRow;
        if (cellRow !== row) throw new Error("Mismatched cell row");
        column = columnNumber(match[1] ?? "");
      }
      if (column > budget.maxColumns || row > budget.maxRows) {
        truncated = true;
        return;
      }
      if (column <= cells.length) throw new Error("Invalid cell order");
      cell = { type: attrs.get("t") ?? "n", column, style: attrs.get("s") };
    },
    close(name, text, parent) {
      if (inMerges) {
        if (text.trim()) mergedCells = "unsupported";
        if (name === "x:mergeCells" && parent === "x:worksheet") inMerges = false;
        return;
      }
      if (name === "x:row" && parent === "x:sheetData") {
        if (row <= budget.maxRows) {
          while (rows.length < row - 1) rows.push([]);
          rows.push(cells);
        }
        row = 0;
      }
      if (!cell) return;
      if (name === "x:t" && (parent === "x:is" || parent === "x:r"))
        cell.inline = (cell.inline ?? "") + text;
      if (name === "x:f" && parent === "x:c") {
        if (cell.formula !== undefined) throw new Error("Duplicate cell formula");
        cell.formula = text;
      }
      if (name === "x:v" && parent === "x:c") {
        if (cell.value !== undefined) throw new Error("Duplicate cell value");
        cell.value = text;
      }
      if (name !== "x:c" || parent !== "x:row") return;
      const { column, formula } = cell;
      const value = storedValue(cell, sharedStrings);
      while (cells.length < column - 1) cells.push("");
      const display =
        document && cell.type === "n" && cell.inline === undefined
          ? workbookNumberDisplay(
              document.formats,
              system,
              cell.style,
              cell.value?.trim() ?? "",
              value,
            )
          : undefined;
      if (typeof display === "object") {
        cells.push(display.amount);
        const entry = numericColumns.get(row);
        if (entry) entry[1].push(column);
        else numericColumns.set(row, [row, [column]]);
      } else cells.push(display ?? value);
      if (formula !== undefined || cell.type === "e") {
        const rowDetails = details.get(row) ?? [];
        if (cell.type === "e") {
          rowDetails.push({
            row,
            column,
            result: "error",
            ...(formula === undefined ? {} : { formula: formula || null }),
          });
        } else {
          rowDetails.push({
            row,
            column,
            result:
              cell.value === undefined || (cell.type !== "str" && value === "")
                ? "missing"
                : "cached",
            formula: formula || null,
          });
        }
        details.set(row, rowDetails);
      }
      cell = undefined;
    },
  });
  if (frozenPane && frozenPane !== "unsupported") {
    const { rows: top, columns: left } = frozenPane;
    if (
      viewCount !== 1 ||
      unsupportedView ||
      top > rows.length ||
      (left > 0 && !rows.some((line) => line.length >= left))
    )
      frozenPane = "unsupported";
  }
  if (mergedCells && mergedCells !== "unsupported") {
    if (
      (mergeCount !== undefined &&
        (!/^\d+$/.test(mergeCount) || Number(mergeCount) !== mergedCells.length)) ||
      !indexWorkbookMerges(
        mergedCells,
        rows,
        frozenPane,
        (r, c) => details.get(r)?.some((entry) => entry.column === c) ?? false,
      )
    )
      mergedCells = "unsupported";
  }
  return {
    rows,
    details,
    numericColumns,
    truncated,
    frozenPane,
    mergedCells,
    protectedSheet,
    hasTables,
  };
}

/** Decode stored values and formula text only. Never calculate or follow links. */
export function parseWorkbook(
  bytes: Uint8Array,
  budget: Pick<WorkbookChunkBudget, "maxRows" | "maxColumns" | "maxWorksheets">,
  view: "stored" | "document" = "stored",
): ParsedWorkbook | undefined {
  try {
    const entries = readWorkZip(bytes);
    const shared = entries.get("xl/sharedStrings.xml");
    const strings = shared ? parseSharedStrings(shared) : [];
    const { sheets: specs, system } = resolveWorksheets(entries, budget.maxWorksheets);
    if (!specs.length) return undefined;
    const document = view === "document" ? { formats: workbookFormats(entries) } : undefined;
    let truncated = specs.length > budget.maxWorksheets;
    let protectedWorkbook = false;
    const worksheets: WorkbookWorksheet[] = [];
    for (const spec of specs.slice(0, budget.maxWorksheets)) {
      const data = entries.get(spec.path);
      if (!data) return undefined;
      const decoded = decodeWorksheet(data, strings, budget, system, document);
      protectedWorkbook ||= decoded.protectedSheet;
      worksheets.push({
        name: spec.name,
        ...(document && spec.sheetId && !decoded.hasTables && { sheetId: spec.sheetId }),
        rows: decoded.rows,
        details: decoded.details,
        ...(decoded.numericColumns.size && { numericColumns: decoded.numericColumns }),
        ...(decoded.frozenPane ? { frozenPane: decoded.frozenPane } : {}),
        ...(decoded.mergedCells ? { mergedCells: decoded.mergedCells } : {}),
      });
      truncated ||= decoded.truncated;
    }
    // Saving invalidates cached formulas even outside the selected worksheet.
    if (document && protectedWorkbook)
      return { worksheets: worksheets.map(({ sheetId: _, ...sheet }) => sheet), truncated };
    return { worksheets, truncated };
  } catch {
    return undefined;
  }
}

/**
 * Compute manifest bounds for an XLSX source: worksheet count plus the
 * max row and column counts across worksheets (capped at the budget
 * ceilings). Returns empty bounds when the container is malformed.
 */
export function computeWorkbookBounds(bytes: Uint8Array): PreviewContentBounds {
  const parsed = parseWorkbook(bytes, {
    maxRows: MAX_PREVIEW_WORKBOOK_ROWS,
    maxColumns: MAX_PREVIEW_WORKBOOK_COLUMNS,
    maxWorksheets: MAX_PREVIEW_WORKBOOK_WORKSHEETS,
  });
  if (parsed === undefined) return {};
  let rows = 0;
  let columns = 0;
  for (const sheet of parsed.worksheets) {
    if (sheet.rows.length > rows) rows = sheet.rows.length;
    for (const row of sheet.rows) {
      if (row.length > columns) columns = row.length;
    }
  }
  return {
    worksheets: parsed.worksheets.length,
    ...(rows ? { rows } : {}),
    ...(columns ? { columns } : {}),
  };
}

/**
 * Produce bounded workbook (XLSX) preview chunks. Each worksheet is
 * paginated into row chunks of at most `maxRowsPerChunk` rows; the chunk
 * descriptor carries the 1-based worksheet index and row/column range so
 * the viewer can render worksheet tabs and range selections. The generator
 * recomputes the source version from the bytes it reads and aborts when
 * the file changed since the caller recorded the version. A missing or
 * malformed file yields no chunks.
 */
export function* produceWorkbookChunks(input: ProduceWorkbookChunksInput): Generator<PreviewChunk> {
  let parsed: ParsedWorkbook | undefined = input.parsed;
  if (parsed === undefined) {
    let bytes: Buffer;
    try {
      bytes = readFileSync(input.filePath);
    } catch {
      return;
    }

    const current = computePreviewSourceVersionFromBytes(bytes);
    if (!samePreviewSourceVersion(current, input.sourceVersion)) return;

    parsed = parseWorkbook(bytes, input.budget, input.includeCellDetails ? "document" : "stored");
    if (parsed === undefined) return;
  }

  let sequence = 0;
  for (const window of workbookWindows(parsed, input.budget, input.includeCellDetails)) {
    yield decodePreviewChunk({
      chunkId: input.chunkId,
      targetId: input.targetId,
      sourceVersion: input.sourceVersion,
      kind: "workbook",
      sequence: decodeSequence(sequence),
      ...window,
    });
    sequence += 1;
  }
}

/** Last row delivered on each sheet in Document. A window can end at a
 * budget boundary even when the parser decoded the entire workbook. */
export function visibleWorkbookRows(
  bytes: Uint8Array,
  maxRenderBytes: number,
  cell?: PreviewWorkbookCell,
): readonly number[] | undefined {
  const budget = { ...DEFAULT_WORKBOOK_BUDGET, maxRenderBytes };
  const parsed = parseWorkbook(bytes, budget, "document");
  if (!parsed) return undefined;
  const rows: number[] = [];
  for (const { descriptor, payload } of workbookWindows(parsed, budget, true)) {
    // The descriptor names row 1 even for a worksheet with no rows.
    rows[descriptor.worksheet - 1] = payload.rows.length ? descriptor.endRow : 0;
  }
  if (cell) {
    const index = cell.worksheet - 1;
    const sheet = parsed.worksheets[index];
    const value = sheet?.rows[cell.row - 1]?.[cell.column - 1];
    if (
      !sheet ||
      sheet.sheetId !== cell.sheetId ||
      sheet.name !== cell.worksheetName ||
      cell.row > (rows[index] ?? 0) ||
      value === undefined ||
      value === null ||
      value === "" ||
      sheet.mergedCells === "unsupported" ||
      sheet.details.get(cell.row)?.some((detail) => detail.column === cell.column)
    )
      return undefined;
  }
  return rows;
}

function* workbookWindows(
  parsed: ParsedWorkbook,
  budget: WorkbookChunkBudget,
  includeCellDetails = false,
) {
  const renderCap = budget.maxRenderBytes;
  let mergeBytesLeft = includeCellDetails ? mergeAllowance(parsed, renderCap) : 0;
  let renderedBytes = 0;
  let hitCap = false;

  for (let sheetIndex = 0; sheetIndex < parsed.worksheets.length && !hitCap; sheetIndex += 1) {
    const sheet = parsed.worksheets[sheetIndex];
    if (sheet === undefined) continue;
    const worksheetNumber = sheetIndex + 1;
    let rowIndex = 0;
    do {
      if (renderCap !== undefined && renderedBytes >= renderCap) {
        hitCap = true;
        break;
      }
      const startRow = rowIndex + 1;
      const startColumn = 1;
      const window: Array<readonly WorkbookCellValue[]> = [];
      const cellDetails: WorkbookCellDetail[] = [];
      const numericColumns: WorkbookNumericColumns[] = [];
      let windowBytes = 0;
      let endColumn = startColumn;
      while (rowIndex < sheet.rows.length && window.length < budget.maxRowsPerChunk) {
        const row = sheet.rows[rowIndex];
        if (row === undefined) break;
        const details = includeCellDetails ? sheet.details.get(rowIndex + 1) : undefined;
        const numbers = includeCellDetails ? sheet.numericColumns?.get(rowIndex + 1) : undefined;
        const rowBytes = estimateRowBytes(row, details, numbers);
        if (window.length > 0 && windowBytes + rowBytes > MAX_PREVIEW_CHUNK_TEXT_BYTES) break;
        if (
          rowBytes > MAX_PREVIEW_CHUNK_TEXT_BYTES ||
          (renderCap !== undefined && renderedBytes + rowBytes > renderCap)
        ) {
          hitCap = true;
          break;
        }
        window.push(row);
        if (details) cellDetails.push(...details);
        if (numbers) numericColumns.push(numbers);
        windowBytes += rowBytes;
        renderedBytes += rowBytes;
        endColumn = Math.max(endColumn, row.length);
        rowIndex += 1;
      }
      if (window.length === 0 && sheet.rows.length > 0) {
        hitCap = true;
        break;
      }
      const endRow = startRow + Math.max(1, window.length) - 1;
      const isLastSheet = sheetIndex === parsed.worksheets.length - 1;
      const isFinal =
        (hitCap || (rowIndex >= sheet.rows.length && isLastSheet)) && !parsed.truncated;
      const layout = includeCellDetails && startRow === 1 ? sheet : undefined;
      let frozenPane = layout?.frozenPane;
      if (frozenPane) {
        const bytes = Buffer.byteLength(JSON.stringify({ frozenPane }));
        if (
          windowBytes + bytes <= MAX_PREVIEW_CHUNK_TEXT_BYTES &&
          (renderCap === undefined || renderedBytes + bytes <= renderCap)
        ) {
          windowBytes += bytes;
          renderedBytes += bytes;
        } else frozenPane = undefined;
      }
      let mergedCells = layout?.mergedCells;
      if (mergedCells) {
        const available = Math.min(mergeBytesLeft, MAX_PREVIEW_CHUNK_TEXT_BYTES - windowBytes);
        let bytes = Buffer.byteLength(JSON.stringify({ mergedCells }));
        if (bytes > available) {
          mergedCells = "unsupported";
          bytes = Buffer.byteLength(JSON.stringify({ mergedCells }));
        }
        if (bytes <= available) mergeBytesLeft -= bytes;
        else mergedCells = undefined;
      }
      yield {
        descriptor: {
          kind: "workbook",
          worksheet: worksheetNumber,
          startRow,
          endRow,
          startColumn,
          endColumn,
        },
        payload: {
          kind: "workbook",
          worksheetName: sheet.name,
          ...(layout?.sheetId && { sheetId: layout.sheetId }),
          rows: window,
          ...(numericColumns.length ? { numericColumns } : {}),
          ...(cellDetails.length ? { cellDetails } : {}),
          ...(frozenPane ? { frozenPane } : {}),
          ...(mergedCells ? { mergedCells } : {}),
        },
        isFinal,
      };
      if (hitCap) break;
    } while (rowIndex < sheet.rows.length);
  }
}

// The first window may describe the last row. Reserve the original data and
// pane costs across all sheets before spending any bytes on merges, including
// fallback markers. Keep this allowance separate so hints cannot end paging.
function mergeAllowance(workbook: ParsedWorkbook, cap: number | undefined): number {
  if (cap === undefined) return Infinity;
  if (!workbook.worksheets.some((sheet) => sheet.mergedCells)) return 0;
  let remaining = cap;
  for (const sheet of workbook.worksheets) {
    if (sheet.frozenPane)
      remaining -= Buffer.byteLength(JSON.stringify({ frozenPane: sheet.frozenPane }));
    for (const [index, row] of sheet.rows.entries()) {
      remaining -= estimateRowBytes(
        row,
        sheet.details.get(index + 1),
        sheet.numericColumns?.get(index + 1),
      );
      if (remaining <= 0) return 0;
    }
  }
  return Math.max(0, remaining);
}

function estimateRowBytes(
  row: readonly WorkbookCellValue[],
  details: readonly WorkbookCellDetail[] | undefined,
  numericColumns: WorkbookNumericColumns | undefined,
): number {
  // Count each row's metadata as a standalone array, even if rows later
  // share a window, so the same row costs the same across chunk boundaries.
  let bytes = details ? Buffer.byteLength(JSON.stringify(details)) : 0;
  if (numericColumns) bytes += Buffer.byteLength(JSON.stringify([numericColumns]));
  for (const cell of row) bytes += estimateCellBytes(cell);
  return bytes;
}

function estimateCellBytes(cell: WorkbookCellValue): number {
  if (cell === null) return 1;
  if (typeof cell === "number" || typeof cell === "boolean") return 8;
  return Buffer.byteLength(cell, "utf-8") + 1;
}

export const DEFAULT_WORKBOOK_BUDGET: WorkbookChunkBudget = {
  maxRowsPerChunk: DEFAULT_PREVIEW_ROWS_PER_CHUNK,
  maxRows: MAX_PREVIEW_WORKBOOK_ROWS,
  maxColumns: MAX_PREVIEW_WORKBOOK_COLUMNS,
  maxWorksheets: MAX_PREVIEW_WORKBOOK_WORKSHEETS,
};
