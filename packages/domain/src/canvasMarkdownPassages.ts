/**
 * Reading a Markdown file's lines as its parser reads their blocks, before
 * the file is parsed, to find the runs of lines its passages sit in: the text
 * the parser reads marks in. Each line is matched against the quotes, list
 * items, and footnotes open before it, as the parser matches it, and read as
 * the parser reads what they hold, so code and raw HTML are left out wherever
 * the parser reads them so, each row of a table is a passage of its own, and
 * a paragraph runs on to a blank line or to the block that ends it.
 *
 * A line that carries a quoted or listed paragraph on without the quote's
 * marks or the item's indent, a lazy line, makes the parser look back over
 * the paragraph's lines read so far, and what that asks is counted too.
 *
 * An underline below a paragraph that begins with `[` ends a heading only if
 * the paragraph holds more than link definitions, which only the parse
 * tells, so both readings are followed from there and a run is kept wherever
 * either holds a passage. Each passage the parser reads sits within one run.
 */

/** A run of a file's lines, from `start` up to `end`. */
export type Span = readonly [start: number, end: number];

/** A line as the parser reads its indent, each tab widened to the next multiple of four columns. */
interface Line {
  readonly text: string;
  /** Where the line's last character other than a space ends: from there on, the line is blank. */
  readonly end: number;
}

/** A list and the item of it a line is in. */
interface ListBlock {
  readonly kind: "list";
  readonly ordered: boolean;
  /** A bullet list's mark, or the `.` or `)` after an ordered list's numbers. */
  readonly marker: string;
  /** How many spaces in, past the blocks the list sits in, a line carries the item on. */
  readonly size: number;
  /** The item began on a blank line. */
  readonly blankStart: boolean;
  /** A blank line followed an item that began on one, so no later line carries it on. */
  readonly blankAfter: boolean;
}

/** A quote, a list, or a footnote's definition that a line can sit in. */
type Block = { readonly kind: "quote" } | { readonly kind: "note" } | ListBlock;

/** Where raw HTML ends: on a line holding its end, or before a blank line. */
type HtmlEnding = "raw" | "comment" | "instruction" | "declaration" | "cdata" | "blank";

interface ParagraphOpen {
  readonly kind: "paragraph";
  /** The line it started on. */
  readonly from: number;
  /** It started with `[`, so it may hold nothing but link definitions. */
  readonly bracket: boolean;
}

interface FenceOpen {
  readonly kind: "fence";
  readonly mark: string;
  readonly length: number;
}

interface HtmlOpen {
  readonly kind: "html";
  readonly ending: HtmlEnding;
}

/**
 * What the parser holds open as a line ends: a paragraph, code, raw HTML, or
 * a table, or a table's header row waiting on its delimiter row.
 */
type Open =
  | { readonly kind: "nothing" }
  | ParagraphOpen
  | FenceOpen
  | HtmlOpen
  | { readonly kind: "indented" }
  | { readonly kind: "table" }
  | { readonly kind: "delimiter" };

/** One way of reading the file so far. */
interface Reading {
  readonly blocks: ReadonlyArray<Block>;
  readonly open: Open;
  /** What the lazy lines read so far ask of the parser. */
  readonly lazy: number;
}

/** What a line is to a reading: no passage's text, a passage's first line, or a passage's next line. */
type Verdict = "none" | "start" | "continue";

interface Step {
  readonly verdict: Verdict;
  readonly reading: Reading;
}

/** The line a reading reads, among the file's lines. */
interface Place {
  readonly lines: ReadonlyArray<Line>;
  readonly index: number;
  readonly lazy: number;
}

export type MarkdownPassages =
  | {
      readonly kind: "read";
      /** The runs of lines the file's passages sit in, each passage within one. */
      readonly spans: ReadonlyArray<Span>;
      /** What the file's lazy lines ask of the parser: two steps back for each line of the paragraph read before. */
      readonly lazy: number;
    }
  | { readonly kind: "too-deep" };

const QUOTE: Block = { kind: "quote" };
const NOTE: Block = { kind: "note" };
const NOTHING: Open = { kind: "nothing" };
const INDENTED: Open = { kind: "indented" };
const TABLE: Open = { kind: "table" };
const DELIMITER: Open = { kind: "delimiter" };

