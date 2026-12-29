import { readFileSync } from "node:fs";
import { Schema } from "effect";
import {
  PreviewChunkSequence,
  decodePreviewChunk,
  type PreviewChunk,
  type PreviewChunkId,
  type PreviewContentBounds,
  type PreviewSourceVersion,
  type PreviewTargetId,
  type SlideTable,
} from "@octant/contracts/previews";
import { officeRelationships, visitOfficeXml } from "./previewOfficeXml";
import { unmergedSlideCell, type SlideTablePreview } from "../folder/workSlideTable";
import { readWorkZip } from "../folder/workZipPort";
import {
  computePreviewSourceVersionFromBytes,
  samePreviewSourceVersion,
} from "./previewSourceVersion";
import {
  MAX_PREVIEW_CHUNK_TEXT_BYTES,
  MAX_PREVIEW_SLIDES,
  MAX_PREVIEW_TABLE_COLUMNS,
  MAX_PREVIEW_TABLE_ROWS,
} from "./previewFormatBudget";

const decodeSequence = Schema.decodeUnknownSync(PreviewChunkSequence);

export interface SlidesChunkBudget {
  readonly maxSlides: number;
  readonly maxSlideTextBytes: number;
  readonly maxRenderBytes?: number;
}

export interface ProduceSlidesChunksInput {
  readonly filePath: string;
  readonly targetId: PreviewTargetId;
  readonly chunkId: PreviewChunkId;
  readonly sourceVersion: PreviewSourceVersion;
  readonly budget: SlidesChunkBudget;
  /** Pre-verified parsed slides from a caller that already checked `sourceVersion`. */
  readonly parsed?: ParsedSlides;
  readonly includeSpeakerNotes?: boolean;
  readonly includeTables?: boolean;
}

export interface ParsedSlides extends SlideTablePreview {
  readonly speakerNotes: ReadonlyMap<number, string>;
  readonly textBytes: number;
  readonly structuredBytes: number;
  readonly truncated: boolean;
}

interface DrawingTable {
  headerRow: boolean;
  headerColumn: boolean;
  readonly rows: { startOffset: number; endOffset: number }[][];
}

const MIN_CELL_BYTES = JSON.stringify({ startOffset: 0, endOffset: 0 }).length;

/** Shape order, including grouped shapes and table paragraphs. Notes use
 * only body placeholders, never slide numbers, dates or footer fields. */
function slideContent(bytes: Uint8Array, notes: boolean, limit: number, tableBudget = 0) {
  let title = "";
  let body = "";
  let type: string | undefined;
  let paragraph = "";
  let shape: string | undefined;
  const tables: DrawingTable[] = [];
  const tableIndexes: number[] = [];
  let tableCount = 0;
  let table: DrawingTable | undefined;
  let tableDepth = 0;
  let gridWidth = 0;
  let cellStart: number | undefined;
  let cellParagraphs = 0;
  // Even empty cells consume space. Bound the ranges while reading, then
  // charge the exact serialized size after the title and notes are known.
  let cellsLeft = Math.floor(Math.min(limit, tableBudget) / MIN_CELL_BYTES);
  visitOfficeXml(bytes, notes ? "p:notes" : "p:sld", {
    open(name, attrs, parent) {
      if (name === "p:sp" || name === "p:graphicFrame") {
        shape = name;
        type = undefined;
      }
      if (name === "p:ph") type = attrs.get("type");
      if (name === "a:p") paragraph = "";
      if (name === "a:br" && paragraph.length <= limit) paragraph += "\n";
      if (name === "a:tbl") {
        tableCount++;
        tableDepth++;
        table =
          cellsLeft > 0 &&
          tableDepth === 1 &&
          shape === "p:graphicFrame" &&
          parent === "a:graphicData"
            ? { headerRow: false, headerColumn: false, rows: [] }
            : undefined;
        cellStart = undefined;
        gridWidth = 0;
      }
      if (name === "a:tc" && shape === "p:graphicFrame" && tableDepth > 0 && !notes) {
        cellStart = body.length;
        cellParagraphs = 0;
      }
      if (!table) return;
      if (name === "a:tblPr" && parent === "a:tbl") {
        table.headerRow = /^(1|true)$/.test(attrs.get("firstRow") ?? "");
        table.headerColumn = /^(1|true)$/.test(attrs.get("firstCol") ?? "");
      }
      if (name === "a:gridCol" && parent === "a:tblGrid") gridWidth++;
      if (name === "a:tr") {
        if (parent !== "a:tbl" || table.rows.length >= MAX_PREVIEW_TABLE_ROWS) table = undefined;
        else table.rows.push([]);
      } else if (name === "a:tc") {
        const row = table.rows.at(-1);
        if (
          parent !== "a:tr" ||
          !row ||
          row.length >= MAX_PREVIEW_TABLE_COLUMNS ||
          cellsLeft <= 0 ||
          !unmergedSlideCell(attrs)
        ) {
          table = undefined;
        } else {
          cellsLeft--;
        }
      }
      if (name === "a:p" && cellStart === undefined) table = undefined;
    },
    close(name, text) {
      if (name === "a:tbl") tableDepth--;
      if (name === "p:sp" || name === "p:graphicFrame") shape = undefined;
      if (!shape) return;
      if (name === "a:tc" && cellStart !== undefined) {
        // Skip the separator before the first paragraph, keeping internal breaks.
        table?.rows.at(-1)?.push({
          startOffset: cellStart < body.length ? cellStart + 1 : cellStart,
          endOffset: body.length,
        });
        cellStart = undefined;
      }
      if (table && name === "a:tr") {
        const width = table.rows.at(-1)?.length;
        if (!width || width !== table.rows[0]?.length || (gridWidth > 0 && width !== gridWidth))
          table = undefined;
      }
      if (table && name === "a:tbl") {
        if (table.rows.length) {
          tables.push(table);
          tableIndexes.push(tableCount - 1);
        }
        table = undefined;
      }
      // Keep one extra code unit to detect clipping before the UTF-8 cut.
      if (name === "a:t" && paragraph.length <= limit)
        paragraph += text.slice(0, limit + 1 - paragraph.length);
      if (name !== "a:p" || (notes && type !== "body")) return;
      if (cellStart !== undefined) {
        cellParagraphs++;
        // A lone empty paragraph is a blank cell. Add its break only if another follows.
        if (cellParagraphs === 2 && cellStart === body.length) paragraph = "\n" + paragraph;
      }
      if (!paragraph && (cellStart === undefined || cellParagraphs === 1)) return;
      if (!title && shape === "p:sp" && (type === "title" || type === "ctrTitle"))
        title = paragraph;
      else if (type !== "dt" && type !== "sldNum" && type !== "ftr" && body.length <= limit + 1)
        body += "\n" + paragraph.slice(0, limit + 1 - body.length);
    },
  });
  // A title placeholder may follow a table in the shape tree.
  for (const { rows } of tables) {
    for (const row of rows) {
      for (const cell of row) {
        cell.startOffset += title.length;
        cell.endOffset += title.length;
      }
    }
  }
  return { text: notes ? body.slice(1) : title + body, tables, tableIndexes };
}

