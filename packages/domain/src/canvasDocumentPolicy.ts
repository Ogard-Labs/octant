import {
  canvasTableRowCells,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasDocumentSetup,
  type CanvasFigure,
  type CanvasFigureNumbering,
  type CanvasPageSetup,
} from "@octant/contracts/canvas";
import {
  CANVAS_FILE_REFERENCE_HREF,
  CANVAS_FILE_REFERENCE_MAX_PATH,
  CANVAS_INLINE_REFERENCE_HREF,
} from "@octant/contracts/canvas-inline-reference";
import {
  canvasReadingOrder,
  type CanvasPlacedReadingItem,
  type CanvasReadingItem,
} from "./canvasDashboardLayout";

// What makes a Canvas read and print as a finished document: its figures and
// tables numbered in reading order, text that refers to them by number,
// footnotes gathered at the end, a contents list, the checks an agent fixes
// before it hands the document over, and the page a printer draws. Every
// surface (the window, Present, the share viewer, the public link, and every
// export) asks these functions, so a figure is "Figure 2" everywhere at once.

/** The fragment text uses to name a block: `#block-<blockId>`. */
export const CANVAS_BLOCK_FRAGMENT_PREFIX = "#block-";
/** The fragment a footnote reference points at: `#footnote-<n>`. */
export const CANVAS_FOOTNOTE_FRAGMENT_PREFIX = "#footnote-";

/** The id a block's drawn section carries, so `#block-<id>` scrolls to it. */
export function canvasBlockAnchorId(blockId: string): string {
  return `block-${blockId}`;
}

/** The id a footnote carries at the end of the document. */
export function canvasFootnoteAnchorId(number: number): string {
  return `footnote-${String(number)}`;
}

/**
 * The document's blocks in the order a reader meets them: a dashboard and the
 * blocks it places, a tabs or columns group and its panes in order, a deck's
 * slides, a flow's screens, then the next block. Numbering and the contents
 * follow this order, so a figure placed in a pane is numbered where it reads.
 */
export function canvasDocumentReadingBlocks(
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasBlock> {
  const out: CanvasBlock[] = [];
  const visit = (
    item: CanvasReadingItem<CanvasBlock> | CanvasPlacedReadingItem<CanvasBlock>,
  ): void => {
    switch (item.kind) {
      case "block":
        out.push(item.block);
        return;
      case "dashboard":
        out.push(item.dashboard);
        for (const cell of item.cells) out.push(cell.block);
        return;
      case "flow":
        out.push(item.flow);
        out.push(...item.screens);
        return;
      case "deck":
        out.push(item.deck);
        out.push(...item.slides);
        return;
      case "group":
        out.push(item.group);
        for (const section of item.sections) for (const child of section) visit(child);
        return;
    }
  };
  for (const item of canvasReadingOrder(blocks)) visit(item);
  return out;
}

/** The figure a block declares, if it may declare one. */
export function canvasBlockFigure(block: CanvasBlock): CanvasFigure | undefined {
  return "figure" in block ? block.figure : undefined;
}

export interface CanvasFigureNumber {
  readonly blockId: string;
  readonly numbering: CanvasFigureNumbering;
  readonly number: number;
  /** "Figure 2" or "Table 1". */
  readonly label: string;
  readonly caption: string;
}

/**
 * Every numbered block's number, by block id. Figures and tables are counted
 * apart, in reading order; a table is a Table unless it says otherwise, and
 * every other block is a Figure.
 */
export function canvasFigureNumbers(
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyMap<string, CanvasFigureNumber> {
  const numbers = new Map<string, CanvasFigureNumber>();
  const counts: Record<CanvasFigureNumbering, number> = { figure: 0, table: 0 };
  for (const block of canvasDocumentReadingBlocks(blocks)) {
    const figure = canvasBlockFigure(block);
    if (figure === undefined) continue;
    const numbering: CanvasFigureNumbering =
      figure.numbering ?? (block.kind === "table" ? "table" : "figure");
    counts[numbering] += 1;
    const number = counts[numbering];
    numbers.set(String(block.blockId), {
      blockId: String(block.blockId),
      numbering,
      number,
      label: `${numbering === "table" ? "Table" : "Figure"} ${String(number)}`,
      caption: figure.caption,
    });
  }
  return numbers;
}

/** The kinds whose text is Markdown that may refer to blocks and hold footnotes. */
export function canvasBlockProse(block: CanvasBlock): string | undefined {
  if (block.kind === "rich-text" || block.kind === "callout") return block.text;
  return undefined;
}

/**
 * The text with fenced code and code spans blanked to spaces, keeping every
 * offset, so a link or a footnote written inside code is never read as one.
 */
function maskCode(text: string): string {
  const lines = text.split("\n");
  let fence: string | undefined;
  const masked = lines.map((line) => {
    const opener = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === undefined && opener !== undefined) {
      fence = opener;
      return " ".repeat(line.length);
    }
    if (fence !== undefined) {
      if (opener !== undefined && opener[0] === fence[0] && opener.length >= fence.length) {
        fence = undefined;
      }
      return " ".repeat(line.length);
    }
    return maskCodeSpans(line);
  });
  return masked.join("\n");
}

/**
 * A line with its code spans blanked to spaces. A run of backticks opens a
 * span that the next run of the same length closes, and a run with no such
 * partner is text. The runs are found in one pass and each length keeps a
 * pointer that only moves forward, so a line of backticks costs its length.
 */
function maskCodeSpans(line: string): string {
  const runs: { readonly start: number; readonly end: number }[] = [];
  for (let at = line.indexOf("`"); at !== -1;) {
    let end = at + 1;
    while (line.charCodeAt(end) === 96) end += 1;
    runs.push({ start: at, end });
    at = line.indexOf("`", end);
  }
  if (runs.length < 2) return line;
  // For each length, the runs that have it, in order, and how far its pointer has come.
  const byLength = new Map<number, { readonly runs: number[]; next: number }>();
  for (const [index, run] of runs.entries()) {
    const length = run.end - run.start;
    const same = byLength.get(length);
    if (same === undefined) byLength.set(length, { runs: [index], next: 0 });
    else same.runs.push(index);
  }
  let masked = "";
  let cursor = 0;
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index];
    if (run === undefined) break;
    const same = byLength.get(run.end - run.start);
    if (same === undefined) continue;
    while ((same.runs[same.next] ?? Number.POSITIVE_INFINITY) <= index) same.next += 1;
    const closer = same.runs[same.next];
    const close = closer === undefined ? undefined : runs[closer];
    if (closer === undefined || close === undefined) continue;
    masked += line.slice(cursor, run.start) + " ".repeat(close.end - run.start);
    cursor = close.end;
    index = closer;
  }
  return masked + line.slice(cursor);
}

