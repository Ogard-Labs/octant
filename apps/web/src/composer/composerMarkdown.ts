/**
 * Markdown as the composer reads it while the person types: which lines are
 * blocks, which words are styled, and where their markers stand. Pure and
 * DOM-free; the prompt's value is plain Markdown text and never changes shape
 * here. Chip text is never Markdown: a chip's range stops every run, and a
 * line that holds a chip is drawn plain.
 */

/** A range of the prompt's value, start inclusive, end exclusive. */
export interface MarkdownRange {
  readonly start: number;
  readonly end: number;
}

export type MarkdownLineKind =
  | { readonly kind: "plain" }
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3 | 4 | 5 | 6 }
  | { readonly kind: "quote" }
  | { readonly kind: "bullet"; readonly indent: number }
  | { readonly kind: "ordered"; readonly indent: number; readonly number: number }
  | { readonly kind: "task"; readonly indent: number; readonly checked: boolean }
  | { readonly kind: "rule" }
  | { readonly kind: "fence-open"; readonly language: string }
  | { readonly kind: "code" }
  | { readonly kind: "fence-close" };

export type MarkdownLine = MarkdownLineKind & {
  /** The line, without its line break. */
  readonly start: number;
  readonly end: number;
  /** The line's own marker (`# `, `> `, `- [ ] `, a fence), when it has one. */
  readonly marker?: MarkdownRange;
  /** For a task, the range of its box (`[ ]` or `[x]`) in the value. */
  readonly box?: MarkdownRange;
};

export type MarkdownMark = "bold" | "italic" | "strike" | "code";

/** Words with one set of marks; runs never overlap, and a group's markers show together. */
export interface MarkdownRun {
  readonly start: number;
  readonly end: number;
  readonly marks: ReadonlyArray<MarkdownMark>;
  /** The outermost pair this run belongs to. */
  readonly group: number;
  readonly markers: ReadonlyArray<MarkdownRange>;
}

export interface MarkdownLayout {
  readonly lines: ReadonlyArray<MarkdownLine>;
  readonly runs: ReadonlyArray<MarkdownRun>;
}

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
// A heading needs its space: a `#` alone also opens the list of threads, and
// hidden as a marker it left the box looking empty.
const HEADING = /^(#{1,6}) +/;
const QUOTE = /^ {0,3}> ?/;
const RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/;
const LIST = /^( *)(?:([-*+])|(\d{1,9})([.)])) (?:\[( |x|X)\] )?/;

interface ListMarker {
  readonly indent: number;
  readonly bullet?: string;
  readonly number?: number;
  readonly delimiter?: string;
  readonly task?: boolean;
  readonly length: number;
}

function listMarker(line: string): ListMarker | undefined {
  const match = LIST.exec(line);
  if (match === null) return undefined;
  const [whole, indent = "", bullet, number, delimiter, box] = match;
  return {
    indent: indent.length,
    ...(bullet === undefined ? {} : { bullet }),
    ...(number === undefined ? {} : { number: Number(number) }),
    ...(delimiter === undefined ? {} : { delimiter }),
    ...(box === undefined ? {} : { task: box !== " " }),
    length: whole.length,
  };
}

function overlapsAny(range: MarkdownRange, chips: ReadonlyArray<MarkdownRange>): boolean {
  return chips.some((chip) => range.start < chip.end && chip.start < range.end);
}

interface LineSpan {
  readonly start: number;
  readonly end: number;
}

function linesOf(value: string): ReadonlyArray<LineSpan> {
  const lines: Array<LineSpan> = [];
  let start = 0;
  for (;;) {
    const end = value.indexOf("\n", start);
    if (end === -1) {
      lines.push({ start, end: value.length });
      return lines;
    }
    lines.push({ start, end });
    start = end + 1;
  }
}

interface OpenFence {
  readonly fence: string;
}

function nextFenceState(text: string, open: OpenFence | undefined): OpenFence | undefined {
  const match = FENCE.exec(text);
  if (match === null) return open;
  const fence = match[2] ?? "";
  if (open === undefined) {
    // A backtick fence's info string cannot hold a backtick.
    if (fence.startsWith("`") && (match[3] ?? "").includes("`")) return undefined;
    return { fence };
  }
  const closes =
    fence[0] === open.fence[0] &&
    fence.length >= open.fence.length &&
    (match[3] ?? "").trim() === "";
  return closes ? undefined : open;
}

