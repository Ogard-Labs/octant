import {
  type AppleArtifactRequest,
  type AppleScreenStreamRequest,
  type AppleCancelRequest,
  type AppleDiscoverySnapshot,
  type AppleSnapshotRequest,
  AppleRpcEnvelope,
} from "@octant/contracts/apple-toolchain-rpc";
import { bindFetchPort } from "./bindFetchPort";
import type {
  AppleActionRequest,
  AppleBuildEvidence,
  AppleDiscoveryRequest,
  AppleDiscoveryStep,
  AppleRuntimeSnapshot,
  AppleToolchainFailure,
} from "@octant/contracts/apple-toolchain";
import { decodeHostAnswer } from "@octant/contracts";

export interface AppleToolchainClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export type AppleScreenshotReadResult =
  | { readonly status: "succeeded"; readonly blob: Blob }
  | {
      readonly status: "failed";
      readonly kind: AppleToolchainClientFailureCategory;
      readonly message: string;
    };

export type AppleScreenWatchResult =
  | {
      readonly status: "watching";
      /** The device's screen in pixels; a tap is a point in this space. */
      readonly screen: { readonly width: number; readonly height: number };
      /** Which way the Simulator sat when the view began, when the host read it. */
      readonly orientation?: "portrait" | "landscape";
      /** One JPEG per change of the screen. Ends when the host stops or `signal` aborts. */
      readonly frames: AsyncIterable<Uint8Array>;
    }
  | {
      readonly status: "failed";
      readonly kind: AppleToolchainClientFailureCategory;
      readonly message: string;
    };

export interface AppleToolchainClient {
  discover(request: AppleDiscoveryRequest, signal?: AbortSignal): Promise<AppleDiscoverySnapshot>;
  execute(request: AppleActionRequest, signal?: AbortSignal): Promise<AppleBuildEvidence>;
  cancel(request: AppleCancelRequest, signal?: AbortSignal): Promise<boolean>;
  snapshot(request: AppleSnapshotRequest, signal?: AbortSignal): Promise<AppleRuntimeSnapshot>;
  readScreenshot(
    request: AppleArtifactRequest,
    signal?: AbortSignal,
  ): Promise<AppleScreenshotReadResult>;
  watchScreen(
    request: AppleScreenStreamRequest,
    signal?: AbortSignal,
  ): Promise<AppleScreenWatchResult>;
}

export type AppleToolchainClientFailureCategory =
  | AppleToolchainFailure["category"]
  | "interrupted"
  | "protocol";

export class AppleToolchainClientFailure extends Error {
  constructor(
    readonly category: AppleToolchainClientFailureCategory,
    message: string,
    /** The discovery probe the host says failed; absent from hosts that predate it. */
    readonly step?: AppleDiscoveryStep,
  ) {
    super(message);
    this.name = "AppleToolchainClientFailure";
  }
}

export function createAppleToolchainClient(
  options: AppleToolchainClientOptions,
): AppleToolchainClient {
  const resolved = { ...options, fetch: bindFetchPort(options.fetch) };
  return {
    discover: async (request, signal) => {
      const reply = await post(resolved, { kind: "apple-discovery-request", request }, signal);
      if (reply.kind !== "apple-discovery-snapshot") throw protocol();
      return reply.snapshot;
    },
    execute: async (request, signal) => {
      const reply = await post(resolved, { kind: "apple-action-request", request }, signal);
      if (reply.kind !== "apple-action-evidence") throw protocol();
      return reply.evidence;
    },
    cancel: async (request, signal) => {
      const reply = await post(resolved, request, signal);
      if (reply.kind !== "apple-cancelled") throw protocol();
      return reply.cancelled;
    },
    snapshot: async (request, signal) => {
      const reply = await post(resolved, request, signal);
      if (reply.kind !== "apple-runtime-snapshot") throw protocol();
      return reply.snapshot;
    },
    readScreenshot: async (request, signal) => readPng(resolved, request, signal),
    watchScreen: async (request, signal) => watchScreen(resolved, request, signal),
  };
}

const SCREEN_HEADER = "x-octant-simulator-screen";
const ORIENTATION_HEADER = "x-octant-simulator-orientation";
/** A full-size capture is a few megabytes as PNG; no JPEG frame comes near this. */
const MAXIMUM_FRAME_BYTES = 8 * 1024 * 1024;

