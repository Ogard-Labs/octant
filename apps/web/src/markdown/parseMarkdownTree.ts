import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";

/**
 * The same Markdown tree the reader draws, including the GitHub extensions.
 * Name only the shared fields. Each node keeps the rest.
 */
export interface MarkdownNode {
  readonly type: string;
  readonly children?: ReadonlyArray<MarkdownNode>;
  readonly value?: string;
  readonly position?: MarkdownPosition;
  readonly [field: string]: unknown;
}

export interface MarkdownPosition {
  readonly start: { readonly offset?: number };
  readonly end: { readonly offset?: number };
}

/**
 * The plugins' own registry, without a processor: `remark-gfm` puts its
 * syntax, tree, and writer extensions on `data`, and `remark-parse` sets the
 * parser that reads them, exactly as they do inside a processor.
 */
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

function isMarkdownNode(value: unknown): value is MarkdownNode {
  return (
    typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
  );
}

/** The tree of a Markdown text, with each node's offsets in it. */
export function parseMarkdownTree(text: string): MarkdownNode {
  const tree = registry.parser?.(text);
  if (!isMarkdownNode(tree)) throw new Error("The Markdown parser is not registered.");
  return tree;
}

export const markdownWriterExtensions = registered["toMarkdownExtensions"] ?? [];
