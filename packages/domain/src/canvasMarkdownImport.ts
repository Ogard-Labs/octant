import { CANVAS_MAX_TEXT_BYTES } from "@octant/contracts/canvas";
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
 * The parser, the linking of bare addresses, and the writer each take time
 * that can grow with the square of what a passage or a file holds, so each
 * such cost is counted before it is paid, and a file past any bound is
 * refused: what the parser asks is counted line by line before the file is
 * parsed, once, and what linking and writing ask is counted on the parsed
 * tree before either runs.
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
  readonly meta?: string | null;
  readonly alt?: string | null;
  readonly identifier?: string;
  readonly label?: string | null;
  readonly url?: string;
  readonly title?: string | null;
}

interface PluginRegistry {
  data(key?: string): unknown;
  parser?: (document: string) => unknown;
}

/** A plugin registry that keeps its plugins' settings in `store`. */
const registryOf = (store: Record<string, unknown>): PluginRegistry => ({
  data: (key) => (key === undefined ? store : store[key]),
});

const registered: Record<string, unknown> = {};
Reflect.apply(remarkGfm, registryOf(registered), []);

type TreeTransform = (tree: unknown) => unknown;

/**
 * The changes the parser's extensions make to a parsed tree, linking bare
 * addresses being the one: the import makes them itself, a passage at a time,
 * once it has counted what they ask.
 */
const treeTransforms: ReadonlyArray<TreeTransform> = transformsOf(
  registered["fromMarkdownExtensions"],
);
const treeExtensions = withoutTransforms(registered["fromMarkdownExtensions"]);

/** Tree extensions, nested in lists or not, without the changes they make to a parsed tree. */
function withoutTransforms(extension: unknown): unknown {
  if (Array.isArray(extension)) return extension.map(withoutTransforms);
  if (typeof extension !== "object" || extension === null) return extension;
  return Object.fromEntries(Object.entries(extension).filter(([key]) => key !== "transforms"));
}

/** The changes tree extensions, nested in lists or not, make to a parsed tree. */
function transformsOf(extension: unknown): ReadonlyArray<TreeTransform> {
  if (Array.isArray(extension)) return extension.flatMap(transformsOf);
  if (typeof extension !== "object" || extension === null) return [];
  const transforms: unknown = Reflect.get(extension, "transforms");
  return Array.isArray(transforms)
    ? transforms.filter((transform): transform is TreeTransform => typeof transform === "function")
    : [];
}

/** The kinds of bare address the parser looks for: each only in a file that holds its mark. */
interface AddressKinds {
  readonly email: boolean;
  readonly www: boolean;
  readonly protocol: boolean;
}

const ADDRESS_CONSTRUCTS: ReadonlyArray<readonly [kind: keyof AddressKinds, name: string]> = [
  ["email", "emailAutolink"],
  ["www", "wwwAutolink"],
  ["protocol", "protocolAutolink"],
];

/**
 * The bare addresses a file can hold. The parser reads one only from its mark
 * in the file's own text (an `@`, `www.`, or `://`), so a kind whose mark the
 * file lacks can never be read, and leaving it out changes nothing parsed.
 */
const addressKindsOf = (text: string): AddressKinds => ({
  email: text.includes("@"),
  www: /www\./iu.test(text),
  protocol: text.includes("://"),
});

const parsers = new Map<string, PluginRegistry>();

/** A parser that looks for the bare addresses of `kinds` only, and leaves the tree unchanged once parsed. */
function parserFor(kinds: AddressKinds): PluginRegistry {
  const key = ADDRESS_CONSTRUCTS.map(([kind]) => (kinds[kind] ? "1" : "0")).join("");
  const known = parsers.get(key);
  if (known !== undefined) return known;
  const unused = new Set(ADDRESS_CONSTRUCTS.flatMap(([kind, name]) => (kinds[kind] ? [] : [name])));
  const parser = registryOf({
    micromarkExtensions: withoutConstructs(registered["micromarkExtensions"], unused),
    fromMarkdownExtensions: treeExtensions,
  });
  Reflect.apply(remarkParse, parser, []);
  parsers.set(key, parser);
  return parser;
}

/**
 * Syntax extensions, nested in lists or not, without the inline constructs
 * named in `names`. Taking a construct out of the parser's table, rather than
 * turning it off, also keeps the parser from parting its text wherever the
 * construct could start.
 */
function withoutConstructs(extension: unknown, names: ReadonlySet<string>): unknown {
  if (names.size === 0) return extension;
  if (Array.isArray(extension)) return extension.map((each) => withoutConstructs(each, names));
  if (typeof extension !== "object" || extension === null) return extension;
  const text: unknown = Reflect.get(extension, "text");
  if (typeof text !== "object" || text === null) return extension;
  const named = (construct: unknown): boolean =>
    typeof construct === "object" &&
    construct !== null &&
    names.has(String(Reflect.get(construct, "name")));
  const kept: Array<readonly [code: string, constructs: ReadonlyArray<unknown>]> = [];
  for (const [code, constructs] of Object.entries(text)) {
    const listed: ReadonlyArray<unknown> = Array.isArray(constructs) ? constructs : [constructs];
    const left = listed.filter((construct) => !named(construct));
    if (left.length > 0) kept.push([code, left]);
  }
  return { ...extension, text: Object.fromEntries(kept) };
}

