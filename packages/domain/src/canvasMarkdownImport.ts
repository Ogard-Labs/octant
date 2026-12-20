import { toMarkdown } from "mdast-util-to-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import type { CanvasImportPart } from "./canvasDocumentImport";

/**
 * Reading a Markdown file a person brings into a new Canvas. The file is
 * parsed as the Canvas's own text is (`remark-parse` with `remark-gfm`):
 * headings, tables, code, and rules become blocks of their kind, and the rest
 * stays Markdown in text blocks. Raw HTML and pictures are taken out and
 * counted, so the Canvas draws nothing it would load and fetches nothing.
 *
 * The file is read whole before it is split into blocks: a reference link
 * takes its address from its definition wherever in the file it sits, and a
 * footnote's definition moves into the text that first cites it, because a
 * block reads its links and notes from its own text alone.
 */

/** The largest Markdown file an import reads. */
export const CANVAS_MARKDOWN_IMPORT_MAX_BYTES = 1024 * 1024;

/**
 * The deepest a Markdown file may nest (quotes, lists, and marks within one
 * another), which no written document comes near. A deeper file is refused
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

/** Every node of a tree whose type is `type`, in reading order, read without recursion. */
function nodesOf(tree: MdNode, type: string): ReadonlyArray<MdNode> {
  const found: MdNode[] = [];
  const stack: MdNode[] = [tree];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type === type) found.push(node);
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
  let tree: unknown;
  try {
    tree = registry.parser?.(text);
  } catch (error) {
    // The parser's own walk can overflow on nesting far past the bound.
    if (error instanceof RangeError) return tooDeep;
    throw error;
  }
  if (!isNode(tree)) throw new Error("The Markdown parser is not registered.");
  if (deeperThan(tree, CANVAS_MARKDOWN_IMPORT_MAX_DEPTH)) return tooDeep;
  const found = { images: 0, markup: 0 };
  const kept = withoutLoads(tree, found, linkDefinitions(tree));
  const top = kept?.children ?? [];
  // A footnote's definition goes with the text that first cites it.
  const notes = new Map<string, MdNode>();
  for (const node of top) {
    if (node.type === "footnoteDefinition" && node.identifier !== undefined) {
      if (!notes.has(node.identifier)) notes.set(node.identifier, node);
    }
  }
  const placed = new Set<string>();
  const withNotes = (node: MdNode, markdown: string): string => {
    const cited = nodesOf(node, "footnoteReference")
      .flatMap((reference) => (reference.identifier === undefined ? [] : [reference.identifier]))
      .filter((identifier) => notes.has(identifier) && !placed.has(identifier));
    const written = [...new Set(cited)].flatMap((identifier) => {
      placed.add(identifier);
      const note = notes.get(identifier);
      return note === undefined ? [] : [write(note)];
    });
    return [markdown, ...written].filter((part) => part.length > 0).join("\n\n");
  };
  const parts: CanvasImportPart[] = [];
  for (const node of top) {
    if (node.type === "footnoteDefinition") continue;
    switch (node.type) {
      case "heading":
        parts.push({ kind: "heading", level: node.depth ?? 1, text: plainText(node) });
        break;
      case "code":
        parts.push({ kind: "code", language: node.lang ?? "text", code: node.value ?? "" });
        break;
      case "thematicBreak":
        parts.push({ kind: "divider" });
        break;
      case "table": {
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
  for (const [identifier, note] of notes) {
    if (placed.has(identifier)) continue;
    const markdown = write(note);
    if (markdown.length > 0) parts.push({ kind: "text", markdown });
  }
  if (parts.length === 0) {
    return { ok: false, reason: "empty", message: "This Markdown file holds nothing to import." };
  }
  return { ok: true, parts, found };
}
