import { describe, expect, it } from "vitest";
import { designRecordingFileName, designRecordingFormat } from "./designRecording";

describe("recording a prototype", () => {
  it("asks for MP4 first and falls back to WebM", () => {
    expect(designRecordingFormat(() => true)).toEqual({
      mimeType: "video/mp4;codecs=avc1.42E01E",
      extension: "mp4",
    });
    expect(designRecordingFormat((type) => type.startsWith("video/webm"))).toEqual({
      mimeType: "video/webm;codecs=vp9",
      extension: "webm",
    });
    expect(designRecordingFormat(() => false)).toBeUndefined();
  });

  it("names the file after the design, in characters every system accepts", () => {
    expect(designRecordingFileName("Checkout", "mp4")).toBe("Checkout recording.mp4");
    expect(designRecordingFileName('Q3: "plan" / draft?', "webm")).toBe(
      "Q3 plan draft recording.webm",
    );
    expect(designRecordingFileName("  \u0000  ", "mp4")).toBe("Prototype recording.mp4");
    expect(designRecordingFileName("x".repeat(200), "mp4")).toBe(`${"x".repeat(80)} recording.mp4`);
  });
});
