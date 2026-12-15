import { afterEach, describe, expect, it } from "vitest";
import { scriptedWorkflowCommandsAdmitted } from "@octant/domain/scripted-workflow-policy";
import { DIGEST, ScriptedTestHarness } from "./scriptedTestScript.test-support";

/*
 * What a run takes while Workflows is switched off: Cancel and the commands
 * that answer its pause journal, and nothing else starts.
 */

const harnesses: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.close();
});

const PERSON = { kind: "local-user" } as const;

function newHarness(): ScriptedTestHarness {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  return h;
}

/** A started run with one failed step, paused as step-failed. */
async function failedStep(h: ScriptedTestHarness, name: string) {
  const definitionId = h.enable(name);
  const runId = await h.start(definitionId, `start-${name}`);
  h.script(runId).call({ kind: "step", name: "flaky", args: null }, () => {
    throw new Error("boom");
  });
  await h.settle(runId);
  expect(h.run(runId).pause?.payload.reason).toBe("step-failed");
  return { definitionId, runId };
}

describe("a run while Workflows is off", () => {
  it("Disable, Cancel and the pause commands journal while off", async () => {
    const h = newHarness();
    const retried = await failedStep(h, "retried");
    const cancelled = await failedStep(h, "cancelled");
    const disabled = await failedStep(h, "disabled");
    h.policy.on = false;

    // Retry answers the pause.
    const retry = h.run(retried.runId);
    expect(h.driver.overlay(retry)).toBe("suspended");
    expect(scriptedWorkflowCommandsAdmitted(retry, "suspended")).toEqual(["retry", "cancel"]);
    expect(
      h.driver.command({
        kind: "retry",
        runId: retried.runId,
        commandId: "retry-1",
        principal: PERSON,
        pausedAt: retry.pause?.version ?? -1,
      }).status,
    ).toBe("done");
    expect(h.names(retried.runId)).toContain("attempt-authorized");

    // Cancel ends the run.
    expect(
      h.driver.command({
        kind: "cancel",
        runId: cancelled.runId,
        commandId: "cancel-1",
        principal: PERSON,
      }).status,
    ).toBe("done");
    await h.settle(cancelled.runId);
    expect(h.run(cancelled.runId).ended?.payload.outcome).toBe("cancelled");

    // Disable journals, and the run is then revoked and takes Reauthorize.
    h.disable(disabled.definitionId);
    expect(h.store.projection.definition(disabled.definitionId)?.active).toBe(false);
    expect(h.driver.overlay(h.run(disabled.runId))).toBe("revoked");
    expect(
      h.driver.command({
        kind: "reauthorize",
        runId: disabled.runId,
        commandId: "reauthorize-1",
        principal: PERSON,
        revisionId: String(h.run(disabled.runId).started.revisionId),
        factsDigest: DIGEST,
      }).status,
    ).toBe("done");
    expect(h.names(disabled.runId)).toContain("reauthorized");
  });

  it("answers a pause underneath with Continue and Reauthorize, and starts nothing until it is on again", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    const runId = await h.start(definitionId);
    h.policy.facts = "authority";
    h.script(runId).agent("triage");
    await h.settle(runId);
    h.policy.facts = "hold";
    expect(h.run(runId).pause?.payload.reason).toBe("authority-changed");
    h.policy.on = false;

    const paused = h.run(runId);
    expect(scriptedWorkflowCommandsAdmitted(paused, "suspended")).toEqual([
      "continue",
      "reauthorize",
      "cancel",
    ]);
    const outcome = h.driver.command({
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-1",
      principal: PERSON,
      pausedAt: paused.pause?.version ?? -1,
      revisionId: String(paused.started.revisionId),
      factsDigest: DIGEST,
    });
    expect(outcome.status).toBe("done");
    await h.settle(runId);

    expect(h.names(runId)).toContain("reauthorized");
    expect(h.run(runId).pause).toBeUndefined();
    expect(h.driver.overlay(h.run(runId))).toBe("suspended");
    expect(h.receiver.sends).toHaveLength(0);
  });
});