// A link's text holds no bracket, as Markdown reads it: in `[a [b](#block-x)`
// the link is `[b]`. That also keeps the scan linear, since a run of `[`
// never sends it back over text it has read.
const CROSS_REFERENCE =
  /\[([^[\]\n]*)\]\(#block-([A-Za-z0-9][A-Za-z0-9._:-]{0,127})(?:\s+"[^"\n]*")?\)/g;

export interface CanvasCrossReference {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly blockId: string;
}

/** The links in Markdown text that name a block of the document, outside code. */
export function canvasCrossReferences(text: string): ReadonlyArray<CanvasCrossReference> {
  const masked = maskCode(text);
  const found: CanvasCrossReference[] = [];
  for (const match of masked.matchAll(CROSS_REFERENCE)) {
    const start = match.index;
    found.push({
      start,
      end: start + match[0].length,
      text: match[1] ?? "",
      blockId: match[2] ?? "",
    });
  }
  return found;
}

/**
 * The text with each reference to a numbered block written as its number
 * ("Figure 2"), still linked to the block. A reference to an unnumbered block
 * keeps its own words; `render` lets a surface write the link its own way.
 */
export function canvasResolveCrossReferences(
  text: string,
  figures: ReadonlyMap<string, CanvasFigureNumber>,
  render: (label: string, blockId: string) => string = (label, blockId) =>
    `[${label}](${CANVAS_BLOCK_FRAGMENT_PREFIX}${blockId})`,
): string {
  const references = canvasCrossReferences(text);
  if (references.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const reference of references) {
    out += text.slice(cursor, reference.start);
    const figure = figures.get(reference.blockId);
    const label = figure?.label ?? reference.text;
    out += render(label, reference.blockId);
    cursor = reference.end;
  }
  return out + text.slice(cursor);
}

/** The block ids text refers to that the document does not hold. */
export function canvasUnknownCrossReferences(
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<{ readonly blockId: string; readonly target: string }> {
  const ids = new Set(blocks.map((block) => String(block.blockId)));
  const unknown: Array<{ readonly blockId: string; readonly target: string }> = [];
  for (const block of blocks) {
    const prose = canvasBlockProse(block);
    if (prose === undefined) continue;
    for (const reference of canvasCrossReferences(prose)) {
      if (!ids.has(reference.blockId)) {
        unknown.push({ blockId: String(block.blockId), target: reference.blockId });
      }
    }
  }
  return unknown;
}

// ── Inline references ──────────────────────────────────────────────────────

/**
 * A Canvas, a thread, or a file of the Canvas's own Project that text names
 * inline. A file is named by its path relative to the Project's folder.
 */
export type CanvasInlineReference =
  | { readonly kind: "canvas" | "thread"; readonly id: string }
  | { readonly kind: "file"; readonly path: string };

/** What an `octant:` link names, or `undefined` when it takes none of the forms. */
export function canvasInlineReference(href: string): CanvasInlineReference | undefined {
  const match = CANVAS_INLINE_REFERENCE_HREF.exec(href);
  if (match !== null) {
    return { kind: match[1] === "thread" ? "thread" : "canvas", id: match[2] ?? "" };
  }
  const file = CANVAS_FILE_REFERENCE_HREF.exec(href);
  if (file === null) return undefined;
  const path = canvasFileReferencePath(file[1] ?? "");
  return path === undefined ? undefined : { kind: "file", path };
}

/**
 * The Project-relative path a file reference's address writes, or `undefined`
 * when a segment decodes to nothing, to `.` or `..`, or to a separator or a
 * control character, or the path runs past its bound. The path never climbs
 * out of the folder it is read in; the host still confines what it opens.
 */
function canvasFileReferencePath(encoded: string): string | undefined {
  const segments: string[] = [];
  for (const part of encoded.split("/")) {
    let segment: string;
    try {
      segment = decodeURIComponent(part);
    } catch {
      return undefined;
    }
    if (segment === "" || segment === "." || segment === "..") return undefined;
    if ([...segment].some(isSeparatorOrControl)) return undefined;
    segments.push(segment);
  }
  const path = segments.join("/");
  return path.length > CANVAS_FILE_REFERENCE_MAX_PATH ? undefined : path;
}

const isSeparatorOrControl = (char: string): boolean => {
  const code = char.codePointAt(0) ?? 0;
  return char === "/" || char === "\\" || code < 0x20 || code === 0x7f;
};

/** A path segment as a file reference writes it: nothing but unreserved characters and escapes. */
const encodeFileSegment = (segment: string): string =>
  encodeURIComponent(segment).replace(
    /[!'()*]/gu,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** The `octant:` address that names a Canvas, a thread, or a Project file. */
export function canvasInlineReferenceHref(reference: CanvasInlineReference): string {
  if (reference.kind === "file") {
    return `octant:file/${reference.path.split("/").map(encodeFileSegment).join("/")}`;
  }
  return `octant:${reference.kind}/${reference.id}`;
}

/** A Project file's name as a reference to it reads: the last segment of its path. */
export function canvasFileReferenceName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** An inline link to an `octant:` address, where it sits in the text. */
interface OctantLink {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly href: string;
}

const isSpace = (char: string | undefined): boolean => char !== undefined && /\s/u.test(char);

/**
 * Every inline link to an `octant:` address in text, `[name](octant:…)` with
 * a title or none, left to right and none inside another. The text is read in
 * one pass: a name runs from the last `[` to the next `]` on its line, and an
 * address runs to a space or a `)`. A link that opens inside an address ends
 * where that address ends, so the address is read once for every link in it,
 * and when no `)` closes it, each of them is refused at once; many links cost
 * the text's length.
 */
function* octantLinks(text: string): Generator<OctantLink> {
  let open = -1;
  /** The last address read: where its text began and where it ended. */
  let readFrom = -1;
  let readTo = -1;
  /** Where the last address that closed no link ended. */
  let refused = -1;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (char === "[") {
      open = at;
      continue;
    }
    if (char === "\n") open = -1;
    if (char !== "]") continue;
    const start = open;
    open = -1;
    if (start === -1 || text[at + 1] !== "(") continue;
    let cursor = at + 2;
    while (isSpace(text[cursor])) cursor += 1;
    if (text.slice(cursor, cursor + 7).toLowerCase() !== "octant:") continue;
    const hrefStart = cursor;
    cursor += 7;
    if (cursor < readFrom || cursor > readTo) {
      readFrom = cursor;
      readTo = cursor;
      while (readTo < text.length && text[readTo] !== ")" && !isSpace(text[readTo])) readTo += 1;
    }
    const hrefEnd = readTo;
    if (hrefEnd === refused) continue;
    cursor = hrefEnd;
    while (isSpace(text[cursor])) cursor += 1;
    if (text[cursor] === '"' && cursor > hrefEnd) {
      let close = cursor + 1;
      while (close < text.length && text[close] !== '"' && text[close] !== "\n") close += 1;
      if (text[close] === '"') {
        let after = close + 1;
        while (isSpace(text[after])) after += 1;
        if (text[after] === ")") cursor = after;
      }
    }
    if (text[cursor] !== ")") {
      refused = hrefEnd;
      continue;
    }
    yield {
      start,
      end: cursor + 1,
      label: text.slice(start + 1, at),
      href: text.slice(hrefStart, hrefEnd),
    };
    at = cursor;
  }
}

// Every place Markdown reads a link's address: an inline link, an angle
// autolink, and a reference definition.
const OCTANT_ADDRESS = /(?:\]\(\s*<?|<|^ {0,3}\[(?!\^)[^\]\n]+\]:\s*<?)octant:/gimu;

/**
 * The text with each inline link to a Canvas, a thread or a Project file
 * written as its name alone, as a share and every export carry it: what it
 * names is the host's to check, and a reader elsewhere may open none of it. A
 * file's path stays behind with the link. A link whose address `keeps` names
 * stays as it is.
 */
export function canvasPlainInlineReferences(
  text: string,
  keeps: (href: string) => boolean = () => false,
): string {
  if (!/octant:/iu.test(text)) return text;
  const masked = maskCode(text);
  let out = "";
  let cursor = 0;
  for (const link of octantLinks(masked)) {
    if (canvasInlineReference(link.href) === undefined || keeps(link.href)) continue;
    out +=
      text.slice(cursor, link.start) +
      text.slice(link.start + 1, link.start + 1 + link.label.length);
    cursor = link.end;
  }
  return out + text.slice(cursor);
}

/**
 * The `octant:` addresses text writes, outside code, that are not an inline
 * link to a Canvas or a thread in the form `[name](octant:canvas/<id>)`, or to
 * a Project file in a block `admitsFiles` lets name one: an autolink, a
 * reference definition, or an address naming anything else.
 */
export function canvasMalformedInlineReferences(
  blocks: ReadonlyArray<CanvasBlock>,
  admitsFiles: (blockId: string) => boolean = () => false,
): ReadonlyArray<{ readonly blockId: string; readonly href: string }> {
  const malformed: Array<{ readonly blockId: string; readonly href: string }> = [];
  for (const block of blocks) {
    const prose = canvasBlockProse(block);
    if (prose === undefined || !/octant:/iu.test(prose)) continue;
    const code = maskCode(prose);
    // Each well-formed link is blanked in one pass, so many links cost the text's length.
    let masked = "";
    let cursor = 0;
    for (const link of octantLinks(code)) {
      const reference = canvasInlineReference(link.href);
      if (
        reference === undefined ||
        (reference.kind === "file" && !admitsFiles(String(block.blockId)))
      ) {
        malformed.push({ blockId: String(block.blockId), href: link.href });
        continue;
      }
      masked += code.slice(cursor, link.start) + " ".repeat(link.end - link.start);
      cursor = link.end;
    }
    masked += code.slice(cursor);
    const seen = new Set(
      malformed
        .filter((entry) => entry.blockId === String(block.blockId))
        .map((entry) => entry.href),
    );
    // Each address is read once: the search goes on after it, so an address
    // that holds another is not read again from inside.
    const address = /octant:[^\s)>]*/iuy;
    const found = new RegExp(OCTANT_ADDRESS.source, OCTANT_ADDRESS.flags);
    for (let match = found.exec(masked); match !== null; match = found.exec(masked)) {
      address.lastIndex = match.index + match[0].length - "octant:".length;
      const href = address.exec(masked)?.[0] ?? "octant:";
      found.lastIndex = Math.max(found.lastIndex, address.lastIndex);
      if (seen.has(href)) continue;
      seen.add(href);
      malformed.push({ blockId: String(block.blockId), href });
    }
  }
  return malformed;
}

// ── Footnotes ──────────────────────────────────────────────────────────────

/**
 * The most footnotes a document holds, and the longest a note reads as plain
 * text. The write policy and the share hold notes to the same numbers, so a
 * document the host admits is one it can share; the share contract keeps its
 * own copy of them, and a test holds the two equal.
 */
export const CANVAS_DOCUMENT_MAX_FOOTNOTES = 512;
export const CANVAS_DOCUMENT_MAX_FOOTNOTE_LENGTH = 4_000;

const FOOTNOTE_DEFINITION = /^ {0,3}\[\^([^\]\s]{1,64})\]:[ \t]?(.*)$/;
const FOOTNOTE_REFERENCE = /\[\^([^\]\s]{1,64})\](?!:)/g;

