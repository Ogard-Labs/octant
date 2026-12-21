import { designBriefExample, tabbedOverviewExample } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { canvasFixture, hostileTextFixture } from "../test-fixtures";
import { markdownNodes, parseMarkdownTree } from "./markdownTree";
import { readRichText, writeRichText, writeRichTextCanonical } from "./richTextMarkdown";
import { richTextSchema as schema } from "./richTextSchema";

const ID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";

/** Every piece of Markdown a document's text holds, as GitHub writes it. */
const MARKDOWN: ReadonlyArray<readonly [string, string]> = [
  ["a paragraph", "Shipment volumes grew this quarter."],
  [
    "emphasis, strong, strike, and code",
    "Some *emphasis*, **strong**, ~~struck~~, `code`, and ***both***.",
  ],
  ["underscore emphasis", "Some _emphasis_ and __strong__ text."],
  ["headings", "# Title\n\n## Section\n\n### Subsection\n\nBody."],
  ["setext and closed headings", "Title\n=====\n\n## Closed ##\n\nBody."],
  ["a bulleted list", "- one\n- two\n- three"],
  ["star and plus bullets", "* one\n* two\n\n+ three\n+ four"],
  ["a loose list", "- one\n\n- two\n\n- three"],
  ["a nested list", "- one\n  - inner\n    - deeper\n- two"],
  ["an ordered list from three", "3. three\n4. four\n5. five"],
  ["a parenthesis list", "1) one\n2) two"],
  ["a task list", "- [ ] open\n- [x] done\n- plain"],
  ["a quote", "> Quoted text\n> over two lines\n\nAfter."],
  ["a nested quote with a list", "> - one\n> - two\n>\n> > inner"],
  ["a fenced block with its language", "```ts\nconst a = 1;\n```"],
  ["a tilde fence with meta", '~~~python title="x.py"\nprint("hi")\n~~~'],
  ["an indented code block", "    indented code\n    second line"],
  ["a rule", "Above\n\n---\n\nBelow"],
  ["a star rule", "Above\n\n***\n\nBelow"],
  ["a hard break", "Line one  \nLine two\\\nLine three"],
  [
    "a table with alignment",
    "| Name | Count | Note |\n| :--- | ----: | :--: |\n| A | 1 | x |\n| B | 22 | y |",
  ],
  ["a table without outer pipes", "Name | Count\n--- | ---\nA | 1"],
  ["a table with inline marks", "| a | b |\n| - | - |\n| **bold** | `code` |"],
  ["a link with a title", 'See [the site](https://example.com "Example").'],
  ["an autolink", "Go to <https://example.com> or www.example.com."],
  ["a bare URL", "Visit https://example.com/path?q=1 today."],
  ["a reference link", "See [the site][site].\n\n[site]: https://example.com"],
  ["a collapsed reference", "See [site][].\n\n[site]: https://example.com"],
  ["an image", "![A chart](https://example.com/chart.png)"],
  ["footnotes", "Revenue grew.[^fx]\n\n[^fx]: At constant rates."],
  ["a cross-reference", "See [the chart](#block-regions)."],
  [
    "inline references",
    `Read [the plan](octant:canvas/${ID}) and [the review](octant:thread/${ID}).`,
  ],
  ["escapes", "Not \\*emphasis\\*, a \\# hash, and 1\\. not a list."],
  ["entities", "Fish &amp; chips &copy; 2026."],
  ["raw HTML kept as written", "<details>\n<summary>More</summary>\n\nHidden.\n\n</details>"],
  ["inline HTML kept as written", "Press <kbd>Ctrl</kbd> now."],
  ["trailing blank lines", "Paragraph.\n\n"],
  ["leading blank lines", "\n\nParagraph."],
  [
    "a long document",
    "# Plan\n\nIntro.\n\n- a\n- b\n\n> quote\n\n```\ncode\n```\n\n| x |\n| - |\n| 1 |",
  ],
];

