import { toMarkdown } from "mdast-util-to-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { canvasImportTextJoins, type CanvasImportPart } from "./canvasDocumentImport";

/**
 * Reading a Markdown file a person brings into a new Canvas. The file is
 * parsed as the Canvas's own text is (`remark-parse` with `remark-gfm`):
 * headings, tables, code, and rules become blocks of their kind, and the rest
 * stays Markdown in text blocks. Raw HTML and pictures are taken out and
 * counted, so the Canvas draws nothing it would load and fetches nothing.
 *
 * The file is read whole before it is split into blocks: a reference link
 * takes its address from its definition wherever in the file it sits, and a
 * footnote's definition is copied into each block of text that cites it,
 * because a block reads its links and notes from its own text alone.
 *
 * The parser reads a passage's marks (emphasis, links, code, inline markup)
 * in time that can grow with the square of their count, so the file's blocks
 * are read first with those marks left out, which takes time that grows with
 * its length, and a file whose passages hold more marks than Octant reads is
 * refused before the marks are read.
 */

/** The largest Markdown file an import reads. */
export const CANVAS_MARKDOWN_IMPORT_MAX_BYTES = 1024 * 1024;

/**
 * The deepest a Markdown file may nest (quotes, lists, and marks within one
 * another), which no written document comes near. A file whose quotes and
 * lists nest deeper is refused before it is parsed, and any other deeper file
 * before its tree is walked, rather than overflowing the walk.
 */
export const CANVAS_MARKDOWN_IMPORT_MAX_DEPTH = 32;

interface MdNode {
  readonly type: string;
  readonly children?: ReadonlyArray<MdNode>;
  readonly value?: string;
  readonly depth?: number;
  readonly lang?: string | null;
  readonly alt?: string | null;
  readonly identifier?: string;
  readonly url?: string;
  readonly title?: string | null;
  readonly position?: {
    readonly start: { readonly offset?: number };
    readonly end: { readonly offset?: number };
  };
}

interface PluginRegistry {
  data(key?: string): unknown;
  parser?: (document: string) => unknown;
}

const registered: Record<string, unknown> = {};
const registry: PluginRegistry = {
  data: (key) => (key === undefined ? registered : registered[key]),
};
Reflect.apply(remarkGfm, registry, []);
Reflect.apply(remarkParse, registry, []);

/**
 * The marks a parse of the file's blocks leaves out: each is read as plain
 * text, so the blocks are read in time that grows with the file's length.
 * Blocks do not depend on these marks, so the blocks found are the ones the
 * whole parse finds.
 */
const INLINE_CONSTRUCTS = [
  "attention",
  "autolink",
  "codeText",
  "htmlText",
  "labelEnd",
  "labelStartImage",
  "labelStartLink",
  "strikethrough",
  "wwwAutolink",
  "protocolAutolink",
  "emailAutolink",
  "gfmFootnoteCall",
  "gfmPotentialFootnoteCall",
];
const blocksRegistered: Record<string, unknown> = {
  micromarkExtensions: [{ disable: { null: INLINE_CONSTRUCTS } }],
};
const blocksRegistry: PluginRegistry = {
  data: (key) => (key === undefined ? blocksRegistered : blocksRegistered[key]),
};
Reflect.apply(remarkGfm, blocksRegistry, []);
Reflect.apply(remarkParse, blocksRegistry, []);
// Nor does it link bare addresses in the tree afterwards, the one change made
// to its text once parsed, which spreads every address of a passage into one
// call.
blocksRegistered["fromMarkdownExtensions"] = withoutTransforms(
  blocksRegistered["fromMarkdownExtensions"],
);

/** Tree extensions, nested in lists or not, without the changes they make to a parsed tree. */
function withoutTransforms(extension: unknown): unknown {
  if (Array.isArray(extension)) return extension.map(withoutTransforms);
  if (typeof extension !== "object" || extension === null) return extension;
  return Object.fromEntries(Object.entries(extension).filter(([key]) => key !== "transforms"));
}

