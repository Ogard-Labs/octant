import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type {
  ProviderContextBreakdown,
  AggregateVersion,
  CheckoutThreadCommand,
  CodeOperationEvent,
  CodeOperationResult,
  ThreadId,
  ProviderInstanceId,
  ProviderModelId,
} from "@octant/contracts";
import { decodeCodeEvidenceContentId, decodeCodeOperationId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { checkoutThreadClient } from "./CodeDeliveryPane.test-fixtures";
import {
  commandReloadsThread,
  approvalCallPreview,
  providerAnswerOutcome,
  providerRequestFromEvent,
  readAllCheckoutTurnSteps,
  sessionStartedAfter,
  totalTurnUsage,
} from "./checkoutThreadControllerState";
import { applyActivityEvent } from "./transcriptActivity";
import { EMPTY_TURN_ACTIVITY } from "../transcript/turnActivity";

const threadId = "00000000-0000-4000-8000-000000000001" as ThreadId;
const expectedVersion = 1 as AggregateVersion;

describe("commandReloadsThread", () => {
  it("keeps the open conversation when only the thread's model or reasoning changes", () => {
    const reasoning: CheckoutThreadCommand = {
      kind: THREAD_COMMAND.checkout.changeProvider,
      threadId,
      expectedVersion,
      providerInstanceId: "provider" as ProviderInstanceId,
      modelId: "model" as ProviderModelId,
      modelOptionValues: { effort: "high" },
    };
    const rename: CheckoutThreadCommand = {
      kind: THREAD_COMMAND.checkout.rename,
      threadId,
      expectedVersion,
      title: "Renamed",
    };

    expect(commandReloadsThread(reasoning, threadId)).toBe(false);
    expect(commandReloadsThread(rename, threadId)).toBe(true);
  });
});

describe("sessionStartedAfter", () => {
  const kept = [
    { id: "u1", role: "user" as const },
    { id: "a1", role: "assistant" as const, status: "completed" as const },
  ];

  it("holds a rewind until a reply that ran in a session of its own follows it", () => {
    expect(sessionStartedAfter(kept, "a1")).toBe(false);
    // The message is sent, and its turn stops before a session started: the
    // old session still holds the removed turns.
    const stopped = [
      ...kept,
      { id: "u2", role: "user" as const },
      { id: "a2", role: "assistant" as const, status: "failed" as const },
    ];
    expect(sessionStartedAfter(stopped, "a1")).toBe(false);
    expect(
      sessionStartedAfter(
        [...stopped.slice(0, 3), { id: "a2", role: "assistant", status: "completed" }],
        "a1",
      ),
    ).toBe(true);
    // A handoff is journaled only once its new session is ready.
    expect(
      sessionStartedAfter(
        [
          ...stopped.slice(0, 3),
          { id: "a2", role: "assistant", status: "failed", handoff: {} as never },
        ],
        "a1",
      ),
    ).toBe(true);
  });

  it("reads a conversation rewound to nothing from its first message", () => {
    expect(sessionStartedAfter([], "")).toBe(false);
    expect(sessionStartedAfter(kept, "")).toBe(true);
  });
});

describe("totalTurnUsage", () => {
  it("keeps the latest turn's compaction point and drops it when that turn names none", () => {
    const first = {
      inputTokens: 10,
      outputTokens: 2,
      contextTokens: 90_000,
      autoCompactThreshold: 167_000,
    };
    const second = { inputTokens: 12, outputTokens: 3, contextTokens: 95_000 };

    expect(totalTurnUsage(new Map([["a", first]]))).toMatchObject({
      contextTokens: 90_000,
      autoCompactThreshold: 167_000,
    });
    const later = totalTurnUsage(
      new Map([
        ["a", first],
        ["b", second],
      ]),
    );
    expect(later).toMatchObject({ contextTokens: 95_000 });
    // A runtime that stopped promising to compact must not leave the last
    // promise standing as the thread's.
    expect(later).not.toHaveProperty("autoCompactThreshold");
  });

  it("keeps the latest breakdown that was reported while a later turn has not yet reported one", () => {
    const earlier: ProviderContextBreakdown = {
      parts: [{ kind: "messages", tokens: 900, accuracy: "provider-reported" }],
    };
    const settled: ProviderContextBreakdown = {
      parts: [{ kind: "messages", tokens: 2_400, accuracy: "provider-reported" }],
    };
    const first = { inputTokens: 10, outputTokens: 2, contextBreakdown: earlier };
    const second = { inputTokens: 12, outputTokens: 3, contextBreakdown: settled };
    // A turn that is still running has reported usage but not yet its make-up.
    const running = { inputTokens: 14, outputTokens: 1 };

    expect(totalTurnUsage(new Map([["a", first]]))).toMatchObject({ contextBreakdown: earlier });
    expect(
      totalTurnUsage(
        new Map([
          ["a", first],
          ["b", second],
        ]),
      ),
    ).toMatchObject({ contextBreakdown: settled });
    expect(
      totalTurnUsage(
        new Map([
          ["a", first],
          ["b", second],
          ["c", running],
        ]),
      ),
    ).toMatchObject({ contextBreakdown: settled });
    expect(totalTurnUsage(new Map([["a", running]]))).not.toHaveProperty("contextBreakdown");
  });
});

describe("providerRequestFromEvent", () => {
  const asked = {
    kind: "approval-requested",
    approvalId: "30000000-0000-4000-8000-000000000003",
    action: "provider-tool",
    summary: "Let this thread use Henrik's iPhone?",
  } as const;

  it("keeps a provider's whole question set on one input request so its thread shows one card", () => {
    const questionnaire = {
      allowComment: false,
      questions: [
        {
          id: "q0",
          header: "Layout",
          prompt: "Which layout?",
          selection: "single" as const,
          options: [{ id: "o0", label: "Grid" }],
        },
        {
          id: "q1",
          header: "Checks",
          prompt: "Which checks?",
          selection: "multiple" as const,
          options: [{ id: "o0", label: "Lint" }],
        },
      ],
    };
    const request = providerRequestFromEvent({
      kind: "input-requested",
      requestId: "req-1",
      prompt: "Layout · Checks",
      options: [],
      questionnaire,
    } as never);
    expect(request).toEqual({
      kind: "input",
      requestId: "req-1",
      prompt: "Layout · Checks",
      options: [],
      questionnaire,
    });
    // Octant's own harness questionnaire is drawn from its session read instead.
    expect(
      providerRequestFromEvent({
        kind: "input-requested",
        requestId: "req-2",
        prompt: "Layout · Checks",
        options: [],
        questionnaire,
        harness: true,
      } as never),
    ).toBeUndefined();
  });

  it("reads an approval an older journal marked for the host's own windows as any other approval", () => {
    expect(providerRequestFromEvent({ ...asked, localPersonOnly: true } as never)).toEqual({
      kind: "approval",
      approvalId: asked.approvalId,
      summary: asked.summary,
    });
  });

  it("names the call an approval gates, so its card can show what would run", () => {
    expect(providerRequestFromEvent({ ...asked, toolCallId: "call-7" } as never)).toEqual({
      kind: "approval",
      approvalId: asked.approvalId,
      summary: asked.summary,
      toolCallId: "call-7",
    });
  });
});

describe("approvalCallPreview", () => {
  // The rows as the journal builds them: the Codex adapter's start names the
  // command, and the progress line after it says only that the tool runs.
  const fold = (...events: ReadonlyArray<Extract<CodeOperationEvent, { kind: "tool-activity" }>>) =>
    new Map([
      [
        "turn-1",
        events.reduce(
          (activity, event) => applyActivityEvent(activity, event),
          EMPTY_TURN_ACTIVITY,
        ),
      ],
    ]);
  const started = (argument?: string) =>
    ({
      kind: "tool-activity",
      toolCallId: "call-7",
      toolName: "Bash",
      state: "started",
      ...(argument === undefined ? {} : { argument }),
    }) satisfies Extract<CodeOperationEvent, { kind: "tool-activity" }>;
  const running = {
    kind: "tool-activity",
    toolCallId: "call-7",
    toolName: "Bash",
    state: "running",
    summary: "Tool is running.",
  } satisfies Extract<CodeOperationEvent, { kind: "tool-activity" }>;

  it("shows the command the gated call was asked to run, not its progress text", () => {
    const activity = fold(started("bun test apps/web/src/composer"), running);
    expect(approvalCallPreview(activity, "call-7")).toBe("bun test apps/web/src/composer");
  });

  it("shows the command a streamed start named on the progress after it", () => {
    // The Claude adapter opens the row before the call's input arrives, then
    // names the command once it does.
    const named = { ...running, summary: "Tool is ready to run.", argument: "bun test apps/web" };
    expect(approvalCallPreview(fold(started(), named, running), "call-7")).toBe(
      "bun test apps/web",
    );
  });

  it("names nothing when the call's row carries only progress text", () => {
    expect(approvalCallPreview(fold(started(), running), "call-7")).toBeUndefined();
  });

  it("names nothing when the approval names no call, or a call no turn holds", () => {
    const activity = fold(started("bun test apps/web/src/composer"));
    expect(approvalCallPreview(activity, undefined)).toBeUndefined();
    expect(approvalCallPreview(activity, "call-9")).toBeUndefined();
  });
});

describe("an answer to a provider's question or approval", () => {
  const turnState = (fields: Record<string, unknown>) =>
    ({
      kind: "provider-turn-state",
      operationId: "00000000-0000-4000-8000-000000000001",
      ...fields,
    }) as unknown as CodeOperationResult;

  it("is refused when a turn still running names why it did not take it, and taken when it names nothing", () => {
    expect(
      providerAnswerOutcome(
        turnState({
          state: "running",
          failure: { category: "stale", message: "That question is no longer pending." },
        }),
      ),
    ).toEqual({ status: "refused", message: "That question is no longer pending." });
    expect(providerAnswerOutcome(turnState({ state: "waiting" }))).toEqual({ status: "answered" });
    expect(providerAnswerOutcome(turnState({ state: "interrupted" }))).toEqual({
      status: "answered",
    });
  });
});

describe("readAllCheckoutTurnSteps", () => {
  it("reads the reasoning text of every kept step in one batch rather than one request each", async () => {
    const operationId = decodeCodeOperationId("70000000-0000-4000-8000-000000000001");
    const contentIds = [1, 2, 3].map((n) =>
      decodeCodeEvidenceContentId(`30000000-0000-4000-8000-00000000000${n}`),
    );
    const base = checkoutThreadClient();
    const operationContents = vi.fn(async () => ({
      threadId,
      items: contentIds.map((contentId, index) => ({
        operationId,
        contentId,
        text: `thought ${index + 1};`,
      })),
    }));
    const operationContent = vi.fn(async () => new TextEncoder().encode("one by one"));
    const client = {
      ...base,
      operationContent,
      operationContents,
      turnSteps: vi.fn(async () => ({
        truncated: false,
        steps: contentIds.map((contentId) => ({
          kind: "reasoning" as const,
          content: { contentId, digest: "0".repeat(64), byteLength: 10 },
        })),
      })),
    };

    const activity = await readAllCheckoutTurnSteps(
      client,
      threadId,
      operationId,
      EMPTY_TURN_ACTIVITY,
    );

    expect(activity.reasoning).toBe("thought 1;thought 2;thought 3;");
    expect(operationContents).toHaveBeenCalledOnce();
    expect(operationContent).not.toHaveBeenCalled();
  });
});
