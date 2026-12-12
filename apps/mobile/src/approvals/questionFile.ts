import {
  MAX_HARNESS_QUESTION_IMAGE_BYTES,
  MAX_HARNESS_QUESTION_TEXT_BYTES,
  type HarnessQuestionFile,
} from "@octant/contracts";
import { MOBILE_COPY } from "../copy";
import { defaultAttachmentName, readUriBytes } from "../inbox/thread/imageBytes";

export interface QuestionFileContext {
  readonly threadId: string;
  readonly requestId: string;
  readonly imageMediaTypes?: ReadonlyArray<string> | undefined;
  readonly kinds: ReadonlyArray<"image" | "text">;
}

export interface QuestionFileDraft {
  readonly file: HarnessQuestionFile;
  readonly excerpt?: string;
}

export type QuestionFileSource = "file" | "library" | "paste";

export function acceptsQuestionFile(context: QuestionFileContext, mediaType: string): boolean {
  return (
    (context.kinds.includes("image") &&
      (context.imageMediaTypes === undefined || context.imageMediaTypes.includes(mediaType)) &&
      /^image\/(png|jpeg|gif|webp)$/.test(mediaType)) ||
    (context.kinds.includes("text") &&
      /^(text\/[^/]+|application\/(json|xml|octet-stream))$/.test(mediaType))
  );
}

/** Read a local copy only after a tap. The file travels with the answer, never via the composer. */
export async function pickQuestionFile(
  context: QuestionFileContext,
  questionId: string,
  source: QuestionFileSource,
): Promise<QuestionFileDraft | string | undefined> {
  const { pickAttachment, pasteClipboardImage, discardPickedCopy } =
    await import("../inbox/thread/pickAttachment");
  const { encodeBase64Bytes } = await import("../surfaces/filePreviewCache");
  let bytes: Uint8Array;
  let mediaType: string;
  let displayName: string;
  if (source === "paste") {
    const image = await pasteClipboardImage();
    if (image.status === "empty") return MOBILE_COPY.attachClipboardEmpty;
    ({ bytes, mediaType, displayName } = image);
  } else {
    const picked = await pickAttachment(source, ["*/*"]);
    if (picked.status === "canceled") return undefined;
    if (picked.status === "denied") return MOBILE_COPY.attachLibraryDenied;
    if (picked.status === "unsupported") return MOBILE_COPY.questionFileType;
    try {
      mediaType = picked.mediaType;
      if (!acceptsQuestionFile(context, mediaType)) return MOBILE_COPY.questionFileType;
      displayName = picked.fileName ?? defaultAttachmentName(mediaType, questionId);
      const copy = await readUriBytes(picked.uri);
      if (copy.status !== "ok") return MOBILE_COPY.attachFailed;
      bytes = copy.bytes;
    } finally {
      discardPickedCopy(picked.uri);
    }
  }
  if (!acceptsQuestionFile(context, mediaType)) return MOBILE_COPY.questionFileType;
  const image = mediaType.startsWith("image/");
  const limit = image ? MAX_HARNESS_QUESTION_IMAGE_BYTES : MAX_HARNESS_QUESTION_TEXT_BYTES;
  if (bytes.byteLength === 0) return MOBILE_COPY.attachFailed;
  if (bytes.byteLength > limit) return MOBILE_COPY.questionFileSize(image ? "1.5 MB" : "32 KiB");
  let excerpt: string | undefined;
  if (!image) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (text.includes("\u0000")) return MOBILE_COPY.questionFileType;
      excerpt = text.slice(0, 160);
    } catch {
      return MOBILE_COPY.questionFileType;
    }
  }
  return {
    file: {
      threadId: context.threadId,
      requestId: context.requestId,
      questionId,
      displayName: displayName.split(/[\\/]/).at(-1) || MOBILE_COPY.attachUnnamed,
      mediaType,
      data: encodeBase64Bytes(bytes),
    },
    ...(excerpt === undefined ? {} : { excerpt }),
  };
}
