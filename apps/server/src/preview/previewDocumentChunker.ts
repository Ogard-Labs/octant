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
} from "@octant/contracts/previews";
import { officeRelationships, visitOfficeXml } from "./previewOfficeXml";
import { readWorkZip } from "../work/workZipPort";
import {
  computePreviewSourceVersionFromBytes,
  samePreviewSourceVersion,
} from "./previewSourceVersion";
import {
  MAX_PREVIEW_CHUNK_TEXT_BYTES,
  MAX_PREVIEW_DOCUMENT_BLOCKS,
  MAX_PREVIEW_TABLE_COLUMNS,
  MAX_PREVIEW_TABLE_ROWS,
} from "./previewFormatBudget";

const decodeSequence = Schema.decodeUnknownSync(PreviewChunkSequence);

export interface DocumentChunkBudget {
  readonly maxBlocks: number;
  readonly maxBlockTextBytes: number;
  readonly maxRenderBytes?: number;
}

export interface ProduceDocumentChunksInput {
  readonly filePath: string;
  readonly targetId: PreviewTargetId;
  readonly chunkId: PreviewChunkId;
  readonly sourceVersion: PreviewSourceVersion;
  readonly budget: DocumentChunkBudget;
  /** Pre-verified parsed document from a caller that already checked `sourceVersion`. */
  readonly parsed?: ParsedDocument;
  readonly includeStructure?: boolean;
}

type Structure = NonNullable<Extract<PreviewChunk["payload"], { kind: "document" }>["structure"]>;

export interface ParsedDocument {
  readonly blocks: readonly string[];
  readonly structure: ReadonlyMap<number, Structure>;
  readonly textBytes: number;
  readonly structuredBytes: number;
  readonly truncated: boolean;
}

function numericId(value: string | undefined): number | undefined {
  return value && /^\d{1,10}$/.test(value) ? Number(value) : undefined;
}

// A numId refers to an abstract list, whose levels may alternate between
// numbers and bullets. Never resolve a field, picture bullet or external part.
function listNumbering(entries: ReadonlyMap<string, Uint8Array>, limit: number) {
  const definitions = new Map<number, Set<number>>();
  const instances = new Map<number, number>();
  const paths = officeRelationships(entries, "word/document.xml", "numbering");
  const path = paths.size === 1 ? paths.values().next().value : undefined;
  const bytes = path && entries.get(path);
  if (bytes) {
    let definition: number | undefined;
    let level: number | undefined;
    let instance: number | undefined;
    visitOfficeXml(bytes, "w:numbering", {
      open(name, attrs, parent) {
        if (name === "w:abstractNum" && parent === "w:numbering") {
          definition = numericId(attrs.get("w:abstractNumId"));
        }
        if (name === "w:lvl" && parent === "w:abstractNum") level = numericId(attrs.get("w:ilvl"));
        if (
          name === "w:numFmt" &&
          parent === "w:lvl" &&
          definition !== undefined &&
          level !== undefined &&
          level <= 8 &&
          (definitions.has(definition) || definitions.size < limit) &&
          /^(decimal|decimalZero|lowerLetter|upperLetter|lowerRoman|upperRoman)$/.test(
            attrs.get("w:val") ?? "",
          )
        ) {
          const ordered = definitions.get(definition) ?? new Set<number>();
          ordered.add(level);
          definitions.set(definition, ordered);
        }
        if (name === "w:num" && parent === "w:numbering")
          instance = numericId(attrs.get("w:numId"));
        if (
          name === "w:abstractNumId" &&
          parent === "w:num" &&
          instance &&
          instances.size < limit
        ) {
          const id = numericId(attrs.get("w:val"));
          if (id !== undefined) instances.set(instance, id);
        }
      },
      close(name) {
        if (name === "w:abstractNum") definition = undefined;
        if (name === "w:lvl") level = undefined;
        if (name === "w:num") instance = undefined;
      },
    });
  }
  return (id: number, level: number) =>
    definitions.get(instances.get(id) ?? -1)?.has(level) ?? false;
}

interface Paragraph {
  text: string;
  bytes: number;
  clipped: boolean;
  style?: string;
  outline?: number;
  list?: number;
  level?: number;
}

function appendText(paragraph: Paragraph, text: string, limit: number) {
  if (paragraph.clipped || !text) return;
  const visible = sliceUtf8AtByteBudget(text, limit - paragraph.bytes);
  paragraph.clipped = visible !== text;
  paragraph.text += visible;
  paragraph.bytes += Buffer.byteLength(visible);
}

