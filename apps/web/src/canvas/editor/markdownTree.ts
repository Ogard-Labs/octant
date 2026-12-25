import { toMarkdown } from "mdast-util-to-markdown";
import { markdownWriterExtensions, type MarkdownNode } from "../../markdown/parseMarkdownTree";

export {
  parseMarkdownTree,
  type MarkdownNode,
  type MarkdownPosition,
} from "../../markdown/parseMarkdownTree";

/**
 * A node the editor carries as the Markdown it was written as, such as raw
 * HTML or a reference link, so text it does not edit is written back exactly.
 */
export const MARKDOWN_RAW_TYPE = "octantRaw";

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
      extensions: markdownWriterExtensions,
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