export interface CanvasFootnote {
  /** Numbered from 1 across the whole document, in the order text cites them. */
  readonly number: number;
  /** The block whose text holds it. */
  readonly blockId: string;
  readonly label: string;
  /** The note's Markdown, its continuation lines joined. */
  readonly text: string;
}

export interface CanvasDocumentFootnotes {
  readonly notes: ReadonlyArray<CanvasFootnote>;
  /** Each prose block's note numbers, by the label its text uses. */
  readonly numbers: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** References whose block defines no such note, which stay as written. */
  readonly missing: ReadonlyArray<{ readonly blockId: string; readonly label: string }>;
}

interface SplitFootnotes {
  readonly body: string;
  readonly definitions: ReadonlyMap<string, string>;
}

/**
 * A prose block's text without its footnote definitions, and the definitions
 * by label. A definition is its line and the indented lines under it, as
 * GitHub writes them; the first definition of a label wins.
 */
export function canvasSplitFootnotes(text: string): SplitFootnotes {
  const masked = maskCode(text).split("\n");
  const lines = text.split("\n");
  const kept: string[] = [];
  const definitions = new Map<string, string>();
  let current: { label: string; parts: string[] } | undefined;
  const close = () => {
    if (current !== undefined && !definitions.has(current.label)) {
      definitions.set(current.label, current.parts.join("\n").trim());
    }
    current = undefined;
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const definition = FOOTNOTE_DEFINITION.exec(masked[index] ?? "");
    if (definition !== null) {
      close();
      current = { label: definition[1] ?? "", parts: [FOOTNOTE_DEFINITION.exec(line)?.[2] ?? ""] };
      continue;
    }
    if (current !== undefined && line.trim() !== "" && /^(\t| {2,})/.test(line)) {
      current.parts.push(line.trim());
      continue;
    }
    close();
    kept.push(line);
  }
  close();
  return {
    body: kept
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trimEnd(),
    definitions,
  };
}

