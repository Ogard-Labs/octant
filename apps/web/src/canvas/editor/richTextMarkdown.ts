import { Fragment, type Mark, type Node as ProseNode } from "prosemirror-model";
import {
  MARKDOWN_RAW_TYPE,
  markdownNodes,
  parseMarkdownTree,
  writeMarkdownTree,
  type MarkdownNode,
} from "./markdownTree";
import { richTextSchema as schema } from "./richTextSchema";

/**
 * A `rich-text` block's Markdown as the editor holds it: the document, and
 * each top-level block's own text and the blank lines before it, so a block
 * the person does not change is written back exactly as it was.
 */
export interface RichTextSource {
  readonly text: string;
  readonly doc: ProseNode;
  readonly pieces: ReadonlyArray<RichTextPiece>;
  readonly trailing: string;
}

interface RichTextPiece {
  readonly node: ProseNode;
  readonly gap: string;
  readonly source: string;
}

function stringField(node: MarkdownNode, field: string): string | undefined {
  const value = node[field];
  return typeof value === "string" ? value : undefined;
}

function sourceOf(node: MarkdownNode, text: string): string {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start !== undefined && end !== undefined) return text.slice(start, end);
  return writeMarkdownTree({ type: "root", children: [node] });
}

// ── Markdown to the editor ─────────────────────────────────────────────────

function inlineFrom(
  children: ReadonlyArray<MarkdownNode> | undefined,
  text: string,
  marks: ReadonlyArray<Mark>,
): ProseNode[] {
  const out: ProseNode[] = [];
  const raw = (node: MarkdownNode) =>
    out.push(
      schema.nodes.raw_inline.create({ value: sourceOf(node, text), kind: node.type }, undefined, [
        ...marks,
      ]),
    );
  const nested = (node: MarkdownNode, mark: Mark) =>
    out.push(...inlineFrom(node.children, text, mark.addToSet([...marks])));
  for (const child of children ?? []) {
    switch (child.type) {
      case "text":
        if (child.value !== undefined && child.value !== "") {
          out.push(schema.text(child.value, [...marks]));
        }
        break;
      case "emphasis":
        nested(child, schema.marks.em.create());
        break;
      case "strong":
        nested(child, schema.marks.strong.create());
        break;
      case "delete":
        nested(child, schema.marks.strike.create());
        break;
      case "inlineCode":
        if (child.value === undefined || child.value === "") raw(child);
        else out.push(schema.text(child.value, schema.marks.code.create().addToSet([...marks])));
        break;
      case "link":
        if ((child.children ?? []).length === 0) raw(child);
        else {
          nested(
            child,
            schema.marks.link.create({
              href: stringField(child, "url") ?? "",
              title: stringField(child, "title") ?? null,
            }),
          );
        }
        break;
      case "break":
        out.push(schema.nodes.hard_break.create(undefined, undefined, [...marks]));
        break;
      case "image":
        out.push(
          schema.nodes.image.create(
            {
              src: stringField(child, "url") ?? "",
              alt: stringField(child, "alt") ?? "",
              title: stringField(child, "title") ?? null,
            },
            undefined,
            [...marks],
          ),
        );
        break;
      case "footnoteReference":
        out.push(
          schema.nodes.footnote_reference.create(
            { label: stringField(child, "label") ?? stringField(child, "identifier") ?? "" },
            undefined,
            [...marks],
          ),
        );
        break;
      default:
        // Raw HTML, a reference link or image, and anything newer: kept as written.
        raw(child);
    }
  }
  return out;
}

function blocksFrom(children: ReadonlyArray<MarkdownNode> | undefined, text: string): ProseNode[] {
  const blocks = (children ?? []).map((child) => blockFrom(child, text));
  return blocks.length > 0 ? blocks : [schema.nodes.paragraph.create()];
}

