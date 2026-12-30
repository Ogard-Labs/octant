import type { EditorColorProjection } from "@octant/theme/editor-colors";
import { useEffect, useMemo, useState } from "react";
import { useEditorColorProjection } from "../theme/ThemeSettingsProvider";
import { coloredLines, type ColoredRun } from "../transcript/colorizedCode";
import { inferDiffLanguage } from "./inferDiffLanguage";
import { diffModelRowSources, type DiffLine, type ParsedDiffFile } from "./unifiedDiff";

export type DiffLineRuns = ReadonlyArray<ColoredRun>;

/** A longer comparison stays plain: colouring it would hold the window up. */
const MAX_COLORED_SIDE_LENGTH = 200_000;

interface ColoredFiles {
  readonly colors: EditorColorProjection;
  readonly byFile: ReadonlyMap<ParsedDiffFile, ReadonlyMap<DiffLine, DiffLineRuns>>;
}

/**
 * The editor's syntax colours for the changed files on screen, line by line.
 * A file draws plain first and takes its colours once the editor's engine has
 * read both of its sides; one the engine does not know stays plain.
 */
export function useDiffLineColors(
  files: ReadonlyArray<ParsedDiffFile>,
  shown: ReadonlyArray<ParsedDiffFile>,
): (file: ParsedDiffFile, line: DiffLine) => DiffLineRuns | undefined {
  const colors = useEditorColorProjection();
  const [colored, setColored] = useState<ColoredFiles>();
  const current = colored?.colors === colors ? colored.byFile : undefined;
  const missing = shown.filter(
    (file) =>
      current?.has(file) !== true &&
      !file.binary &&
      inferDiffLanguage(file.path) !== "plaintext" &&
      file.original.length + file.modified.length <= MAX_COLORED_SIDE_LENGTH,
  );
  const wanted = missing.map((file) => file.id).join("\n");
  useEffect(() => {
    if (missing.length === 0) return;
    let live = true;
    void import("./monacoRuntime")
      .then((runtime) =>
        Promise.all(
          missing.map(async (file) => {
            const read = async (side: "original" | "modified") => {
              const html = await runtime.colorizeCode(
                file[side],
                inferDiffLanguage(file.path),
                colors,
              );
              return html === undefined ? undefined : coloredLines(html);
            };
            return [
              file,
              colorsByLine(file, await read("original"), await read("modified")),
            ] as const;
          }),
        ),
      )
      .then((read) => {
        if (!live) return;
        setColored((before) => ({
          colors,
          byFile: new Map([
            ...(before?.colors === colors
              ? [...before.byFile].filter(([file]) => files.includes(file))
              : []),
            ...read,
          ]),
        }));
      })
      // Without the engine the code stays plain, and is as readable as it was.
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // `wanted` and the first file name what to read; the list is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colors, files, wanted, missing[0]]);
  return useMemo(() => (file, line) => current?.get(file)?.get(line), [current]);
}

/** A removed line takes its colours from the old side, every other from the new. */
function colorsByLine(
  file: ParsedDiffFile,
  original: ReadonlyArray<DiffLineRuns> | undefined,
  modified: ReadonlyArray<DiffLineRuns> | undefined,
): ReadonlyMap<DiffLine, DiffLineRuns> {
  const colored = new Map<DiffLine, DiffLineRuns>();
  const oldRow = rowByNumber(file, "original");
  const newRow = rowByNumber(file, "modified");
  for (const hunk of file.hunks)
    for (const line of hunk.lines) {
      const runs =
        line.kind === "removed"
          ? original?.[oldRow.get(line.oldNumber) ?? -1]
          : modified?.[newRow.get(line.newNumber) ?? -1];
      if (runs !== undefined) colored.set(line, runs);
    }
  return colored;
}

function rowByNumber(file: ParsedDiffFile, side: "original" | "modified") {
  return new Map<number | undefined, number>(
    diffModelRowSources(file, side).flatMap((source, row) =>
      source === undefined ? [] : [[source.line, row] as const],
    ),
  );
}
