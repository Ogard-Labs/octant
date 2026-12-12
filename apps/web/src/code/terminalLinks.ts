import type { CitedFile } from "../markdown/citedFile";

/** What a stretch of terminal output links to. */
export type TerminalLinkTarget =
  | { readonly kind: "url"; readonly url: string }
  | { readonly kind: "path"; readonly file: CitedFile };

/** A link found in one logical line, by its position in that line's text. */
export interface TerminalTextLink {
  readonly start: number;
  readonly end: number;
  readonly target: TerminalLinkTarget;
}

const MAX_PATH_LENGTH = 4_096;
const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/giu;
/**
 * A path as programs print one: a run of path characters with at least one
 * slash or a line suffix, then an optional `:line`, `:line:column` or
 * `(line,column)`. A Python traceback's `"path", line N` is matched apart.
 * A path never starts just after a colon or a backslash, so a Windows path
 * (`C:\x\y.ts`, `C:/x/y.ts`) stays text rather than opening the wrong file
 * as `/x/y.ts` or `y.ts`; nothing here resolves a drive letter.
 */
const PATH_PATTERN =
  /(?<![\w/.~:\\-])((?:~|\.{1,2})?\/?[\w.@+~-]+(?:\/[\w.@+~-]+)*)(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s?(\d+))?\))?/gu;
const QUOTED_LINE_PATTERN = /"([^"\s]+)", line (\d+)/gu;
/** A drive letter or a backslash: a Windows path, which stays text. */
const WINDOWS_PATH = /^[A-Za-z]:|\\/u;
const FILE_EXTENSION = /\.[A-Za-z0-9_-]{1,12}$/u;
const TRAILING_PUNCTUATION = /[.,;:!?'"]+$/u;
const CLOSERS: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{", ">": "<" };

/**
 * The links in one logical line of output (wrapped rows joined): http and
 * https URLs, and file paths with an optional line and column. A URL loses
 * trailing punctuation and any closing bracket it did not open, so a full stop
 * or a wrapping parenthesis after it is not part of the address. A path needs
 * a folder, an absolute or home start, or a line suffix, and a name with no
 * extension needs the line suffix; otherwise "and/or" or a bare "index.ts" in
 * prose would read as files.
 */
export function findTerminalLinks(line: string): ReadonlyArray<TerminalTextLink> {
  // Kept in order and never overlapping, so where a new link would go, and
  // whether it overlaps one already found, is a binary search rather than a
  // pass over every link: a line of many paths stays linear.
  const links: Array<TerminalTextLink> = [];
  const add = (link: TerminalTextLink) => {
    let low = 0;
    let high = links.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((links[middle]?.end ?? 0) <= link.start) low = middle + 1;
      else high = middle;
    }
    const next = links[low];
    if (next !== undefined && next.start < link.end) return;
    links.splice(low, 0, link);
  };
  for (const match of line.matchAll(URL_PATTERN)) {
    const url = trimUrl(match[0]);
    if (url.length <= "https://".length) continue;
    add({ start: match.index, end: match.index + url.length, target: { kind: "url", url } });
  }
  for (const match of line.matchAll(QUOTED_LINE_PATTERN)) {
    const path = match[1] ?? "";
    if (WINDOWS_PATH.test(path)) continue;
    const file = citedPath(path, Number(match[2]), undefined, true);
    if (file === undefined) continue;
    add({
      start: match.index + 1,
      end: match.index + match[0].length,
      target: { kind: "path", file },
    });
  }
  for (const match of line.matchAll(PATH_PATTERN)) {
    let path = match[1] ?? "";
    const lineText = match[2] ?? match[4];
    const columnText = match[3] ?? match[5];
    let end = match.index + match[0].length;
    if (lineText === undefined) {
      // A sentence's full stop or a trailing colon is prose, not the path.
      const trimmed = path.replace(TRAILING_PUNCTUATION, "");
      end -= path.length - trimmed.length;
      path = trimmed;
    }
    const file = citedPath(
      path,
      lineText === undefined ? undefined : Number(lineText),
      columnText === undefined ? undefined : Number(columnText),
      lineText !== undefined,
    );
    if (file === undefined) continue;
    add({ start: match.index, end, target: { kind: "path", file } });
  }
  return links;
}

/**
 * Where an OSC 8 hyperlink may lead: an http or https address, or a file on
 * this computer. Any other target (`javascript:`, `data:`, an app's own scheme,
 * a file on another host) is not a link at all, since the text that names it
 * came from whatever program printed it. `hostname` is the terminal's own
 * computer's network name; undefined for a login on a server, where no `file:`
 * target names a file here.
 */
export function osc8LinkTarget(
  uri: string,
  hostname: string | undefined,
): TerminalLinkTarget | undefined {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return undefined;
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    return { kind: "url", url: parsed.href };
  }
  if (parsed.protocol !== "file:" || hostname === undefined) return undefined;
  const host = parsed.hostname.toLowerCase();
  if (host !== "" && host !== "localhost" && host !== hostname.toLowerCase()) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return undefined;
  }
  // A drive letter (`file:///C:/x/y.ts`) stays text, as a printed one does.
  if (/^\/[A-Za-z]:/u.test(path)) return undefined;
  const file = citedPath(path, undefined, undefined, true);
  return file === undefined ? undefined : { kind: "path", file };
}

