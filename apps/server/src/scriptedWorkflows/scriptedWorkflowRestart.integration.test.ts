import { afterEach, describe, expect, it } from "vitest";
import type { UtcTimestamp } from "@octant/contracts";
import type { ScriptedWorkflowRunEvent } from "@octant/contracts/scripted-workflows";
import {
  scriptedWorkflowThreadRef,
  type ScriptedWorkflowFoldedClaim,
} from "@octant/domain/scripted-workflow-policy";
import {
  DIGEST,
  Gate,
  ScriptedTestHarness,
  T0,
  digestOfArgs,
  type FakeTurn,
  type ScriptedTestScript,
} from "./scriptedTestScript.test-support";
import { scriptedWorkflowChildRunId } from "./scriptedWorkflowChildRun";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const RETRY_DELAY = 30 * SECOND;
const BRIEF = { brief: "Do the thing." };
const SIGNAL_WAIT = { signal: true, timeout: "10 minutes" };
const QUESTION = {
  title: "Open a pull request?",
  choices: ["Open", "Hold"],
  timeout: "10 minutes",
};

const harnesses: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.close();
});

function harness(): ScriptedTestHarness {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  return h;
}

function stamp(afterT0: number): UtcTimestamp {
  return new Date(Date.parse(T0) + afterT0).toISOString() as UtcTimestamp;
}

/** A send that never answers (a crash) has no promise to await: poll for its visible effect instead. */
async function waitUntil(condition: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Lets the in-process recovery that follows a journaled effect finish before the test crashes the host. */
async function quiet(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 15));
}

function eventsNamed<N extends ScriptedWorkflowRunEvent["name"]>(
  h: ScriptedTestHarness,
  runId: string,
  name: N,
): Array<Extract<ScriptedWorkflowRunEvent, { readonly name: N }>> {
  return h.store.projection
    .runEvents(runId)
    .filter(
      (event): event is Extract<ScriptedWorkflowRunEvent, { readonly name: N }> =>
        event.name === name,
    );
}

function claimsOf(h: ScriptedTestHarness, runId: string): ScriptedWorkflowFoldedClaim[] {
  return h.run(runId).steps.flatMap((step) => step.attempts.flatMap((attempt) => attempt.claims));
}

function claimKey(runId: string, claim = 1, slot = "first", attempt = 1): string {
  return `${runId}:1:${attempt}:${slot}:${claim}`;
}

function claimRef(runId: string, claim = 1, slot = "first", attempt = 1) {
  return { runId, seq: 1, attempt, slot, claim };
}

function journalOf(h: ScriptedTestHarness, ...runIds: string[]): Record<string, string[]> {
  return Object.fromEntries(
    runIds.map((runId) => [
      runId,
      h.store.projection.runEvents(runId).map((event) => `${event.version}:${event.name}`),
    ]),
  );
}

function firstTurn(h: ScriptedTestHarness): FakeTurn | undefined {
  return [...h.receiver.turns.values()][0];
}

async function startRun(h: ScriptedTestHarness) {
  const definitionId = h.enable();
  const runId = await h.start(definitionId);
  return { definitionId, runId, script: h.script(runId) };
}

/** A run whose one agent step has an accepted turn that is still running. */
async function runningAgent(h: ScriptedTestHarness, options: Record<string, unknown> = BRIEF) {
  const started = await startRun(h);
  h.receiver.plan({ reply: "All good." });
  started.script.agent("triage", options);
  await h.settle(started.runId);
  const turn = h.receiver.runningTurns()[0];
  if (turn === undefined) throw new Error("the agent step has no running turn");
  return { ...started, requestId: turn.requestId };
}

/** A run whose agent step finished and whose thread wait on that thread is open, due in 10 minutes. */
async function openThreadWait(h: ScriptedTestHarness) {
  const { runId, script } = await startRun(h);
  h.receiver.plan({ endsWith: { kind: "completed" } });
  script.agent("triage", BRIEF);
  await h.settle(runId);
  const threadId = h.store.projection.link(
    scriptedWorkflowThreadLinkId(runId, 1, 1),
  )?.workflowLinkedThreadId;
  if (threadId === undefined) throw new Error("the agent step has no thread");
  const replay = h.script(runId);
  replay.agent("triage", BRIEF);
  replay.wait("watch", {
    thread: scriptedWorkflowThreadRef(runId, 1, 1),
    until: "turn-finished",
    timeout: "10 minutes",
  });
  await h.settle(runId);
  return { runId, threadId };
}

/** A run that has called `w.start`, with the host switched off so nothing claims the child yet. */
async function startedChild(h: ScriptedTestHarness, options: { readonly claimed: boolean }) {
  const parentDef = h.enable("parent", "auto");
  h.enable("kid", "auto");
  const runId = await h.start(parentDef, "start-parent");
  h.script(runId).start("run-kid", "kid", { x: 1 });
  // Switched off in the same tick the step is journaled, before its claim runs.
  if (!options.claimed) h.policy.on = false;
  await h.driver.idle();
  return { runId, childId: scriptedWorkflowChildRunId(runId, 1, 1) };
}

/** A host crash and restart, then host start's recovery. */
async function crashAndRecover(h: ScriptedTestHarness): Promise<void> {
  h.restart();
  await h.driver.recoverAll();
  await h.driver.idle();
}

/** The 30-second timer the driver arms: time passes, then the run is recovered again. */
async function afterDelay(h: ScriptedTestHarness, runId: string, ms = RETRY_DELAY): Promise<void> {
  h.clock.advance(ms);
  await h.driver.recover(runId);
  await h.driver.idle();
}

function appendTurnEnd(
  h: ScriptedTestHarness,
  runId: string,
  outcome: "completed" | "failed" | "cut-off",
): void {
  h.store.appendRun(h.run(runId), [
    {
      name: "turn-ended",
      payload: {
        seq: 1,
        attempt: 1,
        slot: "first",
        claim: 1,
        outcome,
        endedAt: h.clock.now() as UtcTimestamp,
      },
    },
  ]);
}

/**
 * The agent step's first attempt has a claim whose turn the receiver recorded
 * but the run never learned of; the host restarts, a pause is journaled and the
 * person retries, all before the first recovery reads the old claim.
 */
async function supersedeClaimWithoutEvidence(h: ScriptedTestHarness) {
  const { runId, script } = await startRun(h);
  h.receiver.plan({ crash: "after-record" });
  script.agent("triage", BRIEF);
  await waitUntil(() => h.receiver.sends.length === 1, "the send");
  await quiet();
  h.restart();
  h.store.appendRun(h.run(runId), [
    {
      name: "paused",
      payload: {
        reason: "turn-refused",
        seq: 1,
        attempt: 1,
        slot: "first",
        message: "The turn was refused.",
      },
    },
  ]);
  const pause = h.run(runId).pause;
  if (pause === undefined) throw new Error("the run is not paused");
  const outcome = h.driver.command({
    kind: "retry",
    runId,
    commandId: "retry-1",
    principal: { kind: "local-user" },
    pausedAt: pause.version,
  });
  expect(outcome).toMatchObject({ status: "done" });
  const oldTurn = firstTurn(h);
  if (oldTurn === undefined) throw new Error("the receiver recorded no turn");
  return { runId, oldKey: claimKey(runId), oldRequestId: oldTurn.requestId };
}

// ---------------------------------------------------------------------------
// Part 1: one test per row of the recovery table

interface Ctx {
  readonly runId: string;
  readonly otherRunId?: string;
  readonly requestId?: string;
  /** The Work thread a thread wait watches. */
  readonly threadId?: string;
  /** The run's journal when the host crashed, for rows that must append nothing. */
  readonly names?: ReadonlyArray<string>;
}

interface RestartRow {
  readonly state: string;
  readonly action: string;
  readonly drive: (h: ScriptedTestHarness) => Promise<Ctx>;
  /** The first recovery; the default is a crash and host start. */
  readonly recover?: (h: ScriptedTestHarness, ctx: Ctx) => Promise<void>;
  readonly expectRecovered: (h: ScriptedTestHarness, ctx: Ctx) => void | Promise<void>;
}

