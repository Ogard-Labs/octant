import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { describe, expect, it, vi } from "vitest";
import type {
  WindowId,
  FolderTurnFailure,
  FolderTurnLookupResult,
  FolderTurnStreamFrame,
} from "@octant/contracts";
import { decodeFolderTurnRequestId, decodeFolderTurnId } from "@octant/contracts";
import type { GoalLoopFolderTurnPort } from "./goalLoopWorkRoundRunner";
import { createGoalLoopWorkRoundRunner } from "./goalLoopWorkRoundRunner";
import { FolderTurnUsageStore } from "../folder/folderTurnUsageStore";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";

/** A local window that happens to be open while the loop runs. */
const openWindowId = "00000000-0000-4000-8000-000000000901" as WindowId;
const threadId = "22222222-0000-4000-8000-000000000001";
const turnId = "88888888-0000-4000-8000-000000000001";

function acceptedTurn(
  requestId: string,
  status: "accepted" | "running" | "completed" | "cancelled" | "failed" | "waiting",
): Extract<FolderTurnLookupResult, { kind: "accepted" }> {
  return {
    kind: "accepted",
    turn: {
      requestId: decodeFolderTurnRequestId(requestId),
      threadId: threadId as never,
      turnId: decodeFolderTurnId(turnId),
      projectId: "aaaaaaaa-0000-4000-8000-000000000001" as never,
      authority: {} as never,
      status,
      prompt: "Get the migration passing",
      transcript: [],
      capabilities: {} as never,
      version: 1 as never,
      acceptedAt: "2026-08-19T09:00:00.000Z" as never,
      updatedAt: "2026-08-19T09:00:00.000Z" as never,
    },
  };
}

function settledFrame(
  turn: Extract<FolderTurnLookupResult, { kind: "accepted" }>["turn"],
): FolderTurnStreamFrame {
  return { kind: "turn-settled", sequence: 1, threadId: threadId as never, turn };
}

function harness(
  options: {
    readonly start?: GoalLoopFolderTurnPort["startFirstTurn"];
    readonly frames?: AsyncGenerator<FolderTurnStreamFrame>;
    readonly usage?: FolderTurnUsageStore;
    readonly folderThreadsEnabled?: () => boolean;
  } = {},
) {
  const usage = options.usage ?? new FolderTurnUsageStore();
  let n = 0;
  const turns: GoalLoopFolderTurnPort = {
    startFirstTurn:
      options.start ??
      vi.fn(async () => acceptedTurn("77777777-0000-4000-8000-000000000001", "running")),
    liveCursor: vi.fn(() => 0),
    subscribe: vi.fn(async function* () {
      yield* options.frames ?? (async function* () {})();
    }),
  };
  const run = createGoalLoopWorkRoundRunner({
    turns,
    usage,
    folderThreadsEnabled: options.folderThreadsEnabled ?? (() => true),
    command: (input) => ({
      kind: THREAD_COMMAND.folder.startTurn,
      requestId: `77777777-0000-4000-8000-00000000000${(n += 1)}`,
      threadId: input.threadId,
      turnId,
      prompt: input.objective,
      authority: {},
    }),
    uuid: () => "88888888-0000-4000-8000-000000000001",
    now: (() => {
      let t = 0;
      return () => (t += 100);
    })(),
  });
  return { run, turns, usage };
}

