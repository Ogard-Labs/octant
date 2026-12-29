import type { ThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE, THREAD_HEADERS } from "@octant/contracts/thread-protocol";
import {
  CodeFileOpenResultEnvelope,
  decodeThreadId,
  decodeCodeCheckoutId,
  decodeProjectId,
  ImageGenerationJobsResponse,
  type FolderlessCitedFileResult,
  type CodeCitedFileResult,
  type WorkCitedFileResult,
  MAX_GENERATED_IMAGE_BYTES,
  THREAD_IMAGE_CHUNK_BYTES,
  decodeHostAnswer,
  type ImageJob,
  type ImageJobThreadKind,
} from "@octant/contracts";
import {
  PreviewChunksReply,
  PreviewOutcome,
  type PreviewChunkPayload,
  type PreviewSourceVersion,
  type PreviewTarget,
} from "@octant/contracts/previews";
import {
  FolderlessThreadClientFailure,
  createFolderlessThreadClient,
} from "./folderlessThreadClient";
import { CheckoutThreadClientFailure, createCheckoutThreadClient } from "./checkoutThreadClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { createMobileProductFetch, MOBILE_PRODUCT_BASE_URL } from "./mobileProductFetch";
import { createWorkFileListingClient, WorkFileListingClientFailure } from "./workFileListingClient";

export type MobileFilePreviewRead =
  | {
      readonly status: "ready-bytes";
      readonly fileName: string;
      readonly mediaType: string;
      readonly bytes: Uint8Array;
    }
  | {
      readonly status: "ready-image-data-url";
      readonly fileName: string;
      readonly mediaType: string;
      readonly dataUrl: string;
    }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "unavailable"; readonly message: string };

export interface MobileThreadImageArtifact {
  readonly jobId: string;
  readonly attachmentId: string;
  readonly mediaType: string;
  readonly label: string;
  readonly createdAt: string;
}

/** The recorded source bytes, checked before fetching content or transformed preview chunks. */
interface ExpectedFileVersion {
  readonly sha256: string;
  readonly sizeBytes: number;
}

const MAX_PREVIEW_CHUNK_PAGES = 16;

function basenameOf(path: string): string {
  const parts = path.split("/").filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? path;
}

function guessMediaTypeForPath(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const table: Readonly<Record<string, string>> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    pdf: "application/pdf",
    md: "text/markdown",
    markdown: "text/markdown",
    json: "application/json",
    csv: "text/csv",
    html: "text/html",
    xml: "application/xml",
    yaml: "text/plain",
    yml: "text/plain",
    ts: "text/plain",
    tsx: "text/plain",
    js: "text/plain",
    jsx: "text/plain",
    swift: "text/plain",
    kt: "text/plain",
    py: "text/plain",
    rs: "text/plain",
    go: "text/plain",
    css: "text/css",
    txt: "text/plain",
  };
  return table[ext] ?? "text/plain";
}

/**
 * Reads a Code checkout file for native preview (Quick Look on iOS, system
 * viewer on Android) using only existing forwarded routes
 * (`/api/code/files/open` and `/api/code/content/:contentId`).
 */
