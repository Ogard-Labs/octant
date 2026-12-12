import type { BrowserRecordingFrameRate, BrowserRecordingTruncation } from "@octant/contracts";
import {
  DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES,
  MAX_BROWSER_RECORDING_BYTES,
} from "@octant/contracts";
import { originAllowed } from "./browserAutomationPolicy";

/**
 * A Browser recording as a WebM video: the page's own screencast frames,
 * sampled at the recording's frame rate, encoded by the Browser's own video
 * encoder in a blank page of Octant's, and written here into one file with
 * one video track and no audio.
 *
 * Rationale: GitHub plays a `.webm` dragged into a pull request, and a video
 * encoder compresses a page that barely changes far better than an animated
 * PNG of whole frames, so a recording is bounded by its size alone. The
 * encoding itself stays in the Browser (VP9, else VP8), so Octant carries no
 * codec; this module only frames the encoder's chunks.
 */

/** The longest stretch between two keyframes, so a player can seek and a cluster stays short. */
export const BROWSER_RECORDING_KEYFRAME_INTERVAL_MS = 5_000;

/** The Matroska codec ids a recording may carry. */
export type BrowserRecordingCodec = "V_VP9" | "V_VP8";

/** One encoded frame, as the encoder hands it back. */
export interface BrowserRecordingChunk {
  readonly data: Uint8Array;
  /** From the recording's start, in whole milliseconds. */
  readonly timestampMs: number;
  readonly keyFrame: boolean;
}

/** A WebM file's worth of encoded frames and what the track holds. */
export interface BrowserRecordingVideo {
  readonly codec: BrowserRecordingCodec;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
  /** In order; the first must be a keyframe. */
  readonly chunks: ReadonlyArray<BrowserRecordingChunk>;
}

/**
 * The WebM file of `video`: an EBML header, then a segment holding a seek
 * head, the segment info, one video track, a cluster per keyframe, and the
 * cues that point at each cluster so a player can seek. A cluster starts at
 * every keyframe, and keyframes come at least every
 * `BROWSER_RECORDING_KEYFRAME_INTERVAL_MS`, so a block's time inside its
 * cluster always fits the 16 bits a simple block gives it.
 */
export function encodeBrowserRecordingWebm(video: BrowserRecordingVideo): Uint8Array {
  const first = video.chunks[0];
  if (first === undefined) throw new Error("A video needs at least one frame.");
  if (!first.keyFrame) throw new Error("A video starts with a keyframe.");
  const header = element(EBML, [
    uintElement(EBML_VERSION, 1),
    uintElement(EBML_READ_VERSION, 1),
    uintElement(EBML_MAX_ID_LENGTH, 4),
    uintElement(EBML_MAX_SIZE_LENGTH, 8),
    stringElement(DOC_TYPE, "webm"),
    uintElement(DOC_TYPE_VERSION, 4),
    uintElement(DOC_TYPE_READ_VERSION, 2),
  ]);
  const info = element(INFO, [
    uintElement(TIMESTAMP_SCALE, 1_000_000),
    floatElement(DURATION, Math.max(1, video.durationMs)),
    stringElement(MUXING_APP, "Octant"),
    stringElement(WRITING_APP, "Octant"),
  ]);
  const tracks = element(TRACKS, [
    element(TRACK_ENTRY, [
      uintElement(TRACK_NUMBER, 1),
      uintElement(TRACK_UID, 1),
      uintElement(TRACK_TYPE, 1),
      uintElement(FLAG_LACING, 0),
      stringElement(CODEC_ID, video.codec),
      element(VIDEO, [
        uintElement(PIXEL_WIDTH, video.width),
        uintElement(PIXEL_HEIGHT, video.height),
      ]),
    ]),
  ]);
  // Each cluster is kept as its parts, the frames' own bytes among them, and
  // the file is written once at the end: joining each cluster, then the
  // segment, then the file, copied a video of up to 200 MiB three times over.
  const clusters: Array<{
    readonly timestampMs: number;
    readonly parts: ReadonlyArray<Uint8Array>;
    readonly length: number;
  }> = [];
  let open: { timestampMs: number; parts: Uint8Array[]; length: number } | undefined;
  const close = () => {
    if (open === undefined) return;
    const timestamp = uintElement(CLUSTER_TIMESTAMP, open.timestampMs);
    const length = timestamp.length + open.length;
    const head = joined([Uint8Array.from(CLUSTER), elementSize(length)]);
    clusters.push({
      timestampMs: open.timestampMs,
      parts: [head, timestamp, ...open.parts],
      length: head.length + length,
    });
  };
  for (const chunk of video.chunks) {
    if (open === undefined || chunk.keyFrame || chunk.timestampMs - open.timestampMs > 0x7fff) {
      close();
      open = { timestampMs: chunk.timestampMs, parts: [], length: 0 };
    }
    for (const part of simpleBlock(chunk, chunk.timestampMs - open.timestampMs)) {
      open.parts.push(part);
      open.length += part.length;
    }
  }
  close();
  const seekHeadLength = seekHead(0, 0, 0).length;
  const clustersStart = seekHeadLength + info.length + tracks.length;
  let position = clustersStart;
  const cuePoints: Uint8Array[] = [];
  for (const cluster of clusters) {
    cuePoints.push(
      element(CUE_POINT, [
        uintElement(CUE_TIME, cluster.timestampMs),
        element(CUE_TRACK_POSITIONS, [
          uintElement(CUE_TRACK, 1),
          uintElement(CUE_CLUSTER_POSITION, position),
        ]),
      ]),
    );
    position += cluster.length;
  }
  const cues = element(CUES, cuePoints);
  const segmentLength = position + cues.length;
  return joined([
    header,
    Uint8Array.from(SEGMENT),
    elementSize(segmentLength),
    seekHead(seekHeadLength, seekHeadLength + info.length, position),
    info,
    tracks,
    ...clusters.flatMap((cluster) => cluster.parts),
    cues,
  ]);
}

