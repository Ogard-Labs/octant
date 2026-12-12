import { describe, expect, it } from "vitest";
import {
  browserRecordingFrameSize,
  BrowserRecordingFrames,
  browserRecordingFrameKept,
  browserRecordingLimits,
  browserRecordingStillFrame,
  encodeBrowserRecordingWebm,
  type BrowserRecordingChunk,
  type BrowserRecordingFrameToEncode,
  type BrowserRecordingLimits,
} from "./browserRecording";

/** One EBML element as a reader finds it. */
interface ParsedElement {
  readonly id: number;
  readonly data: Uint8Array;
  readonly children?: ReadonlyArray<ParsedElement>;
}

/** Elements whose data is more elements, as a WebM player descends into them. */
const MASTER = new Set([
  0x1a45dfa3, 0x18538067, 0x114d9b74, 0x4dbb, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0x1f43b675,
  0x1c53bb6b, 0xbb, 0xb7,
]);

function readVint(bytes: Uint8Array, offset: number, keepMarker: boolean) {
  const first = bytes[offset] ?? 0;
  let width = 1;
  while (width <= 8 && (first & (0x80 >> (width - 1))) === 0) width += 1;
  if (width > 8) throw new Error("not a variable-length integer");
  let value = keepMarker ? first : first & (0xff >> width);
  for (let index = 1; index < width; index += 1) value = value * 256 + (bytes[offset + index] ?? 0);
  return { value, width };
}

/** Read every element, refusing one that runs past its parent: a player would refuse it too. */
function parseEbml(bytes: Uint8Array, start = 0, end = bytes.length): ReadonlyArray<ParsedElement> {
  const out: ParsedElement[] = [];
  let offset = start;
  while (offset < end) {
    const id = readVint(bytes, offset, true);
    const size = readVint(bytes, offset + id.width, false);
    const dataStart = offset + id.width + size.width;
    const dataEnd = dataStart + size.value;
    if (dataEnd > end) throw new Error(`element ${id.value.toString(16)} runs past its parent`);
    out.push({
      id: id.value,
      data: bytes.subarray(dataStart, dataEnd),
      ...(MASTER.has(id.value) ? { children: parseEbml(bytes, dataStart, dataEnd) } : {}),
    });
    offset = dataEnd;
  }
  return out;
}

function child(element: ParsedElement | undefined, id: number): ParsedElement {
  const found = element?.children?.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`no element ${id.toString(16)}`);
  return found;
}

function uint(element: ParsedElement): number {
  return element.data.reduce((value, byte) => value * 256 + byte, 0);
}

/** What a player reads from a recording: codec, size, length, and each frame's time and kind. */
function readWebm(bytes: Uint8Array) {
  const [header, segment] = parseEbml(bytes);
  if (header === undefined || segment === undefined) throw new Error("no segment");
  const docType = new TextDecoder().decode(child(header, 0x4282).data);
  const info = child(segment, 0x1549a966);
  const track = child(child(segment, 0x1654ae6b), 0xae);
  const video = child(track, 0xe0);
  const blocks: Array<{ timestampMs: number; keyFrame: boolean; data: Uint8Array }> = [];
  const clusters = (segment.children ?? []).filter((element) => element.id === 0x1f43b675);
  for (const cluster of clusters) {
    const base = uint(child(cluster, 0xe7));
    for (const block of cluster.children ?? []) {
      if (block.id !== 0xa3) continue;
      const relative = new DataView(block.data.buffer, block.data.byteOffset).getInt16(1);
      blocks.push({
        timestampMs: base + relative,
        keyFrame: ((block.data[3] ?? 0) & 0x80) !== 0,
        data: block.data.subarray(4),
      });
    }
  }
  // Every cue points at a cluster's start, counted from the segment's data.
  const segmentDataStart = bytes.length - segment.data.length;
  const cues = (child(segment, 0x1c53bb6b).children ?? []).map((point) => {
    const position = uint(child(child(point, 0xb7), 0xf1));
    return readVint(bytes, segmentDataStart + position, true).value;
  });
  return {
    docType,
    codec: new TextDecoder().decode(child(track, 0x86).data),
    width: uint(child(video, 0xb0)),
    height: uint(child(video, 0xba)),
    durationMs: new DataView(
      child(info, 0x4489).data.buffer,
      child(info, 0x4489).data.byteOffset,
    ).getFloat64(0),
    blocks,
    clusters: clusters.length,
    cues,
  };
}

