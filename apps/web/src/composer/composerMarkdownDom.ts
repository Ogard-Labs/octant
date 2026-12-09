import {
  continueMarkdownLine,
  formatMarkdown,
  insideCodeFence,
  markdownLayout,
  removeLineMarker,
  toggleTask,
  type MarkdownLayout,
  type MarkdownLine,
  type MarkdownRange,
  type MarkdownRun,
} from "./composerMarkdown";
import "./composerMarkdown.css";

export { fenceColors } from "./composerMarkdownHighlight";

/**
 * The prompt's DOM while Markdown as you type is on. Every element is a
 * `<span>`, never a tag the prompt reads as a line break, so the text the DOM
 * holds is exactly the value, markers included: a line element around each
 * styled line, holding its own line break; a style element around each run;
 * and a marker element around each marker, hidden by CSS until the caret
 * touches its run. Loaded only once the person types with the switch on, so
 * the first window carries none of it.
 */

export {
  continueMarkdownLine,
  formatMarkdown,
  insideCodeFence,
  markdownLayout,
  removeLineMarker,
  toggleTask,
};
export type { MarkdownLayout, MarkdownLine, MarkdownRange };

export const LINE_ATTRIBUTE = "data-composer-line";
export const STYLE_ATTRIBUTE = "data-composer-style";
export const MARKER_ATTRIBUTE = "data-composer-marker";
export const GROUP_ATTRIBUTE = "data-composer-group";
export const BOX_ATTRIBUTE = "data-composer-box";
/**
 * An empty, non-editable element after a hidden line marker. With the marker
 * hidden, a line holding only its marker has nowhere for the caret to stand
 * after it, and Chrome put typed text in front of the marker ("- " then "b"
 * read "b- "); the caret stands after this element instead, as after a box.
 */
export const ANCHOR_ATTRIBUTE = "data-composer-anchor";
const TOKEN_ATTRIBUTE = "data-composer-token";

/** One coloured stretch of a code line: the editor's colour class for it. */
export interface CodeToken {
  readonly text: string;
  readonly className: string;
}

export type PlannedNode =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "chip"; readonly index: number }
  | {
      readonly kind: "element";
      readonly attributes: ReadonlyArray<readonly [string, string]>;
      readonly children: ReadonlyArray<PlannedNode>;
      /** A code line is matched by its text alone, so its colours can come and go. */
      readonly textOnly?: string;
    };

export interface MarkdownPlanInput {
  readonly value: string;
  readonly layout: MarkdownLayout;
  /** The chips in the prompt, in order; their index is what a planned chip names. */
  readonly chips: ReadonlyArray<MarkdownRange>;
  readonly selection: MarkdownRange | undefined;
  /** A fence's code lines coloured as far as known; a line without colours draws plain. */
  readonly colors?: (
    code: string,
    language: string,
  ) => ReadonlyArray<ReadonlyArray<CodeToken> | undefined> | undefined;
}

function touches(selection: MarkdownRange | undefined, range: MarkdownRange): boolean {
  return selection !== undefined && selection.start <= range.end && selection.end >= range.start;
}

/** The marker groups the selection touches: an inline pair's runs, or a fence line. */
export function touchedGroups(
  layout: MarkdownLayout,
  selection: MarkdownRange | undefined,
): ReadonlySet<string> {
  const touched = new Set<string>();
  if (selection === undefined) return touched;
  const groups = new Map<number, MarkdownRange>();
  for (const run of layout.runs) {
    const range = groups.get(run.group);
    groups.set(run.group, {
      start: range?.start ?? run.start,
      end: run.end,
    });
  }
  for (const [group, range] of groups) if (touches(selection, range)) touched.add(String(group));
  // A fenced block's two fence lines show while the caret is anywhere in the
  // block, so the arrows can reach past them: hidden, a fence that starts or
  // ends the prompt left no line above or below the code to move to.
  let block: MarkdownRange | undefined;
  const settle = () => {
    if (block !== undefined && touches(selection, block)) {
      touched.add(`fence:${String(block.start)}`);
    }
    block = undefined;
  };
  for (const line of layout.lines) {
    if (line.kind === "fence-open") {
      settle();
      block = { start: line.start, end: line.end };
    } else if (block !== undefined && (line.kind === "code" || line.kind === "fence-close")) {
      block = { start: block.start, end: line.end };
      if (line.kind === "fence-close") settle();
    } else {
      settle();
    }
  }
  settle();
  return touched;
}