/**
 * The document's footnotes, numbered across every prose block in reading
 * order by first citation. A note no text cites is still listed, after the
 * cited ones, so nothing the author wrote disappears.
 */
export function canvasDocumentFootnotes(
  blocks: ReadonlyArray<CanvasBlock>,
): CanvasDocumentFootnotes {
  const notes: CanvasFootnote[] = [];
  const numbers = new Map<string, Map<string, number>>();
  const missing: Array<{ readonly blockId: string; readonly label: string }> = [];
  const uncited: Array<{ blockId: string; label: string; text: string }> = [];
  for (const block of canvasDocumentReadingBlocks(blocks)) {
    const prose = canvasBlockProse(block);
    if (prose === undefined || !prose.includes("[^")) continue;
    const blockId = String(block.blockId);
    const split = canvasSplitFootnotes(prose);
    const own = new Map<string, number>();
    for (const match of maskCode(split.body).matchAll(FOOTNOTE_REFERENCE)) {
      const label = match[1] ?? "";
      if (own.has(label)) continue;
      const text = split.definitions.get(label);
      if (text === undefined) {
        missing.push({ blockId, label });
        continue;
      }
      const number = notes.length + 1;
      own.set(label, number);
      notes.push({ number, blockId, label, text });
    }
    for (const [label, text] of split.definitions) {
      if (!own.has(label)) uncited.push({ blockId, label, text });
    }
    numbers.set(blockId, own);
  }
  for (const note of uncited) {
    const number = notes.length + 1;
    const own = numbers.get(note.blockId) ?? new Map<string, number>();
    own.set(note.label, number);
    numbers.set(note.blockId, own);
    notes.push({ number, blockId: note.blockId, label: note.label, text: note.text });
  }
  return { notes, numbers, missing };
}