/**
 * The most readings followed at once. Two readings come together again at
 * the next blank line, so a written document holds at most a few; past this,
 * the rest of the file is read as one run.
 */
const MAX_READINGS = 16;

/** Tag names that open raw HTML running to the line that closes them. */
const RAW_NAMES: ReadonlySet<string> = new Set(["pre", "script", "style", "textarea"]);

/** Tag names that open raw HTML running to the next blank line. */
const BLOCK_NAMES: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "base",
  "basefont",
  "blockquote",
  "body",
  "caption",
  "center",
  "col",
  "colgroup",
  "dd",
  "details",
  "dialog",
  "dir",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "frame",
  "frameset",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "header",
  "hr",
  "html",
  "iframe",
  "legend",
  "li",
  "link",
  "main",
  "menu",
  "menuitem",
  "nav",
  "noframes",
  "ol",
  "optgroup",
  "option",
  "p",
  "param",
  "search",
  "section",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "title",
  "tr",
  "track",
  "ul",
]);

const isDigit = (code: number): boolean => code >= 48 && code <= 57;
const isAlpha = (char: string): boolean => /^[A-Za-z]$/u.test(char);
const isAlphanumeric = (char: string): boolean => /^[\dA-Za-z]$/u.test(char);

function lineOf(raw: string): Line {
  let text = raw;
  let tab = raw.indexOf("\t");
  if (tab !== -1) {
    text = "";
    let from = 0;
    while (tab !== -1) {
      text += raw.slice(from, tab);
      text += " ".repeat(4 - (text.length % 4));
      from = tab + 1;
      tab = raw.indexOf("\t", from);
    }
    text += raw.slice(from);
  }
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 32) end -= 1;
  return { text, end };
}

/** How many spaces a line holds from `at`, counted up to `most`. */
function spacesAt(line: Line, at: number, most = Number.POSITIVE_INFINITY): number {
  let count = 0;
  while (count < most && line.text.charCodeAt(at + count) === 32) count += 1;
  return count;
}

const blankFrom = (line: Line, at: number): boolean => at >= line.end;

