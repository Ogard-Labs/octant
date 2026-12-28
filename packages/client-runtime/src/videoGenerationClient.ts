import {
  MAX_VIDEO_CLIP_BYTES,
  VideoClipTicketResponse,
  VideoJob,
  VideoJobsResponse,
  decodeHostAnswer,
  type ImageGenerationScopeId,
  type VideoJobId,
  type VideoJobThreadKind,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

export interface VideoGenerationClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface VideoGenerationClient {
  list(input: {
    readonly threadKind: VideoJobThreadKind;
    readonly scopeId: ImageGenerationScopeId;
  }): Promise<VideoJobsResponse>;
  stop(jobId: VideoJobId): Promise<VideoJob>;
  /**
   * An absolute, short-lived address for one finished clip, for a `<video>`
   * element's `src` or a download link. Ask again when it expires.
   */
  clipUrl(
    jobId: VideoJobId,
    signal?: AbortSignal,
  ): Promise<{ readonly url: string; readonly expiresAt: string }>;
}

export class VideoGenerationClientFailure extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "VideoGenerationClientFailure";
    this.status = status;
  }
}

export function createVideoGenerationClient(
  options: VideoGenerationClientOptions,
): VideoGenerationClient {
  const headers = { "x-octant-window-capability": options.windowCapability };
  return {
    list(input) {
      const url = new URL("/api/video/jobs", options.baseUrl);
      url.searchParams.set("threadKind", input.threadKind);
      url.searchParams.set("scopeId", String(input.scopeId));
      return requestJson(
        options,
        url.pathname + url.search,
        { method: "GET", headers },
        decodeHostAnswer(VideoJobsResponse),
      );
    },
    stop(jobId) {
      return requestJson(
        options,
        `/api/video/jobs/${String(jobId)}/stop`,
        { method: "POST", headers },
        decodeHostAnswer(VideoJob),
      );
    },
    async clipUrl(jobId, signal) {
      const ticket = await requestJson(
        options,
        "/api/video/clip",
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ jobId: String(jobId) }),
          signal: signal ?? null,
        },
        decodeHostAnswer(VideoClipTicketResponse),
      );
      return {
        url: new URL(ticket.url, options.baseUrl).toString(),
        expiresAt: String(ticket.expiresAt),
      };
    },
  };
}

async function requestJson<T>(
  options: VideoGenerationClientOptions,
  path: string,
  init: RequestInit,
  decode: (value: unknown) => T,
): Promise<T> {
  let response: Response;
  try {
    response = await options.fetch(new URL(path, options.baseUrl).toString(), init);
  } catch {
    throw new VideoGenerationClientFailure("Video clips are unavailable.", 0);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new VideoGenerationClientFailure("Video returned an invalid response.", response.status);
  }
  if (!response.ok) {
    const message =
      typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
        ? body.error
        : "Video request failed.";
    throw new VideoGenerationClientFailure(message, response.status);
  }
  try {
    return decode(body);
  } catch {
    throw new VideoGenerationClientFailure(
      "Video response did not match the contract.",
      response.status,
    );
  }
}

/** A paired client can list and watch a thread's clips; it does not stop jobs. */
export type ThreadVideoResults = Pick<VideoGenerationClient, "list" | "clipUrl">;

export interface MobileThreadVideos {
  readonly list: VideoGenerationClient["list"];
  readonly readClip: (input: {
    readonly jobId: VideoJobId;
    readonly size: number;
    readonly signal: AbortSignal;
    readonly write: (bytes: Uint8Array) => void;
  }) => Promise<void>;
}

const MOBILE_VIDEO_RANGE_BYTES = 4 * 1024 * 1024;

