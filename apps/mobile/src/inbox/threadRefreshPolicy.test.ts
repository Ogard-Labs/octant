import { describe, expect, it } from "vitest";
import {
  MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS,
  MOBILE_CHAT_IDLE_REFRESH_MAX_DELAY_MS,
  INITIAL_LIVE_REFRESH_PACE,
  enteredMobileForeground,
  nextLiveRefreshPace,
  nextMobileChatIdleRefreshDelay,
  type LiveRefreshOutcome,
} from "./threadRefreshPolicy";

describe("mobile thread refresh policy", () => {
  it("backs off repeated empty event replays and caps the delay", () => {
    expect(
      nextMobileChatIdleRefreshDelay({
        currentDelayMs: MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS,
        receivedFrame: false,
      }),
    ).toBe(1_500);
    expect(
      nextMobileChatIdleRefreshDelay({
        currentDelayMs: 8_000,
        receivedFrame: false,
      }),
    ).toBe(MOBILE_CHAT_IDLE_REFRESH_MAX_DELAY_MS);
  });

  it("resets idle backoff after a replay delivers an event frame", () => {
    expect(nextMobileChatIdleRefreshDelay({ currentDelayMs: 8_000, receivedFrame: true })).toBe(
      MOBILE_CHAT_IDLE_REFRESH_INITIAL_DELAY_MS,
    );
  });

  it("refreshes when the app returns to the foreground, not on background transitions", () => {
    expect(enteredMobileForeground("background", "active")).toBe(true);
    expect(enteredMobileForeground("inactive", "active")).toBe(true);
    expect(enteredMobileForeground("active", "active")).toBe(false);
    expect(enteredMobileForeground("active", "background")).toBe(false);
  });

  const run = (outcomes: ReadonlyArray<LiveRefreshOutcome>) =>
    outcomes.reduce(nextLiveRefreshPace, INITIAL_LIVE_REFRESH_PACE);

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
