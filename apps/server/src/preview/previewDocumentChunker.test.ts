import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decodePreviewChunkId,
  decodePreviewTargetId,
  type PreviewChunkId,
  type PreviewTargetId,
} from "@octant/contracts/previews";
import { computePreviewSourceVersion } from "./previewSourceVersion";
import {
  computeDocumentBounds,
  parseDocument,
  produceDocumentChunks,
  DEFAULT_DOCUMENT_BUDGET,
} from "./previewDocumentChunker";
import { buildDocxFixture, buildReviewDocumentFixture } from "./previewTestFixtures";
import { readWorkZip, writeWorkZip } from "../folder/workZipPort";

const root = mkdtempSync(join(tmpdir(), "preview-document-"));
const filePath = join(root, "doc.docx");
const targetId = decodePreviewTargetId("11111111-1111-4111-8111-111111111111") as PreviewTargetId;
const chunkId = decodePreviewChunkId("22222222-2222-4222-8222-222222222222") as PreviewChunkId;

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function versionOfFile() {
  const v = computePreviewSourceVersion(filePath);
  if (!v.ok) throw new Error("source version unavailable");
  return v.sourceVersion;
}

function wordDocument(body: string) {
  return writeWorkZip([
    {
      name: "word/document.xml",
      data: Buffer.from(
        `<w:document xmlns:w="http://purl.oclc.org/ooxml/wordprocessingml/main" xmlns:f="urn:foreign"><w:body>${body}</w:body></w:document>`,
      ),
    },
  ]);
}

describe("parseDocument", () => {
  it("keeps explicit headings, list levels and table cells on the original paragraph indices", () => {
    const bytes = buildReviewDocumentFixture();
    const parsed = parseDocument(bytes, DEFAULT_DOCUMENT_BUDGET);
    expect(parsed?.blocks).toEqual([
      "Annual review",
      "Check dates",
      "June",
      "Month",
      "Total",
      "June",
      "",
      "42",
      "End",
    ]);
    expect(computeDocumentBounds(bytes)).toEqual({ blocks: 9 });
    expect(parsed?.structure).toEqual(
      new Map([
        [0, { kind: "heading", level: 2 }],
        [
          1,
          {
            kind: "list",
            id: 7,
            level: 0,
            ordered: true,
            marker: { value: 1, format: "decimal", punctuation: "." },
          },
        ],
        [2, { kind: "list", id: 7, level: 1, ordered: false }],
        [3, { kind: "cell", table: 1, row: 1, column: 1, header: true }],
        [4, { kind: "cell", table: 1, row: 1, column: 2, header: true }],
        [5, { kind: "cell", table: 1, row: 2, column: 1, header: false }],
        [6, { kind: "cell", table: 1, row: 2, column: 1, header: false }],
        [7, { kind: "cell", table: 1, row: 2, column: 2, header: false }],
      ]),
    );
  });

  it("uses only Word attributes and visible run text, without expanding active content", () => {
    const parsed = parseDocument(
      wordDocument(`
      <w:p><w:pPr><w:outlineLvl w:val="2"/></w:pPr><w:r><w:t>A&amp;B</w:t><w:tab/><w:t>&#x41;</w:t><w:br/><w:t>Next</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle f:val="Heading1"/></w:pPr><w:r><f:t>Fake</f:t><w:instrText>Private</w:instrText></w:r><w:hyperlink><w:r><w:t>Label</w:t></w:r></w:hyperlink></w:p>
      <w:p><w:pPr><w:pStyle w:val="ListBullet"/></w:pPr><w:r><w:t>Item</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:numId w:val="0"/></w:numPr></w:pPr></w:p>
    `),
      DEFAULT_DOCUMENT_BUDGET,
    );
    expect(parsed?.blocks).toEqual(["A&B\tA\nNext", "Label", "Item", ""]);
    expect(parsed?.structure.get(0)).toEqual({ kind: "heading", level: 3 });
    expect(parsed?.structure.get(2)).toMatchObject({ kind: "list", ordered: false });
    expect(parsed?.structure.size).toBe(2);
  });

  it("keeps list text without using an external numbering relationship", () => {
    const entries = readWorkZip(buildReviewDocumentFixture());
    const name = "word/_rels/document.xml.rels";
    const xml = new TextDecoder().decode(entries.get(name));
    entries.set(name, Buffer.from(xml.replace('Id="rId1"', 'Id="rId1" TargetMode="External"')));
    const parsed = parseDocument(
      writeWorkZip(Array.from(entries, ([name, data]) => ({ name, data }))),
      DEFAULT_DOCUMENT_BUDGET,
    );
    expect(parsed?.blocks[1]).toBe("Check dates");
    expect(parsed?.structure.get(1)).toMatchObject({ kind: "list", ordered: false });
  });

  it("falls back to paragraphs for merged and nested tables without affecting the next table", () => {
    const nested =
      "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Inner</w:t></w:r></w:p></w:tc></w:tr></w:tbl>";
    const bytes = wordDocument(`
      <w:tbl><w:tr><w:tc><w:p><w:r><w:t>First</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:gridSpan w:val="8"/></w:tcPr><w:p/></w:tc>
      </w:tr></w:tbl>
      <w:tbl><w:tr><w:tc>${nested}<w:p/></w:tc></w:tr></w:tbl>
      ${nested}
    `);
    const parsed = parseDocument(bytes, DEFAULT_DOCUMENT_BUDGET);
    expect(parsed?.blocks).toEqual(["First", "", "Inner", "", "Inner"]);
    expect(parsed?.structure.size).toBe(1);
    expect(parsed?.structure.get(4)).toEqual({
      kind: "cell",
      table: 3,
      row: 1,
      column: 1,
      header: false,
    });
  });

  it("rejects DTDs, invalid XML, duplicate qualified attributes and excessive depth", () => {
    for (const body of [
      '<!DOCTYPE x [<!ENTITY a "untrusted">]><w:p/>',
      "<w:p><w:r></w:p>",
      '<w:p xmlns:x="http://purl.oclc.org/ooxml/wordprocessingml/main" w:val="1" x:val="2"/>',
      "<w:r>".repeat(130) + "</w:r>".repeat(130),
    ])
      expect(parseDocument(wordDocument(body), DEFAULT_DOCUMENT_BUDGET)).toBeUndefined();
  });

  it("bounds block count and UTF-8 text without splitting a code point", () => {
    const bytes = buildDocxFixture(["🙂hello", "after"]);
    expect(parseDocument(bytes, { maxBlocks: 1, maxBlockTextBytes: 4 })).toMatchObject({
      blocks: ["🙂"],
      truncated: true,
    });
    expect(parseDocument(bytes, { maxBlocks: 2, maxBlockTextBytes: 9 })?.truncated).toBe(false);
    const split = wordDocument("<w:p><w:r><w:t>AB</w:t><w:t>🙂</w:t><w:t>CD</w:t></w:r></w:p>");
    expect(parseDocument(split, { maxBlocks: 1, maxBlockTextBytes: 4 })?.blocks).toEqual(["AB"]);
    const structured = parseDocument(buildReviewDocumentFixture(), {
      maxBlocks: 2,
      maxBlockTextBytes: 13,
    });
    expect(structured?.blocks).toEqual(["Annual review", "Check dates"]);
    expect(structured?.structure.size).toBe(0);
  });

  it("extracts paragraph blocks in document order", () => {
    const bytes = buildDocxFixture(["Title", "First paragraph.", "Second paragraph."]);
    const parsed = parseDocument(bytes, {
      maxBlocks: 100,
      maxBlockTextBytes: 4096,
    });
    expect(parsed?.blocks).toEqual(["Title", "First paragraph.", "Second paragraph."]);
    expect(parsed?.truncated).toBe(false);
  });

  it("preserves empty paragraphs as empty blocks", () => {
    const bytes = buildDocxFixture(["a", "", "b"]);
    const parsed = parseDocument(bytes, { maxBlocks: 100, maxBlockTextBytes: 4096 });
    expect(parsed?.blocks).toEqual(["a", "", "b"]);
  });

  it("returns undefined for a malformed container", () => {
    const parsed = parseDocument(Buffer.from("not a zip"), {
      maxBlocks: 100,
      maxBlockTextBytes: 4096,
    });
    expect(parsed).toBeUndefined();
  });
});

