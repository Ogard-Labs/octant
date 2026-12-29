import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  listMobileThreadDirectory,
  loadMobileCodeFilePreview,
  loadMobileWorkFilePreview,
  type MobileBrowserDownloadEntry,
  type MobileFilePreviewRead,
  type MobileMentionFileScope,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { BROWSER_DOWNLOAD_FOLDER } from "@octant/contracts";
import { safeBrowserDownloadName } from "@octant/domain";
import { MOBILE_COPY } from "../copy";

type Receipt = Extract<MobileBrowserDownloadEntry, { readonly kind: "saved" }>;

/** Never use a selected root, a path outside Downloads or an active document as a preview. */
export function canPreviewDownload(
  entry: MobileBrowserDownloadEntry,
  scope: MobileMentionFileScope,
): entry is Receipt {
  if (
    entry.kind !== "saved" ||
    entry.destination !== undefined ||
    entry.threadId !== scope.threadId ||
    entry.sizeBytes === 0
  )
    return false;
  const name = safeBrowserDownloadName(entry.path);
  if (entry.path !== `${BROWSER_DOWNLOAD_FOLDER}/${name}`) return false;
  const extension = name.split(".").at(-1)?.toLowerCase();
  switch (entry.mediaType) {
    case "text/plain":
    case "text/csv":
    case "text/markdown":
    case "application/json":
      return /\.(?:txt|log|md|markdown|csv|tsv|json)$/iu.test(name);
    case "image/png":
      return extension === "png";
    case "image/jpeg":
      return extension === "jpeg" || extension === "jpg";
    case "image/webp":
      return extension === "webp";
    case "image/gif":
      return extension === "gif";
    case "application/pdf":
      return scope.mode === THREAD_ROUTE.folder && extension === "pdf";
    default:
      return false;
  }
}

/** A receipt doesn't grant file access. Re-resolve it against the thread's Files listing,
 * then pin the existing preview read to its original size and digest. */
export async function readDownloadPreview(
  transport: MobileRemoteTransport,
  scope: MobileMentionFileScope,
  entry: MobileBrowserDownloadEntry,
  signal: AbortSignal,
): Promise<MobileFilePreviewRead> {
  const unavailable = {
    status: "unavailable",
    message: MOBILE_COPY.filePreviewUnavailable,
  } as const;
  if (signal.aborted || !canPreviewDownload(entry, scope)) return unavailable;
  const listing = await listMobileThreadDirectory({
    transport,
    scope,
    directory: BROWSER_DOWNLOAD_FOLDER,
    signal,
  });
  if (listing.status !== "ready") return listing;
  const file = listing.files.find((item) => item.kind === "file" && item.path === entry.path);
  if (signal.aborted || !file || file.unavailable || file.byteLength !== entry.sizeBytes)
    return unavailable;
  const options = {
    transport,
    signal,
    path: file.path,
    expectedVersion: { sizeBytes: entry.sizeBytes, sha256: entry.sha256 },
  };
  if (scope.mode === THREAD_ROUTE.checkout) {
    return loadMobileCodeFilePreview({
      ...options,
      threadId: scope.threadId,
      checkoutId: scope.checkoutId,
    });
  }
  if (!file.preview) return unavailable;
  return loadMobileWorkFilePreview({
    ...options,
    projectId: scope.projectId,
    preview: file.preview,
  });
}
