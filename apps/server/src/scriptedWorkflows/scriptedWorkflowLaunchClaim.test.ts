import { afterEach, describe, expect, it, vi } from "vitest";
import type { UtcTimestamp } from "@octant/contracts";
import type { ScriptedWorkflowRunEvent } from "@octant/contracts/scripted-workflows";
import { SCRIPTED_WORKFLOW_RETRY_DELAY_MS } from "@octant/domain/scripted-workflow-policy";
import { Gate, PROJECT_ID, ScriptedTestHarness, T0 } from "./scriptedTestScript.test-support";
import {
  scriptedWorkflowNewThreadId,
  scriptedWorkflowThreadLinkId,
} from "./scriptedWorkflowEventStore";
import { RealWorkflowHost } from "./scriptedWorkflowRealHost.test-support";

const harnesses: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.close();
});

function newHarness(): ScriptedTestHarness {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  return h;
}

const PERSON = { kind: "local-user" } as const;

type EventName = ScriptedWorkflowRunEvent["name"];

function eventsNamed<N extends EventName>(
  h: ScriptedTestHarness,
  runId: string,
  name: N,
): Array<Extract<ScriptedWorkflowRunEvent, { name: N }>> {
  return h.store.projection
    .runEvents(runId)
    .filter(
      (event): event is Extract<ScriptedWorkflowRunEvent, { name: N }> => event.name === name,
    );
}

/** The receiver's own key for each claim of the run, in journal order. */
function claimKeys(h: ScriptedTestHarness, runId: string): string[] {
  return h
    .run(runId)
    .steps.flatMap((step) =>
      step.attempts.flatMap((attempt) =>
        attempt.claims.map(
          (claim) => `${runId}:${claim.seq}:${claim.attempt}:${claim.slot}:${claim.claim}`,
        ),
      ),
    );
}

function onlyTurn(h: ScriptedTestHarness) {
  const turns = [...h.receiver.turns.values()];
  const turn = turns[0];
  if (turns.length !== 1 || turn === undefined)
    throw new Error(`expected one turn, found ${turns.length}`);
  return turn;
}

function threadLinked(h: ScriptedTestHarness, runId: string): boolean {
  return h.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1)) !== undefined;
}

// ---------------------------------------------------------------------------
// The winner table

type Row = "paused" | "before-claim" | "creating-thread" | "preparing" | "accepted" | "dispatched";
type Column = "cancel" | "erasure" | "disable" | "switch-off" | "archive";

interface Cell {
  readonly runId: string;
  readonly definitionId: string;
  /** Lets the held send go on. */
  readonly release: () => void;
}

/** The column's event, committed at the moment the row names. */
function commitColumn(
  h: ScriptedTestHarness,
  runId: string,
  definitionId: string,
  column: Column,
): void {
  switch (column) {
    case "cancel": {
      const outcome = h.driver.command({
        kind: "cancel",
        runId,
        commandId: "cancel-1",
        principal: PERSON,
      });
      expect(outcome.status).toBe("done");
      return;
    }
    case "erasure":
      // A purge holds the barrier over its Project and cancels with cause `erasure`.
      h.host.ownership.raiseBarrier({ kind: "project", projectId: PROJECT_ID });
      h.store.appendRun(h.run(runId), [
        { name: "cancel-requested", payload: { cause: "erasure" } },
      ]);
      // The purge wakes the run, as a cancel command does.
      void h.driver.recover(runId);
      return;
    case "disable":
      h.disable(definitionId);
      return;
    case "switch-off":
      h.policy.on = false;
      return;
    case "archive":
      h.policy.facts = "authority";
      return;
  }
}

/**
 * Starts a run with one agent step, holds its launch at the row's moment and
 * commits the column's event there. A row before the claim commits within the
 * same tick as the step, because the claim follows on the next one.
 */
async function arrive(h: ScriptedTestHarness, row: Row, column: Column): Promise<Cell> {
  const definitionId = h.enable();
  const runId = await h.start(definitionId);
  const script = h.script(runId);
  const gate = new Gate();
  const commit = () => commitColumn(h, runId, definitionId, column);
  const held = { runId, definitionId, release: () => gate.open() };
  switch (row) {
    case "paused":
      h.policy.facts = "plan-mode";
      script.agent("triage");
      await h.settle(runId);
      h.policy.facts = "hold";
      expect(h.run(runId).pause?.payload.reason).toBe("plan-mode");
      commit();
      return held;
    case "before-claim":
      script.agent("triage");
      commit();
      return held;
    case "creating-thread":
      h.receiver.plan({ thread: gate });
      script.agent("triage");
      await gate.reached;
      commit();
      return held;
    case "preparing":
      h.receiver.plan({ admission: gate });
      script.agent("triage");
      await gate.reached;
      commit();
      return held;
    case "accepted":
      h.receiver.plan({ preparation: gate });
      script.agent("triage");
      await gate.reached;
      await h.driver.idle();
      expect(h.names(runId)).toContain("launch-accepted");
      commit();
      return held;
    case "dispatched":
      script.agent("triage");
      await h.settle(runId);
      expect(h.receiver.runningTurns()).toHaveLength(1);
      commit();
      return held;
  }
}

