/**
 * Splits one unified diff blob into per-file sides.
 *
 * The host records a checkout's changes as a single `git diff` blob. A file
 * list and a two-pane comparison both need that blob broken apart, and a
 * unified hunk already carries both sides: context and removed lines are the
 * original, context and added lines are the modified. Reconstructing them here
 * keeps the diff view honest — it shows exactly what the host recorded — while
 * needing neither a second server round trip nor the file's full contents.
 *
 * Only the changed regions appear; the unchanged remainder of each file is not
 * reconstructed, so neither side is presented as the file's full contents.
 */

export type DiffFileChange = "created" | "deleted" | "modified" | "renamed";

export type DiffLineKind = "context" | "added" | "removed";

export interface DiffLine {
  readonly kind: DiffLineKind;
  readonly text: string;
  /** Line number on the original side; absent for an added line. */
  readonly oldNumber?: number;
  /** Line number on the modified side; absent for a removed line. */
  readonly newNumber?: number;
  /** True when git emitted `\ No newline at end of file` immediately after this line. */
  readonly noNewlineAtEndOfFile?: true;
}

/** String offsets into the exact supplied patch, never a reconstructed file. */
export interface DiffSourceRange {
  readonly start: number;
  readonly end: number;
}

/** One `@@` region, numbered on both sides so a reader can place it in the file. */
export interface DiffHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  /** What git printed after the range: usually the enclosing function. */
  readonly heading: string;
  readonly lines: ReadonlyArray<DiffLine>;
  readonly source?: DiffSourceRange;
}

export interface DiffFileModeChange {
  readonly oldMode: string;
  readonly newMode: string;
}

export interface ParsedDiffFile {
  /** Stable key for lists and model URIs. */
  readonly id: string;
  /** Path as the user knows it: the new path, or the old one for a deletion. */
  readonly path: string;
  readonly previousPath?: string;
  /** Present when git recorded an `old mode` → `new mode` permission change. */
  readonly modeChange?: DiffFileModeChange;
  /** Present when git recorded a `new file mode` or `deleted file mode`. */
  readonly fileMode?: string;
  /**
   * True only when the file changed permissions (`old mode` → `new mode`) with
   * no textual hunks and no binary or blob content change.
   */
  readonly modeOnly?: true;
  /**
   * True only when a created or deleted file carried no textual hunks and no
   * binary or non-empty blob content change.
   */
  readonly emptyFile?: true;
  /**
   * True only when Git's `index` line explicitly proved an empty blob opposite
   * a null object ID (distinguishing a real empty file from a truncated header).
   */
  readonly emptyFileIndex?: true;
  /**
   * True when Git quoted a path whose octal byte escapes were not valid UTF-8,
   * so `path` retains the escaped form rather than substituting U+FFFD.
   */
  readonly nonUtf8Path?: true;
  /**
   * True when a rename or copy source (`previousPath`) failed UTF-8 decoding,
   * so destructive checkout restoration cannot safely restore the source path.
   */
  readonly nonUtf8PreviousPath?: true;
  /** True when git recorded a `copy from` / `copy to` header rather than a rename. */
  readonly copied?: true;
  readonly change: DiffFileChange;
  readonly additions: number;
  readonly deletions: number;
  /** Reconstructed left side of the changed regions. */
  readonly original: string;
  /** Reconstructed right side of the changed regions. */
  readonly modified: string;
  /** True when the diff carried no textual hunks (binary or metadata only). */
  readonly binary: boolean;
  /** True only when Git explicitly reported a binary patch (`Binary files ...` or `GIT binary patch`). */
  readonly binaryContent?: true;
  /** The changed regions in order, as git printed them. */
  readonly hunks: ReadonlyArray<DiffHunk>;
  readonly source?: DiffSourceRange & { readonly headerEnd: number };
}

interface HunkAccumulator {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly heading: string;
  readonly lines: DiffLine[];
  source?: { start: number; end: number };
  oldNext: number;
  newNext: number;
}