/**
 * The value and caret after a line break typed at `caret`, when it continues a
 * list: the new line takes the same indent and marker, the next number, and an
 * unchecked box. On an item that holds only its marker the break ends the list
 * instead, removing the marker. `undefined` is an ordinary line break.
 */
export function continueMarkdownLine(
  value: string,
  caret: number,
  chips: ReadonlyArray<MarkdownRange>,
): { readonly value: string; readonly caret: number } | undefined {
  const lineStart = value.lastIndexOf("\n", caret - 1) + 1;
  const nextBreak = value.indexOf("\n", caret);
  const lineEnd = nextBreak === -1 ? value.length : nextBreak;
  const line = value.slice(lineStart, lineEnd);
  const marker = listMarker(line);
  if (marker === undefined || caret < lineStart + marker.length) return undefined;
  if (overlapsAny({ start: lineStart, end: lineEnd }, chips)) return undefined;
  if (insideCodeFence(value, lineStart, chips)) return undefined;
  if (line.slice(marker.length).trim() === "" && caret === lineEnd) {
    return { value: `${value.slice(0, lineStart)}${value.slice(lineEnd)}`, caret: lineStart };
  }
  const prefix =
    " ".repeat(marker.indent) +
    (marker.bullet ?? `${String((marker.number ?? 0) + 1)}${marker.delimiter ?? "."}`) +
    " " +
    (marker.task === undefined ? "" : "[ ] ");
  const inserted = `\n${prefix}`;
  return {
    value: `${value.slice(0, caret)}${inserted}${value.slice(caret)}`,
    caret: caret + inserted.length,
  };
}

/** Whether `offset` sits on a fence's line or inside its block, where formatting does nothing. */
export function insideCodeFence(
  value: string,
  offset: number,
  chips: ReadonlyArray<MarkdownRange>,
): boolean {
  const line = markdownLayout(value, chips).lines.find(
    (candidate) => candidate.start <= offset && offset <= candidate.end,
  );
  return line?.kind === "code" || line?.kind === "fence-open" || line?.kind === "fence-close";
}

function blockOf(text: string, start: number, end: number): MarkdownLine {
  const heading = HEADING.exec(text);
  if (heading !== null) {
    const level = (heading[1] ?? "#").length as 1 | 2 | 3 | 4 | 5 | 6;
    return {
      kind: "heading",
      level,
      start,
      end,
      marker: { start, end: start + heading[0].length },
    };
  }
  if (RULE.test(text)) return { kind: "rule", start, end, marker: { start, end } };
  const list = listMarker(text);
  if (list !== undefined) {
    const marker = { start, end: start + list.length };
    if (list.task !== undefined) {
      const boxStart = start + list.length - 4;
      return {
        kind: "task",
        indent: list.indent,
        checked: list.task,
        start,
        end,
        marker,
        box: { start: boxStart, end: boxStart + 3 },
      };
    }
    return list.number === undefined
      ? { kind: "bullet", indent: list.indent, start, end, marker }
      : { kind: "ordered", indent: list.indent, number: list.number, start, end, marker };
  }
  const quote = QUOTE.exec(text);
  if (quote !== null) {
    return { kind: "quote", start, end, marker: { start, end: start + quote[0].length } };
  }
  return { kind: "plain", start, end };
}

/**
 * How the prompt reads as Markdown: each line's kind and marker, and outside
 * fences the inline runs of bold (`**`), italic (`*`), strike-through (`~~`)
 * and code (one backtick pair). `_` stays text and links get nothing. A
 * backslash escapes the next character; an unclosed marker is text. Linear in
 * the length of the value.
 */
export function markdownLayout(value: string, chips: ReadonlyArray<MarkdownRange>): MarkdownLayout {
  const lines: Array<MarkdownLine> = [];
  const runs: Array<MarkdownRun> = [];
  let open: OpenFence | undefined;
  let chipIndex = 0;
  const groups = { next: 0 };
  for (const span of linesOf(value)) {
    const text = value.slice(span.start, span.end);
    while (chipIndex < chips.length && (chips[chipIndex]?.end ?? 0) <= span.start) chipIndex += 1;
    const chip = chips[chipIndex];
    const holdsChip = chip !== undefined && chip.start < Math.max(span.end, span.start + 1);
    // A chip's text is never Markdown: a fence inside a quote neither opens
    // nor closes a block around it.
    if (holdsChip) {
      lines.push({ kind: "plain", start: span.start, end: span.end });
      continue;
    }
    if (open !== undefined) {
      const next = nextFenceState(text, open);
      const kind: MarkdownLine =
        next === undefined
          ? { kind: "fence-close", start: span.start, end: span.end, marker: span }
          : { kind: "code", start: span.start, end: span.end };
      open = next;
      lines.push(kind);
      continue;
    }
    const fence = FENCE.exec(text);
    if (fence !== null && nextFenceState(text, undefined) !== undefined) {
      open = { fence: fence[2] ?? "```" };
      const language = (fence[3] ?? "").trim().split(/\s+/)[0] ?? "";
      lines.push({ kind: "fence-open", language, start: span.start, end: span.end, marker: span });
      continue;
    }
    const block = blockOf(text, span.start, span.end);
    lines.push(block);
    if (block.kind === "rule") continue;
    const from = block.marker?.end ?? span.start;
    if (from < span.end) inlineRuns(value, from, span.end, runs, groups);
  }
  return { lines, runs };
}