/** What the prompt's DOM must hold for `value`, laid out as Markdown. */
export function markdownPlan(input: MarkdownPlanInput): ReadonlyArray<PlannedNode> {
  const { value, layout, chips } = input;
  const shown = touchedGroups(layout, input.selection);
  const root: Array<PlannedNode> = [];
  let chipAt = 0;
  let runAt = 0;
  const runs = layout.runs;

  const marker = (range: MarkdownRange, group?: string): PlannedNode => ({
    kind: "element",
    attributes:
      group === undefined
        ? [[MARKER_ATTRIBUTE, "line"]]
        : [
            [MARKER_ATTRIBUTE, shown.has(group) ? "shown" : ""],
            [GROUP_ATTRIBUTE, group],
          ],
    children: [{ kind: "text", text: value.slice(range.start, range.end) }],
  });

  const styled = (run: MarkdownRun): PlannedNode => {
    const children: Array<PlannedNode> = [];
    let at = run.start;
    const group = String(run.group);
    for (const range of run.markers) {
      if (range.start > at) children.push({ kind: "text", text: value.slice(at, range.start) });
      children.push(marker(range, group));
      at = range.end;
    }
    if (at < run.end) children.push({ kind: "text", text: value.slice(at, run.end) });
    return {
      kind: "element",
      attributes: [
        [STYLE_ATTRIBUTE, run.marks.join(" ")],
        [GROUP_ATTRIBUTE, group],
      ],
      children,
    };
  };

  // How far the plan has reached: a chip can run over several lines, and
  // the lines after its first are already drawn by it.
  let emitted = 0;
  // The text, chips and runs between two offsets of one line, line break included.
  const inline = (from: number, to: number, out: Array<PlannedNode>) => {
    let at = Math.max(from, emitted);
    while (at < to) {
      while (chipAt < chips.length && (chips[chipAt]?.end ?? 0) <= at) chipAt += 1;
      while (runAt < runs.length && (runs[runAt]?.end ?? 0) <= at) runAt += 1;
      const chip = chips[chipAt];
      const run = runs[runAt];
      const next = Math.min(
        chip === undefined ? to : Math.max(chip.start, at),
        run === undefined ? to : Math.max(run.start, at),
        to,
      );
      if (next > at) {
        out.push({ kind: "text", text: value.slice(at, next) });
        at = next;
      } else if (chip !== undefined && chip.start <= at) {
        out.push({ kind: "chip", index: chipAt });
        at = chip.end;
      } else if (run !== undefined) {
        out.push(styled(run));
        at = run.end;
      } else {
        break;
      }
    }
    emitted = Math.max(emitted, at);
  };

  const lines = layout.lines;
  let fenceStart = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) continue;
    const end = value[line.end] === "\n" ? line.end + 1 : line.end;
    if (line.kind === "plain") {
      inline(line.start, end, root);
      continue;
    }
    if (line.kind === "fence-open" || line.kind === "fence-close") {
      if (line.kind === "fence-open") fenceStart = line.start;
      const group = `fence:${String(fenceStart)}`;
      root.push({
        kind: "element",
        attributes: [
          [LINE_ATTRIBUTE, line.kind],
          [MARKER_ATTRIBUTE, shown.has(group) ? "shown" : ""],
          [GROUP_ATTRIBUTE, group],
        ],
        children: [{ kind: "text", text: value.slice(line.start, end) }],
      });
      if (line.kind === "fence-open") {
        const code: Array<MarkdownLine> = [];
        while (lines[index + 1]?.kind === "code") {
          const next = lines[index + 1];
          if (next !== undefined) code.push(next);
          index += 1;
        }
        codeBlock(input, line.language, code, root);
      }
      continue;
    }
    if (line.kind === "code") {
      // A code line with no fence before it cannot happen; drawn as text if it does.
      inline(line.start, end, root);
      continue;
    }
    const children: Array<PlannedNode> = [];
    const attributes: Array<readonly [string, string]> = [[LINE_ATTRIBUTE, line.kind]];
    // Hidden markers are not read aloud, so each block says what it is: a
    // heading and a rule by their roles, a task by its checkbox and a quote by
    // a named mark. A bullet's or number's drawn mark is already read; a named
    // one beside it was read twice in Chrome's accessibility tree.
    if (line.kind === "heading") {
      attributes.push(
        ["data-composer-level", String(line.level)],
        ["role", "heading"],
        ["aria-level", String(line.level)],
      );
    }
    if (line.kind === "rule") attributes.push(["role", "separator"]);
    if (line.kind === "bullet" || line.kind === "ordered" || line.kind === "task") {
      attributes.push(["style", `--composer-indent: ${String(line.indent)}`]);
    }
    if (line.kind === "ordered" && line.marker !== undefined) {
      const number = value.slice(line.marker.start, line.marker.end).trim();
      attributes.push(["data-composer-number", number]);
    }
    if (line.kind === "task") attributes.push(["data-composer-checked", String(line.checked)]);
    if (line.kind === "rule") {
      // A rule's dashes keep their place, unseen, so the caret has a line to stand on.
      children.push({
        kind: "element",
        attributes: [[MARKER_ATTRIBUTE, "rule"]],
        children: [{ kind: "text", text: value.slice(line.start, line.end) }],
      });
      if (end > line.end) children.push({ kind: "text", text: "\n" });
    } else {
      const contentStart = line.marker?.end ?? line.start;
      if (line.marker !== undefined) children.push(marker(line.marker));
      if (line.marker !== undefined) {
        const said: ReadonlyArray<readonly [string, string]> =
          line.kind === "task"
            ? [
                ["role", "checkbox"],
                ["aria-checked", String(line.checked)],
                ["aria-label", "Task"],
              ]
            : line.kind === "quote"
              ? [
                  ["role", "img"],
                  ["aria-label", "Quote"],
                ]
              : [["aria-hidden", "true"]];
        children.push({
          kind: "element",
          attributes: [
            [line.kind === "task" ? BOX_ATTRIBUTE : ANCHOR_ATTRIBUTE, ""],
            ["contenteditable", "false"],
            ...said,
          ],
          children: [],
        });
      }
      inline(contentStart, end, children);
    }
    root.push({ kind: "element", attributes, children: merged(children) });
  }
  return merged(root);
}

