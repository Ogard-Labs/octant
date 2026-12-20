import type { CanvasImportPart } from "./canvasDocumentImport";
import {
  ooxmlAttribute,
  ooxmlElements,
  ooxmlFirstElement,
  ooxmlRelationships,
  ooxmlStartTag,
  ooxmlTags,
  ooxmlText,
  ooxmlTexts,
  readOoxmlArchive,
  type OoxmlArchiveRefusal,
  type OoxmlInflateRaw,
} from "./canvasOoxmlArchive";

/**
 * Reading a Word document a person brings into a new Canvas: its body in
 * order, a heading style as a heading, a paragraph as Markdown text (bold,
 * italic, a web or mail link, and a list item's level), and a table as a
 * table. Pictures are counted and left out, a deleted revision is not read,
 * and the document's own title and properties are never used. Every part is
 * read through the archive's linear tag scanner.
 */

export const CANVAS_WORD_IMPORT_LIMITS = {
  label: "Word document",
  maxBytes: 10 * 1024 * 1024,
  maxInflatedBytes: 32 * 1024 * 1024,
  maxEntries: 512,
  maxRatio: 100,
  maxPartBytes: 16 * 1024 * 1024,
} as const;

export type CanvasOfficeImport =
  | {
      readonly ok: true;
      readonly parts: ReadonlyArray<CanvasImportPart>;
      readonly found: { readonly images: number; readonly markup: number };
    }
  | {
      readonly ok: false;
      readonly reason: OoxmlArchiveRefusal | "empty";
      readonly message: string;
    };

