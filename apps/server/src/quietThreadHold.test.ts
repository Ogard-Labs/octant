import { describe, expect, it } from "vitest";
import { quietThreadHeld, type QuietThreadHoldSources } from "./quietThreadHold";

const none: QuietThreadHoldSources = {
  hasQueuedMessage: () => false,
  hasWakeup: () => false,
  hasRoutine: () => false,
  hasPendingDecision: () => false,
  keptForOpenPullRequest: () => false,
};

describe("quietThreadHeld", () => {
  it("leaves a thread with nothing pending free to settle", () => {
    expect(quietThreadHeld(none)("code")("t1")).toBe(false);
  });

  it("holds a thread with a queued follow-up that was sent but has not started", () => {
    const held = quietThreadHeld({ ...none, hasQueuedMessage: (_mode, id) => id === "queued" });
    expect(held("work")("queued")).toBe(true);
    expect(held("work")("other")).toBe(false);
  });

  it("holds a Code or Work thread with a waiting wake-up but never reads wake-ups for Chat", () => {
    const held = quietThreadHeld({ ...none, hasWakeup: () => true });
    expect(held("code")("t")).toBe(true);
    expect(held("work")("t")).toBe(true);
    expect(held("chat")("t")).toBe(false);
  });

  it("holds a thread a routine is aimed at", () => {
    expect(quietThreadHeld({ ...none, hasRoutine: (id) => id === "t" })("chat")("t")).toBe(true);
  });

  it("holds a thread whose finished turn closed with an ask the person has not answered", () => {
    const held = quietThreadHeld({
      ...none,
      hasPendingDecision: (mode, id) => mode === "work" && id === "asked",
    });
    expect(held("work")("asked")).toBe(true);
    expect(held("code")("asked")).toBe(false);
  });

  it("holds only a Code thread kept for its open pull request", () => {
    const held = quietThreadHeld({ ...none, keptForOpenPullRequest: () => true });
    expect(held("code")("t")).toBe(true);
    expect(held("work")("t")).toBe(false);
  });
});
