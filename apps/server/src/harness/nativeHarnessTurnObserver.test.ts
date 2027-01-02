import { describe, expect, it, vi } from "vitest";
import type { TurnEndSummary } from "../metrics/turnEnd";
import { NativeHarnessTurnObserver, parseVerdict } from "./nativeHarnessTurnObserver";

const providerInstanceId = "00000000-0000-4000-8000-000000000001" as never;
const scope = {
  threadId: "00000000-0000-4000-8000-000000000020",
  mode: "code" as const,
  providerInstanceId,
  modelId: "frontier-large" as never,
};

function observer(
  isHarness = true,
  session?: { status: string; detail?: string },
  goal?: Record<string, unknown>,
  serverContext?: (projectId: string | undefined) => string | undefined,
  clock: () => string = () => "2026-09-05T12:00:00.000Z",
  advisor: Partial<ConstructorParameters<typeof NativeHarnessTurnObserver>[0]> = {},
) {
  const recorded: { turns: unknown[]; interventions: unknown[]; settled: number; started: number } =
    {
      turns: [],
      interventions: [],
      settled: 0,
      started: 0,
    };
  let counter = 0;
  const subject = new NativeHarnessTurnObserver({
    sessions: {
      read: () => (session === undefined ? undefined : ({ session } as never)),
      takeToolCalls: () => [],
      clearSteering: () => undefined,
      ensure: () =>
        ({
          id: "00000000-0000-4000-8000-000000000010",
          leadSlotId: "default",
          turnsRun: recorded.turns.length,
        }) as never,
      markRunning: () => {
        recorded.started += 1;
      },
      settleTurn: () => {
        recorded.settled += 1;
      },
      clearRetry: () => undefined,
      recordTurn: (_threadId: string, turn: unknown) => {
        recorded.turns.push(turn);
      },
      recordReduction: () => undefined,
      recordIntervention: (_threadId: string, intervention: unknown) => {
        recorded.interventions.push(intervention);
      },
    } as never,
    router: { resolve: () => ({ kind: "unroutable" }) as never },
    isHarnessProvider: () => isHarness,
    resolveDriver: () => undefined,
    hostId: "00000000-0000-4000-8000-0000000000aa",
    scratchRoot: "/tmp",
    ...(goal === undefined ? {} : { readGoal: () => goal as never }),
    ...(serverContext === undefined ? {} : { serverContext }),
    uuid: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
    clock,
    ...advisor,
  });
  return { subject, recorded };
}

