import {
  googleDocs,
  googleSlides,
  object,
  records,
  type GoogleApi,
  type GoogleWriteCheck,
  type JsonObject,
} from "./googleDocumentApi";
import { revision } from "./googleDocumentDrive";
import type { CloudDocumentAccess, CloudDocumentEdit } from "./cloudDocumentTypes";

export type NativeEdit = Exclude<CloudDocumentEdit, { kind: "bytes" }>;
type TextService = "docs" | "slides";

function paragraph(file: JsonObject, anchor = "1") {
  if (!/^[1-9]\d{0,5}$/.test(anchor)) return undefined;
  // Omitting includeTabsContent and tabId addresses only the first tab for both read and write.
  const content = records(object(file.body)?.content);
  const block = content?.filter((element) => element.paragraph !== undefined)[Number(anchor) - 1];
  const elements = records(object(block?.paragraph)?.elements);
  const start = block?.startIndex;
  const end = block?.endIndex;
  if (
    !elements ||
    typeof start !== "number" ||
    !Number.isSafeInteger(start) ||
    start < 1 ||
    typeof end !== "number"
  )
    return undefined;
  let text = "";
  for (const element of elements) {
    const run = object(element.textRun);
    if (
      typeof run?.content !== "string" ||
      Object.keys(run).some((key) => key.startsWith("suggested"))
    )
      return undefined;
    text += run.content;
  }
  if (end !== start + text.length || !text.endsWith("\n") || text.slice(0, -1).includes("\n"))
    return undefined;
  return { content: { kind: "paragraph" as const, anchor, text: text.slice(0, -1) }, start };
}

function shape(file: JsonObject, anchor?: string) {
  const slides = records(file.slides);
  if (!slides) return undefined;
  for (const slide of slides) {
    const elements = records(slide.pageElements ?? []);
    if (!elements) return undefined;
    for (const element of elements) {
      const id = element.objectId;
      const runs = records(object(object(element.shape)?.text)?.textElements);
      if (typeof id !== "string" || !id || !runs || (anchor !== undefined && anchor !== id))
        continue;
      let text = "";
      for (const run of runs) {
        if (run.paragraphMarker) continue;
        const value = object(run.textRun)?.content;
        if (typeof value !== "string") return undefined;
        text += value;
      }
      if (!text.endsWith("\n")) return undefined;
      return { content: { kind: "shape" as const, anchor: id, text: text.slice(0, -1) }, start: 0 };
    }
  }
  return undefined;
}

export async function readText(
  api: GoogleApi,
  access: CloudDocumentAccess,
  service: TextService,
  id: string,
  anchor: string | undefined,
  editing = false,
) {
  const url = new URL((service === "docs" ? googleDocs : googleSlides) + "/" + id);
  // Google indexes writes against the inline view, even when a preview hides suggestions.
  if (editing && service === "docs")
    url.searchParams.set("suggestionsViewMode", "SUGGESTIONS_INLINE");
  url.searchParams.set(
    "fields",
    service === "docs"
      ? "documentId,revisionId,body(content(startIndex,endIndex,paragraph(elements)))"
      : "presentationId,revisionId,slides(pageElements(objectId,shape(text(textElements))))",
  );
  const file = await api.get(access, url);
  if (!file || file[service === "docs" ? "documentId" : "presentationId"] !== id) return undefined;
  const region = service === "docs" ? paragraph(file, anchor) : shape(file, anchor);
  return { region, revisionId: revision(file.revisionId) ? file.revisionId : undefined };
}

type TextRead = NonNullable<Awaited<ReturnType<typeof readText>>>;

export function validText(edit: NativeEdit, create: boolean) {
  // Both editors strip control and private-use characters. Refuse a lossy write.
  if (!edit.text.isWellFormed() || /[\uE000-\uF8FF]/u.test(edit.text)) return false;
  for (const char of edit.text) {
    const code = char.charCodeAt(0);
    if (code < 9 || (code > 11 && code < 32)) return false;
  }
  if (edit.kind === "paragraph")
    return (
      !edit.text.includes("\n") &&
      (create ? edit.anchor === "1" : /^[1-9]\d{0,5}$/.test(edit.anchor))
    );
  return (
    edit.kind === "shape" && (!create || /^[a-zA-Z0-9_][a-zA-Z0-9_:-]{4,49}$/.test(edit.anchor))
  );
}

function newShape(objectId: string) {
  const pageObjectId = objectId === "octant-page-1" ? "octant-page-2" : "octant-page-1";
  return [
    {
      createSlide: { objectId: pageObjectId, slideLayoutReference: { predefinedLayout: "BLANK" } },
    },
    {
      createShape: {
        objectId,
        shapeType: "TEXT_BOX",
        elementProperties: {
          pageObjectId,
          size: { height: { magnitude: 120, unit: "PT" }, width: { magnitude: 480, unit: "PT" } },
          transform: { scaleX: 1, scaleY: 1, translateX: 48, translateY: 48, unit: "PT" },
        },
      },
    },
  ];
}

export async function updateText(
  api: GoogleApi,
  access: CloudDocumentAccess,
  id: string,
  read: TextRead,
  edit: NativeEdit,
  create: boolean,
  check?: GoogleWriteCheck,
) {
  const { region, revisionId } = read;
  if (!revisionId || (!region && !(create && edit.kind === "shape"))) return undefined;
  const requests: JsonObject[] = [];
  if (edit.kind === "paragraph" && region) {
    const startIndex = region.start;
    const endIndex = startIndex + region.content.text.length;
    // Preserve the paragraph's terminating newline. Indices are UTF-16 code units.
    if (startIndex !== endIndex)
      requests.push({ deleteContentRange: { range: { startIndex, endIndex } } });
    if (edit.text)
      requests.push({ insertText: { location: { index: startIndex }, text: edit.text } });
  } else if (edit.kind === "shape") {
    const objectId = edit.anchor;
    if (create) requests.push(...newShape(objectId));
    else if (region?.content.text)
      requests.push({ deleteText: { objectId, textRange: { type: "ALL" } } });
    if (edit.text) requests.push({ insertText: { objectId, insertionIndex: 0, text: edit.text } });
  }
  if (!requests.length) return create ? revisionId : undefined;
  const docs = edit.kind === "paragraph";
  const url = new URL((docs ? googleDocs : googleSlides) + "/" + id + ":batchUpdate");
  const response = await api.post(
    access,
    url,
    {
      requests,
      writeControl: { requiredRevisionId: revisionId },
    },
    check,
  );
  const updated = object(response?.writeControl)?.requiredRevisionId;
  if (
    !response ||
    response[docs ? "documentId" : "presentationId"] !== id ||
    !revision(updated) ||
    updated === revisionId
  )
    return undefined;
  return updated;
}