interface FileAccumulator {
  oldPath?: string;
  newPath?: string;
  oldPathNonUtf8: boolean;
  newPathNonUtf8: boolean;
  oldMode?: string;
  newMode?: string;
  fileMode?: string;
  copied: boolean;
  change: DiffFileChange;
  additions: number;
  deletions: number;
  original: string[];
  modified: string[];
  sawHunk: boolean;
  sawBinaryContent: boolean;
  sawExplicitBinary: boolean;
  sawEmptyFileIndex: boolean;
  hunks: HunkAccumulator[];
  source?: { start: number; end: number; headerEnd: number };
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;
const CONTENT_INDEX = /^index ([0-9a-f]+)\.\.([0-9a-f]+)(?:\s|$)/i;
const EMPTY_SHA1_BLOB = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391";
const EMPTY_SHA256_BLOB = "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813";

function isNullOid(oid: string): boolean {
  return /^0+$/.test(oid);
}

function isEmptyBlobOid(oid: string): boolean {
  const lower = oid.toLowerCase();
  return (
    lower.length >= 7 && (EMPTY_SHA1_BLOB.startsWith(lower) || EMPTY_SHA256_BLOB.startsWith(lower))
  );
}

function isEmptyFileIndexPair(oldOid: string, newOid: string): boolean {
  return (
    (isNullOid(oldOid) && isEmptyBlobOid(newOid)) || (isEmptyBlobOid(oldOid) && isNullOid(newOid))
  );
}

function newAccumulator(): FileAccumulator {
  return {
    oldPathNonUtf8: false,
    newPathNonUtf8: false,
    copied: false,
    change: "modified",
    additions: 0,
    deletions: 0,
    original: [],
    modified: [],
    sawHunk: false,
    sawBinaryContent: false,
    sawExplicitBinary: false,
    sawEmptyFileIndex: false,
    hunks: [],
  };
}

interface DecodedPath {
  readonly value: string;
  readonly nonUtf8: boolean;
}

const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const C_ESCAPES: Readonly<Record<string, number>> = {
  a: 0x07,
  b: 0x08,
  t: 0x09,
  n: 0x0a,
  v: 0x0b,
  f: 0x0c,
  r: 0x0d,
  '"': 0x22,
  "\\": 0x5c,
};

function unquotePath(path: string, options: { readonly trim?: boolean } = {}): DecodedPath {
  const candidate = options.trim === false ? path : path.trim();
  if (!candidate.startsWith('"') || !candidate.endsWith('"') || candidate.length < 2) {
    return { value: candidate, nonUtf8: false };
  }
  const inner = candidate.slice(1, -1);
  const bytes: number[] = [];
  let cursor = 0;
  while (cursor < inner.length) {
    const slash = inner.indexOf("\\", cursor);
    if (slash === -1) {
      for (const byte of UTF8_ENCODER.encode(inner.slice(cursor))) bytes.push(byte);
      break;
    }
    if (slash > cursor) {
      for (const byte of UTF8_ENCODER.encode(inner.slice(cursor, slash))) bytes.push(byte);
    }
    const next = inner[slash + 1];
    if (next === undefined) {
      bytes.push(0x5c);
      break;
    }
    const octal = /^[0-7]{1,3}/.exec(inner.slice(slash + 1));
    if (octal !== null) {
      bytes.push(Number.parseInt(octal[0], 8) & 0xff);
      cursor = slash + 1 + octal[0].length;
      continue;
    }
    const mapped = C_ESCAPES[next];
    if (mapped !== undefined) {
      bytes.push(mapped);
      cursor = slash + 2;
      continue;
    }
    for (const byte of UTF8_ENCODER.encode(next)) bytes.push(byte);
    cursor = slash + 2;
  }
  try {
    return { value: UTF8_DECODER.decode(new Uint8Array(bytes)), nonUtf8: false };
  } catch {
    // Keep the original escaped bytes intact instead of replacing invalid
    // bytes with U+FFFD, which could collide with a real file containing U+FFFD.
    return { value: inner, nonUtf8: true };
  }
}

function stripPrefix(path: string, options?: { readonly trim?: boolean }): DecodedPath {
  const unquoted = unquotePath(path, options);
  if (unquoted.value === "/dev/null") return unquoted;
  return { value: unquoted.value.replace(/^[abciow]\//, ""), nonUtf8: unquoted.nonUtf8 };
}

/**
 * Unified diff `---` / `+++` headers separate the path from an optional
 * timestamp with a literal tab (Git appends a trailing `\t` for unquoted paths
 * containing or ending with spaces). Strip only that delimiter so trailing
 * spaces in the filename itself stay intact.
 */
function parsePatchFileHeaderPath(raw: string): DecodedPath {
  const withoutCr = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
  const tab = withoutCr.indexOf("\t");
  const withoutDelimiter = tab === -1 ? withoutCr : withoutCr.slice(0, tab);
  return stripPrefix(withoutDelimiter, { trim: false });
}

function readQuotedEnd(text: string, start: number): number | undefined {
  if (text[start] !== '"') return undefined;
  let index = start + 1;
  while (index < text.length) {
    if (text[index] === "\\") {
      index += 2;
      continue;
    }
    if (text[index] === '"') return index + 1;
    index += 1;
  }
  return undefined;
}

function parseDiffGitHeader(
  line: string,
): { readonly oldPath: DecodedPath; readonly newPath: DecodedPath } | undefined {
  const rawRest = line.slice("diff --git ".length);
  const rest = rawRest.endsWith("\r") ? rawRest.slice(0, -1) : rawRest;
  if (rest.startsWith('"')) {
    const firstEnd = readQuotedEnd(rest, 0);
    if (firstEnd !== undefined && rest[firstEnd] === " ") {
      return {
        oldPath: stripPrefix(rest.slice(0, firstEnd), { trim: false }),
        newPath: stripPrefix(rest.slice(firstEnd + 1), { trim: false }),
      };
    }
  }
  if (rest.endsWith('"')) {
    let search = rest.indexOf(' "');
    while (search !== -1) {
      const end = readQuotedEnd(rest, search + 1);
      if (end === rest.length) {
        return {
          oldPath: stripPrefix(rest.slice(0, search), { trim: false }),
          newPath: stripPrefix(rest.slice(search + 1), { trim: false }),
        };
      }
      search = rest.indexOf(' "', search + 1);
    }
  }
  // Unquoted paths with spaces cannot be split on whitespace directly, but
  // non-renamed `diff --git a/<X> b/<X>` headers are exactly symmetric around
  // the middle space.
  if ((rest.length - 1) % 2 === 0) {
    const mid = (rest.length - 1) / 2;
    if (rest[mid] === " ") {
      const left = rest.slice(0, mid);
      const right = rest.slice(mid + 1);
      if (
        /^[abciow]\//.test(left) &&
        /^[abciow]\//.test(right) &&
        left.slice(2) === right.slice(2)
      ) {
        const path = left.slice(2);
        return {
          oldPath: { value: path, nonUtf8: false },
          newPath: { value: path, nonUtf8: false },
        };
      }
    }
  }
  const paths = /^(.+?) (\S+)$/.exec(rest);
  if (paths?.[1] !== undefined && paths[2] !== undefined) {
    return { oldPath: stripPrefix(paths[1]), newPath: stripPrefix(paths[2]) };
  }
  return undefined;
}

function finish(accumulator: FileAccumulator, index: number): ParsedDiffFile | undefined {
  const oldPath = accumulator.oldPath;
  const newPath = accumulator.newPath;
  const path = newPath !== undefined && newPath !== "/dev/null" ? newPath : oldPath;
  if (path === undefined || path === "/dev/null") return undefined;
  const renamed =
    oldPath !== undefined &&
    newPath !== undefined &&
    oldPath !== "/dev/null" &&
    newPath !== "/dev/null" &&
    oldPath !== newPath;
  const change: DiffFileChange =
    newPath === "/dev/null"
      ? "deleted"
      : oldPath === "/dev/null"
        ? "created"
        : renamed
          ? "renamed"
          : accumulator.change;
  const modeChange =
    accumulator.oldMode !== undefined &&
    accumulator.newMode !== undefined &&
    accumulator.oldMode !== accumulator.newMode
      ? { oldMode: accumulator.oldMode, newMode: accumulator.newMode }
      : undefined;
  const modeOnly =
    !accumulator.sawHunk && modeChange !== undefined && !accumulator.sawBinaryContent;
  const emptyFile =
    !accumulator.sawHunk &&
    !accumulator.sawBinaryContent &&
    (change === "created" || change === "deleted");
  const nonUtf8Path =
    newPath !== undefined && newPath !== "/dev/null"
      ? accumulator.newPathNonUtf8
      : accumulator.oldPathNonUtf8;
  const nonUtf8PreviousPath = renamed && accumulator.oldPathNonUtf8;
  return {
    id: `${String(index)}:${path}`,
    path,
    ...(renamed && oldPath !== undefined ? { previousPath: oldPath } : {}),
    ...(modeChange === undefined ? {} : { modeChange }),
    ...(accumulator.fileMode === undefined ? {} : { fileMode: accumulator.fileMode }),
    ...(modeOnly ? { modeOnly: true as const } : {}),
    ...(emptyFile ? { emptyFile: true as const } : {}),
    ...(emptyFile && accumulator.sawEmptyFileIndex ? { emptyFileIndex: true as const } : {}),
    ...(nonUtf8Path ? { nonUtf8Path: true as const } : {}),
    ...(nonUtf8PreviousPath ? { nonUtf8PreviousPath: true as const } : {}),
    ...(renamed && accumulator.copied ? { copied: true as const } : {}),
    change,
    additions: accumulator.additions,
    deletions: accumulator.deletions,
    original: accumulator.original.join("\n"),
    modified: accumulator.modified.join("\n"),
    binary: !accumulator.sawHunk,
    ...(!accumulator.sawHunk && accumulator.sawExplicitBinary
      ? { binaryContent: true as const }
      : {}),
    hunks: accumulator.hunks.map(({ oldNext: _oldNext, newNext: _newNext, ...hunk }) => hunk),
    ...(accumulator.source === undefined ? {} : { source: { ...accumulator.source } }),
  };
}

export function parseUnifiedDiff(
  diff: string,
  options: { readonly retainSource?: boolean } = {},
): ReadonlyArray<ParsedDiffFile> {
  const files: ParsedDiffFile[] = [];
  let accumulator: FileAccumulator | undefined;
  const flush = (end: number) => {
    if (accumulator === undefined) return;
    if (accumulator.source !== undefined) {
      accumulator.source.end = end;
      accumulator.source.headerEnd = Math.min(accumulator.source.headerEnd, end);
    }
    const source = accumulator.hunks.at(-1)?.source;
    if (source !== undefined) source.end = end;
    const parsed = finish(accumulator, files.length);
    if (parsed !== undefined) files.push(parsed);
    accumulator = undefined;
  };

  let offset = 0;
  for (const line of diff.split("\n")) {
    const start = offset;
    offset = Math.min(diff.length, offset + line.length + 1);
    if (line.startsWith("diff --git ")) {
      flush(start);
      accumulator = newAccumulator();
      if (options.retainSource === true)
        accumulator.source = { start, end: diff.length, headerEnd: diff.length };
      // `diff --git a/x b/y` is the only reliable path source for a file whose
      // hunks are absent, such as a binary or pure-mode change.
      const paths = parseDiffGitHeader(line);
      if (paths !== undefined) {
        accumulator.oldPath = paths.oldPath.value;
        accumulator.oldPathNonUtf8 = paths.oldPath.nonUtf8;
        accumulator.newPath = paths.newPath.value;
        accumulator.newPathNonUtf8 = paths.newPath.nonUtf8;
      }
      continue;
    }
    if (accumulator === undefined) continue;
    if (!accumulator.sawHunk && line.startsWith("rename from ")) {
      const decoded = unquotePath(line.slice("rename from ".length), { trim: false });
      accumulator.oldPath = decoded.value;
      accumulator.oldPathNonUtf8 = decoded.nonUtf8;
      accumulator.copied = false;
      accumulator.change = "renamed";
      continue;
    }
    if (!accumulator.sawHunk && line.startsWith("rename to ")) {
      const decoded = unquotePath(line.slice("rename to ".length), { trim: false });
      accumulator.newPath = decoded.value;
      accumulator.newPathNonUtf8 = decoded.nonUtf8;
      accumulator.copied = false;
      accumulator.change = "renamed";
      continue;
    }
    if (!accumulator.sawHunk && line.startsWith("copy from ")) {
      const decoded = unquotePath(line.slice("copy from ".length), { trim: false });
      accumulator.oldPath = decoded.value;
      accumulator.oldPathNonUtf8 = decoded.nonUtf8;
      accumulator.copied = true;
      accumulator.change = "renamed";
      continue;
    }
    if (!accumulator.sawHunk && line.startsWith("copy to ")) {
      const decoded = unquotePath(line.slice("copy to ".length), { trim: false });
      accumulator.newPath = decoded.value;
      accumulator.newPathNonUtf8 = decoded.nonUtf8;
      accumulator.copied = true;
      accumulator.change = "renamed";
      continue;
    }
    if (!accumulator.sawHunk && line.startsWith("old mode ")) {
      const mode = line.slice("old mode ".length).trim();
      if (mode.length > 0) accumulator.oldMode = mode;
      continue;
    }
    if (!accumulator.sawHunk && line.startsWith("new mode ")) {
      const mode = line.slice("new mode ".length).trim();
      if (mode.length > 0) accumulator.newMode = mode;
      continue;
    }
    if (!accumulator.sawHunk && line.startsWith("new file mode ")) {
      const mode = line.slice("new file mode ".length).trim();
      if (mode.length > 0) accumulator.fileMode = mode;
      accumulator.change = "created";
      continue;
    }
    if (!accumulator.sawHunk && line.startsWith("deleted file mode ")) {
      const mode = line.slice("deleted file mode ".length).trim();
      if (mode.length > 0) accumulator.fileMode = mode;
      accumulator.change = "deleted";
      continue;
    }
    if (!accumulator.sawHunk) {
      if (line.startsWith("Binary files ") || line === "GIT binary patch") {
        accumulator.sawBinaryContent = true;
        accumulator.sawExplicitBinary = true;
        continue;
      }
      const indexMatch = CONTENT_INDEX.exec(line);
      if (indexMatch?.[1] !== undefined && indexMatch[2] !== undefined) {
        if (isEmptyFileIndexPair(indexMatch[1], indexMatch[2])) {
          accumulator.sawEmptyFileIndex = true;
          continue;
        }
        if (indexMatch[1] !== indexMatch[2]) {
          accumulator.sawBinaryContent = true;
          continue;
        }
      }
    }
    if (!accumulator.sawHunk && line.startsWith("--- ")) {
      const decoded = parsePatchFileHeaderPath(line.slice(4));
      accumulator.oldPath = decoded.value;
      accumulator.oldPathNonUtf8 = decoded.nonUtf8;
      continue;
    }
    if (!accumulator.sawHunk && line.startsWith("+++ ")) {
      const decoded = parsePatchFileHeaderPath(line.slice(4));
      accumulator.newPath = decoded.value;
      accumulator.newPathNonUtf8 = decoded.nonUtf8;
      continue;
    }
    const range = HUNK.exec(line);
    if (range !== null) {
      const previous = accumulator.hunks.at(-1)?.source;
      if (previous !== undefined) previous.end = start;
      if (!accumulator.sawHunk && accumulator.source !== undefined)
        accumulator.source.headerEnd = start;
      accumulator.sawHunk = true;
      // A gap between hunks is not contiguous text; mark it so neither side
      // reads as one continuous file.
      if (accumulator.original.length > 0) accumulator.original.push("");
      if (accumulator.modified.length > 0) accumulator.modified.push("");
      const oldStart = Number(range[1]);
      const newStart = Number(range[3]);
      accumulator.hunks.push({
        oldStart,
        oldLines: range[2] === undefined ? 1 : Number(range[2]),
        newStart,
        newLines: range[4] === undefined ? 1 : Number(range[4]),
        heading: (range[5] ?? "").trim(),
        lines: [],
        oldNext: oldStart,
        newNext: newStart,
        ...(options.retainSource === true ? { source: { start, end: diff.length } } : {}),
      });
      continue;
    }
    if (!accumulator.sawHunk) continue;
    const hunk = accumulator.hunks.at(-1);
    if (line.startsWith("+")) {
      accumulator.additions += 1;
      accumulator.modified.push(line.slice(1));
      if (hunk !== undefined) {
        hunk.lines.push({ kind: "added", text: line.slice(1), newNumber: hunk.newNext });
        hunk.newNext += 1;
      }
      continue;
    }
    if (line.startsWith("-")) {
      accumulator.deletions += 1;
      accumulator.original.push(line.slice(1));
      if (hunk !== undefined) {
        hunk.lines.push({ kind: "removed", text: line.slice(1), oldNumber: hunk.oldNext });
        hunk.oldNext += 1;
      }
      continue;
    }
    if (line.startsWith(" ")) {
      accumulator.original.push(line.slice(1));
      accumulator.modified.push(line.slice(1));
      if (hunk !== undefined) {
        hunk.lines.push({
          kind: "context",
          text: line.slice(1),
          oldNumber: hunk.oldNext,
          newNumber: hunk.newNext,
        });
        hunk.oldNext += 1;
        hunk.newNext += 1;
      }
      continue;
    }
    if (line.trimEnd() === "\\ No newline at end of file") {
      if (hunk !== undefined) {
        const last = hunk.lines.at(-1);
        if (last !== undefined) {
          hunk.lines[hunk.lines.length - 1] = { ...last, noNewlineAtEndOfFile: true };
        }
      }
      continue;
    }
    // Any trailing blank line carries no content.
  }
  flush(diff.length);
  return files;
}

/** Real source coordinates for the reconstructed compared regions, in model-row order. */
export function diffSourceLines(
  file: ParsedDiffFile,
  side: "original" | "modified",
): ReadonlyArray<{ readonly line: number; readonly text: string }> {
  return file.hunks.flatMap((hunk) =>
    hunk.lines.flatMap((line) => {
      const number = side === "original" ? line.oldNumber : line.newNumber;
      return number === undefined ? [] : [{ line: number, text: line.text }];
    }),
  );
}

/** The unchanged lines a comparison leaves out, by the empty model row that stands for them. */
export function diffModelGaps(
  file: ParsedDiffFile,
  side: "original" | "modified",
): ReadonlyArray<{ readonly row: number; readonly unchanged: number }> {
  const gaps: Array<{ readonly row: number; readonly unchanged: number }> = [];
  let rows = 0;
  let previousEnd = 1;
  for (const hunk of file.hunks) {
    if (rows > 0) {
      rows++;
      const unchanged = hunk.oldStart - previousEnd;
      if (unchanged > 0) gaps.push({ row: rows, unchanged });
    }
    rows += hunk.lines.filter(
      (line) => (side === "original" ? line.oldNumber : line.newNumber) !== undefined,
    ).length;
    previousEnd = hunk.oldStart + hunk.oldLines;
  }
  return gaps;
}

/**
 * The source line behind each reconstructed model row, indexed by row. The
 * parser writes one empty gap row between hunks on a side that already has
 * rows, so a selection on that gap names no source line and a selection after
 * it must not shift onto the next line.
 */
export function diffModelRowSources(
  file: ParsedDiffFile,
  side: "original" | "modified",
): ReadonlyArray<{ readonly line: number; readonly text: string } | undefined> {
  const rows: Array<{ readonly line: number; readonly text: string } | undefined> = [];
  for (const hunk of file.hunks) {
    if (rows.length > 0) rows.push(undefined);
    for (const line of hunk.lines) {
      const number = side === "original" ? line.oldNumber : line.newNumber;
      if (number !== undefined) rows.push({ line: number, text: line.text });
    }
  }
  return rows;
}