function refusalRow(
  answer: "spend-refused" | "other-refusal",
  reason: string,
  message: string,
): RestartRow {
  return {
    state: `was refused by its receiver as ${answer}`,
    action: `leaving the ${reason} pause to a person's command`,
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      h.receiver.plan({ refuse: { answer, message } });
      script.agent("triage", BRIEF);
      await h.settle(runId);
      return { runId, names: h.names(runId) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect(h.run(ctx.runId).pause?.payload).toMatchObject({ reason, message });
      expect(eventsNamed(h, ctx.runId, "launch-unsent")[0]?.payload).toMatchObject({
        proof: "answer",
      });
      expect(h.receiver.sends).toHaveLength(1);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({ status: "paused", waiting: [] });
    },
  };
}

function settlementRow(
  outcome: "completed" | "failed" | "cut-off",
  action: string,
  expectSettled: (h: ScriptedTestHarness, runId: string) => void,
): RestartRow {
  return {
    state: `has every claim's end recorded after a ${outcome} turn`,
    action,
    drive: async (h) => {
      const { runId, requestId } = await runningAgent(h);
      h.receiver.end(requestId, { kind: "completed" });
      appendTurnEnd(h, runId, outcome);
      return { runId };
    },
    expectRecovered: (h, ctx) => expectSettled(h, ctx.runId),
  };
}

const usageLimitedRun = async (h: ScriptedTestHarness): Promise<Ctx> => {
  h.policy.resumeAtReset = true;
  const { runId, requestId } = await runningAgent(h);
  const end = { kind: "usage-limited" as const, resetAt: stamp(HOUR), resetValid: true };
  h.receiver.end(requestId, end);
  await h.settle(runId);
  return { runId, names: h.names(runId) };
};

