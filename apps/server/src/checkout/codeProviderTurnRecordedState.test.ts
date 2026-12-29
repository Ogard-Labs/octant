import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isSilentCoordinatorTurnCompletion } from "@octant/domain";
import { readCodeProviderTurnQuietFacts } from "./codeProviderTurnRecordedState";

function committedFrame(
  operationId: string,
  version: number,
  globalSequence: number,
  occurredAt: string,
  event: Record<string, unknown>,
) {
  return {
    aggregateVersion: version,
    globalSequence,
    eventName: "thread.checkout.operation-event-recorded@1",
    payload: {
      threadId: "11111111-1111-4111-8111-111111111111",
      operationId,
      cursor: version,
      occurredAt,
      event,
    },
  };
}

describe("readCodeProviderTurnQuietFacts", () => {
  const providerInstanceId = "22222222-2222-4222-8222-222222222222";
  const sessionId = "33333333-3333-4333-8333-333333333333";
  const routineSender = {
    kind: "wake" as const,
    worker: { threadId: "44444444-4444-4444-8444-444444444444", change: "finished" as const },
  };
  const promptRef = {
    contentId: "55555555-5555-4555-8555-555555555555",
    digest: "a".repeat(64),
    byteLength: 10,
  };

  it("detects closing structured turn decisions from journaled message evidence", () => {
    const operationId = randomUUID();
    const replyRef = {
      contentId: "66666666-6666-4666-8666-666666666666",
      digest: "b".repeat(64),
      byteLength: 120,
    };
    const replyText = [
      "Worker completed the migration dry run.",
      "",
      "```octant-decision",
      JSON.stringify({
        ask: "Ship the schema migration now?",
        options: [
          { label: "Ship now", recommended: true },
          { label: "Hold until Monday", recommended: false },
        ],
      }),
      "```",
    ].join("\n");
    const events = [
      committedFrame(operationId, 1, 10, "2026-07-21T08:00:00.000Z", {
        kind: "conversation-turn-started",
        providerInstanceId,
        modelId: "model-a",
        sessionId,
        prompt: promptRef,
        sender: routineSender,
      }),
      committedFrame(operationId, 2, 11, "2026-07-21T08:00:05.000Z", {
        kind: "provider-content",
        channel: "message",
        content: replyRef,
      }),
      committedFrame(operationId, 3, 12, "2026-07-21T08:00:06.000Z", {
        kind: "operation-result",
        result: { kind: "provider-turn-state", operationId, state: "completed" },
      }),
    ];
    const journal = {
      replayAggregate: ({ afterVersion }: { readonly afterVersion: number }) =>
        events.filter((event) => event.aggregateVersion > afterVersion) as never,
    };

    const facts = readCodeProviderTurnQuietFacts(journal, operationId, {
      readEvidence: (ref) => (ref.contentId === replyRef.contentId ? replyText : undefined),
    });
    expect(facts?.quietSignals.hasDecision).toBe(true);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: facts?.sender,
        ...facts?.quietSignals,
      }),
    ).toBe(false);
  });

  it("detects both image-generation tool steps and standalone thread image jobs", () => {
    const toolOpId = randomUUID();
    const toolEvents = [
      committedFrame(toolOpId, 1, 20, "2026-07-21T08:01:00.000Z", {
        kind: "conversation-turn-started",
        providerInstanceId,
        modelId: "model-a",
        sessionId,
        prompt: promptRef,
        sender: routineSender,
      }),
      committedFrame(toolOpId, 2, 21, "2026-07-21T08:01:02.000Z", {
        kind: "tool-activity",
        toolCallId: "img-call-1",
        toolName: "octant_create_image",
        state: "completed",
      }),
      committedFrame(toolOpId, 3, 22, "2026-07-21T08:01:05.000Z", {
        kind: "operation-result",
        result: { kind: "provider-turn-state", operationId: toolOpId, state: "completed" },
      }),
    ];
    const toolJournal = {
      replayAggregate: ({ afterVersion }: { readonly afterVersion: number }) =>
        toolEvents.filter((event) => event.aggregateVersion > afterVersion) as never,
    };
    const toolFacts = readCodeProviderTurnQuietFacts(toolJournal, toolOpId);
    expect(toolFacts?.quietSignals.hasImageResult).toBe(true);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: toolFacts?.sender,
        ...toolFacts?.quietSignals,
      }),
    ).toBe(false);

    const jobOpId = randomUUID();
    const jobEvents = [
      committedFrame(jobOpId, 1, 30, "2026-07-21T08:02:00.000Z", {
        kind: "conversation-turn-started",
        providerInstanceId,
        modelId: "model-a",
        sessionId,
        prompt: promptRef,
        sender: routineSender,
      }),
      committedFrame(jobOpId, 2, 31, "2026-07-21T08:02:10.000Z", {
        kind: "operation-result",
        result: { kind: "provider-turn-state", operationId: jobOpId, state: "completed" },
      }),
    ];
    const jobJournal = {
      replayAggregate: ({ afterVersion }: { readonly afterVersion: number }) =>
        jobEvents.filter((event) => event.aggregateVersion > afterVersion) as never,
    };
    const inSpan = readCodeProviderTurnQuietFacts(jobJournal, jobOpId, {
      imageJobs: [{ createdAt: "2026-07-21T08:02:05.000Z" }],
      nextTurnStartedAt: "2026-07-21T08:03:00.000Z",
    });
    expect(inSpan?.quietSignals.hasImageResult).toBe(true);
    const outOfSpan = readCodeProviderTurnQuietFacts(jobJournal, jobOpId, {
      imageJobs: [{ createdAt: "2026-07-21T08:03:05.000Z" }],
      nextTurnStartedAt: "2026-07-21T08:03:00.000Z",
    });
    expect(outOfSpan?.quietSignals.hasImageResult).toBe(false);
  });

  it("treats mixed sent and refused delivery receipts as material outcomes", () => {
    const operationId = randomUUID();
    const events = [
      committedFrame(operationId, 1, 40, "2026-07-21T08:04:00.000Z", {
        kind: "conversation-turn-started",
        providerInstanceId,
        modelId: "model-a",
        sessionId,
        prompt: promptRef,
        sender: routineSender,
      }),
      committedFrame(operationId, 2, 41, "2026-07-21T08:04:02.000Z", {
        kind: "tool-activity",
        toolCallId: "send-1",
        toolName: "octant_threads",
        state: "completed",
        sentMessages: [
          { threadId: "44444444-4444-4444-8444-444444444441", state: "sent" },
          {
            threadId: "44444444-4444-4444-8444-444444444442",
            state: "refused",
            reason: "Thread is closed",
          },
        ],
      }),
      committedFrame(operationId, 3, 42, "2026-07-21T08:04:05.000Z", {
        kind: "operation-result",
        result: { kind: "provider-turn-state", operationId, state: "completed" },
      }),
    ];
    const journal = {
      replayAggregate: ({ afterVersion }: { readonly afterVersion: number }) =>
        events.filter((event) => event.aggregateVersion > afterVersion) as never,
    };

    const facts = readCodeProviderTurnQuietFacts(journal, operationId);
    expect(facts?.quietSignals.hasFailure).toBe(true);
    expect(facts?.quietSignals.hasRefusedMessage).toBe(true);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: facts?.sender,
        ...facts?.quietSignals,
      }),
    ).toBe(false);
  });
});