describe("a run paused with nothing outstanding", () => {
  it.each(["cancel", "erasure"] as const)("ends cancelled on a %s", async (column) => {
    const h = newHarness();
    const { runId } = await arrive(h, "paused", column);
    await h.settle(runId);
    expect(h.names(runId).slice(-2)).toEqual(["step-settled", "run-ended"]);
    expect(eventsNamed(h, runId, "step-settled")[0]?.payload.outcome).toBe("cancelled");
    expect(h.run(runId).ended?.payload.outcome).toBe("cancelled");
    expect(h.names(runId)).not.toContain("launch-claimed");
    expect(h.receiver.sends).toHaveLength(0);
  });

  it("is revoked over its pause when the workflow is disabled", async () => {
    const h = newHarness();
    const { runId } = await arrive(h, "paused", "disable");
    const before = h.names(runId);
    await h.settle(runId);
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
    expect(h.run(runId).pause?.payload.reason).toBe("plan-mode");
    expect(h.names(runId)).toEqual(before);
  });

  it("is suspended over its pause when Workflows is switched off", async () => {
    const h = newHarness();
    const { runId } = await arrive(h, "paused", "switch-off");
    const before = h.names(runId);
    await h.settle(runId);
    expect(h.driver.overlay(h.run(runId))).toBe("suspended");
    expect(h.run(runId).pause?.payload.reason).toBe("plan-mode");
    expect(h.names(runId)).toEqual(before);
  });

  it("does nothing on a Project archive until a command, and the next claim then pauses as authority-changed", async () => {
    const h = newHarness();
    const { runId } = await arrive(h, "paused", "archive");
    const before = h.names(runId);
    await h.settle(runId);
    expect(h.names(runId)).toEqual(before);
    expect(h.run(runId).pause?.payload.reason).toBe("plan-mode");

    const pause = h.run(runId).pause;
    if (pause === undefined) throw new Error("no pause");
    const outcome = h.driver.command({
      kind: "continue",
      runId,
      commandId: "continue-1",
      principal: PERSON,
      pausedAt: pause.version,
    });
    expect(outcome.status).toBe("done");
    await h.settle(runId);
    expect(h.run(runId).pause?.payload.reason).toBe("authority-changed");
    expect(h.names(runId)).not.toContain("launch-claimed");
    expect(h.receiver.sends).toHaveLength(0);
  });
});

describe("a run that is running before its claim", () => {
  it.each(["cancel", "erasure"] as const)(
    "refuses the claim on a %s and finishes the cancel",
    async (column) => {
      const h = newHarness();
      const { runId } = await arrive(h, "before-claim", column);
      await h.settle(runId);
      expect(h.names(runId)).not.toContain("launch-claimed");
      expect(h.names(runId).slice(-3)).toEqual(["cancel-requested", "step-settled", "run-ended"]);
      expect(h.run(runId).ended?.payload.outcome).toBe("cancelled");
      expect(h.run(runId).agentTurnsReserved).toBe(0);
      expect(h.receiver.sends).toHaveLength(0);
    },
  );

  it("refuses the claim and revokes the run when the workflow is disabled", async () => {
    const h = newHarness();
    const { runId } = await arrive(h, "before-claim", "disable");
    await h.settle(runId);
    expect(h.names(runId)).not.toContain("launch-claimed");
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
    expect(h.run(runId).pause).toBeUndefined();
    expect(h.receiver.sends).toHaveLength(0);
  });

  it("claims nothing while Workflows is off and claims at switch-on", async () => {
    const h = newHarness();
    const { runId } = await arrive(h, "before-claim", "switch-off");
    await h.settle(runId);
    expect(h.names(runId)).not.toContain("launch-claimed");
    expect(h.driver.overlay(h.run(runId))).toBe("suspended");
    expect(h.run(runId).pause).toBeUndefined();

    h.policy.on = true;
    await h.settle(runId);
    expect(h.names(runId)).toContain("launch-claimed");
    expect(h.receiver.turns.size).toBe(1);
  });

  it("refuses the claim and pauses as authority-changed on a Project archive", async () => {
    const h = newHarness();
    const { runId } = await arrive(h, "before-claim", "archive");
    await h.settle(runId);
    expect(h.names(runId)).not.toContain("launch-claimed");
    expect(h.run(runId).pause?.payload.reason).toBe("authority-changed");
    expect(h.receiver.sends).toHaveLength(0);
  });
});