/**
 * The most work a file's passages may ask of the parser's marks, counted
 * before they are read, in two parts the parser's own steps follow.
 *
 * - Looking back: each mark that closes emphasis or strikethrough, and each
 *   `]`, is matched by stepping back over the passage's earlier tokens, so a
 *   passage costs those marks times its tokens. A token starts or ends at
 *   ASCII punctuation or a line's end, so they are counted for it. An `_`
 *   inside a word neither opens nor closes and is not counted as a mark.
 * - Looking ahead: a run of backticks reads on to the next run as long, and a
 *   `<` or `](` may read on to the passage's end, so a passage costs each
 *   one's distance to where its reading stops.
 *
 * An address written bare (`www.`, `://`, or an `@`) is linked by a search
 * that costs both, so it counts as a mark and as a reading to the end.
 *
 * Each bound is far past what a written document asks (a long design
 * document asks under a tenth of it), and a passage at either bound is read
 * in about half a second.
 */
const MAX_LOOK_BACK = 8_000_000;
const MAX_LOOK_AHEAD = 32_000_000;

/** The node types whose text is read for marks: every passage the parser reads them in. */
const PASSAGES: ReadonlySet<string> = new Set(["paragraph", "heading", "tableCell"]);

const WORD_CHARACTER = /[\p{L}\p{N}]/u;

function isAsciiPunctuation(code: number): boolean {
  return (
    (code >= 33 && code <= 47) ||
    (code >= 58 && code <= 64) ||
    (code >= 91 && code <= 96) ||
    (code >= 123 && code <= 126)
  );
}

/** What a passage's marks ask of the parser, read once from its text. */
function passageWork(text: string): { readonly back: number; readonly ahead: number } {
  let tokens = 1;
  let closers = 0;
  let ahead = 0;
  const ticks: Array<readonly [at: number, size: number]> = [];
  for (let at = 0; at < text.length;) {
    const char = text[at];
    if (char === "\n" || (char === "\r" && text[at + 1] !== "\n")) tokens += 1;
    if (!isAsciiPunctuation(text.charCodeAt(at))) {
      at += 1;
      continue;
    }
    if (char === "*" || char === "_" || char === "~" || char === "`") {
      let end = at + 1;
      while (text[end] === char) end += 1;
      tokens += end - at;
      if (char === "`") ticks.push([at, end - at]);
      else if (
        char !== "_" ||
        !(WORD_CHARACTER.test(text[at - 1] ?? "") && WORD_CHARACTER.test(text[end] ?? ""))
      ) {
        closers += 1;
      }
      at = end;
      continue;
    }
    tokens += 1;
    if (char === "]") {
      closers += 1;
      if (text[at + 1] === "(") ahead += text.length - at;
    } else if (char === "<") {
      ahead += text.length - at;
    } else if (
      char === "@" ||
      (char === ":" && text.startsWith("//", at + 1)) ||
      (char === "." && text.slice(Math.max(0, at - 3), at).toLowerCase() === "www")
    ) {
      closers += 1;
      ahead += text.length - at;
    }
    at += 1;
  }
  const nextOfSize = new Map<number, number>();
  for (let index = ticks.length - 1; index >= 0; index -= 1) {
    const tick = ticks[index];
    if (tick === undefined) continue;
    const [at, size] = tick;
    ahead += (nextOfSize.get(size) ?? text.length) - at;
    nextOfSize.set(size, at);
  }
  return { back: closers * tokens, ahead };
}

const withinBounds = (work: { readonly back: number; readonly ahead: number }): boolean =>
  work.back <= MAX_LOOK_BACK && work.ahead <= MAX_LOOK_AHEAD;

