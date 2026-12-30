import {
  CANVAS_MAX_DECK_SLIDES,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasBlockId,
  decodeCanvasDefinition,
} from "@octant/contracts/canvas";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { describe, expect, it } from "vitest";
import {
  CANVAS_DECK_PPTX_DESCRIPTION,
  CANVAS_DECK_PPTX_SLIDE_EMU,
  buildCanvasDeckPptx,
  buildCanvasEditablePptx,
  canvasEditablePptxPreview,
} from "./canvasDeckPptx";
import { canvasEditableDeck, canvasEditableSlidePreview } from "./canvasEditableDeck";
import { readCanvasPowerPointImport } from "./canvasPowerPointImport";
import { buildSupportBundleZip } from "./supportBundlePolicy";

/** The entries of a stored zip, read back from its local headers. */
function entries(bytes: Uint8Array): ReadonlyMap<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found = new Map<string, Uint8Array>();
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    expect(view.getUint16(offset + 8, true)).toBe(0);
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    const start = offset + 30 + nameLength;
    found.set(name, bytes.subarray(start, start + size));
    offset = start + size;
  }
  return found;
}

function text(files: ReadonlyMap<string, Uint8Array>, path: string): string {
  const file = files.get(path);
  if (file === undefined) throw new Error(`${path} is missing`);
  return new TextDecoder().decode(file);
}

const PNG_A = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const PNG_B = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]);

describe("buildCanvasDeckPptx", () => {
  const bytes = buildCanvasDeckPptx({
    title: "Launch review",
    slides: [
      { title: "Revenue grew <fast> & wide", picture: PNG_A, width: 1920, height: 1080 },
      { title: "A phone screen", picture: PNG_B, width: 390, height: 844 },
    ],
    modifiedAt: new Date("2026-12-20T10:00:00.000Z"),
  });
  const files = entries(bytes);

  it("writes the parts a presentation needs, one slide and picture per slide", () => {
    expect([...files.keys()]).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/core.xml",
      "docProps/app.xml",
      "ppt/presentation.xml",
      "ppt/_rels/presentation.xml.rels",
      "ppt/presProps.xml",
      "ppt/viewProps.xml",
      "ppt/theme/theme1.xml",
      "ppt/slideMasters/slideMaster1.xml",
      "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      "ppt/slideLayouts/slideLayout1.xml",
      "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      "ppt/slides/slide1.xml",
      "ppt/slides/_rels/slide1.xml.rels",
      "ppt/media/slide1.png",
      "ppt/slides/slide2.xml",
      "ppt/slides/_rels/slide2.xml.rels",
      "ppt/media/slide2.png",
    ]);
    expect(files.get("ppt/media/slide1.png")).toEqual(PNG_A);
    expect(files.get("ppt/media/slide2.png")).toEqual(PNG_B);
    const types = text(files, "[Content_Types].xml");
    expect(types).toContain('<Default Extension="png" ContentType="image/png"/>');
    expect(types).toContain('PartName="/ppt/slides/slide2.xml"');
  });

  it("lists the slides in order at 16:9", () => {
    const presentation = text(files, "ppt/presentation.xml");
    expect(presentation).toContain(
      `<p:sldSz cx="${String(CANVAS_DECK_PPTX_SLIDE_EMU.width)}" cy="${String(CANVAS_DECK_PPTX_SLIDE_EMU.height)}"/>`,
    );
    expect(presentation).toContain(
      '<p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId4"/></p:sldIdLst>',
    );
    const rels = text(files, "ppt/_rels/presentation.xml.rels");
    expect(rels).toContain(
      'Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"',
    );
    expect(rels).toContain(
      'Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps"',
    );
    expect(text(files, "ppt/slides/_rels/slide2.xml.rels")).toContain(
      'Target="../media/slide2.png"',
    );
  });

  it("names each slide in its title placeholder and its picture's description, escaped", () => {
    const first = text(files, "ppt/slides/slide1.xml");
    expect(first).toContain('<p:ph type="title"/>');
    expect(first).toContain("<a:t>Revenue grew &lt;fast&gt; &amp; wide</a:t>");
    expect(first).toContain('descr="Revenue grew &lt;fast&gt; &amp; wide"');
    // The title comes before the picture, so the picture covers it.
    expect(first.indexOf("<p:sp>")).toBeLessThan(first.indexOf("<p:pic>"));
    expect(first).toContain('<a:off x="0" y="0"/><a:ext cx="12192000" cy="6858000"/>');
  });

  it("fits a picture of another shape inside the slide, centred and unstretched", () => {
    const second = text(files, "ppt/slides/slide2.xml");
    const scale = 6_858_000 / 844;
    const width = Math.round(390 * scale);
    expect(second).toContain(
      `<a:off x="${String(Math.round((12_192_000 - width) / 2))}" y="0"/><a:ext cx="${String(width)}" cy="6858000"/>`,
    );
  });

  it("says in its properties that the slides are pictures and not editable", () => {
    const core = text(files, "docProps/core.xml");
    expect(core).toContain("<dc:title>Launch review</dc:title>");
    expect(core).toContain(`<dc:description>${CANVAS_DECK_PPTX_DESCRIPTION}</dc:description>`);
    expect(CANVAS_DECK_PPTX_DESCRIPTION).toContain("cannot be edited");
    expect(core).toContain("2026-12-20T10:00:00Z");
    expect(text(files, "docProps/app.xml")).toContain("<Slides>2</Slides>");
  });

  it("names a slide by its place when its title cannot be written", () => {
    const one = entries(
      buildCanvasDeckPptx({
        title: "Deck",
        slides: [{ title: "\u0001\u0002", picture: PNG_A, width: 1920, height: 1080 }],
        modifiedAt: new Date("2026-12-20T10:00:00.000Z"),
      }),
    );
    expect(text(one, "ppt/slides/slide1.xml")).toContain("<a:t>Slide 1</a:t>");
  });
});