function paragraphStructure(
  p: Paragraph,
  ordered: (id: number, level: number) => boolean,
): Structure | undefined {
  const style = p.style ?? "";
  const heading = /^Heading ?([1-9])$/i.exec(style);
  if (p.outline !== undefined && p.outline < 9) return { kind: "heading", level: p.outline + 1 };
  if (p.outline === undefined && heading) return { kind: "heading", level: Number(heading[1]) };
  // An explicit zero removes inherited numbering. The built-in list styles
  // also occur on their own in documents without per-paragraph numPr.
  if (p.list === 0) return undefined;
  const builtIn = /^List(Bullet|Number)([2-9]?)$/i.exec(style);
  if (!p.list && !builtIn) return undefined;
  const level = p.level ?? Number(builtIn?.[2] || 1) - 1;
  if (level > 8) return undefined;
  return {
    kind: "list",
    id: p.list ?? 0,
    level,
    ordered: p.list ? ordered(p.list, level) : builtIn?.[1]?.toLowerCase() === "number",
  };
}

interface WordTable {
  readonly index: number;
  readonly start: number;
  readonly previousBytes: number;
  row: number;
  column: number;
  header: boolean;
  cellStart: number | undefined;
  simple: boolean;
}

function readTableProperty(
  table: WordTable,
  name: string,
  parent: string | undefined,
  value: string | undefined,
  blockIndex: number,
) {
  switch (name) {
    case "w:tr":
      table.row++;
      table.column = 0;
      table.header = false;
      if (table.row > MAX_PREVIEW_TABLE_ROWS) table.simple = false;
      break;
    case "w:tblHeader":
      if (parent === "w:trPr") table.header = value === undefined || /^(1|true|on)$/.test(value);
      break;
    case "w:tc":
      table.cellStart = blockIndex;
      table.column++;
      if (table.column > MAX_PREVIEW_TABLE_COLUMNS) table.simple = false;
      break;
    case "w:gridSpan":
      if (value !== "1") table.simple = false;
      break;
    case "w:vMerge":
    case "w:hMerge":
    case "w:gridBefore":
    case "w:gridAfter":
      table.simple = false;
  }
}

function cellStructure(table: WordTable): Structure | undefined {
  const { index, row, column, header } = table;
  if (!table.simple || !row || !column || table.cellStart === undefined) return undefined;
  return { kind: "cell", table: index, row, column, header };
}

/** Keep one selectable block per body paragraph, including empty cells.
 * Complex tables fall back to their original paragraph order. */
export function parseDocument(
  bytes: Uint8Array,
  budget: Pick<DocumentChunkBudget, "maxBlocks" | "maxBlockTextBytes">,
): ParsedDocument | undefined {
  try {
    const entries = readWorkZip(bytes);
    const document = entries.get("word/document.xml");
    if (!document) return undefined;
    const ordered = listNumbering(entries, budget.maxBlocks);
    const blocks: string[] = [];
    const structure = new Map<number, Structure>();
    let truncated = false;
    let bodySeen = false;
    let skipped = 0;
    let paragraph: Paragraph | undefined;
    let table: WordTable | undefined;
    let tableCount = 0;
    let tableDepth = 0;
    let textBytes = 0;
    let structureBytes = 0;

    visitOfficeXml(document, "w:document", {
      open(name, attrs, parent) {
        if (
          skipped ||
          !name.startsWith("w:") ||
          name === "w:drawing" ||
          name === "w:pict" ||
          name === "w:del" ||
          name === "w:moveFrom" ||
          name.endsWith("PrChange") ||
          (parent === "w:document" && name !== "w:body")
        ) {
          skipped++;
          return;
        }
        if (name === "w:body") {
          if (bodySeen || parent !== "w:document") throw new Error("Invalid document body");
          bodySeen = true;
        }
        if (name === "w:tbl") {
          tableDepth++;
          if (table) table.simple = false;
          else {
            table = {
              index: ++tableCount,
              start: blocks.length,
              previousBytes: structureBytes,
              row: 0,
              column: 0,
              header: false,
              cellStart: undefined,
              simple: true,
            };
          }
        }
        const value = attrs.get("w:val");
        if (table?.simple) readTableProperty(table, name, parent, value, blocks.length);
        if (name === "w:p") {
          if (blocks.length >= budget.maxBlocks) {
            truncated = true;
            skipped++;
            return;
          }
          if (paragraph) throw new Error("Nested paragraph");
          paragraph = { text: "", bytes: 0, clipped: false };
        }
        if (!paragraph) return;
        if (parent === "w:r") {
          if (name === "w:tab") appendText(paragraph, "\t", budget.maxBlockTextBytes);
          if (name === "w:br" || name === "w:cr")
            appendText(paragraph, "\n", budget.maxBlockTextBytes);
        }
        if (parent === "w:pPr" && name === "w:pStyle" && value) paragraph.style = value;
        const number = numericId(value);
        if (number === undefined) return;
        if (parent === "w:pPr" && name === "w:outlineLvl") paragraph.outline = number;
        if (parent === "w:numPr" && name === "w:numId") paragraph.list = number;
        if (parent === "w:numPr" && name === "w:ilvl") paragraph.level = number;
      },
      close(name, text, parent) {
        if (skipped) {
          skipped--;
          return;
        }
        if (table && name === "w:tc") {
          if (table.cellStart === blocks.length) table.simple = false;
          table.cellStart = undefined;
        }
        if (table && name === "w:tbl" && --tableDepth === 0) {
          // A later span or nested table invalidates the geometry of earlier cells too.
          if (!table.simple) {
            for (let index = table.start; index < blocks.length; index++) structure.delete(index);
            structureBytes = table.previousBytes;
          }
          table = undefined;
        }
        if (!paragraph) return;
        if (name === "w:t" && parent === "w:r")
          appendText(paragraph, text, budget.maxBlockTextBytes);
        if (name !== "w:p") return;
        truncated ||= paragraph.clipped;
        textBytes += paragraph.bytes;
        const detail = table ? cellStructure(table) : paragraphStructure(paragraph, ordered);
        const detailBytes = detail ? Buffer.byteLength(JSON.stringify({ structure: detail })) : 0;
        if (detail && paragraph.bytes + detailBytes <= budget.maxBlockTextBytes) {
          structure.set(blocks.length, detail);
          structureBytes += detailBytes;
        } else if (table) table.simple = false;
        blocks.push(paragraph.text);
        paragraph = undefined;
      },
    });
    if (!bodySeen) return undefined;
    return { blocks, structure, textBytes, structuredBytes: textBytes + structureBytes, truncated };
  } catch {
    return undefined;
  }
}

