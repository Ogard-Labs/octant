import { describe, expect, it } from "vitest";
import {
  quietThreadHeld,
  routineHoldsThread,
  routineNeedsThread,
  type QuietThreadHoldSources,
} from "./quietThreadHold";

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

  it("holds a checkout or folder thread with a waiting wake-up but never reads wake-ups for Chat", () => {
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

  it("holds only a checkout thread kept for its open pull request", () => {
    const held = quietThreadHeld({ ...none, keptForOpenPullRequest: () => true });
    expect(held("code")("t")).toBe(true);
    expect(held("work")("t")).toBe(false);
  });
});

describe("routineHoldsThread", () => {
  const routine = (
    overrides: Partial<Parameters<typeof routineHoldsThread>[0]>,
  ): Parameters<typeof routineHoldsThread>[0] =>
    ({
      lifecycle: "enabled",
      targetPolicy: "same-thread",
      originThreadId: "origin",
      trigger: { kind: "interval" },
      ...overrides,
    }) as Parameters<typeof routineHoldsThread>[0];

  it("holds the thread a routine runs its turns in, while it is enabled or paused", () => {
    expect(routineHoldsThread(routine({}), "origin")).toBe(true);
    expect(routineHoldsThread(routine({ lifecycle: "paused" }), "origin")).toBe(true);
    expect(routineHoldsThread(routine({}), "other")).toBe(false);
  });

  it("leaves free the thread a routine only came from when it runs in new threads", () => {
    expect(routineHoldsThread(routine({ targetPolicy: "new-thread" }), "origin")).toBe(false);
  });

  it("holds the thread a routine waits on to finish", () => {
    const waiting = routine({
      targetPolicy: "new-thread",
      trigger: { kind: "thread-finished", targetThreadId: "watched" } as never,
    });
    expect(routineHoldsThread(waiting, "watched")).toBe(true);
    expect(routineHoldsThread(waiting, "origin")).toBe(false);
    expect(routineNeedsThread(waiting, "watched")).toBe(false);
  });

  it("keeps only a still-usable same-thread routine's origin out of automatic archive", () => {
    expect(routineNeedsThread(routine({}), "origin")).toBe(true);
    expect(routineNeedsThread(routine({ lifecycle: "paused" }), "origin")).toBe(true);
    expect(routineNeedsThread(routine({ lifecycle: "archived" }), "origin")).toBe(false);
    expect(routineNeedsThread(routine({ lifecycle: "exhausted" }), "origin")).toBe(false);
    expect(routineNeedsThread(routine({ targetPolicy: "new-thread" }), "origin")).toBe(false);
    expect(routineNeedsThread(routine({}), "other")).toBe(false);
  });

  it("leaves a thread free once its routine is archived or used up", () => {
    expect(routineHoldsThread(routine({ lifecycle: "archived" }), "origin")).toBe(false);
    expect(routineHoldsThread(routine({ lifecycle: "exhausted" }), "origin")).toBe(false);
  });
});