/**
 * A bound on the file `encodeBrowserRecordingWebm` writes for chunks this
 * long: the fixed header, track and seek head, and for each frame its block
 * header, and for each keyframe a cluster and a cue. A recording stops taking
 * frames before this passes its byte bound.
 */
export function browserRecordingWebmSizeBound(
  chunks: ReadonlyArray<Pick<BrowserRecordingChunk, "data" | "keyFrame">>,
): number {
  return chunks.reduce(
    (total, chunk) =>
      total + chunk.data.length + BLOCK_OVERHEAD + (chunk.keyFrame ? CLUSTER_OVERHEAD : 0),
    FILE_OVERHEAD,
  );
}

/**
 * The first frame of an animated PNG an earlier build kept, as a still PNG:
 * the same chunks without the animation ones, copied whole so every CRC still
 * holds. Such a recording's thumbnail stays still, as a video's does.
 * Undefined when the bytes are not a PNG.
 */
export function browserRecordingStillFrame(bytes: Uint8Array): Uint8Array | undefined {
  for (const [index, value] of PNG_SIGNATURE.entries()) {
    if (bytes[index] !== value) return undefined;
  }
  const parts: Uint8Array[] = [PNG_SIGNATURE];
  let offset = PNG_SIGNATURE.length;
  while (offset + PNG_CHUNK_OVERHEAD <= bytes.length) {
    const length = readUint32(bytes, offset);
    const end = offset + PNG_CHUNK_OVERHEAD + length;
    if (length > 0x7fffffff || end > bytes.length) return undefined;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (!PNG_ANIMATION_CHUNKS.has(type)) parts.push(bytes.subarray(offset, end));
    offset = end;
    if (type === "IEND") return joined(parts);
  }
  return undefined;
}

/**
 * A screencast frame's size in pixels, read from its JPEG frame header or PNG
 * header, so a resized page ends its recording as the first frame of the new
 * size arrives rather than once the encoder is handed it. Undefined when the
 * bytes hold neither header.
 */
