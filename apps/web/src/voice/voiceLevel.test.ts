import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeVoiceLevel, uninstallFakeMicrophone } from "./speechTestSupport";
import { loudnessOf, readVoiceLevel, VOICE_LEVEL_INTERVAL_MS } from "./voiceLevel";

const stream = {} as MediaStream;

describe("loudnessOf", () => {
  it("runs from nothing at silence to full at loud speech, and never past either", () => {
    const at = (strength: number) => loudnessOf(new Float32Array(16).fill(strength));
    expect(at(0)).toBe(0);
    expect(at(0.000_1)).toBe(0);
    expect(at(0.01)).toBeCloseTo(0.44, 1);
    expect(at(0.05)).toBeGreaterThan(at(0.01));
    expect(at(1)).toBe(1);
  });
});

describe("readVoiceLevel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    uninstallFakeMicrophone();
  });

  it("hands over the level until it is stopped, and closes its reader once", () => {
    const level = installFakeVoiceLevel();
    const heard = vi.fn();
    const stop = readVoiceLevel(stream, heard);
    level.strength = 1;
    vi.advanceTimersByTime(VOICE_LEVEL_INTERVAL_MS * 2);
    expect(heard.mock.calls).toEqual([[1], [1]]);

    stop?.();
    stop?.();
    vi.advanceTimersByTime(VOICE_LEVEL_INTERVAL_MS * 4);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(level.readers).toEqual([{ stream, closed: true }]);
  });

  it("says nothing where the browser cannot measure sound, rather than silence", () => {
    const heard = vi.fn();
    expect(readVoiceLevel(stream, heard)).toBeUndefined();
    vi.advanceTimersByTime(VOICE_LEVEL_INTERVAL_MS * 4);
    expect(heard).not.toHaveBeenCalled();
  });
});
