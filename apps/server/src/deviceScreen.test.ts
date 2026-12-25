import { describe, expect, it, vi } from "vitest";
import { describeDeviceScreen, DeviceInputFeedback, screenFeedback } from "./deviceScreen";

const screen = (text: string, truncated = false) => ({ text, truncated });

describe("device input feedback", () => {
  it("lists changed lines with duplicate counts, including a removal without a replacement", () => {
    expect(screenFeedback(screen("a\na\nb"), screen("a\nb"))).toEqual({
      kind: "changes",
      text: "- a",
      truncated: false,
    });
    expect(screenFeedback(screen("a\nb"), screen("a\nc"))).toEqual({
      kind: "changes",
      text: "- b\n+ c",
      truncated: false,
    });
    expect(screenFeedback(screen(""), screen(""))).toEqual({ kind: "unchanged" });
    expect(screenFeedback(screen("a\nb"), screen("b\na")).kind).toBe("full");
  });

  it("shows the new screen when most lines are new or either read is incomplete", () => {
    const after = screen("a\nb\nc");
    for (const before of [undefined, screen("a\nx\ny"), screen("a\nb", true)]) {
      expect(screenFeedback(before, after)).toEqual({ kind: "full", ...after });
    }
    expect(screenFeedback(after, screen("a\nb", true))).toEqual({
      kind: "full",
      text: "a\nb",
      truncated: true,
    });
  });

  it("keeps the byte, line and field limits on both full screens and diffs", () => {
    const listing = describeDeviceScreen(Array<string>(150).fill("ø".repeat(257)), (line, field) =>
      field(line),
    );
    expect(listing.truncated).toBe(true);
    expect(listing.shown).toBeLessThan(150);
    expect(Buffer.byteLength(listing.text)).toBeLessThanOrEqual(32 * 1024);
    expect(listing.text.split("\n")[0]).toBe(JSON.stringify("ø".repeat(256)));
    const before = screen("x".repeat(32000) + "\nshared");
    const after = screen("y".repeat(32000) + "\nshared");
    expect(screenFeedback(before, after)).toEqual({ kind: "full", ...after });
    const previous = screen(Array<string>(300).fill("a").join("\n"));
    const current = screen("a\nb");
    expect(screenFeedback(previous, current)).toEqual({ kind: "full", ...current });
  });

  it("skips the follow-up read after a refusal or cancellation and never redelivers", async () => {
    for (const outcome of ["failed", "interrupted", "succeeded"]) {
      const feedback = new DeviceInputFeedback(() => true);
      const controller = new AbortController();
      const read = vi.fn(async () => screen("before"));
      const deliver = vi.fn(async () => {
        if (outcome === "succeeded") controller.abort();
        return { outcome };
      });
      expect(await feedback.observe(controller, false, read, deliver)).toEqual({ outcome });
      expect(read).toHaveBeenCalledOnce();
      expect(deliver).toHaveBeenCalledOnce();
      expect(feedback.screen.kind).toBe("unavailable");
    }
  });
});
