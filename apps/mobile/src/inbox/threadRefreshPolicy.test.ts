import { describe, expect, it } from "vitest";
import {
  MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS,
  MOBILE_FOLDERLESS_IDLE_REFRESH_MAX_DELAY_MS,
  INITIAL_LIVE_REFRESH_PACE,
  enteredMobileForeground,
  nextLiveRefreshPace,
  nextTranscriptReadPace,
  nextMobileFolderlessIdleRefreshDelay,
  type LiveRefreshOutcome,
} from "./threadRefreshPolicy";

describe("mobile thread refresh policy", () => {
  it("backs off repeated empty event replays and caps the delay", () => {
    expect(
      nextMobileFolderlessIdleRefreshDelay({
        currentDelayMs: MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS,
        receivedFrame: false,
      }),
    ).toBe(1_500);
    expect(
      nextMobileFolderlessIdleRefreshDelay({
        currentDelayMs: 8_000,
        receivedFrame: false,
      }),
    ).toBe(MOBILE_FOLDERLESS_IDLE_REFRESH_MAX_DELAY_MS);
  });

  it("resets idle backoff after a replay delivers an event frame", () => {
    expect(
      nextMobileFolderlessIdleRefreshDelay({ currentDelayMs: 8_000, receivedFrame: true }),
    ).toBe(MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS);
  });

  it("refreshes when the app returns to the foreground, not on background transitions", () => {
    expect(enteredMobileForeground("background", "active")).toBe(true);
    expect(enteredMobileForeground("inactive", "active")).toBe(true);
    expect(enteredMobileForeground("active", "active")).toBe(false);
    expect(enteredMobileForeground("active", "background")).toBe(false);
  });

  const run = (outcomes: ReadonlyArray<LiveRefreshOutcome>) =>
    outcomes.reduce(nextLiveRefreshPace, INITIAL_LIVE_REFRESH_PACE);

  it("follows a growing fallback reply promptly, then lets a quiet host rest", () => {
    let pace = nextTranscriptReadPace(INITIAL_LIVE_REFRESH_PACE, "changed", true, 0);
    const delays = [pace.delayMs];
    for (const now of [250, 750, 1750, 3750, 14_999, 15_000, 19_000, 27_000]) {
      pace = nextTranscriptReadPace(pace, "unchanged", true, now);
      delays.push(pace.delayMs);
    }
    expect(delays).toEqual([250, 500, 1_000, 2_000, 2_000, 2_000, 4_000, 8_000, 10_000]);
    expect(nextTranscriptReadPace(pace, "changed", true, 28_000).delayMs).toBe(250);
    expect(nextTranscriptReadPace(pace, "changed", false, 28_000)).toEqual(
      INITIAL_LIVE_REFRESH_PACE,
    );
  });

  it("keeps network backoff and clears it on the first healthy fallback read", () => {
    let pace = nextTranscriptReadPace(INITIAL_LIVE_REFRESH_PACE, "changed", true, 0);
    for (let i = 0; i < 5; i += 1) pace = nextTranscriptReadPace(pace, "failed", true, i);
    expect(pace).toEqual({ delayMs: 10_000, failures: 5, reconnecting: true });
    expect(nextTranscriptReadPace(pace, "unchanged", true, 30_000)).toEqual(
      INITIAL_LIVE_REFRESH_PACE,
    );
  });

  it("reads a live thread less and less often while the host stops answering, and says it is reconnecting after two failures", () => {
    const delays: Array<number> = [];
    let pace = INITIAL_LIVE_REFRESH_PACE;
    for (let read = 0; read < 7; read += 1) {
      pace = nextLiveRefreshPace(pace, "failed");
      delays.push(pace.delayMs);
    }
    expect(delays).toEqual([1_500, 3_000, 6_000, 10_000, 10_000, 10_000, 10_000]);
    expect(run(["failed"]).reconnecting).toBe(false);
    expect(run(["failed", "failed"]).reconnecting).toBe(true);
  });

  it("reads a live thread whose reply grows at the short cadence again and stops saying reconnecting", () => {
    const quiet = run(["unchanged", "unchanged", "unchanged"]);
    expect(quiet.delayMs).toBe(6_000);
    expect(nextLiveRefreshPace(quiet, "changed").delayMs).toBe(750);
    const failing = run(["failed", "failed", "failed"]);
    expect(failing.reconnecting).toBe(true);
    expect(nextLiveRefreshPace(failing, "unchanged")).toMatchObject({
      reconnecting: false,
      failures: 0,
    });
  });
});
