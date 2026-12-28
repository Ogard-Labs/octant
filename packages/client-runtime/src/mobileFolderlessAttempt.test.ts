import { describe, expect, it } from "vitest";
import { decodeFolderlessThreadView } from "@octant/contracts";
import {
  latestActiveFolderlessAttempt,
  latestRetryableFolderlessAttempt,
  latestUsageLimitedFolderlessAttempt,
} from "./mobileFolderlessAttempt";

const threadId = "11111111-1111-4111-8111-111111111111";
const turnId = "22222222-2222-4222-8222-222222222222";
const attemptId = "33333333-3333-4333-8333-333333333333";
const contentId = "44444444-4444-4444-8444-444444444444";
const providerInstanceId = "55555555-5555-4555-8555-555555555555";
const modelId = "model-a";
const digest = "a".repeat(64);
const now = "2026-08-06T12:00:00.000Z";

function viewWithAttempt(
  outcome: "streaming" | "waiting" | "failed" | "completed",
  options?: {
    readonly usageLimit?: {
      readonly kind: "temporary" | "exhausted" | "billing";
      readonly resetsAt: string;
    };
    readonly releasedStopId?: string;
  },
) {
  return decodeFolderlessThreadView({
    thread: {
      id: threadId,
      title: "Live",
      lifecycle: "active",
      providerInstanceId,
      modelId,
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be brief.",
      ...(options?.releasedStopId === undefined ? {} : { releasedStopId: options.releasedStopId }),
      version: 3,
      createdAt: now,
      updatedAt: now,
    },
    turns: [
      {
        id: turnId,
        threadId,
        sequence: 1,
        userMessageRef: { contentId, digest, byteLength: 4 },
        attachmentIds: [],
        attempts: [
          {
            id: attemptId,
            turnId,
            threadId,
            providerInstanceId,
            providerSessionId: "66666666-6666-4666-8666-666666666666",
            modelId,
            contextManifestId: "77777777-7777-4777-8777-777777777777",
            outcome,
            ...(options?.usageLimit === undefined ? {} : { usageLimit: options.usageLimit }),
            responseRefs: [],
            citationIds: [],
            createdAt: now,
            updatedAt: now,
          },
        ],
        createdAt: now,
      },
    ],
    lastSequence: 1,
    contents: [],
    attachments: [],
    citations: [],
    workItems: [],
    workListVersion: 1,
    followUpVersion: 1,
  });
}

describe("mobileFolderlessAttempt helpers", () => {
  it("finds the latest active attempt", () => {
    const view = viewWithAttempt("streaming");
    expect(latestActiveFolderlessAttempt(view)?.id).toBe(attemptId);
    expect(latestRetryableFolderlessAttempt(view)).toBeUndefined();
  });

  it("finds the latest retryable attempt", () => {
    const view = viewWithAttempt("failed");
    expect(latestActiveFolderlessAttempt(view)).toBeUndefined();
    expect(latestRetryableFolderlessAttempt(view)?.outcome).toBe("failed");
  });

  it("offers no retry of a failure that a later attempt or turn got past", () => {
    const failed = viewWithAttempt("failed");
    const [turn] = failed.turns;
    const [attempt] = turn?.attempts ?? [];
    if (turn === undefined || attempt === undefined) throw new Error("Missing attempt");
    const answered = {
      ...attempt,
      id: "88888888-8888-4888-8888-888888888888" as typeof attempt.id,
      outcome: "completed" as const,
    };
    const retried = { ...failed, turns: [{ ...turn, attempts: [attempt, answered] }] };
    expect(latestRetryableFolderlessAttempt(retried)).toBeUndefined();
    const next = {
      ...turn,
      id: "99999999-9999-4999-8999-999999999999" as typeof turn.id,
      attempts: [answered],
    };
    expect(latestRetryableFolderlessAttempt({ ...failed, turns: [turn, next] })).toBeUndefined();
    // The other way round, the newest turn is the one that failed.
    expect(latestRetryableFolderlessAttempt({ ...failed, turns: [next, turn] })?.outcome).toBe(
      "failed",
    );
  });

  it("identifies a usage-limited waiting attempt and drops it once released", () => {
    const parked = viewWithAttempt("waiting", {
      usageLimit: { kind: "exhausted", resetsAt: "2026-08-06T14:00:00.000Z" },
    });
    expect(latestUsageLimitedFolderlessAttempt(parked)?.id).toBe(attemptId);
    expect(latestActiveFolderlessAttempt(parked)?.id).toBe(attemptId);

    const released = viewWithAttempt("waiting", {
      usageLimit: { kind: "exhausted", resetsAt: "2026-08-06T14:00:00.000Z" },
      releasedStopId: attemptId,
    });
    expect(latestUsageLimitedFolderlessAttempt(released)).toBeUndefined();
    expect(latestActiveFolderlessAttempt(released)).toBeUndefined();
  });
});