/** Text that reads as itself in Markdown: its marks escaped, and nothing read as markup. */
export function markdownEscape(text: string): string {
  return text.replace(/[\\`*_[\]<>|]/g, "\\$&");
}

/** Escapes what would start a block when it opens a line: a heading, quote, list, or rule. */
function escapeLineStart(line: string): string {
  return line.replace(/^(\s*)([#>+=-]|\d+[.)])/, "$1\\$2");
}

function flagOn(props: string, name: string): boolean {
  const tag = ooxmlStartTag(props, `w:${name}`);
  if (tag === undefined) return false;
  const value = ooxmlAttribute(tag, "w:val");
  return value === undefined || !/^(?:0|false|off|none)$/i.test(value);
}

/** A run's text as Markdown, bold and italic as the run marks them. */
function runMarkdown(run: string): string {
  const props = ooxmlFirstElement(run, "w:rPr")?.inner ?? "";
  let text = "";
  let from: number | undefined;
  for (const tag of ooxmlTags(run)) {
    if (tag.name === "w:t") {
      if (tag.kind === "open") from = tag.end;
      else if (tag.kind === "close" && from !== undefined) {
        text += markdownEscape(ooxmlText(run.slice(from, tag.start)));
        from = undefined;
      }
    } else if (tag.kind === "empty" && from === undefined) {
      if (tag.name === "w:tab") text += " ";
      else if (tag.name === "w:br" || tag.name === "w:cr") text += "  \n";
    }
  }
  const core = text.trim();
  if (core.length === 0) return text;
  const lead = text.slice(0, text.length - text.trimStart().length);
  const trail = text.slice(text.trimEnd().length);
  return `${lead}${marked(core, props)}${trail}`;
}

/** Text with the run's italic and bold marks around it. */
function marked(core: string, props: string): string {
  let text = core;
  if (flagOn(props, "i")) text = `*${text}*`;
  if (flagOn(props, "b")) text = `**${text}**`;
  return text;
}

interface ParagraphContext {
  readonly links: ReturnType<typeof ooxmlRelationships>;
  readonly headingLevel: (styleId: string) => number | undefined;
  readonly found: { images: number };
}

/** A paragraph's runs and links, in order, as Markdown. */
function inlineMarkdown(paragraph: string, context: ParagraphContext): string {
  let text = "";
  for (const element of ooxmlElements(paragraph, ["w:r", "w:hyperlink"])) {
    if (element.tag === "w:r") {
      if (/<(?:w:drawing|w:pict|w:object)\b/.test(element.xml)) context.found.images += 1;
      text += runMarkdown(element.xml);
      continue;
    }
    const label = ooxmlElements(element.xml, ["w:r"])
      .map((run) => runMarkdown(run.xml))
      .join("");
    const id = ooxmlAttribute(ooxmlStartTag(element.xml, "w:hyperlink") ?? "", "r:id");
    const target = id === undefined ? undefined : context.links.get(id);
    const href = target?.external === true ? target.target : undefined;
    text +=
      href !== undefined && /^(?:https?:|mailto:)/i.test(href) && label.trim().length > 0
        ? `[${label}](<${href.replace(/[<>\s]/g, encodeURIComponent)}>)`
        : label;
  }
  return text;
}

/** A table's rows of cell text, each cell's paragraphs joined by a space. */
function tableRows(table: string): ReadonlyArray<ReadonlyArray<string>> {
  const body = ooxmlFirstElement(table, "w:tbl")?.inner ?? "";
  return ooxmlElements(body, ["w:tr"]).map((row) =>
    ooxmlElements(row.xml, ["w:tc"]).map((cell) =>
      ooxmlTexts(cell.xml, "w:t").join("").replace(/\s+/g, " ").trim(),
    ),
  );
}

/** Heading levels by style id, from the styles' own names ("heading 1", "Title"). */
function headingStyles(styles: string | undefined): (styleId: string) => number | undefined {
  const byId = new Map<string, number>();
  for (const style of ooxmlElements(styles ?? "", ["w:style"])) {
    const id = ooxmlAttribute(ooxmlStartTag(style.xml, "w:style") ?? "", "w:styleId");
    const name = ooxmlAttribute(ooxmlStartTag(style.xml, "w:name") ?? "", "w:val") ?? "";
    const level = /^heading\s*([1-6])$/i.exec(name)?.[1];
    if (id === undefined) continue;
    if (level !== undefined) byId.set(id, Number(level));
    else if (/^title$/i.test(name)) byId.set(id, 1);
  }
  return (styleId) => {
    const named = byId.get(styleId);
    if (named !== undefined) return named;
    const level = /^heading([1-6])$/i.exec(styleId)?.[1];
    return level === undefined ? (/^title$/i.test(styleId) ? 1 : undefined) : Number(level);
  };
}

/** The parts of a Word document, in reading order, or why it was refused. */
export function readCanvasWordImport(
  bytes: Uint8Array,
  inflateRaw: OoxmlInflateRaw | undefined,
): CanvasOfficeImport {
  const archive = readOoxmlArchive(bytes, CANVAS_WORD_IMPORT_LIMITS, inflateRaw);
  if (!archive.ok) return archive;
  const document = archive.xml.get("word/document.xml");
  if (document === undefined) {
    return { ok: false, reason: "unreadable", message: "This Word document could not be read." };
  }
  const found = { images: 0, markup: 0 };
  const context: ParagraphContext = {
    links: ooxmlRelationships(archive.xml.get("word/_rels/document.xml.rels"), "word/document.xml"),
    headingLevel: headingStyles(archive.xml.get("word/styles.xml")),
    found,
  };
  const body = ooxmlFirstElement(document, "w:body")?.inner ?? "";
  const parts: CanvasImportPart[] = [];
  for (const element of ooxmlElements(body, ["w:p", "w:tbl"])) {
    if (element.tag === "w:tbl") {
      const [header, ...rows] = tableRows(element.xml);
      if (header !== undefined) parts.push({ kind: "table", header, rows });
      continue;
    }
    const paragraphProps = ooxmlFirstElement(element.xml, "w:pPr");
    const props = paragraphProps?.inner ?? "";
    const styleId = ooxmlAttribute(ooxmlStartTag(props, "w:pStyle") ?? "", "w:val") ?? "";
    const outline = ooxmlAttribute(ooxmlStartTag(props, "w:outlineLvl") ?? "", "w:val");
    const level =
      context.headingLevel(styleId) ??
      (outline === undefined || Number(outline) > 5 ? undefined : Number(outline) + 1);
    const content =
      paragraphProps === undefined
        ? element.xml
        : element.xml.slice(0, paragraphProps.start) + element.xml.slice(paragraphProps.end);
    const inline = inlineMarkdown(content, context);
    if (inline.trim().length === 0) continue;
    if (level !== undefined) {
      parts.push({ kind: "heading", level, text: ooxmlTexts(element.xml, "w:t").join("") });
      continue;
    }
    const listLevel =
      ooxmlStartTag(props, "w:numPr") === undefined
        ? undefined
        : Number(ooxmlAttribute(ooxmlStartTag(props, "w:ilvl") ?? "", "w:val") ?? "0");
    const markdown =
      listLevel === undefined
        ? escapeLineStart(inline.trim())
        : `${"  ".repeat(Math.min(8, Math.max(0, listLevel)))}- ${inline.trim()}`;
    // Consecutive list items read as one list, so they join without a blank line.
    const last = parts.at(-1);
    if (
      listLevel !== undefined &&
      last?.kind === "text" &&
      /^\s*- /.test(last.markdown.split("\n").at(-1) ?? "")
    ) {
      parts[parts.length - 1] = { kind: "text", markdown: `${last.markdown}\n${markdown}` };
    } else {
      parts.push({ kind: "text", markdown });
    }
  }
  if (parts.length === 0) {
    return { ok: false, reason: "empty", message: "This Word document holds no text to import." };
  }
  return { ok: true, parts, found };
}