const limits = (overrides: Partial<BrowserRecordingLimits> = {}): BrowserRecordingLimits => ({
  ...browserRecordingLimits(30),
  ...overrides,
});

/** What a stand-in encoder hands back for a frame: one chunk of a fixed size. */
function encoded(frame: BrowserRecordingFrameToEncode, size = 100): BrowserRecordingChunk {
  return {
    data: new Uint8Array(size).fill(frame.keyFrame ? 1 : 2),
    timestampMs: frame.timestampMs,
    keyFrame: frame.keyFrame,
  };
}

/** Offer frames at the given times and encode what the recording lets go, as a runtime does. */
function record(frames: BrowserRecordingFrames, times: ReadonlyArray<number>, size = 100) {
  for (const [index, atMs] of times.entries()) {
    const offer = frames.offer(`frame-${index}`, atMs);
    if (offer.status === "held" && offer.encode !== undefined) {
      if (frames.sized(320, 200, atMs)) frames.keep([encoded(offer.encode, size)], atMs);
    }
  }
}

function finishRecording(frames: BrowserRecordingFrames, atMs: number, size = 100) {
  const held = frames.takeHeld();
  if (held !== undefined && frames.sized(320, 200, atMs)) frames.keep([encoded(held, size)], atMs);
  return frames.finish(atMs, "V_VP9");
}

describe("encodeBrowserRecordingWebm", () => {
  it("writes a WebM a parser reads back with the right codec, size, frame times and length", () => {
    const chunks: BrowserRecordingChunk[] = [
      { data: Uint8Array.of(1, 2, 3), timestampMs: 0, keyFrame: true },
      { data: Uint8Array.of(4, 5), timestampMs: 33, keyFrame: false },
      { data: Uint8Array.of(6), timestampMs: 5_000, keyFrame: true },
      { data: Uint8Array.of(7, 8), timestampMs: 5_033, keyFrame: false },
    ];
    const bytes = encodeBrowserRecordingWebm({
      codec: "V_VP8",
      width: 1_441,
      height: 901,
      durationMs: 5_066,
      chunks,
    });
    const read = readWebm(bytes);
    expect(read.docType).toBe("webm");
    expect(read.codec).toBe("V_VP8");
    expect([read.width, read.height]).toEqual([1_441, 901]);
    expect(read.durationMs).toBe(5_066);
    expect(read.blocks.map(({ timestampMs, keyFrame }) => [timestampMs, keyFrame])).toEqual([
      [0, true],
      [33, false],
      [5_000, true],
      [5_033, false],
    ]);
    expect(read.blocks.map((block) => [...block.data])).toEqual(
      chunks.map((chunk) => [...chunk.data]),
    );
    // A cluster per keyframe, each named by a cue.
    expect(read.clusters).toBe(2);
    expect(read.cues).toEqual([0x1f43b675, 0x1f43b675]);
  });

  it("refuses a video that does not start with a keyframe", () => {
    expect(() =>
      encodeBrowserRecordingWebm({
        codec: "V_VP9",
        width: 2,
        height: 2,
        durationMs: 1,
        chunks: [{ data: Uint8Array.of(1), timestampMs: 0, keyFrame: false }],
      }),
    ).toThrow();
  });
});

describe("browserRecordingStillFrame", () => {
  it("keeps the first frame of an older animated PNG as a still picture", () => {
    const chunk = (type: string, data: ReadonlyArray<number>) => {
      const body = Uint8Array.from(
        [...type].map((character) => character.charCodeAt(0)).concat(data),
      );
      const out = new Uint8Array(12 + data.length);
      new DataView(out.buffer).setUint32(0, data.length);
      out.set(body, 4);
      return out;
    };
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const parts = [
      Uint8Array.from(signature),
      chunk(
        "IHDR",
        Array.from({ length: 13 }, () => 1),
      ),
      chunk("acTL", [0, 0, 0, 2, 0, 0, 0, 0]),
      chunk(
        "fcTL",
        Array.from({ length: 26 }, () => 0),
      ),
      chunk("IDAT", [9, 9]),
      chunk(
        "fcTL",
        Array.from({ length: 26 }, () => 0),
      ),
      chunk("fdAT", [0, 0, 0, 2, 8]),
      chunk("IEND", []),
    ];
    const apng = Uint8Array.from(parts.flatMap((part) => [...part]));
    const still = browserRecordingStillFrame(apng);
    const stillParts = [parts[0], parts[1], parts[4], parts[7]].flatMap((part) => [
      ...(part ?? []),
    ]);
    expect(still === undefined ? undefined : [...still]).toEqual(stillParts);
    expect(browserRecordingStillFrame(Uint8Array.of(1, 2, 3))).toBeUndefined();
  });
});

