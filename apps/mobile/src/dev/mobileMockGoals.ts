import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeGoalLoop,
  decodeGoalLoopCommand,
  decodeThreadGoal,
  decodeThreadGoalCommand,
  type GoalLoop,
  type GoalLoopRound,
  type ThreadGoal,
} from "@octant/contracts";
import { applyThreadGoalCommand, GoalPolicyRejection, type GoalAggregate } from "@octant/domain";
import type { SampleClock } from "./sampleClock";

/*
 * The sample computer's goals: one the person drives on a folder thread, and one
 * a checkout thread's agent set and checks. Commands go through the same policy a
 * computer applies, so the sample can refuse what a computer refuses.
 */

const NO_GOAL: GoalAggregate = { goal: null, history: [] };

function sampleGoals(
  threads: { readonly folderThreadId: string; readonly checkoutThreadId: string },
  clock: SampleClock,
): Map<string, GoalAggregate> {
  const folderGoal = decodeThreadGoal({
    id: "9a000000-0000-4000-8000-000000000001",
    threadId: threads.folderThreadId,
    revisionId: "9a000000-0000-4000-8000-000000000002",
    objective: "Finish the travel launch checklist so the page can go out on Friday.",
    status: "active",
    budget: { turnBudget: 12, tokenBudget: 200_000 },
    usage: { tokensUsed: 64_000, elapsedMs: 18 * 60_000, turnsUsed: 4 },
    evidence: [],
    criteria: [
      {
        id: "c1",
        text: "Every hotel has a confirmed price",
        status: "met",
        evidence: {
          kind: "user-confirmation",
          referenceId: "sample-confirmation",
          summary: "Checked against the booking sheet.",
          observedAt: clock.ago(20),
        },
      },
      { id: "c2", text: "The flight times are checked", status: "unmet" },
      { id: "c3", text: "The page has been read by a second person", status: "unmet" },
    ],
    createdAt: clock.earlier,
    updatedAt: clock.ago(20),
    version: 3,
  });
  const checkoutGoal = decodeThreadGoal({
    id: "9b000000-0000-4000-8000-000000000001",
    threadId: threads.checkoutThreadId,
    revisionId: "9b000000-0000-4000-8000-000000000002",
    objective: "Make the review screen readable in dark mode.",
    status: "active",
    budget: { turnBudget: 8 },
    usage: { tokensUsed: 42_000, elapsedMs: 11 * 60_000, turnsUsed: 3 },
    evidence: [],
    criteria: [
      {
        id: "c1",
        text: "The colour tests pass",
        check: "bun run test src/pulls",
        status: "met",
        evidence: {
          kind: "test",
          referenceId: "sample-check",
          summary: "214 tests passed.",
          observedAt: clock.ago(30),
        },
      },
      { id: "c2", text: "Type checking passes", check: "bun run typecheck", status: "unmet" },
    ],
    createdAt: clock.earlier,
    updatedAt: clock.ago(30),
    version: 4,
  });
  const begun = (goal: ThreadGoal): GoalAggregate => ({
    goal,
    history: [
      {
        revisionId: goal.revisionId,
        objective: goal.objective,
        status: "active",
        recordedAt: goal.createdAt,
      },
    ],
  });
  return new Map([
    [threads.folderThreadId, begun(folderGoal)],
    [threads.checkoutThreadId, begun(checkoutGoal)],
  ]);
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function createMockGoals(
  threads: { readonly folderThreadId: string; readonly checkoutThreadId: string },
  clock: SampleClock,
) {
  const goals = sampleGoals(threads, clock);
  const loops = new Map<string, GoalLoop>();
  const rounds: ReadonlyArray<GoalLoopRound> = [];

  const command = (input: unknown): Response => {
    const asked = decodeThreadGoalCommand(input);
    const threadId = String(asked.threadId);
    try {
      const next = applyThreadGoalCommand(
        goals.get(threadId) ?? NO_GOAL,
        asked,
        clock.stamp() as Parameters<typeof applyThreadGoalCommand>[2],
        threadId === threads.checkoutThreadId ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder,
      );
      goals.set(threadId, next);
      return json(next);
    } catch (error) {
      if (!(error instanceof GoalPolicyRejection)) throw error;
      const stale = error.code === "version-conflict";
      return json({ error: error.message, category: stale ? "stale" : "conflict" }, 409);
    }
  };

  const loopCommand = (input: unknown): Response => {
    const asked = decodeGoalLoopCommand(input);
    const threadId = String(asked.threadId);
    const current = loops.get(threadId);
    const refused = (reason: string, message: string) =>
      json({ kind: "goal-loop-refused", reason, message });
    if ((current?.version ?? 0) !== asked.expectedVersion)
      return refused("stale-version", "The loop changed since you read it.");
    const at = clock.stamp();
    const settle = (next: unknown): Response => {
      const loop = decodeGoalLoop(next);
      loops.set(threadId, loop);
      return json({ kind: "goal-loop", loop, rounds });
    };
    if (asked.kind === "start-goal-loop") {
      const goal = goals.get(threadId)?.goal ?? null;
      if (goal === null || goal.id !== asked.goalId)
        return refused("goal-not-found", "There is no goal on this thread to loop over.");
      if (Object.keys(goal.budget).length === 0)
        return refused("budget-required", "Give the goal a budget before starting a loop.");
      return settle({
        id: asked.loopId,
        threadId,
        goalId: asked.goalId,
        ceiling: asked.ceiling,
        trigger: asked.trigger,
        status: "running",
        roundsRun: 0,
        startedAt: at,
        updatedAt: at,
        version: asked.expectedVersion + 1,
      });
    }
    if (current === undefined) return refused("loop-not-found", "There is no loop on this thread.");
    const { pauseReason: _pauseReason, ...running } = current;
    const base = { ...running, updatedAt: at, version: current.version + 1 };
    switch (asked.kind) {
      case "pause-goal-loop":
        return settle({ ...base, status: "paused", pauseReason: "paused-by-user" });
      case "resume-goal-loop":
        return settle({ ...base, status: "running" });
      case "stop-goal-loop":
        return settle({ ...base, status: "stopped", pauseReason: "stopped-by-user" });
      case "narrow-goal-loop-ceiling":
        return settle({
          ...current,
          ...base,
          ceiling: asked.ceiling,
          pauseReason: current.pauseReason,
        });
    }
  };

  return {
    /** Answers a goal or loop request, or nothing when the request is another's. */
    answer(request: {
      readonly method: string;
      readonly path: string;
      readonly query?: string | undefined;
      readonly body?: unknown;
    }): Response | undefined {
      const threadId = new URLSearchParams(request.query ?? "").get("threadId") ?? "";
      const route = `${request.method} ${request.path}`;
      if (route === "GET /api/goals") return json(goals.get(threadId) ?? NO_GOAL);
      if (route === "GET /api/goal-loops")
        return json({ loop: loops.get(threadId) ?? null, rounds });
      if (route === "POST /api/goals/commands")
        return command(JSON.parse(String(request.body ?? "{}")));
      if (route === "POST /api/goal-loops/commands")
        return loopCommand(JSON.parse(String(request.body ?? "{}")));
      return undefined;
    },
  };
}
