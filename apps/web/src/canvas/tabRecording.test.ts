import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeMediaRecorder, fakeTabCapture } from "./tabCapture.test-support";
import {
  captureThisTab,
  tabRecordingSupport,
  TAB_RECORDING_REFUSED,
  TAB_RECORDING_TARGET,
  TAB_RECORDING_UNAVAILABLE,
} from "./tabRecording";

describe("whether a browser can record a player", () => {
  it("offers it only where the browser captures a tab, crops it, and records a format Octant saves", () => {
    const { port } = fakeTabCapture();
    expect(tabRecordingSupport(port)).toEqual({ kind: "available" });
    expect(tabRecordingSupport({ isTypeSupported: () => true })).toEqual({
      kind: "unavailable",
      reason: TAB_RECORDING_UNAVAILABLE.noCapture,
    });
    expect(tabRecordingSupport(fakeTabCapture({ crops: false }).port)).toEqual({
      kind: "unavailable",
      reason: TAB_RECORDING_UNAVAILABLE.noCrop,
    });
    // Element Capture alone limits a recording to the player too.
    expect(tabRecordingSupport(fakeTabCapture({ restricts: true, crops: false }).port)).toEqual({
      kind: "available",
    });
    expect(tabRecordingSupport(fakeTabCapture({ records: false }).port)).toEqual({
      kind: "unavailable",
      reason: TAB_RECORDING_UNAVAILABLE.noFormat,
    });
    expect(tabRecordingSupport({})).toEqual({
      kind: "unavailable",
      reason: TAB_RECORDING_UNAVAILABLE.noCapture,
    });
  });

  it("opens no prompt in a browser that cannot crop", async () => {
    const capture = fakeTabCapture({ crops: false });
    expect(await captureThisTab(capture.port)).toEqual({
      kind: "refused",
      message: TAB_RECORDING_UNAVAILABLE.noCrop,
    });
    expect(capture.asked).toEqual([]);
  });
});

