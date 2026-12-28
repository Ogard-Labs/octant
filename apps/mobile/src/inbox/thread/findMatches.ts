import type { TranscriptRow } from "./ThreadTranscript";

export interface ThreadMatch {
  readonly id: string;
  readonly rowKey: string;
  readonly before: string;
  readonly match: string;
  readonly after: string;
}

const limit = 500;

// Omit Markdown table ruling from the surrounding prose. Never rewrite the
// actual match, identifiers or a literal pipe in a command.
function excerpt(text: string): string {
  return text
    .replace(/(^|\n)\s*\|(?:\s*:?-{3,}:?\s*\|)+(?=\s*(?:\n|$))/g, "$1")
    .replace(/\|\s*\n\s*\|/g, " · ")
    .replace(/\s+/g, " ");
}

/** Search only text already permitted for display. A stable key survives paging in older turns. */
export function findThreadMatches(
  rows: ReadonlyArray<Pick<TranscriptRow, "key" | "findText">>,
  query: string,
): { readonly matches: ReadonlyArray<ThreadMatch>; readonly more: boolean } {
  const needle = query.trim();
  const matches: ThreadMatch[] = [];
  if (needle === "") return { matches, more: false };
  const literal = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  for (const row of rows) {
    if (!row.findText) continue;
    for (const [part, text] of row.findText.entries()) {
      if (!text) continue;
      for (const found of text.matchAll(literal)) {
        if (matches.length === limit) return { matches, more: true };
        const at = found.index;
        const end = at + found[0].length;
        matches.push({
          rowKey: row.key,
          id: JSON.stringify([row.key, part, at]),
          before: (at > 28 ? "…" : "") + excerpt(text.slice(Math.max(0, at - 28), at)),
          match: found[0],
          after: excerpt(text.slice(end, end + 58)) + (end + 58 < text.length ? "…" : ""),
        });
      }
    }
  }
  return { matches, more: false };
}
