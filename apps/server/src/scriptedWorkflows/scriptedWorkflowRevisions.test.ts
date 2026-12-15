import { afterEach, describe, expect, it } from "vitest";
import type { ScriptedWorkflowRunEvent } from "@octant/contracts/scripted-workflows";
import { scriptedWorkflowCommandsAdmitted } from "@octant/domain/scripted-workflow-policy";
import { Gate, PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";

/*
 * What a Disable, a re-Enable and a Reauthorize do to a run, on the layer A
 * test host: the run's own epoch against its definition's, the pause that
 * stays underneath, and the approval a run keeps when a newer revision is
 * enabled.
 */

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

/** A run paused as plan-mode, whose Continue is admitted until the workflow is disabled. */
async function pausedRun(h: ScriptedTestHarness, level: "auto" | "ask-first" = "auto") {
  const definitionId = h.enable("triage", level);
  const runId = await h.start(definitionId);
  h.policy.facts = "plan-mode";
  h.script(runId).agent("triage");
  await h.settle(runId);
  h.policy.facts = "hold";
  expect(h.run(runId).pause?.payload.reason).toBe("plan-mode");
  return { definitionId, runId };
}

function pauseVersion(h: ScriptedTestHarness, runId: string): number {
  const version = h.run(runId).pause?.version;
  if (version === undefined) throw new Error("the run is not paused");
  return version;
}

describe("a run under a disabled workflow", () => {
  it("disable makes the run revoked and refuses the next send at once", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    const runId = await h.start(definitionId);
    const script = h.script(runId);
    const gate = new Gate();
    h.receiver.plan({ admission: gate });
    script.agent("triage");
    await gate.reached;

    h.disable(definitionId);
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
    gate.open();
    await h.settle(runId);

    expect(h.receiver.fenceAnswers[0]).toMatchObject({
      phase: "admission",
      status: "refused",
      cause: "revoked",
    });
    expect(h.receiver.turns.size).toBe(0);

    // Enabling again keeps the epoch Disable raised, so the old run stays revoked
    // while a run started afterwards is not.
    h.enable();
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
    const fresh = await h.start(definitionId, "start-2");
    expect(h.driver.overlay(h.run(fresh))).toBe("none");
  });

  it("an accepted turn runs to its end under revocation and is recorded", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    const runId = await h.start(definitionId);
    h.script(runId).agent("triage");
    await h.settle(runId);
    expect(h.receiver.runningTurns()).toHaveLength(1);

    h.disable(definitionId);
    await h.settle(runId);
    expect(h.receiver.interrupted).toHaveLength(0);
    const turn = h.receiver.runningTurns()[0];
    if (turn === undefined) throw new Error("the turn stopped");
    h.receiver.end(turn.requestId, { kind: "completed" }, "All good.");
    await h.settle(runId);

    expect(eventsNamed(h, runId, "turn-ended")[0]?.payload.outcome).toBe("completed");
    expect(eventsNamed(h, runId, "step-settled")[0]?.payload.outcome).toBe("done");
    expect(h.names(runId).filter((name) => name === "launch-claimed")).toHaveLength(1);
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
  });

  it("a pause stays under revocation", async () => {
    const h = newHarness();
    const { definitionId, runId } = await pausedRun(h);
    const before = h.names(runId);

    h.disable(definitionId);
    await h.settle(runId);

    const run = h.run(runId);
    expect(h.driver.overlay(run)).toBe("revoked");
    expect(run.pause?.payload.reason).toBe("plan-mode");
    expect(h.names(runId)).toEqual(before);
    expect(scriptedWorkflowCommandsAdmitted(run, "revoked")).toEqual(["reauthorize", "cancel"]);
  });

  it("continue cannot resume a revoked run", async () => {
    const h = newHarness();
    const { definitionId, runId } = await pausedRun(h);
    const pausedAt = pauseVersion(h, runId);
    h.disable(definitionId);

    expect(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "continue-1",
        principal: PERSON,
        pausedAt,
      }),
    ).toEqual({ status: "refused", reason: "not-admitted" });
    await h.settle(runId);

    expect(h.names(runId)).not.toContain("continued");
    expect(h.run(runId).pause?.version).toBe(pausedAt);
  });

  it("reauthorize keeps the run's level and the pause underneath", async () => {
    const h = newHarness();
    const { definitionId, runId } = await pausedRun(h, "ask-first");
    const pausedAt = pauseVersion(h, runId);
    h.disable(definitionId);
    const definition = h.store.projection.definition(definitionId);

    // The definition stays disabled: Disable keeps every revision, and the run is approved one by one.
    const outcome = h.driver.command({
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-1",
      principal: PERSON,
    });
    expect(outcome.status).toBe("done");
    await h.settle(runId);

    const run = h.run(runId);
    const event = eventsNamed(h, runId, "reauthorized")[0]?.payload;
    expect(event?.answers).toEqual({ definitionEpoch: definition?.epoch });
    expect(run.authorizationEpoch).toBe(definition?.epoch);
    expect(h.store.projection.definition(definitionId)?.active).toBe(false);
    expect(h.driver.overlay(run)).toBe("none");
    expect(run.started.runLevel).toBe("ask-first");
    expect(run.approved.snapshot?.level).toBe("ask-first");
    expect(run.approved.principal).toEqual(PERSON);
    expect(run.pause?.version).toBe(pausedAt);
    expect(run.pause?.payload.reason).toBe("plan-mode");
    expect(scriptedWorkflowCommandsAdmitted(run, "none")).toEqual(["continue", "cancel"]);

    // The pause is answered by its own button once the revocation has lifted.
    expect(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "continue-1",
        principal: PERSON,
        pausedAt,
      }).status,
    ).toBe("done");
  });
});

describe("a run's own approval", () => {
  it("stays the revision's snapshot when a newer revision is enabled, until a reauthorization replaces it", async () => {
    const h = newHarness();
    const definitionId = h.enable("triage", "ask-first");
    const runId = await h.start(definitionId);
    const firstRevision = String(h.run(runId).started.revisionId);

    h.enable("triage", "auto");
    const approved = h.store.projection.approvedSnapshotOf(h.run(runId));
    expect(approved?.level).toBe("ask-first");
    expect(h.run(runId).approved.revisionId).toBe(firstRevision);
    expect(h.driver.overlay(h.run(runId))).toBe("none");
  });

  it("finds a definition again by its Project and name, and each revision by the version it made", async () => {
    const h = newHarness();
    const definitionId = h.enable("triage");
    const firstVersion = h.store.projection.definition(definitionId)?.version ?? 0;
    h.enable("triage", "ask-first");

    const projection = h.store.projection;
    expect(projection.definitionIdByName(PROJECT_ID, "triage")).toBe(definitionId);
    expect(projection.definitionIdByName(PROJECT_ID, "other")).toBeUndefined();
    const revisions = [firstVersion, firstVersion + 1].map((version) =>
      projection.revisionIdByVersion(definitionId, version),
    );
    expect(new Set(revisions).size).toBe(2);
    expect(projection.revision(revisions[1] ?? "")).toMatchObject({
      name: "triage",
      snapshot: { level: "ask-first" },
      principal: PERSON,
    });

    projection.forget({ definitionIds: [definitionId] });
    expect(projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
    expect(projection.revisionIdByVersion(definitionId, firstVersion)).toBeUndefined();
  });
});
