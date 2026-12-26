import { createContext } from "react";
import type { IBuffer, IBufferLine } from "@xterm/xterm";
import { displayMaskSpans, type DisplayMaskOptions } from "@octant/domain/display-masking-policy";

// Only local identities. A terminal can opt in independently of other views.
export type TerminalDisplayMask = Pick<DisplayMaskOptions, "enabled" | "identities">;
export const TerminalDisplayMaskContext = createContext<TerminalDisplayMask | undefined>(undefined);

// Bound the walk even for a scrollback full of empty rows. Never classify a
// viewport in isolation: a key block or wrapped line can start far above it.
const MAX_CELLS = 2_000_000;
const MAX_TEXT = 128 * 1024;

interface ViewRow {
  readonly line: IBufferLine;
  readonly start: number;
  readonly end: number;
  readonly logicalStart: number;
}

function rowText(line: IBufferLine, next: IBufferLine | undefined): string {
  if (!next?.isWrapped) return line.translateToString(true);
  // Erased cells still separate words across a wrap. Only the single empty
  // column xterm leaves before a wide glyph belongs to neither row's text.
  const last = line.getCell(line.length - 1);
  const padding =
    last?.getWidth() === 1 && last.getChars() === "" && next.getCell(0)?.getWidth() === 2;
  return line.translateToString(false, 0, padding ? line.length - 1 : line.length);
}

/** Absolute buffer row to physical columns. A missing row must be withheld. */
export function terminalMaskColumns(
  buffer: IBuffer,
  rows: number,
  scope: TerminalDisplayMask,
): ReadonlyMap<number, ReadonlyArray<number>> {
  const visible = new Map<number, ViewRow>();
  let text = "";
  let cells = 0;
  let logicalStart = 0;
  let unfinished = -1;
  const clipped = buffer.getLine(0)?.isWrapped;
  for (let row = 0; row < buffer.length; row++) {
    const line = buffer.getLine(row);
    if (!line) return new Map();
    cells += line.length;
    if (cells > MAX_CELLS) return new Map();
    if (!line.isWrapped) {
      if (row > 0) text += "\n";
      logicalStart = row;
    }
    if (row === buffer.baseY + buffer.cursorY) unfinished = logicalStart;
    const start = text.length;
    text += rowText(line, row + 1 < buffer.length ? buffer.getLine(row + 1) : undefined);
    if (text.length > MAX_TEXT) return new Map();
    if (row >= buffer.viewportY && row < buffer.viewportY + rows) {
      visible.set(row, { line, start, end: text.length, logicalStart });
    }
  }

  const spans = displayMaskSpans(text, scope);
  // A block's header can be evicted before its last rows. When a private
  // key delimiter or PuTTY footer is outside the policy's complete matches,
  // the retained prefix has no trustworthy starting point.
  let clippedThrough = 0;
  let candidate = 0;
  for (const marker of text.matchAll(/PRIVATE KEY-----|Private-MAC: [^\n]*/gu)) {
    while ((spans[candidate]?.[1] ?? Infinity) <= marker.index) candidate++;
    const match = spans[candidate];
    const end = marker.index + marker[0].length;
    if (!match || match[0] > marker.index || match[1] < end) clippedThrough = end;
  }
  const result = new Map<number, number[]>();
  const scratch = buffer.getNullCell();
  let span = 0;
  for (const [row, part] of visible) {
    // The next write may complete a harmless-looking prefix. A wrap whose
    // beginning has fallen out of scrollback has lost its context too.
    const whole = part.logicalStart === unfinished || (clipped && part.logicalStart === 0);
    const columns: number[] = [];
    let offset = part.start;
    for (let column = 0; offset < part.end;) {
      const cell = part.line.getCell(column, scratch);
      if (!cell) break;
      const width = cell.getWidth();
      const chars = cell.getChars() || " ";
      if ((width !== 1 && width !== 2) || !text.startsWith(chars, offset)) break;
      // Offsets count UTF-16 units. Select the entire glyph, including a
      // wide continuation, even if the match covers only a combining mark.
      while ((spans[span]?.[1] ?? Infinity) <= offset) span++;
      if (
        whole ||
        offset < clippedThrough ||
        (spans[span]?.[0] ?? Infinity) < offset + chars.length
      ) {
        columns.push(column);
        if (width === 2) columns.push(column + 1);
      }
      column += width;
      offset += chars.length;
    }
    if (offset === part.end) result.set(row, columns);
  }
  return result;
}
