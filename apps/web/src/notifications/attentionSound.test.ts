import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { playAttentionSound, resetAttentionSoundsForTest } from "./attentionSound";

class FakeAudio {
  static created: FakeAudio[] = [];
  static refuse = false;
  paused = true;
  ended = false;
  currentTime = 0;
  muted = false;
  preload = "";
  plays = 0;
  constructor(readonly src: string) {
    FakeAudio.created.push(this);
  }
  play(): Promise<void> {
    this.plays += 1;
    if (FakeAudio.refuse) return Promise.reject(new DOMException("No gesture", "NotAllowedError"));
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
}

describe("Octant's notification sounds", () => {
  beforeEach(() => {
    FakeAudio.created = [];
    FakeAudio.refuse = false;
    resetAttentionSoundsForTest();
    vi.stubGlobal("Audio", FakeAudio);
    vi.spyOn(document, "baseURI", "get").mockReturnValue("file:///Applications/Octant/dist/");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("plays the finished and the needs-you sound from the app's folder, does not restart a sound still playing, and a refused play breaks nothing", async () => {
    playAttentionSound("finished");
    playAttentionSound("needs-you");
    expect(FakeAudio.created.map((audio) => audio.src)).toEqual([
      "file:///Applications/Octant/dist/sounds/turn-finished.ogg",
      "file:///Applications/Octant/dist/sounds/needs-you.ogg",
    ]);

    playAttentionSound("finished");
    expect(FakeAudio.created[0]?.plays).toBe(1);
    const finished = FakeAudio.created[0];
    if (finished !== undefined) finished.ended = true;
    playAttentionSound("finished");
    expect(FakeAudio.created[0]?.plays).toBe(2);

    resetAttentionSoundsForTest();
    FakeAudio.refuse = true;
    expect(() => playAttentionSound("needs-you")).not.toThrow();
    await Promise.resolve();
    vi.stubGlobal("Audio", undefined);
    resetAttentionSoundsForTest();
    expect(() => playAttentionSound("finished")).not.toThrow();
  });
});