/**
 * The most work a file's passages may ask of the parser's marks, counted
 * before they are read, in three parts the parser's own steps follow.
 *
 * - Looking back: each mark that closes emphasis or strikethrough, and each
 *   `]`, is matched by stepping back over the passage's earlier tokens, so a
 *   passage costs those marks times its tokens. A token starts or ends at
 *   ASCII punctuation or a line's end, so they are counted for it. An `_`
 *   inside a word neither opens nor closes and is not counted as a mark.
 * - Looking ahead: a run of backticks reads on to the next run as long, and a
 *   `<`, a `](`, or a bare web address (`www.` or `://`) may read on to the
 *   passage's end. Each `]` reads its label back to the `[` it closes, at
 *   most the earliest `[` paired with the latest `]`. Inside a bare web
 *   address, each closing mark of a run of them (`.`, `,`, `)`, and the like)
 *   reads the run to its end.
 * - Joining: the passage's text is parted wherever the parser tries a mark
 *   that may fail (`!`, `&`, `<`, `[`, `]`, `\`, backticks, `~`, and each
 *   word where a bare address may start), and each stretch of parted text
 *   between marks read, like each line's trailing spaces, is joined by moving
 *   the passage's tokens after it. Each place a bare address may start past a
 *   `[` also steps back over the tokens to it.
 *
 * Each bound is far past what a written document asks, and a passage at the
 * bound for looking back or ahead is read in about half a second.
 */
const MAX_LOOK_BACK = 8_000_000;
const MAX_LOOK_AHEAD = 32_000_000;
const MAX_JOINS = 256_000_000;

const WORD_CHARACTER = /[\p{L}\p{N}]/u;

function isAsciiPunctuation(code: number): boolean {
  return (
    (code >= 33 && code <= 47) ||
    (code >= 58 && code <= 64) ||
    (code >= 91 && code <= 96) ||
    (code >= 123 && code <= 126)
  );
}

const isAsciiAlpha = (code: number): boolean =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
const isAsciiAlphanumeric = (code: number): boolean =>
  isAsciiAlpha(code) || (code >= 48 && code <= 57);

/** A character a bare email address's name may hold. */
const isAddressCharacter = (code: number): boolean =>
  isAsciiAlphanumeric(code) || code === 43 || code === 45 || code === 46 || code === 95;

/** Whether the parser may start reading a bare address of a kind it looks for at `at`. */
function startsAddress(text: string, at: number, kinds: AddressKinds): boolean {
  const code = text.charCodeAt(at);
  const before = at === 0 ? Number.NaN : text.charCodeAt(at - 1);
  if (kinds.email && isAddressCharacter(code) && before !== 47 && !isAddressCharacter(before)) {
    return true;
  }
  if (kinds.protocol && (code === 72 || code === 104) && !isAsciiAlpha(before)) return true;
  return kinds.www && (code === 87 || code === 119) && !isAsciiAlphanumeric(before);
}

