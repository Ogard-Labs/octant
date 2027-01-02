import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_GOAL_LOOP_ROUNDS_RETURNED,
  type AgentRunAuthority,
  type ThreadGoal,
} from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WORK_GOAL_LOOP_CEILING } from "@octant/domain";
import { OCTANT_HARNESS_OFF_MESSAGE } from "@octant/domain/octant-harness-policy";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { GoalLoopEventStore, type GoalLoopFrame } from "./goalLoopEventStore";
import { chargeGoalForRound } from "./goalLoopCharge";
import { GoalService } from "./goalService";
import { JournalGoalStore } from "./journalGoalStore";
import { GoalLoopService, type GoalLoopDependencies } from "./goalLoopService";

const threadId = "22222222-0000-4000-8000-000000000001";
const goalId = "33333333-0000-4000-8000-000000000001";
const loopId = "11111111-0000-4000-8000-000000000001";

const ceiling: AgentRunAuthority = {
  filesystem: true,
  shell: false,
  git: false,
  network: false,
  tools: true,
  subagents: false,
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
};

function goal(overrides: Partial<ThreadGoal> = {}): ThreadGoal {
  return {
    id: goalId,
    threadId,
    revisionId: "44444444-0000-4000-8000-000000000001",
    objective: "Get the migration passing",
    status: "active",
    budget: { turnBudget: 3 },
    usage: { tokensUsed: 0, elapsedMs: 0, turnsUsed: 0 },
    evidence: [],
    createdAt: "2026-08-19T09:00:00.000Z",
    updatedAt: "2026-08-19T09:00:00.000Z",
    version: 1,
    ...overrides,
  } as ThreadGoal;
}

function harness(
  options: {
    readonly goal?: ThreadGoal | null;
    readonly authority?: AgentRunAuthority | undefined;
    readonly accountRefusal?: () => string | undefined;
    readonly pendingApproval?: GoalLoopDependencies["pendingApproval"] extends (
      threadId: string,
    ) => infer R
      ? R
      : never;
    readonly checkpoint?: string | undefined;
    readonly modePosture?: AgentRunAuthority;
    readonly round?: Partial<Awaited<ReturnType<GoalLoopDependencies["runRound"]>>>;
    readonly scheduleNextRound?: GoalLoopDependencies["scheduleNextRound"];
    readonly dropWaitingRound?: GoalLoopDependencies["dropWaitingRound"];
    readonly scheduleFirstRound?: GoalLoopDependencies["scheduleFirstRound"];
  } = {},
) {
  let current = options.goal === undefined ? goal() : options.goal;
  const journal = { append: vi.fn() };
  const runRound = vi.fn(async (_input: Parameters<GoalLoopDependencies["runRound"]>[0]) => ({
    outcome: "ran" as const,
    tokensSpent: 120,
    elapsedMs: 900,
    ...options.round,
  }));
  const markCheckpoint = vi.fn(async () =>
    options.checkpoint === undefined && "checkpoint" in options
      ? undefined
      : (options.checkpoint ?? "checkpoint-1"),
  );
  const recordUsage = vi.fn(
    async (input: {
      readonly tokensSpent: number;
      readonly elapsedMs: number;
      readonly complete: boolean;
    }) => {
      if (current === null) return;
      current = {
        ...current,
        usage: {
          tokensUsed: current.usage.tokensUsed + input.tokensSpent,
          elapsedMs: current.usage.elapsedMs + input.elapsedMs,
          turnsUsed: current.usage.turnsUsed + 1,
        },
        ...(input.complete ? { status: "complete" as const } : {}),
      } as ThreadGoal;
    },
  );
  let tick = 0;
  let liveAuthority: ReturnType<GoalLoopDependencies["threadAuthority"]> =
    options.authority === undefined ? ceiling : options.authority;
  const dependencies: GoalLoopDependencies = {
    readGoal: () => current,
    recordUsage,
    threadAuthority: () => liveAuthority,
    accountRefusal: options.accountRefusal ?? (() => undefined),
    modePosture: () => options.modePosture,
    pendingApproval: () => options.pendingApproval,
    markCheckpoint,
    runRound,
    journal,
    ...(options.scheduleNextRound === undefined
      ? {}
      : { scheduleNextRound: options.scheduleNextRound }),
    ...(options.dropWaitingRound === undefined
      ? {}
      : { dropWaitingRound: options.dropWaitingRound }),
    ...(options.scheduleFirstRound === undefined
      ? {}
      : { scheduleFirstRound: options.scheduleFirstRound }),
    uuid: () => `55555555-0000-4000-8000-00000000000${String((tick += 1) % 10)}`,
    clock: () => "2026-08-19T09:00:00.000Z" as never,
  };
  return {
    service: new GoalLoopService(dependencies),
    journal,
    runRound,
    recordUsage,
    markCheckpoint,
    goalNow: () => current,
    setThreadAuthority: (next: ReturnType<GoalLoopDependencies["threadAuthority"]>) => {
      liveAuthority = next;
    },
    ...options,
  };
}