/**
 * A prose block's text as a surface draws it: its footnote definitions taken
 * out (they are drawn at the end of the document) and each reference written
 * by `render`, which receives the note's number. A reference with no note
 * stays as written.
 */
export function canvasRenderFootnoteReferences(
  text: string,
  numbers: ReadonlyMap<string, number> | undefined,
  render: (number: number) => string,
): string {
  if (!text.includes("[^")) return text;
  const split = canvasSplitFootnotes(text);
  const masked = maskCode(split.body);
  let out = "";
  let cursor = 0;
  for (const match of masked.matchAll(FOOTNOTE_REFERENCE)) {
    const number = numbers?.get(match[1] ?? "");
    if (number === undefined) continue;
    out += split.body.slice(cursor, match.index) + render(number);
    cursor = match.index + match[0].length;
  }
  return out + split.body.slice(cursor);
}

// ── The prose a surface draws ─────────────────────────────────────────────

export interface CanvasDocumentProse {
  readonly figures: ReadonlyMap<string, CanvasFigureNumber>;
  readonly footnotes: CanvasDocumentFootnotes;
}

/** What every prose block of a document needs to be drawn: its numbers and notes. */
export function canvasDocumentProse(blocks: ReadonlyArray<CanvasBlock>): CanvasDocumentProse {
  return { figures: canvasFigureNumbers(blocks), footnotes: canvasDocumentFootnotes(blocks) };
}

/**
 * A prose block's Markdown with its references and footnote calls resolved
 * for a surface that draws Markdown: a reference reads "Figure 2" and links
 * to `#block-<id>`, and a footnote call is a link `[n](#footnote-n)` the
 * surface may raise.
 */
export function canvasResolvedProse(
  blockId: string,
  text: string,
  prose: CanvasDocumentProse,
): string {
  const withNotes = canvasRenderFootnoteReferences(
    text,
    prose.footnotes.numbers.get(blockId),
    (number) => `[${String(number)}](${CANVAS_FOOTNOTE_FRAGMENT_PREFIX}${String(number)})`,
  );
  return canvasResolveCrossReferences(withNotes, prose.figures);
}

/**
 * A prose block's text as plain reading for a surface that does not draw
 * Markdown links: a reference is its number or its words, a footnote call is
 * `[n]`, and a Canvas or a thread named inline is its name.
 */
export function canvasPlainProse(
  blockId: string,
  text: string,
  prose: CanvasDocumentProse,
): string {
  const withNotes = canvasRenderFootnoteReferences(
    text,
    prose.footnotes.numbers.get(blockId),
    (number) => `[${String(number)}]`,
  );
  return canvasPlainInlineReferences(
    canvasResolveCrossReferences(withNotes, prose.figures, (label) => label),
  );
}

/**
 * A caption's or a note's text as plain reading: a reference is its number or
 * its words, and a Canvas or a thread named inline is its name.
 */
export function canvasPlainReading(text: string, prose: CanvasDocumentProse): string {
  return canvasPlainInlineReferences(
    canvasResolveCrossReferences(text, prose.figures, (label) => label),
  );
}

// ── Contents ───────────────────────────────────────────────────────────────