/** A character reference (`&amp;`, `&#38;`), which the parser reads as a mark rather than text. */
const CHARACTER_REFERENCE = /&(?:#[Xx][\dA-Fa-f]{1,6}|#\d{1,7}|[A-Za-z][\dA-Za-z]{0,31});/uy;

/** The marks a bare web address may end on, which it reads a run of to see whether it does. */
const TRAIL_MARKS: ReadonlySet<string> = new Set(Array.from("!\"'),*.:;?]_~"));

/** What reading runs of closing marks asks: from each mark of a run, the rest of the run, an `&name;` in it included. */
function trailWork(text: string): number {
  let work = 0;
  let run = 0;
  for (let at = 0; at < text.length;) {
    const char = text[at] ?? "";
    if (TRAIL_MARKS.has(char)) {
      run += 1;
      at += 1;
      continue;
    }
    if (char === "&") {
      let end = at + 1;
      while (isAsciiAlpha(text.charCodeAt(end))) end += 1;
      const named = end > at + 1 && text[end] === ";";
      run += end - at + (named ? 1 : 0);
      at = end + (named ? 1 : 0);
      if (named) continue;
    } else {
      at += 1;
    }
    work += run * run;
    run = 0;
  }
  return work + run * run;
}

interface PassageWork {
  readonly back: number;
  readonly ahead: number;
  readonly joins: number;
}

/** What a passage's marks ask of the parser, read once from its lines joined by line feeds. */
function passageWork(text: string, kinds: AddressKinds): PassageWork {
  let tokens = 1;
  let closers = 0;
  let ahead = kinds.www || kinds.protocol ? trailWork(text) : 0;
  /** Places the parser parts the text where a mark may fail. */
  let parts = 0;
  /** Marks the parser may read, each ending a stretch of parted text, and the passage's end. */
  let marks = 1;
  let suffixes = 0;
  /** Steps back from a bare address's start to a `[` before it. */
  let steps = 0;
  const ticks: Array<readonly [at: number, size: number]> = [];
  const opens: number[] = [];
  const closes: number[] = [];
  let firstOpen: number | undefined;
  for (let at = 0; at < text.length;) {
    const char = text[at];
    if (char === "\n") {
      tokens += 1;
      marks += 1;
      const before = text[at - 1];
      if (before === " " || before === "\t") suffixes += 1;
      at += 1;
      continue;
    }
    if (startsAddress(text, at, kinds)) {
      tokens += 1;
      parts += 1;
      if (firstOpen !== undefined) steps += tokens - firstOpen;
    }
    if (!isAsciiPunctuation(text.charCodeAt(at))) {
      at += 1;
      continue;
    }
    if (char === "*" || char === "_" || char === "~" || char === "`") {
      let end = at + 1;
      while (text[end] === char) end += 1;
      tokens += end - at;
      marks += end - at;
      if (char === "`") {
        ticks.push([at, end - at]);
        parts += 1;
      } else {
        if (char === "~") parts += 1;
        if (
          char !== "_" ||
          !(WORD_CHARACTER.test(text[at - 1] ?? "") && WORD_CHARACTER.test(text[end] ?? ""))
        ) {
          closers += 1;
        }
      }
      at = end;
      continue;
    }
    tokens += 1;
    switch (char) {
      case "!":
        parts += 1;
        if (text[at + 1] === "[") marks += 1;
        break;
      case "&":
        parts += 1;
        CHARACTER_REFERENCE.lastIndex = at;
        if (CHARACTER_REFERENCE.test(text)) marks += 1;
        break;
      case "<":
        parts += 1;
        marks += 1;
        ahead += text.length - at;
        break;
      case "\\":
        parts += 1;
        marks += 1;
        break;
      case "[":
        parts += 1;
        marks += 1;
        opens.push(at);
        firstOpen ??= tokens;
        break;
      case "]":
        parts += 1;
        marks += 1;
        closes.push(at);
        closers += 1;
        if (text[at + 1] === "(") ahead += text.length - at;
        break;
      case "@":
        marks += 1;
        break;
      case ":":
        if (text.startsWith("//", at + 1)) {
          marks += 1;
          ahead += text.length - at;
        }
        break;
      case ".":
        if (text.slice(Math.max(0, at - 3), at).toLowerCase() === "www") {
          marks += 1;
          ahead += text.length - at;
        }
        break;
      default:
        break;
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
  for (let index = 0; index < opens.length && index < closes.length; index += 1) {
    const reach = (closes[closes.length - 1 - index] ?? 0) - (opens[index] ?? 0);
    if (reach <= 0) break;
    ahead += reach;
  }
  return {
    back: closers * tokens,
    ahead,
    joins: (Math.min(parts, marks) + suffixes) * tokens + steps,
  };
}

/** A run of a file's lines, from `start` up to `end`. */
type Span = readonly [start: number, end: number];

/** Lines Markdown reads as code or raw HTML rather than passages, from an opening line on. */
type CodeBlock =
  | {
      readonly kind: "fence";
      /** The column the opening line starts at. */
      readonly indent: number;
      readonly mark: string;
      readonly length: number;
    }
  | { readonly kind: "html"; readonly indent: number; readonly end: RegExp }
  | { readonly kind: "html-to-blank"; readonly indent: number };

/**
 * What a line may open: a block of code or raw HTML, raw HTML that ends on
 * the same line, or a tag that may open raw HTML running to the next blank
 * line or may be text.
 */
type Opening = CodeBlock | { readonly kind: "html-closed" } | { readonly kind: "tag" };

/**
 * Raw HTML that runs until a line holding its end, blank lines included, and
 * where on its first line its end is looked for: a comment's end may take
 * the dashes of its start (`<!-->`), and an instruction's its `?` (`<?>`).
 */
const RAW_HTML: ReadonlyArray<readonly [opens: RegExp, ends: RegExp, from: number | undefined]> = [
  [
    /^<(?:pre|script|style|textarea)(?:[\t >]|$)/iu,
    /<\/(?:pre|script|style|textarea)>/iu,
    undefined,
  ],
  [/^<!--/u, /-->/u, 2],
  [/^<\?/u, /\?>/u, 1],
  [/^<![A-Za-z]/u, />/u, undefined],
  [/^<!\[CDATA\[/u, /\]\]>/u, undefined],
];

/** A tag that opens raw HTML running to the next blank line. */
const BLOCK_TAG =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\t >]|\/>|$)/iu;

const isBlank = (line: string): boolean => /^[\t ]*$/u.test(line);

/** How many columns a line is indented, a tab reaching the next multiple of four. */
function columnsOf(line: string): number {
  let column = 0;
  for (const char of line) {
    if (char === " ") column += 1;
    else if (char === "\t") column += 4 - (column % 4);
    else break;
  }
  return column;
}

/** What the text at `at` may open; `indent` is the column the line starts at. */
function openingAt(line: string, at: number, indent: number): Opening | undefined {
  const char = line[at];
  if (char === "`" || char === "~") {
    let end = at;
    while (line[end] === char) end += 1;
    if (end - at < 3 || (char === "`" && line.includes("`", end))) return undefined;
    return { kind: "fence", indent, mark: char, length: end - at };
  }
  if (char !== "<") return undefined;
  const rest = line.slice(at);
  for (const [opens, ends, from] of RAW_HTML) {
    const opened = opens.exec(rest);
    if (opened === null) continue;
    return ends.test(rest.slice(from ?? opened[0].length))
      ? { kind: "html-closed" }
      : { kind: "html", indent, end: ends };
  }
  if (BLOCK_TAG.test(rest)) return { kind: "html-to-blank", indent };
  return rest.trimEnd().endsWith(">") ? { kind: "tag" } : undefined;
}

/**
 * Whether a line closes a code fence: `closes` when it does however the
 * fence's indent is read, `unsure` when it does only if the fence sits in a
 * list item, so it may close it or be code.
 */
function fenceCloser(
  line: string,
  fence: { readonly indent: number; readonly mark: string; readonly length: number },
): "closes" | "unsure" | undefined {
  let at = 0;
  while (line[at] === " " || line[at] === "\t") at += 1;
  let end = at;
  while (line[end] === fence.mark) end += 1;
  if (end - at < fence.length || !isBlank(line.slice(end))) return undefined;
  const indent = columnsOf(line);
  if (indent <= 3) return "closes";
  return indent <= fence.indent + 3 ? "unsure" : undefined;
}

/** Where a line's text starts past its indent, quote marks, and list markers. */
function pastContainers(line: string): number {
  let at = 0;
  for (;;) {
    const char = line[at];
    if (char === " " || char === "\t" || char === ">") {
      at += 1;
      continue;
    }
    const width = listMarkerWidth(line, at);
    if (width === undefined) return at;
    at += width;
  }
}

/**
 * Where a line's own text starts past its quote marks, with up to three
 * spaces before each, or `undefined` when it is indented further or by a tab,
 * where it may carry a paragraph on.
 */
function pastQuotes(line: string): number | undefined {
  let at = 0;
  for (;;) {
    const from = at;
    while (line[at] === " ") at += 1;
    if (at - from > 3 || line[at] === "\t") return undefined;
    if (line[at] !== ">") return at;
    at += 1;
    if (line[at] === " ") at += 1;
  }
}

function isHeadingAt(line: string, at: number): boolean {
  let end = at;
  while (line[end] === "#") end += 1;
  const after = line[end];
  return end > at && end - at <= 6 && (after === undefined || after === " " || after === "\t");
}

/** Whether a line opens a list item that ends any paragraph before it: a bullet, or a `1.`, with text after it. */
function opensItem(line: string, at: number): boolean {
  const char = line[at];
  let end: number;
  if (char === "-" || char === "+" || char === "*") end = at + 1;
  else if (char === "1" && (line[at + 1] === "." || line[at + 1] === ")")) end = at + 2;
  else return false;
  if (line[end] !== " " && line[end] !== "\t") return false;
  return !isBlank(line.slice(end)) && !isRule(line, at);
}

/**
 * Whether a line can be nothing but a table's row once a table is open: at
 * most three spaces in, opening nothing else.
 */
function isRowLine(line: string): boolean {
  let at = 0;
  while (at < 3 && line[at] === " ") at += 1;
  const first = line[at];
  if (first === undefined || first === " " || first === "\t") return false;
  if ("#*-_=<`~>+[".includes(first)) return false;
  return listMarkerWidth(line, at) === undefined;
}

/** How many cells a line holds as a table's header row, as the parser counts them, or `undefined` when it cannot head one. */
function headerCells(line: string): number | undefined {
  let cells = 0;
  let parts = line.startsWith("|") ? 0 : 1;
  let open = parts === 1;
  for (let at = 0; at < line.length;) {
    const char = line[at];
    if (char === " " || char === "\t") {
      at += 1;
      continue;
    }
    parts += 1;
    if (open) {
      open = false;
      cells += 1;
    }
    if (char === "|") {
      open = true;
      at += 1;
      continue;
    }
    // A cell's text runs to a space or a pipe; `\\` and `\|` are text.
    while (at < line.length && line[at] !== " " && line[at] !== "\t" && line[at] !== "|") {
      at += line[at] === "\\" && (line[at + 1] === "\\" || line[at + 1] === "|") ? 2 : 1;
    }
  }
  return parts > 1 ? cells : undefined;
}

/** How many cells a line holds as a table's delimiter row, or `undefined` when it is not one. */
function delimiterCells(line: string): number | undefined {
  let at = 0;
  while (at < 3 && line[at] === " ") at += 1;
  // A `-` and a space would open a list item instead.
  const next = line[at + 1];
  if (line[at] === "-" && (next === undefined || next === " " || next === "\t")) return undefined;
  const skipSpace = (): void => {
    while (line[at] === " " || line[at] === "\t") at += 1;
  };
  let cells = 0;
  let edged = false;
  if (line[at] === "|") {
    edged = true;
    at += 1;
    skipSpace();
  } else if (line[at] !== "-" && line[at] !== ":") {
    return undefined;
  }
  while (at < line.length) {
    if (line[at] === ":") {
      edged = true;
      at += 1;
    }
    if (line[at] !== "-") return undefined;
    cells += 1;
    while (line[at] === "-") at += 1;
    if (line[at] === ":") {
      edged = true;
      at += 1;
    }
    skipSpace();
    if (at >= line.length) break;
    if (line[at] !== "|") return undefined;
    edged = true;
    at += 1;
    skipSpace();
  }
  return edged ? cells : undefined;
}

/**
 * The runs of a file's lines that hold its passages, read line by line
 * before the file is parsed, each passage within one run. A run ends where
 * Markdown always ends a passage: at a blank line or one holding only quote
 * marks, a heading, a rule, a list item that ends a paragraph, and each row
 * of a table. Code and raw HTML are left out where Markdown surely reads them
 * so. Where a line could be read two ways, runs are kept whole and code is
 * counted as text, which only counts more: once a block of code or raw HTML
 * might end other than where this reading ends it, nothing more is left out
 * and no table is read, and a table is read only from a header at the margin
 * where no paragraph can be open.
 */
function passageSpans(lines: ReadonlyArray<string>): ReadonlyArray<Span> {
  const spans: Span[] = [];
  let start: number | undefined;
  const close = (at: number): void => {
    if (start !== undefined) spans.push([start, at]);
    start = undefined;
  };
  const alone = (at: number): void => {
    close(at);
    spans.push([at, at + 1]);
  };
  /** Every block of code or raw HTML opened so far is known, and where it ends. */
  let sure = true;
  let block: CodeBlock | undefined;
  /** A tag may have opened raw HTML that runs to the next blank line. */
  let tag = false;
  let table = false;
  /** No paragraph is open, so a line at the margin starts afresh outside any quote or list. */
  let fresh = true;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const blank = isBlank(line);
    if (block !== undefined) {
      if (blank || columnsOf(line) >= block.indent) {
        if (block.kind === "fence") {
          const closer = fenceCloser(line, block);
          if (closer !== undefined) {
            block = undefined;
            if (closer === "closes") fresh = true;
            else sure = false;
          }
        } else if (block.kind === "html" ? block.end.test(line) : blank) {
          block = undefined;
          fresh = true;
        }
        continue;
      }
      // A line short of the block's indent may end a list item the block sat in, and the block with it.
      block = undefined;
      sure = false;
    }
    if (blank) {
      close(index);
      table = false;
      tag = false;
      fresh = true;
      continue;
    }
    const lineFresh = fresh;
    fresh = false;
    if (sure) {
      let margin = 0;
      while (line[margin] === " ") margin += 1;
      const inner = pastContainers(line);
      // What opens inside a quote ends with it, at the first line without a quote mark.
      const opening =
        margin <= 3 && line[margin] === ">" ? undefined : openingAt(line, inner, margin);
      if (opening !== undefined) {
        table = false;
        // At its margin, or indented as a list item's text may be, with no marker before it.
        const plain = inner === margin && margin <= 3 && !tag;
        if (opening.kind === "tag" || (opening.kind === "html-to-blank" && !plain)) {
          tag = true;
        } else if (opening.kind === "html-closed") {
          if (plain) {
            close(index);
            fresh = true;
            continue;
          }
        } else if (plain) {
          close(index);
          block = opening;
          continue;
        } else {
          sure = false;
        }
      }
    }
    if (table) {
      if (isRowLine(line)) {
        alone(index);
        continue;
      }
      table = false;
    }
    if (sure && !tag && lineFresh && line[0] !== " " && isRowLine(line)) {
      const cells = headerCells(line);
      const next = lines[index + 1];
      if (cells !== undefined && next !== undefined && delimiterCells(next) === cells) {
        alone(index);
        index += 1;
        table = true;
        continue;
      }
    }
    const at = pastQuotes(line);
    if (at === undefined) {
      start ??= index;
      continue;
    }
    if (isBlank(line.slice(at)) || isRule(line, at)) {
      close(index);
      fresh = true;
      continue;
    }
    if (isHeadingAt(line, at)) {
      alone(index);
      fresh = true;
      continue;
    }
    if (opensItem(line, at)) close(index);
    start ??= index;
  }
  close(lines.length);
  return spans;
}