async function started(h: ReturnType<typeof harness>) {
  const result = await h.service.execute({
    kind: "start-goal-loop",
    threadId,
    expectedVersion: 0,
    loopId,
    goalId,
    ceiling,
    trigger: { kind: "continuous" },
  });
  return result;
}

/** A person's command on the loop as it stands now. */
function command(
  h: Pick<ReturnType<typeof harness>, "service">,
  kind: "pause-goal-loop" | "resume-goal-loop" | "stop-goal-loop",
) {
  return h.service.execute({
    kind,
    threadId,
    expectedVersion: h.service.read(threadId).loop?.version ?? 0,
  });
}

function journaled(journal: { append: ReturnType<typeof vi.fn> }): ReadonlyArray<string> {
  return journal.append.mock.calls.map((call) => String(call[0]?.eventName));
}

describe("starting a goal loop", () => {
  it("queues the first round when the loop starts, so a new loop is not running at zero rounds forever", async () => {
    const scheduleFirstRound = vi.fn();
    const h = harness({ scheduleFirstRound });

    await started(h);

    expect(scheduleFirstRound).toHaveBeenCalledOnce();
    expect(scheduleFirstRound).toHaveBeenCalledWith(threadId);
  });

  it("refuses a goal with no budget rather than starting one nothing would stop", async () => {
    const h = harness({ goal: goal({ budget: {} }) });

    expect(await started(h)).toMatchObject({
      kind: "goal-loop-refused",
      reason: "budget-required",
    });
    expect(h.journal.append).not.toHaveBeenCalled();
  });

  it("records the ceiling the person declared and journals the start", async () => {
    const h = harness();

    const result = await started(h);

    expect(result).toMatchObject({ kind: "goal-loop", loop: { status: "running", roundsRun: 0 } });
    expect(journaled(h.journal)).toEqual(["goal-loop-started@1"]);
  });

  it("refuses a scheduled trigger rather than starting a loop nothing would fire", async () => {
    const h = harness();

    const result = await h.service.execute({
      kind: "start-goal-loop",
      threadId,
      expectedVersion: 0,
      loopId,
      goalId,
      ceiling,
      trigger: { kind: "scheduled", automationId: "66666666-0000-4000-8000-000000000001" },
    });

    expect(result).toMatchObject({ kind: "goal-loop-refused" });
    expect(h.service.read(threadId).loop).toBeNull();
  });

  it("starts a Work loop under the ceiling the client sends, which keeps the shell and Git a folder turn holds", async () => {
    const h = harness({ modePosture: WORK_GOAL_LOOP_CEILING });
    const start = (loopCeiling: AgentRunAuthority) =>
      h.service.execute({
        kind: "start-goal-loop",
        threadId,
        expectedVersion: 0,
        loopId,
        goalId,
        ceiling: loopCeiling,
        trigger: { kind: "continuous" },
      });

    // The ceiling the panel sent before Work had a shell can no longer hold.
    expect(await start({ ...WORK_GOAL_LOOP_CEILING, shell: false, git: false })).toMatchObject({
      reason: "ceiling-unenforceable",
    });
    expect(await start(WORK_GOAL_LOOP_CEILING)).not.toMatchObject({ kind: "goal-loop-refused" });
    expect(h.service.read(threadId).loop).toMatchObject({ status: "running" });
  });

  it("refuses a ceiling the mode cannot impose rather than pretending it holds", async () => {
    // Folder turns always reach the filesystem, so a loop asking to run without
    // it cannot be enforced by running the turn.
    const h = harness({ modePosture: { ...ceiling, filesystem: true } });

    const result = await h.service.execute({
      kind: "start-goal-loop",
      threadId,
      expectedVersion: 0,
      loopId,
      goalId,
      ceiling: { ...ceiling, filesystem: false },
      trigger: { kind: "continuous" },
    });

    expect(result).toMatchObject({ reason: "ceiling-unenforceable" });
  });

  it("refuses to start a second loop on a thread already running one", async () => {
    const h = harness();
    await started(h);

    expect(await started(h)).toMatchObject({ reason: "loop-already-running" });
  });
});