async function watchScreen(
  options: AppleToolchainClientOptions,
  body: AppleScreenStreamRequest,
  signal?: AbortSignal,
): Promise<AppleScreenWatchResult> {
  let response: Response;
  try {
    response = await options.fetch(new URL("/api/apple/screen-stream", options.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": options.windowCapability,
      },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    const interrupted = signal?.aborted || isAbortError(error);
    return {
      status: "failed",
      kind: interrupted ? "interrupted" : "unavailable",
      message: interrupted
        ? "Apple toolchain request was interrupted."
        : "Apple toolchain service is unavailable.",
    };
  }
  const size = /^(\d{1,5})x(\d{1,5})$/.exec(response.headers.get(SCREEN_HEADER) ?? "");
  const orientation = response.headers.get(ORIENTATION_HEADER);
  if (response.ok && response.body !== null && size !== null) {
    return {
      status: "watching",
      screen: { width: Number(size[1]), height: Number(size[2]) },
      ...(orientation === "portrait" || orientation === "landscape" ? { orientation } : {}),
      frames: framesOf(response.body),
    };
  }
  if (response.ok) {
    // A stream that opened without naming its screen is still open. Reading it
    // as a refusal would wait for bytes that never end, and the pane would sit
    // at "connecting" with nothing to retry.
    await response.body?.cancel().catch(() => undefined);
  } else {
    try {
      const reply = decodeHostAnswer(AppleRpcEnvelope)(await response.json());
      if (reply.kind === "apple-failure") {
        return { status: "failed", kind: reply.failure.category, message: reply.failure.message };
      }
    } catch {
      // Falls through to the protocol failure below.
    }
  }
  return {
    status: "failed",
    kind: "protocol",
    message: "Apple toolchain service returned an invalid response.",
  };
}

/**
 * Splits the host's byte stream into frames: each is a 4-byte big-endian
 * length and that many bytes of JPEG. Network chunks fall anywhere, so a frame
 * is yielded only once all of it has arrived; a length no screen could have
 * ends the stream rather than growing a buffer to meet it.
 */
async function* framesOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let headOffset = 0;
  let bufferedBytes = 0;

  const peekByte = (index: number): number => {
    let remaining = index + headOffset;
    for (const chunk of chunks) {
      if (remaining < chunk.byteLength) return chunk[remaining] ?? 0;
      remaining -= chunk.byteLength;
    }
    return 0;
  };

  const consume = (byteCount: number, target?: Uint8Array): void => {
    let left = byteCount;
    let written = 0;
    while (left > 0) {
      const head = chunks[0];
      if (head === undefined) break;
      const available = head.byteLength - headOffset;
      const take = Math.min(available, left);
      if (target !== undefined) {
        target.set(head.subarray(headOffset, headOffset + take), written);
        written += take;
      }
      headOffset += take;
      bufferedBytes -= take;
      left -= take;
      if (headOffset >= head.byteLength) {
        chunks.shift();
        headOffset = 0;
      }
    }
  };

  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return;
      if (next.value.byteLength === 0) continue;
      chunks.push(next.value);
      bufferedBytes += next.value.byteLength;
      while (bufferedBytes >= 4) {
        const length =
          ((peekByte(0) << 24) | (peekByte(1) << 16) | (peekByte(2) << 8) | peekByte(3)) >>> 0;
        if (length > MAXIMUM_FRAME_BYTES) return;
        if (bufferedBytes < length + 4) break;
        consume(4);
        const frame = new Uint8Array(length);
        consume(length, frame);
        yield frame;
      }
    }
  } catch {
    // An aborted or broken stream ends the view; the caller sees no more frames.
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function readPng(
  options: AppleToolchainClientOptions,
  body: AppleArtifactRequest,
  signal?: AbortSignal,
): Promise<AppleScreenshotReadResult> {
  let response: Response;
  try {
    response = await options.fetch(new URL("/api/apple/artifacts", options.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": options.windowCapability,
      },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    const interrupted = signal?.aborted || isAbortError(error);
    return {
      status: "failed",
      kind: interrupted ? "interrupted" : "unavailable",
      message: interrupted
        ? "Apple toolchain request was interrupted."
        : "Apple toolchain service is unavailable.",
    };
  }
  if (response.ok && response.headers.get("content-type") === "image/png") {
    try {
      return { status: "succeeded", blob: await response.blob() };
    } catch (error) {
      const interrupted = signal?.aborted || isAbortError(error);
      return {
        status: "failed",
        kind: interrupted ? "interrupted" : "unavailable",
        message: interrupted
          ? "Apple screenshot read was interrupted."
          : "Apple screenshot bytes are unavailable.",
      };
    }
  }
  let reply;
  try {
    reply = decodeHostAnswer(AppleRpcEnvelope)(await response.json());
  } catch {
    return {
      status: "failed",
      kind: "protocol",
      message: "Apple toolchain service returned an invalid response.",
    };
  }
  if (reply.kind === "apple-failure") {
    return {
      status: "failed",
      kind: reply.failure.category,
      message: reply.failure.message,
    };
  }
  return {
    status: "failed",
    kind: "protocol",
    message: "Apple toolchain service returned an invalid response.",
  };
}

async function post(options: AppleToolchainClientOptions, body: unknown, signal?: AbortSignal) {
  let response: Response;
  try {
    response = await options.fetch(new URL("/api/apple/toolchain", options.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": options.windowCapability,
      },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw new AppleToolchainClientFailure(
        "interrupted",
        "Apple toolchain request was interrupted.",
      );
    }
    throw new AppleToolchainClientFailure("unavailable", "Apple toolchain service is unavailable.");
  }
  let reply;
  try {
    reply = decodeHostAnswer(AppleRpcEnvelope)(await response.json());
  } catch {
    throw protocol();
  }
  if (reply.kind === "apple-failure") {
    throw new AppleToolchainClientFailure(
      reply.failure.category,
      reply.failure.message,
      "step" in reply.failure ? reply.failure.step : undefined,
    );
  }
  if (!response.ok) throw protocol();
  return reply;
}

function protocol(): AppleToolchainClientFailure {
  return new AppleToolchainClientFailure(
    "protocol",
    "Apple toolchain service returned an invalid response.",
  );
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "name" in error && error.name === "AbortError"
  );
}
