import { extname } from "node:path";
import { CLOUD_DOCUMENT_MAX_BYTES } from "@octant/contracts/cloud-documents";
import { looksLikeSecret } from "@octant/domain/secret-shaped-text-policy";
import { storageCopyName } from "@octant/domain/storage";
import { getWorkFormatAdapter } from "../folder/workFormatAdapter";
import "../folder/workFormatAdapters";
import { reviseOfficeStructure } from "../folder/workOfficeRevision";
import { isOfficeXmlText } from "../folder/workOfficeXml";
import { DEFAULT_DOCUMENT_BUDGET, parseDocument } from "../preview/previewDocumentChunker";
import { revisePreviewSlides } from "../preview/previewSlideEditor";
import { sniffPreviewKind } from "../preview/previewSniffer";
import { DEFAULT_WORKBOOK_BUDGET, parseWorkbook } from "../preview/previewWorkbookChunker";
import { isProtectedPathOnServer } from "../process/secretGuard";
import { redactHostSecrets } from "../process/secretRedaction";

const maxCharacters = 512 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function containsSecret(text: string) {
  return looksLikeSecret(text) || redactHostSecrets(text) !== text;
}

function formatOf(name: string) {
  if (
    !storageCopyName(name) ||
    !name.isWellFormed() ||
    isProtectedPathOnServer(name) ||
    containsSecret(name)
  )
    return undefined;
  const extension = extname(name).slice(1).toLowerCase();
  switch (extension) {
    case "txt":
    case "md":
    case "markdown":
      return "text";
    case "docx":
    case "xlsx":
    case "pptx":
      return extension;
    default:
      return undefined;
  }
}

// Use the preview editor's preserving transforms on the supplied bytes. Its
// filesystem entry point and the creation encoders cannot edit a linked file.
function office(format: "docx" | "xlsx" | "pptx", bytes: Uint8Array, text?: string) {
  if (format === "pptx") return revisePreviewSlides(bytes, CLOUD_DOCUMENT_MAX_BYTES, text);
  const adapter = getWorkFormatAdapter(format);
  return adapter && reviseOfficeStructure(adapter, bytes, text);
}

function inspectContent(name: string, bytes: Uint8Array) {
  if (bytes.byteLength > CLOUD_DOCUMENT_MAX_BYTES) return undefined;
  const format = formatOf(name);
  if (!format) return undefined;
  const text = format === "text" ? decoder.decode(bytes) : office(format, bytes)?.text;
  if (text === undefined || text.length > maxCharacters || containsSecret(text)) return undefined;
  if (format === "text") {
    if (!isOfficeXmlText(text)) return undefined;
    const sniffed = sniffPreviewKind(bytes, name, "text/plain", {
      maxByteSize: CLOUD_DOCUMENT_MAX_BYTES,
      maxSniffBytes: 4096,
    });
    if (!sniffed.ok || !["text", "markdown", "table"].includes(sniffed.kind)) return undefined;
  } else if (format === "docx") {
    // The viewer can skip compatibility branches or clip long paragraphs.
    const document = parseDocument(bytes, DEFAULT_DOCUMENT_BUDGET);
    const lines = text.split("\n");
    if (
      !document ||
      document.truncated ||
      document.blocks.length !== lines.length ||
      document.blocks.some((block, index) => block !== lines[index])
    )
      return undefined;
  } else if (format === "xlsx") {
    // Without a selected sheet the editor exposes just the first grid.
    // Never offer a partial workbook as the basis for a unique replacement.
    const workbook = parseWorkbook(bytes, { ...DEFAULT_WORKBOOK_BUDGET, maxWorksheets: 1 });
    if (!workbook || workbook.truncated) return undefined;
  }
  return { format, text } as const;
}

export async function storageText(name: string, bytes: Uint8Array): Promise<string | undefined> {
  try {
    return inspectContent(name, bytes)?.text;
  } catch {
    return undefined;
  }
}

export async function replaceStorageText(
  name: string,
  bytes: Uint8Array,
  before: string,
  after: string,
): Promise<Uint8Array | undefined> {
  try {
    if (
      !before ||
      before === after ||
      before.length > maxCharacters ||
      after.length > maxCharacters ||
      !before.isWellFormed() ||
      !after.isWellFormed()
    )
      return undefined;
    const source = inspectContent(name, bytes);
    if (!source) return undefined;
    const { text, format } = source;
    const at = text.indexOf(before);
    if (at < 0 || text.indexOf(before, at + 1) >= 0) return undefined;
    const next = text.slice(0, at) + after + text.slice(at + before.length);
    if (next.length > maxCharacters) return undefined;
    const result =
      format === "text" ? new TextEncoder().encode(next) : office(format, bytes, next)?.bytes;
    // Reopen under the same admission rules. Even a valid Office patch can
    // clear cached values or displace other editable text from the preview.
    return result && inspectContent(name, result)?.text === next ? result : undefined;
  } catch {
    return undefined;
  }
}
