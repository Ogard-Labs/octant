import type { BrowserRecordingFrameRate } from "@octant/contracts";
import {
  BROWSER_RECORDING_POSTER_MAX_BYTES,
  browserRecordingFrameSize,
  isBrowserRecordingPoster,
} from "@octant/domain";
import type {
  BrowserRecordingChunk,
  BrowserRecordingCodec,
  BrowserRecordingFrames,
  BrowserRecordingFrameToEncode,
  BrowserRecordingResult,
} from "@octant/domain";

/**
 * The address the encoder page is served at. It is never fetched: the
 * runtime that opens the page answers it with `BROWSER_RECORDING_ENCODER_PAGE`
 * and refuses every other request. It is `https` because the Browser offers
 * its video encoder only to a secure page, and a blank page is not one.
 */
export const BROWSER_RECORDING_ENCODER_URL = "https://recording-encoder.octant.invalid/";
export const BROWSER_RECORDING_ENCODER_PAGE =
  "<!doctype html><meta charset=utf-8><title>Octant recording encoder</title>";

/** A DevTools protocol session on the encoder page. */
export interface BrowserRecordingEncoderProtocol {
  send(method: string, parameters?: Record<string, unknown>): Promise<unknown>;
}

/**
 * The fixed script of the encoder page. It is the only script the page ever
 * runs: it is never built from page data, and frames reach it only as
 * arguments of a protocol call. It answers which codec the Browser encodes
 * (VP9, else VP8), turns each frame into a video frame at the picture's own
 * size, and hands back the encoder's chunks as they come. The first frame it
 * encodes, which under Strict has already passed the frame check, is also
 * drawn into a small JPEG: the recording's poster, so the tile shows the page
 * without reading the video back.
 */
const ENCODER_SCRIPT = `(() => {
  const codecs = { V_VP9: "vp09.00.10.08", V_VP8: "vp8" };
  let codec;
  let encoder;
  let size;
  let failed = false;
  let poster;
  let drained = [];
  const chunks = [];
  // Waits for the encoder to take a frame off its queue, or to fail.
  const dequeued = () => new Promise((resolve) => {
    drained.push(resolve);
  });
  const wake = () => {
    const waiting = drained;
    drained = [];
    for (const resolve of waiting) resolve();
  };
  const configFor = (name, width, height, frameRate) => ({
    codec: codecs[name],
    width,
    height,
    framerate: frameRate,
    bitrate: Math.min(25000000, Math.max(500000, Math.round(width * height * frameRate * 0.08))),
    latencyMode: "realtime",
  });
  const base64 = (bytes) => {
    let text = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
      text += String.fromCharCode.apply(null, bytes.subarray(index, index + 0x8000));
    }
    return btoa(text);
  };
  // At most 480 pixels wide: the tile shows a thumbnail, never the full page.
  const posterOf = async (bitmap) => {
    try {
      const scale = Math.min(1, 480 / bitmap.width);
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 });
      return base64(new Uint8Array(await blob.arrayBuffer()));
    } catch {
      return undefined;
    }
  };
  return {
    async supported(width, height, frameRate) {
      if (typeof VideoEncoder !== "function" || typeof VideoFrame !== "function") return null;
      for (const name of ["V_VP9", "V_VP8"]) {
        try {
          const answer = await VideoEncoder.isConfigSupported(configFor(name, width, height, frameRate));
          if (answer.supported === true) {
            codec = name;
            return name;
          }
        } catch {}
      }
      return null;
    },
    async encode(image, type, timestampMs, keyFrame, frameRate) {
      if (failed || codec === undefined) return { status: "failed" };
      const bytes = Uint8Array.from(atob(image), (character) => character.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type }));
      try {
        if (size === undefined) {
          size = { width: bitmap.width, height: bitmap.height };
          poster = await posterOf(bitmap);
          encoder = new VideoEncoder({
            output: (chunk) => {
              const data = new Uint8Array(chunk.byteLength);
              chunk.copyTo(data);
              chunks.push({ data: base64(data), timestampMs: Math.round(chunk.timestamp / 1000), keyFrame: chunk.type === "key" });
            },
            error: () => { failed = true; wake(); },
          });
          encoder.addEventListener("dequeue", wake);
          encoder.configure(configFor(codec, size.width, size.height, frameRate));
        } else if (bitmap.width !== size.width || bitmap.height !== size.height) {
          return { status: "resized", width: bitmap.width, height: bitmap.height };
        }
        const frame = new VideoFrame(bitmap, { timestamp: timestampMs * 1000 });
        try {
          encoder.encode(frame, { keyFrame });
        } finally {
          frame.close();
        }
        // The call answers only once the encoder holds at most two frames,
        // so the runtime, which takes the page's next frame only after this
        // answer, never queues frames inside the encoder without bound.
        while (!failed && encoder.encodeQueueSize > 2) await dequeued();
        if (failed) return { status: "failed" };
      } catch {
        failed = true;
        return { status: "failed" };
      } finally {
        bitmap.close();
      }
      return { status: "encoded", width: size.width, height: size.height, chunks: chunks.splice(0) };
    },
    async finish() {
      if (encoder !== undefined && !failed) {
        try {
          await encoder.flush();
        } catch {
          failed = true;
        }
      }
      try {
        encoder?.close();
      } catch {}
      return { status: failed ? "failed" : "encoded", chunks: chunks.splice(0), poster };
    },
  };
})()`;

