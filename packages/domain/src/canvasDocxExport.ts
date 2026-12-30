import {
  canvasTableRowCells,
  type CanvasBlock,
  type CanvasDefinition,
} from "@octant/contracts/canvas";
import { isCanvasShareSafeText } from "@octant/contracts/canvas-share";
import {
  canvasDocumentDateLabel,
  canvasDocumentOutline,
  canvasDocumentProse,
  canvasDocumentShowsContents,
  canvasPageSizeMm,
  canvasPlainInlineReferences,
  canvasPlainReading,
  canvasRenderFootnoteReferences,
  canvasResolveCrossReferences,
  type CanvasDocumentProse,
} from "./canvasDocumentPolicy";
import { CANVAS_HTML_FILE_MAX_BYTES } from "@octant/contracts/canvas-export";
import { canvasExportStem } from "./canvasExportFolderPolicy";
import { canvasPaperLook, type CanvasPaperLook } from "./canvasLooks";
import { formatCanvasNumber } from "./canvasNumberFormat";
import {
  ooxmlAttribute,
  ooxmlTags,
  ooxmlText,
  ooxmlTexts,
  readOoxmlArchive,
} from "./canvasOoxmlArchive";
import { CANVAS_WORD_IMPORT_LIMITS } from "./canvasWordImport";
import { canvasShareActiveBlocks } from "./canvasSharePolicy";
import { buildSupportBundleZip } from "./supportBundlePolicy";
import { spreadsheetTotalsRowValues } from "./canvasSpreadsheetSheetTools";
import { spreadsheetSummaryTables } from "./canvasSpreadsheetSummary";

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function safeXmlText(value: string): string | undefined {
  // Removing a control can hide a path boundary or join a split credential.
  if (!isCanvasShareSafeText(value)) return undefined;
  // Match the ZIP writer's UTF-8 replacement of incomplete surrogate pairs
  // before rendering the preview and comparing it to the returned XML.
  const clean = value
    .toWellFormed()
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu, "");
  return clean === value || isCanvasShareSafeText(clean) ? clean : undefined;
}

function safeText(value: string): string {
  return safeXmlText(value) ?? "[redacted]";
}

/**
 * Where a footnote call stands in prose on its way to a run: the note's
 * number between two private-use characters, which no typed text holds.
 */
const FOOTNOTE_CALL = /\uE000(\d{1,3})\uE001/u;
const footnoteCall = (number: number): string => `\uE000${String(number)}\uE001`;

interface DocxLinkRef {
  readonly id: string;
  readonly href: string;
}

