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
import { MAX_PREVIEW_CHUNK_TEXT_BYTES, MAX_PREVIEW_SLIDES } from "./previewFormatBudget";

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
}

export interface ParsedSlides {
  /** Slide text (title + body bullets joined with newlines) in order. */
  readonly slides: readonly string[];
  readonly speakerNotes: ReadonlyMap<number, string>;
  readonly truncated: boolean;
}

/** Shape order, including grouped shapes and table paragraphs. Notes use
 * only body placeholders, never slide numbers, dates or footer fields. */
function slideText(bytes: Uint8Array, notes: boolean): string {
  let title = "";
  const lines: string[] = [];
  let type: string | undefined;
  let paragraph = "";
  let insideShape = false;
  visitOfficeXml(bytes, notes ? "p:notes" : "p:sld", {
    open(name, attrs) {
      if (name === "p:sp" || name === "p:graphicFrame") {
        insideShape = true;
        type = undefined;
      }
      if (name === "p:ph") type = attrs.get("type");
      if (name === "a:p") paragraph = "";
      if (name === "a:br") paragraph += "\n";
    },
    close(name, text) {
      if (name === "p:sp" || name === "p:graphicFrame") insideShape = false;
      if (!insideShape) return;
      if (name === "a:t") paragraph += text;
      if (name !== "a:p" || !paragraph || (notes && type !== "body")) return;
      if (!title && (type === "title" || type === "ctrTitle")) title = paragraph;
      else if (type !== "dt" && type !== "sldNum" && type !== "ftr") lines.push(paragraph);
    },
  });
  return notes ? lines.join("\n") : [title, ...lines].join("\n");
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
  bytes: Uint8Array,
  budget: Pick<SlidesChunkBudget, "maxSlides" | "maxSlideTextBytes">,
): ParsedSlides | undefined {
  try {
    const entries = readWorkZip(bytes);
    const paths = resolveSlideOrder(entries, budget.maxSlides);
    if (!paths.length) return undefined;
    const slides: string[] = [];
    const speakerNotes = new Map<number, string>();
    const seenNotes = new Set<string>();
    let truncated = paths.length > budget.maxSlides;
    for (const path of paths.slice(0, budget.maxSlides)) {
      const data = entries.get(path);
      if (!data) return undefined;
      const text = slideText(data, false);
      const visible = sliceUtf8AtByteBudget(text, budget.maxSlideTextBytes);
      slides.push(visible);
      truncated ||= visible !== text;
      const links = officeRelationships(entries, path, "notesSlide");
      const notePath = links.values().next().value;
      if (links.size !== 1 || !notePath || seenNotes.has(notePath)) continue;
      seenNotes.add(notePath);
      const noteData = entries.get(notePath);
      if (!noteData) continue;
      const notes = slideText(noteData, true);
      const bounded = sliceUtf8AtByteBudget(
        notes,
        budget.maxSlideTextBytes - Buffer.byteLength(visible),
      );
      if (bounded) speakerNotes.set(slides.length, bounded);
      truncated ||= bounded !== notes;
    }
    return { slides, speakerNotes, truncated };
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
  const parsed = parseSlides(bytes, {
    maxSlides: MAX_PREVIEW_SLIDES,
    maxSlideTextBytes: MAX_PREVIEW_CHUNK_TEXT_BYTES,
  });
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

    parsed = parseSlides(bytes, {
      maxSlides: input.budget.maxSlides,
      maxSlideTextBytes: input.budget.maxSlideTextBytes,
    });
    if (parsed === undefined) return;
  }

  const renderCap = input.budget.maxRenderBytes;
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
      payload: { kind: "slides", slideText, ...(speakerNotes ? { speakerNotes } : {}) },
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
