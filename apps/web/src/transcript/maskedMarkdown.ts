import {
  displayLabelMaskSpans,
  displayMaskSpans,
  type DisplayMaskOptions,
  type DisplayMaskSpan,
} from "@octant/domain/display-masking-policy";
import { parseMarkdownTree, type MarkdownNode } from "../markdown/parseMarkdownTree";

type Scope = Pick<DisplayMaskOptions, "enabled" | "identities">;
const MARK = "••••";
const WITHHELD = {
  tree: {
    type: "root",
    children: [{ type: "paragraph", children: [{ type: "text", value: MARK }] }],
  },
  text: MARK,
  source: MARK,
};

// Keep both sets of original UTF-16 offsets until matching finishes. Even one
// early substitution can hide the start of a longer match in the other form.
function coverage(text: string, spans: ReadonlyArray<DisplayMaskSpan>) {
  if (spans[0]?.[0] === 0 && spans[0][1] === text.length) return undefined;
  const covered = new Uint8Array(text.length);
  for (const [start, end] of spans) covered.fill(1, start, end);
  return covered;
}

function masked(text: string, covered: Uint8Array, start = 0, end = text.length) {
  let result = "";
  let cursor = start;
  for (let index = start; index < end; index++) {
    if (!covered[index]) continue;
    result += text.slice(cursor, index);
    if (!covered[index - 1]) result += MARK;
    cursor = index + 1;
  }
  return result + text.slice(cursor, end);
}

interface Run {
  readonly start: number;
  readonly end: number;
  readonly from: number | undefined;
  readonly to: number | undefined;
  readonly write: (value: string) => void;
}

/** Scan ordered, non-overlapping leaves once. Remark can decode escapes or
 * entities and can turn a single text leaf into several positionless auto-link
 * nodes. Match their unchanged edges and cover an ambiguous middle together. */
function combine(
  source: string,
  raw: Uint8Array,
  logical: string,
  visible: Uint8Array,
  runs: readonly Run[],
) {
  function align(from: number, to: number, start: number, end: number) {
    while (from < to && start < end && source[from] === logical[start]) {
      if (raw[from] || visible[start]) raw[from] = visible[start] = 1;
      from++;
      start++;
    }
    while (from < to && start < end && source[to - 1] === logical[end - 1]) {
      to--;
      end--;
      if (raw[to] || visible[end]) raw[to] = visible[end] = 1;
    }
    if (raw.subarray(from, to).includes(1) || visible.subarray(start, end).includes(1)) {
      raw.fill(1, from, to);
      visible.fill(1, start, end);
    }
  }
  let cursor = 0;
  let pending: number | undefined;
  for (const { start, end, from, to } of runs) {
    if (from === undefined || to === undefined) {
      pending ??= start;
      continue;
    }
    if (pending !== undefined) align(cursor, from, pending, start);
    pending = undefined;
    align(from, to, start, end);
    // A single match in a literal prompt should not turn into one marker
    // per leaf with the intervening syntax (or a link target) still visible.
    if (visible[start - 1] && visible[start]) raw.fill(1, cursor, from);
    cursor = to;
  }
  if (pending !== undefined) align(cursor, source.length, pending, logical.length);
}

/** A prompt or tool record keeps its literal syntax. Check the policy budget
 * before looking for any formatting that could split a sensitive value. */