describe("computeDocumentBounds", () => {
  it("reports the block count", () => {
    const bytes = buildDocxFixture(["one", "two", "three"]);
    expect(computeDocumentBounds(bytes).blocks).toBe(3);
  });
});

describe("produceDocumentChunks", () => {
  it("keeps paragraph text when local structure would exceed the render budget", () => {
    writeFileSync(filePath, buildReviewDocumentFixture());
    const input = {
      filePath,
      targetId,
      chunkId,
      sourceVersion: versionOfFile(),
      includeStructure: true,
      budget: DEFAULT_DOCUMENT_BUDGET,
    };
    expect([...produceDocumentChunks(input)][0]?.payload).toMatchObject({
      structure: { kind: "heading", level: 2 },
    });
    expect(
      [...produceDocumentChunks({ ...input, budget: { ...input.budget, maxRenderBytes: 13 } })][0]
        ?.payload,
    ).toEqual({ kind: "document", text: "Annual review" });
    writeFileSync(filePath, buildDocxFixture(["Replacement"]));
    expect([...produceDocumentChunks(input)]).toEqual([]);
  });

  it("emits one chunk per block with the block index", () => {
    writeFileSync(filePath, buildDocxFixture(["one", "two", "three"]));
    const chunks = [
      ...produceDocumentChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: DEFAULT_DOCUMENT_BUDGET,
      }),
    ];
    expect(chunks).toHaveLength(3);
    expect(chunks[0]?.descriptor).toEqual({ kind: "document", blockIndex: 0 });
    expect(chunks[0]?.payload).toEqual({ kind: "document", text: "one" });
    expect(chunks.at(-1)?.isFinal).toBe(true);
  });

  it("yields nothing for a malformed document", () => {
    writeFileSync(filePath, Buffer.from("not a zip"));
    const chunks = [
      ...produceDocumentChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: DEFAULT_DOCUMENT_BUDGET,
      }),
    ];
    expect(chunks).toHaveLength(0);
  });
});
