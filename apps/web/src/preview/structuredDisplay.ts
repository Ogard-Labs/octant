import type { DisplayMaskSpan } from "@octant/domain/display-masking-policy";
import { maskLines, type useFileDisplay } from "../privacy/displayMask";

type Display = ReturnType<typeof useFileDisplay>;

// Walk ranges in source order. A match may cross several cells, and replacing
// it in the source first would invalidate every later UTF-16 offset.
export function displaySlices(source: string, display: Display) {
  const spans = display.spans(source);
  let next = 0;
  return (start: number, end: number) => {
    const local: DisplayMaskSpan[] = [];
    while (next < spans.length) {
      const span = spans[next];
      if (!span || span[0] >= end) break;
      if (span[1] > start) {
        local.push([Math.max(0, span[0] - start), Math.min(end, span[1]) - start]);
      }
      if (span[1] > end) break;
      next++;
    }
    return maskLines(source.slice(start, end), local);
  };
}

// Scan the available sheet before virtualization, including adjacent row
// windows. Embedded tabs and line breaks belong to the original cell.
export function displayGrid<T>(
  rows: readonly (readonly T[])[],
  format: (value: T) => string,
  display: Display,
) {
  if (!display.enabled) return undefined;
  const cells = rows.map((row) => row.map(format));
  const slice = displaySlices(cells.map((row) => row.join("\t")).join("\n"), display);
  let offset = 0;
  for (const row of cells) {
    if (!row.length) offset++;
    for (const [column, text] of row.entries()) {
      row[column] = slice(offset, offset + text.length);
      offset += text.length + 1;
    }
  }
  return cells;
}