describe("taking a round", () => {
  it("checkpoints before the round and runs under the intersection, not the declared ceiling", async () => {
    const h = harness({
      authority: { ...ceiling, filesystem: false, executionPolicy: "plan" },
    });
    await started(h);

    const round = await h.service.advance(threadId);

    expect(h.markCheckpoint).toHaveBeenCalledOnce();
    expect(h.runRound.mock.calls[0]?.[0]).toMatchObject({
      authority: { filesystem: false, executionPolicy: "plan" },
    });
    expect(round).toMatchObject({ outcome: "ran", sequence: 1, checkpointId: "checkpoint-1" });
    expect(journaled(h.journal)).toEqual([
      "goal-loop-started@1",
      "goal-loop-round-started@1",
      "goal-loop-round-recorded@1",
    ]);
  });

  it("a goal loop completes a round in a folder Project, whose folder has no checkpoint", async () => {
    // A Work folder has no checkpoint to mark; an ask-first round still runs,
    // because a person approves every write it makes.
    const h = harness({ checkpoint: undefined });
    await started(h);

    const round = await h.service.advance(threadId);

    expect(h.runRound).toHaveBeenCalledOnce();
    expect(round).toMatchObject({
      outcome: "ran",
      sequence: 1,
      authority: { executionPolicy: "approval-gated" },
    });
    expect(round).not.toHaveProperty("checkpointId");
    expect(h.service.read(threadId).loop).toMatchObject({ status: "running", roundsRun: 1 });
  });

  it("pauses and says why when a round that auto-accepts edits has no checkpoint", async () => {
    const autoAccept = { ...ceiling, executionPolicy: "auto-accept-edits" as const };
    const h = harness({ checkpoint: undefined, authority: autoAccept });
    await h.service.execute({
      kind: "start-goal-loop",
      threadId,
      expectedVersion: 0,
      loopId,
      goalId,
      ceiling: autoAccept,
      trigger: { kind: "continuous" },
    });

    const outcome = await h.service.advance(threadId);

    expect(outcome).toEqual({ paused: "checkpoint-unavailable" });
    expect(h.runRound).not.toHaveBeenCalled();
    expect(h.service.read(threadId).loop).toMatchObject({
      status: "paused",
      pauseReason: "checkpoint-unavailable",
    });
    expect(journaled(h.journal)).toContain("goal-loop-paused@1");
  });

  it("treats a checkpoint that failed to mark as missing, not as taken", async () => {
    const autoAccept = { ...ceiling, executionPolicy: "auto-accept-edits" as const };
    const h = harness({ authority: autoAccept });
    await h.service.execute({
      kind: "start-goal-loop",
      threadId,
      expectedVersion: 0,
      loopId,
      goalId,
      ceiling: autoAccept,
      trigger: { kind: "continuous" },
    });
    h.markCheckpoint.mockRejectedValueOnce(new Error("disk full"));

    expect(await h.service.advance(threadId)).toEqual({ paused: "checkpoint-unavailable" });
    expect(h.runRound).not.toHaveBeenCalled();
  });

  it("spends against the budget and stops before the round that would exceed it", async () => {
    const h = harness({ goal: goal({ budget: { turnBudget: 2 } }) });
    await started(h);

    await h.service.advance(threadId);
    await h.service.advance(threadId);
    const third = await h.service.advance(threadId);

    expect(h.runRound).toHaveBeenCalledTimes(2);
    expect(third).toEqual({ paused: "budget-exhausted" });
    expect(h.service.read(threadId).loop?.status).toBe("budget-limited");
  });

  it("pauses on an approval instead of taking it because a loop is running", async () => {
    const h = harness({ pendingApproval: "destructive-irreversible" });
    await started(h);

    const outcome = await h.service.advance(threadId);

    expect(outcome).toEqual({ paused: "approval-required" });
    expect(h.runRound).not.toHaveBeenCalled();
    expect(h.service.read(threadId).loop?.status).toBe("awaiting-approval");
  });

  it("keeps going when the thread's authority narrows under it, with no gesture from anyone", async () => {
    const h = harness();
    await started(h);
    await h.service.advance(threadId);

    h.setThreadAuthority({ ...ceiling, tools: false });
    const second = await h.service.advance(threadId);

    expect(second).toMatchObject({ sequence: 2 });
    expect(h.runRound.mock.calls[1]?.[0].authority.tools).toBe(false);
  });

  it("stops rather than take a wider grant when the thread's authority widens under it", async () => {
    const h = harness({ authority: { ...ceiling, tools: false } });
    await started(h);
    await h.service.advance(threadId);

    // The person turns the thread's tool access back on while the loop runs.
    h.setThreadAuthority(ceiling);
    const second = await h.service.advance(threadId);

    expect(second).toEqual({ paused: "authority-widened" });
    expect(h.runRound).toHaveBeenCalledOnce();
    expect(h.service.read(threadId).loop?.pauseReason).toBe("authority-widened");
  });

  it("stops when the thread it was running in is gone", async () => {
    const h = harness();
    await started(h);

    h.setThreadAuthority(undefined);

    expect(await h.service.advance(threadId)).toEqual({ paused: "stopped-by-user" });
    expect(h.runRound).not.toHaveBeenCalled();
  });

  it("journals every quiet round so a stalled loop is not silence", async () => {
    const h = harness({ goal: goal({ status: "paused" }) });
    await started(h);

    await h.service.advance(threadId);
    await h.service.advance(threadId);

    expect(journaled(h.journal).filter((name) => name === "goal-loop-paused@1")).toHaveLength(2);
  });
});