describe("browserRecordingFrameSize", () => {
  it("reads a JPEG frame's size past its tables, and a PNG's from its header", () => {
    const jpeg = Uint8Array.from([
      0xff, 0xd8,
      // A quantization table segment before the frame header.
      0xff, 0xdb, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0xd0, 0x05, 0x00,
      0x03,
    ]);
    expect(browserRecordingFrameSize(jpeg)).toEqual({ width: 1280, height: 720 });
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    png.set([0, 0, 1, 0x41, 0, 0, 0, 0xc9], 16);
    expect(browserRecordingFrameSize(png)).toEqual({ width: 321, height: 201 });
    expect(browserRecordingFrameSize(Uint8Array.from([1, 2, 3]))).toBeUndefined();
  });
});

describe("browserRecordingFrameKept", () => {
  const approved = ["https://shop.example.com"];
  const kept = (pageUrl: string | undefined, credentialField = false) =>
    browserRecordingFrameKept({ pageUrl, allowedOrigins: approved, credentialField });

  it("keeps a frame of a page on an origin the thread approved", () => {
    expect(kept("https://shop.example.com/cart?item=2")).toBe(true);
  });

  it("leaves out a frame of a page on any origin the thread did not approve", () => {
    expect(kept("https://other.example.com/")).toBe(false);
    expect(kept("https://shop.example.com:8443/")).toBe(false);
    expect(kept("http://localhost:5173/")).toBe(false);
  });

  it("leaves out a frame whose page has no origin that can be checked", () => {
    for (const pageUrl of [
      undefined,
      "",
      "about:blank",
      "chrome-error://chromewebdata/",
      "data:text/html,hi",
      "file:///etc/hosts",
      "not a url",
    ]) {
      expect(kept(pageUrl), String(pageUrl)).toBe(false);
    }
  });

  it("leaves out a frame of an approved page that holds a credential field", () => {
    expect(kept("https://shop.example.com/sign-in", true)).toBe(false);
  });
});