function blockFrom(node: MarkdownNode, text: string): ProseNode {
  switch (node.type) {
    case "paragraph":
      return schema.nodes.paragraph.create(undefined, inlineFrom(node.children, text, []));
    case "heading":
      return schema.nodes.heading.create(
        { level: typeof node["depth"] === "number" ? node["depth"] : 2 },
        inlineFrom(node.children, text, []),
      );
    case "thematicBreak":
      return schema.nodes.horizontal_rule.create();
    case "blockquote":
      return schema.nodes.blockquote.create(undefined, blocksFrom(node.children, text));
    case "list": {
      const items = (node.children ?? []).map((item) =>
        schema.nodes.list_item.create(
          {
            checked: typeof item["checked"] === "boolean" ? item["checked"] : null,
            spread: item["spread"] === true,
          },
          blocksFrom(item.children, text),
        ),
      );
      const tight = node["spread"] !== true;
      return node["ordered"] === true
        ? schema.nodes.ordered_list.create(
            { start: typeof node["start"] === "number" ? node["start"] : 1, tight },
            items,
          )
        : schema.nodes.bullet_list.create({ tight }, items);
    }
    case "code":
      return schema.nodes.code_block.create(
        { language: stringField(node, "lang") ?? "", meta: stringField(node, "meta") ?? "" },
        node.value === undefined || node.value === "" ? undefined : schema.text(node.value),
      );
    case "table": {
      const align = Array.isArray(node["align"])
        ? node["align"].map((value: unknown) => (typeof value === "string" ? value : null))
        : [];
      return schema.nodes.table.create(
        { align },
        (node.children ?? []).map((row) =>
          schema.nodes.table_row.create(
            undefined,
            (row.children ?? []).map((cell) =>
              schema.nodes.table_cell.create(undefined, inlineFrom(cell.children, text, [])),
            ),
          ),
        ),
      );
    }
    case "footnoteDefinition":
      return schema.nodes.footnote_definition.create(
        { label: stringField(node, "label") ?? stringField(node, "identifier") ?? "" },
        blocksFrom(node.children, text),
      );
    default:
      // Raw HTML, a link definition, and anything newer: kept as written.
      return schema.nodes.raw_block.create({ value: sourceOf(node, text), kind: node.type });
  }
}

/** The editor's document for a block's Markdown, remembering how each block was written. */
export function readRichText(text: string): RichTextSource {
  const tree = parseMarkdownTree(text);
  const pieces: RichTextPiece[] = [];
  let cursor = 0;
  for (const child of tree.children ?? []) {
    const start = child.position?.start.offset ?? cursor;
    const end = child.position?.end.offset ?? start;
    pieces.push({
      node: blockFrom(child, text),
      gap: text.slice(cursor, start),
      source: text.slice(start, end),
    });
    cursor = end;
  }
  const blocks = pieces.map((piece) => piece.node);
  return {
    text,
    doc: schema.nodes.doc.create(
      undefined,
      blocks.length > 0 ? blocks : [schema.nodes.paragraph.create()],
    ),
    pieces,
    trailing: text.slice(cursor),
  };
}

// ── The editor to Markdown ─────────────────────────────────────────────────

function leafTo(node: ProseNode): MarkdownNode {
  switch (node.type.name) {
    case "text":
      return node.marks.some((mark) => mark.type === schema.marks.code)
        ? { type: "inlineCode", value: node.text ?? "" }
        : { type: "text", value: node.text ?? "" };
    case "hard_break":
      return { type: "break" };
    case "image":
      return {
        type: "image",
        url: String(node.attrs["src"] ?? ""),
        alt: String(node.attrs["alt"] ?? ""),
        title: node.attrs["title"] ?? null,
      };
    case "footnote_reference": {
      const label = String(node.attrs["label"] ?? "");
      return { type: "footnoteReference", identifier: label.toLowerCase(), label };
    }
    default:
      return { type: MARKDOWN_RAW_TYPE, value: String(node.attrs["value"] ?? "") };
  }
}

interface OpenMark {
  readonly mark: Mark;
  readonly children: MarkdownNode[];
}

function markNode(mark: Mark, children: MarkdownNode[]): MarkdownNode {
  switch (mark.type.name) {
    case "link":
      return {
        type: "link",
        url: String(mark.attrs["href"] ?? ""),
        title: mark.attrs["title"] ?? null,
        children,
      };
    case "strong":
      return { type: "strong", children };
    case "em":
      return { type: "emphasis", children };
    default:
      return { type: "delete", children };
  }
}