function trimUrl(candidate: string): string {
  let url = candidate;
  for (;;) {
    const trimmed = url.replace(TRAILING_PUNCTUATION, "");
    const last = trimmed.at(-1);
    const opener = last === undefined ? undefined : CLOSERS[last];
    if (
      opener !== undefined &&
      count(trimmed, opener) < count(trimmed, last ?? "") // an unmatched closer
    ) {
      url = trimmed.slice(0, -1);
      continue;
    }
    if (trimmed === url) return url;
    url = trimmed;
  }
}

function count(text: string, character: string): number {
  let total = 0;
  for (const each of text) if (each === character) total += 1;
  return total;
}

function citedPath(
  path: string,
  line: number | undefined,
  column: number | undefined,
  suffixed: boolean,
): CitedFile | undefined {
  if (path === "" || path.length > MAX_PATH_LENGTH || path.endsWith("/")) return undefined;
  const lastSegment = path.slice(path.lastIndexOf("/") + 1);
  if (lastSegment === "" || lastSegment === "." || lastSegment === "..") return undefined;
  const rooted = path.startsWith("/") || path.startsWith("~/");
  const foldered = path.includes("/");
  if (!rooted) {
    if (!FILE_EXTENSION.test(lastSegment)) {
      // `Makefile:12` and `scripts/release:30` name a file by its line; a
      // bare word, or "run/stop" with no line, does not.
      if (!suffixed) return undefined;
      if (!foldered && !/^[A-Z]/u.test(lastSegment)) return undefined;
    } else if (!foldered && !suffixed) {
      return undefined;
    }
    // A version or a number ("1.2.3", "v2.0") is not a file.
    if (/^[\d.]+$/u.test(lastSegment.replace(FILE_EXTENSION, ""))) return undefined;
  }
  return {
    path,
    ...(line === undefined || line < 1 ? {} : { line }),
    ...(column === undefined || column < 1 || line === undefined ? {} : { column }),
  };
}

/** A cell of the terminal's grid, counted from 0 within the logical line. */
export interface TerminalCellPosition {
  readonly row: number;
  readonly column: number;
}

/**
 * One logical line from the rows it wraps across, each row given as its cells'
 * characters (an empty string for the second half of a wide character). The
 * text is what links are found in; `cellOf` turns a position in that text back
 * into the cell it was drawn in, so a link that wraps underlines on both rows.
 */
export function logicalLine(rows: ReadonlyArray<ReadonlyArray<string>>): {
  readonly text: string;
  readonly cellOf: (index: number) => TerminalCellPosition;
} {
  let text = "";
  const cells: Array<TerminalCellPosition> = [];
  rows.forEach((row, rowIndex) => {
    row.forEach((characters, column) => {
      if (characters === "") return;
      for (let unit = 0; unit < characters.length; unit += 1) {
        cells.push({ row: rowIndex, column });
      }
      text += characters;
    });
  });
  const last = cells.at(-1) ?? { row: 0, column: 0 };
  return {
    text,
    cellOf: (index) => cells[index] ?? { row: last.row, column: last.column + 1 },
  };
}