/** What the encoder did with one frame. */
export type BrowserRecordingEncodeAnswer =
  | {
      readonly status: "encoded";
      readonly width: number;
      readonly height: number;
      readonly chunks: ReadonlyArray<BrowserRecordingChunk>;
    }
  /** The frame is of another size than the first: the page was resized. */
  | { readonly status: "resized"; readonly width: number; readonly height: number }
  | { readonly status: "failed" };

/** The Browser's own video encoder, in a blank page of Octant's. */
export interface BrowserRecordingEncoder {
  readonly codec: BrowserRecordingCodec;
  encode(
    frame: BrowserRecordingFrameToEncode,
    imageType: "image/jpeg" | "image/png",
  ): Promise<BrowserRecordingEncodeAnswer>;
  /**
   * Flush the encoder and hand back the chunks it still held, with the
   * poster drawn from the first frame it encoded, when it could draw one.
   */
  finish(): Promise<{
    readonly status: "encoded" | "failed";
    readonly chunks: ReadonlyArray<BrowserRecordingChunk>;
    readonly poster?: Uint8Array;
  }>;
}

/**
 * Start the encoder on a blank page the runtime opened at
 * `BROWSER_RECORDING_ENCODER_URL`. Undefined when the Browser encodes neither
 * VP9 nor VP8 at this size and rate, so a recording is refused before the
 * call runs, in words, rather than kept empty.
 */
export async function startBrowserRecordingEncoder(
  protocol: BrowserRecordingEncoderProtocol,
  input: {
    readonly width: number;
    readonly height: number;
    readonly frameRate: BrowserRecordingFrameRate;
  },
): Promise<BrowserRecordingEncoder | undefined> {
  const installed = (await protocol.send("Runtime.evaluate", {
    expression: ENCODER_SCRIPT,
    returnByValue: false,
  })) as { readonly result?: { readonly objectId?: unknown } } | undefined;
  const objectId = installed?.result?.objectId;
  if (typeof objectId !== "string") return undefined;
  const call = async (method: string, ...values: ReadonlyArray<unknown>): Promise<unknown> => {
    const answer = (await protocol.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: `function (...values) { return this.${method}(...values); }`,
      arguments: values.map((value) => ({ value })),
      awaitPromise: true,
      returnByValue: true,
    })) as
      | { readonly result?: { readonly value?: unknown }; readonly exceptionDetails?: unknown }
      | undefined;
    if (answer?.exceptionDetails !== undefined) throw new Error("The recording encoder failed.");
    return answer?.result?.value;
  };
  const codec = await call("supported", input.width, input.height, input.frameRate);
  if (codec !== "V_VP9" && codec !== "V_VP8") return undefined;
  return {
    codec,
    async encode(frame, imageType) {
      const answer = await call(
        "encode",
        frame.image,
        imageType,
        frame.timestampMs,
        frame.keyFrame,
        input.frameRate,
      ).catch(() => undefined);
      return readEncodeAnswer(answer);
    },
    async finish() {
      const answer = await call("finish").catch(() => undefined);
      const record = typeof answer === "object" && answer !== null ? answer : {};
      const poster = readPoster(Reflect.get(record, "poster"));
      return {
        status: Reflect.get(record, "status") === "encoded" ? "encoded" : "failed",
        chunks: readChunks(Reflect.get(record, "chunks")),
        ...(poster === undefined ? {} : { poster }),
      };
    },
  };
}

/**
 * One recording's frames on their way through the encoder: each held frame
 * the sampler lets go is encoded as it is let go, and what the encoder hands
 * back is kept within the recording's bounds.
 */
export class BrowserRecordingVideo {
  readonly #frames: BrowserRecordingFrames;
  readonly #encoder: BrowserRecordingEncoder;
  readonly #imageType: "image/jpeg" | "image/png";
  #arrivalSize: { readonly width: number; readonly height: number } | undefined;
  /**
   * The encoder call in flight. Calls run one at a time, and the finish waits
   * for the last: a stop that gave up waiting on a slow frame still never
   * flushes the encoder under a frame it is encoding.
   */
  #encoding: Promise<void> = Promise.resolve();

  constructor(
    frames: BrowserRecordingFrames,
    encoder: BrowserRecordingEncoder,
    imageType: "image/jpeg" | "image/png",
  ) {
    this.#frames = frames;
    this.#encoder = encoder;
    this.#imageType = imageType;
  }

