import { createContext } from "react";
import type { IBuffer, IBufferLine, Terminal } from "@xterm/xterm";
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

// A single write can scroll a key header out of the active buffer before
// even the first paint. Keep only delimiter state, separately per screen,
// across paints and scope changes. Never retain a copy of the stream.
export function followTerminalKeyBlocks(terminal: Terminal) {
  const open = new Map<IBuffer["type"], "pem" | "putty" | "uncertain">();
  const screens = terminal.buffer.onBufferChange(() => open.delete("alternate"));
  const inspect = (offset: number) => {
    const buffer = terminal.buffer.active;
    let row = buffer.baseY + buffer.cursorY + offset;
    let line = buffer.getLine(row);
    if (!line) {
      open.set(buffer.type, "uncertain");
      return;
    }
    const parts = [line.translateToString(true)];
    let length = line.length;
    while (line.isWrapped && row > 0) {
      const next = line;
      line = buffer.getLine(--row);
      if (!line || length + line.length > MAX_TEXT) {
        open.set(buffer.type, "uncertain");
        return;
      }
      length += line.length;
      parts.push(rowText(line, next));
    }
    // On a short screen even the beginning of the just-finished line
    // may already be gone. Do not infer a boundary from its suffix.
    if (line.isWrapped && !open.has(buffer.type)) open.set(buffer.type, "uncertain");
    const text = parts.length === 1 ? parts[0] : parts.reverse().join("");
    if (
      !text ||
      (!text.includes("-----BEGIN") &&
        !text.includes("-----END") &&
        !text.includes("PuTTY-") &&
        !text.includes("Private-MAC:"))
    )
      return;
    // Concealed characters are rendered as spaces. Treat a possible
    // opening delimiter conservatively, but require an exact closing one.
    const possibleKey = text.includes("PRIVATE") && text.includes("KEY-----");
    for (const match of text.matchAll(
      /-----BEGIN|-----END [A-Z0-9 ]*PRIVATE KEY-----|PuTTY-User-Key-File-|Private-MAC: /gu,
    )) {
      const current = open.get(buffer.type);
      if (current === undefined) {
        if (match[0] === "-----BEGIN" && possibleKey) open.set(buffer.type, "pem");
        else if (match[0].startsWith("PuTTY-")) open.set(buffer.type, "putty");
      } else if (
        (current !== "putty" && match[0].startsWith("-----END")) ||
        (current !== "pem" && match[0].startsWith("Private-MAC:"))
      )
        open.delete(buffer.type);
    }
  };
  const lines = terminal.onLineFeed(() => inspect(-1));
  // IND and NEL bypass the line-feed event. Inspect before moving and
  // always leave the sequence to the terminal.
  const escapes = ["D", "E"].map((final) =>
    terminal.parser.registerEscHandler({ final }, () => {
      inspect(0);
      return false;
    }),
  );
  return {
    active: () => open.has(terminal.buffer.active.type),
    reset: () => open.clear(),
    dispose: () => {
      lines.dispose();
      screens.dispose();
      for (const handler of escapes) handler.dispose();
    },
  };
}

/** Absolute buffer row to physical columns. A missing row must be withheld. */
export function terminalMaskColumns(
  buffer: IBuffer,
  rows: number,
  scope: TerminalDisplayMask,
): ReadonlyMap<number, ReadonlyArray<number>> {
  const visible = new Map<number, ViewRow>();
  const concealed = new Set<number>();
  const scratch = buffer.getNullCell();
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
    // SGR 8 draws a space instead of the parsed character. It can create
    // a token boundary that the source lacks, even on a preceding wrap.
    for (let col = 0; col < Math.min(line.length, 2 * (text.length - start)); col++) {
      if (line.getCell(col, scratch)?.isInvisible()) {
        concealed.add(logicalStart);
        break;
      }
    }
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
  let span = 0;
  for (const [row, part] of visible) {
    // The next write may complete a harmless-looking prefix. A wrap whose
    // beginning has fallen out of scrollback has lost its context too.
    const whole =
      concealed.has(part.logicalStart) ||
      part.logicalStart === unfinished ||
      (clipped && part.logicalStart === 0);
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