/** Whether the passages of a file's blocks ask more of the parser's marks than Octant reads. */
function marksPastBound(text: string, blocks: MdNode): boolean {
  let back = 0;
  let ahead = 0;
  for (const node of nodesOf(blocks, PASSAGES)) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) continue;
    const work = passageWork(text.slice(start, end));
    back += work.back;
    ahead += work.ahead;
    if (!withinBounds({ back, ahead })) return true;
  }
  return false;
}

/**
 * The most table cells a Markdown file may hold, each row counted as a cell
 * too. The parser looks up each edit it makes to a cell among all the edits
 * it has made to the file's tables, so its work grows with the square of the
 * cells; a full Canvas table of four columns, 1,024 rows, stays inside.
 */
export const CANVAS_MARKDOWN_IMPORT_MAX_TABLE_CELLS = 6_000;

/** Whether a line could be a table's delimiter row: only `|`, `-`, `:`, `>`, and spaces, with a `-` and a `|` or `:`. */
function couldBeDelimiterRow(line: string): boolean {
  let dash = false;
  let edge = false;
  for (const char of line) {
    if (char === "-") dash = true;
    else if (char === "|" || char === ":") edge = true;
    else if (char !== " " && char !== "\t" && char !== ">") return false;
  }
  return dash && edge;
}

/**
 * The most cells a line holds as a table row, and the row itself: one more
 * than its pipes, less a pipe at either end, which opens or closes a row
 * rather than parting two cells; an escaped pipe is counted as parting two.
 */
function rowCells(line: string): number {
  const row = line.trim();
  let pipes = 0;
  for (const char of row) if (char === "|") pipes += 1;
  const edges = (row.startsWith("|") ? 1 : 0) + (row.length > 1 && row.endsWith("|") ? 1 : 0);
  return Math.max(1, pipes + 1 - edges) + 1;
}

/**
 * Whether a file's tables hold more than `limit` cells, counted line by line
 * before any parse. A table starts at the line above a line that could be its
 * delimiter row, and every line from there to the next blank line counts as a
 * row. A table ends at a blank line or sooner, so no cell the parser reads
 * goes uncounted.
 */
function tableCellsPast(lines: ReadonlyArray<string>, limit: number): boolean {
  let cells = 0;
  let inTable = false;
  let above: string | undefined;
  for (const line of lines) {
    let blank = true;
    for (const char of line) {
      if (char !== " " && char !== "\t" && char !== ">") {
        blank = false;
        break;
      }
    }
    if (blank) {
      inTable = false;
      above = undefined;
      continue;
    }
    if (inTable) cells += rowCells(line);
    else if (above !== undefined && couldBeDelimiterRow(line)) {
      inTable = true;
      cells += rowCells(above) + rowCells(line);
    }
    if (cells > limit) return true;
    above = line;
  }
  return false;
}

/**
 * The most work a file's list items may ask of the parser. Each item is
 * spliced into the parser's list of every token in the file, which moves the
 * tokens after it, so a file asks each item times the tokens after it, a
 * token counted at each line and each ASCII punctuation mark. A long
 * changelog of lists asks about a tenth of it.
 */
const MAX_LIST_WORK = 200_000_000;

/** How many list items open at the start of a line: its markers, past quote marks and spaces. */
function itemsOpening(line: string): number {
  let count = 0;
  let index = 0;
  for (;;) {
    while (line[index] === " " || line[index] === "\t" || line[index] === ">") index += 1;
    const width = listMarkerWidth(line, index);
    if (width === undefined) return count;
    count += 1;
    index += width;
  }
}

/**
 * Whether a file's list items ask more than `limit` of the parser, counted
 * line by line before any parse. Every list marker at a line's start counts
 * as an item, in code or not, so no item the parser reads goes uncounted.
 */
function listWorkPast(lines: ReadonlyArray<string>, limit: number): boolean {
  let tokens = 0;
  let items = 0;
  let before = 0;
  for (const line of lines) {
    const opening = itemsOpening(line);
    items += opening;
    before += opening * tokens;
    tokens += 1;
    for (let at = 0; at < line.length; at += 1) {
      if (isAsciiPunctuation(line.charCodeAt(at))) tokens += 1;
    }
  }
  return items * tokens - before > limit;
}

