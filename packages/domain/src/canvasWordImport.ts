import type { CanvasImportPart } from "./canvasDocumentImport";
import {
  ooxmlAttribute,
  ooxmlRelationships,
  ooxmlText,
  readOoxmlArchive,
  type OoxmlArchiveRefusal,
  type OoxmlInflateRaw,
} from "./canvasOoxmlArchive";

/**
 * Reading a Word document a person brings into a new Canvas: its body in
 * order, a heading style as a heading, a paragraph as Markdown text (bold,
 * italic, a web or mail link, and a list item's level), and a table as a
 * table. Pictures are counted and left out, a deleted revision is not read,
 * and the document's own title and properties are never used.
 */

export const CANVAS_WORD_IMPORT_LIMITS = {
  label: "Word document",
  maxBytes: 10 * 1024 * 1024,
  maxInflatedBytes: 32 * 1024 * 1024,
  maxEntries: 512,
  maxRatio: 100,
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

/** The top-level `tags` elements of `xml`, each whole with what it nests, in order. */
export function ooxmlElements(
  xml: string,
  tags: ReadonlyArray<string>,
): ReadonlyArray<{ readonly tag: string; readonly xml: string }> {
  const pattern = new RegExp(`<(/?)(${tags.join("|")})(?=[\\s>/])[^>]*?(/?)>`, "g");
  const found: { tag: string; xml: string }[] = [];
  let depth = 0;
  let start = 0;
  let open = "";
  for (const match of xml.matchAll(pattern)) {
    const closing = match[1] === "/";
    const selfClosing = match[3] === "/";
    const tag = match[2] ?? "";
    const at = match.index;
    if (!closing && depth === 0) {
      start = at;
      open = tag;
    }
    if (selfClosing) {
      if (depth === 0) found.push({ tag, xml: match[0] });
      continue;
    }
    depth += closing ? -1 : 1;
    if (depth === 0 && closing && tag === open) {
      found.push({ tag, xml: xml.slice(start, at + match[0].length) });
    }
    if (depth < 0) depth = 0;
  }
  return found;
}

/** Text that reads as itself in Markdown: its marks escaped, and nothing read as markup. */
export function markdownEscape(text: string): string {
  return text.replace(/[\\`*_[\]<>|]/g, "\\$&");
}

/** Escapes what would start a block when it opens a line: a heading, quote, list, or rule. */
function escapeLineStart(line: string): string {
  return line.replace(/^(\s*)([#>+=-]|\d+[.)])/, "$1\\$2");
}

function flagOn(props: string, name: string): boolean {
  const match = new RegExp(`<w:${name}(?:\\s[^>]*)?/?>`).exec(props);
  if (match === null) return false;
  const value = ooxmlAttribute(match[0], "w:val");
  return value === undefined || !/^(?:0|false|off|none)$/i.test(value);
}

/** A run's text as Markdown, bold and italic as the run marks them. */
function runMarkdown(run: string): string {
  const props = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(run)?.[1] ?? "";
  let text = "";
  for (const match of run.matchAll(
    /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g,
  )) {
    text +=
      match[2] === undefined
        ? markdownEscape(ooxmlText(match[1] ?? ""))
        : match[2] === "tab"
          ? " "
          : "  \n";
  }
  if (text.trim().length === 0) return text;
  const lead = /^\s*/.exec(text)?.[0] ?? "";
  const trail = /\s*$/.exec(text)?.[0] ?? "";
  let core = text.trim();
  if (flagOn(props, "i")) core = `*${core}*`;
  if (flagOn(props, "b")) core = `**${core}**`;
  return `${lead}${core}${trail}`;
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
    const label = ooxmlElements(element.xml.replace(/^<w:hyperlink\b[^>]*>/, ""), ["w:r"])
      .map((run) => runMarkdown(run.xml))
      .join("");
    const id = ooxmlAttribute(/^<w:hyperlink\b[^>]*>/.exec(element.xml)?.[0] ?? "", "r:id");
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
  const body = table.replace(/^<w:tbl\b[^>]*>/, "");
  return ooxmlElements(body, ["w:tr"]).map((row) =>
    ooxmlElements(row.xml.replace(/^<w:tr\b[^>]*>/, ""), ["w:tc"]).map((cell) =>
      [...cell.xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
        .map((match) => ooxmlText(match[1] ?? ""))
        .join("")
        .replace(/\s+/g, " ")
        .trim(),
    ),
  );
}

/** Heading levels by style id, from the styles' own names ("heading 1", "Title"). */
function headingStyles(styles: string | undefined): (styleId: string) => number | undefined {
  const byId = new Map<string, number>();
  for (const match of (styles ?? "").matchAll(/<w:style\b[^>]*>[\s\S]*?<\/w:style>/g)) {
    const id = ooxmlAttribute(/^<w:style\b[^>]*>/.exec(match[0])?.[0] ?? "", "w:styleId");
    const name = ooxmlAttribute(/<w:name\b[^>]*>/.exec(match[0])?.[0] ?? "", "w:val") ?? "";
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
  const body = /<w:body\b[^>]*>([\s\S]*)<\/w:body>/.exec(document)?.[1] ?? "";
  const parts: CanvasImportPart[] = [];
  for (const element of ooxmlElements(body, ["w:p", "w:tbl"])) {
    if (element.tag === "w:tbl") {
      const [header, ...rows] = tableRows(element.xml);
      if (header !== undefined) parts.push({ kind: "table", header, rows });
      continue;
    }
    const props = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(element.xml)?.[1] ?? "";
    const styleId = ooxmlAttribute(/<w:pStyle\b[^>]*>/.exec(props)?.[0] ?? "", "w:val") ?? "";
    const outline = ooxmlAttribute(/<w:outlineLvl\b[^>]*>/.exec(props)?.[0] ?? "", "w:val");
    const level =
      context.headingLevel(styleId) ??
      (outline === undefined || Number(outline) > 5 ? undefined : Number(outline) + 1);
    const inline = inlineMarkdown(element.xml.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/, ""), context);
    if (inline.trim().length === 0) continue;
    if (level !== undefined) {
      const plain = [...element.xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
        .map((match) => ooxmlText(match[1] ?? ""))
        .join("");
      parts.push({ kind: "heading", level, text: plain });
      continue;
    }
    const listLevel = /<w:numPr>/.test(props)
      ? Number(ooxmlAttribute(/<w:ilvl\b[^>]*>/.exec(props)?.[0] ?? "", "w:val") ?? "0")
      : undefined;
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