describe("a round whose spend could not be recorded", () => {
  it("records the round as failed rather than throwing out of a background loop", async () => {
    const h = harness();
    await started(h);
    h.recordUsage.mockRejectedValueOnce(new Error("goal version conflict"));

    const round = await h.service.advance(threadId);

    expect(round).toMatchObject({ outcome: "failed" });
    expect(journaled(h.journal)).toContain("goal-loop-round-recorded@1");
  });
});

describe("scheduling the next round", () => {
  it("asks the host to schedule the next round while a continuous loop is still running", async () => {
    const scheduleNextRound = vi.fn();
    const h = harness({ scheduleNextRound });
    await started(h);

    await h.service.advance(threadId);

    expect(scheduleNextRound).toHaveBeenCalledOnce();
    expect(scheduleNextRound).toHaveBeenCalledWith(threadId);
  });

  const errorPage = `The model answered with an error page: ${"<p>".repeat(2_000)}`;

  it.each([
    ["longer than its record holds", errorPage, errorPage.slice(0, 512)],
    ["empty", "", undefined],
  ])("records a round whose reason is %s, and goes on", async (_case, detail, recorded) => {
    const scheduleNextRound = vi.fn();
    const h = harness({ scheduleNextRound, round: { outcome: "failed", detail } });
    await started(h);

    await h.service.advance(threadId);

    const { loop, rounds } = h.service.read(threadId);
    expect(loop).toMatchObject({ status: "running", roundsRun: 1 });
    expect(rounds.map((round) => round.detail)).toEqual([recorded]);
    expect(journaled(h.journal)).toContain("goal-loop-round-recorded@1");
    expect(scheduleNextRound).toHaveBeenCalledExactlyOnceWith(threadId);
  });

  it("does not schedule another round once the loop completed its goal", async () => {
    const scheduleNextRound = vi.fn();
    const h = harness({
      scheduleNextRound,
      round: {
        providerReportsComplete: true,
        evidence: [
          {
            kind: "test",
            referenceId: "run-1",
            summary: "Migration suite passed",
            observedAt: "2026-08-19T09:10:00.000Z" as never,
          },
        ],
      },
    });
    await started(h);

    await h.service.advance(threadId);

    expect(scheduleNextRound).not.toHaveBeenCalled();
  });

  it("does not schedule another round when the round could not record its spend", async () => {
    const scheduleNextRound = vi.fn();
    const h = harness({ scheduleNextRound });
    await started(h);
    h.recordUsage.mockRejectedValueOnce(new Error("goal version conflict"));

    await h.service.advance(threadId);

    expect(scheduleNextRound).not.toHaveBeenCalled();
  });

  it("does not schedule another round for a loop the person paused mid-flight", async () => {
    const scheduleNextRound = vi.fn();
    const h = harness({ scheduleNextRound });
    const start = await started(h);
    const version = start.kind === "goal-loop" ? start.loop.version : 0;
    await h.service.execute({ kind: "pause-goal-loop", threadId, expectedVersion: version });

    await h.service.advance(threadId);

    expect(scheduleNextRound).not.toHaveBeenCalled();
    expect(h.runRound).not.toHaveBeenCalled();
  });
});

describe("a loop whose account runs no threads while Octant Harness is off", () => {
  it("pauses before its next round, takes none and charges nothing", async () => {
    let refusal: string | undefined;
    const scheduleNextRound = vi.fn();
    const h = harness({ accountRefusal: () => refusal, scheduleNextRound });
    await started(h);
    await h.service.advance(threadId);
    const charged = h.goalNow()?.usage;
    scheduleNextRound.mockClear();

    refusal = OCTANT_HARNESS_OFF_MESSAGE;
    const outcome = await h.service.advance(threadId);

    expect(outcome).toEqual({ paused: "paused-by-user" });
    expect(h.runRound).toHaveBeenCalledOnce();
    expect(h.goalNow()?.usage).toEqual(charged);
    expect(h.service.read(threadId).loop).toMatchObject({ status: "paused", roundsRun: 1 });
    expect(scheduleNextRound).not.toHaveBeenCalled();
  });

  it("refuses to start or resume with the sentence that says why, until the harness is on", async () => {
    let refusal: string | undefined = OCTANT_HARNESS_OFF_MESSAGE;
    const scheduleFirstRound = vi.fn();
    const h = harness({ accountRefusal: () => refusal, scheduleFirstRound });
    const refused = {
      kind: "goal-loop-refused",
      reason: "not-authorized",
      message: OCTANT_HARNESS_OFF_MESSAGE,
    };

    expect(await started(h)).toEqual(refused);
    expect(h.service.read(threadId).loop).toBeNull();
    expect(h.journal.append).not.toHaveBeenCalled();

    refusal = undefined;
    await started(h);
    await command(h, "pause-goal-loop");
    scheduleFirstRound.mockClear();

    refusal = OCTANT_HARNESS_OFF_MESSAGE;
    expect(await command(h, "resume-goal-loop")).toEqual(refused);
    expect(h.service.read(threadId).loop?.status).toBe("paused");
    expect(scheduleFirstRound).not.toHaveBeenCalled();

    refusal = undefined;
    expect(await command(h, "resume-goal-loop")).toMatchObject({ loop: { status: "running" } });
    expect(scheduleFirstRound).toHaveBeenCalledExactlyOnceWith(threadId);
  });
});