function isNode(value: unknown): value is MdNode {
  return typeof value === "object" && value !== null && "type" in value;
}

/** A node's plain text: every text and inline code value under it, in order. */
function plainText(node: MdNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
  if (node.type === "break") return " ";
  return (node.children ?? []).map(plainText).join("");
}

function write(node: MdNode): string {
  const written: unknown = Reflect.apply(toMarkdown, undefined, [
    { type: "root", children: [node] },
    { bullet: "-", fences: true, extensions: registered["toMarkdownExtensions"] ?? [] },
  ]);
  return typeof written === "string" ? written.trim() : "";
}

/** How wide a list item's marker is at `index`, or `undefined` when none starts there. */
function listMarkerWidth(line: string, index: number): number | undefined {
  const char = line[index];
  let end = index;
  if (char === "-" || char === "+" || char === "*") end += 1;
  else {
    while (end - index < 9 && /[0-9]/u.test(line[end] ?? "")) end += 1;
    if (end === index || (line[end] !== "." && line[end] !== ")")) return undefined;
    end += 1;
  }
  const after = line[end];
  return after === undefined || after === " " || after === "\t" ? end - index : undefined;
}

/** Whether a line, from `index`, is a rule (`- - -`, `***`, `___`) rather than a list. */
function isRule(line: string, index: number): boolean {
  const mark = line[index];
  if (mark !== "-" && mark !== "*" && mark !== "_") return false;
  let marks = 0;
  for (let at = index; at < line.length; at += 1) {
    const char = line[at];
    if (char === mark) marks += 1;
    else if (char !== " " && char !== "\t") return false;
  }
  return marks >= 3;
}

/** A quote or a list item a line of Markdown can sit in. */
type OpenContainer =
  | { readonly kind: "quote" }
  /** `content` is the column the item's text starts at. */
  | { readonly kind: "item"; readonly content: number };

/** How many levels a container is in the parsed tree: a list item is its list and itself. */
const levels = (container: OpenContainer): number => (container.kind === "quote" ? 1 : 2);

/**
 * Whether a file's quotes and lists nest deeper than `limit`, read line by
 * line before the file is parsed, so a file built to nest is refused in time
 * that grows with its length, not with its length times its depth. Each line
 * is matched against the quotes and list items still open, as Markdown reads
 * it: a quote goes on while its lines start with `>`, a list item while they
 * are indented to its text, and a line carrying on a paragraph lazily keeps
 * them all. Code between fences and indented code open nothing. Nothing is
 * counted that the parsed tree would not hold, and the walk never holds more
 * than `limit` levels, so each line costs its length and a bounded walk.
 */