/** Whether a file's passages ask more of the parser's marks than Octant reads. */
function marksPastBound(lines: ReadonlyArray<string>, kinds: AddressKinds): boolean {
  let back = 0;
  let ahead = 0;
  let joins = 0;
  for (const [start, end] of passageSpans(lines)) {
    const work = passageWork(lines.slice(start, end).join("\n"), kinds);
    back += work.back;
    ahead += work.ahead;
    joins += work.joins;
    if (back > MAX_LOOK_BACK || ahead > MAX_LOOK_AHEAD || joins > MAX_JOINS) return true;
  }
  return false;
}

/**
 * The most lookups a file's link marks may ask of the parser. Each `]` that
 * may close a link or a footnote's mark, and each definition, is looked up
 * among the definitions read before it one at a time, so a file asks its `]`
 * times its definitions, each definition counted at its `]:`.
 */
const MAX_LABEL_WORK = 32_000_000;

function labelWorkPast(text: string, limit: number): boolean {
  let closes = 0;
  let definitions = 0;
  for (let at = text.indexOf("]"); at !== -1; at = text.indexOf("]", at + 1)) {
    closes += 1;
    if (text[at + 1] === ":") definitions += 1;
  }
  return closes * definitions > limit;
}

/**
 * The most table cells a Markdown file may hold, each row counted as a cell
 * too. The parser looks up each edit it makes to a cell among all the edits
 * it has made to the file's tables, so its work grows with the square of the
 * cells; a full Canvas table of three columns, 1,024 rows, stays inside.
 */