describe("editable PowerPoint downloads", () => {
  const blockId = decodeCanvasBlockId("review");
  const block = (value: object) =>
    decodeCanvasBlock({ schemaVersion: CANVAS_SCHEMA_VERSION, ...value });
  const intro = block({
    kind: "rich-text",
    blockId: "intro",
    text: "Sales & support\n- East\n- West",
  });
  const metric = block({
    kind: "metric",
    blockId: "ratio",
    label: "Retention",
    value: 0.87,
    format: "percent",
  });
  const columns = [
    { id: "region", label: "Region", type: "text" },
    { id: "rate", label: "Change", type: "number", format: "percent" },
  ];
  const table = block({
    kind: "table",
    blockId: "table",
    columns,
    rows: [{ id: "secret-row-id", cells: ["North", 0.12] }, ["/private/plan.txt", 0.09]],
  });
  const slides = [
    {
      slideId: "a",
      blockId: "intro",
      layout: "split",
      title: "Highlights",
      notes: "Private notes",
      takeaway: "Both regions grew.",
    },
    { slideId: "b", blockId: "ratio", title: "Returning customers" },
    { slideId: "c", blockId: "table", title: "Regional growth" },
  ];
  const deck = block({
    kind: "deck",
    blockId,
    title: "Review",
    header: "Results",
    footer: "sk-pr\u0001oj-0123456789abcdef",
    slides,
  });

  it("reopens styled text, bullets, a big number and a native table without pictures or hidden content", () => {
    const choice = canvasEditableDeck([intro, metric, table, deck], blockId);
    if (choice.kind !== "ready") throw new Error(choice.message);
    expect(choice.slides[0]).toMatchObject({ footer: "[redacted]", split: true });
    const bytes = buildCanvasEditablePptx(choice, new Date("2026-12-22T12:00:00Z"), {
      headingFont: "A & B",
      bodyFont: "Dora",
      heading: "1340DC",
      text: "123456",
      band: "D0E1FE",
    });
    const files = entries(bytes);
    const first = text(files, "ppt/slides/slide1.xml");
    expect(first).toContain('<p:ph type="title"/>');
    expect(first).toContain('<p:ph type="body" idx="1"/>');
    expect(first).toContain("Sales &amp; support");
    expect(first).toContain('<a:buChar char="•"/>');
    expect(first).toContain('<a:latin typeface="A &amp; B"/>');
    expect(first).toContain('<a:srgbClr val="1340DC"/>');
    for (const label of ["Results", "Both regions grew.", "[redacted]", "1 / 3"]) {
      expect(first).toContain(`<a:t>${label}</a:t>`);
    }
    const second = text(files, "ppt/slides/slide2.xml");
    expect(second).toContain("<a:t>87%</a:t>");
    expect(second).toContain("<a:t>Retention</a:t>");
    const third = text(files, "ppt/slides/slide3.xml");
    expect(third).toContain("<a:tbl>");
    expect(third).toContain('<a:srgbClr val="D0E1FE"/>');
    const core = text(files, "docProps/core.xml");
    expect(core).toContain("Editable PowerPoint slides");
    expect(core).toContain("2026-12-22T12:00:00Z");
    expect(new TextDecoder().decode(bytes)).not.toMatch(
      /ppt\/media|<p:pic>|relationships\/image|Private notes|secret-row-id|private\/plan|0123456789abcdef/,
    );
    const reopened = readCanvasPowerPointImport(bytes, undefined);
    expect(reopened.ok && reopened.parts.find((part) => part.kind === "table")).toMatchObject({
      rows: [
        ["North", "12%"],
        ["[redacted]", "9%"],
      ],
    });
  });

  it("checks the original text and each outgoing paragraph before showing or writing them", () => {
    const unsafe = block({
      kind: "rich-text",
      blockId: "intro",
      text: "Sales\n- file:internal",
    });
    const labels = block({
      kind: "deck",
      blockId,
      title: "Review",
      slides,
      header: "Source\u000b/private/plan.txt",
      footer: "Q3 \ud800",
    });
    const choice = canvasEditableDeck([unsafe, metric, table, labels], blockId);
    if (choice.kind !== "ready") throw new Error(choice.message);
    expect(choice.slides[0]).toMatchObject({
      header: "[redacted]",
      footer: "Q3 �",
      body: { lines: ["[redacted]"] },
    });
    const files = entries(buildCanvasEditablePptx(choice, new Date(0), {}));
    const slide = text(files, "ppt/slides/slide1.xml");
    expect(slide).not.toMatch(/private|internal/);
    expect(slide).toContain("<a:t>Q3 �</a:t>");
  });

  it("keeps an empty line in the reviewed header blank on the exported slide", () => {
    const header = "Welcome\n  \nTeam";
    const labels = block({ kind: "deck", blockId, title: "Review", header, slides });
    const choice = canvasEditableDeck([intro, metric, table, labels], blockId);
    if (choice.kind !== "ready" || !choice.slides[0]) throw new Error("Expected a slide");
    expect(canvasEditableSlidePreview(choice.slides[0])).toContain(header);
    const files = entries(buildCanvasEditablePptx(choice, new Date(0), {}));
    const xml = text(files, "ppt/slides/slide1.xml");
    expect(xml).toMatch(/<a:t>Welcome<\/a:t>.*<a:t><\/a:t>.*<a:t>Team<\/a:t>/s);
    expect(xml).not.toContain("[redacted]");
  });

  it("checks the entire reviewed presentation, including relationships and version metadata", () => {
    const createdAt = decodeUtcTimestamp("2026-12-22T12:00:00.000Z");
    const definition = decodeCanvasDefinition({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "/private/report.txt",
      blocks: [intro, metric, table, deck],
      sourceManifest: [],
      provenance: {
        hostId: "local",
        mode: "chat",
        projectId: null,
        threadId: "44444444-4444-4444-8444-444444444444",
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
        providerInstanceId: "55555555-5555-4555-8555-555555555555",
        modelId: "model-1",
        createdAt,
      },
    });
    const preview = canvasEditablePptxPreview({ definition, createdAt }, blockId);
    if (preview.kind !== "ready") throw new Error("Expected a presentation");
    expect(preview.fileName).toBe("canvas.pptx");
    expect(preview.slides).toHaveLength(3);
    const words = preview.slides.map(canvasEditableSlidePreview).join("\n\n");
    expect(words).toContain("Sales & support\n- East\n- West");
    expect(words).toContain("87%\nRetention");
    expect(words).toContain("North · 12%\n[redacted] · 9%");
    expect(words).not.toMatch(/Private notes|secret-row-id|private|0123456789abcdef/);
    const choice = canvasEditableDeck(definition.blocks, blockId);
    if (choice.kind !== "ready") throw new Error(choice.message);
    const date = new Date(createdAt);
    const bytes = buildCanvasEditablePptx(choice, date, {});
    expect(preview.byteLength).toBe(bytes.byteLength);
    expect(preview.matches(bytes)).toBe(true);
    expect(preview.matches(buildCanvasEditablePptx(choice, new Date(0), {}))).toBe(false);
    const files = entries(bytes);
    for (const [name, before, after] of [
      ["ppt/_rels/presentation.xml.rels", "slide3.xml", "slide2.xml"],
      ["docProps/core.xml", "Review", "Hidden"],
      ["ppt/slides/slide3.xml", "North", "South"],
    ] as const) {
      const changed = buildSupportBundleZip(
        [...files].map(([path, contents]) => ({
          path,
          contents: path === name ? text(files, path).replace(before, after) : contents,
        })),
        date,
      );
      expect(changed.byteLength).toBe(preview.byteLength);
      expect(preview.matches(changed)).toBe(false);
    }
  });

  it.each([
    ["headline", 480, 6],
    ["split", 320, 3],
  ] as const)(
    "keeps every slide at the %s text and table limits and refuses overflow",
    (layout, characters, width) => {
      const prose = "A".repeat(characters - 14) + "\nB".repeat(7);
      const paragraph = (text: string) => block({ kind: "rich-text", blockId: "text", text });
      const grid = (count: number) =>
        block({
          kind: "table",
          blockId: "grid",
          columns: Array.from({ length: count }, (_, i) => ({
            id: `c${i}`,
            label: `Column ${i}`,
            type: "text",
          })),
          rows: Array.from({ length: 6 }, () => Array.from({ length: count }, () => "Cell")),
        });
      const full = block({
        kind: "deck",
        blockId,
        title: "Results",
        slides: Array.from({ length: CANVAS_MAX_DECK_SLIDES }, (_, index) => ({
          slideId: `s${index}`,
          blockId: index % 2 === 0 ? "text" : "grid",
          layout,
        })),
      });
      const choice = canvasEditableDeck([paragraph(prose), grid(width), full], blockId);
      if (choice.kind !== "ready") throw new Error(choice.message);
      const reopened = readCanvasPowerPointImport(
        buildCanvasEditablePptx(choice, new Date(0), {}),
        undefined,
      );
      if (!reopened.ok) throw new Error(reopened.message);
      expect(reopened.parts.filter((part) => part.kind === "heading")).toHaveLength(
        CANVAS_MAX_DECK_SLIDES,
      );
      const last = reopened.parts.at(-1);
      expect(last?.kind === "table" && last.header).toHaveLength(width);
      expect(last?.kind === "table" && last.rows).toHaveLength(6);
      for (const sources of [
        [paragraph(prose + "X"), grid(width)],
        [paragraph(prose), grid(width + 1)],
      ]) {
        expect(canvasEditableDeck([...sources, full], blockId)).toMatchObject({
          kind: "unavailable",
          message: expect.stringContaining("Print / Save PDF"),
        });
      }
    },
  );

  it("refuses the entire deck on unsupported content or an ambiguous or missing source", () => {
    for (const source of [
      block({ kind: "rich-text", blockId: "intro", text: "[Text](https://example.com)" }),
      block({ kind: "rich-text", blockId: "intro", text: "Line\n".repeat(9).trim() }),
      block({ kind: "rich-text", blockId: "intro", text: "Text".repeat(100) }),
      block({ kind: "progress", blockId: "intro", label: "Progress", value: 0.5 }),
      block({
        kind: "table",
        blockId: "intro",
        columns,
        rows: Array.from({ length: 7 }, () => ["West", 0]),
      }),
    ]) {
      expect(canvasEditableDeck([source, metric, table, deck], blockId)).toMatchObject({
        kind: "unavailable",
        message: expect.stringMatching(/Slide 1 cannot be made editable because of its .*PDF/),
        blocked: expect.stringMatching(/because of its (?:text|progress|table)/),
      });
    }
    for (const sources of [[], [deck], [intro, intro, deck], [intro, deck, deck]]) {
      expect(canvasEditableDeck([metric, table, ...sources], blockId).kind).toBe("unavailable");
    }
  });
});