export interface CanvasOutlineEntry {
  readonly blockId: string;
  readonly level: number;
  readonly text: string;
}

/** The document's headings in reading order, for its contents list and outline. */
export function canvasDocumentOutline(
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasOutlineEntry> {
  const entries: CanvasOutlineEntry[] = [];
  for (const block of canvasDocumentReadingBlocks(blocks)) {
    if (block.kind !== "heading") continue;
    entries.push({ blockId: String(block.blockId), level: block.level, text: block.text });
  }
  return entries;
}

// ── Checks ─────────────────────────────────────────────────────────────────

/** A paragraph past this many words asks to be split. */
export const CANVAS_DOCUMENT_PARAGRAPH_WORD_BUDGET = 150;
/**
 * The column a printed page holds, in CSS pixels, for a document with no page
 * setup: A4 inside the export's own narrow margins.
 */
export const CANVAS_DOCUMENT_PAGE_WIDTH_PX = 700;
const TABLE_CHARACTER_PX = 7;
const TABLE_CELL_PADDING_PX = 24;
const TABLE_COLUMN_MAX_CHARACTERS = 40;

export type CanvasDocumentCheck =
  | {
      readonly kind: "heading-level-skipped";
      readonly blockId: string;
      readonly level: number;
      readonly previousLevel: number;
    }
  | {
      readonly kind: "paragraph-too-long";
      readonly blockId: string;
      readonly words: number;
      readonly budget: number;
    }
  | {
      readonly kind: "table-too-wide";
      readonly blockId: string;
      readonly columns: number;
      readonly widthPx: number;
      readonly pageWidthPx: number;
    }
  | {
      readonly kind: "image-without-alt";
      readonly blockId: string;
      readonly detail: string;
    }
  | {
      readonly kind: "footnote-missing";
      readonly blockId: string;
      readonly label: string;
    };

const GENERIC_ALT = /^(image|picture|photo|screenshot|img|figure|graphic|chart)\.?$/i;
const FILE_NAME_ALT = /\.(png|jpe?g|gif|webp|svg|avif|heic)$/i;

function paragraphsOf(text: string): ReadonlyArray<string> {
  const masked = maskCode(text);
  return masked
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(
      (part) =>
        part.length > 0 &&
        !/^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\|)/.test(part) &&
        !/^\[\^[^\]]+\]:/.test(part),
    );
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

function tableWidth(block: Extract<CanvasBlock, { readonly kind: "table" }>): number {
  return block.columns.reduce((sum, column, index) => {
    let widest = column.label.length;
    for (const row of block.rows) {
      const value = canvasTableRowCells(row)[index];
      if (value !== null && value !== undefined) widest = Math.max(widest, String(value).length);
    }
    return (
      sum +
      Math.min(widest, TABLE_COLUMN_MAX_CHARACTERS) * TABLE_CHARACTER_PX +
      TABLE_CELL_PADDING_PX
    );
  }, 0);
}

/**
 * What a reader of the finished document would trip over: a heading that
 * skips a level, a paragraph past the length budget, a table wider than the
 * printed page, an image without a description, and a footnote call with no
 * note. They are warnings for the author to fix, never refusals.
 */
