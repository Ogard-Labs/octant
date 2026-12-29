import {
  THREAD_ROUTE,
  decodeCheckoutAttachmentId,
  decodeFolderAttachmentId,
  decodeMentionableThreadId,
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueSnapshot,
  type ThreadMessageQueueHoldReason,
  type ThreadMessageQueueSnapshot,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  canClearFollowUpDraft,
  canSubmitFollowUpState,
  createRecoveredRefusalCleanup,
  decideFollowUpSubmission,
  followUpOriginKey,
  followUpSendAriaLabel,
  resolveFollowUpSubmission,
  shouldQueueFollowUp,
  type FollowUpCompactionSend,
  type FollowUpRouteInput,
  type FollowUpSubmissionPlan,
} from "./followUpPolicy";
import type { TurnSendPreference } from "./turnSendPreference";

const threadId = "11111111-1111-4111-8111-111111111111";
const otherThreadId = "22222222-2222-4222-8222-222222222222";

function snapshotWith(overrides: {
  readonly paused?: boolean;
  readonly holdReason?: ThreadMessageQueueHoldReason;
  readonly queuedCount?: number;
}): ThreadMessageQueueSnapshot {
  const items = Array.from({ length: overrides.queuedCount ?? 0 }, (_, index) => ({
    messageId: `33333333-3333-4333-8333-33333333330${index + 1}`,
    revision: 1,
    status: "queued" as const,
    createdAt: "2026-12-29T10:00:00.000Z",
    payload: { mode: THREAD_ROUTE.checkout, prompt: `Queued ${index + 1}` },
  }));
  return decodeThreadMessageQueueSnapshot({
    scope: { mode: THREAD_ROUTE.checkout, threadId: decodeMentionableThreadId(threadId) },
    version: 1,
    paused: overrides.paused ?? false,
    ...(overrides.holdReason === undefined ? {} : { holdReason: overrides.holdReason }),
    items,
  });
}

function routeInput(overrides: {
  readonly activeTurn?: boolean;
  readonly compactionSend?: FollowUpCompactionSend;
  readonly available?: boolean;
  readonly busy?: boolean;
  readonly uncertain?: boolean;
  readonly snapshot?: ThreadMessageQueueSnapshot;
  readonly turnSendPreference?: TurnSendPreference;
}): FollowUpRouteInput {
  return {
    activeTurn: overrides.activeTurn ?? false,
    compactionSend: overrides.compactionSend ?? "none",
    queue: {
      available: overrides.available ?? true,
      busy: overrides.busy ?? false,
      uncertain: overrides.uncertain ?? false,
      snapshot: overrides.snapshot,
    },
    turnSendPreference: overrides.turnSendPreference ?? "steer",
  };
}