describe("a claimed launch whose thread is being created", () => {
  it.each(["cancel", "erasure"] as const)(
    "leaves an empty linked thread and an unsent claim when a %s commits meanwhile",
    async (column) => {
      const h = newHarness();
      const cell = await arrive(h, "creating-thread", column);
      cell.release();
      await h.settle(cell.runId);
      expect(h.receiver.threads.size).toBe(1);
      expect(threadLinked(h, cell.runId)).toBe(true);
      expect(h.receiver.turns.size).toBe(0);
      expect(eventsNamed(h, cell.runId, "launch-refused")[0]?.payload).toMatchObject({
        cause: "cancelled",
        phase: "admission",
      });
      expect(eventsNamed(h, cell.runId, "launch-unsent")[0]?.payload).toMatchObject({
        proof: "answer",
        reason: "cancelled",
      });
      expect(h.names(cell.runId).slice(-3)).toEqual(["launch-unsent", "step-settled", "run-ended"]);
      expect(h.run(cell.runId).ended?.payload.outcome).toBe("cancelled");
      expect(h.run(cell.runId).agentTurnsReserved).toBe(0);
    },
  );

  it("lets the creation finish and then refuses the send as revoked when the workflow is disabled", async () => {
    const h = newHarness();
    const cell = await arrive(h, "creating-thread", "disable");
    cell.release();
    await h.settle(cell.runId);
    expect(h.receiver.threads.size).toBe(1);
    expect(h.receiver.turns.size).toBe(0);
    expect(eventsNamed(h, cell.runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "revoked",
      phase: "admission",
    });
    expect(eventsNamed(h, cell.runId, "launch-unsent")[0]?.payload.reason).toBe("revoked");
    expect(h.driver.overlay(h.run(cell.runId))).toBe("revoked");
    expect(h.run(cell.runId).agentTurnsReserved).toBe(0);
    expect(h.names(cell.runId).filter((name) => name === "launch-claimed")).toHaveLength(1);
  });

  it("lets the creation finish, refuses the send as suspended, and claims again at switch-on", async () => {
    const h = newHarness();
    const cell = await arrive(h, "creating-thread", "switch-off");
    cell.release();
    await h.settle(cell.runId);
    expect(h.receiver.threads.size).toBe(1);
    expect(h.receiver.turns.size).toBe(0);
    expect(eventsNamed(h, cell.runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "suspended",
      phase: "admission",
    });
    expect(eventsNamed(h, cell.runId, "launch-unsent")[0]?.payload.reason).toBe("suspended");
    expect(h.driver.overlay(h.run(cell.runId))).toBe("suspended");
    expect(h.run(cell.runId).agentTurnsReserved).toBe(0);

    h.policy.on = true;
    await h.settle(cell.runId);
    expect(h.names(cell.runId).filter((name) => name === "launch-claimed")).toHaveLength(2);
    expect(h.receiver.turns.size).toBe(1);
    expect(h.run(cell.runId).agentTurnsReserved).toBe(1);
  });

  it("lets the creation finish, refuses the send on authority, and pauses as authority-changed on a Project archive", async () => {
    const h = newHarness();
    const cell = await arrive(h, "creating-thread", "archive");
    cell.release();
    await h.settle(cell.runId);
    expect(h.receiver.threads.size).toBe(1);
    expect(h.receiver.turns.size).toBe(0);
    expect(eventsNamed(h, cell.runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "authority",
      phase: "admission",
    });
    expect(eventsNamed(h, cell.runId, "launch-unsent")[0]?.payload.reason).toBe("authority");
    expect(h.run(cell.runId).pause?.payload.reason).toBe("authority-changed");
    expect(h.run(cell.runId).agentTurnsReserved).toBe(0);
  });
});

describe("a new thread fenced at its creation", () => {
  /** Starts a run marked as holding outside content, with no ingestion receipt, held before its creation fence. */
  async function markedRunAtCreation(h: ScriptedTestHarness) {
    const definitionId = h.enable();
    const runId = await h.start(definitionId);
    h.store.appendRun(h.run(runId), [
      { name: "outside-content", payload: { source: "agent-output" } },
    ]);
    h.policy.ingestion = false;
    const gate = new Gate();
    h.receiver.plan({ thread: gate, creationFence: true });
    h.script(runId).agent("triage");
    await gate.reached;
    const claim = { runId, seq: 1, attempt: 1, slot: "first", claim: 1 };
    return { runId, definitionId, gate, claim };
  }

  it("the creation phase refuses a marked run's claim for no missing receipt, and still refuses it as revoked, cancelled or suspended", async () => {
    const h = newHarness();
    const { runId, gate, claim } = await markedRunAtCreation(h);
    // The receipt needs the thread, which does not exist yet: creation leaves it to admission.
    expect(h.host.ownership.admissionCurrent(claim, "creation")).toEqual({ status: "current" });
    expect(h.host.ownership.fenceCause(claim, "admission")).toBe("ingestion");
    gate.open();
    await h.settle(runId);
    expect(h.receiver.fenceAnswers.slice(0, 2)).toEqual([
      { phase: "creation", status: "current" },
      { phase: "admission", status: "refused", cause: "ingestion" },
    ]);

    const columns = [
      { column: "disable", cause: "revoked", reason: "revoked" },
      { column: "cancel", cause: "cancelled", reason: "cancelled" },
      { column: "switch-off", cause: "suspended", reason: "suspended" },
    ] as const;
    for (const { column, cause, reason } of columns) {
      const other = newHarness();
      const held = await markedRunAtCreation(other);
      commitColumn(other, held.runId, held.definitionId, column);
      held.gate.open();
      await other.settle(held.runId);
      expect(eventsNamed(other, held.runId, "launch-refused")[0]?.payload, column).toMatchObject({
        cause,
        phase: "creation",
        by: "fence",
      });
      expect(eventsNamed(other, held.runId, "launch-unsent")[0]?.payload, column).toMatchObject({
        proof: "answer",
        reason,
      });
      expect(other.receiver.threads.size, column).toBe(0);
      expect(threadLinked(other, held.runId), column).toBe(false);
      expect(other.receiver.sends, column).toHaveLength(0);
    }
  });

  it("the continuation rule reads the creation phase as before acceptance", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    h.script(runId).agent("triage");
    await h.settle(runId);
    const continuation = { runId, seq: 1, attempt: 1, slot: "continuation-1", claim: 1 };
    const phases = (phase: "creation" | "admission" | "preparation") => {
      h.host.ownership.fenceCause(continuation, phase);
      return h.policy.predecessorPhases.at(-1);
    };
    expect(phases("creation")).toBe("before-acceptance");
    expect(phases("admission")).toBe("before-acceptance");
    expect(phases("preparation")).toBe("after-acceptance");
  });
});

