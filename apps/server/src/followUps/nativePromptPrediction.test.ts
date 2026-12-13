import { describe, expect, it, vi } from "vitest";
import { decodeProviderSessionId } from "@octant/contracts";
import { NativePromptPrediction } from "./nativePromptPrediction";

const sessionId = decodeProviderSessionId("00120000-0000-4000-8000-000000000017");

describe("an extra next message prediction", () => {
  it("uses one short line only while the original turn still permits it", async () => {
    let allowed = true;
    const prediction = new NativePromptPrediction(() => allowed);
    const read = vi.fn(async () => "  Test this on mobile  ");
    const connection = { predictNextMessage: read };
    expect(await prediction.read(connection, sessionId)).toEqual(["Test this on mobile"]);
    expect(await prediction.read(connection, sessionId)).toEqual(["Test this on mobile"]);
    expect(read).toHaveBeenCalledOnce();
    allowed = false;
    expect(await prediction.read(connection, sessionId)).toBeUndefined();
  });

  it("retains at most three different plain predictions in order and skips malformed entries", async () => {
    const prediction = new NativePromptPrediction(() => true);
    const connection = {
      predictNextMessage: async () => [
        "",
        "Test",
        " Test ",
        "two\nlines",
        "Review",
        "Ship",
        "More",
      ],
    };
    expect(await prediction.read(connection, sessionId)).toEqual(["Test", "Review", "Ship"]);
  });

  it("skips a request after opt-out and ignores an answer crossing an opt-out", async () => {
    const read = vi.fn(async () => "Stale");
    const skipped = new NativePromptPrediction(() => false);
    expect(await skipped.read({ predictNextMessage: read }, sessionId)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();

    let allowed = true;
    const prediction = new NativePromptPrediction(() => allowed);
    const connection = {
      predictNextMessage: async () => {
        allowed = false;
        return "Stale";
      },
    };
    expect(await prediction.read(connection, sessionId)).toBeUndefined();
  });

  it("cancels the reader on timeout and leaves the original reply usable", async () => {
    const prediction = new NativePromptPrediction(() => true);
    const abort = vi.fn();
    const connection = {
      predictNextMessage: (_id: string, signal: AbortSignal) =>
        new Promise<undefined>(() => signal.addEventListener("abort", abort)),
    };
    vi.useFakeTimers();
    try {
      const result = prediction.read(connection, sessionId);
      await vi.advanceTimersByTimeAsync(3000);
      expect(await result).toBeUndefined();
      expect(abort).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["", "   ", "first\nsecond", "first\rsecond", "a".repeat(281)])(
    "drops a malformed prediction without clipping it",
    async (text) => {
      const prediction = new NativePromptPrediction(() => true);
      const connection = { predictNextMessage: async () => text };
      expect(await prediction.read(connection, sessionId)).toBeUndefined();
    },
  );
});