function isSafeHttpHref(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Parse bounded inline Markdown (`**bold**`, `*italic*`, `` `code` ``,
 * `[label](https://...)`) into WordprocessingML `<w:r>` / `<w:hyperlink>` runs
 * using a linear single-pass scanner (no backtracking regexes).
 * All literal text is XML-escaped and redacted for secrets/paths.
 */
function safeInlineRuns(raw: string, links: DocxLinkRef[]): string | undefined {
  const text = safeXmlText(raw);
  if (text === undefined) return undefined;
  const firstLink = links.length;
  const runs: string[] = [];

  const plainRun = (value: string, style?: "bold" | "italic" | "code"): string => {
    const rPr =
      style === "bold"
        ? "<w:rPr><w:b/></w:rPr>"
        : style === "italic"
          ? "<w:rPr><w:i/></w:rPr>"
          : style === "code"
            ? '<w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/></w:rPr>'
            : "";
    // A footnote call is the note's own reference, which Word numbers and
    // links to the note at the foot of its page.
    return value
      .split(FOOTNOTE_CALL)
      .map((part, index) =>
        index % 2 === 1
          ? `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${part}"/></w:r>`
          : part.length === 0
            ? ""
            : `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(part)}</w:t></w:r>`,
      )
      .join("");
  };

  let i = 0;
  let plainStart = 0;
  let noBold = false;
  let noItalic = false;
  let noCode = false;
  let noLink = false;

  const flushPlain = (end: number): void => {
    if (end > plainStart) runs.push(plainRun(text.slice(plainStart, end)));
  };

  while (i < text.length) {
    const ch = text[i];
    if (ch === "*" && text[i + 1] === "*" && !noBold) {
      const close = text.indexOf("**", i + 2);
      if (close === -1) {
        noBold = true;
      } else {
        const inner = text.slice(i + 2, close);
        if (inner.length > 0 && !inner.includes("\n") && !inner.includes("*")) {
          flushPlain(i);
          runs.push(plainRun(inner, "bold"));
          i = close + 2;
          plainStart = i;
          continue;
        }
      }
    } else if (ch === "*" && text[i + 1] !== "*" && !noItalic) {
      const close = text.indexOf("*", i + 1);
      if (close === -1) {
        noItalic = true;
      } else {
        const inner = text.slice(i + 1, close);
        if (inner.length > 0 && !inner.includes("\n")) {
          flushPlain(i);
          runs.push(plainRun(inner, "italic"));
          i = close + 1;
          plainStart = i;
          continue;
        }
      }
    } else if (ch === "`" && !noCode) {
      const close = text.indexOf("`", i + 1);
      if (close === -1) {
        noCode = true;
      } else {
        const inner = text.slice(i + 1, close);
        if (inner.length > 0 && !inner.includes("\n")) {
          flushPlain(i);
          runs.push(plainRun(inner, "code"));
          i = close + 1;
          plainStart = i;
          continue;
        }
      }
    } else if (ch === "[" && !noLink) {
      const closeSep = text.indexOf("](", i + 1);
      if (closeSep === -1) {
        noLink = true;
      } else {
        const label = text.slice(i + 1, closeSep);
        if (
          label.length > 0 &&
          !label.includes("\n") &&
          !label.includes("]") &&
          !label.includes("[")
        ) {
          const closeParen = text.indexOf(")", closeSep + 2);
          if (closeParen > closeSep + 2) {
            const href = text.slice(closeSep + 2, closeParen);
            if (!/\s/.test(href) && isSafeHttpHref(href)) {
              flushPlain(i);
              if (isCanvasShareSafeText(href)) {
                const id = `rId${String(links.length + 2)}`;
                links.push({ id, href });
                runs.push(
                  `<w:hyperlink r:id="${id}"><w:r><w:rPr><w:color w:val="${LINK_COLOR}"/><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">${escapeXml(label)}</w:t></w:r></w:hyperlink>`,
                );
              } else {
                runs.push(plainRun(label));
              }
              i = closeParen + 1;
              plainStart = i;
              continue;
            }
          }
        }
      }
    }
    i += 1;
  }

  flushPlain(text.length);
  const xml = runs.length === 0 ? '<w:r><w:t xml:space="preserve"></w:t></w:r>' : runs.join("");
  // Removing markup can expose a bold path or join pieces of a credential.
  // A redacted paragraph must leave no hyperlink in the relationship part.
  if (
    (plainStart > 0 || FOOTNOTE_CALL.test(text)) &&
    !isCanvasShareSafeText(ooxmlTexts(xml, "w:t").join(""))
  ) {
    links.length = firstLink;
    return undefined;
  }
  return xml;
}

function renderInlineRuns(raw: string, links: DocxLinkRef[]): string {
  return safeInlineRuns(raw, links) ?? '<w:r><w:t xml:space="preserve">[redacted]</w:t></w:r>';
}

export function canvasDocxFileName(title: string): string {
  return safeInlineRuns(title, []) === undefined
    ? "canvas.docx"
    : `${canvasExportStem(title).toWellFormed()}.docx`;
}

type ParagraphStyle =
  | "Title"
  | "Subtitle"
  | "Byline"
  | "Heading1"
  | "Heading2"
  | "Heading3"
  | "Heading4"
  | "Quote"
  | "Code"
  | "Caption"
  | "FootnoteText";

function paragraphXml(text: string, links: DocxLinkRef[], style?: ParagraphStyle): string {
  const pPr = style === undefined ? "" : `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`;
  return `<w:p>${pPr}${renderInlineRuns(text, links)}</w:p>`;
}

function tableXml(
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): string {
  const cell = (value: string, bold: boolean): string =>
    `<w:tc><w:p><w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${escapeXml(
      safeText(value),
    )}</w:t></w:r></w:p></w:tc>`;
  // The header row repeats at the top of every page the table runs onto.
  const headerRow = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${headers.map((h) => cell(h, true)).join("")}</w:tr>`;
  const bodyRows = rows
    .map((row) => `<w:tr>${row.map((v) => cell(v, false)).join("")}</w:tr>`)
    .join("");
  return `<w:tbl><w:tblPr><w:tblStyle w:val="CanvasTable"/><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="${TABLE_EDGE}"/><w:bottom w:val="single" w:sz="4" w:color="${TABLE_EDGE}"/><w:insideH w:val="single" w:sz="4" w:color="${TABLE_RULE}"/></w:tblBorders><w:tblLook w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>${headerRow}${bodyRows}</w:tbl>`;
}

function renderRichTextLines(text: string, links: DocxLinkRef[]): ReadonlyArray<string> {
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed === "") continue;
    if (trimmed.startsWith("> ")) {
      out.push(paragraphXml(trimmed.slice(2), links, "Quote"));
    } else if (/^[-*+]\s+\[([ xX])\]\s+/.test(trimmed)) {
      const checked = /^[-*+]\s+\[[xX]\]/.test(trimmed);
      const label = trimmed.replace(/^[-*+]\s+\[[ xX]\]\s+/, "");
      out.push(paragraphXml(`${checked ? "☑" : "☐"} ${label}`, links));
    } else if (/^[-*+]\s+/.test(trimmed)) {
      out.push(paragraphXml(`• ${trimmed.replace(/^[-*+]\s+/, "")}`, links));
    } else {
      out.push(paragraphXml(trimmed, links));
    }
  }
  return out;
}

/**
 * A prose block's text as Word reads it: footnote definitions taken out (they
 * become Word footnotes), each call marked for its run, each reference to a
 * numbered block written as its number, and a Canvas or a thread named inline
 * written as its name.
 */
function wordProse(blockId: string, text: string, prose: CanvasDocumentProse): string {
  const withNotes = canvasRenderFootnoteReferences(
    text,
    prose.footnotes.numbers.get(blockId),
    footnoteCall,
  );
  return canvasPlainInlineReferences(
    canvasResolveCrossReferences(withNotes, prose.figures, (label) => label),
  );
}

/**
 * A numbered block's caption: its label counted by a Word sequence field, so
 * Word keeps the numbers right as the document is edited there, with the
 * number this document gives it already written in.
 */
function captionXml(
  block: CanvasBlock,
  prose: CanvasDocumentProse,
  links: DocxLinkRef[],
): ReadonlyArray<string> {
  const figure = prose.figures.get(String(block.blockId));
  if (figure === undefined) return [];
  const sequence = figure.numbering === "table" ? "Table" : "Figure";
  const caption = canvasPlainReading(figure.caption, prose);
  return [
    `<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr><w:r><w:t xml:space="preserve">${sequence} </w:t></w:r><w:fldSimple w:instr=" SEQ ${sequence} \\* ARABIC "><w:r><w:t>${String(figure.number)}</w:t></w:r></w:fldSimple><w:r><w:t xml:space="preserve">. </w:t></w:r>${renderInlineRuns(caption, links)}</w:p>`,
  ];
}

/**
 * A key figure as one line: its name and value, then its change, goal and note.
 * The host and the window each write the file and compare it, so its numbers
 * read in one fixed locale rather than in the runtime's.
 */
function metricReading(block: Extract<CanvasBlock, { readonly kind: "metric" }>): string {
  const value = (reading: typeof block.value): string =>
    typeof reading === "number"
      ? formatCanvasNumber(reading, block.format, "en-US")
      : String(reading ?? "—");
  const unit = block.unit === undefined ? "" : ` ${block.unit}`;
  const { delta, target, caption } = block;
  return [
    `${block.label}: ${value(block.value)}${unit}`,
    ...(delta === undefined ? [] : [`${delta > 0 ? "+" : ""}${value(delta)}`]),
    ...(target === undefined ? [] : [`Goal ${value(target)}${unit}`]),
    ...(caption === undefined ? [] : [caption]),
  ].join(" · ");
}

function renderOwnBlockXml(
  block: CanvasBlock,
  links: DocxLinkRef[],
  prose: CanvasDocumentProse,
): ReadonlyArray<string> | undefined {
  switch (block.kind) {
    case "heading": {
      const style =
        block.level === 1
          ? "Heading1"
          : block.level === 2
            ? "Heading2"
            : block.level === 3
              ? "Heading3"
              : "Heading4";
      return [paragraphXml(block.text, links, style)];
    }
    case "rich-text":
      return renderRichTextLines(wordProse(String(block.blockId), block.text, prose), links);
    case "callout":
      return [
        ...(block.title === undefined ? [] : [paragraphXml(block.title, links, "Heading3")]),
        paragraphXml(wordProse(String(block.blockId), block.text, prose), links, "Quote"),
      ];
    case "citation":
      return [
        ...(block.quote === undefined ? [] : [paragraphXml(block.quote, links, "Quote")]),
        paragraphXml(`— ${block.label}`, links),
      ];
    case "link":
      return [paragraphXml(`[${block.label}](${block.href})`, links)];
    case "metric":
      return [paragraphXml(metricReading(block), links)];
    case "code-excerpt":
      return [paragraphXml(block.code, links, "Code")];
    case "pseudocode":
      return [paragraphXml(block.code, links, "Code")];
    case "table":
      return [
        tableXml(
          block.columns.map((c) => c.label),
          block.rows.map((row) =>
            canvasTableRowCells(row).map((value) => (value === null ? "" : String(value))),
          ),
        ),
      ];
    case "spreadsheet": {
      const nodes: string[] = [];
      if (block.title !== undefined) nodes.push(paragraphXml(block.title, links, "Heading2"));
      for (const sheet of block.sheets) {
        // The totals row the grid draws under the sheet, as plain values.
        const totals = spreadsheetTotalsRowValues(sheet);
        nodes.push(paragraphXml(sheet.name, links, "Heading3"));
        nodes.push(
          tableXml(
            sheet.columns.map((c) => c.label),
            [
              ...sheet.rows.map((row) =>
                row.cells.map((cell) => {
                  if (cell === null) return "";
                  if (typeof cell === "object" && "formula" in cell) {
                    return String(cell.error ?? cell.cached ?? cell.formula);
                  }
                  return String(cell);
                }),
              ),
              ...(totals === undefined
                ? []
                : [totals.map((value) => (value === null ? "" : String(value)))]),
            ],
          ),
        );
        // Each summary under its sheet, as the grid draws it: its groups,
        // then the row over every group.
        for (const summary of spreadsheetSummaryTables(sheet)) {
          nodes.push(paragraphXml(summary.title, links, "Heading4"));
          nodes.push(
            tableXml(
              summary.columns,
              [...summary.rows, summary.total].map((row) =>
                row.map((value) => (value === null ? "" : String(value))),
              ),
            ),
          );
        }
      }
      return nodes;
    }
    case "key-value":
      return [
        tableXml(
          ["Key", "Value"],
          block.entries.map((entry) => [entry.key, String(entry.value)]),
        ),
      ];
    case "summary":
      return [
        paragraphXml(block.title, links, "Heading3"),
        ...block.items.map((item) =>
          paragraphXml(
            item.value === undefined ? `• ${item.label}` : `• ${item.label}: ${String(item.value)}`,
            links,
          ),
        ),
      ];
    case "image":
    case "video":
      return [
        paragraphXml(
          `${block.kind === "video" ? "Video" : "Image"}: ${block.caption ?? block.alt}`,
          links,
        ),
      ];
    case "divider":
      return [paragraphXml("──────────", links)];
    default:
      // An unsupported block may still have a numbered caption. An empty
      // paragraph list, in contrast, can mean prose moved into footnotes.
      return undefined;
  }
}

const contentTypesXml = (parts: { readonly notes: boolean; readonly page: boolean }): string =>
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
  (parts.notes
    ? '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>'
    : "") +
  (parts.page
    ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
      '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
    : "") +
  "</Types>";

const ROOT_RELS_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
  "</Relationships>";

// The link and table colours a document is written with, which a look replaces
// in one pass, so one look colour never stands in for another.
const LINK_COLOR = "1D4ED8";
const TABLE_EDGE = "CBD5E1";
const TABLE_RULE = "E2E8F0";
const LOOK_INKS = /(w:color(?: w:val)?=")(1D4ED8|CBD5E1|E2E8F0)"/g;

function runProperties(font: string | undefined, color: string | undefined, rest = ""): string {
  const fonts =
    font === undefined
      ? ""
      : `<w:rFonts w:ascii="${escapeXml(font)}" w:hAnsi="${escapeXml(font)}" w:cs="${escapeXml(font)}"/>`;
  return `<w:rPr>${fonts}${rest}${color === undefined ? "" : `<w:color w:val="${color}"/>`}</w:rPr>`;
}

function stylesXml(look: CanvasPaperLook): string {
  const heading = (id: string, name: string, size: number) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${runProperties(look.headingFont, look.heading, `<w:b/><w:sz w:val="${String(size)}"/>`)}</w:style>`;
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>${runProperties(look.bodyFont, look.text, '<w:sz w:val="22"/>')}</w:style>` +
    heading("Title", "Title", 40) +
    heading("Heading1", "heading 1", 32) +
    heading("Heading2", "heading 2", 28) +
    heading("Heading3", "heading 3", 24) +
    heading("Heading4", "heading 4", 22) +
    '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:pPr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>' +
    `<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/>${runProperties(look.monoFont ?? "Courier New", undefined, '<w:sz w:val="20"/>')}</w:style>` +
    `<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/>${runProperties(look.headingFont, look.text, '<w:sz w:val="28"/>')}</w:style>` +
    '<w:style w:type="paragraph" w:styleId="Byline"><w:name w:val="Byline"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:sz w:val="18"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:pPr><w:keepLines/><w:spacing w:before="60" w:after="200"/></w:pPr><w:rPr><w:i/><w:sz w:val="18"/></w:rPr></w:style>' +
    `<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/>${runProperties(look.headingFont, look.heading, '<w:b/><w:sz w:val="24"/>')}</w:style>` +
    '<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="TOC2"><w:name w:val="toc 2"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="220"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="TOC3"><w:name w:val="toc 3"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="440"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="TOC4"><w:name w:val="toc 4"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="660"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="18"/></w:rPr></w:style>' +
    '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="18"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="18"/></w:rPr></w:style>' +
    // The table style the look's rule colours, which a table in Word keeps
    // when it is restyled or a new one is inserted.
    `<w:style w:type="table" w:styleId="CanvasTable"><w:name w:val="artifact Table"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="${look.rule ?? TABLE_EDGE}"/><w:bottom w:val="single" w:sz="4" w:color="${look.rule ?? TABLE_EDGE}"/><w:insideH w:val="single" w:sz="4" w:color="${look.rule ?? TABLE_RULE}"/></w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblStylePr w:type="firstRow"><w:rPr><w:b/>${look.heading === undefined ? "" : `<w:color w:val="${look.heading}"/>`}</w:rPr>${look.band === undefined ? "" : `<w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="${look.band}"/></w:tcPr>`}</w:tblStylePr></w:style>` +
    "</w:styles>"
  );
}

const WORD_NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
/** Twentieths of a point in a millimetre, Word's page unit. */
const TWIPS_PER_MM = 1440 / 25.4;

/** A field Word computes, written with its result so it reads before Word updates it. */
function fieldRuns(instruction: string, result: string): string {
  return `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instruction} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">${escapeXml(result)}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
}

