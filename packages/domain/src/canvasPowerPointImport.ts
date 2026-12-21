import { CANVAS_MAX_BLOCKS } from "@octant/contracts/canvas";
import type { CanvasImportPart } from "./canvasDocumentImport";
import {
  ooxmlAttribute,
  ooxmlElements,
  ooxmlFirstElement,
  ooxmlRelationships,
  ooxmlStartTag,
  ooxmlTags,
  ooxmlText,
  readOoxmlArchive,
  type OoxmlInflateRaw,
} from "./canvasOoxmlArchive";
import { markdownEscape, type CanvasOfficeImport } from "./canvasWordImport";

/**
 * Reading a PowerPoint file a person brings into a new Canvas, slide by slide
 * in the deck's order: the slide's title as a heading (its number where it has
 * none), its text as a list by indent level, its tables as tables, and its
 * speaker notes as a notes callout, so an agent can rebuild it in the slide
 * kit. Pictures are counted and left out: Octant draws no picture of a slide.
 * A slide the presentation lists twice is read once, and reading stops once
 * the slides hold more parts than a Canvas holds blocks; every part is read
 * through the archive's linear tag scanner.
 */

export const CANVAS_POWERPOINT_IMPORT_LIMITS = {
  label: "PowerPoint file",
  maxBytes: 20 * 1024 * 1024,
  maxInflatedBytes: 64 * 1024 * 1024,
  maxEntries: 2_048,
  maxRatio: 100,
  maxPartBytes: 16 * 1024 * 1024,
} as const;

/** The paragraphs of a text body, each with its indent level and text. */
function paragraphs(
  body: string,
): ReadonlyArray<{ readonly level: number; readonly text: string }> {
  return ooxmlElements(body, ["a:p"]).flatMap((paragraph) => {
    let read = "";
    let from: number | undefined;
    for (const tag of ooxmlTags(paragraph.xml)) {
      if (tag.name === "a:t") {
        if (tag.kind === "open") from = tag.end;
        else if (tag.kind === "close" && from !== undefined) {
          read += ooxmlText(paragraph.xml.slice(from, tag.start));
          from = undefined;
        }
      } else if (tag.name === "a:br" && tag.kind === "empty" && from === undefined) {
        read += " ";
      }
    }
    const text = read.replace(/\s+/g, " ").trim();
    if (text.length === 0) return [];
    const level = Number(ooxmlAttribute(ooxmlStartTag(paragraph.xml, "a:pPr") ?? "", "lvl") ?? "0");
    return [{ level: Number.isFinite(level) ? Math.min(8, Math.max(0, level)) : 0, text }];
  });
}

/** A drawn table's rows of cell text. */
function tableRows(table: string): ReadonlyArray<ReadonlyArray<string>> {
  return ooxmlElements(table, ["a:tr"]).map((row) =>
    ooxmlElements(row.xml, ["a:tc"]).map((cell) =>
      paragraphs(cell.xml)
        .map((paragraph) => paragraph.text)
        .join(" "),
    ),
  );
}

/**
 * The slides' parts in the deck's order, as the presentation lists them, each
 * once: a slide listed again is not read again.
 */
function slideOrder(xml: ReadonlyMap<string, string>): ReadonlyArray<string> {
  const presentation = xml.get("ppt/presentation.xml") ?? "";
  const rels = ooxmlRelationships(
    xml.get("ppt/_rels/presentation.xml.rels"),
    "ppt/presentation.xml",
  );
  const slides = new Set<string>();
  for (const tag of ooxmlTags(presentation)) {
    if (tag.name !== "p:sldId" || tag.kind === "close") continue;
    const id = ooxmlAttribute(presentation.slice(tag.start, tag.end), "r:id");
    const target = id === undefined ? undefined : rels.get(id);
    if (target !== undefined && !target.external) slides.add(target.target);
  }
  return [...slides];
}

/** A part's relationships part: `ppt/slides/_rels/slide1.xml.rels` for `ppt/slides/slide1.xml`. */
function relationshipsPath(path: string): string {
  const slash = path.lastIndexOf("/");
  return `${path.slice(0, slash + 1)}_rels/${path.slice(slash + 1)}.rels`;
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
  // Each part is read once, whichever slide names it, and every part read is
  // charged against what the archive may inflate to, so slides that all name
  // one large notes part cost one reading of it, not one a slide.
  const read = new Set<string>();
  let charged = 0;
  let spent = false;
  const readPart = (path: string): string | undefined => {
    if (read.has(path)) return undefined;
    read.add(path);
    const xml = archive.xml.get(path);
    if (xml === undefined) return undefined;
    charged += xml.length;
    if (charged > CANVAS_POWERPOINT_IMPORT_LIMITS.maxInflatedBytes) {
      spent = true;
      return undefined;
    }
    return xml;
  };
  for (const [index, path] of slides.entries()) {
    // Past this the Canvas could not hold another part, and the import says it stopped.
    if (parts.length > CANVAS_MAX_BLOCKS || spent) break;
    const slide = readPart(path);
    if (slide === undefined) continue;
    const tree = ooxmlFirstElement(slide, "p:spTree")?.inner ?? "";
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
      const placeholder = ooxmlAttribute(ooxmlStartTag(shape.xml, "p:ph") ?? "", "type");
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
    const rels = ooxmlRelationships(readPart(relationshipsPath(path)), path);
    const notesPath = [...rels.values()].find((rel) => rel.type.endsWith("/notesSlide"))?.target;
    const notes = notesPath === undefined ? undefined : readPart(notesPath);
    if (notes !== undefined) {
      const text = ooxmlElements(notes, ["p:sp"])
        .filter(
          (shape) => ooxmlAttribute(ooxmlStartTag(shape.xml, "p:ph") ?? "", "type") === "body",
        )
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
