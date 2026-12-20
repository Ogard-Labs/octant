import type { CanvasImportPart } from "./canvasDocumentImport";
import {
  ooxmlAttribute,
  ooxmlRelationships,
  ooxmlText,
  readOoxmlArchive,
  type OoxmlInflateRaw,
} from "./canvasOoxmlArchive";
import { markdownEscape, ooxmlElements, type CanvasOfficeImport } from "./canvasWordImport";

/**
 * Reading a PowerPoint file a person brings into a new Canvas, slide by slide
 * in the deck's order: the slide's title as a heading (its number where it has
 * none), its text as a list by indent level, its tables as tables, and its
 * speaker notes as a notes callout, so an agent can rebuild it in the slide
 * kit. Pictures are counted and left out: Octant draws no picture of a slide.
 */

export const CANVAS_POWERPOINT_IMPORT_LIMITS = {
  label: "PowerPoint file",
  maxBytes: 20 * 1024 * 1024,
  maxInflatedBytes: 64 * 1024 * 1024,
  maxEntries: 2_048,
  maxRatio: 100,
} as const;

/** The paragraphs of a text body, each with its indent level and text. */
function paragraphs(
  body: string,
): ReadonlyArray<{ readonly level: number; readonly text: string }> {
  return ooxmlElements(body, ["a:p"]).flatMap((paragraph) => {
    const text = [...paragraph.xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/g)]
      .map((match) => (match[1] === undefined ? " " : ooxmlText(match[1])))
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length === 0) return [];
    const level = Number(
      ooxmlAttribute(/<a:pPr\b[^>]*>/.exec(paragraph.xml)?.[0] ?? "", "lvl") ?? "0",
    );
    return [{ level: Number.isFinite(level) ? Math.min(8, Math.max(0, level)) : 0, text }];
  });
}

/** A drawn table's rows of cell text. */
function tableRows(table: string): ReadonlyArray<ReadonlyArray<string>> {
  return ooxmlElements(table.replace(/^<a:tbl\b[^>]*>/, ""), ["a:tr"]).map((row) =>
    ooxmlElements(row.xml.replace(/^<a:tr\b[^>]*>/, ""), ["a:tc"]).map((cell) =>
      paragraphs(cell.xml)
        .map((paragraph) => paragraph.text)
        .join(" "),
    ),
  );
}

/** The slides' parts in the deck's order, as the presentation lists them. */
function slideOrder(xml: ReadonlyMap<string, string>): ReadonlyArray<string> {
  const presentation = xml.get("ppt/presentation.xml") ?? "";
  const rels = ooxmlRelationships(
    xml.get("ppt/_rels/presentation.xml.rels"),
    "ppt/presentation.xml",
  );
  return [...presentation.matchAll(/<p:sldId\b[^>]*>/g)].flatMap((match) => {
    const id = ooxmlAttribute(match[0], "r:id");
    const target = id === undefined ? undefined : rels.get(id);
    return target === undefined || target.external ? [] : [target.target];
  });
}

/** The parts of a PowerPoint file, slide by slide, or why it was refused. */
export function readCanvasPowerPointImport(
  bytes: Uint8Array,
  inflateRaw: OoxmlInflateRaw | undefined,
): CanvasOfficeImport {
  const archive = readOoxmlArchive(bytes, CANVAS_POWERPOINT_IMPORT_LIMITS, inflateRaw);
  if (!archive.ok) return archive;
  const found = { images: 0, markup: 0 };
  const parts: CanvasImportPart[] = [];
  const slides = slideOrder(archive.xml);
  for (const [index, path] of slides.entries()) {
    const slide = archive.xml.get(path);
    if (slide === undefined) continue;
    const tree = /<p:spTree\b[^>]*>([\s\S]*)<\/p:spTree>/.exec(slide)?.[1] ?? "";
    let title: string | undefined;
    const lines: string[] = [];
    const tables: ReadonlyArray<ReadonlyArray<string>>[] = [];
    for (const shape of ooxmlElements(tree, ["p:sp", "p:pic", "p:graphicFrame", "p:grpSp"])) {
      if (shape.tag === "p:pic") {
        found.images += 1;
        continue;
      }
      if (shape.tag === "p:graphicFrame") {
        const table = ooxmlElements(shape.xml, ["a:tbl"])[0];
        if (table !== undefined) tables.push(tableRows(table.xml));
        else found.images += 1;
        continue;
      }
      found.images += (shape.xml.match(/<p:pic\b/g) ?? []).length;
      const placeholder = ooxmlAttribute(/<p:ph\b[^>]*>/.exec(shape.xml)?.[0] ?? "", "type");
      const body = paragraphs(shape.xml);
      if (title === undefined && (placeholder === "title" || placeholder === "ctrTitle")) {
        title = body.map((paragraph) => paragraph.text).join(" ");
        continue;
      }
      for (const paragraph of body) {
        lines.push(`${"  ".repeat(paragraph.level)}- ${markdownEscape(paragraph.text)}`);
      }
    }
    const number = `Slide ${String(index + 1)}`;
    parts.push({
      kind: "heading",
      level: 2,
      text: title === undefined || title.length === 0 ? number : `${number}: ${title}`,
    });
    if (lines.length > 0) parts.push({ kind: "text", markdown: lines.join("\n") });
    for (const [header, ...rows] of tables) {
      if (header !== undefined) parts.push({ kind: "table", header, rows });
    }
    const rels = ooxmlRelationships(
      archive.xml.get(path.replace(/([^/]+)$/, "_rels/$1.rels")),
      path,
    );
    const notesPath = [...rels.values()].find((rel) => rel.type.endsWith("/notesSlide"))?.target;
    const notes = notesPath === undefined ? undefined : archive.xml.get(notesPath);
    if (notes !== undefined) {
      const text = ooxmlElements(notes, ["p:sp"])
        .filter((shape) => /<p:ph\b[^>]*type="body"/.test(shape.xml))
        .flatMap((shape) => paragraphs(shape.xml).map((paragraph) => paragraph.text))
        .join("\n");
      if (text.trim().length > 0) parts.push({ kind: "notes", text: markdownEscape(text) });
    }
  }
  if (slides.length === 0 || parts.length === 0) {
    return {
      ok: false,
      reason: "empty",
      message: "This PowerPoint file holds no slides to import.",
    };
  }
  return { ok: true, parts, found };
}