describe("a launch whose thread is ready while the service prepares", () => {
  const refusals = [
    { column: "cancel", cause: "cancelled" },
    { column: "erasure", cause: "cancelled" },
    { column: "disable", cause: "revoked" },
    { column: "switch-off", cause: "suspended" },
    { column: "archive", cause: "authority" },
  ] as const;

  it.each(refusals)(
    "refuses the send as $cause before any turn is accepted when the $column commits",
    async ({ column, cause }) => {
      const h = newHarness();
      const cell = await arrive(h, "preparing", column);
      cell.release();
      await h.settle(cell.runId);
      expect(h.receiver.fenceAnswers[0]).toMatchObject({
        phase: "admission",
        status: "refused",
        cause,
      });
      expect(h.receiver.turns.size).toBe(0);
      expect(threadLinked(h, cell.runId)).toBe(true);
      expect(eventsNamed(h, cell.runId, "launch-refused")[0]?.payload).toMatchObject({
        cause,
        phase: "admission",
      });
      expect(h.names(cell.runId).indexOf("launch-refused")).toBeLessThan(
        h.names(cell.runId).indexOf("launch-unsent"),
      );
      expect(eventsNamed(h, cell.runId, "launch-unsent")[0]?.payload.proof).toBe("answer");
      expect(h.run(cell.runId).agentTurnsReserved).toBe(0);
      const run = h.run(cell.runId);
      switch (column) {
        case "cancel":
        case "erasure":
          expect(run.ended?.payload.outcome).toBe("cancelled");
          break;
        case "disable":
          expect(h.driver.overlay(run)).toBe("revoked");
          expect(run.pause).toBeUndefined();
          break;
        case "switch-off":
          expect(h.driver.overlay(run)).toBe("suspended");
          expect(run.pause).toBeUndefined();
          break;
        case "archive":
          expect(run.pause?.payload.reason).toBe("authority-changed");
          break;
      }
    },
  );
});

