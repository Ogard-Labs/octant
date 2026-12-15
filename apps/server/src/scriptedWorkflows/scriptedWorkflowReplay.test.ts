import { afterEach, describe, expect, it } from "vitest";
import {
  scriptedWorkflowCommandsAdmitted,
  scriptedWorkflowThreadRef,
} from "@octant/domain/scripted-workflow-policy";
import type { ScriptedWorkflowActivationAnswer } from "./scriptedWorkflowRunDriver";
import {
  digestOfArgs,
  ScriptedTestHarness,
  type ScriptedTestScript,
} from "./scriptedTestScript.test-support";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";

const harnesses: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.close();
});

async function startRun(): Promise<{ h: ScriptedTestHarness; runId: string }> {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  const runId = await h.start(h.enable());
  return { h, runId };
}

/**
 * Journals steps in one activation, then ends it on an open `sleep` so a
 * second activation replays the whole prefix (a settling step alone keeps the
 * activation alive). The sleep is the prefix's last step.
 */
async function journalPrefix(
  h: ScriptedTestHarness,
  runId: string,
  build: (script: ScriptedTestScript) => void,
): Promise<void> {
  const script = h.script(runId);
  build(script);
  expect(script.sleep("nap", "1 second")).toMatchObject({ type: "open" });
  expect(script.idle()).toMatchObject({ type: "stop" });
  h.clock.advance(2000);
  await h.settle(runId);
}

function journalSteps(
  h: ScriptedTestHarness,
  runId: string,
  names: ReadonlyArray<string>,
): Promise<void> {
  return journalPrefix(h, runId, (script) => {
    for (const name of names) script.step(name, name);
  });
}

/** Replays the journaled steps up to the first mismatch, which the caller's `mutate` makes. */
async function expectDivergence(
  h: ScriptedTestHarness,
  runId: string,
  replay: (script: ScriptedTestScript) => unknown,
): Promise<void> {
  const before = h.names(runId);
  const sends = h.receiver.sends.length;
  const script = h.script(runId);
  expect(replay(script)).toMatchObject({ type: "diverged" });
  await h.settle(runId);
  const run = h.run(runId);
  expect(run.pause?.payload.reason).toBe("diverged");
  expect(scriptedWorkflowCommandsAdmitted(run, "none")).toEqual(["cancel"]);
  expect(h.names(runId).slice(0, before.length)).toEqual(before);
  expect(h.names(runId).slice(before.length)).toEqual(["paused"]);
  expect(h.receiver.sends).toHaveLength(sends);
}

describe("replay divergence", () => {
  it("pauses as diverged when a step is inserted before a journaled one", async () => {
    const { h, runId } = await startRun();
    await journalSteps(h, runId, ["a", "b"]);
    await expectDivergence(h, runId, (s) => {
      s.step("a", "a");
      return s.step("inserted", "x");
    });
  });

  it("pauses as diverged when a journaled step is removed", async () => {
    const { h, runId } = await startRun();
    await journalSteps(h, runId, ["a", "b", "c"]);
    await expectDivergence(h, runId, (s) => {
      s.step("a", "a");
      return s.step("c", "c");
    });
  });

  it("pauses as diverged when journaled steps are reordered", async () => {
    const { h, runId } = await startRun();
    await journalSteps(h, runId, ["a", "b"]);
    await expectDivergence(h, runId, (s) => s.step("b", "b"));
  });

  it("pauses as diverged when a step is renamed", async () => {
    const { h, runId } = await startRun();
    await journalSteps(h, runId, ["a", "b"]);
    await expectDivergence(h, runId, (s) => {
      s.step("a", "a");
      return s.step("renamed", "b");
    });
  });

  it("pauses as diverged when a step's arguments change", async () => {
    const { h, runId } = await startRun();
    await journalPrefix(h, runId, (s) => {
      s.step("a", "a", { limit: 1 });
    });
    await expectDivergence(h, runId, (s) => s.step("a", "a", { limit: 2 }));
  });

  it("pauses as diverged when a step continues a different thread ref", async () => {
    const { h, runId } = await startRun();
    await settleFirstAgent(h, runId);
    const ref = scriptedWorkflowThreadRef(runId, 1, 1);
    const second = h.script(runId);
    second.agent("first", { brief: "One." });
    h.receiver.plan({ reply: "Two." });
    second.agent("second", { brief: "Two.", thread: ref });
    await h.settle(runId);
    h.receiver.end(onlyTurn(h).requestId, { kind: "completed" });
    await h.settle(runId);
    const other = scriptedWorkflowThreadRef(runId, 2, 1);
    await expectDivergence(h, runId, (s) => {
      s.agent("first", { brief: "One." });
      return s.agent("second", { brief: "Two.", thread: other });
    });
  });

  it("pauses as diverged when a step's try form changes", async () => {
    const { h, runId } = await startRun();
    await journalSteps(h, runId, ["a"]);
    await expectDivergence(h, runId, (s) => s.step("a", "a", null, "try"));
  });

  it("pauses as diverged when the script finishes before replaying every journaled step", async () => {
    const { h, runId } = await startRun();
    await journalSteps(h, runId, ["a", "b"]);
    await expectDivergence(h, runId, (s) => {
      s.step("a", "a");
      return s.finish(null);
    });
  });
});

