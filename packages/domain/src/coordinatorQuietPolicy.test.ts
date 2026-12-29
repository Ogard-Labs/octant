import { describe, expect, it } from "vitest";
import {
  classifyCoordinatorTurnVisibility,
  extractFolderTurnMaterialOutcome,
  groupCoordinatorTranscriptItems,
  hasImageJobInTurnSpan,
  hasRefusedSentMessages,
  isImageResultToolName,
  isQuietCoordinatorReplyDetail,
  isRoutineCoordinatorSender,
  isSilentCoordinatorTurnCompletion,
  resolveCoordinatorTranscriptRevealKey,
  unansweredUserTurnNotice,
} from "./coordinatorQuietPolicy";

describe("coordinator quiet policy", () => {
  it("applies quiet grouping only to answers and failures Reply detail levels", () => {
    expect(isQuietCoordinatorReplyDetail("answers")).toBe(true);
    expect(isQuietCoordinatorReplyDetail("failures")).toBe(true);
    expect(isQuietCoordinatorReplyDetail("low")).toBe(false);
    expect(isQuietCoordinatorReplyDetail("medium")).toBe(false);
    expect(isQuietCoordinatorReplyDetail("high")).toBe(false);
  });

  it("identifies routine worker wakes and keeps failures, escalations, unclassified/scheduled/mailbox wakes, and person turns visible", () => {
    expect(
      isRoutineCoordinatorSender({
        kind: "wake",
        worker: { threadId: "w-1", change: "finished" },
      }),
    ).toBe(true);
    expect(
      isRoutineCoordinatorSender({
        kind: "wake",
        worker: { threadId: "w-1", change: "settled" },
      }),
    ).toBe(true);
    expect(
      isRoutineCoordinatorSender({
        kind: "wake",
        worker: { threadId: "w-1", change: "changed-model" },
      }),
    ).toBe(true);
    expect(isRoutineCoordinatorSender({ kind: "worker", threadId: "w-1" })).toBe(true);
    // Worker sender without explicit worker thread origin is not routine.
    expect(isRoutineCoordinatorSender({ kind: "worker" })).toBe(false);
    // Unclassified wakes, scheduled self-wakes, and mailbox wakes are NEVER routine.
    expect(isRoutineCoordinatorSender({ kind: "wake" })).toBe(false);
    expect(
      isRoutineCoordinatorSender({
        kind: "wake",
        threadId: "coord-1",
        textAt: { start: 10, end: 40 },
      }),
    ).toBe(false);
    expect(
      isRoutineCoordinatorSender({
        kind: "wake",
        threadId: "other-1",
        textNotKept: true,
      }),
    ).toBe(false);
    expect(
      isRoutineCoordinatorSender({
        kind: "wake",
        worker: { threadId: "w-1", change: "failed" },
      }),
    ).toBe(false);
    expect(
      isRoutineCoordinatorSender({
        kind: "wake",
        worker: { threadId: "w-1", change: "needs-person" },
      }),
    ).toBe(false);
    expect(
      isRoutineCoordinatorSender({
        kind: "wake",
        worker: { threadId: "w-1", change: "asked" },
      }),
    ).toBe(false);
    expect(isRoutineCoordinatorSender(undefined)).toBe(false);
    expect(
      isRoutineCoordinatorSender({
        kind: "worker",
        threadId: "w-1",
        confirmedByPerson: true,
      }),
    ).toBe(false);
  });

  it("deduplicates running count by exchange identity when two rows share one running exchange", () => {
    const items = [
      { id: "m-user", op: "op-running", routine: true, running: true },
      { id: "m-assistant", op: "op-running", routine: true, running: true },
    ];
    const grouped = groupCoordinatorTranscriptItems(items, {
      enabled: true,
      keyOf: (item) => item.id,
      exchangeIdOf: (item) => item.op,
      classify: () => "routine-activity",
      isRunning: (item) => item.running,
    });
    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({
      kind: "routine-group",
      exchangeCount: 1,
      runningCount: 1,
      label: "1 routine worker update · 1 running",
    });
  });

  it("groups consecutive routine worker exchanges with live running counts and expands for Find", () => {
    const items = [
      { id: "m1", op: "op1", routine: false, running: false },
      { id: "m2", op: "op2", routine: true, running: false },
      { id: "m3", op: "op2", routine: true, running: false },
      { id: "m4", op: "op3", routine: true, running: true },
      { id: "m5", op: "op4", routine: false, running: false },
    ];
    const grouped = groupCoordinatorTranscriptItems(items, {
      enabled: true,
      keyOf: (item) => item.id,
      exchangeIdOf: (item) => item.op,
      classify: (item) => (item.routine ? "routine-activity" : "visible"),
      isRunning: (item) => item.running,
    });
    expect(grouped).toHaveLength(3);
    expect(grouped[0]).toEqual({ kind: "item", item: items[0] });
    expect(grouped[1]).toMatchObject({
      kind: "routine-group",
      key: "routine:m2",
      exchangeCount: 2,
      runningCount: 1,
      label: "2 routine worker updates · 1 running",
    });
    expect(grouped[2]).toEqual({ kind: "item", item: items[4] });

    // Expanding for Find reveals every retained entry in exact original order.
    const revealed = groupCoordinatorTranscriptItems(items, {
      enabled: true,
      revealAll: true,
      keyOf: (item) => item.id,
      classify: (item) => (item.routine ? "routine-activity" : "visible"),
    });
    expect(revealed).toHaveLength(5);
  });

  it("always keeps failures, safety decisions, credentials, plan changes, and pending requests visible", () => {
    const routineWake = {
      kind: "wake" as const,
      worker: { threadId: "w-1", change: "finished" as const },
    };
    expect(
      classifyCoordinatorTurnVisibility({
        level: "answers",
        sender: routineWake,
      }),
    ).toBe("routine-activity");
    expect(
      classifyCoordinatorTurnVisibility({
        level: "answers",
        sender: routineWake,
        hasFailure: true,
      }),
    ).toBe("visible");
    expect(
      classifyCoordinatorTurnVisibility({
        level: "answers",
        sender: routineWake,
        hasPendingRequest: true,
      }),
    ).toBe("visible");
    expect(
      classifyCoordinatorTurnVisibility({
        level: "answers",
        sender: routineWake,
        hasSafetyDecision: true,
      }),
    ).toBe("visible");
    expect(
      classifyCoordinatorTurnVisibility({
        level: "answers",
        sender: routineWake,
        hasCredential: true,
      }),
    ).toBe("visible");
    expect(
      classifyCoordinatorTurnVisibility({
        level: "answers",
        sender: routineWake,
        hasPlanChange: true,
      }),
    ).toBe("visible");
    expect(
      classifyCoordinatorTurnVisibility({
        level: "answers",
        sender: routineWake,
        hasImageResult: true,
      }),
    ).toBe("visible");
  });

  it("maps turn reveal targets inside a folded activity group to that group's key", () => {
    const items = [
      { id: "m1", op: "op1", routine: false },
      { id: "m2", op: "op2", routine: true },
      { id: "m3", op: "op2", routine: true },
      { id: "m4", op: "op3", routine: false },
    ];
    const grouped = groupCoordinatorTranscriptItems(items, {
      enabled: true,
      keyOf: (item) => item.id,
      exchangeIdOf: (item) => item.op,
      classify: (item) => (item.routine ? "routine-activity" : "visible"),
    });
    expect(resolveCoordinatorTranscriptRevealKey(grouped, (item) => item.id, undefined)).toBe(
      undefined,
    );
    expect(resolveCoordinatorTranscriptRevealKey(grouped, (item) => item.id, "m1")).toBe("m1");
    expect(resolveCoordinatorTranscriptRevealKey(grouped, (item) => item.id, "m2")).toBe(
      "routine:m2",
    );
    expect(resolveCoordinatorTranscriptRevealKey(grouped, (item) => item.id, "m3")).toBe(
      "routine:m2",
    );
    expect(resolveCoordinatorTranscriptRevealKey(grouped, (item) => item.id, "m4")).toBe("m4");
    expect(resolveCoordinatorTranscriptRevealKey(grouped, (item) => item.id, "routine:m2")).toBe(
      "routine:m2",
    );
  });

  it("suppresses unread/push only for routine background coordinator completions", () => {
    const routineWake = {
      kind: "wake" as const,
      worker: { threadId: "w-1", change: "finished" as const },
    };
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: routineWake,
      }),
    ).toBe(true);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: false,
        sender: routineWake,
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: undefined,
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: routineWake,
        failed: true,
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: routineWake,
        hasPendingRequest: true,
      }),
    ).toBe(false);
    // Unclassified wakes, scheduled self-wakes, and mailbox wakes never stay silent.
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: { kind: "wake" },
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: { kind: "wake", threadId: "coord-1", textAt: { start: 10, end: 25 } },
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: { kind: "wake", threadId: "w-1", textNotKept: true },
      }),
    ).toBe(false);
    // Worker turns with deliverables, plan changes, credentials, or decisions stay visible and alert.
    const workerSender = { kind: "worker" as const, threadId: "w-1" };
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: workerSender,
        hasDeliverable: true,
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: workerSender,
        hasPlanChange: true,
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: workerSender,
        hasCredential: true,
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: workerSender,
        hasDecision: true,
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: workerSender,
        hasSafetyDecision: true,
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: workerSender,
        hasRefusedMessage: true,
      }),
    ).toBe(false);
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: workerSender,
        hasImageResult: true,
      }),
    ).toBe(false);
  });

  it("treats mixed sent+refused delivery receipts and image results as material outcomes", () => {
    const routineWake = {
      kind: "wake" as const,
      worker: { threadId: "w-1", change: "finished" as const },
    };
    const mixedDeliveryOutcome = extractFolderTurnMaterialOutcome({
      status: "completed",
      toolSteps: [
        {
          toolCallId: "msg-1",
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
        } as never,
      ],
    });
    expect(hasRefusedSentMessages([{ state: "sent" }, { state: "refused" }])).toBe(true);
    expect(hasRefusedSentMessages([{ state: "sent" }])).toBe(false);
    expect(mixedDeliveryOutcome).toMatchObject({ hasFailure: true, hasRefusedMessage: true });
    expect(
      classifyCoordinatorTurnVisibility({
        level: "answers",
        sender: routineWake,
        ...mixedDeliveryOutcome,
      }),
    ).toBe("visible");
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: routineWake,
        ...mixedDeliveryOutcome,
      }),
    ).toBe(false);

    expect(isImageResultToolName("octant_create_image")).toBe(true);
    expect(isImageResultToolName("mcp__octant__octant_create_image")).toBe(true);
    expect(isImageResultToolName("read_file")).toBe(false);
    const imageToolOutcome = extractFolderTurnMaterialOutcome({
      status: "completed",
      toolSteps: [{ toolCallId: "img-1", toolName: "octant_create_image", state: "completed" }],
    });
    expect(imageToolOutcome).toMatchObject({ hasImageResult: true });
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: routineWake,
        ...imageToolOutcome,
      }),
    ).toBe(false);

    expect(
      hasImageJobInTurnSpan([{ createdAt: "2026-07-27T08:01:30.000Z" }], {
        startedAt: "2026-07-27T08:01:00.000Z",
        nextTurnStartedAt: "2026-07-27T08:02:00.000Z",
      }),
    ).toBe(true);
    expect(
      hasImageJobInTurnSpan([{ createdAt: "2026-07-27T08:02:30.000Z" }], {
        startedAt: "2026-07-27T08:01:00.000Z",
        nextTurnStartedAt: "2026-07-27T08:02:00.000Z",
      }),
    ).toBe(false);
    const standaloneImageOutcome = extractFolderTurnMaterialOutcome(
      {
        status: "completed",
        acceptedAt: "2026-07-27T08:01:00.000Z",
      },
      { imageJobs: [{ createdAt: "2026-07-27T08:01:15.000Z" }] },
    );
    expect(standaloneImageOutcome).toMatchObject({ hasImageResult: true });
    expect(
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: routineWake,
        ...standaloneImageOutcome,
      }),
    ).toBe(false);
  });

  it("explains an unanswered user turn without hiding real replies or restarting stopped turns", () => {
    expect(
      unansweredUserTurnNotice({
        isCoordinator: true,
        sender: undefined,
        status: "completed",
        answerText: "Here is the summary.",
      }),
    ).toBeUndefined();
    expect(
      unansweredUserTurnNotice({
        isCoordinator: true,
        sender: undefined,
        status: "completed",
        answerText: "   ",
      }),
    ).toMatchObject({
      headline: "Turn finished with no visible reply",
    });
    expect(
      unansweredUserTurnNotice({
        isCoordinator: true,
        sender: undefined,
        status: "interrupted",
        stoppedByPerson: true,
        answerText: "",
      }),
    ).toMatchObject({
      headline: "Turn stopped before a reply",
    });
    expect(
      unansweredUserTurnNotice({
        isCoordinator: true,
        sender: undefined,
        status: "completed",
        answerText: "",
        hasPendingWork: true,
      }),
    ).toBeUndefined();
  });
});