/**
 * Compute manifest bounds for a DOCX source: the paragraph block count
 * (capped at the budget ceiling). Returns empty bounds when the container
 * is malformed.
 */
export function computeDocumentBounds(bytes: Uint8Array): PreviewContentBounds {
  const parsed = parseDocument(bytes, {
    maxBlocks: MAX_PREVIEW_DOCUMENT_BLOCKS,
    maxBlockTextBytes: MAX_PREVIEW_CHUNK_TEXT_BYTES,
  });
  if (parsed === undefined) return {};
  return { blocks: parsed.blocks.length };
}

/**
 * Produce bounded document (DOCX) preview chunks. Each paragraph block
 * becomes one chunk carrying its 0-based `blockIndex` so the viewer can
 * render a structural document view and attach block-range selections.
 * The generator recomputes the source version from the bytes it reads and
 * aborts when the file changed since the caller recorded the version. A
 * missing or malformed file yields no chunks.
 */
export function* produceDocumentChunks(input: ProduceDocumentChunksInput): Generator<PreviewChunk> {
  let parsed: ParsedDocument | undefined = input.parsed;
  if (parsed === undefined) {
    let bytes: Buffer;
    try {
      bytes = readFileSync(input.filePath);
    } catch {
      return;
    }

    const current = computePreviewSourceVersionFromBytes(bytes);
    if (!samePreviewSourceVersion(current, input.sourceVersion)) return;

    parsed = parseDocument(bytes, {
      maxBlocks: input.budget.maxBlocks,
      maxBlockTextBytes: input.budget.maxBlockTextBytes,
    });
    if (parsed === undefined) return;
  }

  const renderCap = input.budget.maxRenderBytes;
  // Keep the original text budget and never send partial table metadata.
  const includeStructure =
    input.includeStructure && (renderCap === undefined || parsed.structuredBytes <= renderCap);
  let renderedBytes = 0;
  let sequence = 0;
  for (let blockIndex = 0; blockIndex < parsed.blocks.length; blockIndex += 1) {
    const text = parsed.blocks[blockIndex];
    if (text === undefined) continue;
    const blockBytes = Buffer.byteLength(text, "utf-8");
    if (renderCap !== undefined && renderedBytes + blockBytes > renderCap) {
      // Emit a final marker for the truncation point; the manifest's
      // limited fidelity signals the stream is truncated.
      const chunk = decodePreviewChunk({
        chunkId: input.chunkId,
        targetId: input.targetId,
        sourceVersion: input.sourceVersion,
        kind: "document",
        sequence: decodeSequence(sequence),
        descriptor: { kind: "document", blockIndex },
        payload: { kind: "document", text: "" },
        isFinal: true,
      });
      yield chunk;
      return;
    }
    renderedBytes += blockBytes;
    const structure = includeStructure ? parsed.structure.get(blockIndex) : undefined;
    const isFinal = blockIndex === parsed.blocks.length - 1 && !parsed.truncated;
    const chunk = decodePreviewChunk({
      chunkId: input.chunkId,
      targetId: input.targetId,
      sourceVersion: input.sourceVersion,
      kind: "document",
      sequence: decodeSequence(sequence),
      descriptor: { kind: "document", blockIndex },
      payload: { kind: "document", text, ...(structure ? { structure } : {}) },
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

export const DEFAULT_DOCUMENT_BUDGET: DocumentChunkBudget = {
  maxBlocks: MAX_PREVIEW_DOCUMENT_BLOCKS,
  maxBlockTextBytes: MAX_PREVIEW_CHUNK_TEXT_BYTES,
};
