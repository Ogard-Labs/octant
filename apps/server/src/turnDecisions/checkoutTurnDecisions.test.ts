import {
  decodeCodeEvidenceReference,
  decodeCodeRuntimeWork,
  decodeThreadWithCheckout,
  decodeWindowId,
  type CodeEvidenceReference,
  type CodeOperationEventFrame,
  type ThreadWithCheckout,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import { describe, expect, it, vi } from "vitest";
import type { ProjectedCheckoutRuntimeWork } from "../persistence/checkoutThreadProjection";
import { DecisionHistory, decisionKey, type DecisionHistoryRead } from "./decisionHistory";
import { CheckoutTurnDecisions } from "./checkoutTurnDecisions";

const now = "2026-10-09T09:00:00.000Z";
const ended = "2026-10-09T09:05:00.000Z";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000a01");
const threadId = "00000000-0000-4000-8000-000000000a02";
const checkoutId = "00000000-0000-4000-8000-000000000a03";
const asking = "00000000-0000-4000-8000-000000000a04";
const decisionBlock =
  '```octant-decision\n{"ask":"Merge it now?","options":[{"label":"Merge it","recommended":true},{"label":"Hold"}]}\n```';

describe("Checkout turn decisions", () => {
  it("lists the ask a finished turn's message content closes with", async () => {
    const { decisions } = fixture({ message: [`Checks are green.\n\n`, decisionBlock] });
    expect(await decisions.listForWindow(windowId)).toEqual([
      {
        mode: "code",
        kind: "decision",
        projectId: thread().projectId,
        threadId,
        threadTitle: "Parser fix",
        requestedAt: ended,
        text: "Merge it now?",
        options: [
          { label: "Merge it", recommended: true },
          { label: "Hold", recommended: false },
        ],
        askedBy: { providerInstanceId: "00000000-0000-4000-8000-000000000a07", modelId: "model-a" },
        answer: { threadId, checkoutId, operationId: asking },
      },
    ]);
  });

  it("names the model the turn ran on after the thread has moved to another model", async () => {
    const { decisions } = fixture({
      message: [decisionBlock],
      thread: { modelId: "model-b" },
    });
    const [request] = await decisions.listForWindow(windowId);
    expect(request?.kind === "decision" ? request.askedBy : undefined).toEqual({
      providerInstanceId: "00000000-0000-4000-8000-000000000a07",
      modelId: "model-a",
    });
  });

  it("names no model when the turn's journal does not record one", async () => {
    const { decisions } = fixture({
      message: [decisionBlock],
      thread: { modelId: "model-b" },
      ranOn: null,
    });
    const [request] = await decisions.listForWindow(windowId);
    expect(request?.kind === "decision" ? "askedBy" in request : undefined).toBe(false);
  });

  it("carries the why and urgency the block states onto the request", async () => {
    const { decisions } = fixture({
      message: [
        '```octant-decision\n{"ask":"Merge it now?","why":"The freeze starts tonight.","urgent":true,"options":[{"label":"Merge it","recommended":true,"detail":"Ships tonight"}]}\n```',
      ],
    });
    const [request] = await decisions.listForWindow(windowId);
    expect(request).toMatchObject({
      why: "The freeze starts tonight.",
      urgent: true,
      options: [{ label: "Merge it", recommended: true, detail: "Ships tonight" }],
    });
  });

  it("raises nothing from reasoning or any content outside the reply", async () => {
    const { decisions } = fixture({
      message: ["Done, nothing needs you."],
      reasoning: decisionBlock,
    });
    expect(await decisions.listForWindow(windowId)).toEqual([]);
  });

  it("lists nothing for a thread that is archived, completed, or snoozed", async () => {
    for (const rest of [
      { lifecycle: "archived" as const },
      { completedAt: now },
      { markedDoneAt: now },
      { snooze: { until: "2026-10-10T09:00:00.000Z", at: now } },
    ]) {
      const { decisions, sources } = fixture({ message: [decisionBlock], thread: rest });
      expect(await decisions.listForWindow(windowId)).toEqual([]);
      expect(
        await decisions.listForWindow(windowId, {
          history: new DecisionHistory(),
          suggestions: [],
        }),
      ).toEqual([]);
      expect(sources.replay).not.toHaveBeenCalled();
    }
  });

  it("lists nothing on a thread whose next turn this window's send command would refuse", async () => {
    const { decisions, sources } = fixture({ message: [decisionBlock], admitted: false });
    expect(await decisions.listForWindow(windowId)).toEqual([]);
    expect(sources.admitsTurn).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ id: threadId }),
    );
  });

  it("lists nothing once a newer turn has started", async () => {
    const { decisions } = fixture({ message: [decisionBlock], newerTurn: "running" });
    expect(await decisions.listForWindow(windowId)).toEqual([]);
  });

  it("skips rewind lookups for listed threads without a completed provider turn", () => {
    const { sources } = fixture({ message: [decisionBlock], newerTurn: "running" });
    const rewoundTurnIds = vi.fn(() => new Set<string>());
    const decisions = new CheckoutTurnDecisions({ ...sources, rewoundTurnIds });
    expect(decisions.forThread(thread(), [])).toBeUndefined();
    expect(decisions.forThread(thread(), sources.runtimeWorks().slice(1))).toBeUndefined();
    expect(rewoundTurnIds).not.toHaveBeenCalled();
    expect(sources.replay).not.toHaveBeenCalled();
  });

  it("keeps older unanswered Code choices visible after a quiet routine and honors resolutions and rewinds", () => {
    const { sources } = fixture({ message: [decisionBlock], newerTurn: "completed" });
    const rewound = new Set<string>();
    const decisions = new CheckoutTurnDecisions({ ...sources, rewoundTurnIds: () => rewound });
    const history = new DecisionHistory();
    const resolved = new Set<string>();
    const clear = () =>
      history.clearForSettlement(
        (read) => decisions.historyForThread(thread(), read),
        (key) => resolved.has(key),
      );
    expect(decisions.forThread(thread())).toBeUndefined();
    expect(clear()).toBe(false);
    resolved.add(decisionKey("code", threadId, asking));
    expect(clear()).toBe(true);
    resolved.clear();
    rewound.add(asking);
    expect(clear()).toBe(true);
  });

  it("refuses quiet settlement when an earlier Code reply cannot be read", () => {
    const { decisions } = fixture({
      message: [decisionBlock],
      newerTurn: "completed",
      unreadable: true,
    });
    expect(
      new DecisionHistory().clearForSettlement(
        (read) => decisions.historyForThread(thread(), read),
        () => false,
      ),
    ).toBe(false);
  });

  it("keeps older asks and excludes private reasoning from suggested questions", async () => {
    const question = "Should I update the guide?";
    const { decisions } = fixture({
      message: [question + "\n\n", decisionBlock],
      reasoning: "Should I publish this?",
      newerTurn: "running",
    });
    const read: DecisionHistoryRead = { history: new DecisionHistory(), suggestions: [] };
    expect(await decisions.listForWindow(windowId, read)).toMatchObject([
      { text: "Merge it now?", historical: true, answer: { operationId: asking } },
    ]);
    expect(read.suggestions).toMatchObject([
      { mode: "code", threadId, sourceTurnId: asking, sourceOffset: 0, text: question },
    ]);
  });

  it("finds the decision that waits now in a Project the window has not opened, and names it so", async () => {
    const { decisions } = fixture({
      message: ["Should I update the guide?\n\n", decisionBlock],
      admitted: false,
      admittedOnceOpened: true,
    });
    const read = { history: new DecisionHistory(), suggestions: [], onUnopened: vi.fn() };
    const rows = await decisions.listForWindow(windowId, read);
    expect(rows).toMatchObject([{ kind: "decision", text: "Merge it now?" }]);
    expect(read.onUnopened).toHaveBeenCalledExactlyOnceWith(rows[0]);
    // Suggestions are read once the window opens the Project.
    expect(read.suggestions).toEqual([]);

    const closed = fixture({ message: [decisionBlock], admitted: false });
    expect(await closed.decisions.listForWindow(windowId, read)).toEqual([]);
  });

  it("rechecks authority without replaying unchanged history and never reads an unauthorized reply", async () => {
    const { decisions, sources } = fixture({ message: [decisionBlock] });
    const history = new DecisionHistory();
    for (let i = 0; i < 2; i++)
      await decisions.listForWindow(windowId, { history, suggestions: [] });
    expect(sources.replay).toHaveBeenCalledOnce();
    expect(sources.admitsTurn).toHaveBeenCalledTimes(2);
    const hidden = fixture({ message: [decisionBlock], admitted: false });
    expect(await hidden.decisions.listForWindow(windowId, { history, suggestions: [] })).toEqual(
      [],
    );
    expect(hidden.sources.replay).not.toHaveBeenCalled();
    expect(hidden.sources.runtimeWorks).not.toHaveBeenCalled();
  });

  it("drops both cached decisions and suggestions after a conversation rewind", async () => {
    const { sources } = fixture({ message: ["Should I update the guide?\n\n", decisionBlock] });
    const rewound = new Set<string>();
    const decisions = new CheckoutTurnDecisions({ ...sources, rewoundTurnIds: () => rewound });
    const history = new DecisionHistory();
    const before: DecisionHistoryRead = { history, suggestions: [] };
    expect(await decisions.listForWindow(windowId, before)).toHaveLength(1);
    expect(before.suggestions).toHaveLength(1);
    rewound.add(asking);
    const after: DecisionHistoryRead = { history, suggestions: [] };
    expect(await decisions.listForWindow(windowId, after)).toEqual([]);
    expect(after.suggestions).toEqual([]);
    expect(await decisions.listForWindow(windowId)).toEqual([]);
    expect(sources.replay).toHaveBeenCalledOnce();
  });

  it("reads a finished reply once and reads again after a reply it could not read", async () => {
    const { decisions, sources } = fixture({ message: [decisionBlock] });
    await decisions.listForWindow(windowId);
    await decisions.listForWindow(windowId);
    expect(sources.replay).toHaveBeenCalledOnce();

    const unreadable = fixture({ message: [decisionBlock], unreadable: true });
    expect(await unreadable.decisions.listForWindow(windowId)).toEqual([]);
    await unreadable.decisions.listForWindow(windowId);
    expect(unreadable.sources.replay).toHaveBeenCalledTimes(2);
  });
});