describe("BrowserRecordingFrames", () => {
  it("holds the newest frame of each interval and hands it to the encoder when the next begins", () => {
    const frames = new BrowserRecordingFrames(1_000, limits());
    expect(frames.offer("a", 1_000)).toEqual({ status: "held" });
    expect(frames.offer("b", 1_010)).toEqual({ status: "replaced" });
    expect(frames.offer("c", 1_040)).toEqual({
      status: "held",
      encode: { image: "b", timestampMs: 0, keyFrame: true },
    });
    expect(frames.offer("d", 1_100)).toEqual({
      status: "held",
      encode: { image: "c", timestampMs: 33, keyFrame: false },
    });
    expect(frames.takeHeld()).toEqual({ image: "d", timestampMs: 100, keyFrame: false });
  });

  it("takes frames at 60 a second when set", () => {
    const frames = new BrowserRecordingFrames(0, limits({ frameRate: 60 }));
    frames.offer("a", 0);
    const second = frames.offer("b", 17);
    expect(second).toEqual({
      status: "held",
      encode: { image: "a", timestampMs: 0, keyFrame: true },
    });
    expect(frames.takeHeld()?.timestampMs).toBe(17);
  });

  it("skips a frame that shows the page exactly as before", () => {
    const frames = new BrowserRecordingFrames(0, limits());
    frames.offer("same", 0);
    expect(frames.offer("same", 100)).toEqual({ status: "unchanged" });
  });

  it("asks for a keyframe at least every five seconds", () => {
    const frames = new BrowserRecordingFrames(0, limits());
    const asked: BrowserRecordingFrameToEncode[] = [];
    for (let atMs = 0; atMs <= 12_000; atMs += 1_000) {
      const offer = frames.offer(`frame-${atMs}`, atMs);
      if (offer.status === "held" && offer.encode !== undefined) asked.push(offer.encode);
    }
    expect(asked.filter((frame) => frame.keyFrame).map((frame) => frame.timestampMs)).toEqual([
      0, 5_000, 10_000,
    ]);
  });

  it("keeps taking frames past 60 seconds", () => {
    const frames = new BrowserRecordingFrames(0, limits());
    record(
      frames,
      Array.from({ length: 200 }, (_, index) => index * 1_000),
    );
    const result = finishRecording(frames, 200_000);
    if (result.status !== "recorded") throw new Error(result.status);
    expect(result.frames).toBe(200);
    expect(result.durationMs).toBe(200_000);
    expect(result.truncated).toBeUndefined();
    expect(readWebm(result.bytes).blocks).toHaveLength(200);
  });

  it("stops at the person's size limit, 50 MiB unless they lift it, and names the size bound", () => {
    expect(browserRecordingLimits(30).maxBytes).toBe(50 * 1024 * 1024);
    expect(browserRecordingLimits(30, 200 * 1024 * 1024).maxBytes).toBe(200 * 1024 * 1024);
    // Never past what every store, route and reader of a recording admits.
    expect(browserRecordingLimits(30, 1024 * 1024 * 1024).maxBytes).toBe(200 * 1024 * 1024);
    const frames = new BrowserRecordingFrames(0, limits({ maxBytes: 10_000 }));
    record(
      frames,
      Array.from({ length: 50 }, (_, index) => index * 100),
      1_000,
    );
    expect(frames.recording).toBe(false);
    const result = finishRecording(frames, 5_000, 1_000);
    if (result.status !== "recorded") throw new Error(result.status);
    expect(result.truncated).toBe("size-limit");
    expect(result.bytes.length).toBeLessThanOrEqual(10_000);
    // The video ends at its last frame kept, not at the stop that came later.
    const read = readWebm(result.bytes);
    expect(result.durationMs).toBe((read.blocks.at(-1)?.timestampMs ?? 0) + 33);
    expect(read.blocks).toHaveLength(result.frames);
  });

  it("keeps no chunk after one the size limit refused, though a resize stopped it first", () => {
    const frames = new BrowserRecordingFrames(0, limits({ maxBytes: 1_000 }));
    record(frames, [0, 100]);
    frames.stop(150, "viewport-changed");
    const kept = (atMs: number, size: number) =>
      frames.keep([{ data: new Uint8Array(size), timestampMs: atMs, keyFrame: false }], atMs);
    kept(160, 2_000);
    kept(170, 10);
    const result = frames.finish(200, "V_VP9");
    if (result.status !== "recorded") throw new Error(result.status);
    expect(result.frames).toBe(1);
    expect(result.truncated).toBe("viewport-changed");
  });

  it("ends at the last frame of the old size when the page is resized", () => {
    const frames = new BrowserRecordingFrames(0, limits());
    record(frames, [0, 100, 200]);
    const offer = frames.offer("bigger", 300);
    if (offer.status !== "held" || offer.encode === undefined) throw new Error("not handed on");
    expect(frames.sized(640, 400, 300)).toBe(false);
    const result = frames.finish(400, "V_VP9");
    if (result.status !== "recorded") throw new Error(result.status);
    expect(result.truncated).toBe("viewport-changed");
    expect(readWebm(result.bytes).width).toBe(320);
  });

  it("keeps nothing when every frame was left out, or when it is discarded", () => {
    const leftOut = new BrowserRecordingFrames(0, limits());
    leftOut.leaveOut();
    expect(finishRecording(leftOut, 1_000)).toEqual({ status: "withheld" });
    const discarded = new BrowserRecordingFrames(0, limits());
    record(discarded, [0, 100]);
    discarded.withhold(200);
    expect(discarded.finish(300, "V_VP9")).toEqual({ status: "withheld" });
  });

  it("reports an empty recording when the page painted nothing", () => {
    expect(new BrowserRecordingFrames(0, limits()).finish(1_000, "V_VP9")).toEqual({
      status: "empty",
    });
  });
});