describe("a folder turn accepted before its provider request", () => {
  it("is interrupted by identity and its step settles cancelled when a cancel commits", async () => {
    const h = newHarness();
    const cell = await arrive(h, "accepted", "cancel");
    await h.settle(cell.runId);
    expect(h.receiver.interrupted).toEqual(claimKeys(h, cell.runId));
    cell.release();
    await h.settle(cell.runId);
    expect(eventsNamed(h, cell.runId, "step-settled")).toHaveLength(1);
    expect(eventsNamed(h, cell.runId, "step-settled")[0]?.payload.outcome).toBe("cancelled");
    expect(h.run(cell.runId).ended?.payload.outcome).toBe("cancelled");
    expect(h.receiver.runningTurns()).toHaveLength(0);
  });

  it("is refused in preparation as well when the cancel commits before the turn is interrupted", async () => {
    const h = newHarness();
    h.receiver.interruptEnds = false;
    const cell = await arrive(h, "accepted", "cancel");
    await h.settle(cell.runId);
    expect(new Set(h.receiver.interrupted)).toEqual(new Set(claimKeys(h, cell.runId)));
    cell.release();
    await h.settle(cell.runId);
    expect(h.receiver.fenceAnswers.at(-1)).toMatchObject({
      phase: "preparation",
      status: "refused",
      cause: "cancelled",
    });
    expect(eventsNamed(h, cell.runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "cancelled",
      phase: "preparation",
    });
    expect(onlyTurn(h).end?.kind).toBe("withdrawn");
    expect(eventsNamed(h, cell.runId, "turn-ended")[0]?.payload.outcome).toBe("refused");
    expect(eventsNamed(h, cell.runId, "step-settled")[0]?.payload.outcome).toBe("cancelled");
    expect(h.run(cell.runId).ended?.payload.outcome).toBe("cancelled");
  });

  const withdrawals = [
    { column: "disable", cause: "revoked" },
    { column: "switch-off", cause: "suspended" },
    { column: "archive", cause: "authority" },
  ] as const;

  it.each(withdrawals)(
    "is withdrawn in preparation as $cause, with its turn given back, when the $column commits",
    async ({ column, cause }) => {
      const h = newHarness();
      const cell = await arrive(h, "accepted", column);
      cell.release();
      await h.settle(cell.runId);
      expect(h.receiver.fenceAnswers.at(-1)).toMatchObject({
        phase: "preparation",
        status: "refused",
        cause,
      });
      expect(eventsNamed(h, cell.runId, "launch-refused")[0]?.payload).toMatchObject({
        cause,
        phase: "preparation",
      });
      expect(onlyTurn(h).end?.kind).toBe("withdrawn");
      expect(eventsNamed(h, cell.runId, "turn-ended")[0]?.payload).toMatchObject({
        outcome: "refused",
        refusedBecause: cause,
      });
      expect(h.run(cell.runId).agentTurnsReserved).toBe(0);
      expect(h.receiver.interrupted).toHaveLength(0);
      expect(h.names(cell.runId)).not.toContain("step-settled");
      expect(h.names(cell.runId).filter((name) => name === "launch-claimed")).toHaveLength(1);
      const run = h.run(cell.runId);
      if (column === "disable") expect(h.driver.overlay(run)).toBe("revoked");
      if (column === "switch-off") expect(h.driver.overlay(run)).toBe("suspended");
      if (column === "archive") expect(run.pause?.payload.reason).toBe("authority-changed");
      else expect(run.pause).toBeUndefined();
    },
  );

  it("claims the slot again at switch-on after a withdrawal while Workflows was off", async () => {
    const h = newHarness();
    const cell = await arrive(h, "accepted", "switch-off");
    cell.release();
    await h.settle(cell.runId);
    expect(h.run(cell.runId).agentTurnsReserved).toBe(0);

    h.policy.on = true;
    await h.settle(cell.runId);
    expect(h.names(cell.runId).filter((name) => name === "launch-claimed")).toHaveLength(2);
    expect(h.receiver.turns.size).toBe(2);
    expect(h.run(cell.runId).agentTurnsReserved).toBe(1);
  });
});

describe("a folder turn already dispatched", () => {
  it.each(["cancel", "erasure"] as const)("is interrupted by identity on a %s", async (column) => {
    const h = newHarness();
    const cell = await arrive(h, "dispatched", column);
    await h.settle(cell.runId);
    expect(h.receiver.interrupted).toEqual(claimKeys(h, cell.runId));
    expect(h.receiver.runningTurns()).toHaveLength(0);
    expect(eventsNamed(h, cell.runId, "turn-ended")[0]?.payload.outcome).toBe("stopped");
    expect(eventsNamed(h, cell.runId, "step-settled")[0]?.payload.outcome).toBe("cancelled");
    expect(h.run(cell.runId).ended?.payload.outcome).toBe("cancelled");
  });

  it("runs to its end, records it and starts nothing new when the workflow is disabled", async () => {
    const h = newHarness();
    const cell = await arrive(h, "dispatched", "disable");
    await h.settle(cell.runId);
    expect(h.receiver.interrupted).toHaveLength(0);
    expect(h.receiver.runningTurns()).toHaveLength(1);
    h.receiver.end(onlyTurn(h).requestId, { kind: "completed" }, "All good.");
    await h.settle(cell.runId);
    expect(eventsNamed(h, cell.runId, "turn-ended")[0]?.payload.outcome).toBe("completed");
    expect(eventsNamed(h, cell.runId, "step-settled")[0]?.payload.outcome).toBe("done");
    expect(h.driver.overlay(h.run(cell.runId))).toBe("revoked");
    expect(h.run(cell.runId).ended).toBeUndefined();
    expect(h.names(cell.runId).filter((name) => name === "launch-claimed")).toHaveLength(1);
  });

  it("runs to its end, records it and starts nothing new until switch-on when Workflows is switched off", async () => {
    const h = newHarness();
    const cell = await arrive(h, "dispatched", "switch-off");
    await h.settle(cell.runId);
    expect(h.receiver.interrupted).toHaveLength(0);
    h.receiver.end(onlyTurn(h).requestId, { kind: "completed" }, "All good.");
    await h.settle(cell.runId);
    expect(eventsNamed(h, cell.runId, "turn-ended")[0]?.payload.outcome).toBe("completed");
    expect(eventsNamed(h, cell.runId, "step-settled")[0]?.payload.outcome).toBe("done");
    expect(h.driver.overlay(h.run(cell.runId))).toBe("suspended");

    expect(h.host.activations.current(cell.runId)).toBeUndefined();
    h.policy.on = true;
    await h.settle(cell.runId);
    const script = h.script(cell.runId);
    expect(script.agent("triage")).toMatchObject({ type: "recorded" });
    script.agent("second");
    await h.settle(cell.runId);
    expect(h.names(cell.runId).filter((name) => name === "launch-claimed")).toHaveLength(2);
  });

  it("runs to its end, records it, and pauses the next claim as authority-changed on a Project archive", async () => {
    const h = newHarness();
    const cell = await arrive(h, "dispatched", "archive");
    await h.settle(cell.runId);
    expect(h.receiver.interrupted).toHaveLength(0);
    h.receiver.end(onlyTurn(h).requestId, { kind: "completed" }, "All good.");
    await h.settle(cell.runId);
    expect(eventsNamed(h, cell.runId, "turn-ended")[0]?.payload.outcome).toBe("completed");
    expect(eventsNamed(h, cell.runId, "step-settled")[0]?.payload.outcome).toBe("done");
    expect(h.run(cell.runId).pause).toBeUndefined();

    const script = h.script(cell.runId);
    expect(script.agent("triage")).toMatchObject({ type: "recorded" });
    script.agent("second");
    await h.settle(cell.runId);
    expect(h.run(cell.runId).pause?.payload.reason).toBe("authority-changed");
    expect(h.names(cell.runId).filter((name) => name === "launch-claimed")).toHaveLength(1);
  });
});

