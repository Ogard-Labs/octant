import { validateWorkInputBudget } from "./workBudget";
import { WorkAdapterUnsupportedInputError, type WorkFormatAdapter } from "./workFormatAdapter";
import { OfficePackage } from "./workOfficePackage";
import { reviseWord, reviseSlides } from "./workOfficeTextRevision";
import { reviseWorkbook } from "./workOfficeWorkbookRevision";
import { isOfficeXmlText, requireOffice } from "./workOfficeXml";

/** Match the complete text to the original structure, even when only opening
 * an ordinary file for editing. Never rebuild from a preview or fall back to
 * the plain package encoder. */
export function reviseOfficeStructure(
  adapter: WorkFormatAdapter,
  source: Uint8Array,
  content?: string,
): { readonly bytes: Uint8Array; readonly text: string; readonly previous: string } {
  try {
    const file = new OfficePackage(source);
    const previous = adapter.decode(source);
    requireOffice(
      previous !== undefined && isOfficeXmlText(previous) && !validateWorkInputBudget(previous),
    );
    const text = content ?? previous;
    requireOffice(isOfficeXmlText(text));
    let expected = text;
    switch (adapter.format) {
      case "docx":
        reviseWord(file, text);
        break;
      case "pptx":
        reviseSlides(file, text);
        break;
      case "xlsx":
        expected = reviseWorkbook(file, previous, text);
        break;
      default:
        throw new WorkAdapterUnsupportedInputError("Unknown Office format");
    }
    if (content === undefined) return { bytes: source, text: previous, previous };
    requireOffice(text !== previous);
    const bytes = file.save();
    requireOffice(adapter.decode(bytes) === expected);
    return { bytes, text: expected, previous };
  } catch {
    throw new WorkAdapterUnsupportedInputError("Cannot preserve Office structure");
  }
}
