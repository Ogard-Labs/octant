import {
  canvasTableRowCells,
  type CanvasBlock,
  type CanvasDefinition,
} from "@octant/contracts/canvas";
import { isCanvasShareSafeText } from "@octant/contracts/canvas-share";
import type { CanvasPaperLook } from "./canvasLooks";
import { buildSupportBundleZip } from "./supportBundlePolicy";

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function safeText(value: string): string {
  return isCanvasShareSafeText(value) ? value : "[redacted]";
}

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
function renderInlineRuns(raw: string, links: DocxLinkRef[]): string {
  const text = safeText(raw);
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
    return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`;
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
  return runs.length === 0 ? '<w:r><w:t xml:space="preserve"></w:t></w:r>' : runs.join("");
}

function paragraphXml(
  text: string,
  links: DocxLinkRef[],
  style?: "Title" | "Heading1" | "Heading2" | "Heading3" | "Heading4" | "Quote" | "Code",
): string {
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
  const headerRow = `<w:tr>${headers.map((h) => cell(h, true)).join("")}</w:tr>`;
  const bodyRows = rows
    .map((row) => `<w:tr>${row.map((v) => cell(v, false)).join("")}</w:tr>`)
    .join("");
  return `<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="${TABLE_EDGE}"/><w:bottom w:val="single" w:sz="4" w:color="${TABLE_EDGE}"/><w:insideH w:val="single" w:sz="4" w:color="${TABLE_RULE}"/></w:tblBorders></w:tblPr>${headerRow}${bodyRows}</w:tbl>`;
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

function renderBlockXml(block: CanvasBlock, links: DocxLinkRef[]): ReadonlyArray<string> {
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
      return renderRichTextLines(block.text, links);
    case "callout":
      return [
        ...(block.title === undefined ? [] : [paragraphXml(block.title, links, "Heading3")]),
        paragraphXml(block.text, links, "Quote"),
      ];
    case "citation":
      return [
        ...(block.quote === undefined ? [] : [paragraphXml(block.quote, links, "Quote")]),
        paragraphXml(`— ${block.label}`, links),
      ];
    case "link":
      return [paragraphXml(`[${block.label}](${block.href})`, links)];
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
        nodes.push(paragraphXml(sheet.name, links, "Heading3"));
        nodes.push(
          tableXml(
            sheet.columns.map((c) => c.label),
            sheet.rows.map((row) =>
              row.cells.map((cell) => {
                if (cell === null) return "";
                if (typeof cell === "object" && "formula" in cell) {
                  return String(cell.error ?? cell.cached ?? cell.formula);
                }
                return String(cell);
              }),
            ),
          ),
        );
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
      return [];
  }
}

const CONTENT_TYPES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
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
    "</w:styles>"
  );
}

/**
 * Build a pure, dependency-free OOXML `.docx` archive from a Canvas definition.
 * Every text field is XML-escaped and redacted through the share safety filter.
 */
export function buildCanvasDocx(
  definition: Pick<CanvasDefinition, "title" | "blocks">,
  modifiedAt: Date = new Date("2026-01-01T00:00:00.000Z"),
  look: CanvasPaperLook = {},
): Uint8Array {
  const links: DocxLinkRef[] = [];
  const bodyNodes: string[] = [paragraphXml(definition.title, links, "Title")];
  for (const block of definition.blocks) {
    bodyNodes.push(...renderBlockXml(block, links));
  }
  // Text is escaped, so a quoted attribute can only be one the writer made.
  const documentXml = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<w:body>${bodyNodes.join("")}<w:sectPr/></w:body></w:document>`
  ).replace(LOOK_INKS, (_match, attribute: string, ink: string) => {
    const worn = new Map([
      [LINK_COLOR, look.link],
      [TABLE_EDGE, look.rule],
      [TABLE_RULE, look.rule],
    ]);
    return `${attribute}${worn.get(ink) ?? ink}"`;
  });

  const relEntries = [
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    ...links.map(
      (link) =>
        `<Relationship Id="${link.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(link.href)}" TargetMode="External"/>`,
    ),
  ].join("");
  const documentRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relEntries}</Relationships>`;

  return buildSupportBundleZip(
    [
      { path: "[Content_Types].xml", contents: CONTENT_TYPES_XML },
      { path: "_rels/.rels", contents: ROOT_RELS_XML },
      { path: "word/_rels/document.xml.rels", contents: documentRelsXml },
      { path: "word/styles.xml", contents: stylesXml(look) },
      { path: "word/document.xml", contents: documentXml },
    ],
    modifiedAt,
  );
}
