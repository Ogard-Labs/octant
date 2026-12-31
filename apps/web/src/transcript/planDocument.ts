import { parseMarkdownTree, type MarkdownNode } from "../markdown/parseMarkdownTree";

/*
 * The plan a person approves, as a document. Approving gives a permission, so
 * the drawing may neither hide nor change a word: what Markdown would fold
 * away (an address, a picture's source, HTML, an escape) is drawn as the plan
 * writes it, and `drawsWholePlan` then checks the result against the source.
 */

const MAX_NODES = 8192;
const MAX_DEPTH = 64;

/** What Markdown reads out of a text and draws as something other than itself. */
const REWRITTEN = /\\[!-/:-@[-`{-~]|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/iu;

/** What holds paragraphs and blocks, so HTML in it is a block of its own. */
const HOLDS_BLOCKS: ReadonlySet<string> = new Set(["root", "blockquote", "listItem"]);

/** The marks that may go missing, because the drawing says what they say. */
const MARKS = /^[#*_~`|<>()[\]+\-=:.]$/u;

/** The plan as a tree to draw, or nothing where only its own text is safe to show. */
export function planDocument(source: string): MarkdownNode | undefined {
  try {
    const tree = readPlan(parseMarkdownTree(source), source);
    return drawsWholePlan(source, drawnPlanText(tree)) ? tree : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether everything the plan says stands in the drawing, in the same order:
 * only white space and Markdown's own marks may be missing, and nothing new
 * may stand there.
 */
export function drawsWholePlan(source: string, drawn: string): boolean {
  const shown = [...drawn.replace(/\s+/gu, "")];
  let at = 0;
  for (const character of source.replace(/\s+/gu, "")) {
    if (character === shown[at]) at += 1;
    else if (!MARKS.test(character)) return false;
  }
  return at === shown.length;
}

/** The words the tree puts on the page, with the marks that carry a meaning of their own. */
export function drawnPlanText(node: MarkdownNode): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value ?? "";
    case "code":
      return `${typeof node["lang"] === "string" ? node["lang"] : ""}\n${node.value ?? ""}`;
    case "list": {
      const first = typeof node["start"] === "number" ? node["start"] : 1;
      return (node.children ?? [])
        .map((item, index) => {
          const number = node["ordered"] === true ? `${String(first + index)} ` : "";
          const check =
            typeof item["checked"] === "boolean" ? (item["checked"] ? "[x] " : "[ ] ") : "";
          return `${number}${check}${drawnPlanText(item)}`;
        })
        .join("\n");
    }
    default:
      return (node.children ?? []).map(drawnPlanText).join("\n");
  }
}

function readPlan(root: MarkdownNode, source: string): MarkdownNode {
  let count = 0;
  const written = (node: MarkdownNode): string => {
    const { start, end } = node.position ?? { start: {}, end: {} };
    if (start.offset === undefined || end.offset === undefined) throw new Error("No position.");
    return source.slice(start.offset, end.offset);
  };
  const text = (value: string): MarkdownNode => ({ type: "text", value });
  const asWritten = (node: MarkdownNode): MarkdownNode => ({ type: "code", value: written(node) });

  function read(
    node: MarkdownNode,
    depth: number,
    parent: MarkdownNode,
  ): ReadonlyArray<MarkdownNode> {
    if (++count > MAX_NODES || depth > MAX_DEPTH) throw new RangeError("Plan display limit");
    const all = (nodes: ReadonlyArray<MarkdownNode> | undefined): MarkdownNode[] =>
      (nodes ?? []).flatMap((child) => read(child, depth + 1, node));
    switch (node.type) {
      case "text": {
        if (node.position === undefined) return [node];
        const raw = written(node);
        // A continued line carries the marks of the quote or list it stands in.
        return REWRITTEN.test(raw) ? [text(raw.replace(/\n[ \t>]*/gu, "\n"))] : [node];
      }
      case "link": {
        const url = String(node["url"] ?? "");
        const title = typeof node["title"] === "string" ? ` "${node["title"]}"` : "";
        const words = all(node.children);
        const said = words.map(drawnPlanText).join("");
        // A bare address is its own words.
        if (title === "" && (said === url || `mailto:${said}` === url || `http://${said}` === url))
          return words;
        return [...words, text(` (${url}${title})`)];
      }
      case "emphasis":
      case "strong":
      case "delete": {
        const raw = written(node);
        const width = node.type === "emphasis" || !raw.startsWith("~~") ? 1 : 2;
        const mark = raw.slice(0, node.type === "strong" ? 2 : width);
        const children = all(node.children);
        return partOfAName(node, mark, source)
          ? [text(mark), ...children, text(mark)]
          : [{ ...node, children }];
      }
      case "code":
        // The words after the language have no place of their own in a drawn block.
        return typeof node["meta"] === "string" && node["meta"] !== "" ? [asWritten(node)] : [node];
      case "image":
      case "imageReference":
      case "linkReference":
      case "footnoteReference":
        return [text(written(node))];
      case "html":
        return HOLDS_BLOCKS.has(parent.type) ? [asWritten(node)] : [text(written(node))];
      case "definition":
      case "footnoteDefinition":
        return [asWritten(node)];
      case "table": {
        // A cell past the last heading is never drawn, so such a table stands as written.
        const width = Array.isArray(node["align"]) ? node["align"].length : 0;
        return (node.children ?? []).some((row) => (row.children?.length ?? 0) > width)
          ? [asWritten(node)]
          : [{ ...node, children: all(node.children) }];
      }
      default:
        return [node.children === undefined ? node : { ...node, children: all(node.children) }];
    }
  }
  return { ...root, children: (root.children ?? []).flatMap((child) => read(child, 1, root)) };
}

/**
 * Whether what reads as emphasis may be part of a path, a pattern or a name:
 * `logs/*.log and src/*`, `__init__`, `~a~`. Its signs then stay in view.
 */
function partOfAName(node: MarkdownNode, mark: string, source: string): boolean {
  const start = node.position?.start.offset ?? 0;
  const end = node.position?.end.offset ?? 0;
  const inside = source.slice(start + mark.length, end - mark.length);
  if (mark === "~" || (mark.startsWith("_") && !/\s/u.test(inside))) return true;
  const before = source.slice(0, start).at(-1) ?? " ";
  const after = source.slice(end, end + 2);
  return (
    !/[\s("'“‘[*_~—–|>]/u.test(before) ||
    !/^(?:$|[\s)"'”’\]*_~—–|]|[.,:;!?…](?:$|[^\p{L}\p{N}/*]))/u.test(after) ||
    /^[./\\$]|[/\\$]$/u.test(inside)
  );
}