/** Whether a line, from `index`, is a rule (`- - -`, `***`, `___`). */
export function isRule(line: string, index: number): boolean {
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

function isHeadingAt(text: string, at: number): boolean {
  let end = at;
  while (text[end] === "#") end += 1;
  const after = text[end];
  return end > at && end - at <= 6 && (after === undefined || after === " ");
}

/** Whether a line, from `at`, underlines a paragraph as a heading: a run of `=` or of `-`, then only spaces. */
function isUnderline(line: Line, at: number): boolean {
  const mark = line.text[at];
  if (mark !== "=" && mark !== "-") return false;
  let end = at;
  while (line.text[end] === mark) end += 1;
  return blankFrom(line, end);
}

/** The fence a line opens at `at`: three or more backticks with no backtick after, or three or more tildes. */
function fenceAt(text: string, at: number): FenceOpen | undefined {
  const mark = text[at];
  if (mark !== "`" && mark !== "~") return undefined;
  let end = at;
  while (text[end] === mark) end += 1;
  if (end - at < 3 || (mark === "`" && text.includes("`", end))) return undefined;
  return { kind: "fence", mark, length: end - at };
}

/** Whether a line closes a fence: up to three spaces in, a run of its mark at least as long, then only spaces. */
function closesFence(line: Line, at: number, fence: FenceOpen): boolean {
  const indent = spacesAt(line, at, 4);
  if (indent > 3) return false;
  let end = at + indent;
  while (line.text[end] === fence.mark) end += 1;
  return end - at - indent >= fence.length && blankFrom(line, end);
}

type HtmlState = "text" | "comment" | "raw-open" | "raw-end" | "cdata" | "declaration";

/** Whether raw HTML ends on a line, read from `from` in `state`, as the parser looks for its end. */
function htmlEnds(ending: HtmlEnding, text: string, from: number, state: HtmlState): boolean {
  let now = state;
  let name = "";
  for (let at = from; at < text.length;) {
    const char = text.charAt(at);
    switch (now) {
      case "text":
        at += 1;
        if (char === "-" && ending === "comment") now = "comment";
        else if (char === "<" && ending === "raw") now = "raw-open";
        else if (char === ">" && ending === "declaration") return true;
        else if (char === "?" && ending === "instruction") now = "declaration";
        else if (char === "]" && ending === "cdata") now = "cdata";
        break;
      case "comment":
        if (char === "-") {
          at += 1;
          now = "declaration";
        } else now = "text";
        break;
      case "raw-open":
        if (char === "/") {
          at += 1;
          name = "";
          now = "raw-end";
        } else now = "text";
        break;
      case "raw-end":
        if (char === ">" && RAW_NAMES.has(name.toLowerCase())) return true;
        if (isAlpha(char) && name.length < 8) {
          at += 1;
          name += char;
        } else now = "text";
        break;
      case "cdata":
        if (char === "]") {
          at += 1;
          now = "declaration";
        } else now = "text";
        break;
      case "declaration":
        if (char === ">") return true;
        if (char === "-" && ending === "comment") at += 1;
        else now = "text";
        break;
    }
  }
  return false;
}

type TagState =
  | "closing"
  | "name-before"
  | "name"
  | "name-after"
  | "value-before"
  | "quoted"
  | "unquoted"
  | "quoted-after"
  | "end";

/**
 * Whether a tag read from `from`, past its name, completes a line as the
 * parser reads a tag that opens raw HTML of any other name: its attributes,
 * a `>`, then only spaces.
 */
function tagCompletesLine(line: Line, from: number, closing: boolean): boolean {
  const { text } = line;
  let now: TagState = closing ? "closing" : "name-before";
  let quote = "";
  for (let at = from; ;) {
    const char = text.charAt(at);
    switch (now) {
      case "closing":
        if (char === " ") at += 1;
        else now = "end";
        break;
      case "name-before":
        if (char === "/") {
          at += 1;
          now = "end";
        } else if (char === ":" || char === "_" || isAlpha(char)) {
          at += 1;
          now = "name";
        } else if (char === " ") at += 1;
        else now = "end";
        break;
      case "name":
        if (char === "-" || char === "." || char === ":" || char === "_" || isAlphanumeric(char)) {
          at += 1;
        } else now = "name-after";
        break;
      case "name-after":
        if (char === "=") {
          at += 1;
          now = "value-before";
        } else if (char === " ") at += 1;
        else now = "name-before";
        break;
      case "value-before":
        if (char === "" || char === "<" || char === "=" || char === ">" || char === "`") {
          return false;
        }
        if (char === '"' || char === "'") {
          at += 1;
          quote = char;
          now = "quoted";
        } else if (char === " ") at += 1;
        else now = "unquoted";
        break;
      case "quoted":
        if (char === "") return false;
        at += 1;
        if (char === quote) now = "quoted-after";
        break;
      case "unquoted":
        if (char === "" || "\"'/<=>` ".includes(char)) now = "name-after";
        else at += 1;
        break;
      case "quoted-after":
        if (char !== "/" && char !== ">" && char !== " ") return false;
        now = "name-before";
        break;
      case "end":
        return char === ">" && blankFrom(line, at + 1);
    }
  }
}

/**
 * The raw HTML a line opens at `at`, as the parser reads its start, and
 * whether it ends on the same line. A tag of no known name opens it only on a
 * line of its own, and only where it does not interrupt a paragraph, unless
 * the line is lazy; the parser reads the next line before it knows such a
 * tag interrupts one.
 */
function htmlAt(
  line: Line,
  at: number,
  interrupt: boolean,
  lazy: boolean,
):
  | { readonly ending: HtmlEnding; readonly closed: boolean; readonly unnamed: boolean }
  | undefined {
  const { text } = line;
  if (text[at] !== "<") return undefined;
  let next = at + 1;
  const first = text.charAt(next);
  const ends = (ending: HtmlEnding, from: number, state: HtmlState) => ({
    ending,
    closed: htmlEnds(ending, text, from, state),
    unnamed: false,
  });
  if (first === "!") {
    next += 1;
    const second = text.charAt(next);
    if (second === "-") {
      return text[next + 1] === "-" ? ends("comment", next + 2, "declaration") : undefined;
    }
    if (second === "[") {
      return text.startsWith("CDATA[", next + 1) ? ends("cdata", next + 7, "text") : undefined;
    }
    return isAlpha(second) ? ends("declaration", next + 1, "declaration") : undefined;
  }
  if (first === "?") return ends("instruction", next + 1, "declaration");
  const closing = first === "/";
  if (closing) next += 1;
  if (!isAlpha(text.charAt(next))) return undefined;
  let end = next + 1;
  while (text[end] === "-" || isAlphanumeric(text.charAt(end))) end += 1;
  const after = text.charAt(end);
  if (after !== "" && after !== "/" && after !== ">" && after !== " ") return undefined;
  const name = text.slice(next, end).toLowerCase();
  if (after !== "/" && !closing && RAW_NAMES.has(name)) return ends("raw", end, "text");
  if (BLOCK_NAMES.has(name)) {
    return after === "/" && text[end + 1] !== ">"
      ? undefined
      : { ending: "blank", closed: false, unnamed: false };
  }
  if (interrupt && !lazy) return undefined;
  return tagCompletesLine(line, end, closing)
    ? { ending: "blank", closed: false, unnamed: true }
    : undefined;
}

/** How many cells a line holds as a table's header row, read from `from`, or `undefined` when it cannot head one. */
function headerCells(text: string, from: number): number | undefined {
  let cells = 0;
  let parts = text[from] === "|" ? 0 : 1;
  let open = parts === 1;
  for (let at = from; at < text.length;) {
    const char = text[at];
    if (char === " ") {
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
    while (at < text.length && text[at] !== " " && text[at] !== "|") {
      at += text[at] === "\\" && (text[at + 1] === "\\" || text[at + 1] === "|") ? 2 : 1;
    }
  }
  return parts > 1 ? cells : undefined;
}

/** How many cells a line holds as a table's delimiter row, read from `from`, or `undefined` when it is not one. */
function delimiterCells(text: string, from: number): number | undefined {
  let at = from;
  while (at - from < 3 && text[at] === " ") at += 1;
  // A `-` and a space would open a list item instead.
  const next = text[at + 1];
  if (text[at] === "-" && (next === undefined || next === " ")) return undefined;
  const skipSpace = (): void => {
    while (text[at] === " ") at += 1;
  };
  let cells = 0;
  let edged = false;
  if (text[at] === "|") {
    edged = true;
    at += 1;
    skipSpace();
  } else if (text[at] !== "-" && text[at] !== ":") {
    return undefined;
  }
  while (at < text.length) {
    if (text[at] === ":") {
      edged = true;
      at += 1;
    }
    if (text[at] !== "-") return undefined;
    cells += 1;
    while (text[at] === "-") at += 1;
    if (text[at] === ":") {
      edged = true;
      at += 1;
    }
    skipSpace();
    if (at >= text.length) break;
    if (text[at] !== "|") return undefined;
    edged = true;
    at += 1;
    skipSpace();
  }
  return edged ? cells : undefined;
}

interface Opened {
  readonly block: ListBlock;
  /** Where the item's text starts on the line. */
  readonly at: number;
}

/**
 * The list item a line opens at `from`, past up to three spaces, as the
 * parser reads one: a bullet, or up to nine digits and a `.` or `)`, then a
 * space or the line's end. An item that interrupts a paragraph has text and
 * a number of 1; one that follows another item of `list` keeps its marker.
 */
function itemAt(
  line: Line,
  from: number,
  interrupt: boolean,
  list?: ListBlock,
): Opened | undefined {
  const { text } = line;
  const indent = spacesAt(line, from, 4);
  if (indent > 3) return undefined;
  const start = from + indent;
  const char = text.charAt(start);
  let end = start;
  let ordered = false;
  if (char === "*" || char === "+" || char === "-") {
    if (list !== undefined && (list.ordered || list.marker !== char)) return undefined;
    if (char !== "+" && isRule(text, start)) return undefined;
    end += 1;
  } else if (isDigit(text.charCodeAt(start))) {
    if (list !== undefined && !list.ordered) return undefined;
    if (interrupt && char !== "1") return undefined;
    while (end - start < 9 && isDigit(text.charCodeAt(end))) end += 1;
    const delimiter = text.charAt(end);
    if (interrupt && end - start > 1) return undefined;
    if (delimiter !== "." && delimiter !== ")") return undefined;
    if (list !== undefined && list.marker !== delimiter) return undefined;
    ordered = true;
    end += 1;
  } else {
    return undefined;
  }
  const marker = text.charAt(end - 1);
  const width = indent + end - start;
  if (blankFrom(line, end)) {
    if (interrupt) return undefined;
    return {
      block: {
        kind: "list",
        ordered,
        marker,
        size: width + 1,
        blankStart: true,
        blankAfter: false,
      },
      at: end,
    };
  }
  const gap = spacesAt(line, end, 5);
  if (gap === 0) return undefined;
  // Five spaces or more start indented code in the item, past its first space.
  const taken = gap > 4 ? 1 : gap;
  return {
    block: {
      kind: "list",
      ordered,
      marker,
      size: width + taken,
      blankStart: false,
      blankAfter: false,
    },
    at: end + taken,
  };
}

/** Where a footnote's text starts when a line opens its definition at `start` (`[^label]:`), or `undefined`. */
function noteAt(line: Line, start: number): number | undefined {
  const { text } = line;
  if (text[start] !== "[" || text[start + 1] !== "^") return undefined;
  let at = start + 2;
  let size = 0;
  for (;;) {
    const char = text.charAt(at);
    if (size > 999 || char === "" || char === "[" || char === " " || (char === "]" && size === 0)) {
      return undefined;
    }
    if (char === "]") break;
    size += 1;
    at += 1;
    const escaped = text.charAt(at);
    if (char === "\\" && (escaped === "[" || escaped === "\\" || escaped === "]")) {
      size += 1;
      at += 1;
    }
  }
  if (text[at + 1] !== ":") return undefined;
  return at + 2 + spacesAt(line, at + 2);
}

const levelsOf = (block: Block): number => (block.kind === "list" ? 2 : 1);

interface Carried {
  readonly blocks: ReadonlyArray<Block>;
  /** How many of the blocks the line carries on, a list it opens a new item of included. */
  readonly continued: number;
  readonly at: number;
  /** The line opened a new item of a list it sits in, which ends what the item before held open. */
  readonly sibling: boolean;
}

/**
 * The blocks a line carries on, in order, as the parser matches it against
 * them: a quote by a `>` up to three spaces in, a footnote by four spaces,
 * and a list item by its indent, a blank line carrying each but a quote on.
 * A line short of an item's indent may open the list's next item instead.
 */
function carryOn(blocks: ReadonlyArray<Block>, line: Line): Carried {
  let copy: Block[] | undefined;
  const set = (index: number, block: Block): void => {
    copy ??= [...blocks];
    copy[index] = block;
  };
  const stop = (index: number, at: number): Carried => ({
    blocks: copy ?? blocks,
    continued: index,
    at,
    sibling: false,
  });
  let at = 0;
  // The parser checks a footnote's indent by the last mark it read, so a
  // footnote right after one that took its four spaces carries on with none.
  let noteIndent = false;
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (block === undefined) break;
    const blank = blankFrom(line, at);
    if (block.kind === "quote") {
      const indent = spacesAt(line, at, 4);
      if (indent > 3 || line.text[at + indent] !== ">") return stop(index, at);
      at += indent + 1;
      if (line.text[at] === " ") at += 1;
      noteIndent = false;
      continue;
    }
    if (block.kind === "note") {
      if (blank) continue;
      const indent = spacesAt(line, at, 4);
      if (indent === 0 && noteIndent) continue;
      if (indent < 4) return stop(index, at);
      at += 4;
      noteIndent = true;
      continue;
    }
    noteIndent = false;
    if (blank) {
      if (block.blankStart && !block.blankAfter) set(index, { ...block, blankAfter: true });
      at += spacesAt(line, at, block.size);
      continue;
    }
    const reset =
      block.blankStart || block.blankAfter
        ? { ...block, blankStart: false, blankAfter: false }
        : block;
    if (reset !== block) set(index, reset);
    if (!block.blankAfter && spacesAt(line, at, block.size) === block.size) {
      at += block.size;
      continue;
    }
    const item = itemAt(line, at, false, reset);
    if (item === undefined) return stop(index, at);
    return {
      blocks: [...(copy ?? blocks).slice(0, index), item.block],
      continued: index + 1,
      at: item.at,
      sibling: true,
    };
  }
  return { blocks: copy ?? blocks, continued: blocks.length, at, sibling: false };
}

/**
 * The quotes, list items, and footnotes a line opens from `from`, one inside
 * another, or `undefined` once they would nest past `maxDepth` levels with
 * the `depth` levels they sit in.
 */
function opened(
  line: Line,
  from: number,
  interrupt: boolean,
  depth: number,
  maxDepth: number,
): { readonly blocks: ReadonlyArray<Block>; readonly at: number } | undefined {
  const fresh: Block[] = [];
  let at = from;
  let levels = depth;
  for (;;) {
    const indent = spacesAt(line, at, 4);
    if (indent > 3) break;
    const start = at + indent;
    let block: Block;
    if (line.text[start] === ">") {
      block = QUOTE;
      at = start + 1;
      if (line.text[at] === " ") at += 1;
    } else {
      const item = itemAt(line, at, interrupt);
      if (item !== undefined) {
        block = item.block;
        at = item.at;
      } else {
        const note = noteAt(line, start);
        if (note === undefined) break;
        block = NOTE;
        at = note;
      }
    }
    levels += levelsOf(block);
    if (levels > maxDepth) return undefined;
    fresh.push(block);
  }
  return { blocks: fresh, at };
}

/** Whether the line below heads a table's delimiter row of `cells` cells in the same blocks. */
function delimiterFollows(place: Place, blocks: ReadonlyArray<Block>, cells: number): boolean {
  const next = place.lines[place.index + 1];
  if (next === undefined) return false;
  const carried = carryOn(blocks, next);
  return (
    carried.continued === blocks.length &&
    !carried.sibling &&
    delimiterCells(next.text, carried.at) === cells
  );
}

/** What the line above leaves for a line read afresh. */
interface Afresh {
  /** The line above was a table's row. */
  readonly table: boolean;
  /** The line carries on fewer blocks than were open and opens none. */
  readonly lazy: boolean;
}

const AFRESH: Afresh = { table: false, lazy: false };

/**
 * How the parser starts reading a line from `at` when nothing is open: as a
 * blank line, indented code, a heading, a rule, raw HTML, a fence, a table's
 * row or header row, or a paragraph. Below a table, a line is its next row,
 * or, when lazy, the start of a paragraph. Indented code on a lazy line ends
 * with it.
 */
function startFlow(
  place: Place,
  blocks: ReadonlyArray<Block>,
  at: number,
  afresh: Afresh = AFRESH,
): ReadonlyArray<Step> {
  const line = place.lines[place.index] ?? { text: "", end: 0 };
  const { text } = line;
  const read = (verdict: Verdict, open: Open): ReadonlyArray<Step> => [
    { verdict, reading: { blocks, open, lazy: place.lazy } },
  ];
  if (blankFrom(line, at)) return read("none", NOTHING);
  const indent = spacesAt(line, at, 4);
  if (indent > 3) return read("none", afresh.lazy ? NOTHING : INDENTED);
  const start = at + indent;
  if (isHeadingAt(text, start)) return read("start", NOTHING);
  if (isRule(text, start)) return read("none", NOTHING);
  const html = htmlAt(line, start, false, false);
  if (html !== undefined)
    return read("none", html.closed ? NOTHING : { kind: "html", ending: html.ending });
  const fence = fenceAt(text, start);
  if (fence !== undefined) return read("none", fence);
  if (afresh.table && !afresh.lazy) return read("start", TABLE);
  const cells = afresh.table ? undefined : headerCells(text, start);
  if (cells !== undefined && delimiterFollows(place, blocks, cells))
    return read("start", DELIMITER);
  return read("start", { kind: "paragraph", from: place.index, bracket: text[start] === "[" });
}

/**
 * How the parser reads a line below a paragraph's line: a blank line ends
 * it, an underline makes it a heading, a heading, rule, raw HTML, fence, or
 * table's header row interrupts it, and any other line carries it on. A lazy
 * line asks the parser to look back over the paragraph's lines so far, and
 * one that ends the paragraph ends the blocks it did not carry on.
 */
function paragraphLine(
  place: Place,
  paragraph: ParagraphOpen,
  carried: Carried,
  lazy: boolean,
): ReadonlyArray<Step> {
  const line = place.lines[place.index] ?? { text: "", end: 0 };
  const { text } = line;
  const { at } = carried;
  const asked = place.lazy + (lazy ? 2 * (place.index - paragraph.from) : 0);
  const ended = lazy ? carried.blocks.slice(0, carried.continued) : carried.blocks;
  const carries: ReadonlyArray<Step> = [
    { verdict: "continue", reading: { blocks: carried.blocks, open: paragraph, lazy: asked } },
  ];
  if (blankFrom(line, at)) {
    return [{ verdict: "none", reading: { blocks: ended, open: NOTHING, lazy: place.lazy } }];
  }
  const indent = spacesAt(line, at, 4);
  if (indent > 3) return carries;
  const start = at + indent;
  if (!lazy && isUnderline(line, start)) {
    const heading: Step = {
      verdict: "none",
      reading: { blocks: carried.blocks, open: NOTHING, lazy: place.lazy },
    };
    // Link definitions alone end before the underline, which is then read afresh.
    return paragraph.bracket ? [heading, ...startFlow(place, carried.blocks, at)] : [heading];
  }
  const afresh: Afresh = { table: false, lazy };
  const html = htmlAt(line, start, true, lazy);
  if (
    (html !== undefined && !html.unnamed) ||
    isHeadingAt(text, start) ||
    isRule(text, start) ||
    fenceAt(text, start) !== undefined
  ) {
    return startFlow(place, ended, at, afresh);
  }
  // The parser reads the next line before it knows a tag of no known name, or
  // a table's header row, interrupts the paragraph, holding it and the blocks
  // it sits in open meanwhile, then reads the line afresh.
  const cells = html === undefined ? headerCells(text, start) : undefined;
  if (
    html !== undefined ||
    (cells !== undefined && delimiterFollows(place, carried.blocks, cells))
  ) {
    return startFlow({ ...place, lazy: asked }, carried.blocks, at, afresh);
  }
  return carries;
}

/** How one reading reads the line at `index`, or `undefined` once its blocks nest past `maxDepth` levels. */
function step(
  reading: Reading,
  lines: ReadonlyArray<Line>,
  index: number,
  maxDepth: number,
): ReadonlyArray<Step> | undefined {
  const line = lines[index] ?? { text: "", end: 0 };
  const { open } = reading;
  const carried = carryOn(reading.blocks, line);
  const all = carried.continued === reading.blocks.length && !carried.sibling;
  // Code and raw HTML hold each line that carries on every block they sit in.
  if (all && (open.kind === "fence" || open.kind === "html")) {
    let ends: boolean;
    if (open.kind === "fence") ends = closesFence(line, carried.at, open);
    else if (open.ending === "blank") ends = blankFrom(line, carried.at);
    else ends = htmlEnds(open.ending, line.text, carried.at, "text");
    return [
      {
        verdict: "none",
        reading: { ...reading, blocks: carried.blocks, open: ends ? NOTHING : open },
      },
    ];
  }
  const kept = carried.blocks.slice(0, carried.continued);
  let depth = 0;
  for (const block of kept) depth += levelsOf(block);
  const interrupt =
    all && (open.kind === "paragraph" || open.kind === "indented" || open.kind === "delimiter");
  const fresh = opened(line, carried.at, interrupt, depth, maxDepth);
  if (fresh === undefined) return undefined;
  const place: Place = { lines, index, lazy: reading.lazy };
  // A new block, or a list's next item, ends whatever was open.
  if (carried.sibling || fresh.blocks.length > 0) {
    return startFlow(place, [...kept, ...fresh.blocks], fresh.at);
  }
  const { at } = carried;
  if (!all) {
    switch (open.kind) {
      case "paragraph":
        return paragraphLine(place, open, carried, true);
      case "delimiter":
        // The header row above was a paragraph's line after all.
        return paragraphLine(
          place,
          { kind: "paragraph", from: index - 1, bracket: false },
          carried,
          true,
        );
      default:
        return startFlow(place, kept, at, { table: open.kind === "table", lazy: true });
    }
  }
  switch (open.kind) {
    case "paragraph":
      return paragraphLine(place, open, carried, false);
    case "indented":
      return blankFrom(line, at) || spacesAt(line, at, 4) === 4
        ? [{ verdict: "none", reading: { ...reading, blocks: carried.blocks } }]
        : startFlow(place, carried.blocks, at);
    case "table":
      return blankFrom(line, at)
        ? [
            {
              verdict: "none",
              reading: { blocks: carried.blocks, open: NOTHING, lazy: reading.lazy },
            },
          ]
        : startFlow(place, carried.blocks, at, { table: true, lazy: false });
    case "delimiter":
      return [
        { verdict: "none", reading: { blocks: carried.blocks, open: TABLE, lazy: reading.lazy } },
      ];
    default:
      return startFlow(place, carried.blocks, at);
  }
}

/** A reading's blocks and what it holds open, which two readings read alike from on. */
function keyOf({ blocks, open }: Reading): string {
  const parts = blocks.map((block) =>
    block.kind === "list"
      ? `${block.marker}${String(block.size)}${block.blankStart ? "s" : ""}${block.blankAfter ? "a" : ""}`
      : block.kind,
  );
  if (open.kind === "fence") parts.push(`${open.mark}${String(open.length)}`);
  else if (open.kind === "html") parts.push(`html ${open.ending}`);
  else parts.push(open.kind);
  return parts.join(" ");
}

/** Readings that read alike from here on, as one: each lazy line counted as the most either asks. */
function distinct(readings: ReadonlyArray<Reading>): ReadonlyArray<Reading> {
  if (readings.length < 2) return readings;
  const byKey = new Map<string, Reading>();
  for (const reading of readings) {
    const key = keyOf(reading);
    const known = byKey.get(key);
    if (known === undefined) {
      byKey.set(key, reading);
      continue;
    }
    const lazy = Math.max(known.lazy, reading.lazy);
    byKey.set(
      key,
      known.open.kind === "paragraph" && reading.open.kind === "paragraph"
        ? {
            blocks: known.blocks,
            lazy,
            open: {
              kind: "paragraph",
              from: Math.min(known.open.from, reading.open.from),
              bracket: known.open.bracket || reading.open.bracket,
            },
          }
        : { ...known, lazy },
    );
  }
  return [...byKey.values()];
}

/**
 * The runs of a file's lines its passages sit in, and what its lazy lines
 * ask of the parser, read before the file is parsed; or `too-deep` once its
 * quotes, lists, and footnotes nest past `maxDepth` levels, a list counting
 * as its list and its item.
 */
export function markdownPassages(raw: ReadonlyArray<string>, maxDepth: number): MarkdownPassages {
  const lines = raw.map(lineOf);
  const spans: Span[] = [];
  let start: number | undefined;
  let readings: ReadonlyArray<Reading> = [{ blocks: [], open: NOTHING, lazy: 0 }];
  for (let index = 0; index < lines.length; index += 1) {
    const steps: Step[] = [];
    let deep = false;
    for (const reading of readings) {
      const stepped = step(reading, lines, index, maxDepth);
      if (stepped === undefined) deep = true;
      else steps.push(...stepped);
    }
    if (deep && readings.length === 1) return { kind: "too-deep" };
    const before = readings;
    readings = distinct(steps.map((each) => each.reading));
    if (deep || readings.length > MAX_READINGS) {
      return asOneRun(lines, index, start ?? index, spans, before);
    }
    if (steps.some((each) => each.verdict === "continue")) {
      start ??= index;
      continue;
    }
    if (start !== undefined) spans.push([start, index]);
    start = steps.some((each) => each.verdict === "start") ? index : undefined;
  }
  if (start !== undefined) spans.push([start, lines.length]);
  let lazy = 0;
  for (const reading of readings) lazy = Math.max(lazy, reading.lazy);
  return { kind: "read", spans, lazy };
}

/**
 * The file read as one run from `start`, past the line at `index` where the
 * readings could no longer be followed: each line from there counted as a
 * lazy line of a paragraph begun at the last blank line, or at the earliest
 * paragraph a reading held open, as no paragraph runs past a blank line.
 */
function asOneRun(
  lines: ReadonlyArray<Line>,
  index: number,
  start: number,
  spans: ReadonlyArray<Span>,
  readings: ReadonlyArray<Reading>,
): MarkdownPassages {
  let lazy = 0;
  let since = index;
  for (const reading of readings) {
    lazy = Math.max(lazy, reading.lazy);
    if (reading.open.kind === "paragraph") since = Math.min(since, reading.open.from);
  }
  for (let at = index; at < lines.length; at += 1) {
    if ((lines[at]?.end ?? 0) === 0) since = at + 1;
    else lazy += 2 * (at - since);
  }
  return { kind: "read", spans: [...spans, [start, lines.length]], lazy };
}