describe("a round the host refused to start", () => {
  const refusedRound = {
    outcome: "failed" as const,
    tokensSpent: 0,
    elapsedMs: 4,
    detail: "This thread already has a running turn.",
    notStarted: true as const,
  };

  it("costs the goal nothing, says why, and waits longer before each new try", async () => {
    const scheduleNextRound = vi.fn();
    const h = harness({ scheduleNextRound, round: refusedRound });
    await started(h);

    // More tries than the goal has turns to spend.
    for (let tries = 0; tries < 8; tries += 1) await h.service.advance(threadId);

    expect(h.recordUsage).not.toHaveBeenCalled();
    expect(scheduleNextRound.mock.calls.map((call) => call[1])).toEqual([
      5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000,
    ]);
    const { loop, rounds } = h.service.read(threadId);
    expect(loop).toMatchObject({ status: "running", roundsRun: 8 });
    expect(rounds.at(-1)).toMatchObject({
      outcome: "failed",
      detail: "This thread already has a running turn.",
      tokensSpent: 0,
    });
  });

  it("waits from the shortest again after a round that ran", async () => {
    const scheduleNextRound = vi.fn();
    const h = harness({ scheduleNextRound });
    await started(h);

    h.runRound.mockResolvedValueOnce(refusedRound).mockResolvedValueOnce(refusedRound);
    for (let tries = 0; tries < 3; tries += 1) await h.service.advance(threadId);
    h.runRound.mockResolvedValueOnce(refusedRound);
    await h.service.advance(threadId);

    expect(scheduleNextRound.mock.calls).toEqual([
      [threadId, 5_000],
      [threadId, 10_000],
      [threadId],
      [threadId, 5_000],
    ]);
  });

  it.each(["pause-goal-loop", "stop-goal-loop"] as const)(
    "has the host forget the waiting try on %s, so the loop stays as the person left it",
    async (kind) => {
      const dropWaitingRound = vi.fn();
      const h = harness({ dropWaitingRound, round: refusedRound });
      await started(h);
      await h.service.advance(threadId);

      await command(h, kind);

      expect(dropWaitingRound).toHaveBeenCalledExactlyOnceWith(threadId);
    },
  );
});

describe("what a person does while a round runs", () => {
  /** A running loop in the middle of a round, which ends when the test says so. */
  async function midRound() {
    const scheduleNextRound = vi.fn();
    const scheduleFirstRound = vi.fn();
    const h = harness({ scheduleNextRound, scheduleFirstRound });
    await started(h);
    const ended = Promise.withResolvers<void>();
    h.runRound.mockImplementationOnce(async () => {
      await ended.promise;
      return { outcome: "ran", tokensSpent: 120, elapsedMs: 900 };
    });
    const round = h.service.advance(threadId);
    await vi.waitFor(() => expect(h.runRound).toHaveBeenCalledOnce());
    scheduleFirstRound.mockClear();
    const endRound = async () => {
      ended.resolve();
      await round;
    };
    return { h, endRound, scheduleNextRound, scheduleFirstRound };
  }

  it.each([
    ["pause-goal-loop", "paused"],
    ["stop-goal-loop", "stopped"],
  ] as const)(
    "keeps a %s when the round ends, counts the round and takes no other",
    async (kind, status) => {
      const { h, endRound, scheduleNextRound } = await midRound();

      await command(h, kind);
      await endRound();

      expect(h.service.read(threadId)).toMatchObject({
        loop: { status, roundsRun: 1 },
        rounds: [{ outcome: "ran", tokensSpent: 120 }],
      });
      expect(h.goalNow()?.usage.tokensUsed).toBe(120);
      expect(scheduleNextRound).not.toHaveBeenCalled();
    },
  );

  it("goes on after a pause and a resume in the same round", async () => {
    const { h, endRound, scheduleNextRound } = await midRound();

    await command(h, "pause-goal-loop");
    await command(h, "resume-goal-loop");
    await endRound();

    expect(h.service.read(threadId).loop).toMatchObject({ status: "running", roundsRun: 1 });
    expect(scheduleNextRound).toHaveBeenCalledExactlyOnceWith(threadId);
  });

  it("runs the next round under a ceiling narrowed meanwhile", async () => {
    const { h, endRound } = await midRound();

    await h.service.execute({
      kind: "narrow-goal-loop-ceiling",
      threadId,
      expectedVersion: h.service.read(threadId).loop?.version ?? 0,
      ceiling: { ...ceiling, tools: false },
    });
    await endRound();
    await h.service.advance(threadId);

    expect(h.service.read(threadId).loop?.ceiling.tools).toBe(false);
    expect(h.runRound.mock.calls.at(-1)?.[0].authority.tools).toBe(false);
  });

  it("starts a loop begun in a stopped one's place once the old round ends, with its own count", async () => {
    const { h, endRound, scheduleFirstRound } = await midRound();
    const nextLoopId = "11111111-0000-4000-8000-000000000002";

    await command(h, "stop-goal-loop");
    await h.service.execute({
      kind: "start-goal-loop",
      threadId,
      expectedVersion: h.service.read(threadId).loop?.version ?? 0,
      loopId: nextLoopId,
      goalId,
      ceiling,
      trigger: { kind: "continuous" },
    });
    scheduleFirstRound.mockClear();
    await endRound();

    expect(h.service.read(threadId).loop).toMatchObject({
      id: nextLoopId,
      status: "running",
      roundsRun: 0,
    });
    expect(scheduleFirstRound).toHaveBeenCalledExactlyOnceWith(threadId);
  });
});

