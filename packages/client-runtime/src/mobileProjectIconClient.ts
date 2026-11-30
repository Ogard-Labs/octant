import type { MobileRemoteTransport } from "./mobileInboxClient";

/** The host reads no icon larger than this, so a larger answer is not one. */
const MAX_PROJECT_ICON_BYTES = 262_144;

const ICON_MEDIA_TYPES = ["image/png", "image/x-icon", "image/svg+xml"] as const;
export type MobileProjectIconMediaType = (typeof ICON_MEDIA_TYPES)[number];

export type MobileProjectIcon =
  | {
      readonly status: "found";
      readonly mediaType: MobileProjectIconMediaType;
      readonly bytes: Uint8Array;
    }
  /** The Project has no icon: the ordinary case, and worth remembering. */
  | { readonly status: "none" }
  /** The computer could not be asked just now; the question is still open. */
  | { readonly status: "unavailable" };

/**
 * A Project's own icon as its computer finds it in the Project's folder
 * (`GET /api/projects/:id/icon`, the read a window's sidebar makes). The
 * caller decides which types it can draw; nothing here interprets the bytes.
 */
export async function readMobileProjectIcon(
  transport: MobileRemoteTransport,
  projectId: string,
  signal?: AbortSignal,
): Promise<MobileProjectIcon> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "GET",
      path: `/api/projects/${encodeURIComponent(projectId)}/icon`,
      ...(signal === undefined ? {} : { signal }),
    });
  } catch {
    return { status: "unavailable" };
  }
  if (response.status === 404) return { status: "none" };
  if (!response.ok) return { status: "unavailable" };
  const named = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  const mediaType = ICON_MEDIA_TYPES.find((type) => type === named);
  if (mediaType === undefined) return { status: "none" };
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    return { status: "unavailable" };
  }
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PROJECT_ICON_BYTES) {
    return { status: "none" };
  }
  return { status: "found", mediaType, bytes };
}