/** The clip size is known for a thread job. An artifact reports it on the first range. */
export async function readMobileVideoRanges(
  transport: MobileRemoteTransport,
  ticket: unknown,
  input: {
    readonly size?: number;
    readonly signal: AbortSignal;
    readonly write: (bytes: Uint8Array) => void;
  },
): Promise<void> {
  const path = "/api/video/clip";
  // Canvas and job tickets must both be the host's relative clip route.
  const { url } = decodeHostAnswer(VideoClipTicketResponse)(ticket);
  const query = url.slice(path.length);
  let size = input.size;
  for (let start = 0; size === undefined || start < size; start += MOBILE_VIDEO_RANGE_BYTES) {
    if (input.signal.aborted) throw new Error("The clip was closed.");
    const until = Math.min(start + MOBILE_VIDEO_RANGE_BYTES, size ?? MAX_VIDEO_CLIP_BYTES);
    const response = await transport.authenticatedFetch({
      method: "GET",
      path,
      query,
      headers: { range: `bytes=${start}-${until - 1}` },
      signal: input.signal,
    });
    if (!response.ok)
      throw new VideoGenerationClientFailure("The clip is unavailable.", response.status);
    const range = response.headers.get("content-range") ?? "";
    const mediaType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    size ??= Number(range.slice(range.lastIndexOf("/") + 1));
    const end = Math.min(until, size) - 1;
    if (
      response.status !== 206 ||
      (mediaType !== undefined &&
        mediaType !== "video/mp4" &&
        mediaType !== "application/octet-stream") ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > MAX_VIDEO_CLIP_BYTES ||
      range !== `bytes ${start}-${end}/${size}`
    )
      throw new VideoGenerationClientFailure("The clip range is incomplete.", response.status);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (input.signal.aborted) throw new Error("The clip was closed.");
    if (bytes.length !== end - start + 1)
      throw new VideoGenerationClientFailure("The clip range is incomplete.", response.status);
    input.write(bytes);
  }
}

/** The native player reads a local file. Only this client uses the clip ticket. */
export function createMobileThreadVideos(transport: MobileRemoteTransport): MobileThreadVideos {
  return {
    async list({ threadKind, scopeId }) {
      const query = new URLSearchParams({ threadKind, scopeId: String(scopeId) });
      const response = await transport.authenticatedFetch({
        method: "GET",
        path: "/api/video/jobs",
        query: `?${query.toString()}`,
      });
      if (!response.ok)
        throw new VideoGenerationClientFailure("Video clips are unavailable.", response.status);
      return decodeHostAnswer(VideoJobsResponse)(await response.json());
    },
    async readClip({ jobId, size, signal, write }) {
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_VIDEO_CLIP_BYTES)
        throw new VideoGenerationClientFailure("The clip has an invalid size.", 0);
      if (signal.aborted) throw new Error("The clip was closed.");
      const ticket = await transport.authenticatedFetch({
        method: "POST",
        path: "/api/video/clip",
        body: JSON.stringify({ jobId }),
        contentType: "application/json",
        signal,
      });
      if (!ticket.ok)
        throw new VideoGenerationClientFailure("The clip is unavailable.", ticket.status);
      await readMobileVideoRanges(transport, await ticket.json(), { size, signal, write });
    },
  };
}

/** At most this many bytes in one remote clip; a larger clip is refused, not truncated. */
const MAX_REMOTE_CLIP_BYTES = 512 * 1024 * 1024;

/**
 * Clips for a paired browser, whose requests travel over the remote session
 * rather than to an address a `<video>` element could load. The clip is read
 * through that session in byte ranges and played from a `blob:` URL the
 * caller revokes when it is done.
 */
export function createThreadVideoResults(
  options: VideoGenerationClientOptions,
): ThreadVideoResults {
  const client = createVideoGenerationClient(options);
  return {
    list: client.list,
    async clipUrl(jobId, signal) {
      const ticket = await client.clipUrl(jobId, signal);
      const chunks: Array<ArrayBuffer> = [];
      let offset = 0;
      let size: number | undefined;
      while (size === undefined || offset < size) {
        signal?.throwIfAborted();
        const response = await options.fetch(ticket.url, {
          headers: { range: `bytes=${String(offset)}-` },
          signal: signal ?? null,
        });
        if (!response.ok)
          throw new VideoGenerationClientFailure("The clip is unavailable.", response.status);
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
          response.headers.get("content-range") ?? "",
        );
        const body = await response.arrayBuffer();
        signal?.throwIfAborted();
        size = range === null ? body.byteLength : Number(range[3]);
        if (size > MAX_REMOTE_CLIP_BYTES) {
          throw new VideoGenerationClientFailure(
            "The clip is too large to play here; download it on the host.",
            413,
          );
        }
        if (body.byteLength === 0) break;
        chunks.push(body);
        offset += body.byteLength;
      }
      return {
        url: URL.createObjectURL(new Blob(chunks, { type: "video/mp4" })),
        // A blob URL does not expire; the caller revokes it.
        expiresAt: new Date(Date.now() + 24 * 3_600_000).toISOString(),
      };
    },
  };
}