export const CANVAS_MARKDOWN_IMPORT_MAX_TABLE_CELLS = 4_200;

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
 * changelog of lists asks about a third of it.
 */
const MAX_LIST_WORK = 64_000_000;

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

/** The node types that hold a passage's text: every text node sits in one. */
const PASSAGES: ReadonlySet<string> = new Set(["paragraph", "heading", "tableCell"]);

/**
 * The most work linking a file's bare addresses may ask, counted on the
 * parsed tree before any is linked. Only a passage that holds an address's
 * mark (`@`, `://`, or `www.`) is searched, as a tree of its own; each of its
 * texts outside a link is searched (see `searchWork`), and each text, and
 * each node it sits in within the passage, is found among its siblings one
 * at a time, once for web addresses and once for email.
 */
const MAX_ADDRESS_WORK = 32_000_000;

const ADDRESS_MARK = /@|:\/\/|www\./iu;

/** The marks the search for a web address takes off its end, and reads a run of to do so. */
const ADDRESS_TRAIL: ReadonlySet<string> = new Set(Array.from("!\"&'),.:;<>?]}"));

/**
 * What searching one text for bare addresses asks, and how many it may find.
 * An email address is read from each place its name may start to the end of
 * its run of address characters, its `@` and domain included. A web address
 * is read from each `://` or `www.` to the next space, then once more for
 * each `(` it holds and for each mark of its longest run of closing marks.
 */