export function maskedTranscriptSource(
  source: string,
  options: Scope,
  form: "literal" | "label" = "literal",
): string {
  const spans =
    form === "label" ? displayLabelMaskSpans(source, options) : displayMaskSpans(source, options);
  const raw = coverage(source, spans);
  if (!raw) return MARK;
  if (/[*_~`[\\&<]/u.test(source)) return project(source, raw, options).source;
  return spans.length ? masked(source, raw) : source;
}

/** A display copy only. Keep the tree for the static renderer, plain words for
 * previews, and masked source for prompts and tool output displayed literally. */
export function maskedMarkdown(source: string, options: Scope) {
  const raw = coverage(source, displayMaskSpans(source, options));
  return raw ? project(source, raw, options) : WITHHELD;
}

function project(source: string, raw: Uint8Array, options: Scope) {
  // Cap syntax work before even a deeply nested input reaches the parser.
  const markers = source.match(/[*_~`[\]<>|\\&\r\n]|[-+.)](?=\s)/gu);
  if ((markers?.length ?? 0) > 2048) return WITHHELD;

  const runs: Run[] = [];
  const footnotes = new Map<unknown, number>();
  let logical = "";
  let count = 0;
  const boundary = () => {
    if (logical && !logical.endsWith("\n")) logical += "\n";
  };
  function read(node: MarkdownNode, depth: number): MarkdownNode {
    // GFM pads short rows to the header width when creating the DOM.
    if (node.type === "table" && Array.isArray(node.align)) {
      count += node.align.length * (node.children?.length ?? 0);
    }
    if (++count > 8192 || depth > 64) throw new RangeError("Markdown display limit");
    if (["paragraph", "heading", "tableCell", "break", "code"].includes(node.type)) boundary();
    const copy = { ...node };
    if ("url" in copy) {
      copy.url = "";
      copy.title = null;
    }
    if (node.type === "code") copy.meta = null;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (node.type === "list" && typeof node.start === "number") {
      // The numeric marker becomes an <ol start> attribute. Use the default
      // if the original digits are covered or parsing changed their spelling.
      const marker = String(node.start);
      if (
        start === undefined ||
        !source.startsWith(marker, start) ||
        raw.subarray(start, start + marker.length).includes(1)
      )
        copy.start = 1;
    }
    function append(value: string, field: "value" | "lang" | "alt", from = start, to = end) {
      if (!value) return;
      const offset = logical.length;
      logical += value;
      // Code and image delimiters are outside the displayed value.
      if (
        from !== undefined &&
        to !== undefined &&
        (field !== "value" || node.type === "code" || node.type === "inlineCode")
      ) {
        const original = source.slice(from, to);
        const index =
          field === "alt"
            ? original.startsWith("![" + value + "]")
              ? 2
              : -1
            : original.indexOf(value);
        if (index >= 0) {
          from += index;
          to = from + value.length;
        }
      }
      runs.push({
        start: offset,
        end: logical.length,
        from,
        to,
        write: (shown) => {
          // An empty alt normally displays "Image". Here the preceding leaf
          // already owns the marker for the entire match.
          if (field === "alt" && !shown) {
            copy.type = "text";
            copy.value = "";
            return;
          }
          copy[field] = shown;
        },
      });
    }
    if (node.type === "code" && typeof node.lang === "string") {
      const line = source.slice(start, end).search(/[\r\n]/u);
      const split = (start ?? 0) + line;
      append(node.lang, "lang", start, line < 0 ? end : split);
      boundary();
      append(node.value ?? "", "value", line < 0 ? start : split + 1);
    } else if (node.value !== undefined) {
      const value = node.type === "inlineCode" ? node.value.replace(/\r\n?|\n/g, " ") : node.value;
      append(value, "value");
    } else if (node.type === "image" || node.type === "imageReference") {
      append(typeof node.alt === "string" && node.alt ? node.alt : "Image", "alt");
    } else if (node.type === "footnoteReference" || node.type === "footnoteDefinition") {
      // The Markdown renderer uses these identifiers in DOM ids.
      if (!footnotes.has(node.identifier)) footnotes.set(node.identifier, footnotes.size + 1);
      copy.identifier = String(footnotes.get(node.identifier));
    }
    if (node.children) copy.children = node.children.map((child) => read(child, depth + 1));
    return copy;
  }
  let tree: MarkdownNode;
  try {
    tree = read(parseMarkdownTree(source), 0);
  } catch {
    return WITHHELD;
  }
  const visible = coverage(logical, displayLabelMaskSpans(logical, options));
  if (!visible) return WITHHELD;
  combine(source, raw, logical, visible, runs);
  for (const run of runs) run.write(masked(logical, visible, run.start, run.end));
  return { tree, text: masked(logical, visible), source: masked(source, raw) };
}
