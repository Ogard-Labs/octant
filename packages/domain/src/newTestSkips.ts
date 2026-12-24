import { parseUnifiedDiff, type DiffLine, type ParsedDiffFile } from "./unifiedDiff";

export interface NewTestSkip {
  readonly title: string;
  readonly path: string;
  readonly line: number;
}

// Only recognize declarations with a literal first argument. In particular,
// test.skip(condition, reason) is a runtime annotation, not a test name.
const declaration =
  /^\s*(?:(test(?:\.describe)?|it|describe|suite)\.skip|x(test|it|describe))\s*\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`)\s*,/u;

function skippedDeclaration(text: string) {
  const match = declaration.exec(text);
  if (!match || match[5]?.includes("${")) return undefined;
  const title = (match[3] ?? match[4] ?? match[5])?.trim();
  if (!title) return undefined;
  return { title, key: (match[1] ?? match[2]) + ":" + title };
}

// A formatter often puts the name on a following context line. Read
// adjacent lines on the same side only, never crossing a hunk boundary.
function declarationAt(
  lines: readonly DiffLine[],
  index: number,
  masked?: ReadonlyMap<DiffLine, string>,
) {
  const first = lines[index];
  if (!first) return undefined;
  let text = masked?.get(first) ?? first.text;
  if (
    /^\s*(?:(?:test(?:\.describe)?|it|describe|suite)\.skip|x(?:test|it|describe))\s*\(\s*$/u.test(
      text,
    )
  ) {
    for (const next of lines.slice(index + 1, index + 4)) {
      text += " " + (masked?.get(next) ?? next.text);
      if (next.text.trim()) break;
    }
  }
  return skippedDeclaration(text);
}

/** Positive hints from a bounded review patch. Absence says nothing about coverage. */
export function newTestSkips(
  diff: string,
  displayLines?: (files: readonly ParsedDiffFile[]) => ReadonlyMap<DiffLine, string>,
): readonly NewTestSkip[] {
  if (!diff.includes(".skip") && !/\bx(?:it|test|describe)\b/u.test(diff)) return [];
  const files = parseUnifiedDiff(diff);
  const masked = displayLines?.(files);
  const result: NewTestSkip[] = [];
  for (const file of files) {
    if (file.binary || file.change === "deleted" || !/\.[cm]?[jt]sx?$/iu.test(file.path)) continue;
    const removed = new Map<string, number>();
    const added: { readonly key: string; readonly title: string; readonly line: number }[] = [];
    for (const hunk of file.hunks) {
      const before = hunk.lines.filter((line) => line.kind !== "added");
      const after = hunk.lines.filter((line) => line.kind !== "removed");
      for (const [index, line] of before.entries()) {
        if (line.kind !== "removed") continue;
        const skip = declarationAt(before, index);
        if (skip) removed.set(skip.key, (removed.get(skip.key) ?? 0) + 1);
      }
      for (const [index, line] of after.entries()) {
        if (line.kind !== "added" || line.newNumber === undefined) continue;
        const skip = declarationAt(after, index);
        if (!skip) continue;
        // Compare original identities. Two different names may have the
        // same masked spelling. Never fall back to raw text for display.
        const shown = masked ? declarationAt(after, index, masked) : skip;
        if (shown) added.push({ key: skip.key, title: shown.title, line: line.newNumber });
      }
    }
    // Pair moves across hunks, consuming each removal at most once.
    for (const { key, title, line } of added) {
      const count = removed.get(key) ?? 0;
      if (count > 0) removed.set(key, count - 1);
      else result.push({ path: file.path, title, line });
    }
  }
  return result;
}
