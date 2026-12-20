import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { OoxmlInflateRaw } from "./canvasOoxmlArchive";
import { wordFixture, wordParagraph } from "./canvasOoxmlFixtures";
import { readCanvasWordImport } from "./canvasWordImport";

const inflate: OoxmlInflateRaw = (compressed, maxOutputLength) => {
  try {
    return { ok: true, bytes: new Uint8Array(inflateRawSync(compressed, { maxOutputLength })) };
  } catch (error) {
    return { ok: false, reason: error instanceof RangeError ? "too-large" : "unreadable" };
  }
};

describe("reading a Word document", () => {
  it("reads headings by style name, runs as Markdown, lists, links, and tables in order", () => {
    const body = [
      wordParagraph("Quarterly report", { style: "Heading1" }),
      // A style named "heading 2" in another language's id still reads as a heading.
      wordParagraph("Summary", { style: "Overskrift2" }),
      `<w:p><w:r><w:t xml:space="preserve">Revenue rose </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>12%</w:t></w:r><w:r><w:t xml:space="preserve"> on </w:t></w:r><w:hyperlink r:id="rId1"><w:r><w:t>the plan</w:t></w:r></w:hyperlink><w:r><w:t>.</w:t></w:r></w:p>`,
      wordParagraph("First", { list: 0 }),
      wordParagraph("Nested", { list: 1 }),
      "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Region</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Amount</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>North</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>40</w:t></w:r></w:p></w:tc></w:tr></w:tbl>",
      wordParagraph("# not a heading &amp; *not* bold"),
      `<w:p><w:r><w:drawing><wp:inline/></w:drawing></w:r></w:p>`,
    ].join("");
    const read = readCanvasWordImport(
      wordFixture(body, { rels: [["rId1", "hyperlink", "https://octant.test/plan", true]] }),
      inflate,
    );
    if (!read.ok) throw new Error(read.message);
    expect(read.parts).toEqual([
      { kind: "heading", level: 1, text: "Quarterly report" },
      { kind: "heading", level: 2, text: "Summary" },
      {
        kind: "text",
        markdown: "Revenue rose **12%** on [the plan](<https://octant.test/plan>).",
      },
      { kind: "text", markdown: "- First\n  - Nested" },
      { kind: "table", header: ["Region", "Amount"], rows: [["North", "40"]] },
      { kind: "text", markdown: "\\# not a heading & \\*not\\* bold" },
    ]);
    expect(read.found).toEqual({ images: 1, markup: 0 });
  });

  it("keeps a link's text but not a link that is not to the web or mail", () => {
    const body = `<w:p><w:hyperlink r:id="rId1"><w:r><w:t>Open</w:t></w:r></w:hyperlink></w:p>`;
    const read = readCanvasWordImport(
      wordFixture(body, { rels: [["rId1", "hyperlink", "file:///C:/secret.txt", true]] }),
      inflate,
    );
    if (!read.ok) throw new Error(read.message);
    expect(read.parts).toEqual([{ kind: "text", markdown: "Open" }]);
  });

  it("refuses a document with no text, no document part, or a picture linked from outside", () => {
    expect(readCanvasWordImport(wordFixture("<w:p/>"), inflate)).toMatchObject({
      ok: false,
      reason: "empty",
    });
    expect(
      readCanvasWordImport(
        wordFixture(wordParagraph("Hi"), {
          rels: [["rId2", "image", "https://pictures.test/a.png", true]],
        }),
        inflate,
      ),
    ).toMatchObject({ ok: false, reason: "external-reference" });
  });
});