function searchWork(value: string): { readonly work: number; readonly found: number } {
  let work = value.length;
  let found = 0;
  let run = 0;
  let starts = 0;
  for (let at = 0; at <= value.length; at += 1) {
    const code = value.charCodeAt(at);
    if (isAddressCharacter(code) || code === 64) {
      run += 1;
      if (run === 1 || !isAsciiAlphanumeric(code)) starts += 1;
      if (code === 64) found += 1;
    } else {
      work += starts * run;
      run = 0;
      starts = 0;
    }
  }
  for (const word of value.split(/[\t\n\r ]/u)) {
    const lower = word.toLowerCase();
    let marks = 0;
    for (const mark of ["://", "www."]) {
      for (let at = lower.indexOf(mark); at !== -1; at = lower.indexOf(mark, at + 1)) marks += 1;
    }
    if (marks === 0) continue;
    found += marks;
    let opens = 0;
    let longest = 0;
    let trail = 0;
    for (const char of word) {
      if (char === "(") opens += 1;
      trail = ADDRESS_TRAIL.has(char) ? trail + 1 : 0;
      longest = Math.max(longest, trail);
    }
    work += marks * word.length * (2 + opens + longest);
  }
  return { work, found };
}

/** What linking a passage's bare addresses asks, or `undefined` when it holds no address's mark and is left alone. */
function addressWork(passage: MdNode): number | undefined {
  let marked = false;
  let search = 0;
  let found = 0;
  let texts = 0;
  let lookups = 0;
  const stack: Array<readonly [node: MdNode, path: number, linked: boolean]> = [
    [passage, 0, false],
  ];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [node, path, linked] = next;
    if (node.type === "text") {
      texts += 1;
      lookups += path;
      if (linked) continue;
      const value = node.value ?? "";
      if (ADDRESS_MARK.test(value)) marked = true;
      const searched = searchWork(value);
      search += searched.work;
      found += searched.found;
      continue;
    }
    const inLink = linked || node.type === "link" || node.type === "linkReference";
    const children = node.children ?? [];
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index];
      if (child !== undefined) stack.push([child, path + index, inLink]);
    }
  }
  // Each address linked adds up to two siblings before the texts after it.
  return marked ? search + 2 * lookups + 4 * found * (texts + found) : undefined;
}

/**
 * Links a tree's bare addresses a passage at a time, as the parser links them
 * across the tree, once what that asks is counted: `false`, with nothing
 * linked, when it asks more than Octant reads.
 */
function linkAddresses(tree: MdNode): boolean {
  let work = 0;
  const marked: MdNode[] = [];
  for (const passage of nodesOf(tree, PASSAGES)) {
    const asked = addressWork(passage);
    if (asked === undefined) continue;
    work += asked;
    if (work > MAX_ADDRESS_WORK) return false;
    marked.push(passage);
  }
  for (const passage of marked) {
    // A tree of its own, so each node is found among its siblings within the passage.
    const root = { type: "root", children: [passage] };
    for (const transform of treeTransforms) transform(root);
  }
  return true;
}