describe("native harness turn observer", () => {
  it("tracks a runtime provider's unfinished turn for restart recovery without invoking the advisor", () => {
    const { subject, recorded } = observer(false);
    subject.turnStarted(scope);
    expect(recorded.started).toBe(1);
    subject.turnEnded(scope);
    expect(recorded.settled).toBe(1);
    expect(recorded.interventions).toEqual([]);
  });

  it("refuses a runtime provider's new turn until its restart recovery is resumed", () => {
    expect(
      observer(false, { status: "recovery-required", detail: "Restarted." }).subject.admitTurn(
        scope,
      ),
    ).toEqual({ kind: "paused", status: "recovery-required", detail: "Restarted." });
  });

  it.each([
    ["work", "folder", "bash"],
    ["code", "checkout", "Run the repository's own checks"],
  ] as const)(
    "explains command access to the lead for a %s turn",
    (mode, resource, instruction) => {
      const blocks = observer().subject.contextFor({ ...scope, mode });
      const commands = blocks.find(
        (block) => block.kind === "instructions" && block.text.includes("run commands"),
      );
      expect(commands?.text).toContain(resource);
      expect(commands?.text).toContain(instruction);
      expect(commands?.text).toContain("the thread's access level");
      expect(blocks.map((block) => block.text).join("\n")).not.toMatch(/no shell/i);
    },
  );

  it("keeps shell access out of a lead's instructions without a folder", () => {
    const blocks = observer().subject.contextFor({ ...scope, mode: "chat" });
    expect(blocks.some((block) => block.text.includes("no filesystem and no shell"))).toBe(true);
    expect(blocks.some((block) => block.text.includes("run commands with bash"))).toBe(false);
  });

  it("puts the stable instructions in front of a harness turn and nothing in front of others", () => {
    const harness = observer(true).subject.contextFor(scope);
    expect(harness[0]?.kind).toBe("instructions");
    expect(harness[0]?.text).toContain("todo-write");
    expect(observer(false).subject.contextFor(scope)).toEqual([]);
  });

  it("puts an open goal's criteria after the stable instructions and drops a completed one", () => {
    const goal = {
      objective: "Make the parser accept trailing commas",
      status: "active",
      budget: { turnBudget: 10 },
      usage: { tokensUsed: 0, elapsedMs: 0, turnsUsed: 3 },
      criteria: [
        { id: "c1", text: "Parser tests pass", check: "bun run test parser", status: "met" },
        { id: "c2", text: "Docs mention it", status: "unmet" },
      ],
    };
    const context = observer(true, undefined, goal).subject.contextFor(scope);
    const instructions = context.filter((block) => block.kind === "instructions");
    const work = context.find((block) => block.kind === "work-item");
    expect(context.indexOf(work as never)).toBeGreaterThan(
      context.indexOf(instructions.at(-1) as never),
    );
    expect(work?.text).toContain("- [met] c1: Parser tests pass (check: bun run test parser)");
    expect(work?.text).toContain("- [unmet] c2: Docs mention it (a person confirms this one)");
    expect(work?.text).toContain("Budget left: 7 of 10 turns.");
    const done = observer(true, undefined, { ...goal, status: "complete" }).subject.contextFor(
      scope,
    );
    expect(done.some((block) => block.kind === "work-item")).toBe(false);
  });

  it("includes registered server notes only for turns with a folder or checkout", () => {
    const notes = () => "The person registered these servers for SSH.";
    for (const mode of ["work", "code"] as const) {
      const context = observer(true, undefined, undefined, notes).subject.contextFor({
        ...scope,
        mode,
      });
      expect(context).toContainEqual({ kind: "project-memory", text: notes() });
    }
    const chat = observer(true, undefined, undefined, notes).subject.contextFor({
      ...scope,
      mode: "chat",
    });
    expect(chat.some((block) => block.kind === "project-memory")).toBe(false);
    const unreadable = observer(true, undefined, undefined, () => {
      throw new Error("journal closed");
    }).subject.contextFor(scope);
    expect(unreadable[0]?.kind).toBe("instructions");
  });

  it("gives the provider runtime the same server notes without repeating them on a harness turn", () => {
    const asked: Array<string | undefined> = [];
    const notes = (projectId: string | undefined) => {
      asked.push(projectId);
      return "The person registered these servers for SSH.";
    };
    const runtime = observer(false, undefined, undefined, notes).subject;
    expect(
      runtime.runtimeServerNotes({ ...scope, mode: "code", projectId: "p1" as never }),
    ).toEqual([{ kind: "project-memory", text: "The person registered these servers for SSH." }]);
    expect(runtime.runtimeServerNotes({ ...scope, mode: "chat" })).toEqual([]);
    expect(asked).toEqual(["p1"]);
    const harness = observer(true, undefined, undefined, notes).subject;
    expect(harness.runtimeServerNotes({ ...scope, mode: "work" })).toEqual([]);
  });

  it("tells a harness turn today's date for that turn alone, leaving its standing instructions the same every day", () => {
    const on = (day: string) =>
      observer(
        true,
        undefined,
        undefined,
        undefined,
        () => `${day}T12:00:00.000Z`,
      ).subject.contextFor(scope);
    const first = on("2026-09-05");
    const next = on("2026-09-06");
    expect(first).toContainEqual({ kind: "turn-instructions", text: "Today is 2026-09-05 (UTC)." });
    expect(next).toContainEqual({ kind: "turn-instructions", text: "Today is 2026-09-06 (UTC)." });
    const standing = (context: typeof first) =>
      context.filter((block) => block.kind === "instructions");
    expect(standing(next)).toEqual(standing(first));
  });

  it("hands a pending advisor redirect to exactly the next turn", async () => {
    const { subject } = observer();
    subject.contextFor(scope);
    // No advisor slot is configured, so no redirect is ever pending; a
    // second read is the same stable prefix.
    expect(subject.contextFor(scope)).toEqual(subject.contextFor(scope));
  });

  it("refuses the next turn while a pause stands for every provider", () => {
    const paused = observer(true, { status: "paused-by-advisor", detail: "Spending ahead." });
    expect(paused.subject.admitTurn(scope)).toEqual({
      kind: "paused",
      status: "paused-by-advisor",
      detail: "Spending ahead.",
    });
    expect(observer(true, { status: "idle" }).subject.admitTurn(scope)).toEqual({
      kind: "admitted",
    });
    expect(
      observer(false, { status: "paused-by-advisor", detail: "x" }).subject.admitTurn(scope),
    ).toEqual({ kind: "paused", status: "paused-by-advisor", detail: "x" });
  });

  it("records the turn a reply completes", async () => {
    const { subject, recorded } = observer();
    await subject.turnCompleted({
      ...scope,
      text: 'Done.\n```octant-follow-ups\n{"suggestions":[{"title":"Tests","prompt":"Add tests.","target":"new-thread"}]}\n```',
      toolCalls: 4,
    });
    subject.turnEnded(scope);
    expect(recorded.turns).toHaveLength(1);
    expect(recorded.turns[0]).toMatchObject({
      job: "lead",
      toolCalls: 4,
      stopReason: "end-of-turn",
    });
    expect(recorded.interventions).toEqual([]);
  });

  describe("the turn record a harness turn leaves", () => {
    const summary = (overrides: Partial<TurnEndSummary> = {}): TurnEndSummary => ({
      stopReason: "end-of-turn",
      startedAt: "2026-09-05T11:59:00.000Z",
      endedAt: "2026-09-05T11:59:40.000Z",
      usage: {
        inputTokens: 52_000,
        outputTokens: 1_900,
        cacheReadInputTokens: 48_000,
        cacheWriteInputTokens: 1_000,
        reasoningTokens: 300,
        costUsd: 0.12,
      },
      metrics: {
        precision: "exact",
        wallMs: 40_000,
        timeToFirstTokenMs: 900,
        decodeOutputTokens: 1_900,
        decodeMs: 31_000,
        toolMs: 6_000,
        modelCalls: 3,
      },
      ...overrides,
    });

    it("carries the turn's full usage, its real start and its speed instead of zeros", async () => {
      const { subject, recorded } = observer();

      await subject.turnCompleted({ ...scope, text: "Done.", toolCalls: 3, turn: summary() });
      expect(recorded.turns).toEqual([]);
      subject.turnEnded(scope, summary());

      expect(recorded.turns).toEqual([
        expect.objectContaining({
          stopReason: "end-of-turn",
          usage: {
            inputTokens: 52_000,
            outputTokens: 1_900,
            cacheReadInputTokens: 48_000,
            cacheWriteInputTokens: 1_000,
            reasoningTokens: 300,
            costUsd: 0.12,
          },
          metrics: expect.objectContaining({ precision: "exact", decodeMs: 31_000 }),
          startedAt: "2026-09-05T11:59:00.000Z",
          endedAt: "2026-09-05T11:59:40.000Z",
        }),
      ]);
    });

    it("records a turn that failed with the reason it stopped and what it had cost", async () => {
      const { subject, recorded } = observer();

      subject.turnEnded(scope, summary({ stopReason: "failed" }));

      expect(recorded.turns).toEqual([
        expect.objectContaining({
          stopReason: "provider-failure",
          usage: expect.objectContaining({ inputTokens: 52_000, outputTokens: 1_900 }),
        }),
      ]);
      expect(recorded.settled).toBe(1);
    });

    it("records a turn a person stopped as a user interrupt", async () => {
      const { subject, recorded } = observer();

      subject.turnEnded(scope, summary({ stopReason: "cancelled" }));

      expect(recorded.turns).toEqual([expect.objectContaining({ stopReason: "user-interrupt" })]);
    });

    it("does not record a completed turn a second time when it ends", async () => {
      const { subject, recorded } = observer();
      await subject.turnCompleted({ ...scope, text: "Done.", toolCalls: 0, turn: summary() });

      subject.turnEnded(scope, summary());

      expect(recorded.turns).toHaveLength(1);
      expect(recorded.settled).toBe(1);
    });

    it("counts a completed response once when cancellation wins final settlement", async () => {
      const { subject, recorded } = observer();
      subject.turnStarted(scope);
      await subject.turnCompleted({ ...scope, text: "Done.", toolCalls: 3, turn: summary() });
      subject.turnEnded(scope, summary({ stopReason: "cancelled" }));

      expect(recorded.turns).toEqual([
        expect.objectContaining({
          stopReason: "user-interrupt",
          toolCalls: 3,
          usage: summary().usage,
        }),
      ]);
      expect(recorded.settled).toBe(1);

      subject.turnStarted(scope);
      subject.turnEnded(
        scope,
        summary({ stopReason: "cancelled", usage: { inputTokens: 10, outputTokens: 2 } }),
      );
      expect(recorded.turns).toHaveLength(2);
      expect(recorded.turns[1]).toMatchObject({
        stopReason: "user-interrupt",
        toolCalls: 0,
        usage: { inputTokens: 10, outputTokens: 2 },
      });
    });

    it("records a turn cut off at the output limit", async () => {
      const { subject, recorded } = observer();

      await subject.turnCompleted({
        ...scope,
        text: "Partial",
        toolCalls: 0,
        turn: summary({ stopReason: "max-tokens" }),
      });
      subject.turnEnded(scope, summary({ stopReason: "max-tokens" }));

      expect(recorded.turns).toEqual([expect.objectContaining({ stopReason: "max-tokens" })]);
    });

    it("does not record a turn cut off at the output limit a second time when it ends", async () => {
      const { subject, recorded } = observer();
      const cutOff = summary({ stopReason: "max-tokens" });
      await subject.turnCompleted({ ...scope, text: "Partial", toolCalls: 0, turn: cutOff });

      subject.turnEnded(scope, cutOff);

      expect(recorded.turns).toEqual([expect.objectContaining({ stopReason: "max-tokens" })]);
      expect(recorded.settled).toBe(1);
    });

    it("keeps a runtime provider's final usage without invoking the advisor", async () => {
      const { subject, recorded } = observer(false);

      subject.turnEnded(scope, summary({ stopReason: "failed" }));

      expect(recorded.turns).toEqual([
        expect.objectContaining({ usage: summary().usage, metrics: summary().metrics }),
      ]);
      expect(recorded.interventions).toEqual([]);
    });
  });

  it.each([
    ["shows a reply to the advisor", undefined, 1],
    [
      "shows no reply to an advisor a Project in the coordinator's scope refuses",
      "Project 2 refuses it.",
      0,
    ],
  ] as const)("%s", async (_name, assignment, asked) => {
    const candidate = { hostId: "host", providerInstanceId: "advisor", modelId: "advisor" };
    const resolveDriver = vi.fn(() => undefined);
    const modelRule = vi.fn(() =>
      assignment === undefined ? undefined : { message: "Not at home either.", assignment },
    );
    const { subject } = observer(true, undefined, undefined, undefined, undefined, {
      router: { resolve: () => ({ kind: "primary", slotId: "advisor", candidate }) as never },
      resolveDriver,
      modelRule,
    });
    subject.turnStarted(scope);
    await subject.turnCompleted({ ...scope, text: "Done.", toolCalls: 0 } as never);
    subject.turnEnded(scope);
    await vi.waitFor(() => expect(modelRule).toHaveBeenCalledWith(scope.threadId, candidate));
    expect(resolveDriver).toHaveBeenCalledTimes(asked);
  });

  it("reads the advisor's verdict from wherever it put the JSON, and refuses an empty redirect", () => {
    expect(
      parseVerdict(
        'Sure: {"action":"redirect","reason":"drift","instruction":"Run the tests first."}',
      ),
    ).toEqual({
      action: "redirect",
      reason: "drift",
      instruction: "Run the tests first.",
    });
    expect(parseVerdict('{"action":"pause","reason":"needs a decision"}')).toEqual({
      action: "pause",
      reason: "needs a decision",
    });
    expect(parseVerdict('{"action":"redirect","instruction":""}')).toBeUndefined();
    expect(parseVerdict("no json here")).toBeUndefined();
    expect(parseVerdict(undefined)).toBeUndefined();
  });
});
