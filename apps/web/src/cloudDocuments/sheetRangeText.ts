import { columnLettersToIndex } from "@octant/domain";

export type SheetRows = ReadonlyArray<ReadonlyArray<string>>;

// The Sheets adapter pads blank cells and refuses embedded tabs and line breaks.
// A missing separator can shift every later address. Never guess at the shape.
export function rangeCells(anchor: string, text: string) {
  const match =
    /^(?:(?:'(?:''|[^'\r\n\\/?*:[\]])+'|[A-Za-z0-9_]+)!)?([A-Z]{1,3})([1-9]\d{0,6}):([A-Z]{1,3})([1-9]\d{0,6})$/.exec(
      anchor,
    );
  if (!match?.[1] || !match[3] || text.includes("\r")) return undefined;
  const firstColumn = columnLettersToIndex(match[1]) + 1;
  const firstRow = Number(match[2]);
  const lastColumn = columnLettersToIndex(match[3]) + 1;
  const width = lastColumn - firstColumn + 1;
  const height = Number(match[4]) - firstRow + 1;
  if (width <= 0 || height <= 0 || width * height > 4096) return undefined;
  const lines = text.split("\n");
  if (lines.length !== height) return undefined;
  const rows = lines.map((line) => line.split("\t"));
  if (rows.some((row) => row.length !== width)) return undefined;
  return { firstColumn, firstRow, rows };
}

/** The one text a range is opened, compared, written and read back as. Nothing is trimmed. */
export function rangeText(rows: SheetRows): string {
  return rows.map((row) => row.join("\t")).join("\n");
}

/** What a person typed, held to one cell. The host alone decides its type. */
export function cellText(value: string): string {
  return value.replace(/(?:\r\n|\r|\n)$/, "").replace(/\r\n|[\t\r\n]/g, " ");
}

/**
 * The cells a clipboard text holds, or undefined when one of them runs over a tab
 * or a line break. A spreadsheet writes such a cell in double quotes, and split
 * there it would land in several cells.
 */
export function copiedCells(text: string): SheetRows | undefined {
  const rows = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => line.split("\t"));
  let open = false;
  for (const piece of rows.flat()) {
    const odd = piece.split('"').length % 2 === 0;
    if (open && odd && piece.endsWith('"')) return undefined;
    // An opening that never closes is a cell that starts with a quote.
    if (odd && piece.startsWith('"')) open = true;
  }
  return rows.map((row) => row.map(withoutTextMark));
}

/**
 * An artifact's sheet copies text that could read as a formula with an apostrophe
 * before it. The mark stays where the host would read the rest as something other
 * than text.
 */
function withoutTextMark(cell: string): string {
  const text = cell.slice(1);
  // The host takes only a number written plainly as one: -1.5, not -1.50 or +15.
  const number = Number.isFinite(Number(text)) && String(Number(text)) === text;
  return /^'[-+@']/.test(cell) && !number ? text : cell;
}

/** A blank last row ends in one more line break, so pasting it clears that row too. */
export function clipboardText(rows: SheetRows): string {
  const text = rangeText(rows);
  return text === "" || text.endsWith("\n") ? text + "\n" : text;
}

/** How many cells differ between two readings of the same range. */
export function changedCells(before: SheetRows, after: SheetRows): number {
  let count = 0;
  for (const [r, row] of after.entries())
    for (const [c, value] of row.entries()) if (value !== before[r]?.[c]) count++;
  return count;
}