function codeBlock(
  input: MarkdownPlanInput,
  language: string,
  code: ReadonlyArray<MarkdownLine>,
  out: Array<PlannedNode>,
): void {
  const { value } = input;
  const first = code[0];
  const last = code.at(-1);
  const colored =
    first === undefined || last === undefined
      ? undefined
      : input.colors?.(value.slice(first.start, last.end), language);
  for (const [index, line] of code.entries()) {
    const end = value[line.end] === "\n" ? line.end + 1 : line.end;
    const text = value.slice(line.start, end);
    const attributes: Array<readonly [string, string]> = [[LINE_ATTRIBUTE, "code"]];
    if (index === 0) {
      attributes.push(["data-composer-first", ""]);
      if (language !== "") attributes.push(["data-composer-language", language]);
    }
    if (index === code.length - 1) attributes.push(["data-composer-last", ""]);
    const tokens = colored?.[index];
    const children: Array<PlannedNode> =
      tokens === undefined
        ? [{ kind: "text", text }]
        : [
            ...tokens.map(
              (token): PlannedNode =>
                token.className === ""
                  ? { kind: "text", text: token.text }
                  : {
                      kind: "element",
                      attributes: [
                        [TOKEN_ATTRIBUTE, ""],
                        ["class", token.className],
                      ],
                      children: [{ kind: "text", text: token.text }],
                    },
            ),
            ...(end > line.end ? [{ kind: "text", text: "\n" } as const] : []),
          ];
    out.push({ kind: "element", attributes, children: merged(children), textOnly: text });
  }
}

/** Neighbouring text joins into one node, as an editing engine would join it. */
function merged(nodes: ReadonlyArray<PlannedNode>): Array<PlannedNode> {
  const out: Array<PlannedNode> = [];
  for (const node of nodes) {
    const previous = out.at(-1);
    if (node.kind === "text" && node.text === "") continue;
    if (node.kind === "text" && previous?.kind === "text") {
      out[out.length - 1] = { kind: "text", text: previous.text + node.text };
    } else {
      out.push(node);
    }
  }
  return out;
}

/** The planned nodes as DOM, with each chip's host from `chipNode`. */
export function buildPlan(
  document: Document,
  plan: ReadonlyArray<PlannedNode>,
  chipNode: (index: number) => Node,
): Array<Node> {
  return plan.map((planned) => {
    if (planned.kind === "text") return document.createTextNode(planned.text);
    if (planned.kind === "chip") return chipNode(planned.index);
    const element = document.createElement("span");
    for (const [name, attribute] of planned.attributes) element.setAttribute(name, attribute);
    element.append(...buildPlan(document, planned.children, chipNode));
    return element;
  });
}

/**
 * Whether `nodes` already hold the plan. A marker's shown state is the
 * caret's, not the value's, so it is not compared; a code line is compared by
 * its text, so typing in it keeps the browser's nodes until colours change.
 */
