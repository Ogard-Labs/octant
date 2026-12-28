import { readWorkZip, writeWorkZip, type WorkZipEntry } from "../folder/workZipPort";

const textEncoder = new TextEncoder();

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function columnLetter(index: number): string {
  let n = index;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/**
 * Build a valid minimal single-worksheet XLSX container from a grid of
 * cell values. Mirrors the Work encoder's structure so the preview
 * workbook parser can round-trip representative fixtures. With
 * `sharedStrings`, each distinct value is stored once in the shared-string
 * table and cells refer to it, as Excel writes them.
 */
export function buildXlsxFixture(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  options: {
    readonly sharedStrings?: boolean;
    readonly views?: string;
    readonly merges?: string;
  } = {},
): Uint8Array {
  const shared: string[] = [];
  const sharedIndex = new Map<string, number>();
  let body = "";
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex];
    if (cells === undefined) continue;
    const rowNumber = rowIndex + 1;
    body += `<row r="${rowNumber}">`;
    for (let colIndex = 0; colIndex < cells.length; colIndex += 1) {
      const ref = `${columnLetter(colIndex)}${rowNumber}`;
      const value = cells[colIndex] ?? "";
      if (options.sharedStrings === true) {
        let index = sharedIndex.get(value);
        if (index === undefined) {
          index = shared.length;
          shared.push(value);
          sharedIndex.set(value, index);
        }
        body += `<c r="${ref}" t="s"><v>${index}</v></c>`;
      } else {
        body += `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`;
      }
    }
    body += "</row>";
  }
  const worksheetXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    (options.views ?? "") +
    "<sheetData>" +
    body +
    "</sheetData>" +
    (options.merges ?? "") +
    "</worksheet>";
  return writeWorkZip([
    {
      name: "[Content_Types].xml",
      data: textEncoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ),
    },
    {
      name: "_rels/.rels",
      data: textEncoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: textEncoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
    },
    {
      name: "xl/workbook.xml",
      data: textEncoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
    },
    { name: "xl/worksheets/sheet1.xml", data: textEncoder.encode(worksheetXml) },
    ...(options.sharedStrings === true
      ? [
          {
            name: "xl/sharedStrings.xml",
            data: textEncoder.encode(
              '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
                shared.map((value) => `<si><t>${escapeXml(value)}</t></si>`).join("") +
                "</sst>",
            ),
          },
        ]
      : []),
  ]);
}

/**
 * Build a valid minimal DOCX container from paragraph lines.
 */
export function buildDocxFixture(lines: ReadonlyArray<string>): Uint8Array {
  const paragraphs = lines
    .map((line) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`)
    .join("");
  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>' +
    paragraphs +
    "</w:body></w:document>";
  const entries: WorkZipEntry[] = [
    {
      name: "[Content_Types].xml",
      data: textEncoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
    },
    {
      name: "_rels/.rels",
      data: textEncoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
    },
    {
      name: "word/_rels/document.xml.rels",
      data: textEncoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
      ),
    },
    { name: "word/document.xml", data: textEncoder.encode(documentXml) },
  ];
  return writeWorkZip(entries);
}

/**
 * Build a valid minimal PPTX container from slide specs (title + bullets).
 */
export function buildPptxFixture(
  slides: ReadonlyArray<{ readonly title: string; readonly bullets: ReadonlyArray<string> }>,
): Uint8Array {
  const slideCount = slides.length;
  const slideOverrides = slides
    .map((_, i) => {
      const n = i + 1;
      return `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`;
    })
    .join("");
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    slideOverrides +
    "</Types>";
  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>';
  const sldIds = slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("");
  const presentationXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldIdLst>' +
    sldIds +
    '</p:sldIdLst><p:sldSz cx="9144000" cy="6858000" type="screen4x3"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>';
  const presentationRels = slides
    .map((_, i) => {
      const n = i + 1;
      return `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${n}.xml"/>`;
    })
    .join("");
  const presentationRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    presentationRels +
    "</Relationships>";
  const entries: WorkZipEntry[] = [
    { name: "[Content_Types].xml", data: textEncoder.encode(contentTypes) },
    { name: "_rels/.rels", data: textEncoder.encode(rootRels) },
    { name: "ppt/_rels/presentation.xml.rels", data: textEncoder.encode(presentationRelsXml) },
    { name: "ppt/presentation.xml", data: textEncoder.encode(presentationXml) },
  ];
  for (let i = 0; i < slideCount; i += 1) {
    const n = i + 1;
    const slide = slides[i];
    if (slide === undefined) continue;
    const titleText = escapeXml(slide.title);
    const bodyRuns = slide.bullets
      .map(
        (bullet) =>
          `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${escapeXml(bullet)}</a:t></a:r></a:p>`,
      )
      .join("");
    const bodyParagraphs =
      bodyRuns.length > 0 ? bodyRuns : `<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>`;
    const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt x="0" cy="0"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title ${n}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><p:xfrm><a:off x="457200" y="274638"/><a:ext cx="8229600" cy="1143000"/></p:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${titleText}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Content ${n}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><p:xfrm><a:off x="457200" y="1600200"/><a:ext cx="8229600" cy="4572000"/></p:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${bodyParagraphs}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    entries.push({ name: `ppt/slides/slide${n}.xml`, data: textEncoder.encode(slideXml) });
  }
  return writeWorkZip(entries);
}

