import type { ThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE, THREAD_HEADERS } from "@octant/contracts/thread-protocol";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/** `small` is drawn in a transcript; `large` is what opens when it is tapped. */
export type MobileAttachmentPictureSize = "small" | "large";

/**
 * The most a picture weighs. The computer makes a `large` one at most 1,600
 * pixels on its long edge; a screenshot with transparency at that size stays
 * under this as a PNG, and a longer answer is not one of its pictures.
 */
const MAX_ATTACHMENT_PICTURE_BYTES = 6 * 1024 * 1024;

const PICTURE_MEDIA_TYPES = ["image/jpeg", "image/png"] as const;

/** An attachment of a thread, named the way its mode's route asks for it. */
export interface MobileAttachmentPictureTarget {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly attachmentId: string;
  /** What the thread recorded for the attachment; Work and Code pin the read by them. */
  readonly mediaType: string;
  readonly byteLength: number;
  readonly digest: string;
}

export type MobileAttachmentPicture =
  | {
      readonly status: "found";
      readonly mediaType: (typeof PICTURE_MEDIA_TYPES)[number];
      readonly bytes: Uint8Array;
    }
  /** The computer makes no picture of this attachment: not an image it reads, or gone. */
  | { readonly status: "none" }
  /** The computer could not be asked just now; the question is still open. */
  | { readonly status: "unavailable" };

/**
 * The computer's smaller picture of an image a thread was sent. The phone
 * never fetches the original to draw it: the computer makes the picture from
 * the attachment's pixels, upright and without the file's metadata, behind
 * the same check that guards the attachment in its mode.
 */
export async function readMobileAttachmentPicture(
  transport: MobileRemoteTransport,
  target: MobileAttachmentPictureTarget,
  size: MobileAttachmentPictureSize,
  signal?: AbortSignal,
): Promise<MobileAttachmentPicture> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "GET",
      ...(target.mode === THREAD_ROUTE.text
        ? {
            // Chat names the thread in a header, as it does for the attachment itself.
            path: `/api/chat/attachments/${encodeURIComponent(target.attachmentId)}/picture`,
            query: `?${new URLSearchParams({ size }).toString()}`,
            headers: { [THREAD_HEADERS.text.threadId]: target.threadId },
          }
        : {
            path: `/api/${target.mode}/attachments/picture`,
            query: `?${new URLSearchParams({
              thread: target.threadId,
              attachment: target.attachmentId,
              mediaType: target.mediaType,
              byteLength: String(target.byteLength),
              digest: target.digest,
              size,
            }).toString()}`,
          }),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch {
    return { status: "unavailable" };
  }
  // 404 is an attachment with no picture; 400 is a reference the computer
  // does not take, which asking again will not change.
  if (response.status === 404 || response.status === 400) return { status: "none" };
  if (!response.ok) return { status: "unavailable" };
  const named = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  const mediaType = PICTURE_MEDIA_TYPES.find((type) => type === named);
  if (mediaType === undefined) return { status: "none" };
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    return { status: "unavailable" };
  }
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_PICTURE_BYTES) {
    return { status: "none" };
  }
  return { status: "found", mediaType, bytes };
}