describe("a run that has already ended", () => {
  it.each(["cancel", "erasure"] as const)(
    "has its still-running accepted turn interrupted by identity on every later observation after a %s",
    async (column) => {
      const h = newHarness();
      h.receiver.interruptEnds = false;
      const definitionId = h.enable();
      const runId = await h.start(definitionId);
      h.script(runId).agent("triage");
      await h.settle(runId);
      expect(h.receiver.runningTurns()).toHaveLength(1);

      if (column === "erasure")
        h.host.ownership.raiseBarrier({ kind: "project", projectId: PROJECT_ID });
      h.store.appendRun(h.run(runId), [
        {
          name: "cancel-requested",
          payload: { cause: column === "erasure" ? "erasure" : "person" },
        },
        { name: "run-ended", payload: { outcome: "cancelled" } },
      ]);
      await h.settle(runId);
      await h.settle(runId);
      const [key] = claimKeys(h, runId);
      expect(h.receiver.interrupted).toEqual([key]);

      h.clock.advance(SCRIPTED_WORKFLOW_RETRY_DELAY_MS);
      await h.settle(runId);
      expect(h.receiver.interrupted).toEqual([key, key]);
      expect(h.run(runId).ended?.payload.outcome).toBe("cancelled");
    },
  );
});

// ---------------------------------------------------------------------------
// Turn ends, time and queueing

