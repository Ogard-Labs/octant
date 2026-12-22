import { createContext, useContext, useMemo } from "react";
import {
  displayMaskSpans,
  displayText,
  type DisplayMaskOptions,
} from "@octant/domain/display-masking-policy";
import type { DiffLine, ParsedDiffFile } from "./unifiedDiff";

// Local preview scope only. Neither host secrets nor a window preference belong here.
type DiffMask = Pick<DisplayMaskOptions, "enabled" | "identities">;
export const DiffDisplayMaskContext = createContext<DiffMask | undefined>(undefined);

// A key block (or the policy's work limit) can cover several rows. Keep every
// line break so the read-only comparison still maps to the same source lines.
function displaySide(text: string, options: DiffMask | undefined): string {
  const spans = displayMaskSpans(text, options);
  if (spans.length === 0) return text;
  let result = "";
  let cursor = 0;
  for (const [start, end] of spans) {
    result += text.slice(cursor, start) + text.slice(start, end).replace(/[^\r\n]+/gu, "••••");
    cursor = end;
  }
  return result + text.slice(cursor);
}

export function useDiffDisplay() {
  const options = useContext(DiffDisplayMaskContext);
  return useMemo(
    () => ({
      enabled: options?.enabled === true,
      text: (value: string) => displayText(value, options),
      side: (value: string) => displaySide(value, options),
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
