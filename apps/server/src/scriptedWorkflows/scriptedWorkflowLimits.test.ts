import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultShellSettings } from "@octant/domain";
import type { ShellSettings } from "@octant/contracts/shell";
import {
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
} from "@octant/contracts/scripted-workflows";
import type { ExtensionProcessPort } from "../extensions/extensionSupervisor";
import { ScriptedTestHarness } from "./scriptedTestScript.test-support";
import {
  describeScriptedWorkflow,
  ScriptedWorkflowActivations,
} from "./scriptedWorkflowActivations";
import { encodeScriptedWorkflowFrames } from "./scriptedWorkflowIpcFrames";
import { readScriptedWorkflowSettings } from "./scriptedWorkflowSettings";
import {
  ScriptedWorkflowWorkerLauncher,
  sharedTemporaryRoots,
} from "./scriptedWorkflowWorkerLauncher";
import { ManualTimers } from "./scriptedWorkflowWorker.test-support";

/*
 * What each setting does at its edge, each read through the same settings
 * reader the host's policy uses, so a change in Settings is the change the
 * run sees.
 */

const PERSON = { kind: "local-user" } as const;

/** The person's settings, as stored; a test changes a field the way Settings would. */
class StoredSettings {
  value: ShellSettings = { ...defaultShellSettings(), workflowsEnabled: true };
  readonly read = () => readScriptedWorkflowSettings(() => this.value);
  set(change: Partial<ShellSettings>): void {
    this.value = { ...this.value, ...change };
  }
}

const harnesses: ScriptedTestHarness[] = [];
const folders: string[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function newHarness(
  stored: StoredSettings,
  options: { readonly workers?: ConstructorParameters<typeof ScriptedTestHarness>[0] } = {},
): ScriptedTestHarness {
  const h = new ScriptedTestHarness({ ...options.workers, settings: stored.read });
  harnesses.push(h);
  return h;
}

describe("the active-run limit", () => {
  it("queues the next root run and admits it when one ends", async () => {
    const stored = new StoredSettings();
    stored.set({ workflowRunsActiveLimit: 1 });
    const h = newHarness(stored);
    const first = await h.start(h.enable("first"), "start-first");
    const second = await h.start(h.enable("second"), "start-second");

    expect(h.run(first).admitted).toBe(true);
    expect(h.run(second).admitted).toBe(false);

    h.driver.command({ kind: "cancel", runId: first, commandId: "cancel-1", principal: PERSON });
    for (let round = 0; round < 3 && h.run(first).ended === undefined; round += 1) {
      await h.settle(first);
    }
    await h.driver.idle();

    expect(h.run(first).ended?.payload.outcome).toBe("cancelled");
    expect(h.run(second).admitted).toBe(true);
  });
});

describe("the steps-per-run limit", () => {
  it("pauses the run as limit at the step after the last one allowed", async () => {
    const stored = new StoredSettings();
    stored.set({ workflowStepsPerRunLimit: 10 });
    const h = newHarness(stored);
    const runId = await h.start(h.enable());
    const script = h.script(runId);

    for (let step = 1; step <= 10; step += 1) script.step(`step-${step}`, step);
    await h.settle(runId);
    expect(h.run(runId).pause).toBeUndefined();

    script.step("step-11", 11);
    await h.settle(runId);

    expect(h.run(runId).pause?.payload).toMatchObject({ reason: "limit" });
    expect(h.run(runId).steps).toHaveLength(10);
  });
});

describe("the agent-turns-per-run limit", () => {
  it("counts every turn across the run tree and pauses the run as limit", async () => {
    const stored = new StoredSettings();
    stored.set({ workflowAgentTurnsPerRunLimit: 1 });
    const h = newHarness(stored);
    const runId = await h.start(h.enable());
    // A child run in the same tree already holds the one turn the limit allows.
    const root = h.run(runId).started;
    const childId = "7b000000-0000-4000-8000-0000000000c1";
    h.store.append(SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE, childId, 0, [
      {
        eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.runStarted,
        payload: {
          ...root,
          runId: childId,
          rootRunId: runId,
          parentRunId: runId,
          parentSeq: 1,
          parentAttempt: 1,
          ancestors: [runId],
          origin: "parent",
          by: { kind: "agent" },
          key: "child",
        },
      },
      {
        eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.stepRequested,
        payload: {
          runId: childId,
          seq: 1,
          attempt: 1,
          kind: "agent",
          form: "call",
          name: "triage",
          argsDigest: `sha256:${"0".repeat(64)}`,
          request: { brief: "Do the thing." },
        },
      },
      {
        eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.launchClaimed,
        payload: {
          runId: childId,
          seq: 1,
          attempt: 1,
          slot: "first",
          claim: 1,
          identity: {
            mode: "work",
            requestId: "7b000000-0000-4000-8000-0000000000c2",
            turnId: "7b000000-0000-4000-8000-0000000000c3",
          },
        },
      },
    ]);
    expect(h.store.readRun(childId)?.agentTurnsReserved).toBe(1);

    h.script(runId).agent("triage");
    await h.settle(runId);

    expect(h.run(runId).pause?.payload).toMatchObject({ reason: "limit" });
    expect(h.names(runId)).not.toContain("launch-claimed");
    expect(h.receiver.sends).toHaveLength(0);

    // Raising the setting is the change the run sees on its next claim.
    stored.set({ workflowAgentTurnsPerRunLimit: 2 });
    const paused = h.run(runId);
    expect(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "continue-1",
        principal: PERSON,
        pausedAt: paused.pause?.version ?? -1,
      }).status,
    ).toBe("done");
    await h.settle(runId);
    expect(h.names(runId)).toContain("launch-claimed");
  });
});

