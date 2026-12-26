import { getWorkFormatAdapter } from "./workFormatAdapter";
import { readWorkZip, writeWorkZip } from "./workZipPort";
import "./workFormatAdapters";

const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = "http://schemas.openxmlformats.org/package/2006/relationships";
const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const sheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const presentation = "http://schemas.openxmlformats.org/presentationml/2006/main";
const drawing = "http://schemas.openxmlformats.org/drawingml/2006/main";
const mime = "application/vnd.openxmlformats-officedocument.";
const encoder = new TextEncoder();

export type OfficeFormat = "docx" | "xlsx" | "pptx";
type Parts = Map<string, Uint8Array>;

function seed(format: OfficeFormat, content: string): Parts {
  const adapter = getWorkFormatAdapter(format);
  if (!adapter) throw new Error("Missing adapter");
  return readWorkZip(adapter.encode(content));
}

export function packageBytes(parts: Parts): Uint8Array {
  return writeWorkZip(Array.from(parts, ([name, data]) => ({ name, data })));
}

export function substitute(parts: Parts, path: string, from: string, to: string): void {
  const xml = new TextDecoder().decode(parts.get(path));
  if (!xml.includes(from)) throw new Error(`Missing fixture text in ${path}`);
  parts.set(path, encoder.encode(xml.replace(from, () => to)));
}

function addPart(parts: Parts, name: string, type: string, xml: string): void {
  parts.set(name, encoder.encode(xml));
  substitute(
    parts,
    "[Content_Types].xml",
    "</Types>",
    `<Override PartName="/${name}" ContentType="${mime}${type}+xml"/></Types>`,
  );
}

function relate(parts: Parts, path: string, id: string, kind: string, target: string): void {
  if (!parts.has(path))
    parts.set(path, encoder.encode(`<Relationships xmlns="${rels}"></Relationships>`));
  substitute(
    parts,
    path,
    "</Relationships>",
    `<Relationship Id="${id}" Type="${rel}/${kind}" Target="${target}"/></Relationships>`,
  );
}

export function wordParts(): Parts {
  const parts = seed("docx", "Draft");
  const refs = "word/_rels/document.xml.rels";
  relate(parts, refs, "rId1", "header", "header1.xml");
  relate(parts, refs, "rId2", "comments", "comments.xml");
  relate(parts, refs, "rId3", "image", "media/photo.png");
  addPart(
    parts,
    "word/header1.xml",
    "wordprocessingml.header",
    `<w:hdr xmlns:w="${word}"><w:p><w:r><w:t>Draft</w:t></w:r></w:p></w:hdr>`,
  );
  addPart(
    parts,
    "word/comments.xml",
    "wordprocessingml.comments",
    `<w:comments xmlns:w="${word}"><w:comment w:id="0" w:author="Sam"><w:p><w:r><w:t>Review draft</w:t></w:r></w:p></w:comment></w:comments>`,
  );
  substitute(
    parts,
    "[Content_Types].xml",
    "</Types>",
    '<Default Extension="png" ContentType="image/png"/></Types>',
  );
  parts.set(
    "word/media/photo.png",
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  );
  substitute(
    parts,
    "word/document.xml",
    '<w:p><w:r><w:t xml:space="preserve">Draft</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">Annual </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>Draft</w:t></w:r></w:p>' +
      '<w:tbl><w:tblGrid><w:gridCol w:w="1300"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>Draft</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
      '<w:p><w:commentRangeStart w:id="0"/><w:del w:id="2" w:author="Sam"><w:r><w:delText>Old</w:delText></w:r></w:del><w:ins w:id="3" w:author="Sam"><w:r><w:t>Review</w:t></w:r></w:ins><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>' +
      '<w:sectPr><w:headerReference w:type="default" r:id="rId1"/></w:sectPr>',
  );
  return parts;
}

export function nestedWordParts(): Parts {
  const parts = wordParts();
  const draft = "<w:p><w:r><w:t>Draft</w:t></w:r></w:p>";
  const bold = "<w:rPr><w:b/></w:rPr>";
  // The parent and both inner cells read alike. Empty paragraphs still
  // occupy their own lines, including the one after the nested table.
  substitute(
    parts,
    "word/document.xml",
    draft,
    draft +
      '<w:tbl><w:tblPr><w:tblW w:w="1200" w:type="dxa"/></w:tblPr>' +
      '<w:tblGrid><w:gridCol w:w="600"/><w:gridCol w:w="600"/></w:tblGrid>' +
      '<w:tr w:rsidR="00000001"><w:tc><w:tcPr><w:cellIns w:id="5" w:author="Sam"/></w:tcPr>' +
      draft +
      '</w:tc><w:tc><w:tcPr><w:shd w:val="clear" w:fill="EEEEEE"/></w:tcPr><w:p/>' +
      '<w:p><w:pPr><w:jc w:val="right"/></w:pPr>' +
      `<w:r>${bold}<w:t>Dr</w:t></w:r><w:r>${bold}<w:t>aft</w:t></w:r>` +
      "</w:p></w:tc></w:tr></w:tbl><w:p/>",
  );
  return parts;
}

