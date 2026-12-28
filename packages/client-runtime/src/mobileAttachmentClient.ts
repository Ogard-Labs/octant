import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import {
  THREAD_ROUTE,
  THREAD_HEADERS,
  THREAD_HEADERS_BY_ROUTE,
} from "@octant/contracts/thread-protocol";
import {
  ATTACHMENT_MEDIA_TYPE_PATTERN,
  FOLDERLESS_ATTACHMENT_MEDIA_TYPES,
  FolderlessAttachment,
  CHECKOUT_ATTACHMENT_MEDIA_TYPES,
  CheckoutAttachmentReference,
  MAX_CHECKOUT_ATTACHMENT_BYTES,
  MAX_FOLDER_ATTACHMENT_BYTES,
  FOLDER_ATTACHMENT_MEDIA_TYPES,
  FolderAttachmentReference,
  decodeHostAnswer,
  type ProviderInputModality,
} from "@octant/contracts";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";
import type { MobileModelOption } from "./mobileProviderClient";

/**
 * The largest attachment the host's listener takes from a paired device, in
 * every mode. It holds the whole body to check the device's proof, so a phone
 * upload is bounded by the Work and Code limit even where Chat at the host
 * takes larger files.
 */
export const MOBILE_ATTACHMENT_MAX_BYTES = Math.min(
  MAX_FOLDER_ATTACHMENT_BYTES,
  MAX_CHECKOUT_ATTACHMENT_BYTES,
);

export type MobileAttachmentMode = ThreadRoute;
export type MobileAttachmentSource = "camera" | "library" | "file";

export interface MobileAttachmentOffer {
  /** Where the phone may take an attachment from: empty when nothing is offered. */
  readonly sources: ReadonlyArray<MobileAttachmentSource>;
  /** The media types the document picker may return. */
  readonly mediaTypes: ReadonlyArray<string>;
}

const MODE_MEDIA_TYPES: Readonly<Record<MobileAttachmentMode, ReadonlyArray<string>>> = {
  [THREAD_ROUTE.text]: FOLDERLESS_ATTACHMENT_MEDIA_TYPES,
  [THREAD_ROUTE.folder]: FOLDER_ATTACHMENT_MEDIA_TYPES,
  [THREAD_ROUTE.checkout]: CHECKOUT_ATTACHMENT_MEDIA_TYPES,
};

function attachmentModality(mediaType: string): ProviderInputModality {
  return mediaType.startsWith("image/") ? "image" : "document";
}

/**
 * What a phone may attach to a thread: the media its mode's route takes that
 * the thread's model also takes as a native attachment. A model the host does
 * not list as ready, or whose provider takes no native attachments, is offered
 * nothing, so the phone never uploads a file the turn would refuse.
 */
export function mobileAttachmentOffer(
  mode: MobileAttachmentMode,
  model: MobileModelOption | undefined,
): MobileAttachmentOffer {
  const modalities = model?.attachmentModalities ?? [];
  const mediaTypes = MODE_MEDIA_TYPES[mode].filter((mediaType) =>
    modalities.includes(attachmentModality(mediaType)),
  );
  const images = mediaTypes.some((mediaType) => mediaType.startsWith("image/"));
  // Every mode takes a file of any type: in Work and Code the agent opens one
  // its model cannot read natively by path, and Chat gives the model a text
  // file as text, so the file picker offers every file.
  const anyFile = model !== undefined;
  return {
    sources: [
      ...(images ? (["camera", "library"] as const) : []),
      ...(mediaTypes.length > 0 || anyFile ? (["file"] as const) : []),
    ],
    mediaTypes: anyFile ? ["*/*"] : mediaTypes,
  };
}

/**
 * What a mode takes from any model, for a computer whose models have not been
 * read: a file that waits is checked by the computer when it goes up.
 */
export function mobileModeAttachmentOffer(mode: MobileAttachmentMode): MobileAttachmentOffer {
  const images = MODE_MEDIA_TYPES[mode].some((mediaType) => mediaType.startsWith("image/"));
  return {
    sources: [...(images ? (["camera", "library"] as const) : []), "file"],
    mediaTypes: ["*/*"],
  };
}

