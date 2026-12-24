import { parseUnifiedDiff } from "./unifiedDiff";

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

/** Positive hints from a bounded review patch. Absence says nothing about coverage. */
export function newTestSkips(diff: string): readonly NewTestSkip[] {
  if (!diff.includes(".skip") && !/\bx(?:it|test|describe)\b/u.test(diff)) return [];
  const result: NewTestSkip[] = [];
  for (const file of parseUnifiedDiff(diff)) {
    if (file.binary || file.change === "deleted" || !/\.[cm]?[jt]sx?$/iu.test(file.path)) continue;
    const removed = new Map<string, number>();
    const added: { key: string; title: string; line: number }[] = [];
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind === "context") continue;
        const skip = skippedDeclaration(line.text);
        if (!skip) continue;
        if (line.kind === "removed") {
          removed.set(skip.key, (removed.get(skip.key) ?? 0) + 1);
        } else if (line.newNumber !== undefined) {
          added.push({ ...skip, line: line.newNumber });
        }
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