const ROWS: ReadonlyArray<RestartRow> = [
  {
    state: "was started but not admitted",
    action: "keeping it queued behind the active run in start order",
    drive: async (h) => {
      const definitionId = h.enable();
      const first = await h.start(definitionId, "start-1");
      const second = await h.start(definitionId, "start-2");
      return { runId: second, otherRunId: first, names: h.names(second) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(["run-started"]);
      expect(h.names(ctx.otherRunId ?? "")).toEqual(["run-started", "run-admitted"]);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({
        status: "queued",
        waiting: ["admission"],
      });
    },
  },
  {
    state: "ended while an accepted turn still runs",
    action: "interrupting the turn by its identity and recording its end",
    drive: async (h) => {
      const { runId } = await runningAgent(h);
      h.store.appendRun(h.run(runId), [{ name: "run-ended", payload: { outcome: "cancelled" } }]);
      return { runId };
    },
    recover: async (h, ctx) => {
      await crashAndRecover(h);
      await afterDelay(h, ctx.runId);
    },
    expectRecovered: (h, ctx) => {
      expect(h.receiver.interrupted).toEqual([claimKey(ctx.runId)]);
      expect(h.receiver.runningTurns()).toHaveLength(0);
      expect(h.names(ctx.runId).at(-1)).toBe("turn-ended");
      expect(claimsOf(h, ctx.runId)[0]?.ended?.payload.outcome).toBe("stopped");
      expect(h.run(ctx.runId).ended?.payload.outcome).toBe("cancelled");
      expect(h.receiver.holds.size).toBe(0);
    },
  },
  {
    state: "has a cancel requested with its turn still running",
    action: "finishing the cancel once the turn's end is recorded",
    drive: async (h) => {
      const { runId } = await runningAgent(h);
      h.store.appendRun(h.run(runId), [{ name: "cancel-requested", payload: { cause: "person" } }]);
      return { runId };
    },
    recover: async (h, ctx) => {
      await crashAndRecover(h);
      await afterDelay(h, ctx.runId);
    },
    expectRecovered: (h, ctx) => {
      expect(h.receiver.interrupted).toEqual([claimKey(ctx.runId)]);
      expect(h.names(ctx.runId).slice(-3)).toEqual(["turn-ended", "step-settled", "run-ended"]);
      expect(h.run(ctx.runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("cancelled");
      expect(h.run(ctx.runId).ended?.payload.outcome).toBe("cancelled");
    },
  },
  ...(["revoked", "suspended"] as const).map(
    (overlay): RestartRow => ({
      state: `is ${overlay} with an accepted turn that has ended`,
      action:
        "recording the turn's end and settlement while claiming nothing and starting no activation",
      drive: async (h) => {
        const { definitionId, runId, requestId } = await runningAgent(h);
        h.receiver.end(requestId, { kind: "completed" });
        if (overlay === "revoked") h.disable(definitionId);
        else h.policy.on = false;
        return { runId };
      },
      expectRecovered: (h, ctx) => {
        expect(h.names(ctx.runId).slice(-2)).toEqual(["turn-ended", "step-settled"]);
        expect(h.run(ctx.runId).steps[0]?.attempts[0]?.settled?.payload).toMatchObject({
          outcome: "done",
          reply: "All good.",
        });
        expect(claimsOf(h, ctx.runId)).toHaveLength(1);
        expect(h.host.activations.started).toEqual([]);
        expect(h.driver.overlay(h.run(ctx.runId))).toBe(overlay);
      },
    }),
  ),
  {
    state: "is paused at a failed step",
    action: "doing nothing until a person's command",
    drive: async (h) => {
      const { runId, requestId } = await runningAgent(h);
      h.receiver.end(requestId, { kind: "failed" });
      await h.settle(runId);
      return { runId, names: h.names(runId) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect(h.run(ctx.runId).pause?.payload.reason).toBe("step-failed");
      expect(h.host.activations.started).toEqual([]);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({ status: "paused", waiting: [] });
    },
  },
  {
    state: "is paused with a scheduled continue that is not due",
    action: "arming the continue's timer",
    drive: usageLimitedRun,
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      const scheduled = h.run(ctx.runId).pause?.scheduled;
      expect(scheduled?.at).toBe(stamp(HOUR));
      expect(await h.driver.recover(ctx.runId)).toMatchObject({
        waiting: ["timer"],
        wakeAt: stamp(HOUR),
      });
      expect(h.receiver.sends).toHaveLength(1);
    },
  },
  {
    state: "has a scheduled continue that is due",
    action: "appending a usage-reset continue and claiming the continuation",
    drive: usageLimitedRun,
    recover: async (h) => {
      h.restart();
      h.clock.advance(HOUR + SECOND);
      await h.driver.recoverAll();
      await h.driver.idle();
    },
    expectRecovered: (h, ctx) => {
      const continued = eventsNamed(h, ctx.runId, "continued");
      expect(continued).toHaveLength(1);
      expect(continued[0]?.payload).toMatchObject({
        cause: "usage-reset",
        action: "continuation-turn",
        slot: "continuation-1",
      });
      expect(claimsOf(h, ctx.runId).map((claim) => claim.slot)).toEqual([
        "first",
        "continuation-1",
      ]);
      expect(claimsOf(h, ctx.runId)[1]?.accepted).toBeDefined();
      expect(h.receiver.sends).toHaveLength(2);
    },
  },
  {
    state: "is admitted with no open step",
    action: "starting an activation",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.step("first", 1);
      await h.driver.idle();
      return { runId, names: h.names(runId) };
    },
    expectRecovered: (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect(h.host.activations.current(ctx.runId)).toBeDefined();
    },
  },
  {
    state: "has an open step",
    action: "starting an activation that is answered with the step's callback",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      const call = {
        seq: 1,
        kind: "step" as const,
        form: "call" as const,
        name: "first",
        argsDigest: digestOfArgs(null),
      };
      expect(script.driver.call(runId, script.activationId, call)).toMatchObject({ type: "new" });
      expect(script.driver.args(runId, script.activationId, 1, null)).toMatchObject({
        type: "run-callback",
      });
      return { runId, names: h.names(runId) };
    },
    expectRecovered: (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      const replay: ScriptedTestScript = h.script(ctx.runId);
      const call = {
        seq: 1,
        kind: "step" as const,
        form: "call" as const,
        name: "first",
        argsDigest: digestOfArgs(null),
      };
      expect(replay.driver.call(ctx.runId, replay.activationId, call)).toEqual({
        type: "run-callback",
        seq: 1,
        attempt: 1,
      });
    },
  },
  {
    state: "has a sleep that is not due",
    action: "arming the sleep's timer",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.sleep("nap", "5 minutes");
      await h.driver.idle();
      return { runId, names: h.names(runId) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({
        waiting: ["timer"],
        wakeAt: stamp(5 * MINUTE),
      });
    },
  },
  {
    state: "has an open question that is not due",
    action: "listing it again with a timer just past its deadline",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.ask("ship", QUESTION);
      await h.driver.idle();
      return { runId, names: h.names(runId) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({
        waiting: ["timer"],
        wakeAt: stamp(10 * MINUTE + 1),
      });
    },
  },
  {
    state: "has an open question with no deadline",
    action: "leaving it for the person's answer",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.ask("ship", { title: "Ship it?", choices: ["Open"] });
      await h.driver.idle();
      return { runId, names: h.names(runId) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({ waiting: ["answer"] });
    },
  },
  {
    state: "has an open question past its deadline",
    action: "settling it timed out by the deadline and starting an activation",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.ask("ship", QUESTION);
      await h.driver.idle();
      return { runId };
    },
    recover: async (h) => {
      h.restart();
      h.clock.advance(10 * MINUTE + 1);
      await h.driver.recoverAll();
      await h.driver.idle();
    },
    expectRecovered: (h, ctx) => {
      expect(h.names(ctx.runId).at(-1)).toBe("step-settled");
      expect(eventsNamed(h, ctx.runId, "step-settled")).toHaveLength(1);
      expect(eventsNamed(h, ctx.runId, "step-settled")[0]?.payload).toMatchObject({
        outcome: "timed-out",
        closedBy: "deadline",
      });
      expect(h.run(ctx.runId).pause).toBeUndefined();
      expect(h.host.activations.current(ctx.runId)).toBeDefined();
    },
  },
  {
    state: "has a question answered at its deadline",
    action: "continuing from the answer, as the first recovery did",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.ask("ship", QUESTION);
      await h.driver.idle();
      h.clock.advance(10 * MINUTE);
      const requestId = `scripted-workflow-question:${runId}:1:1`;
      expect(
        h.driver.command({
          kind: "answer",
          runId,
          requestId,
          attempt: 1,
          choice: "Open",
          commandId: "answer-1",
          principal: { kind: "local-user" },
        }).status,
      ).toBe("done");
      await h.driver.idle();
      return { runId };
    },
    expectRecovered: (h, ctx) => {
      expect(eventsNamed(h, ctx.runId, "step-settled")).toHaveLength(1);
      expect(eventsNamed(h, ctx.runId, "step-settled")[0]?.payload).toMatchObject({
        outcome: "done",
        closedBy: "answer",
      });
      expect(h.host.activations.current(ctx.runId)).toBeDefined();
    },
  },
  {
    state: "has an open signal wait that is not due",
    action: "arming its timer just past its deadline and leaving it to a signal",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.wait("go", SIGNAL_WAIT);
      await h.driver.idle();
      return { runId, names: h.names(runId) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({
        waiting: ["timer"],
        wakeAt: stamp(10 * MINUTE + 1),
      });
    },
  },
  {
    state: "has an open signal wait with no deadline",
    action: "leaving it for a signal",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.wait("go", { signal: true });
      await h.driver.idle();
      return { runId, names: h.names(runId) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({ waiting: ["signal"] });
    },
  },
  {
    state: "has an open signal wait past its deadline",
    action: "settling it timed out and starting an activation",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.wait("go", SIGNAL_WAIT);
      await h.driver.idle();
      return { runId };
    },
    recover: async (h) => {
      h.restart();
      h.clock.advance(10 * MINUTE + 1);
      await h.driver.recoverAll();
      await h.driver.idle();
    },
    expectRecovered: (h, ctx) => {
      expect(eventsNamed(h, ctx.runId, "step-settled")).toHaveLength(1);
      expect(eventsNamed(h, ctx.runId, "step-settled")[0]?.payload).toMatchObject({
        outcome: "timed-out",
      });
      expect(h.run(ctx.runId).pause).toBeUndefined();
      expect(h.host.activations.current(ctx.runId)).toBeDefined();
    },
  },
  {
    state: "has a signal delivered at its wait's deadline",
    action: "continuing from the signal, as the first recovery did",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.wait("go", SIGNAL_WAIT);
      await h.driver.idle();
      h.clock.advance(10 * MINUTE);
      expect(
        h.driver.signal({
          runId,
          waitId: "1:1",
          signalId: "sig-1",
          value: { go: true },
          principal: { kind: "local-user" },
        }).status,
      ).toBe("done");
      await h.driver.idle();
      return { runId };
    },
    expectRecovered: (h, ctx) => {
      expect(eventsNamed(h, ctx.runId, "step-settled")).toHaveLength(1);
      expect(eventsNamed(h, ctx.runId, "step-settled")[0]?.payload).toMatchObject({
        outcome: "done",
        signal: { signalId: "sig-1", waitId: "1:1" },
      });
      expect(h.host.activations.current(ctx.runId)).toBeDefined();
    },
  },
  {
    state: "has an open thread wait that is not due",
    action: "reading the thread again and watching it with a timer just past its deadline",
    drive: async (h) => {
      const { runId } = await openThreadWait(h);
      return { runId, names: h.names(runId) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({
        waiting: ["thread", "timer"],
        wakeAt: stamp(10 * MINUTE + 1),
      });
    },
  },
  {
    state: "has an open thread wait whose thread finished a turn while the host was down",
    action: "settling it done at the finish's own time",
    drive: async (h) => {
      const { runId, threadId } = await openThreadWait(h);
      return { runId, threadId };
    },
    recover: async (h, ctx) => {
      h.restart();
      h.clock.advance(5 * MINUTE);
      h.receiver.threadFacts.set(String(ctx.threadId), {
        kind: "present",
        done: false,
        latestCompletedTurn: { turnId: "turn-while-down", completedAt: stamp(3 * MINUTE) },
      });
      await h.driver.recoverAll();
      await h.driver.idle();
    },
    expectRecovered: (h, ctx) => {
      expect(
        eventsNamed(h, ctx.runId, "step-settled").find((event) => event.payload.seq === 2)?.payload,
      ).toMatchObject({ outcome: "done", finishedAt: stamp(3 * MINUTE) });
    },
  },
  {
    state: "has an open thread wait past its deadline and a thread that never finished",
    action: "settling it timed out",
    drive: async (h) => {
      const { runId } = await openThreadWait(h);
      return { runId };
    },
    recover: async (h) => {
      h.restart();
      h.clock.advance(10 * MINUTE + 1);
      await h.driver.recoverAll();
      await h.driver.idle();
    },
    expectRecovered: (h, ctx) => {
      expect(
        eventsNamed(h, ctx.runId, "step-settled").find((event) => event.payload.seq === 2)?.payload,
      ).toMatchObject({ outcome: "timed-out" });
      expect(h.run(ctx.runId).pause).toBeUndefined();
    },
  },
  {
    state: "has a sleep that is due",
    action: "settling it done with null and starting an activation",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      script.sleep("nap", "5 minutes");
      await h.driver.idle();
      return { runId };
    },
    recover: async (h) => {
      h.restart();
      h.clock.advance(5 * MINUTE);
      await h.driver.recoverAll();
      await h.driver.idle();
    },
    expectRecovered: (h, ctx) => {
      expect(h.names(ctx.runId).at(-1)).toBe("step-settled");
      expect(eventsNamed(h, ctx.runId, "step-settled")).toHaveLength(1);
      expect(eventsNamed(h, ctx.runId, "step-settled")[0]?.payload).toMatchObject({
        outcome: "done",
        value: null,
      });
      expect(h.host.activations.current(ctx.runId)).toBeDefined();
    },
  },
  {
    state: "has a start step requested and no claim",
    action: "claiming the child with its start and admission in one transaction",
    drive: async (h) => {
      const { runId, childId } = await startedChild(h, { claimed: false });
      expect(h.names(runId).at(-1)).toBe("step-requested");
      return { runId, otherRunId: childId };
    },
    recover: async (h) => {
      h.restart();
      h.policy.on = true;
      await h.driver.recoverAll();
      await h.driver.idle();
    },
    expectRecovered: (h, ctx) => {
      const claims = claimsOf(h, ctx.runId);
      expect(claims.map((claim) => [claim.slot, claim.claim])).toEqual([["first", 1]]);
      expect(claims[0]?.identity).toEqual({ mode: "child", childRunId: ctx.otherRunId });
      expect(h.names(ctx.otherRunId ?? "").slice(0, 2)).toEqual(["run-started", "run-admitted"]);
      expect(h.host.activations.current(ctx.otherRunId ?? "")).toBeDefined();
      expect(h.receiver.sends).toHaveLength(0);
    },
  },
  {
    state: "has a start step whose child was claimed",
    action: "driving that child and never claiming another",
    drive: async (h) => {
      const { runId, childId } = await startedChild(h, { claimed: true });
      expect(h.names(runId).at(-1)).toBe("launch-claimed");
      return { runId, otherRunId: childId };
    },
    expectRecovered: async (h, ctx) => {
      const claims = claimsOf(h, ctx.runId);
      expect(claims).toHaveLength(1);
      expect(claims[0]?.identity).toEqual({ mode: "child", childRunId: ctx.otherRunId });
      expect(h.store.projection.runIds()).toHaveLength(2);
      expect(h.host.activations.current(ctx.otherRunId ?? "")).toBeDefined();
      expect(await h.driver.recover(ctx.runId)).toMatchObject({ waiting: ["child"] });
    },
  },
  {
    state: "has an agent step requested and no claim in the due slot",
    action: "claiming the slot and sending the turn",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      // Switched off in the same tick the step is journaled, before its claim runs.
      script.agent("triage", BRIEF);
      h.policy.on = false;
      await h.driver.idle();
      expect(h.names(runId).at(-1)).toBe("step-requested");
      return { runId };
    },
    recover: async (h) => {
      h.restart();
      h.policy.on = true;
      await h.driver.recoverAll();
      await h.driver.idle();
    },
    expectRecovered: (h, ctx) => {
      const claims = claimsOf(h, ctx.runId);
      expect(claims.map((claim) => [claim.slot, claim.claim])).toEqual([["first", 1]]);
      expect(claims[0]?.accepted).toBeDefined();
      expect(h.receiver.sends).toHaveLength(1);
    },
  },
  {
    state: "has a claim with no evidence and no turn at the receiver",
    action: "recording the claim unsent and claiming the slot again",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      h.receiver.plan({ crash: "before-record" });
      script.agent("triage", BRIEF);
      await waitUntil(() => h.receiver.sends.length === 1, "the send");
      await quiet();
      return { runId };
    },
    expectRecovered: (h, ctx) => {
      const claims = claimsOf(h, ctx.runId);
      expect(claims.map((claim) => [claim.slot, claim.claim])).toEqual([
        ["first", 1],
        ["first", 2],
      ]);
      expect(claims[0]?.unsent).toMatchObject({ proof: "absent", reason: "unknown" });
      expect(claims[1]?.accepted).toBeDefined();
      expect(h.receiver.sends).toHaveLength(2);
    },
  },
  {
    state: "has a claim with no evidence whose turn the receiver recorded",
    action: "recording its acceptance without sending again",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      h.receiver.plan({ crash: "after-record" });
      script.agent("triage", BRIEF);
      await waitUntil(() => h.receiver.sends.length === 1, "the send");
      await quiet();
      return { runId };
    },
    expectRecovered: async (h, ctx) => {
      expect(claimsOf(h, ctx.runId)).toHaveLength(1);
      expect(claimsOf(h, ctx.runId)[0]?.accepted).toBeDefined();
      expect(h.receiver.sends).toHaveLength(1);
      expect([...h.receiver.holds.values()]).toEqual([claimKey(ctx.runId)]);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({ waiting: ["turn"] });
    },
  },
  {
    state: "has a claim the fence refused at admission and no turn at the receiver",
    action: "recording it unsent with the refused cause and pausing",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      h.receiver.plan({ crash: "before-record" });
      script.agent("triage", BRIEF);
      await waitUntil(() => h.receiver.sends.length === 1, "the send");
      await quiet();
      h.store.appendRun(h.run(runId), [
        {
          name: "launch-refused",
          payload: { ...claimRefWithoutRun(), cause: "authority", phase: "admission", by: "fence" },
        },
      ]);
      return { runId };
    },
    expectRecovered: (h, ctx) => {
      expect(claimsOf(h, ctx.runId)).toHaveLength(1);
      expect(claimsOf(h, ctx.runId)[0]?.unsent).toMatchObject({
        proof: "answer",
        reason: "authority",
      });
      expect(h.run(ctx.runId).pause?.payload.reason).toBe("authority-changed");
      expect(h.receiver.sends).toHaveLength(1);
    },
  },
  {
    state: "has a claim the fence refused at admission and a turn at the receiver",
    action: "recording the launch uncertain and pausing as an unknown outcome",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      h.receiver.plan({ crash: "after-record" });
      script.agent("triage", BRIEF);
      await waitUntil(() => h.receiver.sends.length === 1, "the send");
      await quiet();
      h.store.appendRun(h.run(runId), [
        {
          name: "launch-refused",
          payload: { ...claimRefWithoutRun(), cause: "revoked", phase: "admission", by: "fence" },
        },
      ]);
      return { runId };
    },
    expectRecovered: (h, ctx) => {
      expect(eventsNamed(h, ctx.runId, "launch-uncertain")).toHaveLength(1);
      expect(h.run(ctx.runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("unknown");
      expect(h.run(ctx.runId).pause?.payload.reason).toBe("unknown-outcome");
      expect(h.receiver.sends).toHaveLength(1);
    },
  },
  {
    state: "has a claim the fence withdrew in preparation before its acceptance was recorded",
    action: "recording the acceptance and one refused turn end, then claiming the slot again",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      const preparation = new Gate();
      const answer = new Gate();
      h.receiver.plan({ preparation, answer });
      script.agent("triage", BRIEF);
      await answer.reached;
      h.policy.on = false;
      preparation.open();
      await waitUntil(() => firstTurn(h)?.end !== undefined, "the withdrawn turn");
      await quiet();
      expect(h.names(runId).slice(-2)).toEqual(["launch-claimed", "launch-refused"]);
      return { runId };
    },
    recover: async (h) => {
      h.restart();
      h.policy.on = true;
      await h.driver.recoverAll();
      await h.driver.idle();
    },
    expectRecovered: (h, ctx) => {
      const claims = claimsOf(h, ctx.runId);
      expect(claims[0]?.accepted).toBeDefined();
      expect(claims[0]?.ended?.payload).toMatchObject({
        outcome: "refused",
        refusedBecause: "suspended",
      });
      expect(eventsNamed(h, ctx.runId, "turn-ended")).toHaveLength(1);
      expect(claims[1]).toMatchObject({ slot: "first", claim: 2 });
      expect(claims[1]?.accepted).toBeDefined();
      expect(h.receiver.sends).toHaveLength(2);
    },
  },
  {
    state: "has output accepted before the launch was recorded accepted",
    action: "recording the acceptance at once",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      const answer = new Gate();
      h.receiver.plan({ answer });
      script.agent("triage", BRIEF);
      await answer.reached;
      expect(h.driver.admitOutput(claimRef(runId), { ok: true }, false)).toBe("accepted");
      return { runId };
    },
    expectRecovered: (h, ctx) => {
      expect(h.names(ctx.runId).slice(-3)).toEqual([
        "launch-claimed",
        "output-accepted",
        "launch-accepted",
      ]);
      expect(claimsOf(h, ctx.runId)[0]?.accepted?.acceptedAt).toBe(
        claimsOf(h, ctx.runId)[0]?.output?.occurredAt,
      );
      expect(h.receiver.sends).toHaveLength(1);
    },
  },
  {
    state: "has a claim whose lookup keeps failing",
    action: "looking again every 30 seconds without becoming uncertain",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      h.receiver.plan({ crash: "after-record" });
      script.agent("triage", BRIEF);
      await waitUntil(() => h.receiver.sends.length === 1, "the send");
      await quiet();
      return { runId, names: h.names(runId) };
    },
    recover: async (h, ctx) => {
      h.receiver.readFails = true;
      await crashAndRecover(h);
      await afterDelay(h, ctx.runId);
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      const recovery = await h.driver.recover(ctx.runId);
      expect(recovery.waiting).toEqual(["evidence"]);
      expect(recovery.wakeAt).toBe(new Date(Date.parse(h.clock.now()) + RETRY_DELAY).toISOString());
      expect(h.receiver.interrupted).toEqual([]);
    },
  },
  {
    state: "was refused for capacity inside the retry delay",
    action: "waiting on a timer",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      h.receiver.plan({ refuse: { answer: "draining" } });
      script.agent("triage", BRIEF);
      await h.settle(runId);
      return { runId, names: h.names(runId) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({
        waiting: ["timer"],
        wakeAt: stamp(RETRY_DELAY),
      });
      expect(h.receiver.sends).toHaveLength(1);
    },
  },
  {
    state: "was refused for capacity and the retry delay has passed",
    action: "claiming the slot again",
    drive: async (h) => {
      const { runId, script } = await startRun(h);
      h.receiver.plan({ refuse: { answer: "draining" } });
      script.agent("triage", BRIEF);
      await h.settle(runId);
      return { runId };
    },
    recover: async (h) => {
      h.restart();
      h.clock.advance(RETRY_DELAY);
      await h.driver.recoverAll();
      await h.driver.idle();
    },
    expectRecovered: (h, ctx) => {
      const claims = claimsOf(h, ctx.runId);
      expect(claims[0]?.unsent).toMatchObject({ reason: "capacity" });
      expect(claims[1]).toMatchObject({ slot: "first", claim: 2 });
      expect(claims[1]?.accepted).toBeDefined();
      expect(h.receiver.sends).toHaveLength(2);
    },
  },
  refusalRow("spend-refused", "spend-ceiling", "The spend ceiling refused the turn."),
  refusalRow("other-refusal", "turn-refused", "The service refused the turn."),
  {
    state: "has an accepted claim whose turn is running",
    action: "holding the output expectation again and waiting for the turn's end",
    drive: async (h) => {
      const { runId } = await runningAgent(h);
      return { runId, names: h.names(runId) };
    },
    expectRecovered: async (h, ctx) => {
      expect(h.names(ctx.runId)).toEqual(ctx.names);
      expect([...h.receiver.holds.values()]).toEqual([claimKey(ctx.runId)]);
      expect(await h.driver.recover(ctx.runId)).toMatchObject({ waiting: ["turn"] });
      expect(h.receiver.interrupted).toEqual([]);
      expect(h.receiver.sends).toHaveLength(1);
    },
  },
  {
    state: "has an accepted claim whose turn has ended",
    action: "recording the turn's end, releasing its hold and settling the step",
    drive: async (h) => {
      const { runId, requestId } = await runningAgent(h);
      h.receiver.end(requestId, { kind: "completed" });
      return { runId };
    },
    expectRecovered: (h, ctx) => {
      expect(h.names(ctx.runId).slice(-2)).toEqual(["turn-ended", "step-settled"]);
      expect(eventsNamed(h, ctx.runId, "turn-ended")).toHaveLength(1);
      expect(h.receiver.holds.size).toBe(0);
    },
  },
  settlementRow("completed", "settling the step done with the reply", (h, runId) => {
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload).toMatchObject({
      outcome: "done",
      reply: "All good.",
    });
    expect(h.run(runId).pause).toBeUndefined();
  }),
  settlementRow("failed", "settling the step failed and pausing it", (h, runId) => {
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload).toMatchObject({
      outcome: "failed",
      failure: "failed",
    });
    expect(h.run(runId).pause?.payload.reason).toBe("step-failed");
  }),
  settlementRow("cut-off", "pausing as cut off with the time the step had left", (h, runId) => {
    expect(h.run(runId).pause?.payload).toMatchObject({
      reason: "cut-off",
      slot: "continuation-1",
      remainingMs: 2 * HOUR,
    });
    expect(h.run(runId).steps[0]?.attempts[0]?.settled).toBeUndefined();
    expect(h.receiver.sends).toHaveLength(1);
  }),
  {
    state: "has every claim ended after a completed turn that gave no output for its schema",
    action: "claiming the first correction in the same attempt",
    drive: async (h) => {
      const { runId, requestId } = await runningAgent(h, { ...BRIEF, output: { type: "object" } });
      h.receiver.end(requestId, { kind: "completed" });
      appendTurnEnd(h, runId, "completed");
      return { runId };
    },
    expectRecovered: (h, ctx) => {
      const claims = claimsOf(h, ctx.runId);
      expect(claims.map((claim) => [claim.slot, claim.claim])).toEqual([
        ["first", 1],
        ["correction-1", 1],
      ]);
      expect(claims[1]?.accepted).toBeDefined();
      expect(h.run(ctx.runId).steps[0]?.attempts[0]?.settled).toBeUndefined();
      expect(h.receiver.sends).toHaveLength(2);
    },
  },
  {
    state: "has a running turn after the step's deadline",
    action: "interrupting it by identity and settling timed out once its end is recorded",
    drive: async (h) => {
      const { runId } = await runningAgent(h);
      h.clock.advance(2 * HOUR + SECOND);
      return { runId };
    },
    recover: async (h, ctx) => {
      await crashAndRecover(h);
      await afterDelay(h, ctx.runId);
    },
    expectRecovered: (h, ctx) => {
      expect(h.receiver.interrupted).toEqual([claimKey(ctx.runId)]);
      expect(h.names(ctx.runId).slice(-3)).toEqual(["turn-ended", "step-settled", "paused"]);
      expect(h.run(ctx.runId).steps[0]?.attempts[0]?.settled?.payload).toMatchObject({
        outcome: "timed-out",
        failure: "timed-out",
      });
    },
  },
  {
    state: "has a claim of an attempt the person has since retried",
    action: "recording its evidence and end while the new attempt goes on",
    drive: async (h) => {
      const { runId } = await supersedeClaimWithoutEvidence(h);
      await h.driver.idle();
      return { runId };
    },
    recover: async (h, ctx) => {
      await crashAndRecover(h);
      await afterDelay(h, ctx.runId);
    },
    expectRecovered: (h, ctx) => {
      const [old, next] = claimsOf(h, ctx.runId);
      expect(old).toMatchObject({ attempt: 1 });
      expect(old?.accepted).toBeDefined();
      expect(old?.ended?.payload.outcome).toBe("stopped");
      expect(next).toMatchObject({ attempt: 2, slot: "first", claim: 1 });
      expect(next?.accepted).toBeDefined();
      expect(h.receiver.interrupted).toEqual([claimKey(ctx.runId)]);
    },
  },
];