/** The title, then the subtitle, byline, date, and status a document's header holds. */
function headerXml(
  definition: Pick<CanvasDefinition, "title" | "document">,
  links: DocxLinkRef[],
): ReadonlyArray<string> {
  const setup = definition.document;
  const nodes = [paragraphXml(definition.title, links, "Title")];
  if (setup === undefined) return nodes;
  if (setup.subtitle !== undefined) nodes.push(paragraphXml(setup.subtitle, links, "Subtitle"));
  const meta = [
    setup.byline,
    setup.date === undefined ? undefined : canvasDocumentDateLabel(setup.date),
    setup.status?.label,
  ].filter((part): part is string => part !== undefined);
  if (meta.length > 0) nodes.push(paragraphXml(meta.join(" · "), links, "Byline"));
  // A cover is the header alone on the first page.
  if (setup.page?.cover === true) nodes.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  return nodes;
}

/**
 * The contents list as Word's own contents field over the document's
 * headings, written with the headings as its result so it reads at once;
 * Word adds page numbers when the field is updated.
 */
function contentsXml(
  definition: Pick<CanvasDefinition, "blocks" | "document">,
  links: DocxLinkRef[],
): ReadonlyArray<string> {
  if (!canvasDocumentShowsContents(definition)) return [];
  const outline = canvasDocumentOutline(definition.blocks);
  const begin =
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-4" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>';
  const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
  return [
    '<w:p><w:pPr><w:pStyle w:val="TOCHeading"/></w:pPr><w:r><w:t xml:space="preserve">Contents</w:t></w:r></w:p>',
    ...outline.map((entry, index) => {
      const style = `TOC${String(Math.min(4, Math.max(1, entry.level)))}`;
      const runs = renderInlineRuns(entry.text, links);
      return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${index === 0 ? begin : ""}${runs}${index === outline.length - 1 ? end : ""}</w:p>`;
    }),
  ];
}

/** The document's notes as Word footnotes, each holding its own text and links. */
function footnotesXml(
  prose: CanvasDocumentProse,
  cited: ReadonlySet<number>,
  links: DocxLinkRef[],
): string {
  const notes = prose.footnotes.notes
    .filter((note) => cited.has(note.number))
    .map(
      (note) =>
        `<w:footnote w:id="${String(note.number)}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>${renderInlineRuns(
          canvasPlainReading(note.text, prose),
          links,
        )}</w:p></w:footnote>`,
    );
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<w:footnotes ${WORD_NS}>` +
    '<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>' +
    '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>' +
    `${notes.join("")}</w:footnotes>`
  );
}

