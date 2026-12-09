import { BrowserRecordingFrames, browserRecordingLimits } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { BrowserRecordingVideo, type BrowserRecordingEncoder } from "./browserRecordingEncoder";

/** A JPEG start and frame header `width` by 1 pixels, then a count so each frame differs. */
function frame(width: number, count: number): string {
  return Buffer.from([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    0x00,
    0x01,
    width >> 8,
    width & 0xff,
    0x03,
    ...Array.from({ length: 9 }, () => 0),
    count,
  ]).toString("base64");
}

describe("BrowserRecordingVideo", () => {
  it("flushes the encoder only after the frame it is still encoding, even when the stop stopped waiting", async () => {
    const calls: string[] = [];
    let release = (): void => undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const encoder: BrowserRecordingEncoder = {
      codec: "V_VP9",
      async encode(toEncode) {
        calls.push(`encode ${String(toEncode.timestampMs)}`);
        // The first frame is slow to encode, as a large page's is.
        if (toEncode.timestampMs === 0) await slow;
        calls.push(`encoded ${String(toEncode.timestampMs)}`);
        return {
          status: "encoded",
          width: 2,
          height: 1,
          chunks: [
            { data: new Uint8Array([1]), timestampMs: toEncode.timestampMs, keyFrame: true },
          ],
        };
      },
      async finish() {
        calls.push("finish");
        return { status: "encoded", chunks: [] };
      },
    };
    const video = new BrowserRecordingVideo(
      new BrowserRecordingFrames(0, browserRecordingLimits(30)),
      encoder,
      "image/jpeg",
    );
    await video.offer(frame(2, 1), 0);
    // The second frame's interval lets the first go to the encoder; this call
    // is left running, as a stop that waited a second for it would leave it.
    const offering = video.offer(frame(2, 2), 40);
    const finishing = video.finish(80);
    await Promise.resolve();
    release();
    await offering;
    const result = await finishing;

    expect(calls).toEqual(["encode 0", "encoded 0", "encode 33", "encoded 33", "finish"]);
    expect(result).toMatchObject({ status: "recorded", frames: 2 });
  });

  it("keeps the poster the encoder drew with a recorded video, and none with an empty one", async () => {
    const poster = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
    const encoder = (): BrowserRecordingEncoder => ({
      codec: "V_VP9",
      async encode(toEncode) {
        return {
          status: "encoded",
          width: 2,
          height: 1,
          chunks: [
            { data: new Uint8Array([1]), timestampMs: toEncode.timestampMs, keyFrame: true },
          ],
        };
      },
      async finish() {
        return { status: "encoded", chunks: [], poster };
      },
    });
    const recorded = new BrowserRecordingVideo(
      new BrowserRecordingFrames(0, browserRecordingLimits(30)),
      encoder(),
      "image/jpeg",
    );
    await recorded.offer(frame(2, 1), 0);
    expect(await recorded.finish(40)).toMatchObject({ status: "recorded", poster });

    const empty = new BrowserRecordingVideo(
      new BrowserRecordingFrames(0, browserRecordingLimits(30)),
      encoder(),
      "image/jpeg",
    );
    expect(await empty.finish(40)).toEqual({ status: "empty" });
  });

  it("ends at a frame of another size as it arrives, after encoding the one still held", async () => {
    const encoded: number[] = [];
    const encoder: BrowserRecordingEncoder = {
      codec: "V_VP9",
      async encode(toEncode) {
        encoded.push(toEncode.timestampMs);
        return {
          status: "encoded",
          width: 2,
          height: 1,
          chunks: [
            {
              data: new Uint8Array([1]),
              timestampMs: toEncode.timestampMs,
              keyFrame: toEncode.keyFrame,
            },
          ],
        };
      },
      async finish() {
        return { status: "encoded", chunks: [] };
      },
    };
    const frames = new BrowserRecordingFrames(0, browserRecordingLimits(30));
    const video = new BrowserRecordingVideo(frames, encoder, "image/jpeg");
    expect(await video.offer(frame(2, 1), 0)).toBe("kept");
    expect(await video.offer(frame(3, 2), 10)).toBe("stopped");
    const result = await video.finish(20);

    expect(encoded).toEqual([0]);
    expect(result).toMatchObject({ status: "recorded", frames: 1, truncated: "viewport-changed" });
  });

  it("says the encoder failed when a frame fails part way, and keeps what it encoded before", async () => {
    const encoder: BrowserRecordingEncoder = {
      codec: "V_VP9",
      async encode(toEncode) {
        if (toEncode.timestampMs > 0) return { status: "failed" };
        return {
          status: "encoded",
          width: 2,
          height: 1,
          chunks: [{ data: new Uint8Array([1]), timestampMs: 0, keyFrame: true }],
        };
      },
      async finish() {
        return { status: "failed", chunks: [] };
      },
    };
    const video = new BrowserRecordingVideo(
      new BrowserRecordingFrames(0, browserRecordingLimits(30)),
      encoder,
      "image/jpeg",
    );
    await video.offer(frame(2, 1), 0);
    await video.offer(frame(2, 2), 40);
    await video.offer(frame(2, 3), 80);
    const result = await video.finish(120);

    expect(result).toMatchObject({ status: "recorded", frames: 1, truncated: "encoder-failed" });
  });

  it("says the encoder failed when only its final flush fails", async () => {
    const encoder: BrowserRecordingEncoder = {
      codec: "V_VP9",
      async encode(toEncode) {
        return {
          status: "encoded",
          width: 2,
          height: 1,
          chunks: [
            {
              data: new Uint8Array([1]),
              timestampMs: toEncode.timestampMs,
              keyFrame: toEncode.keyFrame,
            },
          ],
        };
      },
      async finish() {
        return { status: "failed", chunks: [] };
      },
    };
    const frames = new BrowserRecordingFrames(0, browserRecordingLimits(30));
    const video = new BrowserRecordingVideo(frames, encoder, "image/jpeg");
    await video.offer(frame(2, 1), 0);
    // The call's own stop, as a runtime stops the frames before it finishes.
    frames.stop(40);
    const result = await video.finish(40);

    expect(result).toMatchObject({ status: "recorded", frames: 1, truncated: "encoder-failed" });
  });
});