function thread(overrides: Partial<Record<string, unknown>> = {}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id: threadId,
    projectId: "00000000-0000-4000-8000-000000000a05",
    bindingRevisionId: "00000000-0000-4000-8000-000000000a06",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId,
    title: "Parser fix",
    lifecycle: "active",
    providerInstanceId: "00000000-0000-4000-8000-000000000a07",
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/parser",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

function fixture(options: {
  readonly message: ReadonlyArray<string>;
  readonly reasoning?: string;
  readonly thread?: Partial<Record<string, unknown>>;
  readonly newerTurn?: "running" | "completed";
  readonly unreadable?: boolean;
  readonly admitted?: boolean;
  readonly admittedOnceOpened?: boolean;
  /** The model the turn recorded at its start; the turn records none when null. */
  readonly ranOn?: string | null;
}) {
  const texts = new Map<string, string>();
  let contentCounter = 0;
  const reference = (text: string): CodeEvidenceReference => {
    const contentId = `00000000-0000-4000-8000-${String(++contentCounter).padStart(12, "0")}`;
    texts.set(contentId, text);
    return decodeCodeEvidenceReference({
      contentId,
      digest: "0".repeat(64),
      byteLength: text.length,
    });
  };
  const ranOn = options.ranOn === undefined ? "model-a" : options.ranOn;
  const events = [
    ...(ranOn === null
      ? []
      : [
          {
            kind: "conversation-turn-started",
            providerInstanceId: "00000000-0000-4000-8000-000000000a07",
            modelId: ranOn,
            sessionId: "00000000-0000-4000-8000-000000000a09",
            prompt: reference("Fix the parser."),
          },
        ]),
    ...(options.reasoning === undefined
      ? []
      : [
          { kind: "provider-content", channel: "reasoning", content: reference(options.reasoning) },
        ]),
    ...options.message.map((text) => ({
      kind: "provider-content",
      channel: "message",
      content: reference(text),
    })),
    { kind: "operation-state", state: "completed" },
  ];
  const frames: ReadonlyArray<CodeOperationEventFrame> = events.map((event, index) =>
    decodeCodeOperationEventFrame({
      threadId,
      operationId: asking,
      cursor: index + 1,
      occurredAt: ended,
      event,
    }),
  );
  const works: ReadonlyArray<ProjectedCheckoutRuntimeWork> = [
    {
      work: decodeCodeRuntimeWork({
        id: asking,
        threadId,
        kind: "provider-turn",
        state: "completed",
        updatedAt: ended,
      }),
      firstSequence: 10,
    },
    ...(options.newerTurn === undefined
      ? []
      : [
          {
            work: decodeCodeRuntimeWork({
              id: "00000000-0000-4000-8000-000000000a08",
              threadId,
              kind: "provider-turn",
              state: options.newerTurn,
              updatedAt: ended,
            }),
            firstSequence: 20,
          },
        ]),
  ];
  const sources = {
    threads: vi.fn(async () => [thread(options.thread)]),
    admitsTurn: vi.fn(async () => options.admitted ?? true),
    admitsTurnOnceOpened: vi.fn(async () => options.admittedOnceOpened ?? false),
    runtimeWorks: vi.fn(() => works),
    replay: vi.fn((input: { readonly afterCursor: number; readonly operationId: string }) =>
      frames.filter(
        (frame) =>
          frame.cursor > input.afterCursor &&
          (input.operationId === asking || frame.event.kind !== "provider-content"),
      ),
    ),
    readEvidence: vi.fn((content: CodeEvidenceReference) =>
      options.unreadable === true ? undefined : texts.get(String(content.contentId)),
    ),
  };
  return { decisions: new CheckoutTurnDecisions(sources), sources };
}
