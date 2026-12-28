import {
  MAX_PREVIEW_WORKBOOK_ROWS,
  MAX_PREVIEW_WORKBOOK_COLUMNS,
  type WorkbookMergedRange,
} from "@octant/contracts/previews";

export function columnNumber(letters: string) {
  let column = 0;
  for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
  return column;
}

export function readMerge(ref: string): WorkbookMergedRange | undefined {
  const match = /^([A-Z]{1,3})([1-9]\d{0,5}):([A-Z]{1,3})([1-9]\d{0,5})$/.exec(ref);
  if (!match) return undefined;
  const startColumn = columnNumber(match[1] ?? "");
  const endColumn = columnNumber(match[3] ?? "");
  const startRow = Number(match[2]);
  const endRow = Number(match[4]);
  if (
    startRow > endRow ||
    startColumn > endColumn ||
    (startRow === endRow && startColumn === endColumn) ||
    endRow > MAX_PREVIEW_WORKBOOK_ROWS ||
    endColumn > MAX_PREVIEW_WORKBOOK_COLUMNS
  )
    return undefined;
  return { startRow, startColumn, endRow, endColumn };
}
