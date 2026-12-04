import type { ReactNode } from "react";
import type { ThreadSearchMatchRange } from "./threadSearchViewModel";

/**
 * A search line with the host's matched runs marked. A range that overlaps an
 * earlier one or runs past the text is skipped rather than trusted, so a stale
 * answer never cuts a word in two.
 */
export function highlightedSnippet(
  snippet: string,
  ranges: ReadonlyArray<ThreadSearchMatchRange> | undefined,
  markClassName: string,
): ReactNode {
  if (ranges === undefined || ranges.length === 0) return snippet;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const [index, range] of ranges.entries()) {
    if (range.start < cursor || range.end > snippet.length || range.end <= range.start) continue;
    if (range.start > cursor) {
      parts.push(snippet.slice(cursor, range.start));
    }
    parts.push(
      <mark className={markClassName} key={`mark-${index}`}>
        {snippet.slice(range.start, range.end)}
      </mark>,
    );
    cursor = range.end;
  }
  if (cursor < snippet.length) parts.push(snippet.slice(cursor));
  return parts.length === 0 ? snippet : parts;
}