export function browserRecordingFrameSize(
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | undefined {
  if (PNG_SIGNATURE.every((value, index) => bytes[index] === value)) {
    if (bytes.length < 24) return undefined;
    return { width: readUint32(bytes, 16), height: readUint32(bytes, 20) };
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;
  while (offset + 9 <= bytes.length) {
    if (bytes[offset] !== 0xff) return undefined;
    const marker = bytes[offset + 1] ?? 0;
    // Fill bytes before a marker.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    // A start-of-frame marker; 0xc4, 0xc8 and 0xcc share the range but are not one.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
      const width = ((bytes[offset + 7] ?? 0) << 8) | (bytes[offset + 8] ?? 0);
      return { width, height };
    }
    if (length < 2) return undefined;
    offset += 2 + length;
  }
  return undefined;
}

/**
 * Whether a frame may join a recording under Strict: the page it shows is on
 * an origin the thread approved, and holds no credential field. A page with
 * no web origin to check (a blank page, the browser's own error page, an
 * address that cannot be read) fails closed, as an unapproved one does,
 * because what it shows cannot be tied to an approval. Outside Strict every
 * frame of the recorded tab is kept and this is not asked.
 */
export function browserRecordingFrameKept(input: {
  readonly pageUrl: string | undefined;
  readonly allowedOrigins: ReadonlyArray<string>;
  readonly credentialField: boolean;
}): boolean {
  if (input.credentialField || input.pageUrl === undefined) return false;
  let protocol: string;
  try {
    protocol = new URL(input.pageUrl).protocol;
  } catch {
    return false;
  }
  if (protocol !== "http:" && protocol !== "https:") return false;
  return originAllowed(input.pageUrl, input.allowedOrigins);
}

/** The bounds one recording keeps to; see the contract's recording constants. */
export interface BrowserRecordingLimits {
  readonly frameRate: BrowserRecordingFrameRate;
  readonly maxBytes: number;
}

/** `maxBytes` is the person's size limit, held to what any reader admits. */
export function browserRecordingLimits(
  frameRate: BrowserRecordingFrameRate,
  maxBytes: number = DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES * 1024 * 1024,
): BrowserRecordingLimits {
  return { frameRate, maxBytes: Math.min(maxBytes, MAX_BROWSER_RECORDING_BYTES) };
}

/** A frame the recording asks the encoder for, in the order it asks. */
export interface BrowserRecordingFrameToEncode {
  /** The screencast's picture, as the page sent it (base64). */
  readonly image: string;
  readonly timestampMs: number;
  readonly keyFrame: boolean;
}

/** What a frame offered to a recording did. */
export type BrowserRecordingOffer =
  /** Held as the newest frame of its interval; nothing is encoded yet. */
  | { readonly status: "held"; readonly encode?: BrowserRecordingFrameToEncode }
  /** Replaced the frame held for the same interval. */
  | { readonly status: "replaced" }
  /** The page looked exactly as it did in the frame before. */
  | { readonly status: "unchanged" }
  /** The recording has stopped taking frames. */
  | { readonly status: "stopped" };

/** A poster is a thumbnail: anything larger is not kept. */
export const BROWSER_RECORDING_POSTER_MAX_BYTES = 256 * 1024;

/**
 * Whether bytes are a poster a recording may keep: a JPEG (its start and end
 * markers) no larger than a thumbnail.
 */
export function isBrowserRecordingPoster(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength > 4 &&
    bytes.byteLength <= BROWSER_RECORDING_POSTER_MAX_BYTES &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[bytes.byteLength - 2] === 0xff &&
    bytes[bytes.byteLength - 1] === 0xd9
  );
}

/** What a finished recording holds. */
export type BrowserRecordingResult =
  | {
      readonly status: "recorded";
      readonly bytes: Uint8Array;
      readonly frames: number;
      readonly durationMs: number;
      readonly truncated?: BrowserRecordingTruncation;
      /**
       * A small JPEG of the first frame encoded, which under Strict has
       * already passed the frame check. Absent when the Browser could not
       * draw one; the tile then shows its play mark.
       */
      readonly poster?: Uint8Array;
    }
  /** No frame was encoded: the page painted nothing while the call ran. */
  | { readonly status: "empty" }
  /**
   * Under Strict, every frame showed a page that holds a credential field or
   * is off the approved origins (or could not be checked), so nothing is kept.
   */
  | { readonly status: "withheld" };

/**
 * The frames of one recording, sampled and bounded. The page's screencast
 * sends a frame whenever it paints; a recording holds the newest frame of each
 * interval of its frame rate (so the last state of an animation survives),
 * skips a frame that repeats the one before, and hands a held frame to the
 * encoder once a later interval begins, so the host holds one raw frame and
 * the encoded chunks, never a run of raw frames. It stops taking frames at the
 * first bound it meets: the encoded size, or a change of frame size the
 * encoder reports. Times are milliseconds on one monotonic clock the runtime
 * supplies.
 */