/**
 * A textblock's inline content as Markdown phrasing: marks shared by
 * neighbouring runs stay open around them, and code is always innermost.
 */
function inlineTo(parent: ProseNode): MarkdownNode[] {
  const root: MarkdownNode[] = [];
  const open: OpenMark[] = [];
  parent.forEach((child) => {
    const marks = child.marks.filter((mark) => mark.type !== schema.marks.code);
    let kept = 0;
    while (kept < open.length && kept < marks.length && open[kept]?.mark.eq(marks[kept] as Mark)) {
      kept += 1;
    }
    open.length = kept;
    for (const mark of marks.slice(kept)) {
      const children: MarkdownNode[] = [];
      (open.at(-1)?.children ?? root).push(markNode(mark, children));
      open.push({ mark, children });
    }
    (open.at(-1)?.children ?? root).push(leafTo(child));
  });
  return trimEdge(trimEdge(root, "start"), "end");
}

/**
 * Phrasing without white space at the given edge. Markdown drops it on
 * reading, so the editor never writes it: a space typed at the end of a line
 * is still there in the editor, and absent from the stored text.
 */
function trimEdge(nodes: ReadonlyArray<MarkdownNode>, side: "start" | "end"): MarkdownNode[] {
  const list = [...nodes];
  const index = side === "start" ? 0 : list.length - 1;
  const node = list[index];
  if (node === undefined) return list;
  let next: MarkdownNode | undefined = node;
  if (node.type === "text" && typeof node.value === "string") {
    const value = side === "start" ? node.value.trimStart() : node.value.trimEnd();
    next = value === "" ? undefined : { ...node, value };
  } else if (node.children !== undefined) {
    const children = trimEdge(node.children, side);
    // Emphasis around nothing but space is nothing once the space is gone.
    next = children.length === 0 && node.type !== "link" ? undefined : { ...node, children };
  }
  if (next === undefined) {
    list.splice(index, 1);
    return trimEdge(list, side);
  }
  list[index] = next;
  return list;
}

function blocksTo(parent: ProseNode): MarkdownNode[] {
  const out: MarkdownNode[] = [];
  parent.forEach((child) => {
    if (!isEmptyParagraph(child) || parent.childCount === 1) out.push(blockTo(child));
  });
  return out;
}

function blockTo(node: ProseNode): MarkdownNode {
  switch (node.type.name) {
    case "paragraph":
      return { type: "paragraph", children: inlineTo(node) };
    case "heading":
      return { type: "heading", depth: node.attrs["level"], children: inlineTo(node) };
    case "horizontal_rule":
      return { type: "thematicBreak" };
    case "blockquote":
      return { type: "blockquote", children: blocksTo(node) };
    case "bullet_list":
    case "ordered_list": {
      const ordered = node.type.name === "ordered_list";
      const items: MarkdownNode[] = [];
      node.forEach((item) =>
        items.push({
          type: "listItem",
          spread: item.attrs["spread"] === true,
          checked: item.attrs["checked"] ?? null,
          children: blocksTo(item),
        }),
      );
      return {
        type: "list",
        ordered,
        ...(ordered ? { start: node.attrs["start"] ?? 1 } : {}),
        spread: node.attrs["tight"] !== true,
        children: items,
      };
    }
    case "code_block":
      return {
        type: "code",
        lang: String(node.attrs["language"] ?? "") || null,
        meta: String(node.attrs["meta"] ?? "") || null,
        value: node.textContent,
      };
    case "table": {
      const rows: MarkdownNode[] = [];
      let columns = 0;
      node.forEach((row) => {
        const cells: MarkdownNode[] = [];
        row.forEach((cell) => cells.push({ type: "tableCell", children: inlineTo(cell) }));
        columns = Math.max(columns, cells.length);
        rows.push({ type: "tableRow", children: cells });
      });
      const align: unknown = node.attrs["align"];
      const aligned = Array.isArray(align) ? align : [];
      return {
        type: "table",
        align: Array.from({ length: columns }, (_, index) => aligned[index] ?? null),
        children: rows,
      };
    }
    case "footnote_definition": {
      const label = String(node.attrs["label"] ?? "");
      return {
        type: "footnoteDefinition",
        identifier: label.toLowerCase(),
        label,
        children: blocksTo(node),
      };
    }
    default:
      return { type: MARKDOWN_RAW_TYPE, value: String(node.attrs["value"] ?? "") };
  }
}