/** The page's running header: its text centred. */
function pageHeaderXml(text: string | undefined): string {
  const runs =
    text === undefined
      ? ""
      : `<w:r><w:t xml:space="preserve">${escapeXml(safeText(text))}</w:t></w:r>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr ${WORD_NS}><w:p><w:pPr><w:pStyle w:val="Header"/><w:jc w:val="center"/></w:pPr>${runs}</w:p></w:hdr>`;
}

/** The page's running footer: its text at the left and, when asked, "page / pages" at the right. */
function pageFooterXml(text: string | undefined, pageNumbers: boolean, rightTab: number): string {
  const own =
    text === undefined
      ? ""
      : `<w:r><w:t xml:space="preserve">${escapeXml(safeText(text))}</w:t></w:r>`;
  const numbers = pageNumbers
    ? `<w:r><w:tab/></w:r>${fieldRuns("PAGE", "1")}<w:r><w:t xml:space="preserve"> / </w:t></w:r>${fieldRuns("NUMPAGES", "1")}`
    : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ${WORD_NS}><w:p><w:pPr><w:pStyle w:val="Footer"/><w:tabs><w:tab w:val="right" w:pos="${String(rightTab)}"/></w:tabs></w:pPr>${own}${numbers}</w:p></w:ftr>`;
}

type WordSource = Pick<CanvasDefinition, "title" | "blocks" | "document" | "directions">;

/** Resolve every block once, before either packaging the file or reviewing its text. */
function wordParts(source: WordSource, look: CanvasPaperLook) {
  const definition = { ...source, blocks: canvasShareActiveBlocks(source) };
  const links: DocxLinkRef[] = [];
  const prose = canvasDocumentProse(definition.blocks);
  const bodyNodes: string[] = [...headerXml(definition, links), ...contentsXml(definition, links)];
  const captionOnly: CanvasBlock["kind"][] = [];
  const omitted: CanvasBlock["kind"][] = [];
  for (const block of definition.blocks) {
    const own = renderOwnBlockXml(block, links, prose);
    const caption = captionXml(block, prose, links);
    if (own === undefined) {
      if (caption.length === 0) omitted.push(block.kind);
      else captionOnly.push(block.kind);
    } else if (block.kind === "image" || block.kind === "video") {
      captionOnly.push(block.kind);
    }
    // A table's caption sits above it, as Word sets one; a figure's below.
    const above = prose.figures.get(String(block.blockId))?.numbering === "table";
    if (above) bodyNodes.push(...caption);
    if (own !== undefined) bodyNodes.push(...own);
    if (!above) bodyNodes.push(...caption);
  }
  // A note the text calls is a Word footnote; one it never calls has no place
  // to hang from, so it is written under Notes at the end instead.
  const cited = new Set<number>();
  for (const node of bodyNodes) {
    for (const match of node.matchAll(/<w:footnoteReference w:id="(\d+)"\/>/g)) {
      cited.add(Number(match[1]));
    }
  }
  const uncited = prose.footnotes.notes.filter((note) => !cited.has(note.number));
  if (uncited.length > 0) {
    bodyNodes.push(paragraphXml("Notes", links, "Heading2"));
    for (const note of uncited) {
      bodyNodes.push(
        paragraphXml(
          `${String(note.number)}. ${canvasPlainReading(note.text, prose)}`,
          links,
          "FootnoteText",
        ),
      );
    }
  }
  const page = definition.document?.page;
  const sectPr =
    page === undefined
      ? "<w:sectPr/>"
      : (() => {
          const size = canvasPageSizeMm(page);
          const twips = (mm: number) => String(Math.round(mm * TWIPS_PER_MM));
          const margin = twips(size.margin);
          return `<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="${twips(size.width)}" w:h="${twips(size.height)}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="${twips(size.margin / 2)}" w:footer="${twips(size.margin / 2)}" w:gutter="0"/>${page.cover === true ? "<w:titlePg/>" : ""}</w:sectPr>`;
        })();
  // Text is escaped, so a quoted attribute can only be one the writer made.
  const wear = (xml: string): string =>
    xml.replace(LOOK_INKS, (_match, attribute: string, ink: string) => {
      const worn = new Map([
        [LINK_COLOR, look.link],
        [TABLE_EDGE, look.rule],
        [TABLE_RULE, look.rule],
      ]);
      return `${attribute}${worn.get(ink) ?? ink}"`;
    });
  const documentXml = wear(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<w:document ${WORD_NS}>` +
      `<w:body>${bodyNodes.join("")}${sectPr}</w:body></w:document>`,
  );
  const noteLinks: DocxLinkRef[] = [];
  const notes = cited.size > 0 ? wear(footnotesXml(prose, cited, noteLinks)) : undefined;

  const linkRelationships = (own: ReadonlyArray<DocxLinkRef>) =>
    own.map(
      (link) =>
        `<Relationship Id="${link.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(link.href)}" TargetMode="External"/>`,
    );
  const relationships = (entries: ReadonlyArray<string>) =>
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.join("")}</Relationships>`;
  const documentRelsXml = relationships([
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    ...(notes === undefined
      ? []
      : [
          '<Relationship Id="rIdFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>',
        ]),
    ...(page === undefined
      ? []
      : [
          '<Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>',
          '<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>',
        ]),
    ...linkRelationships(links),
  ]);
  const pageParts =
    page === undefined
      ? []
      : (() => {
          const size = canvasPageSizeMm(page);
          const rightTab = Math.round((size.width - 2 * size.margin) * TWIPS_PER_MM);
          return [
            { path: "word/header1.xml", contents: pageHeaderXml(page.header) },
            {
              path: "word/footer1.xml",
              contents: pageFooterXml(page.footer, page.pageNumbers === true, rightTab),
            },
          ];
        })();

  return {
    captionOnly,
    omitted,
    discarded: source.blocks.length - definition.blocks.length,
    links,
    noteLinks,
    documentXml,
    notes,
    pageParts,
    files: [
      {
        path: "[Content_Types].xml",
        contents: contentTypesXml({ notes: notes !== undefined, page: page !== undefined }),
      },
      { path: "_rels/.rels", contents: ROOT_RELS_XML },
      { path: "word/_rels/document.xml.rels", contents: documentRelsXml },
      { path: "word/styles.xml", contents: stylesXml(look) },
      { path: "word/document.xml", contents: documentXml },
      ...(notes === undefined
        ? []
        : [
            { path: "word/footnotes.xml", contents: notes },
            {
              path: "word/_rels/footnotes.xml.rels",
              contents: relationships(linkRelationships(noteLinks)),
            },
          ]),
      ...pageParts,
    ],
  };
}