describe("recording a player through the browser's capture of this tab", () => {
  // The limits are the only readers of the player and the fake ones only keep
  // it, so the player is the mark it carries and whether it is on the page.
  const player = (connected = { current: true }) => {
    const marks = new Set<string>();
    return {
      id: "stage",
      get isConnected() {
        return connected.current;
      },
      setAttribute: (name: string) => marks.add(name),
      removeAttribute: (name: string) => marks.delete(name),
      hasAttribute: (name: string) => marks.has(name),
    } as unknown as Element;
  };

  beforeEach(() => {
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  });

  afterEach(() => {
    FakeMediaRecorder.made.length = 0;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("asks for this tab first, as video alone, with no switching away", async () => {
    const capture = fakeTabCapture();
    await captureThisTab(capture.port);
    expect(capture.asked).toEqual([
      {
        video: { displaySurface: "browser", frameRate: 30 },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: "include",
        surfaceSwitching: "exclude",
        systemAudio: "exclude",
        monitorTypeSurfaces: "exclude",
      },
    ]);
  });

  it("records nothing when the person closes the prompt, and says so", async () => {
    expect(await captureThisTab(fakeTabCapture({ picks: "nothing" }).port)).toEqual({
      kind: "refused",
      message: TAB_RECORDING_REFUSED.dismissed,
    });
    const broken = fakeTabCapture();
    const refusing = {
      ...broken.port,
      getDisplayMedia: async () => {
        throw new DOMException("No capture here", "NotSupportedError");
      },
    };
    expect(await captureThisTab(refusing)).toEqual({
      kind: "refused",
      message: TAB_RECORDING_REFUSED.failed,
    });
  });

  it.each(["window", "monitor"] as const)(
    "lets a %s go at once, and records nothing",
    async (picks) => {
      const capture = fakeTabCapture({ picks });
      expect(await captureThisTab(capture.port)).toEqual({
        kind: "refused",
        message: TAB_RECORDING_REFUSED.notThisTab,
      });
      expect(capture.tracks.map((track) => track.readyState)).toEqual(["ended"]);
      expect(FakeMediaRecorder.made).toEqual([]);
    },
  );

  it("lets a capture with sound go, and records nothing", async () => {
    const capture = fakeTabCapture({ withSound: true });
    expect(await captureThisTab(capture.port)).toEqual({
      kind: "refused",
      message: TAB_RECORDING_REFUSED.notThisTab,
    });
    expect(capture.tracks.map((track) => track.readyState)).toEqual(["ended", "ended"]);
  });

  it("refuses another tab when the crop does not take, before anything is recorded", async () => {
    const capture = fakeTabCapture({ picks: "other-tab" });
    const captured = await captureThisTab(capture.port);
    if (captured.kind !== "captured") throw new Error("expected a capture");
    expect(await captured.capture.record(player(), 10)).toEqual({
      kind: "refused",
      message: TAB_RECORDING_REFUSED.notThisTab,
    });
    expect(capture.tracks.map((track) => track.readyState)).toEqual(["ended"]);
    expect(FakeMediaRecorder.made).toEqual([]);
  });

  it("records this tab cropped to the player, and ends the capture with the recording", async () => {
    vi.useFakeTimers();
    const capture = fakeTabCapture();
    const stage = player();
    const captured = await captureThisTab(capture.port);
    if (captured.kind !== "captured") throw new Error("expected a capture");
    const started = await captured.capture.record(stage, 4);
    if (started.kind !== "recording") throw new Error("expected a recording");
    expect(capture.cropped).toEqual([stage]);
    expect(FakeMediaRecorder.made.map((recorder) => recorder.mimeType)).toEqual([
      "video/mp4;codecs=avc1.42E01E",
    ]);
    // An animation's length ends it on its own.
    vi.advanceTimersByTime(4_000);
    const outcome = await started.recording.outcome;
    expect(outcome.kind).toBe("recorded");
    expect(capture.tracks.map((track) => track.readyState)).toEqual(["ended"]);
  });

  it("limits the recording to the player itself with Element Capture where the browser has it", async () => {
    const capture = fakeTabCapture({ restricts: true });
    const stage = player();
    const captured = await captureThisTab(capture.port);
    if (captured.kind !== "captured") throw new Error("expected a capture");
    const started = await captured.capture.record(stage, 300);
    if (started.kind !== "recording") throw new Error("expected a recording");
    expect(started.limit).toBe("element");
    expect(capture.restricted).toEqual([stage]);
    expect(capture.cropped).toEqual([]);
    // Element Capture records the player only while it forms its own layer.
    expect(stage.hasAttribute(TAB_RECORDING_TARGET)).toBe(true);
    started.recording.stop();
    await started.recording.outcome;
    expect(stage.hasAttribute(TAB_RECORDING_TARGET)).toBe(false);
  });

  it("falls back to the crop where the element limit does not take on this tab", async () => {
    const capture = fakeTabCapture({ restricts: "fails" });
    const stage = player();
    const captured = await captureThisTab(capture.port);
    if (captured.kind !== "captured") throw new Error("expected a capture");
    const started = await captured.capture.record(stage, 300);
    if (started.kind !== "recording") throw new Error("expected a recording");
    expect(started.limit).toBe("region");
    expect(capture.cropped).toEqual([stage]);
    started.recording.stop();
  });

  it("refuses another tab where neither the element limit nor the crop takes", async () => {
    const capture = fakeTabCapture({ picks: "other-tab", restricts: true });
    const stage = player();
    const captured = await captureThisTab(capture.port);
    if (captured.kind !== "captured") throw new Error("expected a capture");
    expect(await captured.capture.record(stage, 10)).toEqual({
      kind: "refused",
      message: TAB_RECORDING_REFUSED.notThisTab,
    });
    expect(capture.tracks.map((track) => track.readyState)).toEqual(["ended"]);
    expect(stage.hasAttribute(TAB_RECORDING_TARGET)).toBe(false);
    expect(FakeMediaRecorder.made).toEqual([]);
  });

  it.each([
    ["the player left the page", { connected: false, wanted: true }],
    ["its owner says it is no longer wanted", { connected: true, wanted: false }],
  ])(
    "records nothing, and lets the capture go, when %s while the limit was applied",
    async (_case, { connected, wanted }) => {
      const capture = fakeTabCapture({ restricts: true });
      const onPage = { current: true };
      const stage = player(onPage);
      const captured = await captureThisTab(capture.port);
      if (captured.kind !== "captured") throw new Error("expected a capture");
      const started = captured.capture.record(stage, 300, () => wanted);
      onPage.current = connected;
      expect(await started).toEqual({ kind: "refused", message: TAB_RECORDING_REFUSED.closed });
      expect(capture.tracks.map((track) => track.readyState)).toEqual(["ended"]);
      expect(FakeMediaRecorder.made).toEqual([]);
    },
  );

  it("ends the recording when the person stops sharing from the browser", async () => {
    const capture = fakeTabCapture();
    const captured = await captureThisTab(capture.port);
    if (captured.kind !== "captured") throw new Error("expected a capture");
    const started = await captured.capture.record(player(), 300);
    if (started.kind !== "recording") throw new Error("expected a recording");
    capture.tracks[0]?.endFromBrowser();
    expect((await started.recording.outcome).kind).toBe("recorded");
    expect(FakeMediaRecorder.made[0]?.state).toBe("inactive");
  });

  it("records nothing when sharing stopped before the player was ready", async () => {
    const capture = fakeTabCapture();
    const captured = await captureThisTab(capture.port);
    if (captured.kind !== "captured") throw new Error("expected a capture");
    capture.tracks[0]?.endFromBrowser();
    expect(await captured.capture.record(player(), 10)).toEqual({
      kind: "refused",
      message: TAB_RECORDING_REFUSED.dismissed,
    });
    expect(FakeMediaRecorder.made).toEqual([]);
  });

  it("lets a capture go unrecorded", async () => {
    const capture = fakeTabCapture();
    const captured = await captureThisTab(capture.port);
    if (captured.kind !== "captured") throw new Error("expected a capture");
    captured.capture.release();
    expect(capture.tracks.map((track) => track.readyState)).toEqual(["ended"]);
  });
});