/**
 * The most work writing a file's text back to Markdown may ask, counted on
 * the tree before it is written. The writer looks up each character it may
 * escape among those of the same text found before it, so a text costs the
 * square of those characters, and it escapes each address, title, label, and
 * code language whole. A text is written in pieces of about 256 characters,
 * cut only between two letters, where no escaping rule reads, so a piece
 * costs the square of its own. An inline code span is rewritten for each line
 * it spans, and searched once for each length of backtick run it holds in a
 * row from one.
 */
const MAX_WRITE_WORK = 64_000_000;
const PIECE_LENGTH = 256;

/** Characters some escaping rule of the writer names, wherever they sit. */
const ESCAPABLE: ReadonlySet<string> = new Set(Array.from("\t\n\r !\"#&'()*+-.:<=>@[\\]_`|~"));
/** Characters the writer may escape in an address. */
const URL_ESCAPABLE: ReadonlySet<string> = new Set(Array.from("\t\n\r #&()<>\\"));
/** Characters the writer escapes in a text wherever they sit. */
const ALWAYS_ESCAPED: ReadonlySet<string> = new Set(Array.from("\n\r*[_`|~"));

const isLineEnd = (char: string | undefined): boolean => char === "\n" || char === "\r";
const isWordCharacter = (char: string | undefined): boolean =>
  char !== undefined && /^\w$/u.test(char);

/** Whether the writer may escape the text character at `at`, by the rules that read its neighbours. */
function mayEscape(value: string, at: number, lineStart: boolean): boolean {
  const char = value[at] ?? "";
  const before = value[at - 1];
  const after = value[at + 1];
  // A neighbour past either end of the text, or a line's start, may meet any rule.
  if (at === 0 || at === value.length - 1 || lineStart) return ESCAPABLE.has(char);
  if (ALWAYS_ESCAPED.has(char)) return true;
  switch (char) {
    case " ":
    case "\t":
      return isLineEnd(before) || isLineEnd(after);
    case "!":
      return after === "[";
    case "#":
    case "\\":
      return isLineEnd(after);
    case "&":
      return after === "#" || isAsciiAlpha(value.charCodeAt(at + 1));
    case "(":
      return before === "]";
    case "<":
      return after !== undefined && /^[!/?A-Za-z]$/u.test(after);
    case "@":
      return (
        (isWordCharacter(before) || before === "+" || before === "-" || before === ".") &&
        (isWordCharacter(after) || after === "-" || after === ".")
      );
    case ".":
      return (
        (before === "W" || before === "w") &&
        (isWordCharacter(after) || after === "-" || after === ".")
      );
    case ":":
      return (before === "p" || before === "s") && after === "/";
    default:
      return false;
  }
}

/** The pieces a text is written in, cut only between two letters, where no escaping rule reads. */
function textPieces(value: string): ReadonlyArray<Span> {
  const isPlain = (code: number): boolean => isAsciiAlpha(code) || code >= 128;
  const pieces: Span[] = [];
  let start = 0;
  for (let at = PIECE_LENGTH; at < value.length;) {
    if (isPlain(value.charCodeAt(at - 1)) && isPlain(value.charCodeAt(at))) {
      pieces.push([start, at]);
      start = at;
      at += PIECE_LENGTH;
    } else {
      at += 1;
    }
  }
  pieces.push([start, value.length]);
  return pieces;
}

/** What escaping a text asks, piece by piece. */
function textWork(value: string): number {
  let work = value.length;
  let lineStart = false;
  for (const [start, end] of textPieces(value)) {
    let escapable = 0;
    for (let at = start; at < end; at += 1) {
      const char = value[at];
      if (mayEscape(value, at, lineStart)) escapable += 1;
      // A rule for a line's start reads past its indent and any digits.
      if (isLineEnd(char)) lineStart = true;
      else if (char !== " " && char !== "\t" && !(char !== undefined && /^\d$/u.test(char))) {
        lineStart = false;
      }
    }
    work += escapable * escapable;
  }
  return work;
}

/** What escaping a value written whole asks. */
function wholeWork(value: string, escapable: ReadonlySet<string> = ESCAPABLE): number {
  let count = 0;
  for (const char of value) if (escapable.has(char)) count += 1;
  return value.length + count * count;
}

/** What writing an inline code span asks. */
function inlineCodeWork(value: string): number {
  let lineEnds = 0;
  const runs = new Set<number>();
  for (let at = 0; at < value.length;) {
    if (value[at] === "`") {
      let end = at;
      while (value[end] === "`") end += 1;
      runs.add(end - at);
      at = end;
      continue;
    }
    if (isLineEnd(value[at])) lineEnds += 1;
    at += 1;
  }
  let missing = 1;
  while (runs.has(missing)) missing += 1;
  return value.length * (missing + lineEnds + 1);
}