function containersDeeperThan(lines: ReadonlyArray<string>, limit: number): boolean {
  const open: OpenContainer[] = [];
  let depth = 0;
  /** A code fence, and how many containers it sits in. */
  let fence:
    | { readonly mark: string; readonly length: number; readonly within: number }
    | undefined;
  /** The line before was paragraph text, which a line may carry on lazily. */
  let paragraph = false;
  const closeTo = (count: number) => {
    while (open.length > count) {
      const closed = open.pop();
      if (closed !== undefined) depth -= levels(closed);
    }
  };
  for (const line of lines) {
    let last = line.length - 1;
    while (last >= 0 && (line[last] === " " || line[last] === "\t")) last -= 1;
    let index = 0;
    let column = 0;
    const advance = () => {
      column = line[index] === "\t" ? column + 4 - (column % 4) : column + 1;
      index += 1;
    };
    const skipSpace = (upTo = Number.POSITIVE_INFINITY) => {
      while ((line[index] === " " || line[index] === "\t") && column < upTo) advance();
    };
    const fenceLength = (mark: string): number => {
      let length = 0;
      while (line[index + length] === mark) length += 1;
      return length;
    };
    let matched = 0;
    let matchedDepth = 0;
    for (const container of open) {
      const at = index;
      const from = column;
      if (container.kind === "quote") {
        skipSpace();
        if (line[index] === ">" && column - from < 4) {
          advance();
          if (line[index] === " " || line[index] === "\t") advance();
          matched += 1;
          matchedDepth += 1;
          continue;
        }
      } else if (index > last) {
        // A blank line keeps a list item open.
        matched += 1;
        matchedDepth += 2;
        continue;
      } else {
        skipSpace(container.content);
        if (column >= container.content) {
          matched += 1;
          matchedDepth += 2;
          continue;
        }
      }
      index = at;
      column = from;
      break;
    }
    if (fence !== undefined) {
      if (matched >= fence.within) {
        skipSpace();
        const length = fenceLength(fence.mark);
        if (length >= fence.length && index + length > last) fence = undefined;
        continue;
      }
      // The quote or list item the fence was in ended, and the fence with it.
      fence = undefined;
    }
    if (index > last) {
      closeTo(matched);
      paragraph = false;
      continue;
    }
    const base = column;
    skipSpace();
    const indentedCode = column - base >= 4;
    const fresh: OpenContainer[] = [];
    let freshDepth = 0;
    while (!indentedCode) {
      if (line[index] === ">") {
        advance();
        if (line[index] === " " || line[index] === "\t") advance();
        fresh.push({ kind: "quote" });
        freshDepth += 1;
      } else {
        if (isRule(line, index)) break;
        const width = listMarkerWidth(line, index);
        if (width === undefined) break;
        index += width;
        column += width;
        const marker = column;
        skipSpace();
        const gap = column - marker;
        const content = index > last || gap > 4 ? marker + 1 : column;
        fresh.push({ kind: "item", content });
        freshDepth += 2;
        if (gap > 4) break;
      }
      if (matchedDepth + freshDepth > limit) return true;
      skipSpace();
    }
    const mark = line[index];
    const fenced =
      !indentedCode &&
      (mark === "`" || mark === "~") &&
      fenceLength(mark) >= 3 &&
      !(mark === "`" && line.includes("`", index + fenceLength(mark)));
    const interrupts =
      fresh.length > 0 || fenced || (!indentedCode && (mark === "#" || isRule(line, index)));
    // A line that interrupts nothing carries a paragraph on, in every container it sits in.
    const lazy = matched < open.length && paragraph && !interrupts;
    if (!lazy) closeTo(matched);
    for (const container of fresh) open.push(container);
    depth += freshDepth;
    if (depth > limit) return true;
    if (fenced && mark !== undefined) {
      fence = { mark, length: fenceLength(mark), within: open.length };
      paragraph = false;
    } else {
      paragraph = !(mark === "#" || isRule(line, index)) && (paragraph || !indentedCode);
    }
  }
  return false;
}

/** Whether the tree nests deeper than `limit`, read without recursion. */
function deeperThan(tree: MdNode, limit: number): boolean {
  const stack: Array<readonly [MdNode, number]> = [[tree, 0]];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [node, depth] = next;
    if (depth > limit) return true;
    for (const child of node.children ?? []) stack.push([child, depth + 1]);
  }
  return false;
}

/** Every node of a tree of one of `types`, in reading order, read without recursion. */
function nodesOf(tree: MdNode, types: string | ReadonlySet<string>): ReadonlyArray<MdNode> {
  const found: MdNode[] = [];
  const stack: MdNode[] = [tree];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (typeof types === "string" ? node.type === types : types.has(node.type)) found.push(node);
    const children = node.children ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (child !== undefined) stack.push(child);
    }
  }
  return found;
}

type LinkDefinitions = ReadonlyMap<
  string,
  { readonly url: string; readonly title?: string | null }
>;