function isEmptyParagraph(node: ProseNode): boolean {
  return node.type === schema.nodes.paragraph && node.childCount === 0;
}

/** One top-level block as the editor writes it. */
function blockMarkdown(node: ProseNode): string {
  return writeMarkdownTree({ type: "root", children: [blockTo(node)] });
}

/** The whole document as the editor writes it, every block rewritten. */
export function writeRichTextCanonical(doc: ProseNode): string {
  return writeMarkdownTree({ type: "root", children: blocksTo(doc) });
}

/** The document without the empty paragraphs Markdown cannot hold. */
function withoutEmptyParagraphs(doc: ProseNode): ProseNode {
  const blocks: ProseNode[] = [];
  doc.forEach((child) => {
    if (!isEmptyParagraph(child)) blocks.push(child);
  });
  return blocks.length === doc.childCount
    ? doc
    : schema.nodes.doc.create(
        undefined,
        blocks.length > 0 ? Fragment.fromArray(blocks) : [schema.nodes.paragraph.create()],
      );
}

/** The HTML nodes a Markdown text holds, as written. */
function htmlIn(text: string): ReadonlyArray<string> {
  const found: string[] = [];
  for (const node of markdownNodes(parseMarkdownTree(text))) {
    if (node.type === "html") found.push(node.value ?? "");
  }
  return found;
}

export type RichTextWrite =
  | { readonly kind: "written"; readonly text: string }
  | { readonly kind: "empty" }
  | { readonly kind: "refused"; readonly reason: "adds-html" };

/**
 * The block's Markdown after an edit. A top-level block the person did not
 * change is written back exactly as it was, with the blank lines before it;
 * a changed or new one is written in the editor's own forms. If the result
 * would read back as a different document, the whole document is written in
 * those forms instead. The editor never adds HTML: a result that holds HTML
 * the original did not is refused.
 */
export function writeRichText(source: RichTextSource, edited: ProseNode): RichTextWrite {
  const doc = withoutEmptyParagraphs(edited);
  // Before the comparison: a text that began empty is empty again, not kept.
  if (doc.childCount === 1 && isEmptyParagraph(doc.child(0))) return { kind: "empty" };
  if (doc.eq(source.doc)) return { kind: "written", text: source.text };
  let text = "";
  let next = 0;
  let previous = -1;
  doc.forEach((child, _offset, index) => {
    let match = -1;
    for (let candidate = next; candidate < source.pieces.length; candidate += 1) {
      if (source.pieces[candidate]?.node.eq(child) === true) {
        match = candidate;
        break;
      }
    }
    const piece = match === -1 ? undefined : source.pieces[match];
    if (piece === undefined) {
      text += (index === 0 ? "" : "\n\n") + blockMarkdown(child);
      previous = -2;
      return;
    }
    const gap =
      index === 0 ? (match === 0 ? piece.gap : "") : match === previous + 1 ? piece.gap : "\n\n";
    text += gap + piece.source;
    next = match + 1;
    previous = match;
  });
  text += source.trailing;
  // The kept text must read as the document the editor's own forms would
  // write; where it does not, every block is written in those forms.
  const canonical = writeRichTextCanonical(doc);
  if (!readRichText(text).doc.eq(readRichText(canonical).doc)) text = canonical + source.trailing;
  if (text.trim() === "") return { kind: "empty" };
  const before = htmlIn(source.text);
  const added = htmlIn(text).filter((html) => !before.includes(html));
  if (added.length > 0) return { kind: "refused", reason: "adds-html" };
  return { kind: "written", text };
}