/** The nodes whose values the writer escapes or searches. */
const WRITTEN: ReadonlySet<string> = new Set([
  "text",
  "inlineCode",
  "link",
  "code",
  "footnoteReference",
  "footnoteDefinition",
]);

/** The parts the import makes without writing Markdown. */
const UNWRITTEN: ReadonlySet<string> = new Set(["heading", "code", "thematicBreak", "table"]);

/** What writing the parts of `nodes` that become Markdown asks of the writer. */
function writeWork(nodes: ReadonlyArray<MdNode>): number {
  let work = 0;
  for (const node of nodes) {
    if (UNWRITTEN.has(node.type)) continue;
    for (const each of nodesOf(node, WRITTEN)) {
      switch (each.type) {
        case "text":
          work += textWork(each.value ?? "");
          break;
        case "inlineCode":
          work += inlineCodeWork(each.value ?? "");
          break;
        case "link":
          work += wholeWork(each.url ?? "", URL_ESCAPABLE) + wholeWork(each.title ?? "");
          break;
        case "code":
          work += wholeWork(each.lang ?? "") + wholeWork(each.meta ?? "");
          break;
        default:
          work += wholeWork(each.label ?? each.identifier ?? "");
      }
    }
  }
  return work;
}

/** What the writer passes a text's handler: its own escaping, and the characters around the text. */
interface WriteState {
  safe(value: string, info: WriteInfo): string;
}
interface WriteInfo {
  readonly before: string;
  readonly after: string;
}

/**
 * A text written in pieces (see `textPieces`), each escaped with the
 * characters around it, which the writer's rules read one at a time, so it
 * reads as the whole text escaped at once does.
 */
function writeText(node: MdNode, _parent: unknown, state: WriteState, info: WriteInfo): string {
  const value = node.value ?? "";
  const pieces = textPieces(value);
  if (pieces.length === 1) return state.safe(value, info);
  return pieces
    .map(([start, end], index) =>
      state.safe(value.slice(start, end), {
        ...info,
        before: index === 0 ? info.before : value.charAt(start - 1),
        after: index === pieces.length - 1 ? info.after : value.charAt(end),
      }),
    )
    .join("");
}

/**
 * The most text a file's footnote copies may add, what a Canvas holds: past
 * it, a block that cites a note already shown keeps its mark without a copy.
 */
const MAX_NOTE_COPIES = CANVAS_MAX_TEXT_BYTES;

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
    {
      bullet: "-",
      fences: true,
      extensions: registered["toMarkdownExtensions"] ?? [],
      handlers: { text: writeText },
    },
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
  const tooManyMarks = {
    ok: false,
    reason: "too-large",
    message:
      "This Markdown file has a passage with more emphasis, links, or code than Octant reads.",
  } as const;
  // Markdown ends a line at a line feed, a carriage return, or both, and reads past a byte order mark.
  const lines = text.replace(/^\uFEFF/u, "").split(/\r\n|\r|\n/u);
  if (containersDeeperThan(lines, CANVAS_MARKDOWN_IMPORT_MAX_DEPTH)) return tooDeep;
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
  if (labelWorkPast(text, MAX_LABEL_WORK)) return tooManyMarks;
  const kinds = addressKindsOf(text);
  if (marksPastBound(lines, kinds)) return tooManyMarks;
  let tree: unknown;
  try {
    tree = parserFor(kinds).parser?.(text);
  } catch (error) {
    // The parser's own walk can overflow on nesting far past the bound.
    if (error instanceof RangeError) return tooDeep;
    throw error;
  }
  if (!isNode(tree)) throw new Error("The Markdown parser is not registered.");
  if (deeperThan(tree, CANVAS_MARKDOWN_IMPORT_MAX_DEPTH)) return tooDeep;
  if (!linkAddresses(tree)) return tooManyMarks;
  const found = { images: 0, markup: 0 };
  const kept = withoutLoads(tree, found, linkDefinitions(tree));
  const top = kept?.children ?? [];
  if (writeWork(top) > MAX_WRITE_WORK) return tooManyMarks;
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
  /** Notes some block already carries, and how much text copies of them have added. */
  const shown = new Set<string>();
  let copied = 0;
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
    // A note not yet shown is always carried; a copy only while copies stay inside their bound.
    const adding = (skip: ReadonlySet<string>): ReadonlyArray<string> => {
      let room = MAX_NOTE_COPIES - copied;
      return citing.filter((identifier) => {
        if (skip.has(identifier)) return false;
        if (!shown.has(identifier)) return true;
        const length = noteText(identifier).length;
        if (length > room) return false;
        room -= length;
        return true;
      });
    };
    const written = (added: ReadonlyArray<string>) =>
      [markdown, ...added.map(noteText)].filter((part) => part.length > 0).join("\n\n");
    let added = adding(carried);
    let text = written(added);
    if (text.length === 0) return text;
    if (!canvasImportTextJoins(runLength, text.length)) {
      carried = new Set<string>();
      runLength = 0;
      added = adding(carried);
      text = written(added);
    }
    for (const identifier of added) {
      if (shown.has(identifier)) copied += noteText(identifier).length;
      shown.add(identifier);
      carried.add(identifier);
    }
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