function claimRefWithoutRun() {
  return { seq: 1, attempt: 1, slot: "first", claim: 1 };
}

async function runRow(row: RestartRow, secondCrash: boolean): Promise<void> {
  const h = harness();
  const ctx = await row.drive(h);
  if (row.recover === undefined) await crashAndRecover(h);
  else await row.recover(h, ctx);
  await row.expectRecovered(h, ctx);
  if (!secondCrash) return;
  const runIds = [ctx.runId, ...(ctx.otherRunId === undefined ? [] : [ctx.otherRunId])];
  const journal = journalOf(h, ...runIds);
  const sends = h.receiver.sends.length;
  await crashAndRecover(h);
  await row.expectRecovered(h, ctx);
  expect(journalOf(h, ...runIds)).toEqual(journal);
  expect(h.receiver.sends).toHaveLength(sends);
}

describe("recovery table", () => {
  for (const row of ROWS) {
    it(`recovers a run that ${row.state} by ${row.action}`, () => runRow(row, false));
    it(`recovers a run that ${row.state} by ${row.action} after a second crash`, () =>
      runRow(row, true));
  }

  it("recovers a run whose claim has a send in flight by waiting for its answer", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    const thread = new Gate();
    h.receiver.plan({ thread });
    script.agent("triage", BRIEF);
    await thread.reached;
    const before = h.names(runId);
    expect(await h.driver.recover(runId)).toMatchObject({ waiting: ["send"] });
    expect(h.names(runId)).toEqual(before);
    expect(h.receiver.sends).toHaveLength(0);
    thread.open();
    await h.settle(runId);
    expect(h.names(runId).slice(-2)).toEqual(["launch-claimed", "launch-accepted"]);
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("admits a queued run in start order once the run ahead of it ends after a restart", async () => {
    const h = harness();
    const definitionId = h.enable();
    const first = await h.start(definitionId, "start-1");
    const second = await h.start(definitionId, "start-2");
    await crashAndRecover(h);
    expect(h.names(second)).toEqual(["run-started"]);
    h.script(first).finish({ ok: true });
    await h.driver.idle();
    expect(h.names(second)).toEqual(["run-started", "run-admitted"]);
  });
});

// ---------------------------------------------------------------------------
// Part 2

describe("restart edge cases", () => {
  it("a run whose last record is a label recovers as before the label", async () => {
    const h = harness();
    const { runId, requestId } = await runningAgent(h);
    h.receiver.end(requestId, { kind: "completed" });
    h.store.appendRun(h.run(runId), [
      { name: "labelled", payload: { title: "Weekly triage", tags: ["weekly"] } },
    ]);
    await crashAndRecover(h);
    expect(h.names(runId).slice(-3)).toEqual(["labelled", "turn-ended", "step-settled"]);
    expect(h.run(runId).label).toMatchObject({ title: "Weekly triage", tags: ["weekly"] });
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("done");
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("a run whose last record is an outside-content mark recovers as before the mark", async () => {
    const h = harness();
    h.policy.ingestion = true;
    const { runId, script } = await startRun(h);
    script.agent("triage", BRIEF);
    h.policy.on = false;
    await h.driver.idle();
    h.store.appendRun(h.run(runId), [
      { name: "outside-content", payload: { source: "agent-output" } },
    ]);
    h.restart();
    h.policy.on = true;
    await h.driver.recoverAll();
    await h.driver.idle();
    expect(h.run(runId).outsideContent).toBe(true);
    expect(h.names(runId).slice(-3)).toEqual([
      "outside-content",
      "launch-claimed",
      "launch-accepted",
    ]);
    expect(h.receiver.sends).toHaveLength(1);
    expect(eventsNamed(h, runId, "launch-refused")).toEqual([]);
  });

  it("a revoke before any claim needs no slot to reauthorize", async () => {
    const h = harness();
    const { definitionId, runId, script } = await startRun(h);
    // Disabled in the same tick the step is journaled, before its claim runs.
    script.agent("triage", BRIEF);
    h.disable(definitionId);
    await h.driver.idle();
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
    expect(h.names(runId).at(-1)).toBe("step-requested");
    await crashAndRecover(h);
    expect(h.names(runId).at(-1)).toBe("step-requested");
    expect(h.host.activations.started).toEqual([]);
    expect(eventsNamed(h, runId, "paused")).toEqual([]);

    h.enable();
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
    const outcome = h.driver.command({
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-1",
      principal: { kind: "local-user" },
      revisionId: String(h.run(runId).started.revisionId),
      factsDigest: DIGEST,
    });
    expect(outcome).toMatchObject({ status: "done" });
    await h.driver.idle();
    expect(h.driver.overlay(h.run(runId))).toBe("none");
    expect(claimsOf(h, runId).map((claim) => [claim.slot, claim.claim])).toEqual([["first", 1]]);
    expect(claimsOf(h, runId)[0]?.accepted).toBeDefined();
    expect(eventsNamed(h, runId, "paused")).toEqual([]);
  });

  it("a limit before a slot continues once raised", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    h.policy.agentTurnsPerRun = 0;
    script.agent("triage", BRIEF);
    await h.driver.idle();
    const pause = h.run(runId).pause;
    expect(pause?.payload).toMatchObject({ reason: "limit", seq: 1, attempt: 1, slot: "first" });
    expect(claimsOf(h, runId)).toEqual([]);

    await crashAndRecover(h);
    expect(h.run(runId).pause?.payload.reason).toBe("limit");
    expect(claimsOf(h, runId)).toEqual([]);

    h.policy.agentTurnsPerRun = 25;
    const outcome = h.driver.command({
      kind: "continue",
      runId,
      commandId: "continue-1",
      principal: { kind: "local-user" },
      pausedAt: h.run(runId).pause?.version ?? 0,
    });
    expect(outcome).toMatchObject({ status: "done" });
    await h.driver.idle();
    expect(h.run(runId).pause).toBeUndefined();
    expect(claimsOf(h, runId).map((claim) => [claim.slot, claim.claim])).toEqual([["first", 1]]);
    expect(claimsOf(h, runId)[0]?.accepted).toBeDefined();
  });

  it("a deadline that passes while waiting for capacity settles timed out", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    h.receiver.plan({ refuse: { answer: "draining" } });
    h.receiver.plan({ refuse: { answer: "draining" } });
    script.agent("triage", { ...BRIEF, timeout: "1 minute" });
    await h.settle(runId);
    expect(claimsOf(h, runId)[0]?.unsent).toMatchObject({ reason: "capacity" });
    expect(h.run(runId).steps[0]?.attempts[0]?.deadline).toBe(stamp(MINUTE));

    await crashAndRecover(h);
    expect(await h.driver.recover(runId)).toMatchObject({ waiting: ["timer"] });
    h.clock.advance(MINUTE + SECOND);
    await h.driver.recover(runId);
    await h.driver.idle();
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload).toMatchObject({
      outcome: "timed-out",
      failure: "timed-out",
    });
    expect(claimsOf(h, runId)).toHaveLength(1);
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("a deadline that passes while waiting for capacity settles timed out at the default timeout", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    h.receiver.plan({ refuse: { answer: "draining" } });
    script.agent("triage", BRIEF);
    await h.settle(runId);
    h.clock.advance(2 * HOUR + SECOND);
    await h.driver.recover(runId);
    await h.driver.idle();
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("timed-out");
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("a worker failure with an agent step open does not pause the run", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    script.agent("triage", BRIEF);
    await h.settle(runId);
    const turn = h.receiver.runningTurns()[0];
    if (turn === undefined) throw new Error("no running turn");
    h.driver.workerFailed(runId, script.activationId, "died");
    await h.driver.idle();
    expect(eventsNamed(h, runId, "paused")).toEqual([]);
    expect(h.run(runId).pause).toBeUndefined();
    expect(h.host.activations.current(runId)).toBeUndefined();

    h.receiver.end(turn.requestId, { kind: "completed" });
    await h.settle(runId);
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("done");
    expect(eventsNamed(h, runId, "paused")).toEqual([]);
    expect(h.host.activations.current(runId)).toBeDefined();
  });

  it("an expired sleep settles done", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    expect(script.sleep("nap", "5 minutes")).toMatchObject({ type: "open" });
    await h.driver.idle();
    await crashAndRecover(h);
    expect(h.names(runId).at(-1)).toBe("step-requested");
    expect(h.run(runId).steps[0]?.attempts[0]?.settled).toBeUndefined();
    h.clock.advance(5 * MINUTE + SECOND);
    await crashAndRecover(h);
    expect(h.names(runId).at(-1)).toBe("step-settled");
    expect(eventsNamed(h, runId, "step-settled")[0]?.payload).toMatchObject({
      seq: 1,
      attempt: 1,
      outcome: "done",
      value: null,
    });
    const replay = h.script(runId);
    expect(replay.sleep("nap", "5 minutes")).toMatchObject({ type: "recorded", seq: 1 });
  });

  it("a paused agent step keeps its time left", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    h.receiver.plan({ reply: "Partial." });
    script.agent("triage", { ...BRIEF, timeout: "10 minutes" });
    await h.settle(runId);
    const turn = h.receiver.runningTurns()[0];
    if (turn === undefined) throw new Error("no running turn");
    const cutOffAt = stamp(3 * MINUTE);
    h.receiver.end(turn.requestId, { kind: "restart-interrupted", endedAt: cutOffAt });
    h.clock.advance(5 * MINUTE);
    await h.settle(runId);
    const pause = h.run(runId).pause;
    expect(pause?.payload).toMatchObject({ reason: "cut-off", remainingMs: 7 * MINUTE });

    await crashAndRecover(h);
    h.clock.advance(HOUR);
    await h.driver.recover(runId);
    await h.driver.idle();
    expect(h.run(runId).steps[0]?.attempts[0]?.settled).toBeUndefined();
    expect(h.run(runId).pause?.version).toBe(pause?.version);

    const continuedAt = h.clock.now();
    const outcome = h.driver.command({
      kind: "continue",
      runId,
      commandId: "continue-1",
      principal: { kind: "local-user" },
      pausedAt: pause?.version ?? 0,
    });
    expect(outcome).toMatchObject({ status: "done" });
    await h.driver.idle();
    const expected = new Date(Date.parse(continuedAt) + 7 * MINUTE).toISOString();
    expect(eventsNamed(h, runId, "continued")[0]?.payload).toMatchObject({
      action: "continuation-turn",
      slot: "continuation-1",
      deadline: expected,
    });
    expect(h.run(runId).steps[0]?.attempts[0]?.deadline).toBe(expected);
    expect(claimsOf(h, runId).map((claim) => claim.slot)).toEqual(["first", "continuation-1"]);
  });

  it("output accepted before launch accepted appends it at once", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    const answer = new Gate();
    h.receiver.plan({ answer });
    script.agent("triage", { ...BRIEF, output: { type: "object" } });
    await answer.reached;
    expect(h.names(runId).at(-1)).toBe("launch-claimed");
    expect(h.driver.admitOutput(claimRef(runId), { ok: true }, false)).toBe("accepted");
    expect(h.names(runId).slice(-2)).toEqual(["launch-claimed", "output-accepted"]);

    await crashAndRecover(h);
    expect(h.names(runId).slice(-3)).toEqual([
      "launch-claimed",
      "output-accepted",
      "launch-accepted",
    ]);
    expect(claimsOf(h, runId)[0]?.accepted?.acceptedAt).toBe(
      claimsOf(h, runId)[0]?.output?.occurredAt,
    );
    expect(h.receiver.sends).toHaveLength(1);

    const turn = firstTurn(h);
    if (turn === undefined) throw new Error("no turn");
    h.receiver.end(turn.requestId, { kind: "completed" });
    await h.settle(runId);
    expect(h.names(runId).slice(-2)).toEqual(["turn-ended", "step-settled"]);
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("done");
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("a lookup that keeps failing past the deadline keeps the claim open and interrupts its turn, and never makes it uncertain", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    h.receiver.plan({ crash: "after-record" });
    script.agent("triage", BRIEF);
    await waitUntil(() => h.receiver.sends.length === 1, "the send");
    await quiet();
    h.restart();
    h.receiver.readFails = true;
    h.clock.advance(2 * HOUR + SECOND);
    const journal = journalOf(h, runId);
    await h.driver.recoverAll();
    await h.driver.idle();
    for (let round = 0; round < 3; round += 1) {
      const recovery = await h.driver.recover(runId);
      expect(recovery.waiting).toEqual(["evidence"]);
      expect(recovery.wakeAt).toBe(new Date(Date.parse(h.clock.now()) + RETRY_DELAY).toISOString());
      h.clock.advance(RETRY_DELAY);
    }
    expect(journalOf(h, runId)).toEqual(journal);
    expect(eventsNamed(h, runId, "launch-uncertain")).toEqual([]);
    expect(new Set(h.receiver.interrupted)).toEqual(new Set([claimKey(runId)]));
    expect(h.receiver.interrupted.length).toBeGreaterThanOrEqual(1);

    await crashAndRecover(h);
    expect(journalOf(h, runId)).toEqual(journal);

    h.receiver.readFails = false;
    await h.settle(runId);
    expect(eventsNamed(h, runId, "launch-uncertain")).toEqual([]);
    expect(h.names(runId).slice(-4)).toEqual([
      "launch-accepted",
      "turn-ended",
      "step-settled",
      "paused",
    ]);
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("timed-out");
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("a late acceptance for a superseded attempt is recorded and its hold kept until its end", async () => {
    const h = harness();
    h.receiver.interruptEnds = false;
    const { runId, oldKey, oldRequestId } = await supersedeClaimWithoutEvidence(h);
    await h.driver.idle();

    const [old] = claimsOf(h, runId);
    expect(old).toMatchObject({ attempt: 1, slot: "first", claim: 1 });
    expect(old?.accepted).toBeDefined();
    expect(old?.ended).toBeUndefined();
    expect(h.receiver.interrupted).toEqual([oldKey]);
    expect([...h.receiver.holds.values()]).toContain(oldKey);
    expect(h.run(runId).steps[0]?.attempts[0]?.settled).toBeUndefined();

    h.receiver.end(oldRequestId, { kind: "stopped" });
    await h.driver.recover(runId);
    await h.driver.idle();
    const claims = claimsOf(h, runId);
    expect(claims[0]?.ended?.payload.outcome).toBe("stopped");
    expect([...h.receiver.holds.values()]).not.toContain(oldKey);
    expect(claims[1]).toMatchObject({ attempt: 2, slot: "first", claim: 1 });
    expect(claims[1]?.accepted).toBeDefined();
    expect(h.run(runId).steps[0]?.attempts[1]?.settled).toBeUndefined();
    expect(h.run(runId).steps).toHaveLength(1);
    expect(eventsNamed(h, runId, "launch-accepted").map((event) => event.payload.attempt)).toEqual([
      1, 2,
    ]);
    expect(h.receiver.sends).toHaveLength(2);
  });

  it("a drain obligation of an earlier attempt on another thread does not hold back the next attempt's claim", async () => {
    const h = harness();
    h.receiver.readFails = true;
    const { runId } = await supersedeClaimWithoutEvidence(h);
    await h.driver.idle();
    expect(claimsOf(h, runId).map((claim) => [claim.attempt, claim.slot, claim.claim])).toEqual([
      [1, "first", 1],
      [2, "first", 1],
    ]);
  });

  it("a script failure journaled before draining ends the run failed after a crash", async () => {
    const h = harness();
    h.receiver.interruptEnds = false;
    const { runId, script, requestId } = await runningAgent(h);
    script.driver.scriptError(runId, script.activationId, {
      kind: "script-error",
      message: "boom",
    });
    await h.driver.idle();
    expect(h.names(runId).at(-1)).toBe("cancel-requested");
    expect(h.run(runId).ended).toBeUndefined();

    await crashAndRecover(h);
    expect(h.run(runId).cancel?.payload).toMatchObject({
      cause: "run-failed",
      failure: { kind: "script-error", message: "boom" },
    });
    expect(h.run(runId).ended).toBeUndefined();
    expect(h.receiver.interrupted).toEqual([claimKey(runId), claimKey(runId)]);

    h.receiver.end(requestId, { kind: "stopped" });
    await h.settle(runId);
    expect(h.names(runId).slice(-3)).toEqual(["turn-ended", "step-settled", "run-ended"]);
    expect(h.run(runId).ended?.payload).toMatchObject({ outcome: "failed", reason: "boom" });
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("cancelled");
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("rebuilds the same run state from the journal alone", async () => {
    const h = harness();
    const { runId, script, requestId } = await runningAgent(h);
    h.receiver.end(requestId, { kind: "completed" });
    await h.settle(runId);
    const replay = h.script(runId);
    expect(replay.agent("triage", BRIEF)).toMatchObject({ type: "recorded" });
    h.receiver.plan({ reply: "Second." });
    replay.agent("again", BRIEF);
    await h.settle(runId);
    const second = h.receiver.runningTurns()[0];
    if (second === undefined) throw new Error("no second turn");
    h.receiver.end(second.requestId, { kind: "failed" });
    await h.settle(runId);
    h.store.appendRun(h.run(runId), [{ name: "labelled", payload: { title: "Two steps" } }]);
    expect(script.activationId).not.toBe("");
    expect(h.run(runId).pause?.payload.reason).toBe("step-failed");

    const before = h.run(runId);
    const names = h.names(runId);
    h.restart();
    expect(h.run(runId)).toEqual(before);
    expect(h.names(runId)).toEqual(names);
  });

  it("a read has no recovery effect", async () => {
    const h = harness();
    const { runId, requestId } = await runningAgent(h);
    h.receiver.end(requestId, { kind: "completed" });
    h.restart();
    const journal = journalOf(h, runId);
    const sends = h.receiver.sends.length;

    const run = h.driver.read(runId);
    expect(run).toBeDefined();
    h.store.readRun(runId);
    h.store.projection.runIds();
    h.store.projection.runEvents(runId);
    h.driver.overlay(h.run(runId));
    await h.driver.idle();
    expect(journalOf(h, runId)).toEqual(journal);
    expect(h.receiver.sends).toHaveLength(sends);
    expect(h.receiver.interrupted).toEqual([]);
    expect(h.host.activations.started).toEqual([]);

    await h.driver.recoverAll();
    await h.driver.idle();
    expect(h.names(runId).slice(-2)).toEqual(["turn-ended", "step-settled"]);
  });
});

describe("recovery between its own journal commits", () => {
  it("recovers an ended turn after a crash between recording its end and settling the step", async () => {
    const h = harness();
    const { runId, requestId } = await runningAgent(h);
    h.receiver.end(requestId, { kind: "completed" });
    h.restart();

    // The host dies right after recovery records the turn's end, before it settles the step.
    const atCrash = await h.crashAfterCommit(runId, (host) => host.driver.recoverAll());
    expect(atCrash.at(-1)).toBe("turn-ended");
    expect(atCrash).not.toContain("step-settled");
    expect(h.names(runId)).toEqual(atCrash);

    await h.driver.recoverAll();
    await h.driver.idle();
    expect(h.names(runId).slice(-2)).toEqual(["turn-ended", "step-settled"]);
    expect(eventsNamed(h, runId, "turn-ended")).toHaveLength(1);
    expect(eventsNamed(h, runId, "step-settled")).toHaveLength(1);
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload).toMatchObject({
      outcome: "done",
      reply: "All good.",
    });
    expect(h.store.projection.runEvents(runId).map((event) => event.version)).toEqual(
      h.names(runId).map((_, index) => index + 1),
    );
    expect(h.receiver.sends).toHaveLength(1);
    expect(h.receiver.holds.size).toBe(0);

    // A further crash and restart changes nothing.
    const journal = journalOf(h, runId);
    await crashAndRecover(h);
    expect(journalOf(h, runId)).toEqual(journal);
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("recovers an unsent claim after a crash between recording it unsent and claiming again", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    h.receiver.plan({ crash: "before-record" });
    script.agent("triage", BRIEF);
    await waitUntil(() => h.receiver.sends.length === 1, "the send");
    await quiet();
    h.restart();

    // The host dies right after recovery proves the claim unsent, before it claims the slot again.
    const atCrash = await h.crashAfterCommit(runId, (host) => host.driver.recoverAll());
    expect(atCrash.at(-1)).toBe("launch-unsent");
    expect(atCrash.filter((name) => name === "launch-claimed")).toHaveLength(1);
    expect(h.receiver.sends).toHaveLength(1);

    await h.driver.recoverAll();
    await h.driver.idle();
    const claims = claimsOf(h, runId);
    expect(claims.map((claim) => [claim.slot, claim.claim])).toEqual([
      ["first", 1],
      ["first", 2],
    ]);
    expect(claims[0]?.unsent).toMatchObject({ proof: "absent", reason: "unknown" });
    expect(claims[1]?.accepted).toBeDefined();
    expect(eventsNamed(h, runId, "launch-unsent")).toHaveLength(1);
    expect(eventsNamed(h, runId, "launch-claimed")).toHaveLength(2);
    expect(eventsNamed(h, runId, "launch-accepted")).toHaveLength(1);
    expect(h.store.projection.runEvents(runId).map((event) => event.version)).toEqual(
      h.names(runId).map((_, index) => index + 1),
    );
    expect(h.receiver.sends).toHaveLength(2);

    const journal = journalOf(h, runId);
    await crashAndRecover(h);
    expect(journalOf(h, runId)).toEqual(journal);
    expect(h.receiver.sends).toHaveLength(2);
  });

  it("a lookup that throws reads as a failed read", async () => {
    const h = harness();
    const { runId, script } = await startRun(h);
    h.receiver.plan({ crash: "after-record" });
    script.agent("triage", BRIEF);
    await waitUntil(() => h.receiver.sends.length === 1, "the send");
    await quiet();
    h.restart();
    h.receiver.lookupThrows = true;
    const journal = journalOf(h, runId);

    await h.driver.recoverAll();
    await h.driver.idle();
    const recovery = await h.driver.recover(runId);
    expect(recovery.waiting).toEqual(["evidence"]);
    expect(recovery.wakeAt).toBe(new Date(Date.parse(h.clock.now()) + RETRY_DELAY).toISOString());
    expect(journalOf(h, runId)).toEqual(journal);
    expect(eventsNamed(h, runId, "launch-uncertain")).toEqual([]);
    expect(eventsNamed(h, runId, "launch-unsent")).toEqual([]);
    expect(h.receiver.sends).toHaveLength(1);

    // Once the read answers, the turn the receiver recorded is found, and nothing is sent again.
    h.receiver.lookupThrows = false;
    await afterDelay(h, runId);
    expect(claimsOf(h, runId)[0]?.accepted).toBeDefined();
    expect(eventsNamed(h, runId, "launch-uncertain")).toEqual([]);
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("a run's end keeps the hold of a turn that is still draining", async () => {
    const h = harness();
    h.receiver.readFails = true;
    h.receiver.interruptEnds = false;
    const { runId, oldKey, oldRequestId } = await supersedeClaimWithoutEvidence(h);
    await h.driver.idle();
    // Attempt 1's turn cannot be read, and attempt 2 goes on its own thread; reads work for the rest.
    h.receiver.readFails = false;
    h.receiver.unreadableRequests.add(oldRequestId);
    await h.driver.recoverAll();
    await h.driver.idle();
    expect([...h.receiver.holds.values()]).toContain(oldKey);
    const next = h.receiver.runningTurns().find((turn) => turn.requestId !== oldRequestId);
    if (next === undefined) throw new Error("attempt 2 has no running turn");
    expect(claimsOf(h, runId)[1]).toMatchObject({ attempt: 2 });

    // Attempt 2 completes and the script finishes: the run ends, but the old turn may still run.
    h.receiver.end(next.requestId, { kind: "completed" });
    await h.settle(runId);
    const replay = h.script(runId);
    expect(replay.agent("triage", BRIEF)).toMatchObject({ type: "recorded" });
    expect(replay.finish(null)).toMatchObject({ type: "stop" });
    await h.driver.idle();
    expect(h.run(runId).ended?.payload.outcome).toBe("completed");
    expect([...h.receiver.holds.values()]).toContain(oldKey);
    expect(claimsOf(h, runId)[0]?.ended).toBeUndefined();

    // Reads work again: the old turn's end is recorded, and only then is its hold given up.
    h.receiver.unreadableRequests.clear();
    h.receiver.end(oldRequestId, { kind: "stopped" });
    await h.settle(runId);
    expect(claimsOf(h, runId)[0]?.ended?.payload.outcome).toBe("stopped");
    expect([...h.receiver.holds.values()]).not.toContain(oldKey);
    expect(h.run(runId).ended?.payload.outcome).toBe("completed");
  });
});