function resolveSlideOrder(entries: ReadonlyMap<string, Uint8Array>, limit: number): string[] {
  const presentation = entries.get("ppt/presentation.xml");
  if (!presentation) {
    return [...entries.keys()]
      .filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  }
  const paths = officeRelationships(entries, "ppt/presentation.xml", "slide");
  const ordered = new Set<string>();
  visitOfficeXml(presentation, "p:presentation", {
    open(name, attrs, parent) {
      if (name !== "p:sldId" || parent !== "p:sldIdLst" || ordered.size > limit) return;
      const path = paths.get(attrs.get("r:id") ?? "");
      if (!path || ordered.has(path)) throw new Error("Invalid slide relationship");
      ordered.add(path);
    },
  });
  return [...ordered];
}

export function parseSlides(
  source: Uint8Array | ReadonlyMap<string, Uint8Array>,
  budget: SlidesChunkBudget,
): ParsedSlides | undefined {
  try {
    const entries = source instanceof Uint8Array ? readWorkZip(source) : source;
    const paths = resolveSlideOrder(entries, budget.maxSlides);
    if (!paths.length) return undefined;
    const slides: string[] = [];
    const speakerNotes = new Map<number, string>();
    const tables = new Map<number, readonly SlideTable[]>();
    const tableIndexes = new Map<number, readonly number[]>();
    const renderCap = budget.maxRenderBytes ?? Number.POSITIVE_INFINITY;
    let textBytes = 0;
    let structuredBytes = 0;
    const seenNotes = new Set<string>();
    let truncated = paths.length > budget.maxSlides;
    for (const path of paths.slice(0, budget.maxSlides)) {
      const data = entries.get(path);
      if (!data) return undefined;
      const {
        text,
        tables: slideTables,
        tableIndexes: indexes,
      } = slideContent(data, false, budget.maxSlideTextBytes, renderCap - structuredBytes);
      const visible = sliceUtf8AtByteBudget(text, budget.maxSlideTextBytes);
      slides.push(visible);
      truncated ||= visible !== text;
      let slideBytes = Buffer.byteLength(visible);
      const links = officeRelationships(entries, path, "notesSlide");
      const notePath = links.values().next().value;
      const noteData = notePath && entries.get(notePath);
      if (links.size === 1 && notePath && noteData && !seenNotes.has(notePath)) {
        seenNotes.add(notePath);
        const remaining = budget.maxSlideTextBytes - slideBytes;
        const notes = slideContent(noteData, true, remaining).text;
        const bounded = sliceUtf8AtByteBudget(notes, remaining);
        if (bounded) speakerNotes.set(slides.length, bounded);
        truncated ||= bounded !== notes;
        slideBytes += Buffer.byteLength(bounded);
      }
      textBytes += slideBytes;
      if (slideTables.length && visible === text) {
        const tableBytes = Buffer.byteLength(JSON.stringify({ tables: slideTables }));
        if (slideBytes + tableBytes <= budget.maxSlideTextBytes) {
          tables.set(slides.length, slideTables);
          tableIndexes.set(slides.length, indexes);
          slideBytes += tableBytes;
        }
      }
      structuredBytes += slideBytes;
      // Once structure would crowd out text, stop retaining it in the parse cache.
      if (structuredBytes > renderCap) {
        tables.clear();
        tableIndexes.clear();
      }
    }
    return { slides, speakerNotes, tables, tableIndexes, textBytes, structuredBytes, truncated };
  } catch {
    return undefined;
  }
}

