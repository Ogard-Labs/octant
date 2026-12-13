import {
  MAX_HARNESS_QUESTION_FILES,
  MAX_HARNESS_QUESTION_IMAGE_BYTES,
  MAX_HARNESS_QUESTION_TEXT_BYTES,
  MAX_PROVIDER_TOOL_IMAGE_BASE64_LENGTH,
  type HarnessQuestionFile,
  type HarnessQuestionFileReceipt,
  type ProviderToolAnswer,
  type ProviderToolImage,
  type QuestionnaireResponse,
} from "@octant/contracts";
import { attachedFileText } from "../attachments/attachedFiles";
import { removeImageMetadata } from "../attachments/imageMetadataRemoval";
import { sanitizeManagedAttachmentDisplayName } from "../attachments/managedAttachmentStore";
import { redactHostSecrets } from "../process/secretRedaction";

export interface PreparedQuestionFiles {
  readonly receipts: readonly HarnessQuestionFileReceipt[];
  readonly images: readonly ProviderToolImage[];
  readonly texts: NonNullable<ProviderToolAnswer["questionFiles"]>;
}

/** Verify the entire submission before settling the wait. Nothing is staged on disk. */
export function prepareQuestionFiles(
  files: readonly HarnessQuestionFile[],
  scope: {
    readonly threadId: string;
    readonly requestId: string;
    readonly response: QuestionnaireResponse;
    readonly readsImages: () => boolean;
    readonly imageMediaTypes?: readonly string[] | undefined;
    readonly uuid: () => string;
  },
): PreparedQuestionFiles | undefined {
  if (!files.length || files.length > MAX_HARNESS_QUESTION_FILES) return undefined;
  const receipts: HarnessQuestionFileReceipt[] = [];
  const images: ProviderToolImage[] = [];
  const texts: { attachmentId: string; text: string }[] = [];
  for (const file of files) {
    if (
      file.threadId !== scope.threadId ||
      file.requestId !== scope.requestId ||
      !scope.response.answers.some(
        (answer) => answer.questionId === file.questionId && answer.customAnswer !== undefined,
      ) ||
      !file.displayName.trim() ||
      file.displayName === "." ||
      file.displayName === ".." ||
      /[/\\:]/.test(file.displayName) ||
      [...file.displayName].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
      file.data.length > MAX_PROVIDER_TOOL_IMAGE_BASE64_LENGTH
    )
      return undefined;
    const bytes = Buffer.from(file.data, "base64");
    if (!bytes.length || bytes.toString("base64") !== file.data) return undefined;
    const displayName = sanitizeManagedAttachmentDisplayName(
      redactHostSecrets(file.displayName),
      (message) => new Error(message),
    );
    const mediaType = file.mediaType.toLowerCase();
    const attachmentId = scope.uuid();
    const details = { questionId: file.questionId, displayName, mediaType, attachmentId };
    if (
      mediaType === "image/png" ||
      mediaType === "image/jpeg" ||
      mediaType === "image/gif" ||
      mediaType === "image/webp"
    ) {
      if (
        !scope.readsImages() ||
        scope.imageMediaTypes?.includes(mediaType) === false ||
        bytes.length > MAX_HARNESS_QUESTION_IMAGE_BYTES
      )
        return undefined;
      const cleaned = removeImageMetadata(bytes, mediaType, { verifyPng: true });
      if (cleaned.status !== "stripped" || cleaned.bytes.length > MAX_HARNESS_QUESTION_IMAGE_BYTES)
        return undefined;
      images.push({ mimeType: mediaType, data: Buffer.from(cleaned.bytes).toString("base64") });
      receipts.push({ ...details, byteLength: cleaned.bytes.length });
    } else {
      if (
        !/^text\/[a-z0-9.+_-]+$/.test(mediaType) &&
        mediaType !== "application/json" &&
        mediaType !== "application/xml" &&
        mediaType !== "application/octet-stream"
      )
        return undefined;
      if (bytes.length > MAX_HARNESS_QUESTION_TEXT_BYTES) return undefined;
      const text = attachedFileText(bytes);
      if (!text) return undefined;
      const redacted = redactHostSecrets(text);
      if (redacted.length > MAX_HARNESS_QUESTION_TEXT_BYTES) return undefined;
      texts.push({ attachmentId, text: redacted });
      receipts.push({ ...details, byteLength: bytes.length });
    }
  }
  return { receipts, images, texts };
}

/** Only the answer and indexed receipts belong in the recorded tool result. */
export function questionToolResult(answer: unknown, files?: PreparedQuestionFiles) {
  let imageIndex = 0;
  const attachments = files?.receipts.map((receipt) =>
    receipt.mediaType.startsWith("image/") ? { ...receipt, imageIndex: ++imageIndex } : receipt,
  );
  return {
    result: { answer, ...(attachments === undefined ? {} : { attachments }) },
    ...(files?.images.length ? { images: files.images } : {}),
    ...(files?.texts.length ? { questionFiles: files.texts } : {}),
  };
}