const defaultModifiedAt = new Date("2026-01-01T00:00:00.000Z");

/** The same redacted OOXML parts that the reader reviews, stored in a DOCX archive. */
export function buildCanvasDocx(
  definition: WordSource,
  modifiedAt: Date = defaultModifiedAt,
  look: CanvasPaperLook = {},
): Uint8Array {
  return buildSupportBundleZip(wordParts(definition, look).files, modifiedAt);
}

/** One paragraph or table the Word file holds, as a person reads it there. */
export type CanvasDocxPreviewPart =
  | {
      readonly kind: "paragraph";
      /** The paragraph style the file names, such as `Heading1`, if it names one. */
      readonly style?: string;
      readonly text: string;
    }
  | { readonly kind: "table"; readonly rows: ReadonlyArray<ReadonlyArray<string>> };

/** Read the writer's runs in order, including link destinations and note numbers.
 * Only field results are visible. Never render markup or follow a link. */
function wordReading(
  xml: string,
  links: ReadonlyArray<DocxLinkRef> = [],
): ReadonlyArray<CanvasDocxPreviewPart> {
  const targets = new Map(links.map(({ id, href }) => [id, href]));
  const parts: CanvasDocxPreviewPart[] = [];
  let from = 0;
  let target: string | undefined;
  let style: string | undefined;
  let rows: string[][] | undefined;
  let text: string[] = [];
  const takeText = () => {
    const taken = text.join("");
    text = [];
    return taken;
  };
  for (const tag of ooxmlTags(xml)) {
    const attribute = (name: string) => ooxmlAttribute(xml.slice(tag.start, tag.end), name);
    if (tag.name === "w:t") {
      if (tag.kind === "open") from = tag.end;
      else if (tag.kind === "close") text.push(ooxmlText(xml.slice(from, tag.start)));
    } else if (tag.name === "w:hyperlink") {
      if (tag.kind === "open") target = targets.get(attribute("r:id") ?? "");
      else if (target !== undefined) text.push(` (${target})`);
    } else if (
      tag.name === "w:footnoteReference" ||
      (tag.name === "w:footnote" && tag.kind === "open")
    ) {
      const id = attribute("w:id");
      if (id !== undefined && Number(id) > 0) text.push(`[${id}]`);
    } else if (tag.name === "w:tbl") {
      if (tag.kind === "open") rows = [];
      else if (rows !== undefined) {
        parts.push({ kind: "table", rows });
        rows = undefined;
      }
    } else if (tag.name === "w:tr" && tag.kind === "open") {
      rows?.push([]);
    } else if (tag.name === "w:tc" && tag.kind === "close") {
      rows?.at(-1)?.push(takeText());
    } else if (tag.name === "w:pStyle") {
      style = attribute("w:val");
    } else if (tag.name === "w:tab" && attribute("w:val") === undefined) {
      text.push(" ");
    } else if (tag.name === "w:p" && tag.kind === "close" && rows === undefined) {
      const line = takeText();
      if (line.length > 0) {
        parts.push({ kind: "paragraph", ...(style === undefined ? {} : { style }), text: line });
      }
      style = undefined;
    }
  }
  return parts;
}