type Delimiter = "*" | "~~";

/** A run of `*` is one token of any length; `~~` and a backtick are fixed. */
type Token =
  | { readonly type: Delimiter; readonly at: number; readonly length: number }
  | { readonly type: "`"; readonly at: number; readonly length: number };

interface Pair {
  readonly mark: MarkdownMark;
  readonly open: MarkdownRange;
  readonly close: MarkdownRange;
}

const SPACE = /\s/;

function tokensOf(value: string, start: number, end: number): ReadonlyArray<Token> {
  const tokens: Array<Token> = [];
  let at = start;
  while (at < end) {
    const char = value[at];
    if (char === "\\") {
      at += 2;
      continue;
    }
    if (char === "`") {
      tokens.push({ type: "`", at, length: 1 });
      at += 1;
    } else if (char === "*") {
      let length = 1;
      while (at + length < end && value[at + length] === "*") length += 1;
      tokens.push({ type: "*", at, length });
      at += length;
    } else if (char === "~" && value[at + 1] === "~" && at + 1 < end) {
      tokens.push({ type: "~~", at, length: 2 });
      at += 2;
    } else {
      at += 1;
    }
  }
  return tokens;
}

function inlineRuns(
  value: string,
  start: number,
  end: number,
  runs: Array<MarkdownRun>,
  groups: { next: number },
): void {
  const tokens = tokensOf(value, start, end);
  const pairs: Array<Pair> = [];
  // Code spans first: a backtick pair takes everything between it.
  const inCode: Array<boolean> = Array.from({ length: tokens.length }, () => false);
  let openTick = -1;
  for (const [index, token] of tokens.entries()) {
    if (token.type !== "`") continue;
    if (openTick === -1) {
      openTick = index;
      continue;
    }
    const opener = tokens[openTick];
    if (opener !== undefined && token.at > opener.at + 1) {
      pairs.push({
        mark: "code",
        open: { start: opener.at, end: opener.at + 1 },
        close: { start: token.at, end: token.at + 1 },
      });
      for (let inner = openTick; inner <= index; inner += 1) inCode[inner] = true;
      openTick = -1;
    } else {
      openTick = index;
    }
  }
  // Emphasis: an opener has a word after it, a closer a word before it; the
  // nearest open marker of the same kind closes, dropping unclosed ones above
  // it. A run of stars closes as many as it can, two at a time while both
  // sides have two (bold) and one otherwise (italic), from the inside out, so
  // "***a** b*" and "*a **b***" nest as written. Each kind keeps its own stack
  // of places in the shared one, so finding the nearest opener never walks
  // the others.
  const stack: Array<{ type: Delimiter; at: number; left: number }> = [];
  const byType = new Map<Delimiter, Array<number>>([
    ["*", []],
    ["~~", []],
  ]);
  const truncate = (length: number) => {
    stack.length = length;
    for (const places of byType.values()) {
      while ((places.at(-1) ?? -1) >= length) places.pop();
    }
  };
  for (const [index, token] of tokens.entries()) {
    if (token.type === "`" || inCode[index] === true) continue;
    const type = token.type;
    const places = byType.get(type) ?? [];
    const before = value[token.at - 1];
    const after = value[token.at + token.length];
    const canClose = token.at > start && before !== undefined && !SPACE.test(before);
    const canOpen = token.at + token.length < end && after !== undefined && !SPACE.test(after);
    let at = token.at;
    let left = token.length;
    while (canClose && left > 0) {
      const match = places.at(-1) ?? -1;
      const opener = match === -1 ? undefined : stack[match];
      if (opener === undefined || at <= opener.at + opener.left) break;
      truncate(match + 1);
      const used = type === "~~" ? 2 : left >= 2 && opener.left >= 2 ? 2 : 1;
      opener.left -= used;
      pairs.push({
        mark: type === "~~" ? "strike" : used === 2 ? "bold" : "italic",
        open: { start: opener.at + opener.left, end: opener.at + opener.left + used },
        close: { start: at, end: at + used },
      });
      at += used;
      left -= used;
      if (opener.left === 0) truncate(match);
    }
    if (left > 0 && canOpen && (left === token.length || type === "*")) {
      places.push(stack.length);
      stack.push({ type, at, left });
    }
  }
  if (pairs.length === 0) return;
  // Pairs nest, so one sweep over their edges with a stack of the pairs around
  // each place gives every run its marks in linear time: the marks are kept as
  // counts as pairs enter and leave the stack, never rebuilt from it.
  const opening = new Map<number, Array<Pair>>();
  const markerStarts = new Set<number>();
  const boundaries = new Set<number>();
  for (const pair of pairs) {
    const starting = opening.get(pair.open.start);
    if (starting === undefined) opening.set(pair.open.start, [pair]);
    else starting.push(pair);
    markerStarts.add(pair.open.start);
    markerStarts.add(pair.close.start);
    boundaries.add(pair.open.start);
    boundaries.add(pair.open.end);
    boundaries.add(pair.close.start);
    boundaries.add(pair.close.end);
  }
  const points = [...boundaries].sort((left, right) => left - right);
  const around: Array<Pair> = [];
  const counts: Record<MarkdownMark, number> = { bold: 0, italic: 0, strike: 0, code: 0 };
  let group = -1;
  let current:
    | {
        start: number;
        end: number;
        marks: ReadonlyArray<MarkdownMark>;
        group: number;
        markers: Array<MarkdownRange>;
      }
    | undefined;
  const flush = () => {
    if (current !== undefined) runs.push(current);
    current = undefined;
  };
  for (let index = 0; index + 1 < points.length; index += 1) {
    const from = points[index] ?? 0;
    const to = points[index + 1] ?? 0;
    for (let top = around.at(-1); top !== undefined && top.close.end <= from; top = around.at(-1)) {
      around.pop();
      counts[top.mark] -= 1;
    }
    const starting = (opening.get(from) ?? []).sort(
      (left, right) => right.close.end - left.close.end,
    );
    if (around.length === 0 && starting.length > 0) {
      groups.next += 1;
      group = groups.next;
    }
    for (const pair of starting) {
      around.push(pair);
      counts[pair.mark] += 1;
    }
    if (around.length === 0) {
      flush();
      continue;
    }
    const marks = MARK_ORDER.filter((mark) => counts[mark] > 0);
    const marker = markerStarts.has(from);
    if (
      current !== undefined &&
      current.group === group &&
      current.end === from &&
      sameMarks(current.marks, marks)
    ) {
      current.end = to;
      if (marker) current.markers.push({ start: from, end: to });
    } else {
      flush();
      current = {
        start: from,
        end: to,
        marks,
        group,
        markers: marker ? [{ start: from, end: to }] : [],
      };
    }
  }
  flush();
}