describe("replay", () => {
  it("nothing launches before divergence is found", async () => {
    const { h, runId } = await startRun();
    await journalSteps(h, runId, ["a"]);
    const journaled = h.names(runId);
    const script = h.script(runId);
    script.step("a", "a");
    expect(script.agent("changed", { brief: "Never." })).toMatchObject({ type: "diverged" });
    // The script's next call would be seq 3, past the journal's two steps.
    expect(script.agent("beyond", { brief: "Never." })).toMatchObject({ type: "ignored" });
    await h.settle(runId);
    expect(h.run(runId).steps.map((step) => step.name)).toEqual(["a", "nap"]);
    expect(h.names(runId)).toEqual([...journaled, "paused"]);
    expect(h.receiver.sends).toHaveLength(0);
  });

  it("a retried step replays its latest attempt", async () => {
    const { h, runId } = await startRun();
    const first = h.script(runId);
    first.call({ kind: "step", name: "flaky", args: null }, () => {
      throw new Error("boom");
    });
    await h.settle(runId);
    const paused = h.run(runId);
    expect(paused.pause?.payload.reason).toBe("step-failed");
    const outcome = h.driver.command({
      kind: "retry",
      runId,
      commandId: "retry-1",
      principal: { kind: "local-user" },
      pausedAt: paused.pause?.version ?? -1,
    });
    expect(outcome.status).toBe("done");
    await h.settle(runId);
    const replay = h.script(runId);
    const answer = replay.driver.call(runId, replay.activationId, {
      seq: 1,
      kind: "step",
      form: "call",
      name: "flaky",
      argsDigest: digestOfNull(),
    });
    expect(answer).toMatchObject({ type: "run-callback", seq: 1, attempt: 2 });
  });

  it("a ref never issued in a new call fails the run", async () => {
    const { h, runId } = await startRun();
    const script = h.script(runId);
    const answer = script.agent("stray", {
      brief: "Go.",
      thread: { octantWorkflowThread: `${runId}:9:1` },
    });
    expect(answer).toMatchObject({ type: "stop" });
    await h.settle(runId);
    const names = h.names(runId);
    expect(names.slice(-2)).toEqual(["cancel-requested", "run-ended"]);
    const run = h.run(runId);
    expect(run.cancel?.payload).toMatchObject({
      cause: "run-failed",
      failure: { kind: "foreign-ref" },
    });
    expect(run.ended?.payload.outcome).toBe("failed");
    expect(h.receiver.sends).toHaveLength(0);
  });

  it("an issued ref whose link was erased resolves to thread purged", async () => {
    const { h, runId } = await startRun();
    await settleFirstAgent(h, runId);
    h.store.projection.forget({ linkIds: [scriptedWorkflowThreadLinkId(runId, 1, 1)] });
    const second = h.script(runId);
    second.agent("first", { brief: "One." });
    const answer = second.agent("second", {
      brief: "Two.",
      thread: scriptedWorkflowThreadRef(runId, 1, 1),
    });
    expect(answer).toMatchObject({ type: "open", seq: 2 });
    await h.settle(runId);
    const run = h.run(runId);
    expect(run.cancel).toBeUndefined();
    expect(run.steps[1]?.attempts.at(-1)?.settled?.payload).toMatchObject({
      outcome: "failed",
      failure: "thread-purged",
    });
  });
});

