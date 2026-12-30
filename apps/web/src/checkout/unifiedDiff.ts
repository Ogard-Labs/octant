import { diffModelGaps, diffModelRowSources, type ParsedDiffFile } from "@octant/domain";

// Both the host anchor validator and the renderer use the same hunk/line map.
export {
  parseUnifiedDiff,
  diffSourceLines,
  diffModelRowSources,
  type DiffFileChange,
  type DiffLineKind,
  type DiffLine,
  type DiffHunk,
  type ParsedDiffFile,
} from "@octant/domain";

/** The numbers a two-sided comparison of this file shows, and what it leaves out between them. */
export function diffModelLineNumbers(file: ParsedDiffFile) {
  return {
    original: diffModelRowSources(file, "original").map((row) => row?.line),
    modified: diffModelRowSources(file, "modified").map((row) => row?.line),
    originalGaps: diffModelGaps(file, "original"),
    modifiedGaps: diffModelGaps(file, "modified"),
  };
}