export class BrowserRecordingFrames {
  readonly #limits: BrowserRecordingLimits;
  readonly #startedAtMs: number;
  readonly #chunks: BrowserRecordingChunk[] = [];
  /** `browserRecordingWebmSizeBound` of the chunks kept so far, kept as they arrive. */
  #sizeBound = browserRecordingWebmSizeBound([]);
  #held: { image: string; readonly slotMs: number } | undefined;
  #lastImage: string | undefined;
  #lastKeyMs: number | undefined;
  #size: { readonly width: number; readonly height: number } | undefined;
  #stoppedAtMs: number | undefined;
  #truncated: BrowserRecordingTruncation | undefined;
  /**
   * A chunk was refused at the byte bound. Every later chunk depends on it,
   * so none is kept, whatever other reason stopped the recording first.
   */
  #sizeExhausted = false;
  #withheld = false;
  #leftOut = false;

  constructor(startedAtMs: number, limits: BrowserRecordingLimits) {
    this.#startedAtMs = startedAtMs;
    this.#limits = limits;
  }

  /** Whether the recording still takes frames. */
  get recording(): boolean {
    return this.#stoppedAtMs === undefined;
  }

  /** The bound or cut that stopped it, if one did. */
  get truncated(): BrowserRecordingTruncation | undefined {
    return this.#truncated;
  }