describe("a worker message that arrives after the run stopped", () => {
  const causes = ["cancel", "cancel command", "disable", "switch-off"] as const;
  const messages = ["new step", "callback result", "script error"] as const;

  it("a worker message after a cancel, Disable or switch-off journals nothing", async () => {
    for (const cause of causes) {
      for (const message of messages) {
        const label = `${message} after ${cause}`;
        const h = new ScriptedTestHarness();
        harnesses.push(h);
        const definitionId = h.enable();
        const runId = await h.start(definitionId);
        const script = h.script(runId);
        const call = {
          seq: 1,
          kind: "step" as const,
          form: "call" as const,
          name: "late",
          argsDigest: digestOfArgs(null),
        };
        if (message === "callback result") {
          // The callback is running in the worker when the run stops.
          expect(script.driver.call(runId, script.activationId, call), label).toMatchObject({
            type: "new",
          });
          expect(script.driver.args(runId, script.activationId, 1, null), label).toMatchObject({
            type: "run-callback",
          });
        }

        switch (cause) {
          case "cancel":
            // The cancel is journaled by another writer, so this host's activation is still live
            // when the worker's message arrives: the host refuses the message itself.
            h.store.appendRun(h.run(runId), [
              { name: "cancel-requested", payload: { cause: "person", commandId: "cancel-1" } },
            ]);
            break;
          case "cancel command":
            // A person's Cancel also stops the activation, so the message is from a stale one.
            expect(
              h.driver.command({
                kind: "cancel",
                runId,
                commandId: "cancel-1",
                principal: { kind: "local-user" },
              }).status,
              label,
            ).toBe("done");
            break;
          case "disable":
            h.disable(definitionId);
            break;
          case "switch-off":
            h.policy.on = false;
            break;
        }
        const before = h.names(runId);

        const answer: ScriptedWorkflowActivationAnswer =
          message === "new step"
            ? script.step("late", 1)
            : message === "script error"
              ? script.driver.scriptError(runId, script.activationId, {
                  kind: "script-error",
                  message: "The script threw.",
                })
              : script.driver.callbackResult(runId, script.activationId, {
                  seq: 1,
                  outcome: "done",
                  value: 1,
                });
        expect(answer, label).toEqual({ type: cause === "cancel command" ? "ignored" : "stop" });
        expect(h.names(runId), label).toEqual(before);

        await h.settle(runId);
        const after = h.names(runId).slice(before.length);
        expect(after, label).not.toContain("step-requested");
        const settled = h.store.projection
          .runEvents(runId)
          .flatMap((event) => (event.name === "step-settled" ? [event.payload.outcome] : []));
        expect(settled, label).not.toContain("done");
        if (cause === "cancel" || cause === "cancel command") {
          expect(h.run(runId).ended?.payload.outcome, label).toBe("cancelled");
          expect(h.names(runId).at(-1), label).toBe("run-ended");
        } else {
          expect(after, label).toEqual([]);
          expect(h.run(runId).ended, label).toBeUndefined();
          expect(h.driver.overlay(h.run(runId)), label).toBe(
            cause === "disable" ? "revoked" : "suspended",
          );
        }
      }
    }
  });
});

/** Runs agent step 1 to done, leaving a fresh activation to replay it. */
async function settleFirstAgent(h: ScriptedTestHarness, runId: string): Promise<void> {
  const first = h.script(runId);
  h.receiver.plan({ reply: "One." });
  first.agent("first", { brief: "One." });
  await h.settle(runId);
  h.receiver.end(onlyTurn(h).requestId, { kind: "completed" });
  await h.settle(runId);
}

function onlyTurn(h: ScriptedTestHarness) {
  const turn = h.receiver.runningTurns()[0];
  if (turn === undefined) throw new Error("no running turn");
  return turn;
}

function digestOfNull(): string {
  return digestOfArgs(null);
}
