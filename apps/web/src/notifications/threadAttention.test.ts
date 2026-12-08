import { describe, expect, it } from "vitest";
import {
  EMPTY_THREAD_ATTENTION,
  evaluateThreadAttention,
  type ThreadAttentionSignal,
  type ThreadStopSignal,
} from "./threadAttention";

const finished: ThreadAttentionSignal = {
  threadId: "thread-a",
  reason: "turn-finished",
  title: "Rewrite the diff pane",
  source: "chat",
};
const asked: ThreadAttentionSignal = {
  threadId: "thread-b",
  reason: "question-asked",
  title: "Queue the next message",
  source: "code",
};

describe("thread attention", () => {
  it("announces each newly raised signal exactly once", () => {
    const first = evaluateThreadAttention(
      { signals: [finished, asked], windowFocused: false },
      EMPTY_THREAD_ATTENTION,
    );
    expect(first.announce).toEqual([finished, asked]);
    expect(first.badgeCount).toBe(1);

    const second = evaluateThreadAttention(
      { signals: [finished, asked], windowFocused: false },
      first.raised,
    );
    expect(second.announce).toEqual([]);
    expect(second.badgeCount).toBe(1);
  });

  it("announces a finished turn but never counts it toward the badge", () => {
    const outcome = evaluateThreadAttention(
      { signals: [finished], windowFocused: false },
      EMPTY_THREAD_ATTENTION,
    );
    expect(outcome.announce).toEqual([finished]);
    expect(outcome.badgeCount).toBe(0);
  });

  it("re-announces a signal that cleared and came back", () => {
    const raised = evaluateThreadAttention(
      { signals: [finished], windowFocused: false },
      EMPTY_THREAD_ATTENTION,
    );
    const cleared = evaluateThreadAttention({ signals: [], windowFocused: false }, raised.raised);
    const again = evaluateThreadAttention(
      { signals: [finished], windowFocused: false },
      cleared.raised,
    );
    expect(again.announce).toEqual([finished]);
  });

  it("stays quiet for the thread the user is watching in a focused window", () => {
    const watched = evaluateThreadAttention(
      { signals: [finished, asked], watchedThreadId: "thread-a", windowFocused: true },
      EMPTY_THREAD_ATTENTION,
    );
    expect(watched.announce).toEqual([asked]);
    expect(watched.badgeCount).toBe(1);
  });

  it("badges but does not re-banner a signal the user already watched", () => {
    const watched = evaluateThreadAttention(
      { signals: [asked], watchedThreadId: "thread-b", windowFocused: true },
      EMPTY_THREAD_ATTENTION,
    );
    const blurred = evaluateThreadAttention(
      { signals: [asked], watchedThreadId: "thread-b", windowFocused: false },
      watched.raised,
    );
    expect(blurred.announce).toEqual([]);
    expect(blurred.badgeCount).toBe(1);
  });

  it("badges a thread once even when it raises several signals", () => {
    const outcome = evaluateThreadAttention(
      {
        signals: [finished, { ...asked, threadId: "thread-a" }],
        windowFocused: false,
      },
      EMPTY_THREAD_ATTENTION,
    );
    expect(outcome.badgeCount).toBe(1);
    expect(outcome.announce).toHaveLength(2);
  });

  it("counts a thread with a waiting subagent once, without announcing it", () => {
    const outcome = evaluateThreadAttention(
      {
        signals: [asked],
        waitingThreadIds: ["thread-a", "thread-c", "thread-c"],
        windowFocused: false,
      },
      EMPTY_THREAD_ATTENTION,
    );
    expect(outcome.badgeCount).toBe(3);
    expect(outcome.announce).toEqual([asked]);
  });

  it("does not count a waiting subagent on the thread the user is watching", () => {
    const outcome = evaluateThreadAttention(
      {
        signals: [],
        waitingThreadIds: ["thread-a"],
        watchedThreadId: "thread-a",
        windowFocused: true,
      },
      EMPTY_THREAD_ATTENTION,
    );
    expect(outcome.badgeCount).toBe(0);
  });

  it("announces a stop once, never counts it toward the badge, and stays quiet for the watched thread", () => {
    const failed: ThreadStopSignal = {
      threadId: "thread-c",
      reason: "turn-failed",
      title: "Port the parser",
      source: "work",
    };
    const first = evaluateThreadAttention({ signals: [], stops: [failed], windowFocused: false });
    expect(first.announce).toEqual([failed]);
    expect(first.badgeCount).toBe(0);
    expect(
      evaluateThreadAttention({ signals: [], stops: [failed], windowFocused: false }, first.raised)
        .announce,
    ).toEqual([]);

    const watched = evaluateThreadAttention({
      signals: [],
      stops: [failed],
      windowFocused: true,
      watchedThreadId: "thread-c",
    });
    expect(watched.announce).toEqual([]);
    expect(watched.badgeCount).toBe(0);
  });

  it("announces a newer stop on the same thread even when no read saw the first one clear", () => {
    const failed = (stopId: string): ThreadStopSignal => ({
      threadId: "thread-c",
      reason: "turn-failed",
      title: "Port the parser",
      source: "chat",
      stopId,
    });
    const first = evaluateThreadAttention({
      signals: [],
      stops: [failed("attempt-1")],
      windowFocused: false,
    });
    expect(first.announce).toEqual([failed("attempt-1")]);
    // The retry ran and failed between two reads, so no read showed it running.
    const retried = evaluateThreadAttention(
      { signals: [], stops: [failed("attempt-2")], windowFocused: false },
      first.raised,
    );
    expect(retried.announce).toEqual([failed("attempt-2")]);
    expect(
      evaluateThreadAttention(
        { signals: [], stops: [failed("attempt-2")], windowFocused: false },
        retried.raised,
      ).announce,
    ).toEqual([]);
  });

  it("announces the stop in place of the finished turn for the same thread", () => {
    const limited: ThreadStopSignal = {
      threadId: finished.threadId,
      reason: "usage-limited",
      title: finished.title,
      detail: "Resets in 2 hours",
      source: "chat",
    };
    const first = evaluateThreadAttention({
      signals: [finished, asked],
      stops: [limited],
      windowFocused: false,
    });
    expect(first.announce).toEqual([asked, limited]);
    // The finished turn stays raised, so it does not banner once the stop clears.
    expect(
      evaluateThreadAttention({ signals: [finished, asked], windowFocused: false }, first.raised)
        .announce,
    ).toEqual([]);
  });
});
