import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scriptedWorkflowCommandsAdmitted } from "@octant/domain/scripted-workflow-policy";
import { SCRIPTED_WORKFLOW_RETRY_DELAY_MS } from "@octant/domain/scripted-workflow-policy";
import { DIGEST, PROJECT_ID, ScriptedTestHarness, T0 } from "./scriptedTestScript.test-support";
import { describeScriptedWorkflow } from "./scriptedWorkflowActivations";
import { ScriptedWorkflowDefinitions } from "./scriptedWorkflowDefinitions";
import {
  followScriptedWorkflowSwitch,
  subscribeToSettingsReplaced,
} from "./scriptedWorkflowEngine";
import type { ScriptedWorkflowWorkerLaunch } from "./scriptedWorkflowWorkerLauncher";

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

/** The switch as the host follows it: a settings change that moves it runs the driver's recovery. */
function followSwitch(h: ScriptedTestHarness) {
  let settingsChanged: () => void = () => undefined;
  const failures: unknown[] = [];
  const stop = followScriptedWorkflowSwitch({
    subscribe: (listener) => {
      settingsChanged = listener;
      return () => undefined;
    },
    switchedOn: () => h.policy.on,
    changed: () => h.driver.recoverAll().then(() => h.driver.idle()),
    failed: (error) => failures.push(error),
  });
  /** The person changes the switch and the host sees the committed settings. */
  const flip = async (on: boolean) => {
    h.policy.on = on;
    settingsChanged();
    // The follower runs its changes one after another; wait for the last.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await h.driver.idle();
  };
  return { flip, failures, stop };
}

describe("switching Workflows on and off", () => {
  it("switching on admits a queued run and recovers", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    h.policy.on = false;
    const follower = followSwitch(h);
    const runId = await h.start(definitionId);

    expect(h.run(runId).admitted).toBe(false);
    expect(h.host.activations.started).toHaveLength(0);

    await follower.flip(true);

    expect(h.run(runId).admitted).toBe(true);
    expect(h.host.activations.started.map((started) => started.runId)).toEqual([runId]);
    expect(follower.failures).toEqual([]);
  });

  it("switching off stops a running worker", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    expect(h.host.activations.started).toHaveLength(1);
    const follower = followSwitch(h);

    await follower.flip(false);

    expect(h.host.activations.stopped.map((stopped) => stopped.runId)).toEqual([runId]);
    expect(h.driver.overlay(h.run(runId))).toBe("suspended");
    expect(follower.failures).toEqual([]);
  });

  it("a settings change that leaves the switch alone recovers nothing", async () => {
    const h = newHarness();
    await h.start(h.enable());
    const recover = vi.spyOn(h.driver, "recoverAll");
    let settingsChanged: () => void = () => undefined;
    followScriptedWorkflowSwitch({
      subscribe: (listener) => {
        settingsChanged = listener;
        return () => undefined;
      },
      switchedOn: () => h.policy.on,
      changed: () => h.driver.recoverAll(),
      failed: () => undefined,
    });

    settingsChanged();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(recover).not.toHaveBeenCalled();
  });

  it("listens only to committed settings changes", () => {
    const listeners: Array<(append: { events: ReadonlyArray<{ eventName: string }> }) => void> = [];
    const journal = {
      subscribeCommitted: (listener: (typeof listeners)[number]) => {
        listeners.push(listener);
        return () => undefined;
      },
    };
    const heard = vi.fn();
    // The journal's own listener type is wider than this fake's append.
    subscribeToSettingsReplaced(journal as never)(heard);

    listeners[0]?.({ events: [{ eventName: "work-turn.started" }] });
    expect(heard).not.toHaveBeenCalled();
    listeners[0]?.({ events: [{ eventName: "shell.settings-replaced" }] });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("an agent deadline still interrupts while off", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    h.script(runId).agent("triage", { brief: "Do the thing.", timeout: "10 minutes" });
    await h.settle(runId);
    expect(h.receiver.runningTurns()).toHaveLength(1);
    h.policy.on = false;

    h.clock.set(new Date(Date.parse(T0) + 11 * 60_000).toISOString());
    await h.settle(runId);
    h.clock.advance(SCRIPTED_WORKFLOW_RETRY_DELAY_MS);
    await h.settle(runId);

    expect(h.receiver.interrupted).toHaveLength(1);
    expect(h.names(runId)).toContain("turn-ended");
    expect(h.receiver.sends).toHaveLength(1);
  });
});