describe("turns and time", () => {
  const MINUTE = 60_000;
  const DEADLINE = Date.parse(T0) + 10 * MINUTE;
  const at = (offsetMs: number): string => new Date(DEADLINE + offsetMs).toISOString();

  async function runningAgent(h: ScriptedTestHarness): Promise<string> {
    const runId = await h.start(h.enable());
    h.script(runId).agent("triage", { brief: "Do the thing.", timeout: "10 minutes" });
    await h.settle(runId);
    expect(h.receiver.runningTurns()).toHaveLength(1);
    return runId;
  }

  it("accepted turns of an ended run are interrupted at start", async () => {
    const h = newHarness();
    const runId = await runningAgent(h);
    const claim = h.run(runId).steps[0]?.attempts[0]?.claims[0];
    if (claim === undefined || claim.identity.mode !== "work") throw new Error("no claim");
    const turn = onlyTurn(h);
    // Another turn on the same thread belongs to someone else and must stay.
    h.receiver.turns.set("bystander", {
      requestId: "bystander",
      turnId: "bystander-turn",
      threadId: turn.threadId,
      acceptedAt: T0,
    });
    h.store.appendRun(h.run(runId), [{ name: "run-ended", payload: { outcome: "cancelled" } }]);

    h.restart();
    await h.driver.recoverAll();
    expect(h.receiver.interrupted).toEqual([claimKeys(h, runId)[0]]);
    expect(turn.requestId).toBe(claim.identity.requestId);
    expect(turn.turnId).toBe(claim.identity.turnId);
    expect(turn.end?.kind).toBe("stopped");
    expect(h.receiver.turns.get("bystander")?.end).toBeUndefined();
    await h.settle(runId);
    expect(eventsNamed(h, runId, "turn-ended")[0]?.payload.outcome).toBe("stopped");
  });

  it("a timeout and a completion have exactly one winner", async () => {
    const scenarios = [
      {
        label: "completed before the deadline, settled before it",
        endedAt: -1_000,
        now: -500,
        outcome: "done",
      },
      {
        label: "completed before the deadline, settled after it",
        endedAt: -1_000,
        now: 60_000,
        outcome: "done",
      },
      { label: "completed exactly at the deadline", endedAt: 0, now: 60_000, outcome: "done" },
      { label: "completed after the deadline", endedAt: 1_000, now: 60_000, outcome: "timed-out" },
      {
        label: "never ended by the deadline",
        endedAt: undefined,
        now: 60_000,
        outcome: "timed-out",
      },
    ] as const;
    for (const scenario of scenarios) {
      const h = newHarness();
      const runId = await runningAgent(h);
      if (scenario.endedAt !== undefined) {
        h.receiver.end(
          onlyTurn(h).requestId,
          { kind: "completed", endedAt: at(scenario.endedAt) },
          "All good.",
        );
      }
      h.clock.set(at(scenario.now));
      await h.settle(runId);
      await h.settle(runId);
      const settled = eventsNamed(h, runId, "step-settled");
      expect(settled, scenario.label).toHaveLength(1);
      expect(settled[0]?.payload.outcome, scenario.label).toBe(scenario.outcome);
      if (scenario.endedAt === undefined)
        expect(h.receiver.interrupted, scenario.label).toHaveLength(1);
      else expect(h.receiver.interrupted, scenario.label).toHaveLength(0);

      // A completion that arrives after the settlement cannot add a second winner.
      h.receiver.end(onlyTurn(h).requestId, { kind: "completed", endedAt: at(-1) }, "Late.");
      await h.settle(runId);
      expect(eventsNamed(h, runId, "step-settled"), scenario.label).toHaveLength(1);
    }
  });

  it("a step settles only once no accepted turn of its attempt runs", async () => {
    // A turn that outlives the deadline holds the settlement until its end is recorded.
    const h = newHarness();
    h.receiver.interruptEnds = false;
    const runId = await runningAgent(h);
    h.clock.set(at(60_000));
    await h.settle(runId);
    await h.settle(runId);
    expect(h.receiver.interrupted.length).toBeGreaterThanOrEqual(1);
    expect(h.names(runId)).not.toContain("step-settled");
    h.receiver.end(onlyTurn(h).requestId, { kind: "stopped", endedAt: at(60_000) });
    await h.settle(runId);
    expect(h.names(runId).indexOf("turn-ended")).toBeLessThan(
      h.names(runId).indexOf("step-settled"),
    );
    expect(eventsNamed(h, runId, "step-settled")[0]?.payload.outcome).toBe("timed-out");

    // A send still in flight at the deadline is waited for, and the turn it reports accepted is interrupted.
    const late = newHarness();
    const answer = new Gate();
    late.receiver.plan({ answer });
    const lateRun = await late.start(late.enable());
    late.script(lateRun).agent("triage", { brief: "Do the thing.", timeout: "10 minutes" });
    await answer.reached;
    late.clock.set(at(60_000));
    await late.driver.recover(lateRun);
    expect(late.names(lateRun)).not.toContain("step-settled");
    expect(late.receiver.interrupted).toHaveLength(0);
    answer.open();
    await late.settle(lateRun);
    await late.settle(lateRun);
    expect(late.receiver.interrupted).toEqual(claimKeys(late, lateRun));
    expect(late.names(lateRun).indexOf("turn-ended")).toBeLessThan(
      late.names(lateRun).indexOf("step-settled"),
    );
    expect(eventsNamed(late, lateRun, "step-settled")[0]?.payload.outcome).toBe("timed-out");
  });

  it("admits root runs in the order they started", async () => {
    const h = newHarness();
    h.policy.activeRuns = 1;
    h.policy.workflowConcurrency = 8;
    const definitionId = h.enable();
    // Command ids that do not sort in start order, so only the start order can explain the result.
    const started: string[] = [];
    for (const commandId of ["zeta", "alpha", "mid"]) {
      const outcome = h.driver.startRun({
        definitionId,
        input: {},
        origin: "person",
        commandId,
        principal: PERSON,
      });
      if (outcome.status !== "started") throw new Error("start refused");
      started.push(outcome.runId);
      h.clock.advance(1_000);
    }
    await h.driver.idle();
    const [first, second, third] = started;
    if (first === undefined || second === undefined || third === undefined)
      throw new Error("runs missing");
    const admitted = () => started.map((runId) => h.run(runId).admitted);
    expect(admitted()).toEqual([true, false, false]);

    expect(h.script(first).finish()).toMatchObject({ type: "stop" });
    await h.driver.idle();
    expect(admitted()).toEqual(
      [false, true, false].map((value, index) => (index === 0 ? true : value)),
    );
    expect(h.run(first).ended?.payload.outcome).toBe("completed");

    expect(h.script(second).finish()).toMatchObject({ type: "stop" });
    await h.driver.idle();
    expect(admitted()).toEqual([true, true, true]);
  });
});

describe("a step that settles while a person cancels", () => {
  it("a cancel that commits while a step settles wins over the settlement", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    h.receiver.plan({ reply: "All good." });
    h.script(runId).agent("triage");
    await h.settle(runId);
    const turn = h.receiver.runningTurns()[0];
    if (turn === undefined) throw new Error("no running turn");
    // The turn's end is journaled, so the only read left before the step settles is its reply.
    h.receiver.end(turn.requestId, { kind: "completed" });
    h.store.appendRun(h.run(runId), [
      {
        name: "turn-ended",
        payload: {
          seq: 1,
          attempt: 1,
          slot: "first",
          claim: 1,
          outcome: "completed",
          endedAt: h.clock.now() as UtcTimestamp,
        },
      },
    ]);
    let cancelled: ReturnType<typeof h.driver.command> | undefined;
    h.receiver.beforeLookup.push(() => {
      cancelled = h.driver.command({
        kind: "cancel",
        runId,
        commandId: "cancel-1",
        principal: PERSON,
      });
    });

    await h.driver.recover(runId);
    await h.settle(runId);

    expect(cancelled?.status).toBe("done");
    const settled = eventsNamed(h, runId, "step-settled");
    expect(settled.map((event) => event.payload.outcome)).toEqual(["cancelled"]);
    expect(h.names(runId).slice(-3)).toEqual(["cancel-requested", "step-settled", "run-ended"]);
    expect(h.run(runId).ended?.payload.outcome).toBe("cancelled");
    expect(h.receiver.sends).toHaveLength(1);
  });
});