export function matchesPlan(
  nodes: ReadonlyArray<Node>,
  plan: ReadonlyArray<PlannedNode>,
  chipMatches: (node: Node, index: number) => boolean,
): boolean {
  if (nodes.length !== plan.length) return false;
  return plan.every((planned, index) => {
    const node = nodes[index];
    if (node === undefined) return false;
    if (planned.kind === "text") {
      return node.nodeType === Node.TEXT_NODE && node.nodeValue === planned.text;
    }
    if (planned.kind === "chip") return chipMatches(node, planned.index);
    if (!(node instanceof HTMLElement) || node.tagName !== "SPAN") return false;
    for (const [name, attribute] of planned.attributes) {
      if (name === MARKER_ATTRIBUTE && attribute !== "line" && attribute !== "rule") {
        if (!node.hasAttribute(name)) return false;
      } else if (node.getAttribute(name) !== attribute) {
        return false;
      }
    }
    if (planned.textOnly !== undefined) return node.textContent === planned.textOnly;
    return matchesPlan(Array.from(node.childNodes), planned.children, chipMatches);
  });
}

/** Shows the markers of the groups the selection touches and hides the rest; attributes only. */
export function showTouchedMarkers(
  root: HTMLElement,
  layout: MarkdownLayout,
  selection: MarkdownRange | undefined,
): void {
  const touched = touchedGroups(layout, selection);
  for (const element of root.querySelectorAll<HTMLElement>(
    `[${MARKER_ATTRIBUTE}][${GROUP_ATTRIBUTE}]`,
  )) {
    const shown = touched.has(element.getAttribute(GROUP_ATTRIBUTE) ?? "") ? "shown" : "";
    if (element.getAttribute(MARKER_ATTRIBUTE) !== shown)
      element.setAttribute(MARKER_ATTRIBUTE, shown);
  }
}

function isHiddenMarker(node: Node): boolean {
  if (!(node instanceof HTMLElement)) return false;
  const marker = node.getAttribute(MARKER_ATTRIBUTE);
  return marker === "" || marker === "line";
}

/**
 * The DOM position for a value offset in the styled prompt. The caret never
 * stands inside a hidden marker: an offset in one moves to its nearer edge,
 * and a line's own marker always to its end, where the line's text begins. An
 * offset at the end of a line's break belongs to the start of the next line.
 * A selection's start keeps a line marker it begins at: select all stopped
 * after a heading's hidden "## " and deleting then left it behind.
 */
export function styledPositionOf(
  root: HTMLElement,
  index: number,
  textOf: (node: Node) => string,
  isAtom: (node: Node) => boolean,
  rangeStart = false,
): { node: Node; offset: number } {
  const hidden: Array<{ start: number; end: number; line: boolean }> = [];
  {
    let total = 0;
    const scan = (parent: Node) => {
      for (const child of parent.childNodes) {
        const length = textOf(child).length;
        if (isHiddenMarker(child)) {
          const line =
            child instanceof HTMLElement && child.getAttribute(MARKER_ATTRIBUTE) === "line";
          hidden.push({ start: total, end: total + length, line });
          total += length;
        } else if (child.nodeType === Node.TEXT_NODE || isAtom(child)) {
          total += length;
        } else {
          scan(child);
        }
      }
    };
    scan(root);
  }
  let target = index;
  for (const range of hidden) {
    if (target < range.start || target > range.end) continue;
    if (range.line && rangeStart && target === range.start) continue;
    if (range.line) target = range.end;
    else if (target > range.start && target < range.end) {
      target = target - range.start < range.end - target ? range.start : range.end;
    }
  }
  let total = 0;
  let fallback: { node: Node; offset: number } | undefined;
  const walk = (parent: Node): { node: Node; offset: number } | undefined => {
    const children = Array.from(parent.childNodes);
    for (const [childIndex, child] of children.entries()) {
      const length = textOf(child).length;
      if (isHiddenMarker(child)) {
        if (rangeStart && target === total && length > 0)
          return { node: parent, offset: childIndex };
        if (target === total + length) fallback = { node: parent, offset: childIndex + 1 };
        total += length;
        continue;
      }
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.nodeValue ?? "";
        if (target >= total && target <= total + length) {
          // After a line break that ends a line element, the caret belongs to the next line.
          const endsLine = target === total + length && text.endsWith("\n");
          if (!endsLine) return { node: child, offset: target - total };
          fallback ??= { node: child, offset: target - total };
        }
        total += length;
        continue;
      }
      if (isAtom(child)) {
        if (target === total) return { node: parent, offset: childIndex };
        if (target < total + length) return { node: parent, offset: childIndex + 1 };
        total += length;
        continue;
      }
      if (
        target === total &&
        length === 0 &&
        child instanceof HTMLElement &&
        (child.hasAttribute(BOX_ATTRIBUTE) || child.hasAttribute(ANCHOR_ATTRIBUTE))
      ) {
        fallback = { node: parent, offset: childIndex + 1 };
        continue;
      }
      const found = walk(child);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const found = walk(root);
  if (found !== undefined) return found;
  if (fallback !== undefined) return fallback;
  return { node: root, offset: root.childNodes.length };
}