export function workbookParts(): Parts {
  const parts = seed("xlsx", "Label,19,TRUE,45000");
  const refs = "xl/_rels/workbook.xml.rels";
  relate(parts, refs, "rId2", "worksheet", "worksheets/totals.xml");
  relate(parts, refs, "rId3", "styles", "styles.xml");
  relate(parts, refs, "rId5", "sharedStrings", "sharedStrings.xml");
  addPart(
    parts,
    "xl/sharedStrings.xml",
    "spreadsheetml.sharedStrings",
    `<sst xmlns="${sheet}" count="1" uniqueCount="1"><si><r><rPr><b/></rPr><t>Year</t></r></si></sst>`,
  );
  addPart(
    parts,
    "xl/styles.xml",
    "spreadsheetml.styles",
    `<styleSheet xmlns="${sheet}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
  );
  substitute(
    parts,
    "xl/workbook.xml",
    "</sheets>",
    '<sheet name="Totals" sheetId="2" r:id="rId2"/></sheets><calcPr calcId="42" fullCalcOnLoad="0"/>',
  );
  addPart(
    parts,
    "xl/worksheets/totals.xml",
    "spreadsheetml.worksheet",
    `<worksheet xmlns="${sheet}"><sheetData><row r="1"><c r="A1"><f>Sheet1!B1+23</f><v>42</v></c></row><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="inlineStr"><is><t>Sales</t></is></c></row><row r="3"><c r="A3"><v>2025</v></c><c r="B3"><v>19</v></c></row></sheetData></worksheet>`,
  );
  // A chart and pivot cache belong to their original parts, even after
  // stored formula results have been cleared.
  relate(
    parts,
    "xl/worksheets/_rels/sheet1.xml.rels",
    "rId2",
    "drawing",
    "../drawings/drawing1.xml",
  );
  relate(parts, "xl/drawings/_rels/drawing1.xml.rels", "rId1", "chart", "../charts/chart1.xml");
  addPart(
    parts,
    "xl/drawings/drawing1.xml",
    "drawing",
    `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${drawing}" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${rel}"><xdr:oneCellAnchor><xdr:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`,
  );
  addPart(
    parts,
    "xl/charts/chart1.xml",
    "drawingml.chart",
    '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:pieChart><c:ser><c:idx val="0"/><c:order val="0"/><c:val><c:numRef><c:f>Sheet1!$B$1</c:f></c:numRef></c:val></c:ser></c:pieChart></c:plotArea></c:chart></c:chartSpace>',
  );
  relate(parts, refs, "rId4", "pivotCacheDefinition", "pivotCache/pivotCacheDefinition1.xml");
  addPart(
    parts,
    "xl/pivotCache/pivotCacheDefinition1.xml",
    "spreadsheetml.pivotCacheDefinition",
    `<pivotCacheDefinition xmlns="${sheet}" saveData="0"><cacheSource type="worksheet"><worksheetSource ref="A2:B3" sheet="Totals"/></cacheSource><cacheFields count="2"><cacheField name="Year"/><cacheField name="Sales"/></cacheFields></pivotCacheDefinition>`,
  );
  substitute(
    parts,
    "xl/workbook.xml",
    "</workbook>",
    '<pivotCaches><pivotCache cacheId="1" r:id="rId4"/></pivotCaches></workbook>',
  );
  const first = "xl/worksheets/sheet1.xml";
  substitute(parts, first, "</worksheet>", '<drawing r:id="rId2"/></worksheet>');
  substitute(
    parts,
    first,
    '<c r="B1" t="inlineStr"><is><t>19</t></is></c>',
    '<c r="B1" s="0"><v>19</v></c>',
  );
  substitute(
    parts,
    first,
    '<c r="C1" t="inlineStr"><is><t>TRUE</t></is></c>',
    '<c r="C1" t="b"><v>1</v></c>',
  );
  substitute(
    parts,
    first,
    '<c r="D1" t="inlineStr"><is><t>45000</t></is></c>',
    '<c r="D1" s="1"><v>45000</v></c><c r="E1"><f>B1*2</f><v>38</v></c>',
  );
  substitute(
    parts,
    first,
    "<sheetData>",
    '<cols><col min="1" max="1" width="22" customWidth="1"/></cols><sheetData>',
  );
  return parts;
}

/** Two first-sheet labels and a cell on Totals share the same plain string. */
export function sharedWorkbookParts(): Parts {
  const parts = workbookParts();
  const first = "xl/worksheets/sheet1.xml";
  const totals = "xl/worksheets/totals.xml";
  const strings = "xl/sharedStrings.xml";
  substitute(parts, strings, 'count="1" uniqueCount="1"', 'count="4" uniqueCount="2"');
  substitute(parts, strings, "</sst>", "<si><t>Sales</t></si></sst>");
  substitute(
    parts,
    first,
    '<c r="A1" t="inlineStr"><is><t>Label</t></is></c>',
    '<c r="A1" s="0" t="s"><v>1</v></c>',
  );
  substitute(parts, first, "</row>", '<c r="F1" t="s"><v>1</v></c></row>');
  substitute(
    parts,
    totals,
    '<c r="B2" t="inlineStr"><is><t>Sales</t></is></c>',
    '<c r="B2" t="s"><v>1</v></c>',
  );
  substitute(parts, totals, "Sheet1!B1+23</f><v>42", "LEN(Sheet1!A1)</f><v>5");
  return parts;
}

export function tableParts(): Parts {
  const parts = workbookParts();
  substitute(
    parts,
    "xl/worksheets/sheet1.xml",
    "</worksheet>",
    '<tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>',
  );
  relate(parts, "xl/worksheets/_rels/sheet1.xml.rels", "rId1", "table", "../tables/table1.xml");
  addPart(
    parts,
    "xl/tables/table1.xml",
    "spreadsheetml.table",
    `<table xmlns="${sheet}" id="1" name="Totals" displayName="Totals" ref="A1:B2"><tableColumns count="2"><tableColumn id="1" name="Label"/><tableColumn id="2" name="19"/></tableColumns></table>`,
  );
  return parts;
}

export function presentationParts(): Parts {
  const parts = seed("pptx", "# Last\n- Fixed\n---\n# First\n- Revenue");
  const path = "ppt/presentation.xml";
  substitute(
    parts,
    path,
    '<p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/>',
    '<p:sldId id="257" r:id="rId2"/><p:sldId id="256" r:id="rId1"/>',
  );
  substitute(
    parts,
    path,
    'cx="12192000" cy="6858000" type="screen16x9"',
    'cx="12200000" cy="7800000" type="custom"',
  );
  substitute(
    parts,
    path,
    "<p:sldIdLst>",
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId3"/></p:sldMasterIdLst><p:sldIdLst>',
  );
  relate(
    parts,
    "ppt/_rels/presentation.xml.rels",
    "rId3",
    "slideMaster",
    "slideMasters/slideMaster1.xml",
  );
  addPart(
    parts,
    "ppt/slideMasters/slideMaster1.xml",
    "presentationml.slideMaster",
    `<p:sldMaster xmlns:p="${presentation}"><p:cSld name="Custom"><p:spTree/></p:cSld></p:sldMaster>`,
  );
  relate(
    parts,
    "ppt/slides/_rels/slide2.xml.rels",
    "rId1",
    "notesSlide",
    "../notesSlides/notesSlide2.xml",
  );
  addPart(
    parts,
    "ppt/notesSlides/notesSlide2.xml",
    "presentationml.notesSlide",
    `<p:notes xmlns:p="${presentation}" xmlns:a="${drawing}"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Revenue</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
  );
  substitute(
    parts,
    "ppt/slides/slide2.xml",
    "<a:t>Revenue</a:t>",
    '<a:t>Rev</a:t></a:r><a:r><a:rPr b="1"/><a:t>enue</a:t>',
  );
  substitute(
    parts,
    "ppt/slides/slide2.xml",
    "</p:spTree>",
    '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="4" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="5" name="Logo"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Revenue</a:t></a:r></a:p></p:txBody></p:sp></p:grpSp></p:spTree>',
  );
  substitute(
    parts,
    "ppt/slides/slide2.xml",
    "</p:spTree>",
    '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="6" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="800000" cy="350000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid><a:gridCol w="800000"/></a:tblGrid><a:tr h="350000"><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>Revenue</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree>',
  );
  return parts;
}