export function canvasDocumentChecks(
  definition: Pick<CanvasDefinition, "blocks"> & Partial<Pick<CanvasDefinition, "document">>,
): ReadonlyArray<CanvasDocumentCheck> {
  const checks: CanvasDocumentCheck[] = [];
  const page = definition.document?.page;
  const pageWidthPx =
    page === undefined ? CANVAS_DOCUMENT_PAGE_WIDTH_PX : canvasPageContentWidthPx(page);
  let previousLevel: number | undefined;
  for (const block of canvasDocumentReadingBlocks(definition.blocks)) {
    const blockId = String(block.blockId);
    if (block.kind === "heading") {
      if (previousLevel !== undefined && block.level > previousLevel + 1) {
        checks.push({ kind: "heading-level-skipped", blockId, level: block.level, previousLevel });
      }
      previousLevel = block.level;
      continue;
    }
    const prose = canvasBlockProse(block);
    if (prose !== undefined) {
      for (const paragraph of paragraphsOf(prose)) {
        const words = wordCount(paragraph);
        if (words > CANVAS_DOCUMENT_PARAGRAPH_WORD_BUDGET) {
          checks.push({
            kind: "paragraph-too-long",
            blockId,
            words,
            budget: CANVAS_DOCUMENT_PARAGRAPH_WORD_BUDGET,
          });
        }
      }
      for (const match of maskCode(prose).matchAll(/!\[([^[\]\n]*)\]\(/g)) {
        const alt = (match[1] ?? "").trim();
        if (alt.length === 0 || GENERIC_ALT.test(alt) || FILE_NAME_ALT.test(alt)) {
          checks.push({
            kind: "image-without-alt",
            blockId,
            detail:
              alt.length === 0
                ? "A Markdown image has no description."
                : `"${alt}" does not describe the picture.`,
          });
        }
      }
    }
    if (block.kind === "image") {
      const alt = block.alt.trim();
      if (GENERIC_ALT.test(alt) || FILE_NAME_ALT.test(alt)) {
        checks.push({
          kind: "image-without-alt",
          blockId,
          detail: `"${alt}" does not describe the picture.`,
        });
      }
    }
    if (block.kind === "table") {
      const widthPx = tableWidth(block);
      if (widthPx > pageWidthPx) {
        checks.push({
          kind: "table-too-wide",
          blockId,
          columns: block.columns.length,
          widthPx,
          pageWidthPx,
        });
      }
    }
  }
  for (const missing of canvasDocumentFootnotes(definition.blocks).missing) {
    checks.push({ kind: "footnote-missing", blockId: missing.blockId, label: missing.label });
  }
  return checks;
}

// ── The printed page ───────────────────────────────────────────────────────

const PAGE_MARGIN_MM: Readonly<Record<NonNullable<CanvasPageSetup["margins"]>, number>> = {
  narrow: 12,
  normal: 20,
  wide: 28,
};
const PAGE_WIDTH_MM: Readonly<Record<CanvasPageSetup["size"], number>> = {
  a4: 210,
  letter: 215.9,
};
const PAGE_HEIGHT_MM: Readonly<Record<CanvasPageSetup["size"], number>> = {
  a4: 297,
  letter: 279.4,
};
const CSS_PX_PER_MM = 96 / 25.4;

/** The paper a page setup names, in millimetres. */
export function canvasPageSizeMm(setup: CanvasPageSetup): {
  readonly width: number;
  readonly height: number;
  readonly margin: number;
} {
  return {
    width: PAGE_WIDTH_MM[setup.size],
    height: PAGE_HEIGHT_MM[setup.size],
    margin: PAGE_MARGIN_MM[setup.margins ?? "normal"],
  };
}

/** The width a page's text runs in, in CSS pixels: the paper less both margins. */
export function canvasPageContentWidthPx(setup: CanvasPageSetup): number {
  const size = canvasPageSizeMm(setup);
  return Math.floor((size.width - 2 * size.margin) * CSS_PX_PER_MM);
}

/** The paper and margins a page setup names, as CSS. */
export function canvasPageGeometry(setup: CanvasPageSetup): {
  readonly size: "A4" | "Letter";
  readonly margin: string;
} {
  return {
    size: setup.size === "letter" ? "Letter" : "A4",
    margin: `${String(PAGE_MARGIN_MM[setup.margins ?? "normal"])}mm`,
  };
}

/**
 * Plain text as a CSS string: quotes and backslashes escaped, line breaks as
 * `\A`, and every character that could close a style element or a rule
 * written as an escape, so running text can never become markup or a rule.
 */
export function canvasCssString(value: string): string {
  let out = '"';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (character === '"' || character === "\\") out += `\\${character}`;
    else if (code < 0x20 || code === 0x7f || "<>{};@".includes(character)) {
      out += `\\${code.toString(16)} `;
    } else out += character;
  }
  return `${out}"`;
}

/**
 * The page rules a document prints with: its paper and margins, a running
 * header and footer in the page's own margin boxes, page numbers, and no
 * running text on a cover. Without a page setup it prints as before, on the
 * browser's default page.
 */
export function canvasPrintPageCss(document: CanvasDocumentSetup | undefined): string {
  const setup = document?.page;
  if (setup === undefined) return "";
  const geometry = canvasPageGeometry(setup);
  const box = (content: string) =>
    `content: ${content}; font-family: var(--oct-font-body, system-ui, sans-serif); font-size: 9pt; color: var(--oct-muted, #555);`;
  const boxes = [
    setup.header === undefined ? "" : `@top-center { ${box(canvasCssString(setup.header))} }`,
    setup.footer === undefined ? "" : `@bottom-left { ${box(canvasCssString(setup.footer))} }`,
    setup.pageNumbers === true
      ? `@bottom-right { ${box('counter(page) " / " counter(pages)')} }`
      : "",
  ]
    .filter((rule) => rule !== "")
    .join(" ");
  const cover =
    setup.cover === true
      ? " @page :first { @top-center { content: none; } @bottom-left { content: none; } @bottom-right { content: none; } }"
      : "";
  return `@page { size: ${geometry.size}; margin: ${geometry.margin}; ${boxes} }${cover}`;
}

/** Whether a document asks to begin with a contents list and has enough headings for one. */
export function canvasDocumentShowsContents(
  definition: Pick<CanvasDefinition, "blocks" | "document">,
): boolean {
  return (
    definition.document?.contents === true && canvasDocumentOutline(definition.blocks).length >= 2
  );
}

/** A calendar date in a reader's locale, as the header writes it; the stored form is ISO. */
export function canvasDocumentDateLabel(date: string, locale?: string): string {
  const [year, month, day] = date.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) return date;
  const value = new Date(Date.UTC(year, month - 1, day));
  return new Intl.DateTimeFormat(locale ?? "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(value);
}

// ── Code ───────────────────────────────────────────────────────────────────