const MARK_ORDER: ReadonlyArray<MarkdownMark> = ["bold", "italic", "strike", "code"];

function sameMarks(left: ReadonlyArray<MarkdownMark>, right: ReadonlyArray<MarkdownMark>): boolean {
  return left.length === right.length && left.every((mark) => right.includes(mark));
}

/** A prompt edit: the new value and the selection after it. */
export interface MarkdownEdit {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

const FORMAT_MARKER: Readonly<Record<MarkdownMark, string>> = {
  bold: "**",
  italic: "*",
  strike: "~~",
  code: "`",
};

/**
 * A formatting chord on the selection: inside one line, wrap it in the mark's
 * markers, or take them away when the selection is exactly words they wrap;
 * with no selection, put a pair at the caret with the caret between. Inside a
 * fence, across a line break or a chip it does nothing.
 */
export function formatMarkdown(
  value: string,
  start: number,
  end: number,
  mark: MarkdownMark,
  chips: ReadonlyArray<MarkdownRange>,
): MarkdownEdit | undefined {
  if (value.slice(start, end).includes("\n")) return undefined;
  if (insideCodeFence(value, start, chips)) return undefined;
  if (chips.some((chip) => start < chip.end && chip.start < end)) return undefined;
  if (chips.some((chip) => chip.start < start && start < chip.end)) return undefined;
  const marker = FORMAT_MARKER[mark];
  const length = marker.length;
  // A pair put at a line's start must not make the line a fence (`~~~~`, or
  // three backticks): every line under it would turn into code.
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const lineBreak = value.indexOf("\n", end);
  const lineEnd = lineBreak === -1 ? value.length : lineBreak;
  const makesFence = (line: string) =>
    FENCE.test(line) && !FENCE.test(value.slice(lineStart, lineEnd));
  if (start === end) {
    if (
      makesFence(`${value.slice(lineStart, start)}${marker}${marker}${value.slice(start, lineEnd)}`)
    ) {
      return undefined;
    }
    return {
      value: `${value.slice(0, start)}${marker}${marker}${value.slice(start)}`,
      start: start + length,
      end: start + length,
    };
  }
  // A single `*` beside another `*` is half of a bold marker, not an italic one.
  const lone = (at: number) =>
    mark !== "italic" || (value[at - 1] !== "*" && value[at + length] !== "*");
  if (
    value.slice(start - length, start) === marker &&
    value.slice(end, end + length) === marker &&
    lone(start - length) &&
    lone(end)
  ) {
    return {
      value: `${value.slice(0, start - length)}${value.slice(start, end)}${value.slice(end + length)}`,
      start: start - length,
      end: end - length,
    };
  }
  if (
    end - start > 2 * length &&
    value.slice(start, start + length) === marker &&
    value.slice(end - length, end) === marker &&
    lone(start) &&
    lone(end - length)
  ) {
    return {
      value: `${value.slice(0, start)}${value.slice(start + length, end - length)}${value.slice(end)}`,
      start,
      end: end - 2 * length,
    };
  }
  if (
    makesFence(
      `${value.slice(lineStart, start)}${marker}${value.slice(start, end)}${marker}${value.slice(end, lineEnd)}`,
    )
  ) {
    return undefined;
  }
  return {
    value: `${value.slice(0, start)}${marker}${value.slice(start, end)}${marker}${value.slice(end)}`,
    start: start + length,
    end: end + length,
  };
}

/**
 * Backspace with the caret where a styled line's text begins: a heading's,
 * quote's or list item's marker goes; at the start of a fenced block's first
 * code line both fence lines go. `undefined` is an ordinary Backspace.
 */
export function removeLineMarker(
  value: string,
  caret: number,
  chips: ReadonlyArray<MarkdownRange>,
): MarkdownEdit | undefined {
  const { lines } = markdownLayout(value, chips);
  for (const [index, line] of lines.entries()) {
    if (line.start > caret) return undefined;
    if (line.end < caret) continue;
    const marker = line.marker;
    if (
      marker !== undefined &&
      marker.end === caret &&
      (line.kind === "heading" ||
        line.kind === "quote" ||
        line.kind === "bullet" ||
        line.kind === "ordered" ||
        line.kind === "task")
    ) {
      return {
        value: `${value.slice(0, marker.start)}${value.slice(marker.end)}`,
        start: marker.start,
        end: marker.start,
      };
    }
    const opening = lines[index - 1];
    if (line.kind === "code" && line.start === caret && opening?.kind === "fence-open") {
      let close: MarkdownLine | undefined;
      for (let at = index; at < lines.length; at += 1) {
        const candidate = lines[at];
        if (candidate?.kind === "fence-close") {
          close = candidate;
          break;
        }
        if (candidate?.kind !== "code") break;
      }
      // The closing line goes with its line break, or with the one before it at the end.
      const closed =
        close === undefined
          ? value
          : value[close.end] === "\n"
            ? `${value.slice(0, close.start)}${value.slice(close.end + 1)}`
            : `${value.slice(0, close.start - 1)}${value.slice(close.end)}`;
      return {
        value: `${closed.slice(0, opening.start)}${closed.slice(line.start)}`,
        start: opening.start,
        end: opening.start,
      };
    }
  }
  return undefined;
}

/** A task's box at `lineStart` checked or cleared in the value. */
export function toggleTask(
  value: string,
  lineStart: number,
  chips: ReadonlyArray<MarkdownRange>,
): MarkdownEdit | undefined {
  const line = markdownLayout(value, chips).lines.find(
    (candidate) => candidate.start === lineStart,
  );
  if (line?.kind !== "task" || line.box === undefined) return undefined;
  const at = line.box.start + 1;
  return {
    value: `${value.slice(0, at)}${line.checked ? " " : "x"}${value.slice(at + 1)}`,
    start: at + 1,
    end: at + 1,
  };
}
