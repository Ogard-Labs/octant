import { OfficePackage } from "../work/workOfficePackage";
import { reviseSlides } from "../work/workOfficeTextRevision";
import { isOfficeXmlText, requireOffice } from "../work/workOfficeXml";
import { decodeEditableSlides } from "../work/workPptxAdapter";
import { reviseSpeakerNotes } from "../work/workSpeakerNotes";
import { DEFAULT_SLIDES_BUDGET, parseSlides } from "./previewSlidesChunker";

// Only the local editor includes these lines. Prefix every paragraph so even
// notes containing "---" or "# Heading" cannot become slide structure.
const notePrefix = "\n> ";
const separator = "\n---\n";

function readSlides(bytes: Uint8Array, maxRenderBytes: number) {
  const file = new OfficePackage(bytes);
  const deck = decodeEditableSlides(file.entries);
  requireOffice(deck !== undefined && isOfficeXmlText(deck));
  // Exclude optional table metadata from the render budget, as the viewer does.
  const parsed = parseSlides(file.entries, { ...DEFAULT_SLIDES_BUDGET, maxRenderBytes: 0 });
  requireOffice(parsed && !parsed.truncated && parsed.structuredBytes <= maxRenderBytes);
  const slides = deck.split(separator);
  requireOffice(slides.length === parsed.slides.length);
  const text = slides
    .map((slide, index) => {
      const notes = parsed.speakerNotes.get(index + 1);
      return notes ? slide + notePrefix + notes.replaceAll("\n", notePrefix) : slide;
    })
    .join(separator);
  return { file, deck, text, notes: parsed.speakerNotes, count: slides.length };
}

export function revisePreviewSlides(source: Uint8Array, maxRenderBytes: number, content?: string) {
  const { file, deck, text: previous, notes, count } = readSlides(source, maxRenderBytes);
  if (content === undefined) {
    reviseSlides(file, deck, true);
    return { bytes: source, text: previous, previous };
  }
  requireOffice(content !== previous && isOfficeXmlText(content));
  const slides = content.split(separator, count + 1);
  requireOffice(slides.length === count);
  let change: { index: number; before: string; after: string } | undefined;
  const projected = slides
    .map((slide, index) => {
      const at = slide.indexOf(notePrefix);
      const before = notes.get(index + 1) ?? "";
      const after = at < 0 ? "" : slide.slice(at + notePrefix.length).replaceAll(notePrefix, "\n");
      if (before !== after) {
        requireOffice(
          !change && Buffer.byteLength(after) <= DEFAULT_SLIDES_BUDGET.maxSlideTextBytes,
        );
        change = { index, before, after };
      }
      return at < 0 ? slide : slide.slice(0, at);
    })
    .join(separator);
  const paths = reviseSlides(file, projected, change !== undefined);
  if (change) {
    const slide = paths[change.index];
    requireOffice(slide && projected === deck);
    reviseSpeakerNotes(file, slide, change.before, change.after);
  }
  const bytes = file.save();
  const reopened = readSlides(bytes, maxRenderBytes);
  requireOffice(reopened.text === content);
  reviseSlides(reopened.file, reopened.deck, true);
  return { bytes, text: content, previous };
}
