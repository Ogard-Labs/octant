import { OfficePackage } from "../folder/workOfficePackage";
import { localSlides } from "../folder/workOfficeTextRevision";
import { isOfficeXmlText, requireOffice } from "../folder/workOfficeXml";
import { reviseSpeakerNotes } from "../folder/workSpeakerNotes";
import { DEFAULT_SLIDES_BUDGET, parseSlides } from "./previewSlidesChunker";

// Only the local editor includes these lines. Prefix every paragraph so even
// notes containing "---" or "# Heading" cannot become slide structure.
const notePrefix = "\n> ";
const separator = "\n---\n";

function reviewText(
  slides: ReturnType<typeof localSlides>,
  notesBySlide: ReadonlyMap<number, string>,
) {
  return slides
    .map((slide, index) => {
      const notes = notesBySlide.get(index + 1);
      return notes ? slide.text + notePrefix + notes.replaceAll("\n", notePrefix) : slide.text;
    })
    .join(separator);
}

function readSlides(bytes: Uint8Array, maxRenderBytes: number) {
  const file = new OfficePackage(bytes);
  const parsed = parseSlides(file.entries, { ...DEFAULT_SLIDES_BUDGET, maxRenderBytes });
  requireOffice(parsed && !parsed.truncated && parsed.textBytes <= maxRenderBytes);
  const slides = localSlides(file, parsed);
  requireOffice(slides.length === parsed.slides.length);
  const text = reviewText(slides, parsed.speakerNotes);
  requireOffice(isOfficeXmlText(text));
  return { file, slides, text, parsed };
}

export function revisePreviewSlides(source: Uint8Array, maxRenderBytes: number, content?: string) {
  const { file, slides, text: previous, parsed } = readSlides(source, maxRenderBytes);
  if (content === undefined) return { bytes: source, text: previous, previous };
  requireOffice(content !== previous && isOfficeXmlText(content));
  const proposed = content.split(separator, slides.length + 1);
  requireOffice(proposed.length === slides.length);
  let changed: "placeholder" | "box" | "cell" | "notes" | undefined;
  for (const [index, slide] of slides.entries()) {
    const next = proposed[index];
    requireOffice(next !== undefined);
    const at = next.indexOf(notePrefix);
    const text = at < 0 ? next : next.slice(0, at);
    const before = parsed.speakerNotes.get(index + 1) ?? "";
    const after = at < 0 ? "" : next.slice(at + notePrefix.length).replaceAll(notePrefix, "\n");
    if (text !== slide.text) {
      requireOffice(!changed && before === after);
      changed = slide.revise(text);
    } else if (before !== after) {
      requireOffice(
        !changed && Buffer.byteLength(after) <= DEFAULT_SLIDES_BUDGET.maxSlideTextBytes,
      );
      reviseSpeakerNotes(file, slide.name, before, after);
      changed = "notes";
    }
  }
  requireOffice(changed);
  const bytes = file.save();
  const reopened = readSlides(bytes, maxRenderBytes);
  // Growing notes or a title may displace optional grids. Compare the same
  // fields again, but a changed cell must still have a visible range.
  if (reopened.text !== content) {
    requireOffice(
      changed !== "cell" &&
        reviewText(localSlides(reopened.file, parsed), reopened.parsed.speakerNotes) === content,
    );
  }
  return { bytes, text: reopened.text, previous };
}