/**
 * The language a diff hunk is coloured in: the extension of the file its
 * header names (`@@ src/app.ts @@`, `--- a/main.py`), or none, which draws
 * the hunk plain.
 */
export function canvasDiffLanguage(header: string): string | undefined {
  const match = /(?:^|[\s/(:"'])[\w.-]*[\w-]\.([A-Za-z][A-Za-z0-9+]{0,9})(?=$|[\s):"',@])/.exec(
    header,
  );
  return match?.[1]?.toLowerCase();
}

const PSEUDOCODE_KEYWORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "end",
  "for",
  "each",
  "in",
  "to",
  "while",
  "do",
  "repeat",
  "until",
  "return",
  "function",
  "procedure",
  "algorithm",
  "input",
  "output",
  "let",
  "set",
  "and",
  "or",
  "not",
  "true",
  "false",
  "null",
  "break",
  "continue",
  "yield",
  "call",
]);

export type CanvasPseudocodeRun =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "keyword" | "comment" | "string" | "number"; readonly text: string };

function isWordCharacter(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

/** Where a line ends: its newline, or the end of the code. */
function lineEnd(code: string, from: number): number {
  const end = code.indexOf("\n", from);
  return end === -1 ? code.length : end;
}

/**
 * Where a quoted string that opens at `from` closes: the next quote of its
 * kind that no backslash escapes, before the line ends. Otherwise the
 * position where reading it stopped, so no later quote of the same kind
 * before that position is tried again: its string would stop there too.
 */
function closingQuote(
  code: string,
  from: number,
): { readonly closed: boolean; readonly at: number } {
  const quote = code[from];
  let at = from + 1;
  while (at < code.length) {
    const char = code[at];
    if (char === quote) return { closed: true, at };
    if (char === "\n") break;
    if (char === "\\") {
      const next = code[at + 1];
      if (
        next === undefined ||
        next === "\n" ||
        next === "\r" ||
        next === "\u2028" ||
        next === "\u2029"
      ) {
        break;
      }
      at += 2;
      continue;
    }
    at += 1;
  }
  return { closed: false, at };
}

/**
 * A number that starts at `from`, when one does: digits after no word
 * character, then a fraction where one follows, and no word character after.
 * Its end, or undefined.
 */
function numberEnd(code: string, from: number): number | undefined {
  if (from > 0 && isWordCharacter(code.charCodeAt(from - 1))) return undefined;
  let end = from;
  while (isDigit(code.charCodeAt(end))) end += 1;
  if (code[end] === "." && isDigit(code.charCodeAt(end + 1))) {
    let fraction = end + 1;
    while (isDigit(code.charCodeAt(fraction))) fraction += 1;
    if (!isWordCharacter(code.charCodeAt(fraction))) return fraction;
  }
  return isWordCharacter(code.charCodeAt(end)) ? undefined : end;
}

/**
 * Pseudocode in runs a reader's eye can follow: its control words, comments
 * (`//` or `#` to the end of a line), quoted strings, and numbers. It names
 * no language, so it is read by these few shapes rather than a grammar, and
 * every character is kept in order. It is read by hand in one pass: a quote
 * that finds no partner is not read again from a later quote, so code of
 * quotes and backslashes costs its length.
 */
export function canvasPseudocodeRuns(code: string): ReadonlyArray<CanvasPseudocodeRun> {
  const runs: CanvasPseudocodeRun[] = [];
  let plain = "";
  const push = (kind: Exclude<CanvasPseudocodeRun["kind"], "text">, text: string) => {
    if (plain.length > 0) runs.push({ kind: "text", text: plain });
    plain = "";
    runs.push({ kind, text });
  };
  /** For each quote, the position before which a string opening with it cannot close. */
  const unclosedUntil = { '"': -1, "'": -1 };
  let at = 0;
  while (at < code.length) {
    const char = code[at] ?? "";
    if (char === "#" || (char === "/" && code[at + 1] === "/")) {
      const end = lineEnd(code, at);
      push("comment", code.slice(at, end));
      at = end;
      continue;
    }
    if ((char === '"' || char === "'") && at >= unclosedUntil[char]) {
      const close = closingQuote(code, at);
      if (close.closed) {
        push("string", code.slice(at, close.at + 1));
        at = close.at + 1;
        continue;
      }
      unclosedUntil[char] = close.at;
    }
    const point = code.charCodeAt(at);
    if (isDigit(point)) {
      const end = numberEnd(code, at);
      if (end !== undefined) {
        push("number", code.slice(at, end));
        at = end;
        continue;
      }
    } else if (isWordCharacter(point)) {
      let end = at + 1;
      while (isWordCharacter(code.charCodeAt(end))) end += 1;
      const word = code.slice(at, end);
      if (PSEUDOCODE_KEYWORDS.has(word.toLowerCase())) push("keyword", word);
      else plain += word;
      at = end;
      continue;
    }
    plain += char;
    at += 1;
  }
  if (plain.length > 0) runs.push({ kind: "text", text: plain });
  return runs;
}
