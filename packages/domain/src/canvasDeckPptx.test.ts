import { describe, expect, it } from "vitest";
import {
  CANVAS_DECK_PPTX_DESCRIPTION,
  CANVAS_DECK_PPTX_SLIDE_EMU,
  buildCanvasDeckPptx,
} from "./canvasDeckPptx";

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
