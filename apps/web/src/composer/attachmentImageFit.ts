import { MAX_TURN_ATTACHMENT_TOTAL_BYTES } from "@octant/contracts";
import { attachmentMediaType } from "./attachmentMediaType";

/**
 * The longest edge an attached image is sent at. The models scale a larger
 * picture down themselves, so the extra pixels only cost: a 1.5 MB screenshot
 * is repeated back by Codex and Pi in 2 MB lines and kept in the session, and
 * Anthropic refuses an image past 2000 px once a request holds more than
 * twenty, which a thread that takes several screenshots a message reaches.
 */
export const ATTACHMENT_IMAGE_MAX_EDGE = 2000;

/** A still picture a browser can decode and encode again. A GIF may move, so it goes as it is. */
const SCALED_MEDIA_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp"]);

/** The size a picture is sent at, or undefined when it already fits. */
export function fittedImageSize(size: {
  readonly width: number;
  readonly height: number;
}): { readonly width: number; readonly height: number } | undefined {
  const longest = Math.max(size.width, size.height);
  if (!(longest > ATTACHMENT_IMAGE_MAX_EDGE)) return undefined;
  const scale = ATTACHMENT_IMAGE_MAX_EDGE / longest;
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

async function encodeScaled(
  bitmap: ImageBitmap,
  size: { readonly width: number; readonly height: number },
  mediaType: string,
): Promise<Blob | undefined> {
  if (typeof OffscreenCanvas === "function") {
    const canvas = new OffscreenCanvas(size.width, size.height);
    const context = canvas.getContext("2d");
    if (context === null) return undefined;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    return canvas.convertToBlob({ type: mediaType, quality: 0.9 });
  }
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (context === null) return undefined;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob ?? undefined), mediaType, 0.9),
  );
}

/**
 * The file a composer sends for an attached one: a PNG, JPEG or WebP whose
 * longest edge passes {@link ATTACHMENT_IMAGE_MAX_EDGE}, scaled down to it in
 * its own format, and any other file as it is. A picture the browser cannot
 * decode or encode also goes as it is, so attaching never fails here; the
 * host's own checks still apply to what is sent.
 */
export async function fitAttachmentImage(file: File): Promise<File> {
  const mediaType = attachmentMediaType(file);
  if (
    !SCALED_MEDIA_TYPES.has(mediaType) ||
    typeof createImageBitmap !== "function" ||
    // Decoding a huge source can exhaust the window before it is scaled.
    file.size > MAX_TURN_ATTACHMENT_TOTAL_BYTES
  ) {
    return file;
  }
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file);
    const size = fittedImageSize(bitmap);
    if (size === undefined) return file;
    const blob = await encodeScaled(bitmap, size, mediaType);
    // A browser that cannot encode the format answers with another one; the
    // name would then promise a type the bytes are not.
    if (blob === undefined || blob.size === 0 || blob.type !== mediaType) return file;
    return new File([blob], file.name, { type: mediaType, lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}

/** Said when a message already carries as many attachments as it may. */
export function attachmentCountRefusal(limit: number): string {
  return `A message carries at most ${limit} attachments. Send the rest in a follow-up message.`;
}

/**
 * Said when one more file would take a message's attachments past
 * `MAX_TURN_ATTACHMENT_TOTAL_BYTES` together, or undefined when it fits.
 */
export function attachmentTotalRefusal(
  heldBytes: number,
  file: { readonly name: string; readonly size: number },
): string | undefined {
  if (heldBytes + file.size <= MAX_TURN_ATTACHMENT_TOTAL_BYTES) return undefined;
  const megabytes = Math.round(MAX_TURN_ATTACHMENT_TOTAL_BYTES / 1_048_576);
  return `${file.name || "The file"} would take this message past ${megabytes} MB of attachments. Send it in a follow-up message.`;
}
