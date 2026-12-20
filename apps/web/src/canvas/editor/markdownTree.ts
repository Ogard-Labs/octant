import { toMarkdown } from "mdast-util-to-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";

/**
 * The Markdown syntax tree the editor reads and writes: the same tree the
 * reader draws, parsed by `remark-parse` with `remark-gfm` and written back by
 * `mdast-util-to-markdown` with the GitHub extensions `remark-gfm` registers.
 * Only the fields the editor uses are named; every node keeps the rest.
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
 * A node the editor carries as the Markdown it was written as, such as raw
 * HTML or a reference link, so text it does not edit is written back exactly.
 */
export const MARKDOWN_RAW_TYPE = "octantRaw";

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

/**
 * How the editor writes Markdown it changed: the forms an agent most often
 * writes, so an edited block reads like the blocks around it.
 */
const WRITE_OPTIONS = {
  bullet: "-",
  emphasis: "*",
  strong: "*",
  fence: "`",
  fences: true,
  rule: "-",
  listItemIndent: "one",
  incrementListMarker: true,
  resourceLink: false,
  setext: false,
  closeAtx: false,
} as const;

/** The Markdown of a tree, without the final newline the writer adds. */
export function writeMarkdownTree(tree: MarkdownNode): string {
  const written: unknown = Reflect.apply(toMarkdown, undefined, [
    tree,
    {
      ...WRITE_OPTIONS,
      extensions: registered["toMarkdownExtensions"] ?? [],
      handlers: {
        [MARKDOWN_RAW_TYPE]: (node: MarkdownNode) => node.value ?? "",
      },
    },
  ]);
  if (typeof written !== "string") throw new Error("The Markdown writer returned no text.");
  return written.replace(/\n+$/, "");
}

/** Every node of a tree, depth first. */
export function* markdownNodes(tree: MarkdownNode): Generator<MarkdownNode> {
  yield tree;
  for (const child of tree.children ?? []) yield* markdownNodes(child);
}
