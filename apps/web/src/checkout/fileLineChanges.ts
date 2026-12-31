import { parseUnifiedDiff } from "./unifiedDiff";

/** One-based and whole: both lines are in it. */
export interface ChangedLineRange {
  readonly start: number;
  readonly end: number;
}

/**
 * How an open file differs from the last commit. Every line of an added file is
 * new, so its count is the file's own and no line is marked in its margin.
 */
export type FileLineChange =
  | { readonly kind: "added" }
  | {
      readonly kind: "modified";
      readonly additions: number;
      readonly deletions: number;
      /** The lines on disk that the last commit does not have. */
      readonly lines: ReadonlyArray<ChangedLineRange>;
    };

/** What a patch says about one file; undefined where the patch does not hold it. */
export function lineChangesOf(
  patch: string,
  path: string,
): Extract<FileLineChange, { readonly kind: "modified" }> | undefined {
  const file = parseUnifiedDiff(patch).find((entry) => entry.path === path);
  if (file === undefined || file.binary) return undefined;
  const lines: Array<{ start: number; end: number }> = [];
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind !== "added" || line.newNumber === undefined) continue;
      const last = lines.at(-1);
      if (last !== undefined && last.end === line.newNumber - 1) last.end = line.newNumber;
      else lines.push({ start: line.newNumber, end: line.newNumber });
    }
  }
  return { kind: "modified", additions: file.additions, deletions: file.deletions, lines };
}

/** How many lines a text has, as Git counts them: a last line break ends a line and starts none. */
export function lineCountOf(text: string): number {
  if (text === "") return 0;
  const breaks = text.split("\n").length - 1;
  return text.endsWith("\n") ? breaks : breaks + 1;
}