describe("a loop with more rounds than one answer holds", () => {
  it("still answers a read and a Pause, with the newest rounds, and after a restart too", async () => {
    const taken = MAX_GOAL_LOOP_ROUNDS_RETURNED + 5;
    const h = harness({ goal: goal({ budget: { turnBudget: taken + 1 } }) });
    await started(h);
    for (let round = 0; round < taken; round += 1) await h.service.advance(threadId);

    const frames = h.journal.append.mock.calls.flatMap(([event]): ReadonlyArray<GoalLoopFrame> => {
      const occurredAt = "2026-08-19T09:00:00.000Z" as never;
      if (event.eventName === "goal-loop-started@1")
        return [{ kind: "started", occurredAt, payload: event.payload }];
      if (event.eventName === "goal-loop-round-recorded@1")
        return [{ kind: "round-recorded", occurredAt, payload: event.payload }];
      return [];
    });
    const restarted = harness();
    restarted.service.replay(frames);

    for (const host of [h, restarted]) {
      const { rounds } = host.service.read(threadId);
      expect(rounds).toHaveLength(MAX_GOAL_LOOP_ROUNDS_RETURNED);
      expect(rounds.at(-1)?.sequence).toBe(taken);
      expect(await command(host, "pause-goal-loop")).toMatchObject({
        kind: "goal-loop",
        loop: { status: "paused", roundsRun: taken },
      });
    }
  });
});

describe("completing a goal from a loop", () => {
  it("will not complete on the provider's word without evidence", async () => {
    const h = harness({ round: { providerReportsComplete: true, evidence: [] } });
    await started(h);

    await h.service.advance(threadId);

    expect(h.recordUsage.mock.calls[0]?.[0].complete).toBe(false);
    expect(h.service.read(threadId).loop?.status).toBe("running");
  });

  it("completes when the provider says so and the host has evidence to point at", async () => {
    const h = harness({
      round: {
        providerReportsComplete: true,
        evidence: [
          {
            kind: "test",
            referenceId: "run-1",
            summary: "Migration suite passed",
            observedAt: "2026-08-19T09:10:00.000Z" as never,
          },
        ],
      },
    });
    await started(h);

    await h.service.advance(threadId);

    expect(h.recordUsage.mock.calls[0]?.[0].complete).toBe(true);
    expect(h.service.read(threadId).loop?.status).toBe("complete");
  });
});

describe("steering a running loop", () => {
  it("queues the next round when the person resumes a paused loop", async () => {
    const scheduleFirstRound = vi.fn();
    const h = harness({ scheduleFirstRound });
    const start = await started(h);
    const version = start.kind === "goal-loop" ? start.loop.version : 0;
    await h.service.execute({ kind: "pause-goal-loop", threadId, expectedVersion: version });
    scheduleFirstRound.mockClear();

    await h.service.execute({
      kind: "resume-goal-loop",
      threadId,
      expectedVersion: version + 1,
    });

    expect(scheduleFirstRound).toHaveBeenCalledOnce();
    expect(scheduleFirstRound).toHaveBeenCalledWith(threadId);
  });

  it("pauses a token-budgeted loop before a second round whose spend nobody saw", async () => {
    const h = harness({
      goal: goal({ budget: { tokenBudget: 10_000 } }),
      round: { usageReported: false },
    });
    await started(h);

    await h.service.advance(threadId);
    const second = await h.service.advance(threadId);

    expect(second).toEqual({ paused: "spend-unreported" });
    expect(h.service.read(threadId).loop?.pauseReason).toBe("spend-unreported");
  });

  it("accepts a narrowed ceiling and refuses a widened one", async () => {
    const h = harness();
    const start = await started(h);
    const version = start.kind === "goal-loop" ? start.loop.version : 0;

    const narrowed = await h.service.execute({
      kind: "narrow-goal-loop-ceiling",
      threadId,
      expectedVersion: version,
      ceiling: { ...ceiling, tools: false },
    });
    expect(narrowed).toMatchObject({ kind: "goal-loop", loop: { ceiling: { tools: false } } });

    const widened = await h.service.execute({
      kind: "narrow-goal-loop-ceiling",
      threadId,
      expectedVersion: version + 1,
      ceiling: { ...ceiling, shell: true },
    });
    expect(widened).toMatchObject({ kind: "goal-loop-refused", reason: "would-widen" });
  });

  it("refuses a command computed against a stale view", async () => {
    const h = harness();
    await started(h);

    expect(
      await h.service.execute({ kind: "pause-goal-loop", threadId, expectedVersion: 0 }),
    ).toMatchObject({ reason: "stale-version" });
  });

  it("takes no round once stopped, and says so in the journal", async () => {
    const h = harness();
    const start = await started(h);
    const version = start.kind === "goal-loop" ? start.loop.version : 0;
    await h.service.execute({ kind: "stop-goal-loop", threadId, expectedVersion: version });

    const outcome = await h.service.advance(threadId);

    expect(outcome).toEqual({ paused: "stopped-by-user" });
    expect(h.runRound).not.toHaveBeenCalled();
    expect(journaled(h.journal)).toContain("goal-loop-stopped@1");
  });
});