/** The first slide is slide2, and its notes occupy the name slide1 might otherwise use. */
export function speakerNotesParts(): Parts {
  const parts = presentationParts();
  const name = "ppt/notesSlides/notesSlide1.xml";
  parts.delete("ppt/notesSlides/notesSlide2.xml");
  for (const path of ["[Content_Types].xml", "ppt/slides/_rels/slide2.xml.rels"])
    substitute(parts, path, "notesSlide2.xml", "notesSlide1.xml");
  relate(
    parts,
    "ppt/notesSlides/_rels/notesSlide1.xml.rels",
    "rId1",
    "slide",
    "../slides/slide2.xml",
  );
  const shape = (id: number, type: string, content: string) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${type}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}" idx="${id - 2}"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${content}</p:txBody></p:sp>`;
  parts.set(
    name,
    encoder.encode(
      `<p:notes xmlns:p="${presentation}" xmlns:a="${drawing}"><p:cSld><p:spTree>` +
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
        shape(2, "sldImg", "<a:p/>") +
        shape(
          3,
          "body",
          '<a:p><a:r><a:rPr b="1"/><a:t>Discuss</a:t></a:r></a:p><a:p><a:r><a:t>Revenue</a:t></a:r></a:p>',
        ) +
        shape(
          4,
          "sldNum",
          '<a:p><a:fld id="{D928BE42-9A22-47F6-913D-89D41C16EEAE}" type="slidenum"><a:t>1</a:t></a:fld></a:p>',
        ) +
        shape(5, "ftr", "<a:p><a:r><a:t>Revenue</a:t></a:r></a:p>") +
        "</p:spTree></p:cSld></p:notes>",
    ),
  );
  return parts;
}