describe("the script-seconds limit", () => {
  /** A real launcher over a port whose workers say nothing but what a test writes. */
  function silentWorkers() {
    const directory = mkdtempSync(join(tmpdir(), "octant-workflow-limits-"));
    folders.push(directory);
    const entry = join(directory, "scriptedWorkflowWorker.mjs");
    writeFileSync(entry, "// A worker that is never run.\n");
    const outputs: PassThrough[] = [];
    const port: ExtensionProcessPort = {
      receipts: async () => [],
      start: async () => {
        const stdout = new PassThrough();
        outputs.push(stdout);
        let exit: (value: { code: number | null; signal: string | null }) => void = () => undefined;
        const wait = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
          exit = resolve;
        });
        return {
          pid: 1,
          ready: Promise.resolve(),
          wait,
          stop: async () => {
            exit({ code: 0, signal: null });
            stdout.end();
          },
          stdin: new Writable({ write: (_chunk, _encoding, done) => done() }),
          stdout,
          once: () => undefined,
        };
      },
    };
    const launcher = new ScriptedWorkflowWorkerLauncher({
      processPort: port,
      platform: "linux",
      runtime: { status: "resolved", path: "/runtime/node" },
      workerEntryPoint: entry,
      temporaryRoot: directory,
      protectedRoots: () => [],
      sharedTemporaryRoots: sharedTemporaryRoots(tmpdir()),
    });
    const ready = async (index: number) => {
      await vi.waitFor(() => expect(outputs[index]).toBeDefined());
      const framed = encodeScriptedWorkflowFrames({ type: "ready" });
      if (framed.status === "too-large") throw new Error("The ready frame is too large.");
      outputs[index]?.write(framed.lines.join(""));
      await new Promise((resolve) => setTimeout(resolve, 20));
    };
    return { launcher, ready, outputs };
  }

  it("stops a describe under way when the host stops, and launches no describe after it", async () => {
    const { launcher, ready, outputs } = silentWorkers();
    const launches = vi.spyOn(launcher, "launch");
    const host = new AbortController();
    const options = {
      launcher,
      scriptSeconds: () => 600,
      timers: new ManualTimers(),
      signal: host.signal,
    };

    const underWay = describeScriptedWorkflow(options, "workflow({})", "d1");
    await ready(0);
    host.abort();

    expect(await underWay).toEqual({
      status: "refused",
      reason: "runtime-unavailable",
      message: "The host stopped.",
    });
    expect(outputs[0]?.writableEnded).toBe(true);
    expect(await describeScriptedWorkflow(options, "workflow({})", "d2")).toEqual({
      status: "refused",
      reason: "runtime-unavailable",
      message: "The host stopped.",
    });
    expect(launches).toHaveBeenCalledTimes(1);
  });

  it("stops a describe as Invalid and a run as worker-failed", async () => {
    const stored = new StoredSettings();
    stored.set({ workflowScriptSeconds: 2 });
    const timers = new ManualTimers();
    const { launcher, ready } = silentWorkers();
    const scriptSeconds = () => stored.read().limits.scriptSeconds;

    const described = describeScriptedWorkflow(
      { launcher, scriptSeconds, timers },
      "workflow({})",
      "d1",
    );
    await ready(0);
    timers.advance(1_999);
    timers.advance(1);
    expect(await described).toEqual({
      status: "invalid",
      message: "The file ran past its 2 seconds.",
    });

    const h = newHarness(stored, {
      workers: {
        workers: (store) => {
          const workers = new ScriptedWorkflowActivations({
            launcher,
            store,
            scriptSeconds,
            timers,
          });
          return workers;
        },
      },
    });
    const runId = await h.start(h.enable());
    await ready(1);
    timers.advance(2_000);
    await h.settle(runId);

    expect(h.run(runId).pause?.payload).toMatchObject({
      reason: "worker-failed",
      message: "The script ran past its 2 seconds.",
    });
  });
});