/** The file's link definitions by identifier; the first of a name wins, as Markdown reads it. */
function linkDefinitions(tree: MdNode): LinkDefinitions {
  const definitions = new Map<string, { readonly url: string; readonly title?: string | null }>();
  for (const node of nodesOf(tree, "definition")) {
    if (node.identifier === undefined || node.url === undefined) continue;
    if (!definitions.has(node.identifier)) {
      definitions.set(node.identifier, { url: node.url, title: node.title ?? null });
    }
  }
  return definitions;
}

/**
 * A tree with raw HTML and pictures taken out, each counted, and each
 * reference link written as an inline link to its definition's address. A
 * picture's description stays as text where it has one, so the sentence still
 * reads, and a definition, now read into its links, is taken out.
 */
function withoutLoads(
  node: MdNode,
  found: { images: number; markup: number },
  definitions: LinkDefinitions,
): MdNode | undefined {
  if (node.type === "html") {
    found.markup += 1;
    return undefined;
  }
  if (node.type === "image" || node.type === "imageReference") {
    found.images += 1;
    const alt = node.alt?.trim() ?? "";
    return alt.length === 0 ? undefined : { type: "text", value: alt };
  }
  if (node.type === "definition") return undefined;
  if (node.children === undefined) return node;
  const children = node.children.flatMap((child) => {
    const kept = withoutLoads(child, found, definitions);
    return kept === undefined ? [] : [kept];
  });
  const target =
    node.type === "linkReference" && node.identifier !== undefined
      ? definitions.get(node.identifier)
      : undefined;
  return target === undefined
    ? { ...node, children }
    : { type: "link", url: target.url, title: target.title ?? null, children };
}

export type CanvasMarkdownImport =
  | {
      readonly ok: true;
      readonly parts: ReadonlyArray<CanvasImportPart>;
      readonly found: { readonly images: number; readonly markup: number };
    }
  | { readonly ok: false; readonly reason: "too-large" | "empty"; readonly message: string };