  /**
   * What `BrowserRecordingFrames.offer` answered, after any frame it let go
   * was encoded. A frame of another size than the first ends the recording
   * as it arrives: the frame still held, the page's last state at the old
   * size, is encoded first.
   */
  async offer(image: string, atMs: number): Promise<"kept" | "unchanged" | "stopped"> {
    if (!this.#frames.recording) return "stopped";
    const size = frameSize(image);
    if (size !== undefined) {
      this.#arrivalSize ??= size;
      if (size.width !== this.#arrivalSize.width || size.height !== this.#arrivalSize.height) {
        const held = this.#frames.takeHeld();
        if (held !== undefined) await this.#encode(held);
        this.#frames.stop(atMs, "viewport-changed");
        return "stopped";
      }
    }
    const offer = this.#frames.offer(image, atMs);
    if (offer.status === "stopped") return "stopped";
    if (offer.status === "unchanged") return "unchanged";
    if (offer.status === "held" && offer.encode !== undefined) await this.#encode(offer.encode);
    return this.#frames.recording ? "kept" : "stopped";
  }

  /** Encode the frame still held, flush the encoder, and write the video. */
  async finish(atMs: number): Promise<BrowserRecordingResult> {
    await this.#encoding;
    const held = this.#frames.takeHeld();
    if (held !== undefined) await this.#encode(held);
    const rest = await this.#encoder.finish();
    this.#frames.keep(rest.chunks, atMs);
    if (rest.status === "failed") this.#frames.encoderFailed(atMs);
    const result = this.#frames.finish(atMs, this.#encoder.codec);
    return result.status === "recorded" && rest.poster !== undefined
      ? { ...result, poster: rest.poster }
      : result;
  }

  #encode(frame: BrowserRecordingFrameToEncode): Promise<void> {
    const run = this.#encoding.then(() => this.#encodeNow(frame));
    this.#encoding = run.catch(() => undefined);
    return run;
  }

  async #encodeNow(frame: BrowserRecordingFrameToEncode): Promise<void> {
    const answer = await this.#encoder.encode(frame, this.#imageType);
    const now = performance.now();
    if (answer.status === "failed") {
      // The encoder gave up: the video keeps what it already encoded, and
      // says it ended there.
      this.#frames.encoderFailed(now);
      return;
    }
    if (!this.#frames.sized(answer.width, answer.height, now)) return;
    if (answer.status === "encoded") this.#frames.keep(answer.chunks, now);
  }
}

/**
 * A base64 frame's size, read from its first bytes: a JPEG's frame header
 * sits after its tables, well inside them, so the whole frame is decoded only
 * when it does not.
 */
function frameSize(image: string): { readonly width: number; readonly height: number } | undefined {
  return (
    browserRecordingFrameSize(Buffer.from(image.slice(0, 8_192), "base64")) ??
    browserRecordingFrameSize(Buffer.from(image, "base64"))
  );
}

function readEncodeAnswer(answer: unknown): BrowserRecordingEncodeAnswer {
  if (typeof answer !== "object" || answer === null) return { status: "failed" };
  const status: unknown = Reflect.get(answer, "status");
  const width: unknown = Reflect.get(answer, "width");
  const height: unknown = Reflect.get(answer, "height");
  if (
    (status !== "encoded" && status !== "resized") ||
    !Number.isInteger(width) ||
    !Number.isInteger(height)
  ) {
    return { status: "failed" };
  }
  const size = { width: width as number, height: height as number };
  return status === "resized"
    ? { status, ...size }
    : { status, ...size, chunks: readChunks(Reflect.get(answer, "chunks")) };
}

/**
 * The poster is kept only when it is a JPEG of a tile's size: anything else
 * the page answered is dropped, and the tile shows its play mark.
 */
function readPoster(value: unknown): Uint8Array | undefined {
  if (
    typeof value !== "string" ||
    value.length > Math.ceil(BROWSER_RECORDING_POSTER_MAX_BYTES / 3) * 4
  )
    return undefined;
  const bytes = Uint8Array.from(Buffer.from(value, "base64"));
  return isBrowserRecordingPoster(bytes) ? bytes : undefined;
}

function readChunks(value: unknown): ReadonlyArray<BrowserRecordingChunk> {
  if (!Array.isArray(value)) return [];
  const chunks: BrowserRecordingChunk[] = [];
  for (const entry of value as ReadonlyArray<unknown>) {
    if (typeof entry !== "object" || entry === null) continue;
    const data: unknown = Reflect.get(entry, "data");
    const timestampMs: unknown = Reflect.get(entry, "timestampMs");
    const keyFrame: unknown = Reflect.get(entry, "keyFrame");
    if (typeof data !== "string" || !Number.isInteger(timestampMs) || typeof keyFrame !== "boolean")
      continue;
    chunks.push({
      data: Uint8Array.from(Buffer.from(data, "base64")),
      timestampMs: timestampMs as number,
      keyFrame,
    });
  }
  return chunks;
}