/**
 * Compute manifest bounds for a PPTX source: the slide count (capped at
 * the budget ceiling). Returns empty bounds when the container is
 * malformed.
 */
export function computeSlidesBounds(bytes: Uint8Array): PreviewContentBounds {
  // Validate the same parts without allocating table ranges just to count slides.
  const parsed = parseSlides(bytes, { ...DEFAULT_SLIDES_BUDGET, maxRenderBytes: 0 });
  if (parsed === undefined) return {};
  return { slides: parsed.slides.length };
}

/**
 * Produce bounded slides (PPTX) preview chunks. Each slide becomes one
 * chunk carrying its 1-based slide number and extracted text. The
 * generator recomputes the source version from the bytes it reads and
 * aborts when the file changed since the caller recorded the version. A
 * missing or malformed file yields no chunks.
 */
export function* produceSlidesChunks(input: ProduceSlidesChunksInput): Generator<PreviewChunk> {
  let parsed: ParsedSlides | undefined = input.parsed;
  if (parsed === undefined) {
    let bytes: Buffer;
    try {
      bytes = readFileSync(input.filePath);
    } catch {
      return;
    }

    const current = computePreviewSourceVersionFromBytes(bytes);
    if (!samePreviewSourceVersion(current, input.sourceVersion)) return;

    parsed = parseSlides(bytes, input.budget);
    if (parsed === undefined) return;
  }

  const renderCap = input.budget.maxRenderBytes;
  // Never spend the space needed by later slides or notes on optional structure.
  const includeTables =
    input.includeTables && (renderCap === undefined || parsed.structuredBytes <= renderCap);
  let renderedBytes = 0;
  let sequence = 0;
  for (let slideIndex = 0; slideIndex < parsed.slides.length; slideIndex += 1) {
    const slideText = parsed.slides[slideIndex];
    if (slideText === undefined) continue;
    const slideNumber = slideIndex + 1;
    const textBytes = Buffer.byteLength(slideText);
    if (renderCap !== undefined && renderedBytes + textBytes > renderCap) return;
    renderedBytes += textBytes;
    // Never replace a readable slide with a blank just because notes do not fit.
    const notes = input.includeSpeakerNotes ? parsed.speakerNotes.get(slideNumber) : undefined;
    const tables = includeTables ? parsed.tables.get(slideNumber) : undefined;
    const speakerNotes =
      notes && renderCap !== undefined
        ? sliceUtf8AtByteBudget(notes, renderCap - renderedBytes)
        : notes;
    renderedBytes += Buffer.byteLength(speakerNotes ?? "");
    const isFinal =
      slideIndex === parsed.slides.length - 1 && !parsed.truncated && notes === speakerNotes;
    const chunk = decodePreviewChunk({
      chunkId: input.chunkId,
      targetId: input.targetId,
      sourceVersion: input.sourceVersion,
      kind: "slides",
      sequence: decodeSequence(sequence),
      descriptor: { kind: "slides", slide: slideNumber },
      payload: {
        kind: "slides",
        slideText,
        ...(tables ? { tables } : {}),
        ...(speakerNotes ? { speakerNotes } : {}),
      },
      isFinal,
    });
    yield chunk;
    sequence += 1;
  }
}

function sliceUtf8AtByteBudget(text: string, budget: number): string {
  let total = 0;
  let i = 0;
  if (Buffer.byteLength(text) <= budget) return text;
  for (const char of text) {
    const charBytes = Buffer.byteLength(char, "utf-8");
    if (total + charBytes > budget) break;
    total += charBytes;
    i += char.length;
  }
  return text.slice(0, i);
}

export const DEFAULT_SLIDES_BUDGET: SlidesChunkBudget = {
  maxSlides: MAX_PREVIEW_SLIDES,
  maxSlideTextBytes: MAX_PREVIEW_CHUNK_TEXT_BYTES,
};