export async function loadMobileCodeFilePreview(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly checkoutId: string;
  readonly path: string;
  readonly expectedVersion?: ExpectedFileVersion | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFilePreviewRead> {
  try {
    const params = new URLSearchParams({
      threadId: input.threadId,
      checkoutId: input.checkoutId,
      path: input.path,
    });
    const openResponse = await input.transport.authenticatedFetch({
      method: "GET",
      path: "/api/code/files/open",
      query: `?${params.toString()}`,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (!openResponse.ok) {
      return {
        status:
          openResponse.status === 401 || openResponse.status === 403 ? "refused" : "unavailable",
        message:
          openResponse.status === 401 || openResponse.status === 403
            ? "This computer does not share this file with this phone."
            : "This file could not be opened.",
      };
    }
    const envelope = decodeHostAnswer(CodeFileOpenResultEnvelope)(await openResponse.json());
    const result = envelope.result;
    if (result.status === "read-only") {
      return {
        status: "unavailable",
        message:
          result.reason === "binary"
            ? "Binary files cannot be opened from a checkout on this phone."
            : "This file is too large to preview on this phone.",
      };
    }
    if (result.status === "failed") {
      return {
        status: "unavailable",
        message: "This file could not be opened.",
      };
    }
    if (result.status !== "editable" && result.status !== "image") {
      return { status: "unavailable", message: "This file changed while opening. Try again." };
    }
    const expected = input.expectedVersion;
    if (
      expected &&
      (result.metadata.digest !== expected.sha256 ||
        result.metadata.byteLength !== expected.sizeBytes ||
        result.content.digest !== expected.sha256 ||
        result.content.byteLength !== expected.sizeBytes)
    ) {
      return { status: "unavailable", message: "This file changed while opening. Try again." };
    }
    const contentResponse = await input.transport.authenticatedFetch({
      method: "GET",
      path: `/api/code/content/${encodeURIComponent(String(result.content.contentId))}`,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (!contentResponse.ok) {
      return {
        status:
          contentResponse.status === 401 || contentResponse.status === 403
            ? "refused"
            : "unavailable",
        message: "The file's contents could not be downloaded.",
      };
    }
    const bytes = new Uint8Array(await contentResponse.arrayBuffer());
    if (expected && bytes.byteLength !== expected.sizeBytes) {
      return { status: "unavailable", message: "This file changed while opening. Try again." };
    }
    return {
      status: "ready-bytes",
      fileName: basenameOf(input.path),
      mediaType: result.status === "image" ? result.mediaType : guessMediaTypeForPath(input.path),
      bytes,
    };
  } catch {
    return { status: "unavailable", message: "The file could not be read from this computer." };
  }
}

/**
 * Opens a file a Code reply cited, as the reply wrote the path: relative to
 * the checkout, under `~/`, or absolute. Only the host can place it, so the
 * host answers what it is: a checkout file, opened as the Files pane opens
 * one; a readable file elsewhere on the host, read through the content the
 * host named; a file it shows only on the computer; or a refusal in its own
 * words.
 */
export async function loadMobileCitedFilePreview(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly checkoutId: string;
  readonly path: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFilePreviewRead> {
  const checkoutClient = createCheckoutThreadClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    fetch: createMobileProductFetch(input.transport),
    windowCapability: "",
  });
  let result: CodeCitedFileResult | undefined;
  try {
    result = await checkoutClient.openCitedFile?.(
      decodeThreadId(input.threadId),
      decodeCodeCheckoutId(input.checkoutId),
      input.path,
    );
  } catch (cause) {
    return citedFileFailure(cause);
  }
  if (result === undefined) {
    return { status: "unavailable", message: "This file could not be opened." };
  }
  if (result.status === "refused") return { status: "refused", message: result.message };
  if (result.status === "host-read-only") {
    return {
      status: "unavailable",
      message:
        result.reason === "binary"
          ? "This file is not text, so it opens only on the computer."
          : "This file is too large to preview on this phone.",
    };
  }
  if (result.status === "checkout") {
    return loadMobileCodeFilePreview({
      transport: input.transport,
      threadId: input.threadId,
      checkoutId: input.checkoutId,
      path: String(result.relativePath),
      signal: input.signal,
    });
  }
  try {
    return {
      status: "ready-bytes",
      fileName: basenameOf(result.path),
      mediaType:
        result.status === "host-image" ? result.mediaType : guessMediaTypeForPath(result.path),
      bytes: await checkoutClient.content(result.content.contentId),
    };
  } catch (cause) {
    return citedFileFailure(cause);
  }
}

function citedFileFailure(cause: unknown): MobileFilePreviewRead {
  if (
    (cause instanceof CheckoutThreadClientFailure && cause.category === "unauthorized") ||
    (cause instanceof FolderlessThreadClientFailure && cause.category === "unauthorized") ||
    (cause instanceof WorkFileListingClientFailure &&
      (cause.status === 401 || cause.status === 403))
  ) {
    return {
      status: "refused",
      message: "This computer does not share this file with this phone.",
    };
  }
  return { status: "unavailable", message: "The file could not be read from this computer." };
}

/**
 * Opens a file a Work reply cited (`/api/work/files/cited` and
 * `/api/work/files/cited-content/:contentId`). Project files route through the
 * Work preview client; host files and images stream their bounded content.
 */
export async function loadMobileWorkCitedFilePreview(input: {
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
  readonly threadId: string;
  readonly path: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFilePreviewRead> {
  const workFiles = createWorkFileListingClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    fetch: createMobileProductFetch(input.transport),
    windowCapability: "",
  });
  if (workFiles.openCitedFile === undefined || workFiles.citedContent === undefined) {
    return { status: "unavailable", message: "The file could not be read from this computer." };
  }
  let result: WorkCitedFileResult;
  try {
    result = await workFiles.openCitedFile(
      decodeProjectId(input.projectId),
      decodeThreadId(input.threadId),
      input.path,
    );
  } catch (cause) {
    return citedFileFailure(cause);
  }
  if (result.status === "refused") return { status: "refused", message: result.message };
  if (result.status === "host-read-only") {
    return {
      status: "unavailable",
      message:
        result.reason === "binary"
          ? "This file is not text, so it opens only on the computer."
          : "This file is too large to preview on this phone.",
    };
  }
  if (result.status === "project-file") {
    return loadMobileWorkFilePreview({
      transport: input.transport,
      projectId: input.projectId,
      path: result.path,
      preview: {
        hostId: String(result.previewHostId),
        targetId: String(result.preview.targetId),
        opaqueRef: String(result.preview.opaqueRef),
      },
      signal: input.signal,
    });
  }
  try {
    return {
      status: "ready-bytes",
      fileName: basenameOf(result.path),
      mediaType:
        result.status === "host-image" ? result.mediaType : guessMediaTypeForPath(result.path),
      bytes: await workFiles.citedContent(result.content.contentId),
    };
  } catch (cause) {
    return citedFileFailure(cause);
  }
}

/**
 * Opens a file a Chat reply cited (`/api/chat/cited-file` and
 * `/api/chat/cited-file/content/:contentId`).
 */
export async function loadMobileFolderlessCitedFilePreview(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly path: string;
}): Promise<MobileFilePreviewRead> {
  const textClient = createFolderlessThreadClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    fetch: createMobileProductFetch(input.transport),
    windowCapability: "",
  });
  if (textClient.openCitedFile === undefined || textClient.citedFileContent === undefined) {
    return { status: "unavailable", message: "The file could not be read from this computer." };
  }
  let result: FolderlessCitedFileResult;
  try {
    result = await textClient.openCitedFile(decodeThreadId(input.threadId), input.path);
  } catch (cause) {
    return citedFileFailure(cause);
  }
  if (result.status === "refused") return { status: "refused", message: result.message };
  if (result.status === "host-read-only") {
    return {
      status: "unavailable",
      message:
        result.reason === "binary"
          ? "This file is not text, so it opens only on the computer."
          : "This file is too large to preview on this phone.",
    };
  }
  try {
    return {
      status: "ready-bytes",
      fileName: basenameOf(result.path),
      mediaType:
        result.status === "host-image" ? result.mediaType : guessMediaTypeForPath(result.path),
      bytes: await textClient.citedFileContent(result.content.contentId),
    };
  } catch (cause) {
    return citedFileFailure(cause);
  }
}

const MAX_SENT_ATTACHMENT_PREVIEW_BYTES = 15 * 1024 * 1024;

/**
 * Downloads a sent non-image attachment (PDF, text, markdown, etc.) for native
 * Quick Look / system viewer preview on the phone, bounded to 15 MiB.
 */
export async function loadMobileSentAttachmentPreview(input: {
  readonly transport: MobileRemoteTransport;
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly attachmentId: string;
  readonly displayName: string;
  readonly mediaType: string;
  readonly byteLength: number;
  readonly digest: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFilePreviewRead> {
  if (input.byteLength > MAX_SENT_ATTACHMENT_PREVIEW_BYTES) {
    return {
      status: "unavailable",
      message: "This attachment is too large to preview on this phone.",
    };
  }
  if (input.mode === THREAD_ROUTE.checkout) {
    return {
      status: "unavailable",
      message: "Open this attachment on your computer.",
    };
  }
  try {
    const response = await input.transport.authenticatedFetch({
      method: "GET",
      ...(input.mode === THREAD_ROUTE.text
        ? {
            path: `/api/chat/attachments/${encodeURIComponent(input.attachmentId)}`,
            headers: { [THREAD_HEADERS.text.threadId]: input.threadId },
          }
        : {
            path: "/api/work/attachments/file",
            query: `?${new URLSearchParams({
              thread: input.threadId,
              attachment: input.attachmentId,
              byteLength: String(input.byteLength),
              digest: input.digest,
            }).toString()}`,
          }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (!response.ok) {
      return {
        status: response.status === 401 || response.status === 403 ? "refused" : "unavailable",
        message:
          response.status === 401 || response.status === 403
            ? "This computer does not share this attachment with this phone."
            : "This attachment could not be downloaded.",
      };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_SENT_ATTACHMENT_PREVIEW_BYTES) {
      return { status: "unavailable", message: "This attachment could not be previewed." };
    }
    const headerType = response.headers.get("content-type")?.split(";", 1)[0]?.trim();
    return {
      status: "ready-bytes",
      fileName: input.displayName,
      mediaType: headerType || input.mediaType || guessMediaTypeForPath(input.displayName),
      bytes,
    };
  } catch {
    return {
      status: "unavailable",
      message: "The attachment could not be read from this computer.",
    };
  }
}

/**
 * Reads a Work folder file for native preview using the existing forwarded
 * `/api/preview/open` and `/api/preview/chunks` routes.
 */
export async function loadMobileWorkFilePreview(input: {
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
  readonly path: string;
  readonly preview: {
    readonly hostId: string;
    readonly targetId: string;
    readonly opaqueRef: string;
  };
  readonly expectedVersion?: ExpectedFileVersion | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileFilePreviewRead> {
  const fileName = basenameOf(input.path);
  const target: PreviewTarget = {
    hostId: input.preview.hostId as PreviewTarget["hostId"],
    projectId: input.projectId as PreviewTarget["projectId"],
    targetId: input.preview.targetId as PreviewTarget["targetId"],
    kind: "file",
    opaqueRef: input.preview.opaqueRef as PreviewTarget["opaqueRef"],
    displayName: fileName as PreviewTarget["displayName"],
  };
  try {
    const openResponse = await input.transport.authenticatedFetch({
      method: "POST",
      path: "/api/preview/open",
      body: JSON.stringify({ target }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (!openResponse.ok) {
      return {
        status:
          openResponse.status === 401 || openResponse.status === 403 ? "refused" : "unavailable",
        message: "This computer could not prepare a preview for this file.",
      };
    }
    const outcome = decodeHostAnswer(PreviewOutcome)(await openResponse.json());
    if (outcome.kind === "unsupported") {
      return { status: "unavailable", message: "This file format is not previewable here." };
    }
    if (outcome.kind === "too-large") {
      return { status: "unavailable", message: "This file is too large to preview on this phone." };
    }
    if (outcome.kind === "locked") {
      return { status: "refused", message: "This file is locked and cannot be previewed." };
    }
    if (outcome.kind !== "ready" && outcome.kind !== "limited-fidelity") {
      return { status: "unavailable", message: "This file could not be previewed." };
    }
    const sourceVersion: PreviewSourceVersion = outcome.manifest.sourceVersion;
    const expected = input.expectedVersion;
    if (
      expected &&
      (outcome.manifest.target.targetId !== target.targetId ||
        sourceVersion.contentSha256 !== expected.sha256 ||
        sourceVersion.byteSize !== expected.sizeBytes)
    ) {
      return { status: "unavailable", message: "This file changed while opening. Try again." };
    }
    const payloads: PreviewChunkPayload[] = [];
    let afterSequence = 0;
    for (let page = 0; page < MAX_PREVIEW_CHUNK_PAGES; page += 1) {
      const chunkResponse = await input.transport.authenticatedFetch({
        method: "POST",
        path: "/api/preview/chunks",
        body: JSON.stringify({
          target,
          sourceVersion,
          afterSequence,
          maxChunks: 16,
        }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      if (!chunkResponse.ok) {
        return { status: "unavailable", message: "The file preview stopped before finishing." };
      }
      const reply = decodeHostAnswer(PreviewChunksReply)(await chunkResponse.json());
      if (reply.kind === "unauthorized") {
        return { status: "refused", message: "This computer refused access to this preview." };
      }
      if (reply.kind !== "chunks") {
        return { status: "unavailable", message: "The file preview could not be read." };
      }
      for (const chunk of reply.chunks) {
        if (
          expected &&
          (chunk.targetId !== target.targetId ||
            chunk.sourceVersion.contentSha256 !== expected.sha256 ||
            chunk.sourceVersion.byteSize !== expected.sizeBytes)
        ) {
          return { status: "unavailable", message: "This file changed while opening. Try again." };
        }
        payloads.push(chunk.payload);
        afterSequence = Math.max(afterSequence, chunk.sequence);
      }
      if (reply.chunks.length === 0 || reply.chunks.some((chunk) => chunk.isFinal)) break;
    }
    const imagePayload = payloads.find(
      (payload): payload is Extract<PreviewChunkPayload, { readonly kind: "image" }> =>
        payload.kind === "image",
    );
    if (imagePayload !== undefined) {
      return {
        status: "ready-image-data-url",
        fileName,
        mediaType: imagePayload.mediaType,
        dataUrl: imagePayload.dataUrl,
      };
    }
    const text = serializePreviewPayloads(payloads);
    if (text === undefined) {
      return { status: "unavailable", message: "This file had no previewable content." };
    }
    return {
      status: "ready-bytes",
      fileName: textPreviewFileName(fileName, payloads),
      mediaType: guessMediaTypeForPath(textPreviewFileName(fileName, payloads)),
      bytes: new TextEncoder().encode(text),
    };
  } catch {
    return { status: "unavailable", message: "The file preview could not be read." };
  }
}

function serializePreviewPayloads(
  payloads: ReadonlyArray<PreviewChunkPayload>,
): string | undefined {
  const parts: string[] = [];
  for (const payload of payloads) {
    if (payload.kind === "text" || payload.kind === "markdown" || payload.kind === "document") {
      parts.push(payload.text);
    } else if (payload.kind === "pdf") {
      parts.push(payload.pageText);
    } else if (payload.kind === "slides") {
      parts.push(payload.slideText);
    } else if (payload.kind === "table") {
      parts.push(payload.rows.map((row) => row.join(payload.delimiter)).join("\n"));
    } else if (payload.kind === "workbook") {
      const rows = payload.rows.map((row) =>
        row.map((cell) => (cell === null ? "" : String(cell))).join("\t"),
      );
      parts.push(`${payload.worksheetName}\n${rows.join("\n")}`);
    }
  }
  return parts.length === 0 ? undefined : parts.join("\n\n");
}

function textPreviewFileName(
  originalName: string,
  payloads: ReadonlyArray<PreviewChunkPayload>,
): string {
  const first = payloads[0];
  if (first === undefined) return `${originalName}.txt`;
  if (first.kind === "text" || first.kind === "markdown" || first.kind === "table") {
    return originalName;
  }
  return `${originalName}.txt`;
}

/**
 * Lists completed generated images for a thread through the existing
 * `GET /api/image/jobs` route.
 */
export async function listMobileThreadImageArtifacts(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadKind: ImageJobThreadKind;
  readonly scopeId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<ReadonlyArray<MobileThreadImageArtifact>> {
  try {
    const params = new URLSearchParams({
      threadKind: input.threadKind,
      scopeId: input.scopeId,
    });
    const response = await input.transport.authenticatedFetch({
      method: "GET",
      path: "/api/image/jobs",
      query: `?${params.toString()}`,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (!response.ok) return [];
    const decoded = decodeHostAnswer(ImageGenerationJobsResponse)(await response.json());
    return completedArtifactsFromJobs(decoded.jobs);
  } catch {
    return [];
  }
}

function completedArtifactsFromJobs(
  jobs: ReadonlyArray<ImageJob>,
): ReadonlyArray<MobileThreadImageArtifact> {
  const items: MobileThreadImageArtifact[] = [];
  for (const job of jobs) {
    if (job.status !== "completed") continue;
    for (let index = 0; index < job.artifacts.length; index += 1) {
      const artifact = job.artifacts[index];
      if (artifact === undefined) continue;
      items.push({
        jobId: String(job.id),
        attachmentId: String(artifact.attachmentId),
        mediaType: artifact.mime,
        label: job.artifacts.length > 1 ? `Generated image ${index + 1}` : "Generated image",
        createdAt: String(job.createdAt),
      });
    }
  }
  return items;
}

/**
 * Downloads a thread's generated image through the existing chunked
 * `GET /api/image/thread-artifact` route.
 */
export async function loadMobileThreadImageArtifactBytes(input: {
  readonly transport: MobileRemoteTransport;
  readonly jobId: string;
  readonly attachmentId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<
  | { readonly status: "ready"; readonly bytes: Uint8Array; readonly mediaType: string }
  | { readonly status: "unavailable"; readonly message: string }
> {
  try {
    const chunks: Uint8Array[] = [];
    let totalBytes: number | undefined;
    let mediaType = "image/png";
    for (let offset = 0; offset < MAX_GENERATED_IMAGE_BYTES; offset += THREAD_IMAGE_CHUNK_BYTES) {
      const params = new URLSearchParams({
        jobId: input.jobId,
        attachmentId: input.attachmentId,
        offset: String(offset),
      });
      const response = await input.transport.authenticatedFetch({
        method: "GET",
        path: "/api/image/thread-artifact",
        query: `?${params.toString()}`,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
      const size = Number(range?.[3]);
      const end = Math.min(offset + THREAD_IMAGE_CHUNK_BYTES, size);
      if (
        response.status !== 206 ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size > MAX_GENERATED_IMAGE_BYTES ||
        end <= offset ||
        (totalBytes !== undefined && size !== totalBytes) ||
        Number(range?.[1]) !== offset ||
        Number(range?.[2]) !== end - 1
      ) {
        return { status: "unavailable", message: "The image could not be loaded." };
      }
      const headerType = response.headers.get("content-type")?.split(";", 1)[0]?.trim();
      if (headerType !== undefined && headerType.startsWith("image/")) mediaType = headerType;
      totalBytes = size;
      const chunk = new Uint8Array(await response.arrayBuffer());
      if (chunk.byteLength !== end - offset) {
        return { status: "unavailable", message: "The image download was incomplete." };
      }
      chunks.push(chunk);
      if (end === size) {
        const merged = new Uint8Array(size);
        let cursor = 0;
        for (const part of chunks) {
          merged.set(part, cursor);
          cursor += part.byteLength;
        }
        return { status: "ready", bytes: merged, mediaType };
      }
    }
    return { status: "unavailable", message: "The image is too large to load." };
  } catch {
    return { status: "unavailable", message: "The image could not be loaded." };
  }
}
