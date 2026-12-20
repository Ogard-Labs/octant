/**
 * Office files built for the import tests: a ZIP of XML parts, each stored or
 * deflated by the function a test passes, so the domain needs no zlib.
 */

export interface OoxmlFixturePart {
  readonly path: string;
  readonly contents: string | Uint8Array;
  /** Deflates the part; absent, the part is stored. */
  readonly deflate?: (bytes: Uint8Array) => Uint8Array;
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export function ooxmlFixture(parts: ReadonlyArray<OoxmlFixturePart>): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const part of parts) {
    const name = encoder.encode(part.path);
    const raw = typeof part.contents === "string" ? encoder.encode(part.contents) : part.contents;
    const data = part.deflate === undefined ? raw : part.deflate(raw);
    const method = part.deflate === undefined ? 0 : 8;
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length);
    const ev = new DataView(entry.buffer);
    ev.setUint32(0, 0x02014b50, true);
    ev.setUint16(4, 20, true);
    ev.setUint16(6, 20, true);
    ev.setUint16(10, method, true);
    ev.setUint32(20, data.length, true);
    ev.setUint32(24, raw.length, true);
    ev.setUint16(28, name.length, true);
    ev.setUint32(42, offset, true);
    entry.set(name, 46);
    chunks.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, parts.length, true);
  endView.setUint16(10, parts.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const bytes = new Uint8Array(all.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of all) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/** A relationships part listing `rels`, each `[id, type, target, external?]`. */
export function ooxmlRels(
  rels: ReadonlyArray<readonly [string, string, string, boolean?]>,
): string {
  const entries = rels
    .map(
      ([id, type, target, external]) =>
        `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${external === true ? ' TargetMode="External"' : ""}/>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries}</Relationships>`;
}

/** A Word document whose body is `body`, with styles naming Heading1 and Heading2. */
export function wordFixture(
  body: string,
  options: {
    readonly rels?: ReadonlyArray<readonly [string, string, string, boolean?]>;
    readonly deflate?: (bytes: Uint8Array) => Uint8Array;
    readonly extra?: ReadonlyArray<OoxmlFixturePart>;
  } = {},
): Uint8Array {
  const styles = `<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Overskrift2"><w:name w:val="heading 2"/></w:style></w:styles>`;
  const document = `<?xml version="1.0" encoding="UTF-8"?><w:document ${W} ${R}><w:body>${body}</w:body></w:document>`;
  const part = (path: string, contents: string): OoxmlFixturePart =>
    options.deflate === undefined
      ? { path, contents }
      : { path, contents, deflate: options.deflate };
  return ooxmlFixture([
    part("[Content_Types].xml", '<?xml version="1.0"?><Types/>'),
    part("word/document.xml", document),
    part("word/styles.xml", styles),
    part("word/_rels/document.xml.rels", ooxmlRels(options.rels ?? [])),
    ...(options.extra ?? []),
  ]);
}

/** A paragraph of `text`, with a style id, and bold or italic runs where asked. */
export function wordParagraph(
  text: string,
  options: { readonly style?: string; readonly bold?: boolean; readonly list?: number } = {},
): string {
  const props = [
    options.style === undefined ? "" : `<w:pStyle w:val="${options.style}"/>`,
    options.list === undefined
      ? ""
      : `<w:numPr><w:ilvl w:val="${String(options.list)}"/><w:numId w:val="1"/></w:numPr>`,
  ].join("");
  const run = `<w:r>${options.bold === true ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
  return `<w:p>${props.length === 0 ? "" : `<w:pPr>${props}</w:pPr>`}${run}</w:p>`;
}

export interface SlideFixture {
  readonly title?: string;
  readonly bullets?: ReadonlyArray<readonly [number, string]>;
  readonly pictures?: number;
  readonly notes?: string;
  readonly table?: ReadonlyArray<ReadonlyArray<string>>;
}

function textBody(paragraphs: ReadonlyArray<readonly [number, string]>): string {
  return `<p:txBody><a:bodyPr/>${paragraphs
    .map(
      ([level, text]) => `<a:p><a:pPr lvl="${String(level)}"/><a:r><a:t>${text}</a:t></a:r></a:p>`,
    )
    .join("")}</p:txBody>`;
}

/** A PowerPoint file of `slides`, listed in the presentation in `order` (by default, as given). */
export function powerPointFixture(
  slides: ReadonlyArray<SlideFixture>,
  order: ReadonlyArray<number> = slides.map((_, index) => index),
): Uint8Array {
  const parts: OoxmlFixturePart[] = [
    { path: "[Content_Types].xml", contents: '<?xml version="1.0"?><Types/>' },
    {
      path: "ppt/presentation.xml",
      contents: `<?xml version="1.0"?><p:presentation ${P} ${R}><p:sldIdLst>${order
        .map((index) => `<p:sldId id="${String(256 + index)}" r:id="rId${String(index + 1)}"/>`)
        .join("")}</p:sldIdLst></p:presentation>`,
    },
    {
      path: "ppt/_rels/presentation.xml.rels",
      contents: ooxmlRels(
        slides.map((_, index) => [
          `rId${String(index + 1)}`,
          "slide",
          `slides/slide${String(index + 1)}.xml`,
        ]),
      ),
    },
  ];
  for (const [index, slide] of slides.entries()) {
    const number = String(index + 1);
    const shapes = [
      slide.title === undefined
        ? ""
        : `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>${textBody([[0, slide.title]])}</p:sp>`,
      slide.bullets === undefined
        ? ""
        : `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr>${textBody(slide.bullets)}</p:sp>`,
      ...Array.from({ length: slide.pictures ?? 0 }, () => "<p:pic><p:nvPicPr/></p:pic>"),
      slide.table === undefined
        ? ""
        : `<p:graphicFrame><a:graphic><a:graphicData><a:tbl>${slide.table
            .map(
              (row) =>
                `<a:tr>${row.map((cell) => `<a:tc><a:txBody><a:p><a:r><a:t>${cell}</a:t></a:r></a:p></a:txBody></a:tc>`).join("")}</a:tr>`,
            )
            .join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
    ].join("");
    parts.push({
      path: `ppt/slides/slide${number}.xml`,
      contents: `<?xml version="1.0"?><p:sld ${P} ${A} ${R}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${shapes}</p:spTree></p:cSld></p:sld>`,
    });
    if (slide.notes !== undefined) {
      parts.push(
        {
          path: `ppt/slides/_rels/slide${number}.xml.rels`,
          contents: ooxmlRels([["rId9", "notesSlide", `../notesSlides/notesSlide${number}.xml`]]),
        },
        {
          path: `ppt/notesSlides/notesSlide${number}.xml`,
          contents: `<?xml version="1.0"?><p:notes ${P} ${A}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>${textBody([[0, slide.notes]])}</p:sp></p:spTree></p:cSld></p:notes>`,
        },
      );
    }
  }
  return ooxmlFixture(parts);
}
