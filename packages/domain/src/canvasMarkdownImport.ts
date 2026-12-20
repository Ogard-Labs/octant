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
 */

/** The largest Markdown file an import reads. */
export const CANVAS_MARKDOWN_IMPORT_MAX_BYTES = 1024 * 1024;

interface MdNode {
  readonly type: string;
  readonly children?: ReadonlyArray<MdNode>;
  readonly value?: string;
  readonly depth?: number;
  readonly lang?: string | null;
  readonly alt?: string | null;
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

/**
 * A tree with raw HTML and pictures taken out, each counted. A picture's
 * description stays as text where it has one, so the sentence still reads.
 */
function withoutLoads(node: MdNode, found: { images: number; markup: number }): MdNode | undefined {
  if (node.type === "html") {
    found.markup += 1;
    return undefined;
  }
  if (node.type === "image" || node.type === "imageReference") {
    found.images += 1;
    const alt = node.alt?.trim() ?? "";
    return alt.length === 0 ? undefined : { type: "text", value: alt };
  }
  if (node.children === undefined) return node;
  const children = node.children.flatMap((child) => {
    const kept = withoutLoads(child, found);
    return kept === undefined ? [] : [kept];
  });
  return { ...node, children };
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
  const tree = registry.parser?.(text);
  if (!isNode(tree)) throw new Error("The Markdown parser is not registered.");
  const found = { images: 0, markup: 0 };
  const kept = withoutLoads(tree, found);
  const parts: CanvasImportPart[] = [];
  for (const node of kept?.children ?? []) {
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
        const markdown = write(node);
        if (markdown.length > 0) parts.push({ kind: "text", markdown });
      }
    }
  }
  if (parts.length === 0) {
    return { ok: false, reason: "empty", message: "This Markdown file holds nothing to import." };
  }
  return { ok: true, parts, found };
}