/** Two boxes around a body placeholder and matching text in a group, table and notes. */
export function textBoxParts(): Parts {
  const parts = speakerNotesParts();
  const slide = "ppt/slides/slide2.xml";
  function box(id: number, flag: string, paragraphs: string, bodyPr = "<a:bodyPr/>") {
    return (
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text Box"/><p:cNvSpPr txBox="${flag}"/><p:nvPr/></p:nvSpPr>` +
      '<p:spPr><a:xfrm><a:off x="123" y="456"/><a:ext cx="123000" cy="456000"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>' +
      `<p:txBody>${bodyPr}<a:lstStyle/>` +
      paragraphs +
      "</p:txBody></p:sp>"
    );
  }
  const repeated = "<a:p><a:r><a:t>Revenue</a:t></a:r></a:p>";
  const styled = '<a:rPr b="1" sz="1800"><a:latin typeface="Georgia"/></a:rPr>';
  substitute(parts, slide, "</p:sp>", "</p:sp>" + box(9, "1", repeated));
  substitute(
    parts,
    slide,
    "</p:spTree>",
    box(
      7,
      "true",
      repeated +
        "<a:p/>" +
        `<a:p><a:pPr algn="ctr"/><a:r>${styled}<a:t>Reve</a:t></a:r>` +
        `<a:r>${styled}<a:t>nue</a:t></a:r><a:endParaRPr lang="en-US"/></a:p>`,
      '<a:bodyPr wrap="none"><a:spAutoFit/></a:bodyPr>',
    ) + "</p:spTree>",
  );
  return parts;
}

const cellStyle = '<a:rPr lang="en-US" sz="1700"><a:latin typeface="Georgia"/></a:rPr>';

/** Repeated values in two tables, other shapes and notes. Keep the blank
 * header cell in the grid and the styled bottom-right run distinguishable. */
export function slideTableParts(): Parts {
  const parts = speakerNotesParts();
  const cell = (text: string) =>
    "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>" +
    text +
    "</a:p></a:txBody>" +
    '<a:tcPr anchor="ctr"><a:solidFill><a:srgbClr val="E6F3FD"/></a:solidFill></a:tcPr></a:tc>';
  const repeated = cell("<a:r><a:t>Revenue</a:t></a:r>");
  const last = cell(
    '<a:pPr algn="r"/><a:r>' +
      cellStyle +
      '<a:t>Reve&#110;ue</a:t></a:r><a:endParaRPr lang="en-US"/>',
  );
  substitute(
    parts,
    "ppt/slides/slide2.xml",
    "</p:spTree>",
    '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="7" name="Results"/>' +
      '<p:cNvGraphicFramePr><a:graphicFrameLocks noSelect="0"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>' +
      '<p:xfrm><a:off x="230000" y="420000"/><a:ext cx="1600000" cy="700000"/></p:xfrm>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">' +
      '<a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr>' +
      '<a:tblGrid><a:gridCol w="800000"/><a:gridCol w="800000"/></a:tblGrid>' +
      `<a:tr h="350000">${repeated}${cell("")}</a:tr><a:tr h="350000">${repeated}${last}</a:tr>` +
      "</a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree>",
  );
  return parts;
}

export function splitSlideTableParts(): Parts {
  const parts = slideTableParts();
  substitute(
    parts,
    "ppt/slides/slide2.xml",
    "<a:t>Reve&#110;ue</a:t>",
    `<a:t>Re</a:t></a:r><a:r>${cellStyle}<a:t>ve</a:t></a:r><a:r>${cellStyle}<a:t>&#110;ue</a:t>`,
  );
  return parts;
}
