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
import { readWorkZip, writeWorkZip } from "../work/workZipPort";
import { computePreviewSourceVersion } from "./previewSourceVersion";
import {
  computeSlidesBounds,
  parseSlides,
  produceSlidesChunks,
  DEFAULT_SLIDES_BUDGET,
} from "./previewSlidesChunker";
import { buildPptxFixture, buildReviewSlidesFixture } from "./previewTestFixtures";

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
    expect(parseSlides(bytes, DEFAULT_SLIDES_BUDGET)?.slides).toEqual([
      "\nCash & equivalents\nApril",
    ]);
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
