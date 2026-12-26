import { OfficePackage } from "../work/workOfficePackage";
import { localSlides } from "../work/workOfficeTextRevision";
import { isOfficeXmlText, requireOffice } from "../work/workOfficeXml";
import { reviseSpeakerNotes } from "../work/workSpeakerNotes";
import { DEFAULT_SLIDES_BUDGET, parseSlides } from "./previewSlidesChunker";

// Only the local editor includes these lines. Prefix every paragraph so even
// notes containing "---" or "# Heading" cannot become slide structure.
const notePrefix = "\n> ";
const separator = "\n---\n";

function readSlides(bytes: Uint8Array, maxRenderBytes: number) {
  const file = new OfficePackage(bytes);
  // Exclude optional table metadata from the render budget, as the viewer does.
  const parsed = parseSlides(file.entries, { ...DEFAULT_SLIDES_BUDGET, maxRenderBytes: 0 });
  requireOffice(parsed && !parsed.truncated && parsed.structuredBytes <= maxRenderBytes);
  const slides = localSlides(file);
  requireOffice(slides.length === parsed.slides.length);
  const text = slides
    .map((slide, index) => {
      const notes = parsed.speakerNotes.get(index + 1);
      return notes ? slide.text + notePrefix + notes.replaceAll("\n", notePrefix) : slide.text;
    })
    .join(separator);
  requireOffice(isOfficeXmlText(text));
  return { file, slides, text, notes: parsed.speakerNotes };
}

export function revisePreviewSlides(source: Uint8Array, maxRenderBytes: number, content?: string) {
  const { file, slides, text: previous, notes } = readSlides(source, maxRenderBytes);
  if (content === undefined) return { bytes: source, text: previous, previous };
  requireOffice(content !== previous && isOfficeXmlText(content));
  const proposed = content.split(separator, slides.length + 1);
  requireOffice(proposed.length === slides.length);
  let changed = false;
  for (const [index, slide] of slides.entries()) {
    const next = proposed[index];
    requireOffice(next !== undefined);
    const at = next.indexOf(notePrefix);
    const text = at < 0 ? next : next.slice(0, at);
    const before = notes.get(index + 1) ?? "";
    const after = at < 0 ? "" : next.slice(at + notePrefix.length).replaceAll(notePrefix, "\n");
    if (text !== slide.text) {
      requireOffice(!changed && before === after);
      slide.revise(text);
      changed = true;
    } else if (before !== after) {
      requireOffice(
        !changed && Buffer.byteLength(after) <= DEFAULT_SLIDES_BUDGET.maxSlideTextBytes,
      );
      reviseSpeakerNotes(file, slide.name, before, after);
      changed = true;
    }
  }
  requireOffice(changed);
  const bytes = file.save();
  const reopened = readSlides(bytes, maxRenderBytes);
  requireOffice(reopened.text === content);
  return { bytes, text: content, previous };
}
