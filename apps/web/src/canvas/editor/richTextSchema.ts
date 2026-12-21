import { Schema, type DOMOutputSpec, type Node as ProseNode } from "prosemirror-model";

/**
 * The document a `rich-text` block is edited as. Each node and mark is one
 * node of the Markdown syntax tree the reader parses, so the editor holds
 * nothing Markdown cannot say and writes no HTML. Markdown the editor does
 * not edit (raw HTML, a reference link, a link definition) is held as the
 * text it was written as and drawn as source.
 */
export const richTextSchema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      group: "block",
      content: "inline*",
      parseDOM: [{ tag: "p" }],
      toDOM: (): DOMOutputSpec => ["p", 0],
    },
    heading: {
      group: "block",
      content: "inline*",
      attrs: { level: { default: 2 } },
      defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${String(level)}`, attrs: { level } })),
      toDOM: (node: ProseNode): DOMOutputSpec => [`h${String(headingLevel(node))}`, 0],
    },
    blockquote: {
      group: "block",
      content: "block+",
      defining: true,
      parseDOM: [{ tag: "blockquote" }],
      toDOM: (): DOMOutputSpec => ["blockquote", 0],
    },
    code_block: {
      group: "block",
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      attrs: { language: { default: "" }, meta: { default: "" } },
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
      toDOM: (node: ProseNode): DOMOutputSpec => [
        "pre",
        { "data-language": String(node.attrs["language"] ?? "") },
        ["code", 0],
      ],
    },
    horizontal_rule: {
      group: "block",
      parseDOM: [{ tag: "hr" }],
      toDOM: (): DOMOutputSpec => ["hr"],
    },
    bullet_list: {
      group: "block",
      content: "list_item+",
      attrs: { tight: { default: true } },
      parseDOM: [{ tag: "ul" }],
      toDOM: (node: ProseNode): DOMOutputSpec => [
        "ul",
        { "data-tight": node.attrs["tight"] === true ? "true" : "false" },
        0,
      ],
    },
    ordered_list: {
      group: "block",
      content: "list_item+",
      attrs: { start: { default: 1 }, tight: { default: true } },
      parseDOM: [{ tag: "ol" }],
      toDOM: (node: ProseNode): DOMOutputSpec => [
        "ol",
        {
          start: String(node.attrs["start"] ?? 1),
          "data-tight": node.attrs["tight"] === true ? "true" : "false",
        },
        0,
      ],
    },
    list_item: {
      content: "block+",
      defining: true,
      // `checked` is a task's box: null for an ordinary item.
      attrs: { checked: { default: null }, spread: { default: false } },
      parseDOM: [{ tag: "li" }],
      toDOM: (node: ProseNode): DOMOutputSpec => {
        const checked = node.attrs["checked"];
        return checked === null
          ? ["li", 0]
          : ["li", { "data-task": checked === true ? "done" : "open" }, 0];
      },
    },
    table: {
      group: "block",
      content: "table_row+",
      isolating: true,
      // Each column's alignment, as GitHub tables write it.
      attrs: { align: { default: [] } },
      parseDOM: [{ tag: "table" }],
      toDOM: (): DOMOutputSpec => ["table", ["tbody", 0]],
    },
    table_row: {
      content: "table_cell+",
      parseDOM: [{ tag: "tr" }],
      toDOM: (): DOMOutputSpec => ["tr", 0],
    },
    table_cell: {
      content: "inline*",
      isolating: true,
      parseDOM: [{ tag: "td" }, { tag: "th" }],
      toDOM: (): DOMOutputSpec => ["td", 0],
    },
    footnote_definition: {
      group: "block",
      content: "block+",
      defining: true,
      attrs: { label: { default: "" } },
      toDOM: (node: ProseNode): DOMOutputSpec => [
        "section",
        { class: "rich-text-editor__note", "data-label": String(node.attrs["label"] ?? "") },
        0,
      ],
    },
    raw_block: {
      group: "block",
      atom: true,
      selectable: true,
      attrs: { value: { default: "" }, kind: { default: "" } },
      toDOM: (node: ProseNode): DOMOutputSpec => [
        "pre",
        { class: "rich-text-editor__raw", contenteditable: "false" },
        String(node.attrs["value"] ?? ""),
      ],
    },
    text: { group: "inline" },
    hard_break: {
      inline: true,
      group: "inline",
      selectable: false,
      parseDOM: [{ tag: "br" }],
      toDOM: (): DOMOutputSpec => ["br"],
    },
    image: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { src: { default: "" }, alt: { default: "" }, title: { default: null } },
      // An image is named, never fetched, as the reader draws it.
      toDOM: (node: ProseNode): DOMOutputSpec => [
        "span",
        { class: "rich-text-editor__image", title: String(node.attrs["src"] ?? "") },
        String(node.attrs["alt"] ?? "") === "" ? "Image" : String(node.attrs["alt"]),
      ],
    },
    footnote_reference: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { label: { default: "" } },
      toDOM: (node: ProseNode): DOMOutputSpec => [
        "sup",
        { class: "rich-text-editor__note-call" },
        `[^${String(node.attrs["label"] ?? "")}]`,
      ],
    },
    raw_inline: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { value: { default: "" }, kind: { default: "" } },
      toDOM: (node: ProseNode): DOMOutputSpec => [
        "code",
        { class: "rich-text-editor__raw" },
        String(node.attrs["value"] ?? ""),
      ],
    },
  },
  marks: {
    // Outermost first: the writer nests marks in this order.
    link: {
      attrs: { href: {}, title: { default: null } },
      inclusive: false,
      parseDOM: [
        {
          tag: "a[data-href]",
          getAttrs: (dom: HTMLElement) => ({ href: dom.getAttribute("data-href"), title: null }),
        },
        {
          tag: "a[href]",
          getAttrs: (dom: HTMLElement) => ({ href: dom.getAttribute("href"), title: null }),
        },
      ],
      // The address is shown, never followed: the editor's text is not a page
      // a click may leave, and a stored address is not checked until it is read.
      toDOM: (mark): DOMOutputSpec => [
        "a",
        {
          "data-href": String(mark.attrs["href"] ?? ""),
          title: String(mark.attrs["href"] ?? ""),
          class: String(mark.attrs["href"] ?? "").startsWith("octant:")
            ? "rich-text-editor__reference"
            : "rich-text-editor__link",
        },
        0,
      ],
    },
    strong: {
      parseDOM: [{ tag: "strong" }, { tag: "b" }],
      toDOM: (): DOMOutputSpec => ["strong", 0],
    },
    em: {
      parseDOM: [{ tag: "em" }, { tag: "i" }],
      toDOM: (): DOMOutputSpec => ["em", 0],
    },
    strike: {
      parseDOM: [{ tag: "del" }, { tag: "s" }],
      toDOM: (): DOMOutputSpec => ["del", 0],
    },
    code: {
      parseDOM: [{ tag: "code" }],
      toDOM: (): DOMOutputSpec => ["code", 0],
    },
  },
});

export function headingLevel(node: ProseNode): 1 | 2 | 3 | 4 | 5 | 6 {
  const level = Number(node.attrs["level"]);
  return level === 1 || level === 3 || level === 4 || level === 5 || level === 6 ? level : 2;
}