const partText = (part: CanvasDocxPreviewPart): string =>
  part.kind === "paragraph" ? part.text : part.rows.map((row) => row.join(" | ")).join("\n");

const wordText = (xml: string): string => wordReading(xml).map(partText).join("\n");

export type CanvasDocxPreview =
  | { readonly kind: "too-large" }
  | {
      readonly kind: "ready";
      readonly fileName: string;
      readonly byteLength: number;
      /** Everything the file reads as, from its header to its footer. */
      readonly parts: ReadonlyArray<CanvasDocxPreviewPart>;
      /** The same reading as plain lines. */
      readonly text: string;
      readonly captionOnly: ReadonlyArray<CanvasBlock["kind"]>;
      readonly omitted: ReadonlyArray<CanvasBlock["kind"]>;
      readonly discarded: number;
      readonly matches: (bytes: Uint8Array) => boolean;
    };

export function canvasDocxPreview(definition: CanvasDefinition): CanvasDocxPreview {
  const parts = wordParts(definition, canvasPaperLook(definition.designSystem));
  // The stored ZIP's timestamp changes no lengths. Skip packaging an already
  // oversized body, which can happen with large spreadsheets.
  if (parts.documentXml.length > CANVAS_HTML_FILE_MAX_BYTES) return { kind: "too-large" };
  const byteLength = buildSupportBundleZip(parts.files, defaultModifiedAt).byteLength;
  if (byteLength > CANVAS_HTML_FILE_MAX_BYTES) return { kind: "too-large" };
  const header = wordText(parts.pageParts[0]?.contents ?? "");
  const footer = wordText(parts.pageParts[1]?.contents ?? "");
  const reading: ReadonlyArray<CanvasDocxPreviewPart> = [
    ...(header === ""
      ? []
      : [{ kind: "paragraph", style: "Header", text: `Header · ${header}` } as const]),
    ...wordReading(parts.documentXml, parts.links),
    ...(parts.notes === undefined ? [] : wordReading(parts.notes, parts.noteLinks)),
    ...(footer === ""
      ? []
      : [{ kind: "paragraph", style: "Footer", text: `Footer · ${footer}` } as const]),
  ];
  return {
    kind: "ready",
    fileName: canvasDocxFileName(definition.title),
    byteLength,
    parts: reading,
    text: reading.map(partText).join("\n").trimEnd(),
    captionOnly: parts.captionOnly,
    omitted: parts.omitted,
    discarded: parts.discarded,
    // Only the host knows the version's ZIP timestamp. Compare each part,
    // including relationships, instead of trusting the file name or MIME type.
    matches: (bytes) => {
      if (bytes.byteLength !== byteLength) return false;
      const archive = readOoxmlArchive(bytes, CANVAS_WORD_IMPORT_LIMITS, undefined);
      return (
        archive.ok &&
        archive.xml.size === parts.files.length &&
        parts.files.every(({ path, contents }) => archive.xml.get(path) === contents)
      );
    },
  };
}
