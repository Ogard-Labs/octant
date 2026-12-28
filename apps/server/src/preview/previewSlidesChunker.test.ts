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
import { readWorkZip, writeWorkZip } from "../folder/workZipPort";
import { computePreviewSourceVersion } from "./previewSourceVersion";
import {
  computeSlidesBounds,
  parseSlides,
  produceSlidesChunks,
  DEFAULT_SLIDES_BUDGET,
} from "./previewSlidesChunker";
import {
  buildPptxFixture,
  buildReviewSlidesFixture,
  buildTableSlidesFixture,
} from "./previewTestFixtures";

const root = mkdtempSync(join(tmpdir(), "preview-slides-"));
const filePath = join(root, "deck.pptx");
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

function tableDeck(find: string, replacement: string) {
  const entries = readWorkZip(buildTableSlidesFixture());
  const path = "ppt/slides/slide2.xml";
  const xml = new TextDecoder().decode(entries.get(path));
  expect(xml).toContain(find);
  entries.set(path, Buffer.from(xml.replace(find, replacement)));
  return writeWorkZip(Array.from(entries, ([name, data]) => ({ name, data })));
}

describe("parseSlides", () => {
  it("extracts title and body bullets per slide in order", () => {
    const bytes = buildPptxFixture([
      { title: "Intro", bullets: ["first", "second"] },
      { title: "Demo", bullets: ["step one"] },
    ]);
    const parsed = parseSlides(bytes, { maxSlides: 100, maxSlideTextBytes: 4096 });
    expect(parsed?.slides).toEqual(["Intro\nfirst\nsecond", "Demo\nstep one"]);
    expect(parsed?.truncated).toBe(false);
  });

  it("ignores external notes even when their target names a real package entry", () => {
    const entries = readWorkZip(buildReviewSlidesFixture());
    const path = "ppt/slides/_rels/slide2.xml.rels";
    const xml = new TextDecoder().decode(entries.get(path));
    entries.set(path, Buffer.from(xml.replace('Id="rId7"', 'Id="rId7" TargetMode="External"')));
    const bytes = writeWorkZip(Array.from(entries, ([name, data]) => ({ name, data })));
    expect(parseSlides(bytes, DEFAULT_SLIDES_BUDGET)?.speakerNotes.size).toBe(0);
  });

  it("reads grouped shapes and table paragraphs while ignoring unrelated namespaces", () => {
    const slide = `<s:sld xmlns:s="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:d="http://schemas.openxmlformats.org/drawingml/2006/main">
      <s:cSld><s:spTree><s:grpSp><s:sp><s:txBody>
      <d:p><d:r><d:t>Cash &#38; equivalents</d:t></d:r><d:r><d:t xmlns:d="urn:other">ignored</d:t></d:r></d:p>
      </s:txBody></s:sp></s:grpSp>
      <s:graphicFrame><d:graphic><d:graphicData><d:tbl><d:tr><d:tc><d:txBody><d:p><d:r><d:t>April</d:t></d:r></d:p></d:txBody></d:tc></d:tr></d:tbl></d:graphicData></d:graphic></s:graphicFrame>
      </s:spTree></s:cSld></s:sld>`;
    const bytes = writeWorkZip([{ name: "ppt/slides/slide1.xml", data: Buffer.from(slide) }]);
    const parsed = parseSlides(bytes, DEFAULT_SLIDES_BUDGET);
    expect(parsed?.slides).toEqual(["\nCash & equivalents\nApril"]);
    expect(parsed?.tables.get(1)).toMatchObject([{ headerRow: false, headerColumn: false }]);
  });

  it("keeps leading, internal and trailing empty paragraphs inside a cell", () => {
    const bytes = tableDeck(
      "<d:p/>",
      "<d:p/><d:p><d:r><d:t>First</d:t></d:r></d:p><d:p/><d:p><d:r><d:t>Last</d:t></d:r></d:p><d:p/>",
    );
    const parsed = parseSlides(bytes, DEFAULT_SLIDES_BUDGET);
    const cell = parsed?.tables.get(1)?.[0]?.rows[1]?.[1];
    if (!cell) throw new Error("Expected the May value cell");
    expect(parsed?.slides[0]?.slice(cell.startOffset, cell.endOffset)).toBe("\nFirst\n\nLast\n");
    expect(parsed?.slides[0]).toContain("May\n\nFirst\n\nLast\n\nJune");
    const flat = parseSlides(bytes, { ...DEFAULT_SLIDES_BUDGET, maxRenderBytes: 0 });
    expect(flat?.tables.size).toBe(0);
    expect(flat?.slides).toEqual(parsed?.slides);
  });

  it.each([
    ["<d:tc>", '<d:tc gridSpan="999999999">'],
    ["<d:tc>", '<d:tc rowSpan="2">'],
    ["<d:tc>", '<d:tc hMerge="true">'],
    ["<d:tc>", '<d:tc vMerge="1">'],
    ["<d:p/>", "<d:tbl><d:tr><d:tc/></d:tr></d:tbl>"],
    ["<d:gridCol/>", ""],
    ["<d:tc><d:txBody><d:p/></d:txBody></d:tc>", ""],
    ["<d:tr>", "<d:tr>" + "<d:tc/>".repeat(1001)],
  ])("keeps plain text when table geometry is unsupported (%#)", (find, replacement) => {
    const parsed = parseSlides(tableDeck(find, replacement), DEFAULT_SLIDES_BUDGET);
    expect(parsed?.slides).toEqual(
      parseSlides(buildTableSlidesFixture(), DEFAULT_SLIDES_BUDGET)?.slides,
    );
    expect(parsed?.tables.size).toBe(0);
    expect(parsed?.truncated).toBe(false);
  });

  it("never describes a clipped table or splits a UTF-8 character", () => {
    const prefix = "Quarterly review\nForecast and actuals\nOpen questions\nMonth\nNet ";
    const parsed = parseSlides(buildTableSlidesFixture(), {
      maxSlides: 1,
      maxSlideTextBytes: Buffer.byteLength(prefix) + 2,
    });
    expect(parsed?.slides).toEqual([prefix]);
    expect(parsed?.tables.size).toBe(0);
    expect(parsed?.truncated).toBe(true);
  });

  it("bounds empty cells even when their text would fit", () => {
    const emptyRows = "<d:tr><d:tc/><d:tc/></d:tr>".repeat(500);
    const bytes = tableDeck("</d:tbl>", emptyRows + "</d:tbl>");
    const parsed = parseSlides(bytes, { ...DEFAULT_SLIDES_BUDGET, maxSlideTextBytes: 4096 });
    expect(parsed?.slides[0]).toContain("After the table");
    expect(parsed?.tables.size).toBe(0);
    expect(parsed?.truncated).toBe(false);
  });

  it("returns undefined for a malformed container", () => {
    const parsed = parseSlides(Buffer.from("not a zip"), {
      maxSlides: 100,
      maxSlideTextBytes: 4096,
    });
    expect(parsed).toBeUndefined();
  });
});