export interface MobileAttachmentUpload {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly attachmentId: string;
  readonly displayName: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

/**
 * Refuses, before anything is sent, an attachment the mode's route would
 * refuse: an empty or oversized file, or one with no `type/subtype` media type.
 */
export function refuseUnsendableAttachment(
  mode: MobileAttachmentMode,
  upload: Pick<MobileAttachmentUpload, "mediaType" | "bytes">,
): void {
  if (!ATTACHMENT_MEDIA_TYPE_PATTERN.test(upload.mediaType)) {
    throw new MobileInboxFailure("rejected", "This thread cannot take that kind of file.");
  }
  if (upload.bytes.byteLength === 0) {
    throw new MobileInboxFailure("rejected", "The file is empty.");
  }
  if (upload.bytes.byteLength > MOBILE_ATTACHMENT_MAX_BYTES) {
    throw new MobileInboxFailure("rejected", "The file is larger than 10 MB.");
  }
}

async function putThreadAttachment<T>(
  mode: FolderBoundRoute,
  upload: MobileAttachmentUpload,
  decode: (value: unknown) => T,
): Promise<T> {
  refuseUnsendableAttachment(mode, upload);
  const response = await upload.transport.authenticatedFetch({
    method: "PUT",
    path: `/api/${mode}/attachments`,
    contentType: upload.mediaType,
    headers: {
      [THREAD_HEADERS_BY_ROUTE[mode].threadId]: upload.threadId,
      [THREAD_HEADERS_BY_ROUTE[mode].attachmentId]: upload.attachmentId,
      [THREAD_HEADERS_BY_ROUTE[mode].displayName]: encodeURIComponent(upload.displayName),
    },
    body: upload.bytes,
  });
  return answeredAttachment(response, decode);
}

async function answeredAttachment<T>(
  response: Response,
  decode: (value: unknown) => T,
): Promise<T> {
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 || response.status === 413 || response.status === 415
        ? "rejected"
        : "unavailable",
      response.status === 415
        ? "The host could not read the image, so it was not attached."
        : "Could not upload the attachment to the host.",
    );
  }
  try {
    return decode(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      "Attachment upload returned an invalid response from the host.",
    );
  }
}

/**
 * Upload a Chat attachment of any type to its thread. Chat keeps the
 * attachment as thread content once the host accepts it.
 */
export async function uploadMobileFolderlessAttachment(
  upload: MobileAttachmentUpload,
): Promise<FolderlessAttachment> {
  refuseUnsendableAttachment(THREAD_ROUTE.text, upload);
  const response = await upload.transport.authenticatedFetch({
    method: "POST",
    path: "/api/chat/attachments",
    body: upload.bytes,
    contentType: upload.mediaType,
    headers: {
      [THREAD_HEADERS.text.threadId]: upload.threadId,
      [THREAD_HEADERS.text.attachmentId]: upload.attachmentId,
      [THREAD_HEADERS.text.displayName]: encodeURIComponent(upload.displayName),
    },
  });
  return answeredAttachment(response, decodeHostAnswer(FolderlessAttachment));
}

/** Stage an image for a folder thread's next turn, under that thread's authority. */
export function uploadMobileFolderAttachment(
  upload: MobileAttachmentUpload,
): Promise<FolderAttachmentReference> {
  return putThreadAttachment(
    THREAD_ROUTE.folder,
    upload,
    decodeHostAnswer(FolderAttachmentReference),
  );
}

/** Stage an image for a checkout thread's next turn, under that thread's authority. */
export function uploadMobileCheckoutAttachment(
  upload: MobileAttachmentUpload,
): Promise<CheckoutAttachmentReference> {
  return putThreadAttachment(
    THREAD_ROUTE.checkout,
    upload,
    decodeHostAnswer(CheckoutAttachmentReference),
  );
}

export type MobileAttachmentHold =
  | { readonly status: "held" }
  | { readonly status: "refused"; readonly message: string }
  /** It answered without saying that it holds the file, as an older one does a repeat. */
  | { readonly status: "unclear" }
  | { readonly status: "unreachable" };

/**
 * Puts a file on the computer under an id chosen before the first attempt, so
 * it may be asked again after a lost answer. Whether an unclear answer matters
 * is for the message that names the file to find out.
 */
export async function holdMobileThreadAttachment(
  mode: MobileAttachmentMode,
  upload: MobileAttachmentUpload,
): Promise<MobileAttachmentHold> {
  let answered = false;
  const transport: MobileRemoteTransport = {
    hostId: upload.transport.hostId,
    authenticatedFetch: async (request) => {
      const response = await upload.transport.authenticatedFetch(request);
      answered = true;
      return response;
    },
  };
  try {
    if (mode === THREAD_ROUTE.text)
      await uploadMobileFolderlessAttachment({ ...upload, transport });
    else await putThreadAttachment(mode, { ...upload, transport }, () => undefined);
    return { status: "held" };
  } catch (cause) {
    if (cause instanceof MobileInboxFailure && cause.category === "rejected")
      return { status: "refused", message: cause.message };
    return { status: answered ? "unclear" : "unreachable" };
  }
}
