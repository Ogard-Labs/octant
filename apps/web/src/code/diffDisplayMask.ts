import { createContext, useContext, useMemo } from "react";
import {
  displayMaskSpans,
  displayText,
  type DisplayMaskOptions,
  type DisplayMaskSpan,
} from "@octant/domain/display-masking-policy";
import type { DiffLine, ParsedDiffFile } from "./unifiedDiff";

// Local preview scope only. Neither host secrets nor a window preference belong here.
type DiffMask = Pick<DisplayMaskOptions, "enabled" | "identities">;
export const DiffDisplayMaskContext = createContext<DiffMask | undefined>(undefined);

// A key block (or the policy's work limit) can cover several rows. Keep every
// line break so the read-only comparison still maps to the same source lines.
function maskLines(text: string, spans: ReadonlyArray<DisplayMaskSpan>): string {
  if (spans.length === 0) return text;
  let result = "";
  let cursor = 0;
  for (const [start, end] of spans) {
    result += text.slice(cursor, start) + text.slice(start, end).replace(/[^\r\n]+/gu, "••••");
    cursor = end;
  }
  return result + text.slice(cursor);
}

function displaySide(text: string, options: DiffMask | undefined): string {
  return maskLines(text, displayMaskSpans(text, options));
}

// Raw evidence may lack parseable hunk headers. Keep the whole-patch scan for
// metadata, then check each side separately so a removed delimiter cannot end
// a multiline match on the added side (or vice versa).
function displayPatch(text: string, options: DiffMask | undefined): string {
  if (!options?.enabled) return text;
  const spans = displayMaskSpans(text, options);
  const masked = maskLines(text, spans);
  if (spans[0]?.[0] === 0 && spans[0][1] === text.length) return masked;
  const rows = text.split("\n");
  const result = masked.split("\n");
  for (const omit of ["+", "-"]) {
    const side = rows
      .filter((row) => !row.startsWith(omit))
      .map((row) => row.replace(/^[ +-]/, ""));
    const projected = displaySide(side.join("\n"), options).split("\n");
    let index = 0;
    for (const [position, row] of rows.entries()) {
      if (row.startsWith(omit)) continue;
      const shown = projected[index];
      const source = side[index++];
      if (shown === source) continue;
      const candidate = (row.match(/^[ +-]/)?.[0] ?? "") + shown;
      // Never undo a mask contributed by the raw scan or the other side.
      if (result[position] === row) result[position] = candidate;
      else if (result[position] !== candidate)
        result[position] = row.endsWith("\r") ? "••••\r" : "••••";
    }
  }
  return result.join("\n");
}

export function useDiffDisplay() {
  const options = useContext(DiffDisplayMaskContext);
  return useMemo(
    () => ({
      enabled: options?.enabled === true,
      text: (value: string) => displayText(value, options),
      side: (value: string) => displaySide(value, options),
      patch: (value: string) => displayPatch(value, options),
    }),
    [options],
  );
}

type DiffDisplay = ReturnType<typeof useDiffDisplay>;

// Walk both sides in model order. A context line inside a key on just one
// side needs to stay hidden on both, even when the two panes are separate.
function projectFile(file: ParsedDiffFile, display: DiffDisplay, masked?: Map<DiffLine, string>) {
  const original = display.side(file.original);
  const modified = display.side(file.modified);
  if (original === file.original && modified === file.modified) return undefined;
  const before = original.split("\n");
  const after = modified.split("\n");
  let oldRow = 0;
  let newRow = 0;
  for (const hunk of file.hunks) {
    // The parser inserts a blank gap only on a side with preceding lines.
    if (oldRow > 0) oldRow++;
    if (newRow > 0) newRow++;
    for (const line of hunk.lines) {
      const left = before[oldRow];
      const right = after[newRow];
      let text = line.kind === "removed" ? left : right;
      // Ignore edge whitespace can fold a pair with different indentation into context.
      if (line.kind === "context" && left !== right && left?.trim() !== right?.trim()) {
        text = "••••";
        before[oldRow] = text;
        after[newRow] = text;
      }
      if (text !== line.text) masked?.set(line, text ?? "••••");
      if (line.kind !== "added") oldRow++;
      if (line.kind !== "removed") newRow++;
    }
  }
  return { before, after };
}

export function diffLineDisplay(
  files: ReadonlyArray<ParsedDiffFile>,
  display: DiffDisplay,
): ReadonlyMap<DiffLine, string> {
  const masked = new Map<DiffLine, string>();
  for (const file of files) projectFile(file, display, masked);
  return masked;
}

export function useDiffSides(file: ParsedDiffFile | undefined) {
  const display = useDiffDisplay();
  return useMemo(() => {
    if (file === undefined || !display.enabled) return file;
    const rows = projectFile(file, display);
    return rows === undefined
      ? file
      : { original: rows.before.join("\n"), modified: rows.after.join("\n") };
  }, [file, display]);
}
