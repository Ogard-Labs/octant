import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { OoxmlInflateRaw } from "./canvasOoxmlArchive";
import { ooxmlFixture, ooxmlRels, powerPointFixture } from "./canvasOoxmlFixtures";
import { CANVAS_MAX_BLOCKS } from "@octant/contracts/canvas";
import { readCanvasPowerPointImport } from "./canvasPowerPointImport";

const inflate: OoxmlInflateRaw = (compressed, maxOutputLength) => {
  try {
    return { ok: true, bytes: new Uint8Array(inflateRawSync(compressed, { maxOutputLength })) };
  } catch (error) {
    return { ok: false, reason: error instanceof RangeError ? "too-large" : "unreadable" };
  }
};

describe("reading a PowerPoint file", () => {
  it("reads slides in the deck's order with titles, bullets by level, tables, and notes", () => {
    const read = readCanvasPowerPointImport(
      powerPointFixture(
        [
          {
            title: "Where we are",
            bullets: [
              [0, "Revenue up"],
              [1, "North led"],
            ],
            pictures: 2,
            notes: "Pause here for questions",
          },
          { bullets: [[0, "No title on this one"]] },
          {
            title: "By region",
            table: [
              ["Region", "Amount"],
              ["North", "40"],
            ],
          },
        ],
        // The deck lists its third slide part first.
        [2, 0, 1],
      ),
      inflate,
    );
    if (!read.ok) throw new Error(read.message);
    expect(read.parts).toEqual([
      { kind: "heading", level: 2, text: "Slide 1: By region" },
      { kind: "table", header: ["Region", "Amount"], rows: [["North", "40"]] },
      { kind: "heading", level: 2, text: "Slide 2: Where we are" },
      { kind: "text", markdown: "- Revenue up\n  - North led" },
      { kind: "notes", text: "Pause here for questions" },
      { kind: "heading", level: 2, text: "Slide 3" },
      { kind: "text", markdown: "- No title on this one" },
    ]);
    expect(read.found).toEqual({ images: 2, markup: 0 });
  });

  it("refuses a file with no slides", () => {
    const empty = ooxmlFixture([{ path: "ppt/presentation.xml", contents: "<p:presentation/>" }]);
    expect(readCanvasPowerPointImport(empty, inflate)).toMatchObject({
      ok: false,
      reason: "empty",
    });
  });

  it("reads a notes part every slide names once, with the first slide that names it", () => {
    const slides = Array.from({ length: 64 }, (_, index) => String(index + 1));
    const note = "<a:p><a:r><a:t>Say it slowly</a:t></a:r></a:p>".repeat(20_000);
    const bytes = ooxmlFixture([
      {
        path: "ppt/presentation.xml",
        contents: `<p:presentation><p:sldIdLst>${slides
          .map((number) => `<p:sldId id="${String(255 + Number(number))}" r:id="rId${number}"/>`)
          .join("")}</p:sldIdLst></p:presentation>`,
      },
      {
        path: "ppt/_rels/presentation.xml.rels",
        contents: ooxmlRels(
          slides.map((number) => [`rId${number}`, "slide", `slides/slide${number}.xml`] as const),
        ),
      },
      ...slides.flatMap((number) => [
        {
          path: `ppt/slides/slide${number}.xml`,
          contents: "<p:sld><p:cSld><p:spTree/></p:cSld></p:sld>",
        },
        {
          path: `ppt/slides/_rels/slide${number}.xml.rels`,
          contents: ooxmlRels([["rId9", "notesSlide", "../notesSlides/shared.xml"]]),
        },
      ]),
      {
        path: "ppt/notesSlides/shared.xml",
        contents: `<p:notes><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:txBody>${note}</p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
      },
    ]);
    const started = performance.now();
    const read = readCanvasPowerPointImport(bytes, inflate);
    expect(performance.now() - started).toBeLessThan(1_000);
    if (!read.ok) throw new Error(read.message);
    expect(read.parts.filter((part) => part.kind === "notes")).toHaveLength(1);
    expect(read.parts[1]).toMatchObject({ kind: "notes" });
    expect(read.parts.filter((part) => part.kind === "heading")).toHaveLength(64);
  });

  it("reads a slide the deck lists again once, and stops at what a Canvas holds", () => {
    const repeated = readCanvasPowerPointImport(
      powerPointFixture([{ title: "Only", bullets: [[0, "Point"]] }], Array(5_000).fill(0)),
      inflate,
    );
    if (!repeated.ok) throw new Error(repeated.message);
    expect(repeated.parts).toEqual([
      { kind: "heading", level: 2, text: "Slide 1: Only" },
      { kind: "text", markdown: "- Point" },
    ]);

    const many = readCanvasPowerPointImport(
      powerPointFixture(
        Array.from({ length: 1_500 }, (_, index) => ({ title: `T${String(index)}` })),
      ),
      inflate,
    );
    if (!many.ok) throw new Error(many.message);
    expect(many.parts.length).toBeLessThan(1_500);
    expect(many.parts.length).toBeGreaterThan(CANVAS_MAX_BLOCKS);
  });
});