describe("computeSlidesBounds", () => {
  it("reports the slide count", () => {
    const bytes = buildPptxFixture([
      { title: "A", bullets: [] },
      { title: "B", bullets: [] },
    ]);
    expect(computeSlidesBounds(bytes).slides).toBe(2);
  });
});

describe("produceSlidesChunks", () => {
  it("keeps table cells in reading order and gives text and notes priority over structure", () => {
    writeFileSync(filePath, buildTableSlidesFixture());
    const input = {
      filePath,
      targetId,
      chunkId,
      sourceVersion: versionOfFile(),
      includeSpeakerNotes: true,
      includeTables: true,
      budget: DEFAULT_SLIDES_BUDGET,
    };
    const chunks = [...produceSlidesChunks(input)];
    const slide = chunks[0]?.payload;
    if (slide?.kind !== "slides") throw new Error("Expected slide");
    expect(slide.slideText).toBe(
      "Quarterly review\nForecast and actuals\nOpen questions\nMonth\nNet 📈\nMay\nJune\n42\nNet & tax\nFinal\nAfter the table",
    );
    expect(slide.speakerNotes).toBe("Explain the variance & risks.");
    expect(slide.tables).toHaveLength(1);
    const table = slide.tables?.[0];
    expect(table).toMatchObject({ headerRow: true, headerColumn: true });
    expect(
      table?.rows.map((row) =>
        row.map((cell) => slide.slideText.slice(cell.startOffset, cell.endOffset)),
      ),
    ).toEqual([
      ["Month", "Net 📈"],
      ["May", ""],
      ["June", "42\nNet & tax\nFinal"],
    ]);
    expect(chunks[1]?.payload).toEqual({
      kind: "slides",
      slideText: "Next steps\nConfirm the dates",
    });
    const flat = [...produceSlidesChunks({ ...input, includeTables: false })];
    expect(flat[0]?.payload).not.toHaveProperty("tables");
    const firstBytes = Buffer.byteLength(slide.slideText + slide.speakerNotes);
    const renderBytes =
      firstBytes +
      Buffer.byteLength("Next steps\nConfirm the dates") +
      Buffer.byteLength(JSON.stringify({ tables: slide.tables }));
    const parsed = parseSlides(buildTableSlidesFixture(), {
      ...input.budget,
      maxRenderBytes: renderBytes,
    });
    if (!parsed) throw new Error("Expected a readable deck");
    expect(parsed.tables.get(1)).toEqual(slide.tables);
    const capped = { ...input.budget, maxRenderBytes: renderBytes - 1 };
    expect(parseSlides(buildTableSlidesFixture(), capped)?.tables.size).toBe(0);
    expect([...produceSlidesChunks({ ...input, parsed, budget: capped })]).toEqual(flat);
    for (const cap of [
      { maxSlideTextBytes: firstBytes },
      {
        maxRenderBytes: firstBytes + Buffer.byteLength("Next steps\nConfirm the dates"),
      },
    ]) {
      const limited = [...produceSlidesChunks({ ...input, budget: { ...input.budget, ...cap } })];
      expect(limited).toEqual(flat);
      expect(limited.at(-1)?.isFinal).toBe(true);
    }
  });

  it("emits one chunk per slide with the slide number", () => {
    writeFileSync(
      filePath,
      buildPptxFixture([
        { title: "Intro", bullets: ["first"] },
        { title: "Demo", bullets: ["step one"] },
      ]),
    );
    const chunks = [
      ...produceSlidesChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: DEFAULT_SLIDES_BUDGET,
      }),
    ];
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.descriptor).toEqual({ kind: "slides", slide: 1 });
    expect(chunks[0]?.payload).toEqual({ kind: "slides", slideText: "Intro\nfirst" });
    expect(chunks.at(-1)?.isFinal).toBe(true);
  });

  it("follows the presentation order and only the current slide's internal notes relationship", () => {
    writeFileSync(filePath, buildReviewSlidesFixture());
    const input = {
      filePath,
      targetId,
      chunkId,
      sourceVersion: versionOfFile(),
      includeSpeakerNotes: true,
      budget: DEFAULT_SLIDES_BUDGET,
    };
    const chunks = [...produceSlidesChunks(input)];
    expect(chunks.map((chunk) => chunk.payload)).toEqual([
      {
        kind: "slides",
        slideText: "Quarterly review\nForecast and actuals\nOpen questions",
        speakerNotes: "Explain the variance & risks.",
      },
      { kind: "slides", slideText: "Next steps\nConfirm the dates" },
    ]);
    const limited = [
      ...produceSlidesChunks({
        ...input,
        budget: { ...DEFAULT_SLIDES_BUDGET, maxSlideTextBytes: 57 },
      }),
    ];
    expect(limited[0]?.payload).toMatchObject({ speakerNotes: "Expla" });
    const capped = [
      ...produceSlidesChunks({
        ...input,
        budget: { ...DEFAULT_SLIDES_BUDGET, maxRenderBytes: 52 },
      }),
    ];
    expect(capped).toHaveLength(1);
    expect(capped[0]?.payload).toEqual({
      kind: "slides",
      slideText: "Quarterly review\nForecast and actuals\nOpen questions",
    });
  });

  it("yields nothing for a malformed deck", () => {
    writeFileSync(filePath, Buffer.from("not a zip"));
    const chunks = [
      ...produceSlidesChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: DEFAULT_SLIDES_BUDGET,
      }),
    ];
    expect(chunks).toHaveLength(0);
  });
});
