import { describe, expect, it } from "vitest";
import type { ThreadAttentionSignal } from "./threadAttention";
import { nextWaitingThread } from "./nextWaitingThread";

function signal(
  threadId: string,
  reason: ThreadAttentionSignal["reason"],
  title = threadId,
): ThreadAttentionSignal {
  return { threadId, reason, title, source: "code" };
}

describe("nextWaitingThread", () => {
  it("keeps local and paired copies of a thread id separate and wraps across computers", () => {
    const local = signal("a", "approval-required");
    const paired = {
      hostId: "office",
      threadId: "a",
      source: "code",
      reason: "approval-required",
    } as const;
    const signals = [local, signal("b", "question-asked")];
    expect(nextWaitingThread(signals, undefined, [], [paired])).toBe(local);
    expect(nextWaitingThread(signals, "code:a", [], [paired])).toBe(paired);
    expect(nextWaitingThread(signals, "office:code:a", [], [paired])).toBe(signals[1]);
    expect(nextWaitingThread(signals, "code:b", [], [paired])).toBe(local);
  });

  it("returns nothing when no thread waits on the person", () => {
    expect(nextWaitingThread([], undefined)).toBeUndefined();
    expect(nextWaitingThread([signal("a", "follow-up-due")], undefined)).toBeUndefined();
  });

  it("starts with approvals, then questions, then finished turns", () => {
    const signals = [
      signal("finished", "turn-finished"),
      signal("question", "question-asked"),
      signal("approval", "approval-required"),
    ];
    const order: string[] = [];
    let current: string | undefined;
    for (let step = 0; step < 3; step += 1) {
      const next = nextWaitingThread(signals, current);
      order.push(next?.threadId ?? "none");
      current = next && `${next.source}:${next.threadId}`;
    }
    expect(order).toEqual(["approval", "question", "finished"]);
  });

  it("visits a failed thread after approvals and questions and before finished turns", () => {
    const signals = [
      signal("finished", "turn-finished"),
      signal("question", "question-asked"),
      signal("approval", "approval-required"),
    ];
    const failed = [{ threadId: "failed", title: "failed", source: "code" as const }];
    const order: string[] = [];
    let current: string | undefined;
    for (let step = 0; step < 4; step += 1) {
      const next = nextWaitingThread(signals, current, failed);
      order.push(next?.threadId ?? "none");
      current = next && `${next.source}:${next.threadId}`;
    }
    expect(order).toEqual(["approval", "question", "failed", "finished"]);
  });

  it("lists a thread that failed and also asks once, at its question", () => {
    const failed = [{ threadId: "a", title: "a", source: "code" as const }];
    expect(nextWaitingThread([signal("a", "question-asked")], undefined, failed)?.reason).toBe(
      "question-asked",
    );
  });

  it("visits both modes when the ids match", () => {
    const code = signal("shared", "approval-required");
    const work = { ...code, source: "work" as const };
    expect(nextWaitingThread([code, work], "code:shared")).toEqual(work);
    expect(nextWaitingThread([code, work], "work:shared")).toEqual(code);
  });

  it("wraps from the last waiting thread back to the first", () => {
    const signals = [signal("a", "approval-required"), signal("b", "turn-finished")];
    expect(nextWaitingThread(signals, "code:b")?.threadId).toBe("a");
  });

  it("lists a thread once, at its strongest reason", () => {
    const signals = [signal("a", "turn-finished"), signal("a", "approval-required")];
    expect(nextWaitingThread(signals, undefined)?.reason).toBe("approval-required");
    expect(nextWaitingThread(signals, "code:a")?.threadId).toBe("a");
  });

  it("starts at the first when the open thread is not waiting", () => {
    const signals = [signal("a", "question-asked"), signal("b", "question-asked")];
    expect(nextWaitingThread(signals, "code:elsewhere")?.threadId).toBe("a");
  });
});