/** The parts of a Markdown file, in reading order, or why it was refused. */
export function readCanvasMarkdownImport(text: string): CanvasMarkdownImport {
  if (new TextEncoder().encode(text).byteLength > CANVAS_MARKDOWN_IMPORT_MAX_BYTES) {
    return {
      ok: false,
      reason: "too-large",
      message: "This Markdown file is larger than 1 MB, the most Octant imports.",
    };
  }
  const tooDeep = {
    ok: false,
    reason: "too-large",
    message: `This Markdown file nests deeper than ${String(CANVAS_MARKDOWN_IMPORT_MAX_DEPTH)} levels, the most Octant reads.`,
  } as const;
  // Markdown ends a line at a line feed, a carriage return, or both.
  const lines = text.split(/\r\n|\r|\n/u);
  if (containersDeeperThan(lines, CANVAS_MARKDOWN_IMPORT_MAX_DEPTH)) return tooDeep;
  const parse = (parser: PluginRegistry): MdNode | typeof tooDeep => {
    let tree: unknown;
    try {
      tree = parser.parser?.(text);
    } catch (error) {
      // The parser's own walk can overflow on nesting far past the bound.
      if (error instanceof RangeError) return tooDeep;
      throw error;
    }
    if (!isNode(tree)) throw new Error("The Markdown parser is not registered.");
    return deeperThan(tree, CANVAS_MARKDOWN_IMPORT_MAX_DEPTH) ? tooDeep : tree;
  };
  if (tableCellsPast(lines, CANVAS_MARKDOWN_IMPORT_MAX_TABLE_CELLS)) {
    return {
      ok: false,
      reason: "too-large",
      message: `This Markdown file's tables hold more than ${CANVAS_MARKDOWN_IMPORT_MAX_TABLE_CELLS.toLocaleString("en-US")} cells, the most Octant reads.`,
    };
  }
  if (listWorkPast(lines, MAX_LIST_WORK)) {
    return {
      ok: false,
      reason: "too-large",
      message: "This Markdown file has more list items than Octant reads.",
    };
  }
  // The file read as one passage asks at least what its passages together do
  // (no fewer marks, tokens, or characters to read on through), so its blocks
  // are read for their passages only when the whole file asks too much.
  if (!withinBounds(passageWork(text))) {
    const blocks = parse(blocksRegistry);
    if (!isNode(blocks)) return blocks;
    if (marksPastBound(text, blocks)) {
      return {
        ok: false,
        reason: "too-large",
        message:
          "This Markdown file has a passage with more emphasis, links, or code than Octant reads.",
      };
    }
  }
  const tree = parse(registry);
  if (!isNode(tree)) return tree;
  const found = { images: 0, markup: 0 };
  const kept = withoutLoads(tree, found, linkDefinitions(tree));
  const top = kept?.children ?? [];
  // A footnote's definition goes with each block of text that cites it, once
  // a block: text runs on into one block, as the import joins it, until a
  // heading, table, code, or rule, or a block's length, starts the next.
  const notes = new Map<string, MdNode>();
  for (const node of top) {
    if (node.type === "footnoteDefinition" && node.identifier !== undefined) {
      if (!notes.has(node.identifier)) notes.set(node.identifier, node);
    }
  }
  const writtenNotes = new Map<string, string>();
  const noteText = (identifier: string): string => {
    const known = writtenNotes.get(identifier);
    if (known !== undefined) return known;
    const note = notes.get(identifier);
    const markdown = note === undefined ? "" : write(note);
    writtenNotes.set(identifier, markdown);
    return markdown;
  };
  const cited = new Set<string>();
  let carried = new Set<string>();
  let runLength = 0;
  const withNotes = (node: MdNode, markdown: string): string => {
    const citing = [
      ...new Set(
        nodesOf(node, "footnoteReference").flatMap((reference) =>
          reference.identifier !== undefined && notes.has(reference.identifier)
            ? [reference.identifier]
            : [],
        ),
      ),
    ];
    for (const identifier of citing) cited.add(identifier);
    const written = (skip: ReadonlySet<string>) =>
      [markdown, ...citing.filter((identifier) => !skip.has(identifier)).map(noteText)]
        .filter((part) => part.length > 0)
        .join("\n\n");
    let text = written(carried);
    if (text.length === 0) return text;
    if (!canvasImportTextJoins(runLength, text.length)) {
      carried = new Set<string>();
      runLength = 0;
      text = written(carried);
    }
    for (const identifier of citing) carried.add(identifier);
    runLength += (runLength === 0 ? 0 : 2) + text.length;
    return text;
  };
  const endRun = () => {
    carried = new Set<string>();
    runLength = 0;
  };
  const parts: CanvasImportPart[] = [];
  for (const node of top) {
    if (node.type === "footnoteDefinition") continue;
    switch (node.type) {
      case "heading":
        endRun();
        parts.push({ kind: "heading", level: node.depth ?? 1, text: plainText(node) });
        break;
      case "code":
        endRun();
        parts.push({ kind: "code", language: node.lang ?? "text", code: node.value ?? "" });
        break;
      case "thematicBreak":
        endRun();
        parts.push({ kind: "divider" });
        break;
      case "table": {
        endRun();
        const [head, ...rows] = (node.children ?? []).map((row) =>
          (row.children ?? []).map((cell) => plainText(cell).trim()),
        );
        parts.push({ kind: "table", header: head ?? [], rows });
        break;
      }
      default: {
        const markdown = withNotes(node, write(node));
        if (markdown.length > 0) parts.push({ kind: "text", markdown });
      }
    }
  }
  // A note no text cites stays, after everything else, so nothing written disappears.
  for (const identifier of notes.keys()) {
    if (cited.has(identifier)) continue;
    const markdown = noteText(identifier);
    if (markdown.length > 0) parts.push({ kind: "text", markdown });
  }
  if (parts.length === 0) {
    return { ok: false, reason: "empty", message: "This Markdown file holds nothing to import." };
  }
  return { ok: true, parts, found };
}
