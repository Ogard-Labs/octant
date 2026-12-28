import { isNativeImageAttachment } from "@octant/contracts";
import {
  PERSONAL_MOVE_CONTENT_BYTES,
  type MovedAttachment,
} from "@octant/contracts/thread-move-requests";
import { portableText } from "./movePreflight";
import { isBootstrapSensitiveIgnoredPath } from "@octant/domain/repository-bootstrap-policy";
import { removeImageMetadata } from "../attachments/imageMetadataRemoval";
import {
  MAX_FOLDERLESS_ATTACHMENT_BYTES,
  sanitizeFolderlessAttachmentDisplayName,
} from "../folderless/folderlessAttachmentStore";
export function attachmentBytes(file: MovedAttachment) {
  return "text" in file ? Buffer.from(file.text) : Buffer.from(file.imageBase64, "base64");
}

export function transferableAttachment(file: MovedAttachment) {
  const { name, mediaType } = file;
  if (
    !portableText(name) ||
    isBootstrapSensitiveIgnoredPath(name) ||
    sanitizeFolderlessAttachmentDisplayName(name) !== name
  )
    return false;
  if ("imageBase64" in file) {
    if (file.imageBase64.length > 4 * Math.ceil(MAX_FOLDERLESS_ATTACHMENT_BYTES / 3)) return false;
    const bytes = attachmentBytes(file);
    if (
      bytes.length > MAX_FOLDERLESS_ATTACHMENT_BYTES ||
      bytes.toString("base64") !== file.imageBase64
    )
      return false;
    // A peer can prepare only a copy that already passed the same metadata policy.
    const clean = removeImageMetadata(bytes, mediaType, { verifyPng: true });
    return clean.status === "stripped" && bytes.equals(clean.bytes);
  }
  const { text } = file;
  return (
    (mediaType.startsWith("text/") ||
      mediaType === "application/json" ||
      mediaType === "application/xml" ||
      mediaType === "application/yaml") &&
    !text.includes("\0") &&
    Buffer.byteLength(text) <= MAX_FOLDERLESS_ATTACHMENT_BYTES &&
    Buffer.from(text).toString("utf8") === text &&
    portableText(text)
  );
}

type Metadata = { readonly displayName: string; readonly mediaType: string };

export async function moveAttachments<Ref>(
  turns: ReadonlyArray<ReadonlyArray<Ref> | undefined>,
  identity: (ref: Ref) => string,
  read: (ref: Ref) => Promise<{ readonly metadata: Metadata; readonly bytes: Uint8Array }>,
  previous: ReadonlyArray<MovedAttachment> = [],
) {
  const attachments = [...previous];
  const indexes = new Map<string, number>();
  const byTurn = new Map<number, ReadonlyArray<number>>();
  let remaining = PERSONAL_MOVE_CONTENT_BYTES;
  try {
    for (const [index, refs] of turns.entries()) {
      if (!refs?.length) continue;
      const selected: number[] = [];
      for (const ref of refs) {
        const id = identity(ref);
        const prior = indexes.get(id);
        if (prior !== undefined) {
          selected.push(prior);
          continue;
        }
        const {
          metadata: { displayName: name, mediaType },
          bytes,
        } = await read(ref);
        remaining -= bytes.byteLength;
        if (remaining < 0)
          return {
            error: "The attachments exceed the 64 MiB move limit. This thread stays here.",
          } as const;
        let file: MovedAttachment;
        if (isNativeImageAttachment(mediaType)) {
          const image = removeImageMetadata(bytes, mediaType, { verifyPng: true });
          if (image.status !== "stripped")
            return {
              error:
                "An image could not be verified and cleaned of camera metadata. This thread stays here.",
            } as const;
          file = { name, mediaType, imageBase64: Buffer.from(image.bytes).toString("base64") };
        } else {
          const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
          file = { name, mediaType, text };
          if (!transferableAttachment(file))
            return {
              error:
                "Only ordinary UTF-8 text and supported images can move. Check for sensitive text and private paths. This thread stays here.",
            } as const;
        }
        selected.push(attachments.length);
        indexes.set(id, attachments.length);
        attachments.push(file);
      }
      byTurn.set(index, selected);
    }
  } catch {
    return {
      error:
        "An attachment is unavailable or cannot be read as UTF-8 text or a supported image. This thread stays here.",
    } as const;
  }
  return {
    content: attachments.length ? { attachments } : {},
    forTurn(index: number) {
      const attachmentIndexes = byTurn.get(index);
      return attachmentIndexes ? { attachmentIndexes } : {};
    },
  };
}