  offer(image: string, atMs: number): BrowserRecordingOffer {
    if (this.#stoppedAtMs !== undefined) return { status: "stopped" };
    if (image === this.#lastImage) return { status: "unchanged" };
    this.#lastImage = image;
    const interval = 1_000 / this.#limits.frameRate;
    const elapsed = Math.max(0, atMs - this.#startedAtMs);
    const slotMs = Math.round(Math.floor(elapsed / interval) * interval);
    const held = this.#held;
    if (held !== undefined && held.slotMs === slotMs) {
      held.image = image;
      return { status: "replaced" };
    }
    this.#held = { image, slotMs };
    const encode = held === undefined ? undefined : this.#toEncode(held);
    return encode === undefined ? { status: "held" } : { status: "held", encode };
  }

  /**
   * The frame still held, once the recording stops: the page's last state,
   * which no later interval handed to the encoder.
   */
  takeHeld(): BrowserRecordingFrameToEncode | undefined {
    const held = this.#held;
    this.#held = undefined;
    return held === undefined || this.#withheld ? undefined : this.#toEncode(held);
  }

  /**
   * The size of the frames the encoder took. A frame of another size (the
   * page was resized) ends the recording: one video has one size.
   */
  sized(width: number, height: number, atMs: number): boolean {
    if (this.#size === undefined) {
      this.#size = { width, height };
      return true;
    }
    if (this.#size.width === width && this.#size.height === height) return true;
    this.#held = undefined;
    this.stop(atMs, "viewport-changed");
    return false;
  }

  /**
   * Keep what the encoder handed back. A chunk that would take the file past
   * its byte bound ends the recording without it, and every chunk after it
   * is dropped too, since each depends on the one before.
   */
  keep(chunks: ReadonlyArray<BrowserRecordingChunk>, atMs: number): void {
    if (this.#withheld || this.#sizeExhausted) return;
    for (const chunk of chunks) {
      if (this.#chunks.length === 0 && !chunk.keyFrame) continue;
      const grown = this.#sizeBound + browserRecordingWebmSizeBound([chunk]) - FILE_OVERHEAD;
      if (grown > this.#limits.maxBytes) {
        this.#sizeExhausted = true;
        this.#held = undefined;
        // A size bound met after a stop still names why the video is short.
        if (this.#stoppedAtMs === undefined) this.stop(atMs, "size-limit");
        else this.#truncated ??= "size-limit";
        return;
      }
      this.#chunks.push(chunk);
      this.#sizeBound = grown;
    }
  }

  /**
   * Stop taking frames. A reason says the recording was cut short by a bound;
   * none is the call it covered ending. The first stop wins.
   */
  stop(atMs: number, reason?: BrowserRecordingTruncation): void {
    if (this.#stoppedAtMs !== undefined) return;
    this.#stoppedAtMs = atMs;
    this.#truncated = reason;
  }

  /**
   * The video encoder failed: the video ends at the last chunk it handed
   * back, and says so. A failure after a stop still names why the video is
   * short, since the frames the encoder still held are lost; only the byte
   * bound, which already dropped every later chunk, stays its reason.
   */
  encoderFailed(atMs: number): void {
    this.#held = undefined;
    if (this.#stoppedAtMs === undefined) this.stop(atMs, "encoder-failed");
    else if (!this.#sizeExhausted) this.#truncated = "encoder-failed";
  }

  /**
   * Under Strict, the frame that just arrived showed a page holding a
   * credential field, off the approved origins, or one that could not be
   * checked, so it is not kept. The frame before it stays on screen in its
   * place, as a screenshot of that page would be withheld and the pages
   * around it kept.
   */
  leaveOut(): void {
    if (this.#stoppedAtMs === undefined) this.#leftOut = true;
  }

  /** Drop every frame: the recording is discarded rather than built. */
  withhold(atMs: number): void {
    this.#withheld = true;
    this.#held = undefined;
    this.#chunks.length = 0;
    this.#sizeBound = FILE_OVERHEAD;
    this.stop(atMs);
  }

  /** The video, written once the recording has stopped (it stops here if not). */
  finish(atMs: number, codec: BrowserRecordingCodec): BrowserRecordingResult {
    this.stop(atMs);
    if (this.#withheld) return { status: "withheld" };
    const size = this.#size;
    const last = this.#chunks.at(-1);
    if (size === undefined || last === undefined) {
      return { status: this.#leftOut ? "withheld" : "empty" };
    }
    const interval = Math.round(1_000 / this.#limits.frameRate);
    const stoppedMs = Math.round(Math.max(0, (this.#stoppedAtMs ?? atMs) - this.#startedAtMs));
    // A recording cut short by its size or its encoder ends at its last
    // frame kept, not at the stop that came later.
    const durationMs =
      this.#truncated === "size-limit" || this.#truncated === "encoder-failed"
        ? last.timestampMs + interval
        : Math.max(last.timestampMs + interval, stoppedMs);
    return {
      status: "recorded",
      bytes: encodeBrowserRecordingWebm({
        codec,
        width: size.width,
        height: size.height,
        durationMs,
        chunks: this.#chunks,
      }),
      frames: this.#chunks.length,
      durationMs,
      ...(this.#truncated === undefined ? {} : { truncated: this.#truncated }),
    };
  }

  #toEncode(held: {
    readonly image: string;
    readonly slotMs: number;
  }): BrowserRecordingFrameToEncode {
    const keyFrame =
      this.#lastKeyMs === undefined ||
      held.slotMs - this.#lastKeyMs >= BROWSER_RECORDING_KEYFRAME_INTERVAL_MS;
    if (keyFrame) this.#lastKeyMs = held.slotMs;
    return { image: held.image, timestampMs: held.slotMs, keyFrame };
  }
}

// Matroska element ids, as their encoded bytes (the id keeps its length marker).
const EBML = [0x1a, 0x45, 0xdf, 0xa3];
const EBML_VERSION = [0x42, 0x86];
const EBML_READ_VERSION = [0x42, 0xf7];
const EBML_MAX_ID_LENGTH = [0x42, 0xf2];
const EBML_MAX_SIZE_LENGTH = [0x42, 0xf3];
const DOC_TYPE = [0x42, 0x82];
const DOC_TYPE_VERSION = [0x42, 0x87];
const DOC_TYPE_READ_VERSION = [0x42, 0x85];
const SEGMENT = [0x18, 0x53, 0x80, 0x67];
const SEEK_HEAD = [0x11, 0x4d, 0x9b, 0x74];
const SEEK = [0x4d, 0xbb];
const SEEK_ID = [0x53, 0xab];
const SEEK_POSITION = [0x53, 0xac];
const INFO = [0x15, 0x49, 0xa9, 0x66];
const TIMESTAMP_SCALE = [0x2a, 0xd7, 0xb1];
const DURATION = [0x44, 0x89];
const MUXING_APP = [0x4d, 0x80];
const WRITING_APP = [0x57, 0x41];
const TRACKS = [0x16, 0x54, 0xae, 0x6b];
const TRACK_ENTRY = [0xae];
const TRACK_NUMBER = [0xd7];
const TRACK_UID = [0x73, 0xc5];
const TRACK_TYPE = [0x83];
const FLAG_LACING = [0x9c];
const CODEC_ID = [0x86];
const VIDEO = [0xe0];
const PIXEL_WIDTH = [0xb0];
const PIXEL_HEIGHT = [0xba];
const CLUSTER = [0x1f, 0x43, 0xb6, 0x75];
const CLUSTER_TIMESTAMP = [0xe7];
const SIMPLE_BLOCK = [0xa3];
const CUES = [0x1c, 0x53, 0xbb, 0x6b];
const CUE_POINT = [0xbb];
const CUE_TIME = [0xb3];
const CUE_TRACK_POSITIONS = [0xb7];
const CUE_TRACK = [0xf7];
const CUE_CLUSTER_POSITION = [0xf1];

/** Header, seek head, info and track, with room to spare. */
const FILE_OVERHEAD = 512;
/** A simple block's id, its size (at most 8 bytes), track number, time and flags. */
const BLOCK_OVERHEAD = 13;
/** A cluster's id, size and time, and its cue point. */
const CLUSTER_OVERHEAD = 64;

/**
 * The seek head, with every position written as 8 bytes so its length does
 * not depend on the positions it holds. Positions count from the start of the
 * segment's data.
 */
function seekHead(infoAt: number, tracksAt: number, cuesAt: number): Uint8Array {
  const seek = (id: ReadonlyArray<number>, at: number) =>
    element(SEEK, [
      element(SEEK_ID, [Uint8Array.from(id)]),
      element(SEEK_POSITION, [fixedUint(at, 8)]),
    ]);
  return element(SEEK_HEAD, [seek(INFO, infoAt), seek(TRACKS, tracksAt), seek(CUES, cuesAt)]);
}

/** A simple block as its parts: its header, then the frame's own bytes, not copied. */
function simpleBlock(chunk: BrowserRecordingChunk, relativeMs: number): ReadonlyArray<Uint8Array> {
  const head = new Uint8Array(4);
  head[0] = 0x81; // track 1, as a one-byte variable-length integer
  head[1] = (relativeMs >> 8) & 0xff;
  head[2] = relativeMs & 0xff;
  head[3] = chunk.keyFrame ? 0x80 : 0x00;
  return [
    Uint8Array.from(SIMPLE_BLOCK),
    elementSize(head.length + chunk.data.length),
    head,
    chunk.data,
  ];
}

function element(id: ReadonlyArray<number>, children: ReadonlyArray<Uint8Array>): Uint8Array {
  const length = children.reduce((total, child) => total + child.length, 0);
  return joined([Uint8Array.from(id), elementSize(length), ...children]);
}

function uintElement(id: ReadonlyArray<number>, value: number): Uint8Array {
  let width = 1;
  while (width < 8 && value >= 2 ** (8 * width)) width += 1;
  return element(id, [fixedUint(value, width)]);
}

function floatElement(id: ReadonlyArray<number>, value: number): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value);
  return element(id, [bytes]);
}

function stringElement(id: ReadonlyArray<number>, value: string): Uint8Array {
  return element(id, [Uint8Array.from(value, (character) => character.charCodeAt(0))]);
}

function fixedUint(value: number, width: number): Uint8Array {
  const bytes = new Uint8Array(width);
  let rest = value;
  for (let index = width - 1; index >= 0; index -= 1) {
    bytes[index] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  return bytes;
}

/** An element's data size as the shortest variable-length integer that holds it. */
function elementSize(length: number): Uint8Array {
  let width = 1;
  // All ones in a width is reserved for an unknown size.
  while (width < 8 && length >= 2 ** (7 * width) - 1) width += 1;
  const bytes = fixedUint(length, width);
  bytes[0] = (bytes[0] ?? 0) | (0x80 >> (width - 1));
  return bytes;
}

const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const PNG_CHUNK_OVERHEAD = 12;
/** The chunks that make a PNG move; without them a viewer shows the first frame. */
const PNG_ANIMATION_CHUNKS: ReadonlySet<string> = new Set(["acTL", "fcTL", "fdAT"]);

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function joined(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