/** The rich text and callout text of the examples a document starts from. */
function exampleTexts(): ReadonlyArray<readonly [string, string]> {
  const found: Array<readonly [string, string]> = [];
  const visit = (value: unknown, where: string) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${where}[${String(index)}]`));
      return;
    }
    if (typeof value !== "object" || value === null) return;
    const record = value as Record<string, unknown>;
    if (
      (record["kind"] === "rich-text" || record["kind"] === "callout") &&
      typeof record["text"] === "string"
    ) {
      found.push([`${where} ${String(record["blockId"])}`, record["text"]]);
    }
    for (const [key, child] of Object.entries(record)) visit(child, `${where}.${key}`);
  };
  visit(canvasFixture, "fixture");
  visit(hostileTextFixture, "hostile");
  visit(tabbedOverviewExample, "tabbed overview");
  visit(designBriefExample, "design brief");
  return found;
}

const FIXTURES = [...MARKDOWN, ...exampleTexts()];

function htmlNodes(text: string): ReadonlyArray<string> {
  return [...markdownNodes(parseMarkdownTree(text))]
    .filter((node) => node.type === "html")
    .map((node) => node.value ?? "");
}

describe("the document editor's Markdown", () => {
  it("has fixtures from the examples as well as its own", () => {
    expect(exampleTexts().length).toBeGreaterThan(3);
  });

  it.each(FIXTURES)("writes %s back unchanged", (_name, markdown) => {
    const source = readRichText(markdown);
    expect(writeRichText(source, source.doc)).toEqual({ kind: "written", text: markdown });
    // The same document built again, as the editor holds it, is still the same text.
    const rebuilt = schema.nodeFromJSON(source.doc.toJSON());
    expect(writeRichText(source, rebuilt)).toEqual({ kind: "written", text: markdown });
  });

  it.each(FIXTURES)("keeps %s exactly when a paragraph is added after it", (_name, markdown) => {
    const source = readRichText(markdown);
    const added = schema.nodes.paragraph.create(undefined, schema.text("Added."));
    const edited = source.doc.copy(source.doc.content.addToEnd(added));
    const result = writeRichText(source, edited);
    expect(result.kind).toBe("written");
    if (result.kind !== "written") return;
    expect(readRichText(result.text).doc.eq(edited)).toBe(true);
    // Every block above the new one is the text as it was written.
    const kept = source.pieces.map((piece) => piece.gap + piece.source).join("");
    if (source.pieces.every((piece) => !/^\[[^\]]+\]:/u.test(piece.source))) {
      expect(result.text.startsWith(kept)).toBe(true);
    }
    expect(htmlNodes(result.text)).toEqual(htmlNodes(markdown));
  });

  it.each(FIXTURES)("writes %s in its own forms as the same document", (_name, markdown) => {
    const source = readRichText(markdown);
    const canonical = writeRichTextCanonical(source.doc);
    expect(readRichText(canonical).doc.eq(source.doc)).toBe(true);
    expect(writeRichTextCanonical(readRichText(canonical).doc)).toBe(canonical);
  });

  it("writes only the block a person changed", () => {
    const markdown = "Intro   with  spacing.\n\n\n* star list\n* kept\n\nLast paragraph.";
    const source = readRichText(markdown);
    const edited = schema.nodes.doc.create(undefined, [
      source.doc.child(0),
      source.doc.child(1),
      schema.nodes.paragraph.create(undefined, schema.text("Changed.")),
    ]);
    const result = writeRichText(source, edited);
    expect(result).toEqual({
      kind: "written",
      text: "Intro   with  spacing.\n\n\n* star list\n* kept\n\nChanged.",
    });
  });

  it("never turns typed text into HTML", () => {
    const source = readRichText("Plain.");
    const typed = schema.nodes.doc.create(
      undefined,
      schema.nodes.paragraph.create(
        undefined,
        schema.text('<script>alert(1)</script> <img src=x onerror="y"> &amp; <b>bold</b>'),
      ),
    );
    const result = writeRichText(source, typed);
    expect(result.kind).toBe("written");
    if (result.kind !== "written") return;
    expect(htmlNodes(result.text)).toEqual([]);
    expect(readRichText(result.text).doc.eq(typed)).toBe(true);
  });

  it("refuses a change that would add HTML the text did not hold", () => {
    const source = readRichText("Plain.");
    const withHtml = schema.nodes.doc.create(
      undefined,
      schema.nodes.paragraph.create(undefined, [
        schema.text("Plain "),
        schema.nodes.raw_inline.create({ value: "<b>bold</b>", kind: "html" }),
      ]),
    );
    expect(writeRichText(source, withHtml)).toEqual({ kind: "refused", reason: "adds-html" });
  });

  it("does not save empty text", () => {
    const source = readRichText("Something.");
    const empty = schema.nodes.doc.create(undefined, schema.nodes.paragraph.create());
    expect(writeRichText(source, empty)).toEqual({ kind: "empty" });
  });
});
