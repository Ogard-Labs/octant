import { decodeThreadId } from "@octant/contracts/thread-id";
import type { AggregateVersion, UtcTimestamp } from "@octant/contracts/events";
import { describe, expect, it } from "vitest";
import {
  ThreadWorkPolicyRejected,
  completeFollowUp,
  evaluateFollowUpTrigger,
} from "./threadWorkPolicy";

const threadId = decodeThreadId("11111111-1111-4111-8111-111111111111");
const now = "2026-07-19T10:00:00.000Z" as UtcTimestamp;

describe("thread follow-up policy", () => {
  it("opens follow-up on a new trigger and updates on a higher trigger", () => {
    const first = evaluateFollowUpTrigger(threadId, undefined, {
      sequence: 5,
      reason: "New actionable work",
      origin: "automatic",
      triggeredAt: now,
    });
    expect(first.state).toBe("open");
    expect(first.triggerSequence).toBe(5);
    expect(first.acknowledgedThroughSequence).toBe(0);

    const second = evaluateFollowUpTrigger(threadId, first, {
      sequence: 10,
      reason: "Another reason",
      origin: "manual",
      triggeredAt: now,
    });
    expect(second.state).toBe("open");
    expect(second.triggerSequence).toBe(10);
    expect(second.reason).toBe("Another reason");

    const ignored = evaluateFollowUpTrigger(threadId, second, {
      sequence: 7,
      reason: "Old news",
      origin: "automatic",
      triggeredAt: now,
    });
    expect(ignored.triggerSequence).toBe(10);
  });

  it("ignores duplicate triggers", () => {
    const open = evaluateFollowUpTrigger(threadId, undefined, {
      sequence: 5,
      reason: "New actionable work",
      origin: "automatic",
      triggeredAt: now,
    });
    const duplicate = evaluateFollowUpTrigger(threadId, open, {
      sequence: 5,
      reason: "Different reason",
      origin: "manual",
      triggeredAt: now,
    });
    expect(duplicate.reason).toBe("New actionable work");
    expect(duplicate.origin).toBe("automatic");
  });

  it("completes follow-up only with matching acknowledgement and does not clear on view", () => {
    const open = evaluateFollowUpTrigger(threadId, undefined, {
      sequence: 5,
      reason: "New actionable work",
      origin: "automatic",
      triggeredAt: now,
    });

    const completed = completeFollowUp(0 as AggregateVersion, open, {
      expectedVersion: 0 as AggregateVersion,
      acknowledgedThroughSequence: 5,
      completedAt: now,
    });
    expect(completed.state).toBe("completed");
    expect(completed.acknowledgedThroughSequence).toBe(5);
    expect(completed.completedAt).toBe(now);

    const viewed = evaluateFollowUpTrigger(threadId, completed, {
      sequence: 3,
      reason: "Viewed",
      origin: "manual",
      triggeredAt: now,
    });
    expect(viewed.state).toBe("completed");
    expect(viewed.triggerSequence).toBe(5);

    const sameTrigger = evaluateFollowUpTrigger(threadId, completed, {
      sequence: 5,
      reason: "Same trigger",
      origin: "automatic",
      triggeredAt: now,
    });
    expect(sameTrigger.state).toBe("completed");

    const reopened = evaluateFollowUpTrigger(threadId, completed, {
      sequence: 10,
      reason: "Newer actionable work",
      origin: "automatic",
      triggeredAt: now,
    });
    expect(reopened.state).toBe("open");
    expect(reopened.triggerSequence).toBe(10);
    expect(reopened.acknowledgedThroughSequence).toBe(5);
  });

  it("rejects completing follow-up with wrong acknowledgement or when already closed", () => {
    const open = evaluateFollowUpTrigger(threadId, undefined, {
      sequence: 5,
      reason: "New actionable work",
      origin: "automatic",
      triggeredAt: now,
    });

    expect(() =>
      completeFollowUp(0 as AggregateVersion, open, {
        expectedVersion: 0 as AggregateVersion,
        acknowledgedThroughSequence: 4,
        completedAt: now,
      }),
    ).toThrow(ThreadWorkPolicyRejected);

    const completed = completeFollowUp(0 as AggregateVersion, open, {
      expectedVersion: 0 as AggregateVersion,
      acknowledgedThroughSequence: 5,
      completedAt: now,
    });

    expect(() =>
      completeFollowUp(1 as AggregateVersion, completed, {
        expectedVersion: 1 as AggregateVersion,
        acknowledgedThroughSequence: 5,
        completedAt: now,
      }),
    ).toThrow(ThreadWorkPolicyRejected);
  });
});
