import type {
  WorkbookCellDetail,
  WorkbookCellValue,
  WorkbookMergedRange,
} from "@octant/contracts/previews";
import { indexToColumnLetters } from "@octant/domain";
import type { WorkbookViewModel } from "./previewChunkModel";

interface Cell {
  readonly row: number;
  readonly col: number;
}

export interface WorkbookExtension {
  readonly anchor: Cell;
  // Keep the point of entry into a merge so reversing direction retraces the same row or column.
  readonly end: Cell;
}

/** One-based, as Excel names it: B2. */
export function cellAddress(row: number, column: number): string {
  return indexToColumnLetters(column - 1) + String(row);
}

/** One-based, inclusive. A merge caught at an edge can bring another into the rectangle. */
export function workbookRectangle(
  { anchor, end }: WorkbookExtension,
  merges: readonly WorkbookMergedRange[] | undefined,
) {
  let startRow = Math.min(anchor.row, end.row) + 1;
  let endRow = Math.max(anchor.row, end.row) + 1;
  let startColumn = Math.min(anchor.col, end.col) + 1;
  let endColumn = Math.max(anchor.col, end.col) + 1;
  let changed = true;
  while (merges && changed) {
    changed = false;
    for (const merge of merges) {
      if (
        merge.endRow < startRow ||
        merge.startRow > endRow ||
        merge.endColumn < startColumn ||
        merge.startColumn > endColumn ||
        (merge.startRow >= startRow &&
          merge.endRow <= endRow &&
          merge.startColumn >= startColumn &&
          merge.endColumn <= endColumn)
      )
        continue;
      startRow = Math.min(startRow, merge.startRow);
      endRow = Math.max(endRow, merge.endRow);
      startColumn = Math.min(startColumn, merge.startColumn);
      endColumn = Math.max(endColumn, merge.endColumn);
      changed = true;
    }
  }
  return { startRow, endRow, startColumn, endColumn };
}

export function formatCell(cell: WorkbookCellValue): string {
  if (cell === null) return "";
  if (typeof cell === "boolean") return cell ? "TRUE" : "FALSE";
  if (typeof cell === "number") return Number.isFinite(cell) ? String(cell) : "";
  return cell;
}

export function cellQuote(value: string, detail: WorkbookCellDetail | undefined) {
  if (!detail) return value;
  const formula = detail.formula;
  return [
    formula === null ? "Formula unavailable" : formula ? "=" + formula : "",
    detail.result === "missing"
      ? "No cached result"
      : detail.result === "cached"
        ? "Cached result (may be stale): " + (value || "(empty text)")
        : "Error: " + value,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Read the original grid, including virtual rows. Covered cells are empty by
 * construction in a validated merge. Keep their positions in the delimited text. */
export function workbookRangeQuote(
  sheet: WorkbookViewModel["worksheets"][number],
  { startRow, endRow, startColumn, endColumn }: ReturnType<typeof workbookRectangle>,
  limit: number,
): { readonly kind: "ready"; readonly text: string } | { readonly kind: "too-large" } {
  // Even a sparse range needs one separator between cells and one nonblank character.
  const count = (endRow - startRow + 1) * (endColumn - startColumn + 1);
  if (count > limit) return { kind: "too-large" };
  let remaining = limit - (count - 1);
  let text = "";
  let nonempty = false;
  for (let r = startRow - 1; r < endRow; r++) {
    for (let c = startColumn - 1; c < endColumn; c++) {
      const value = formatCell(sheet.rows[r]?.[c] ?? "");
      const detail = sheet.details.get(`${r}:${c}`);
      if (value.length > remaining || (detail?.formula?.length ?? 0) > remaining)
        return { kind: "too-large" };
      const body = cellQuote(value, detail);
      if (body.length > remaining) return { kind: "too-large" };
      if (body.trim()) nonempty = true;
      const field = /["\t\r\n]/.test(body) ? '"' + body.replaceAll('"', '""') + '"' : body;
      remaining -= field.length;
      if (remaining < 0) return { kind: "too-large" };
      if (c > startColumn - 1) text += "\t";
      else if (r > startRow - 1) text += "\n";
      text += field;
    }
  }
  return { kind: "ready", text: nonempty ? text : "" };
}