describe("follow-up submission policy", () => {
  interface PolicyCase {
    readonly name: string;
    readonly input: FollowUpRouteInput;
    readonly opposite?: boolean;
    readonly compactFirst?: boolean;
    readonly expectedQueue: boolean;
    readonly expectedCanSubmit: boolean;
    readonly expectedPlan: FollowUpSubmissionPlan;
    readonly expectedLabel: string;
  }

  const cases: ReadonlyArray<PolicyCase> = [
    {
      name: "idle thread with empty queue sends directly",
      input: routeInput({}),
      expectedQueue: false,
      expectedCanSubmit: true,
      expectedPlan: { kind: "direct" },
      expectedLabel: "Send follow-up",
    },
    {
      name: "active turn defaults to steering when preference is steer",
      input: routeInput({ activeTurn: true, turnSendPreference: "steer" }),
      opposite: false,
      expectedQueue: true,
      expectedCanSubmit: true,
      expectedPlan: { kind: "enqueue", timing: undefined },
      expectedLabel: "Send into the running turn",
    },
    {
      name: "active turn queues for next turn on opposite shortcut when preference is steer",
      input: routeInput({ activeTurn: true, turnSendPreference: "steer" }),
      opposite: true,
      expectedQueue: true,
      expectedCanSubmit: true,
      expectedPlan: { kind: "enqueue", timing: "next-turn" },
      expectedLabel: "Send into the running turn",
    },
    {
      name: "active turn defaults to queueing for next turn when preference is queue",
      input: routeInput({ activeTurn: true, turnSendPreference: "queue" }),
      opposite: false,
      expectedQueue: true,
      expectedCanSubmit: true,
      expectedPlan: { kind: "enqueue", timing: "next-turn" },
      expectedLabel: "Queue for the next turn",
    },
    {
      name: "active turn steers on opposite shortcut when preference is queue",
      input: routeInput({ activeTurn: true, turnSendPreference: "queue" }),
      opposite: true,
      expectedQueue: true,
      expectedCanSubmit: true,
      expectedPlan: { kind: "enqueue", timing: undefined },
      expectedLabel: "Queue for the next turn",
    },
    {
      name: "idle paused queue keeps existing order without running-turn timing",
      input: routeInput({
        activeTurn: false,
        turnSendPreference: "queue",
        snapshot: snapshotWith({ paused: true }),
      }),
      opposite: false,
      expectedQueue: true,
      expectedCanSubmit: true,
      expectedPlan: { kind: "enqueue", timing: undefined },
      expectedLabel: "Queue message",
    },
    {
      name: "idle held queue keeps existing order even with opposite shortcut",
      input: routeInput({
        activeTurn: false,
        turnSendPreference: "steer",
        snapshot: snapshotWith({ holdReason: "failed" }),
      }),
      opposite: true,
      expectedQueue: true,
      expectedCanSubmit: true,
      expectedPlan: { kind: "enqueue", timing: undefined },
      expectedLabel: "Queue message",
    },
    {
      name: "idle thread with queued items preserves queue order without next-turn timing",
      input: routeInput({
        activeTurn: false,
        turnSendPreference: "queue",
        snapshot: snapshotWith({ queuedCount: 1 }),
      }),
      expectedQueue: true,
      expectedCanSubmit: true,
      expectedPlan: { kind: "enqueue", timing: undefined },
      expectedLabel: "Queue message",
    },
    {
      name: "automatic compaction queues without applying running-turn timing",
      input: routeInput({
        activeTurn: false,
        compactionSend: "queues",
        turnSendPreference: "queue",
      }),
      expectedQueue: true,
      expectedCanSubmit: true,
      expectedPlan: { kind: "enqueue", timing: undefined },
      expectedLabel: "Queue message",
    },
    {
      name: "manual compaction holds sending even when queue is available",
      input: routeInput({
        activeTurn: false,
        compactionSend: "holds",
        turnSendPreference: "steer",
      }),
      expectedQueue: false,
      expectedCanSubmit: false,
      expectedPlan: { kind: "blocked" },
      expectedLabel: "Send follow-up",
    },
    {
      name: "manual compaction still holds sending while a turn is active",
      input: routeInput({
        activeTurn: true,
        compactionSend: "holds",
        turnSendPreference: "queue",
      }),
      expectedQueue: true,
      expectedCanSubmit: false,
      expectedPlan: { kind: "blocked" },
      expectedLabel: "Queue for the next turn",
    },
    {
      name: "unavailable queue blocks active turn instead of falling back to direct send",
      input: routeInput({
        activeTurn: true,
        available: false,
      }),
      expectedQueue: true,
      expectedCanSubmit: false,
      expectedPlan: { kind: "blocked" },
      expectedLabel: "Send into the running turn",
    },
    {
      name: "unavailable queue blocks idle held queue instead of falling back to direct send",
      input: routeInput({
        activeTurn: false,
        available: false,
        snapshot: snapshotWith({ holdReason: "admission-refused" }),
      }),
      expectedQueue: true,
      expectedCanSubmit: false,
      expectedPlan: { kind: "blocked" },
      expectedLabel: "Queue message",
    },
    {
      name: "uncertain queue blocks submission",
      input: routeInput({
        activeTurn: false,
        uncertain: true,
      }),
      expectedQueue: false,
      expectedCanSubmit: false,
      expectedPlan: { kind: "blocked" },
      expectedLabel: "Send follow-up",
    },
    {
      name: "busy queue blocks submission",
      input: routeInput({
        activeTurn: false,
        busy: true,
      }),
      expectedQueue: false,
      expectedCanSubmit: false,
      expectedPlan: { kind: "blocked" },
      expectedLabel: "Send follow-up",
    },
    {
      name: "compact-first preflight routes an idle follow-up into the queue",
      input: routeInput({
        activeTurn: false,
        turnSendPreference: "queue",
      }),
      compactFirst: true,
      expectedQueue: false,
      expectedCanSubmit: true,
      expectedPlan: { kind: "enqueue", timing: undefined },
      expectedLabel: "Send follow-up",
    },
    {
      name: "compact-first preflight blocks when queue is unavailable rather than direct-sending",
      input: routeInput({
        activeTurn: false,
        available: false,
      }),
      compactFirst: true,
      expectedQueue: false,
      expectedCanSubmit: true,
      expectedPlan: { kind: "blocked" },
      expectedLabel: "Send follow-up",
    },
  ];

  it.each(cases)("$name", (entry) => {
    expect(shouldQueueFollowUp(entry.input)).toBe(entry.expectedQueue);
    expect(canSubmitFollowUpState(entry.input)).toBe(entry.expectedCanSubmit);
    expect(
      decideFollowUpSubmission(entry.input, {
        ...(entry.opposite === undefined ? {} : { opposite: entry.opposite }),
        ...(entry.compactFirst === undefined ? {} : { compactFirst: entry.compactFirst }),
      }),
    ).toEqual(entry.expectedPlan);
    expect(followUpSendAriaLabel(entry.input)).toBe(entry.expectedLabel);
  });

  it("uses the custom direct label only when not queueing", () => {
    expect(followUpSendAriaLabel(routeInput({}), { directLabel: "Create artifact" })).toBe(
      "Create artifact",
    );
    expect(
      followUpSendAriaLabel(routeInput({ snapshot: snapshotWith({ paused: true }) }), {
        directLabel: "Create artifact",
      }),
    ).toBe("Queue message");
  });

  it("runs compaction preflight only for idle non-queueing threads", async () => {
    const preflight = vi.fn(async () => true);
    expect(
      await resolveFollowUpSubmission(routeInput({ activeTurn: true }), {
        opposite: true,
        preflightCompaction: preflight,
      }),
    ).toEqual({ kind: "enqueue", timing: "next-turn" });
    expect(preflight).not.toHaveBeenCalled();

    expect(
      await resolveFollowUpSubmission(routeInput({ activeTurn: false }), {
        preflightCompaction: preflight,
      }),
    ).toEqual({ kind: "enqueue", timing: undefined });
    expect(preflight).toHaveBeenCalledOnce();
  });

  it("guards late draft clears against unmount, host switch, thread switch and newer edits", () => {
    const origin = followUpOriginKey("host-a", threadId);
    expect(
      canClearFollowUpDraft({
        mounted: true,
        currentOrigin: origin,
        sentOrigin: origin,
        currentRevision: 3,
        sentRevision: 3,
      }),
    ).toBe(true);
    expect(
      canClearFollowUpDraft({
        mounted: false,
        currentOrigin: origin,
        sentOrigin: origin,
        currentRevision: 3,
        sentRevision: 3,
      }),
    ).toBe(false);
    expect(
      canClearFollowUpDraft({
        mounted: true,
        currentOrigin: followUpOriginKey("host-b", threadId),
        sentOrigin: origin,
        currentRevision: 3,
        sentRevision: 3,
      }),
    ).toBe(false);
    expect(
      canClearFollowUpDraft({
        mounted: true,
        currentOrigin: followUpOriginKey("host-a", otherThreadId),
        sentOrigin: origin,
        currentRevision: 3,
        sentRevision: 3,
      }),
    ).toBe(false);
    expect(
      canClearFollowUpDraft({
        mounted: true,
        currentOrigin: origin,
        sentOrigin: origin,
        currentRevision: 4,
        sentRevision: 3,
      }),
    ).toBe(false);
  });

  it("scopes recovered refusal attachment cleanup strictly to the captured command thread and mode", async () => {
    const checkoutDiscard = vi.fn(async () => undefined);
    const checkoutCleanup = createRecoveredRefusalCleanup({
      mode: THREAD_ROUTE.checkout,
      discardAttachment: checkoutDiscard,
    });
    const codeAttachment = decodeCheckoutAttachmentId("44444444-4444-4444-8444-444444444444");
    const checkoutEnqueue = decodeThreadMessageQueueCommand({
      kind: "enqueue",
      scope: { mode: THREAD_ROUTE.checkout, threadId: decodeMentionableThreadId(threadId) },
      expectedVersion: 0,
      requestId: "55555555-5555-4555-8555-555555555555",
      messageId: "66666666-6666-4666-8666-666666666666",
      payload: {
        mode: THREAD_ROUTE.checkout,
        prompt: "Check this",
        attachmentIds: [codeAttachment],
      },
    });
    await checkoutCleanup(checkoutEnqueue);
    expect(checkoutDiscard).toHaveBeenCalledExactlyOnceWith(threadId, codeAttachment);

    const folderDiscard = vi.fn(async () => undefined);
    const folderCleanup = createRecoveredRefusalCleanup({
      mode: THREAD_ROUTE.folder,
      discardAttachment: folderDiscard,
    });
    const folderAttachment = decodeFolderAttachmentId("77777777-7777-4777-8777-777777777777");
    const folderEnqueue = decodeThreadMessageQueueCommand({
      kind: "enqueue",
      scope: { mode: THREAD_ROUTE.folder, threadId: decodeMentionableThreadId(otherThreadId) },
      expectedVersion: 0,
      requestId: "88888888-8888-4888-8888-888888888888",
      messageId: "99999999-9999-4999-8999-999999999999",
      payload: {
        mode: THREAD_ROUTE.folder,
        prompt: "Draft brief",
        attachmentIds: [folderAttachment],
      },
    });
    await folderCleanup(checkoutEnqueue);
    expect(folderDiscard).not.toHaveBeenCalled();

    await folderCleanup(folderEnqueue);
    expect(folderDiscard).toHaveBeenCalledExactlyOnceWith(otherThreadId, folderAttachment);

    await checkoutCleanup(
      decodeThreadMessageQueueCommand({
        kind: "pause",
        scope: { mode: THREAD_ROUTE.checkout, threadId: decodeMentionableThreadId(threadId) },
        expectedVersion: 1,
        requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }),
    );
    expect(checkoutDiscard).toHaveBeenCalledOnce();
  });
});