describe("createGoalLoopWorkRoundRunner", () => {
  it("reports the round only after the turn it started settles, with the elapsed time of the turn", async () => {
    const h = harness({
      frames: (async function* () {
        yield settledFrame({
          ...acceptedTurn("77777777-0000-4000-8000-000000000001", "running").turn,
          status: "completed",
        });
      })(),
    });

    const outcome = await h.run({ threadId, objective: "Get the migration passing" });

    expect(outcome).toEqual({
      outcome: "ran",
      tokensSpent: 0,
      elapsedMs: 100,
      usageReported: false,
    });
  });

  it("holds a round ask-first unless the loop's own authority allows auto-accepted edits", async () => {
    const h = harness();
    await h.run({ threadId, objective: "Tidy", authority: { executionPolicy: "approval-gated" } });
    await h.run({ threadId, objective: "Tidy" });
    await h.run({
      threadId,
      objective: "Tidy",
      authority: { executionPolicy: "auto-accept-edits" },
    });
    const holds = vi
      .mocked(h.turns.startFirstTurn)
      .mock.calls.map((call) => call[2]?.accessCeiling);
    expect(holds).toEqual(["ask-first", "ask-first", "auto-accept-edits"]);
  });

  it("reports the provider's tokens for the turn when the provider reported usage", async () => {
    const usage = new FolderTurnUsageStore();
    const h = harness({
      usage,
      frames: (async function* () {
        const accepted = acceptedTurn("77777777-0000-4000-8000-000000000001", "running");
        yield settledFrame({ ...accepted.turn, status: "completed" });
      })(),
    });
    usage.record(decodeFolderTurnRequestId("77777777-0000-4000-8000-000000000001"), {
      inputTokens: 120,
      outputTokens: 30,
    });

    const outcome = await h.run({ threadId, objective: "Get the migration passing" });

    expect(outcome).toEqual({
      outcome: "ran",
      tokensSpent: 150,
      elapsedMs: 100,
      usageReported: true,
    });
  });

  it("says the spend was observed when the provider reported usage", async () => {
    const usage = new FolderTurnUsageStore();
    const h = harness({
      usage,
      frames: (async function* () {
        const accepted = acceptedTurn("77777777-0000-4000-8000-000000000001", "running");
        yield settledFrame({ ...accepted.turn, status: "completed" });
      })(),
    });
    usage.record(decodeFolderTurnRequestId("77777777-0000-4000-8000-000000000001"), {
      inputTokens: 120,
      outputTokens: 30,
    });

    const outcome = await h.run({ threadId, objective: "Get the migration passing" });

    expect(outcome.usageReported).toBe(true);
  });

  it("says the spend was not observed when the provider reported no usage", async () => {
    const h = harness({
      frames: (async function* () {
        const accepted = acceptedTurn("77777777-0000-4000-8000-000000000001", "running");
        yield settledFrame({ ...accepted.turn, status: "completed" });
      })(),
    });

    const outcome = await h.run({ threadId, objective: "Get the migration passing" });

    expect(outcome.usageReported).toBe(false);
    expect(outcome.tokensSpent).toBe(0);
  });

  it("charges the tokens a failed turn already reported, so partial paid work is spent", async () => {
    const usage = new FolderTurnUsageStore();
    const h = harness({
      usage,
      frames: (async function* () {
        const accepted = acceptedTurn("77777777-0000-4000-8000-000000000001", "running");
        yield settledFrame({
          ...accepted.turn,
          status: "failed",
          failure: { category: "failed", message: "Provider exploded." },
        });
      })(),
    });
    usage.record(decodeFolderTurnRequestId("77777777-0000-4000-8000-000000000001"), {
      inputTokens: 80,
      outputTokens: 20,
    });

    const outcome = await h.run({ threadId, objective: "Get the migration passing" });

    expect(outcome).toMatchObject({
      outcome: "failed",
      tokensSpent: 100,
      usageReported: true,
      detail: "Provider exploded.",
    });
  });

  it("reports a failed round when the turn it started failed", async () => {
    const h = harness({
      frames: (async function* () {
        const accepted = acceptedTurn("77777777-0000-4000-8000-000000000001", "running");
        yield settledFrame({
          ...accepted.turn,
          status: "failed",
          failure: { category: "failed", message: "Provider exploded." },
        });
      })(),
    });

    const outcome = await h.run({ threadId, objective: "Get the migration passing" });

    expect(outcome).toMatchObject({ outcome: "failed", detail: "Provider exploded." });
  });

  it("gives the provider's own words for a round a usage limit stopped, not a wait on a person", async () => {
    const stoppedBy = async (failure?: FolderTurnFailure) => {
      const h = harness({
        frames: (async function* () {
          yield settledFrame({
            ...acceptedTurn("77777777-0000-4000-8000-000000000001", "waiting").turn,
            ...(failure === undefined ? {} : { failure }),
          });
        })(),
      });
      return h.run({ threadId, objective: "Get the migration passing" });
    };

    await expect(
      stoppedBy({
        category: "rate-limited",
        message: "Usage limit reached.",
        usageLimit: { kind: "exhausted" },
      }),
    ).resolves.toMatchObject({ outcome: "failed", detail: "Usage limit reached." });
    await expect(stoppedBy()).resolves.toMatchObject({
      outcome: "failed",
      detail: "Turn is waiting for a person to continue it.",
    });
  });

  it("reports a failed round when the turn never settles", async () => {
    const h = harness({ frames: (async function* () {})() });

    const outcome = await h.run({ threadId, objective: "Get the migration passing" });

    expect(outcome).toMatchObject({
      outcome: "failed",
      detail: "Turn ended without a settled state the loop could read.",
    });
  });

  it("runs a goal round with no window open", async () => {
    const h = harness({
      frames: (async function* () {
        const accepted = acceptedTurn("77777777-0000-4000-8000-000000000001", "running");
        yield settledFrame({ ...accepted.turn, status: "completed" });
      })(),
    });

    const outcome = await h.run({ threadId, objective: "Get the migration passing" });

    expect(outcome).toMatchObject({ outcome: "ran" });
    expect(h.turns.startFirstTurn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(h.turns.startFirstTurn).mock.calls[0]?.[0]).toBe(ROUTINE_HOST_SCOPE_ID);
  });

  it("refuses the round's turn when Work is turned off before the turn is admitted", async () => {
    let workOn = true;
    const h = harness({
      folderThreadsEnabled: () => workOn,
      start: vi.fn(async (_scopeId, _command, options) => {
        // Work is turned off while the turn is being prepared; the turn path
        // asks the admission predicate again just before admitting.
        workOn = false;
        if (options?.admissionCurrent?.() === false) {
          throw new Error("Turn admission is no longer current.");
        }
        return acceptedTurn("77777777-0000-4000-8000-000000000001", "completed");
      }),
    });

    const outcome = await h.run({ threadId, objective: "Get the migration passing" });

    expect(outcome).toMatchObject({
      outcome: "failed",
      detail: "Turn admission is no longer current.",
    });
  });

  it("says the round never started when the host refused its turn, and claims no unseen spend", async () => {
    const message = "This thread already has a running turn.";
    const refusals: ReadonlyArray<GoalLoopFolderTurnPort["startFirstTurn"]> = [
      async () => {
        throw new Error(message);
      },
      async () => ({
        kind: "not-created",
        requestId: decodeFolderTurnRequestId("77777777-0000-4000-8000-000000000001"),
        message,
      }),
    ];

    for (const start of refusals) {
      const outcome = await harness({ start }).run({ threadId, objective: "Tidy" });

      expect(outcome).toMatchObject({
        outcome: "failed",
        tokensSpent: 0,
        detail: message,
        notStarted: true,
      });
      expect(outcome).not.toHaveProperty("usageReported");
    }
  });

  it("counts a turn the host took, or may have taken, as one that started", async () => {
    const taken = harness({
      frames: (async function* () {
        yield* [];
        throw new Error("The stream broke.");
      })(),
    });
    const unsure = harness({
      start: async () =>
        ({
          kind: "ambiguous",
          message: "Octant could not tell whether the turn started.",
        }) as never,
    });

    for (const h of [taken, unsure]) {
      const outcome = await h.run({ threadId, objective: "Tidy" });

      expect(outcome).toMatchObject({ outcome: "failed", usageReported: false });
      expect(outcome).not.toHaveProperty("notStarted");
    }
  });

  it("does not borrow an open window to run a round", async () => {
    const h = harness();

    await h.run({ threadId, objective: "Get the migration passing" });

    const started = vi.mocked(h.turns.startFirstTurn).mock.calls[0]?.[0];
    const subscribed = vi.mocked(h.turns.subscribe).mock.calls[0]?.[0];
    expect(String(started)).not.toBe(String(openWindowId));
    expect(String(subscribed)).not.toBe(String(openWindowId));
    expect(isRoutineHostScope(started as WindowId)).toBe(true);
    expect(isRoutineHostScope(subscribed as WindowId)).toBe(true);
  });
});