/**
 * Build a valid minimal PDF 1.4 document from page text lines. Each page
 * holds up to `linesPerPage` lines. Uses uncompressed content streams so
 * the preview PDF parser can extract text without FlateDecode.
 */
export function buildPdfFixture(pages: ReadonlyArray<ReadonlyArray<string>>): Uint8Array {
  const pageCount = Math.max(1, pages.length);
  const objects: Array<{ number: number; body: string }> = [];
  objects.push({ number: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" });
  const pageRefs = Array.from({ length: pageCount }, (_, i) => `${3 + i * 2} 0 R`);
  objects.push({
    number: 2,
    body: `<< /Type /Pages /Count ${pageCount} /Kids [${pageRefs.join(" ")}] >>`,
  });
  const fontObjectNumber = 3 + pageCount * 2;
  for (let page = 0; page < pageCount; page += 1) {
    const pageObjectNumber = 3 + page * 2;
    const contentObjectNumber = 4 + page * 2;
    const lines = pages[page] ?? [];
    const escaped = lines.map((line) => line.replace(/([\\()])/g, "\\$1"));
    const streamParts: string[] = ["BT", "/F1 12 Tf", "50 750 Td", "14 TL"];
    if (escaped.length > 0) {
      streamParts.push(`(${escaped[0]}) Tj`);
      for (let i = 1; i < escaped.length; i += 1) {
        streamParts.push("T*");
        streamParts.push(`(${escaped[i]}) Tj`);
      }
    }
    streamParts.push("ET");
    const stream = streamParts.join("\n");
    objects.push({
      number: pageObjectNumber,
      body: [
        "<< /Type /Page",
        "  /Parent 2 0 R",
        "  /MediaBox [0 0 612 792]",
        `  /Resources << /Font << /F1 ${fontObjectNumber} 0 R >> >>`,
        `  /Contents ${contentObjectNumber} 0 R`,
        ">>",
      ].join("\n"),
    });
    objects.push({
      number: contentObjectNumber,
      body: [
        `<< /Length ${Buffer.byteLength(stream, "latin1")} >>`,
        "stream",
        stream,
        "endstream",
      ].join("\n"),
    });
  }
  objects.push({
    number: fontObjectNumber,
    body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  });
  const header = "%PDF-1.4\n";
  const chunks: Uint8Array[] = [Buffer.from(header, "latin1")];
  const offsets = new Map<number, number>();
  let offset = header.length;
  for (const obj of objects) {
    offsets.set(obj.number, offset);
    const objText = `${obj.number} 0 obj\n${obj.body}\nendobj\n`;
    const objBytes = Buffer.from(objText, "latin1");
    chunks.push(objBytes);
    offset += objBytes.byteLength;
  }
  const xrefStart = offset;
  const xrefLines: string[] = [`xref`, `0 ${objects.length + 1}`, `0000000000 65535 f `];
  for (let n = 1; n <= objects.length; n += 1) {
    xrefLines.push(`${offsets.get(n)!.toString().padStart(10, "0")} 00000 n `);
  }
  chunks.push(Buffer.from(xrefLines.join("\n") + "\n", "latin1"));
  const trailer = [
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    `${xrefStart}`,
    "%%EOF",
  ].join("\n");
  chunks.push(Buffer.from(trailer + "\n", "latin1"));
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}

function editPart(
  entries: Map<string, Uint8Array>,
  part: string,
  find: string,
  replacement: string,
) {
  const xml = new TextDecoder().decode(entries.get(part));
  if (!xml.includes(find)) throw new Error("Missing fixture part text");
  entries.set(part, textEncoder.encode(xml.replace(find, replacement)));
}

/** Alternate namespace prefix, two numbering levels and a multi-paragraph cell. */
export function buildReviewDocumentFixture(): Uint8Array {
  return buildNumberedDocumentFixture(
    `<d:p><d:pPr><d:pStyle d:val="Heading2"/></d:pPr><d:r><d:t>Annual </d:t></d:r><d:r><d:t>review</d:t></d:r></d:p>
    <d:p><d:pPr><d:numPr><d:numId d:val="7"/></d:numPr></d:pPr><d:r><d:t>Check dates</d:t></d:r></d:p>
    <d:p><d:pPr><d:numPr><d:ilvl d:val="1"/><d:numId d:val="7"/></d:numPr></d:pPr><d:r><d:t>June</d:t></d:r></d:p>
    <d:tbl>
      <d:tr><d:trPr><d:tblHeader/></d:trPr><d:tc><d:p><d:r><d:t>Month</d:t></d:r></d:p></d:tc><d:tc><d:p><d:r><d:t>Total</d:t></d:r></d:p></d:tc></d:tr>
      <d:tr><d:tc><d:p><d:r><d:t>June</d:t></d:r></d:p><d:p/></d:tc><d:tc><d:p><d:r><d:t>42</d:t></d:r></d:p></d:tc></d:tr>
    </d:tbl>
    <d:p><d:r><d:t>End</d:t></d:r></d:p>`,
    `<d:abstractNum d:abstractNumId="0">
      <d:lvl d:ilvl="0"><d:numFmt d:val="decimal"/></d:lvl>
      <d:lvl d:ilvl="1"><d:numFmt d:val="bullet"/></d:lvl>
    </d:abstractNum>
    <d:num d:numId="7"><d:abstractNumId d:val="0"/></d:num>`,
  );
}

export function buildNumberedDocumentFixture(body: string, numbering: string): Uint8Array {
  const entries = readWorkZip(buildDocxFixture([]));
  const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  editPart(
    entries,
    "word/_rels/document.xml.rels",
    "</Relationships>",
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="lists.xml"/></Relationships>',
  );
  editPart(
    entries,
    "[Content_Types].xml",
    "</Types>",
    '<Override PartName="/word/lists.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>',
  );
  entries.set(
    "word/lists.xml",
    textEncoder.encode(`<d:numbering xmlns:d="${word}">${numbering}</d:numbering>`),
  );
  entries.set(
    "word/document.xml",
    textEncoder.encode(`<d:document xmlns:d="${word}"><d:body>${body}</d:body></d:document>`),
  );
  return writeWorkZip(Array.from(entries, ([name, data]) => ({ name, data })));
}

export function buildStyledWorkbookFixture(options: {
  readonly properties?: string;
  readonly styles: string;
  readonly rows: string;
  readonly external?: boolean;
}): Uint8Array {
  const entries = readWorkZip(buildXlsxFixture([]));
  const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  editPart(entries, "xl/workbook.xml", "<sheets>", (options.properties ?? "") + "<sheets>");
  editPart(
    entries,
    "xl/_rels/workbook.xml.rels",
    "</Relationships>",
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="formats.xml" ${options.external ? 'TargetMode="External"' : ""}/></Relationships>`,
  );
  editPart(
    entries,
    "[Content_Types].xml",
    "</Types>",
    '<Override PartName="/xl/formats.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
  );
  entries.set(
    "xl/formats.xml",
    textEncoder.encode(`<styleSheet xmlns="${ns}">${options.styles}</styleSheet>`),
  );
  editPart(entries, "xl/worksheets/sheet1.xml", "</sheetData>", options.rows + "</sheetData>");
  return writeWorkZip(Array.from(entries, ([name, data]) => ({ name, data })));
}

/** An ordinary sheet, plus sparse cells and stored formula outcomes for review. */
export function buildReviewWorkbookFixture(): Uint8Array {
  const entries = readWorkZip(
    buildXlsxFixture([
      ["Forecast", "Units", "Total"],
      ["January", "12"],
    ]),
  );
  editPart(
    entries,
    "xl/workbook.xml",
    "</sheets>",
    '<sheet r:id="rId2" sheetId="2" name="Checks &amp; totals"/></sheets>',
  );
  editPart(
    entries,
    "xl/_rels/workbook.xml.rels",
    "</Relationships>",
    '<Relationship Target="/xl/worksheets/sheet2.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Id="rId2"/></Relationships>',
  );
  editPart(
    entries,
    "[Content_Types].xml",
    "</Types>",
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  );
  editPart(
    entries,
    "xl/worksheets/sheet1.xml",
    "</row></sheetData>",
    '<c r="C2"><f>B2*10</f><v>120</v></c></row></sheetData>',
  );
  entries.set(
    "xl/worksheets/sheet2.xml",
    textEncoder.encode(`<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>
    <x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:r><x:t>Review </x:t></x:r><x:r><x:t>results</x:t></x:r></x:is></x:c><x:c r="B1"><x:v>42</x:v></x:c></x:row>
    <x:row r="2"><x:c r="A2" t="inlineStr"><x:is><x:t>Cached</x:t></x:is></x:c><x:c r="B2"><x:f>B1-42</x:f><x:v>0</x:v></x:c></x:row>
    <x:row r="3"><x:c r="A3" t="inlineStr"><x:is><x:t>Missing</x:t></x:is></x:c><x:c r="B3"><x:f>SUM(B1:B2)</x:f><x:v/></x:c></x:row>
    <x:row r="4"><x:c r="A4" t="inlineStr"><x:is><x:t>Error</x:t></x:is></x:c><x:c r="B4" t="e"><x:f>B1/B2</x:f><x:v>#DIV/0!</x:v></x:c></x:row>
    <x:row r="5"/>
    <x:row r="7"><x:c r="A7"/><x:c t="b" r="B7"><x:f>B1&lt;0</x:f><x:v>0</x:v></x:c><x:c r="D7" t="e"><x:v>#N/A</x:v></x:c></x:row>
    <x:row r="8"><x:c r="B8" t="str"><x:f>TEXT(B1,"000")</x:f><x:v>042</x:v></x:c><x:c r="AA8"><x:f t="shared" si="4"/><x:v>17</x:v></x:c></x:row>
  </x:sheetData></x:worksheet>`),
  );
  return writeWorkZip(Array.from(entries, ([name, data]) => ({ name, data })));
}

/** The first slide is stored second. Its linked notes have a different part number. */
export function buildReviewSlidesFixture(): Uint8Array {
  const entries = readWorkZip(
    buildPptxFixture([
      { title: "Next steps", bullets: ["Confirm the dates"] },
      { title: "Quarterly review", bullets: ["Forecast and actuals", "Open questions"] },
    ]),
  );
  editPart(
    entries,
    "ppt/presentation.xml",
    '<p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/>',
    '<p:sldId id="257" r:id="rId2"/><p:sldId id="256" r:id="rId1"/>',
  );
  editPart(
    entries,
    "ppt/_rels/presentation.xml.rels",
    'Target="slides/slide2.xml"',
    'Target="/ppt/slides/slide2.xml"',
  );
  editPart(
    entries,
    "[Content_Types].xml",
    "</Types>",
    '<Override PartName="/ppt/notesSlides/notesSlide8.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/></Types>',
  );
  entries.set(
    "ppt/slides/_rels/slide2.xml.rels",
    textEncoder.encode(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide8.xml"/>
    </Relationships>`),
  );
  entries.set(
    "ppt/notesSlides/notesSlide8.xml",
    textEncoder.encode(`<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
    <p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>1</a:t></a:r></a:p></p:txBody></p:sp>
    <p:sp><p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Explain the variance &amp; risks.</a:t></a:r></a:p></p:txBody></p:sp>
    </p:spTree></p:cSld></p:notes>`),
  );
  return writeWorkZip(Array.from(entries, ([name, data]) => ({ name, data })));
}

/** A grouped drawing between two text shapes on the first slide in presentation order. */
export function buildTableSlidesFixture(): Uint8Array {
  const entries = readWorkZip(buildReviewSlidesFixture());
  editPart(
    entries,
    "ppt/slides/slide2.xml",
    "</p:spTree>",
    `<p:grpSp xmlns:d="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:graphicFrame><d:graphic><d:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
        <d:tbl><d:tblPr firstRow="1" firstCol="true"/><d:tblGrid><d:gridCol/><d:gridCol/></d:tblGrid>
          <d:tr>
            <d:tc><d:txBody><d:p><d:r><d:t>Month</d:t></d:r></d:p></d:txBody></d:tc>
            <d:tc><d:txBody><d:p><d:r><d:t>Net 📈</d:t></d:r></d:p></d:txBody></d:tc>
          </d:tr>
          <d:tr>
            <d:tc><d:txBody><d:p><d:r><d:t>May</d:t></d:r></d:p></d:txBody></d:tc>
            <d:tc><d:txBody><d:p/></d:txBody></d:tc>
          </d:tr>
          <d:tr>
            <d:tc><d:txBody><d:p><d:r><d:t>June</d:t></d:r></d:p></d:txBody></d:tc>
            <d:tc><d:txBody>
              <d:p><d:r><d:t>4</d:t></d:r><d:r><d:t>2</d:t></d:r></d:p>
              <d:p><d:r><d:t>Net &amp; tax</d:t></d:r><d:br/><d:r><d:t>Final</d:t></d:r></d:p>
            </d:txBody></d:tc>
          </d:tr>
        </d:tbl>
      </d:graphicData></d:graphic></p:graphicFrame>
      <p:sp><p:txBody><d:p><d:r><d:t>After the table</d:t></d:r></d:p></p:txBody></p:sp>
    </p:grpSp></p:spTree>`,
  );
  return writeWorkZip(Array.from(entries, ([name, data]) => ({ name, data })));
}