describe("a new checkout thread at its creation boundary, on the real Code runtime", () => {
  const hosts: RealWorkflowHost[] = [];
  afterEach(async () => {
    for (const host of hosts.splice(0)) await host.close();
  });
  const WAIT = { timeout: 30_000, interval: 25 } as const;

  async function codeHost(): Promise<RealWorkflowHost> {
    const host = await RealWorkflowHost.create();
    hosts.push(host);
    host.codeProject = true;
    await host.start();
    return host;
  }

  function realEvents<N extends EventName>(host: RealWorkflowHost, runId: string, name: N) {
    return host.engine.store.projection
      .runEvents(runId)
      .filter(
        (event): event is Extract<ScriptedWorkflowRunEvent, { name: N }> => event.name === name,
      );
  }

  async function unsent(host: RealWorkflowHost, runId: string): Promise<void> {
    await vi.waitFor(() => expect(host.names(runId)).toContain("launch-unsent"), WAIT);
    await host.engine.driver.idle();
  }

  it("a Disable before the Code creation boundary makes nothing and revokes the run", async () => {
    const host = await codeHost();
    let definition = "";
    host.codeBarriers.beforeCreationBoundary = () => host.disable(definition);
    const { definitionId, runId } = await host.startCodeStep("[fx:disable-before]");
    definition = definitionId;
    await unsent(host, runId);

    expect(realEvents(host, runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "revoked",
      phase: "creation",
      by: "fence",
    });
    expect(realEvents(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "revoked",
    });
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const code = host.engine.host.code;
    expect(code?.readThread(threadId)).toBeUndefined();
    expect(code?.threadOnRecord(threadId)).toBe(false);
    expect(host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1))).toBe(
      undefined,
    );
    expect(await host.codeWorktrees()).toEqual([]);
    const run = host.engine.store.readRun(runId);
    expect(run === undefined ? undefined : host.engine.driver.overlay(run)).toBe("revoked");
    expect(host.provider.requests).toHaveLength(0);
  }, 60_000);

  it("a Disable after the boundary lets the checkout thread be created and refuses its send as revoked", async () => {
    const host = await codeHost();
    let definition = "";
    host.codeBarriers.afterCreationBoundary = () => host.disable(definition);
    const { definitionId, runId } = await host.startCodeStep("[fx:disable-after]");
    definition = definitionId;
    await unsent(host, runId);

    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    expect(host.engine.host.code?.readThread(threadId)).toBeDefined();
    expect(await host.codeWorktrees()).toHaveLength(1);
    expect(realEvents(host, runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "revoked",
      phase: "admission",
    });
    expect(realEvents(host, runId, "launch-unsent")[0]?.payload.reason).toBe("revoked");
    // The send was refused before Code journaled anything for the claim's operation.
    expect(host.codeOperationRecords(host.codeClaim(runId).operationId)).toEqual([]);
    expect(host.engine.host.code?.providerTurnsOnThread(threadId)).toEqual([]);
    expect(host.provider.requests).toHaveLength(0);
  }, 60_000);

  it("a cancel after the boundary leaves either no live worktree or an empty linked thread, and the claim is unsent", async () => {
    const host = await codeHost();
    let run = "";
    host.codeBarriers.afterCreationBoundary = () => {
      const outcome = host.engine.driver.command({
        kind: "cancel",
        runId: run,
        commandId: "cancel-after-boundary",
        principal: PERSON,
      });
      expect(outcome.status).toBe("done");
    };
    const { runId } = await host.startCodeStep("[fx:cancel-after]");
    run = runId;
    await vi.waitFor(() => expect(host.names(runId)).toContain("run-ended"), WAIT);
    await host.engine.driver.idle();

    expect(realEvents(host, runId, "launch-unsent")).toHaveLength(1);
    expect(host.engine.store.readRun(runId)?.ended?.payload.outcome).toBe("cancelled");
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const thread = host.engine.host.code?.readThread(threadId);
    const worktrees = await host.codeWorktrees();
    if (thread === undefined) {
      expect(worktrees).toEqual([]);
    } else {
      expect(
        host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1)),
      ).toMatchObject({
        workflowLinkedThreadId: threadId,
      });
      expect(host.engine.host.code?.providerTurnsOnThread(threadId)).toEqual([]);
    }
    expect(host.codeOperationRecords(host.codeClaim(runId).operationId)).toEqual([]);
    expect(host.provider.requests).toHaveLength(0);
  }, 60_000);
});