describe("a goal loop across a restart", () => {
  const opened: Array<SqliteConnection> = [];
  const directories: Array<string> = [];
  afterEach(() => {
    for (const connection of opened.splice(0)) connection.close();
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true });
  });

  /** One host start over the same store: a fresh journal, frame store and loop service. */
  function hostStart(
    path: string,
    scheduleFirstRound = vi.fn(),
    runRound?: GoalLoopDependencies["runRound"],
    options: { readonly stopBeforeRoundRecord?: boolean } = {},
  ) {
    const connection = openSqlite(path);
    opened.push(connection);
    const at = "2026-08-19T09:00:00.000Z";
    applyMigrations(connection, MIGRATIONS, () => at);
    const runtime = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => at,
    });
    const events = new GoalLoopEventStore({
      journal,
      uuid: randomUUID,
      clock: () => at as never,
      actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000001" },
    });
    const h = harness({ scheduleFirstRound });
    // Ten seconds a reading, so a running round's spend is journaled.
    let tick = 0;
    const clock = () => new Date(Date.parse(at) + (tick += 10_000)).toISOString() as never;
    // The real goal, journaled beside the loop, so a charge survives the restart.
    const goals = new GoalService({ store: new JournalGoalStore({ journal }), clock });
    const recordUsage = vi.fn((input: Parameters<GoalLoopDependencies["recordUsage"]>[0]) =>
      chargeGoalForRound(goals, input),
    );
    // A host that stops after the charge commits and before the round's record.
    const frames = options.stopBeforeRoundRecord
      ? {
          append: (input: Parameters<GoalLoopEventStore["append"]>[0]) => {
            if (input.eventName === "goal-loop-round-recorded@1") throw new Error("host stopped");
            events.append(input);
          },
        }
      : events;
    const service = new GoalLoopService({
      readGoal: (id) => goals.read(id).goal,
      recordUsage,
      threadAuthority: () => ceiling,
      accountRefusal: () => undefined,
      modePosture: () => undefined,
      pendingApproval: () => undefined,
      markCheckpoint: async () => "checkpoint-1",
      runRound: runRound ?? h.runRound,
      journal: frames,
      scheduleFirstRound,
      uuid: randomUUID,
      clock,
    });
    service.replay(events.replay());
    return { service, scheduleFirstRound, recordUsage, goals };
  }

  async function storeWithGoal(): Promise<string> {
    const directory = mkdtempSync(join(tmpdir(), "octant-goal-loop-"));
    directories.push(directory);
    const path = join(directory, "octant.sqlite3");
    await hostStart(path).goals.execute({
      kind: "create-thread-goal",
      threadId,
      expectedVersion: 0,
      goalId,
      revisionId: "44444444-0000-4000-8000-000000000001",
      objective: "Get the migration passing",
      budget: { turnBudget: 10 },
    });
    return path;
  }

  const cutOffRound: GoalLoopDependencies["runRound"] = (input) => {
    input.onSpend?.(700);
    return new Promise(() => {});
  };

  async function loopCutOffMidRound(path: string) {
    const before = hostStart(path, vi.fn(), cutOffRound);
    await before.service.execute({
      kind: "start-goal-loop",
      threadId,
      expectedVersion: 0,
      loopId,
      goalId,
      ceiling,
      trigger: { kind: "continuous" },
    });
    void before.service.advance(threadId);
    await new Promise((resolve) => setTimeout(resolve, 0));
    return before;
  }

  it("charges a cut-off round once when the host stops between the charge and the round's record, across two restarts", async () => {
    const path = await storeWithGoal();
    await loopCutOffMidRound(path);

    const stopped = hostStart(path, vi.fn(), undefined, { stopBeforeRoundRecord: true });
    await expect(stopped.service.settleAfterRestart(threadId)).rejects.toThrow("host stopped");
    expect(stopped.goals.read(threadId).goal?.usage).toMatchObject({
      tokensUsed: 700,
      turnsUsed: 1,
    });

    const first = hostStart(path);
    await first.service.settleAfterRestart(threadId);
    const second = hostStart(path);
    await second.service.settleAfterRestart(threadId);
    expect(second.goals.read(threadId).goal?.usage).toMatchObject({
      tokensUsed: 700,
      turnsUsed: 1,
    });
    expect(second.service.read(threadId).rounds).toMatchObject([
      { outcome: "interrupted", tokensSpent: 700 },
    ]);
  });

  it("settles a round cut off on a loop a person paused mid-round, and does not continue the loop", async () => {
    const path = await storeWithGoal();
    const before = await loopCutOffMidRound(path);
    const loop = before.service.read(threadId).loop;
    await before.service.execute({
      kind: "pause-goal-loop",
      threadId,
      expectedVersion: loop?.version ?? 0,
    });

    const after = hostStart(path);
    expect(after.service.runningLoopThreads()).toEqual([]);
    expect(after.service.openRoundThreads()).toEqual([threadId]);
    await after.service.settleAfterRestart(threadId);
    expect(after.service.read(threadId)).toMatchObject({
      loop: { status: "paused", pauseReason: "paused-by-user" },
      rounds: [{ outcome: "interrupted", tokensSpent: 700 }],
    });
    expect(after.goals.read(threadId).goal?.usage.tokensUsed).toBe(700);
    expect(after.service.continueAfterRestart(threadId)).toBe(false);
    expect(after.scheduleFirstRound).not.toHaveBeenCalled();
  });

  it("comes back running with its rounds and narrowed ceiling, and a held loop stays paused on the next start", async () => {
    const path = await storeWithGoal();

    const before = hostStart(path);
    await before.service.execute({
      kind: "start-goal-loop",
      threadId,
      expectedVersion: 0,
      loopId,
      goalId,
      ceiling,
      trigger: { kind: "continuous" },
    });
    await before.service.advance(threadId);
    const running = before.service.read(threadId).loop;
    await before.service.execute({
      kind: "narrow-goal-loop-ceiling",
      threadId,
      expectedVersion: running?.version ?? 0,
      ceiling: { ...ceiling, tools: false },
    });
    const left = before.service.read(threadId);

    const after = hostStart(path);
    const replayed = after.service.read(threadId);
    expect(replayed.loop).toMatchObject({
      status: "running",
      roundsRun: 1,
      version: left.loop?.version,
      ceiling: { tools: false },
    });
    expect(replayed.rounds).toEqual(left.rounds);
    expect(after.service.runningLoopThreads()).toEqual([threadId]);
    expect(after.scheduleFirstRound).not.toHaveBeenCalled();

    expect(after.service.holdAfterRestart(threadId)).toBe(true);
    const next = hostStart(path);
    expect(next.service.read(threadId).loop).toMatchObject({
      status: "paused",
      pauseReason: "held-after-restart",
    });
    expect(next.service.runningLoopThreads()).toEqual([]);
    expect(next.service.continueAfterRestart(threadId)).toBe(false);
    expect(next.scheduleFirstRound).not.toHaveBeenCalled();
  });

  it("charges a round a restart cut off at its journaled spend, and counts rounds cut off in a row", async () => {
    const path = await storeWithGoal();

    const before = hostStart(path, vi.fn(), cutOffRound);
    await before.service.execute({
      kind: "start-goal-loop",
      threadId,
      expectedVersion: 0,
      loopId,
      goalId,
      ceiling,
      trigger: { kind: "continuous" },
    });
    void before.service.advance(threadId);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const after = hostStart(path, vi.fn(), cutOffRound);
    expect(await after.service.settleAfterRestart(threadId)).toEqual({ roundsCutOffInARow: 1 });
    expect(after.recordUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ tokensSpent: 700, complete: false }),
    );
    expect(after.service.read(threadId)).toMatchObject({
      loop: { status: "running", roundsRun: 1 },
      rounds: [{ outcome: "interrupted", tokensSpent: 700 }],
    });
    expect(after.service.crashLooping(1)).toBe(false);

    void after.service.advance(threadId);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const again = hostStart(path, vi.fn(), cutOffRound);
    expect(await again.service.settleAfterRestart(threadId)).toEqual({ roundsCutOffInARow: 2 });
    // Settling twice charges nothing more: the round is recorded and closed.
    const replayed = hostStart(path);
    expect(await replayed.service.settleAfterRestart(threadId)).toEqual({ roundsCutOffInARow: 2 });
    expect(replayed.recordUsage).not.toHaveBeenCalled();
    expect(replayed.service.crashLooping(3)).toBe(true);
  });
});