describe("describe, validate, Review and Enable while Workflows is off", () => {
  const SOURCE = 'export default workflow({ run: async (w) => { await w.agent("look"); } });\n';
  const CHOICES = {
    level: "auto",
    defaultModel: { providerInstanceId: "provider-test", model: "model-test" },
    models: {},
  } as const;
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function definitionsOver(
    h: ScriptedTestHarness,
    state: { on: boolean; platform: boolean; launch: ScriptedWorkflowWorkerLaunch },
  ) {
    const root = mkdtempSync(join(tmpdir(), "octant-workflow-switch-"));
    roots.push(root);
    mkdirSync(join(root, ".octant", "workflows"), { recursive: true });
    writeFileSync(join(root, ".octant", "workflows", "triage.ts"), SOURCE);
    const launch = vi.fn(async () => state.launch);
    let uuid = 0;
    const definitions = new ScriptedWorkflowDefinitions({
      store: h.store,
      ownership: h.host.ownership,
      projectRoot: () => root,
      // The engine's own describe, over a launcher that records each start.
      describe: (source, instanceId) =>
        describeScriptedWorkflow(
          { launcher: { launch }, scriptSeconds: () => 30 },
          source,
          instanceId,
        ),
      switchedOn: () => state.on,
      platformSupported: () => state.platform,
      facts: {
        hostId: () => "host-1",
        readProject: () => undefined,
        readProviderInstance: () => ({ enabled: true }),
        offeredModelIds: () => ["model-test"],
        readThread: () => undefined,
      },
      providerRefusesUnattended: () => false,
      uuid: () => `00000000-0000-4000-8000-${String((uuid += 1)).padStart(12, "0")}`,
    });
    return { definitions, launch };
  }

  const enableRequest = {
    projectId: PROJECT_ID,
    name: "triage",
    sourceDigest: DIGEST,
    declarationDigest: DIGEST,
    factsDigest: DIGEST,
    choices: CHOICES,
    commandId: "enable-1",
    principal: PERSON,
    admit: () => true,
  } as const;

  it("describe, validate, Review and Enable are refused while off and no worker starts", async () => {
    const h = newHarness();
    const refused: ScriptedWorkflowWorkerLaunch = {
      status: "refused",
      reason: "runtime-unavailable",
      message: "No runtime.",
    };
    const { definitions, launch } = definitionsOver(h, {
      on: false,
      platform: true,
      launch: refused,
    });

    const review = await definitions.review(PROJECT_ID, "triage", {
      principal: PERSON,
      choices: CHOICES,
    });
    expect(review).toMatchObject({
      status: "reviewed",
      declaration: { status: "unavailable", reason: "workflows-off" },
    });
    expect(await definitions.validate(enableRequest)).toMatchObject({
      status: "refused",
      reason: "workflows-off",
    });
    expect(await definitions.enable(enableRequest)).toMatchObject({
      status: "refused",
      reason: "workflows-off",
    });
    expect(launch).not.toHaveBeenCalled();
    expect(h.store.projection.definitionIdByName(PROJECT_ID, "triage")).toBeUndefined();
  });

  it("answers runtime-unavailable when no worker runtime exists and unsupported-platform on Windows", async () => {
    const h = newHarness();
    const refused: ScriptedWorkflowWorkerLaunch = {
      status: "refused",
      reason: "runtime-unavailable",
      message: "No runtime.",
    };
    const state = { on: true, platform: true, launch: refused };
    const { definitions, launch } = definitionsOver(h, state);

    expect(await definitions.enable(enableRequest)).toMatchObject({
      status: "refused",
      reason: "runtime-unavailable",
    });
    expect(await definitions.validate(enableRequest)).toMatchObject({
      status: "refused",
      reason: "runtime-unavailable",
    });
    expect(launch).toHaveBeenCalled();

    launch.mockClear();
    state.platform = false;
    expect(await definitions.enable(enableRequest)).toMatchObject({
      status: "refused",
      reason: "unsupported-platform",
    });
    expect(await definitions.validate(enableRequest)).toMatchObject({
      status: "refused",
      reason: "unsupported-platform",
    });
    expect(launch).not.toHaveBeenCalled();
  });
});
