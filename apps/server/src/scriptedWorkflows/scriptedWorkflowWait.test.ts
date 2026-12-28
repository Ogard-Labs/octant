import { afterEach, describe, expect, it } from "vitest";
import type { UtcTimestamp } from "@octant/contracts";
import type {
  ScriptedWorkflowLevel,
  ScriptedWorkflowRunEvent,
} from "@octant/contracts/scripted-workflows";
import {
  lowerScriptedWorkflowLevel,
  scriptedWorkflowThreadRef,
  scriptedWorkflowCommandsAdmitted,
  type ScriptedWorkflowThreadWaitFacts,
} from "@octant/domain/scripted-workflow-policy";
import { PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";
import {
  scriptedWorkflowReceiptId,
  scriptedWorkflowThreadLinkId,
} from "./scriptedWorkflowEventStore";
import { wakeScriptedWorkflowRunsOnThreads } from "./scriptedWorkflowHost";
import {
  ScriptedWorkflowService,
  type ScriptedWorkflowAgentCaller,
} from "./scriptedWorkflowService";

/*
 * Waits: a step that waits on a signal or on another thread. The fakes prove
 * the state machine (the time rule, the receipts, the switch, the thread
 * read); the real host's authority rows live in the authority and routes tests.
 */

const MINUTE = 60_000;
const PERSON = { kind: "local-user" } as const;
const SIGNAL_WAIT = { signal: true, timeout: "10 minutes" };

const harnesses: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.close();
});

function harness(): ScriptedTestHarness {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  return h;
}

function settledOf(h: ScriptedTestHarness, runId: string) {
  return h.store.projection
    .runEvents(runId)
    .filter(
      (event): event is Extract<ScriptedWorkflowRunEvent, { readonly name: "step-settled" }> =>
        event.name === "step-settled",
    );
}

/** A run with one signal wait open; `name` keeps each run on its own workflow. */
async function waitingRun(h: ScriptedTestHarness, name: string, options = SIGNAL_WAIT) {
  const runId = await h.start(h.enable(name), `start-${name}`);
  const script = h.script(runId);
  expect(script.wait("go", options)).toMatchObject({ type: "open", seq: 1 });
  await h.settle(runId);
  return { runId, script, waitId: "1:1" };
}

function signal(
  h: ScriptedTestHarness,
  waiting: { readonly runId: string; readonly waitId: string },
  signalId: string,
  value: unknown = { go: true },
) {
  return h.driver.signal({
    runId: waiting.runId,
    waitId: waiting.waitId,
    signalId,
    value,
    principal: PERSON,
  });
}

const signalReceipt = (h: ScriptedTestHarness, runId: string, signalId: string) =>
  h.store.projection.receipt(scriptedWorkflowReceiptId(`signal:${runId}`, signalId));

describe("a signal wait", () => {
  it("a repeated signal answers its first outcome after the wait settled", async () => {
    const h = harness();
    const waiting = await waitingRun(h, "repeated");

    const first = signal(h, waiting, "sig-1", { go: true });
    expect(first).toMatchObject({ status: "done", repeated: false });
    expect(signal(h, waiting, "sig-1", { go: true })).toEqual({ ...first, repeated: true });
    h.restart();
    await h.driver.recoverAll();
    expect(signal(h, waiting, "sig-1", { go: true })).toEqual({ ...first, repeated: true });
    // The same id for another value is another request, not a repeat.
    expect(signal(h, waiting, "sig-1", { go: false })).toEqual({
      status: "refused",
      reason: "signal-id-reused",
    });
    // Another id meets a wait that is no longer open.
    expect(signal(h, waiting, "sig-2")).toEqual({ status: "refused", reason: "wait-not-open" });

    expect(settledOf(h, waiting.runId)).toHaveLength(1);
    expect(settledOf(h, waiting.runId)[0]?.payload).toMatchObject({
      outcome: "done",
      value: { go: true },
      signal: { signalId: "sig-1", waitId: "1:1" },
    });
    expect(signalReceipt(h, waiting.runId, "sig-1")?.payload).toMatchObject({
      scope: `signal:${waiting.runId}`,
      kind: "signal",
      principal: PERSON,
      target: { kind: "wait", runId: waiting.runId, waitId: "1:1" },
    });
    await h.settle(waiting.runId);
    expect(h.script(waiting.runId).wait("go", SIGNAL_WAIT)).toMatchObject({
      type: "recorded",
      result: { value: { go: true } },
    });
  });

  it("a signal refused before its wait opened can be sent again once it opens", async () => {
    const h = harness();
    const runId = await h.start(h.enable("early"), "start-early");
    const early = { runId, waitId: "1:1" };

    expect(signal(h, early, "sig-early")).toEqual({ status: "refused", reason: "wait-not-open" });
    expect(signalReceipt(h, runId, "sig-early")).toBeUndefined();

    h.script(runId).wait("go", SIGNAL_WAIT);
    await h.settle(runId);
    expect(signal(h, early, "sig-early")).toMatchObject({ status: "done", repeated: false });
    expect(signalReceipt(h, runId, "sig-early")).toBeDefined();
  });

  it("a signal for another attempt's wait is refused", async () => {
    const h = harness();
    const waiting = await waitingRun(h, "attempts");

    for (const waitId of ["1:2", "2:1", "0:1", "1"]) {
      expect(signal(h, { runId: waiting.runId, waitId }, `sig-${waitId}`)).toEqual({
        status: "refused",
        reason: "wait-not-open",
      });
      expect(signalReceipt(h, waiting.runId, `sig-${waitId}`)).toBeUndefined();
    }
    expect(signal(h, waiting, "sig-ok")).toMatchObject({ status: "done" });

    // A signal meant for the first wait never binds to the second one.
    await h.settle(waiting.runId);
    const replay = h.script(waiting.runId);
    expect(replay.wait("go", SIGNAL_WAIT)).toMatchObject({ type: "recorded" });
    expect(replay.wait("again", SIGNAL_WAIT)).toMatchObject({ type: "open", seq: 2 });
    await h.settle(waiting.runId);
    expect(signal(h, waiting, "sig-stale")).toEqual({ status: "refused", reason: "wait-not-open" });
    expect(signal(h, { runId: waiting.runId, waitId: "2:1" }, "sig-two")).toMatchObject({
      status: "done",
    });
  });

  it("a signal after the wait's deadline is refused while the run is Suspended and leaves no receipt", async () => {
    const h = harness();
    const onTime = await waitingRun(h, "on-time");
    const late = await waitingRun(h, "late");
    h.policy.on = false;

    h.clock.advance(10 * MINUTE);
    expect(signal(h, onTime, "sig-on-time")).toMatchObject({ status: "done", repeated: false });
    h.clock.advance(1);
    expect(signal(h, late, "sig-late")).toEqual({ status: "refused", reason: "wait-not-open" });

    expect(settledOf(h, late.runId)).toEqual([]);
    expect(signalReceipt(h, late.runId, "sig-late")).toBeUndefined();
    expect(signalReceipt(h, onTime.runId, "sig-on-time")).toBeDefined();
  });

  it("signals journal while Workflows is off", async () => {
    const h = harness();
    const waiting = await waitingRun(h, "while-off");
    h.policy.on = false;

    expect(signal(h, waiting, "sig-1", "wake")).toMatchObject({ status: "done" });
    await h.settle(waiting.runId);
    expect(settledOf(h, waiting.runId)).toHaveLength(1);
    // Nothing runs until the switch is on again, and then the script reads the value.
    expect(h.host.activations.current(waiting.runId)).toBeUndefined();
    h.policy.on = true;
    await h.settle(waiting.runId);
    expect(h.script(waiting.runId).wait("go", SIGNAL_WAIT)).toMatchObject({
      type: "recorded",
      result: { value: "wake" },
    });
  });

  it("times out to null at its deadline and is refused a try form", async () => {
    const h = harness();
    const waiting = await waitingRun(h, "timeout");
    expect(await h.driver.recover(waiting.runId)).toMatchObject({
      waiting: ["timer"],
      wakeAt: new Date(Date.parse(h.clock.in(10 * MINUTE)) + 1).toISOString(),
    });
    h.clock.advance(10 * MINUTE + 1);
    await h.settle(waiting.runId);
    expect(settledOf(h, waiting.runId)[0]?.payload).toMatchObject({ outcome: "timed-out" });
    expect(h.run(waiting.runId).pause).toBeUndefined();
    expect(h.script(waiting.runId).wait("go", SIGNAL_WAIT)).toMatchObject({
      type: "recorded",
      result: null,
    });

    const tried = await h.start(h.enable("tried"), "start-tried");
    h.script(tried).wait("go", SIGNAL_WAIT, "try");
    await h.settle(tried);
    expect(h.run(tried).cancel?.payload).toMatchObject({
      cause: "run-failed",
      failure: { kind: "invalid-arguments" },
    });
  });
});

// ---------------------------------------------------------------------------
// An agent's signal, through the service

interface CallerState {
  requested: ScriptedWorkflowLevel;
  grant: ScriptedWorkflowLevel;
  plan: boolean;
  strict: boolean;
  full: boolean;
  deciding: () => "approved" | "denied";
  asked: number;
}

function agentCaller(threadId: string) {
  const state: CallerState = {
    requested: "full-access",
    grant: "full-access",
    plan: false,
    strict: false,
    full: true,
    deciding: () => "approved",
    asked: 0,
  };
  const caller: ScriptedWorkflowAgentCaller = {
    threadId,
    projectId: PROJECT_ID,
    // The turn's requested ceiling, clamped by the thread's grant as it is now.
    liveLevel: () => lowerScriptedWorkflowLevel(state.requested, state.grant),
    inPlan: () => state.plan,
    fullAccess: () => state.full,
    strict: () => state.strict,
    threadExists: () => true,
    allowed: () => true,
    confirm: async () => {
      state.asked += 1;
      return state.deciding();
    },
  };
  return { caller, state };
}

function serviceOver(h: ScriptedTestHarness): ScriptedWorkflowService {
  const refuse = (): never => {
    throw new Error("the agent signal reads no definition");
  };
  return new ScriptedWorkflowService({
    store: h.store,
    driver: h.driver,
    definitions: {
      discover: refuse,
      review: refuse,
      validate: refuse,
      check: refuse,
      enable: refuse,
      disable: refuse,
      currentDigest: refuse,
    },
    facts: {
      hostId: () => "host-1",
      readProject: () => undefined,
      readProviderInstance: () => undefined,
      offeredModelIds: () => undefined,
      readThread: () => undefined,
    },
    windowHoldsProject: () => true,
    switchedOn: () => h.policy.on,
  });
}

/** A run an agent's thread owns, with a signal wait open. */
async function ownedWaitingRun(
  h: ScriptedTestHarness,
  name: string,
  ownerThreadId: string,
  level: ScriptedWorkflowLevel = "auto",
) {
  const started = h.driver.startRun({
    definitionId: h.enable(name, level),
    input: {},
    origin: "agent",
    key: `key-${name}`,
    ownerThreadId,
  });
  if (started.status !== "started") throw new Error(`start refused: ${started.reason}`);
  await h.driver.idle();
  h.script(started.runId).wait("go", SIGNAL_WAIT);
  await h.settle(started.runId);
  return { runId: started.runId, waitId: "1:1" };
}

const agentSignal = (
  service: ScriptedWorkflowService,
  caller: ScriptedWorkflowAgentCaller,
  waiting: { readonly runId: string; readonly waitId: string },
  signalId: string,
  value: unknown = { go: true },
) => service.agentSignal(caller, { ...waiting, signalId, value });

describe("an agent's signal", () => {
  it("an agent cannot signal a run its thread does not own", async () => {
    const h = harness();
    const service = serviceOver(h);
    const owner = agentCaller("a1000000-0000-4000-8000-000000000001");
    const stranger = agentCaller("a1000000-0000-4000-8000-000000000002");
    const owned = await ownedWaitingRun(h, "owned", owner.caller.threadId);
    const fromPage = await waitingRun(h, "from-the-page");

    expect(await agentSignal(service, stranger.caller, owned, "sig-stranger")).toEqual({
      status: "refused",
      reason: "not-owned",
    });
    expect(await agentSignal(service, owner.caller, fromPage, "sig-page-run")).toEqual({
      status: "refused",
      reason: "not-owned",
    });
    expect(signalReceipt(h, owned.runId, "sig-stranger")).toBeUndefined();
    expect(await agentSignal(service, owner.caller, owned, "sig-owner")).toMatchObject({
      status: "done",
      repeated: false,
    });
    expect(settledOf(h, owned.runId)[0]?.payload).toMatchObject({
      signal: { signalId: "sig-owner", by: { kind: "agent" } },
    });
    expect(signalReceipt(h, owned.runId, "sig-owner")?.payload.principal).toEqual({
      kind: "agent",
    });
  });

  it("an agent cannot signal a run whose level is above its thread's live level, and can signal one at or below it", async () => {
    const h = harness();
    const service = serviceOver(h);
    const { caller, state } = agentCaller("a1000000-0000-4000-8000-000000000003");
    const run = await ownedWaitingRun(h, "levelled", caller.threadId, "auto");

    state.requested = "ask-first";
    state.grant = "ask-first";
    expect(await agentSignal(service, caller, run, "sig-low")).toEqual({
      status: "refused",
      reason: "level-exceeds-thread",
    });
    expect(signalReceipt(h, run.runId, "sig-low")).toBeUndefined();
    state.requested = "auto";
    state.grant = "auto";
    expect(await agentSignal(service, caller, run, "sig-equal")).toMatchObject({ status: "done" });

    const other = await ownedWaitingRun(h, "levelled-above", caller.threadId, "auto");
    state.requested = "full-access";
    state.grant = "full-access";
    expect(await agentSignal(service, caller, other, "sig-above")).toMatchObject({
      status: "done",
    });
  });

  it("the live level is the turn's requested ceiling clamped by the thread's grant", async () => {
    const h = harness();
    const service = serviceOver(h);
    const { caller, state } = agentCaller("a1000000-0000-4000-8000-000000000004");
    const run = await ownedWaitingRun(h, "clamped", caller.threadId, "auto");

    // The grant is full access but the turn asked for less: the ceiling wins.
    state.requested = "ask-first";
    state.grant = "full-access";
    expect(caller.liveLevel()).toBe("ask-first");
    expect(await agentSignal(service, caller, run, "sig-ceiling")).toEqual({
      status: "refused",
      reason: "level-exceeds-thread",
    });
    // The turn asked for everything but the grant is narrower: the grant wins.
    state.requested = "full-access";
    state.grant = "ask-first";
    expect(caller.liveLevel()).toBe("ask-first");
    expect(await agentSignal(service, caller, run, "sig-grant")).toEqual({
      status: "refused",
      reason: "level-exceeds-thread",
    });
    state.grant = "auto";
    expect(caller.liveLevel()).toBe("auto");
    expect(await agentSignal(service, caller, run, "sig-both")).toMatchObject({ status: "done" });
  });

  it("a grant narrowed while a Strict ask is open refuses the signal at the re-check", async () => {
    const h = harness();
    const service = serviceOver(h);
    const { caller, state } = agentCaller("a1000000-0000-4000-8000-000000000005");
    const run = await ownedWaitingRun(h, "strict", caller.threadId, "auto");
    state.strict = true;
    state.full = false;
    state.deciding = () => {
      // The person is deciding; the thread's grant is narrowed meanwhile.
      state.grant = "ask-first";
      return "approved";
    };

    expect(await agentSignal(service, caller, run, "sig-strict")).toEqual({
      status: "refused",
      reason: "level-exceeds-thread",
    });
    expect(state.asked).toBe(1);
    expect(settledOf(h, run.runId)).toEqual([]);
    expect(signalReceipt(h, run.runId, "sig-strict")).toBeUndefined();

    state.grant = "full-access";
    state.deciding = () => "denied";
    expect(await agentSignal(service, caller, run, "sig-denied")).toEqual({
      status: "refused",
      reason: "confirmation-declined",
    });
    state.deciding = () => "approved";
    expect(await agentSignal(service, caller, run, "sig-strict")).toMatchObject({
      status: "done",
    });
    // A repeat asks nobody again.
    expect(await agentSignal(service, caller, run, "sig-strict")).toMatchObject({
      status: "done",
      repeated: true,
    });
    expect(state.asked).toBe(3);
  });

  it("a signal to a pinned or individually reauthorized run is not refused because a newer revision was enabled", async () => {
    const h = harness();
    const service = serviceOver(h);
    const { caller } = agentCaller("a1000000-0000-4000-8000-000000000006");
    const pinned = await ownedWaitingRun(h, "pinned", caller.threadId, "auto");
    // A newer revision of the same workflow replaces the one the run is pinned to.
    h.enable("pinned", "auto", { source: "export default workflow({ run: async () => 2 })" });
    expect(await agentSignal(service, caller, pinned, "sig-pinned")).toMatchObject({
      status: "done",
    });

    const revoked = await ownedWaitingRun(h, "reauthorized", caller.threadId, "auto");
    const definitionId = h.store.projection.definitionIdByName(
      "6a0c2f1e-3b4d-4e5f-8a6b-7c8d9e0f1a2b",
      "reauthorized",
    );
    if (definitionId === undefined) throw new Error("the workflow is not enabled");
    h.disable(definitionId);
    h.enable("reauthorized", "auto", { source: "export default workflow({ run: async () => 3 })" });
    // Its own authorization is not current: a newer revision does not make it so.
    expect(await agentSignal(service, caller, revoked, "sig-revoked")).toEqual({
      status: "refused",
      reason: "revoked",
    });
    expect(
      h.driver.command({
        kind: "reauthorize",
        runId: revoked.runId,
        revisionId: String(h.run(revoked.runId).started.revisionId),
        factsDigest: `sha256:${"0".repeat(64)}`,
        commandId: "reauthorize-1",
        principal: PERSON,
      }),
    ).toMatchObject({ status: "done" });
    expect(await agentSignal(service, caller, revoked, "sig-reauthorized")).toMatchObject({
      status: "done",
    });
  });

  it("signals journal while Workflows is off", async () => {
    const h = harness();
    const service = serviceOver(h);
    const { caller } = agentCaller("a1000000-0000-4000-8000-000000000007");
    const run = await ownedWaitingRun(h, "agent-off", caller.threadId, "auto");
    h.policy.on = false;

    expect(await agentSignal(service, caller, run, "sig-off")).toMatchObject({ status: "done" });
    expect(settledOf(h, run.runId)).toHaveLength(1);
  });

  it("is refused for an ended run and in Plan", async () => {
    const h = harness();
    const service = serviceOver(h);
    const { caller, state } = agentCaller("a1000000-0000-4000-8000-000000000008");
    const run = await ownedWaitingRun(h, "ended", caller.threadId, "auto");

    state.plan = true;
    expect(await agentSignal(service, caller, run, "sig-plan")).toEqual({
      status: "refused",
      reason: "plan-mode",
    });
    state.plan = false;
    h.driver.command({
      kind: "cancel",
      runId: run.runId,
      commandId: "cancel-1",
      principal: PERSON,
    });
    await h.settle(run.runId);
    expect(await agentSignal(service, caller, run, "sig-ended")).toEqual({
      status: "refused",
      reason: "ended",
    });
  });
});

describe("an agent's repeated signal", () => {
  it("answers its first outcome after the run ended, and a different signal is still refused as ended", async () => {
    const h = harness();
    const service = serviceOver(h);
    const { caller } = agentCaller("a1000000-0000-4000-8000-000000000009");
    const run = await ownedWaitingRun(h, "repeat-ended", caller.threadId, "auto");

    const first = await agentSignal(service, caller, run, "sig-last");
    expect(first).toMatchObject({ status: "done", repeated: false });
    await h.settle(run.runId);
    const script = h.script(run.runId);
    expect(script.wait("go", SIGNAL_WAIT)).toMatchObject({ type: "recorded" });
    script.finish(null);
    await h.settle(run.runId);
    expect(h.run(run.runId).ended).toBeDefined();

    expect(await agentSignal(service, caller, run, "sig-last")).toEqual({
      ...first,
      repeated: true,
    });
    expect(await agentSignal(service, caller, run, "sig-other")).toEqual({
      status: "refused",
      reason: "ended",
    });
  });
});

// ---------------------------------------------------------------------------
// A thread wait

const THREAD_WAIT = { until: "turn-finished", timeout: "10 minutes" };

/** A run whose first step is an agent step that finished, and whose second is a thread wait on it. */
async function threadWaitRun(
  h: ScriptedTestHarness,
  name: string,
  options: Record<string, unknown> = THREAD_WAIT,
  form: "call" | "try" = "call",
) {
  const runId = await h.start(h.enable(name), `start-${name}`);
  h.receiver.plan({ endsWith: { kind: "completed" }, reply: "Done." });
  const script = h.script(runId);
  script.agent("look", { brief: "Look." });
  await h.settle(runId);
  const threadId = h.store.projection.link(
    scriptedWorkflowThreadLinkId(runId, 1, 1),
  )?.workflowLinkedThreadId;
  if (threadId === undefined) throw new Error("the agent step has no thread");
  await h.settle(runId);
  const replay = h.script(runId);
  replay.agent("look", { brief: "Look." });
  const thread = scriptedWorkflowThreadRef(runId, 1, 1);
  const opened = replay.wait("watch", { thread, ...options }, form);
  await h.settle(runId);
  return { runId, threadId, replay, opened, thread };
}

const finished = (turnId: string, completedAt: string): ScriptedWorkflowThreadWaitFacts => ({
  kind: "present",
  done: false,
  latestCompletedTurn: { turnId, completedAt: completedAt as UtcTimestamp },
});

describe("a thread wait", () => {
  it("arms with the thread's latest finished turn and the arming time as its baseline", async () => {
    const h = harness();
    const runId = await h.start(h.enable("baseline"), "start-baseline");
    h.receiver.plan({ endsWith: { kind: "completed" } });
    h.script(runId).agent("look", { brief: "Look." });
    await h.settle(runId);
    const threadId = h.store.projection.link(
      scriptedWorkflowThreadLinkId(runId, 1, 1),
    )?.workflowLinkedThreadId;
    if (threadId === undefined) throw new Error("no thread");
    h.receiver.threadFacts.set(threadId, finished("turn-before", h.clock.in(-MINUTE)));
    await h.settle(runId);
    const replay = h.script(runId);
    replay.agent("look", { brief: "Look." });
    replay.wait("watch", { thread: scriptedWorkflowThreadRef(runId, 1, 1), ...THREAD_WAIT });
    await h.settle(runId);

    expect(h.run(runId).steps[1]?.attempts[0]?.baseline).toEqual({
      latestFinishedTurnId: "turn-before",
      armedAt: h.clock.now(),
    });
    expect(h.run(runId).steps[1]?.attempts[0]?.settled).toBeUndefined();
  });

  it("a thread wait ignores an older turn after a rewind", async () => {
    const h = harness();
    const { runId, threadId } = await threadWaitRun(h, "rewound");
    // The thread is rewound: an older turn is the latest again, finished before the wait was armed.
    h.receiver.threadFacts.set(threadId, finished("turn-older", h.clock.in(-5 * MINUTE)));
    h.clock.advance(MINUTE);
    await h.settle(runId);
    expect(settledOf(h, runId).filter((event) => event.payload.seq === 2)).toEqual([]);

    // A turn finished after arming settles it, at the finish's own time.
    const at = h.clock.in(0);
    h.receiver.threadFacts.set(threadId, finished("turn-new", at));
    await h.settle(runId);
    expect(settledOf(h, runId).find((event) => event.payload.seq === 2)?.payload).toMatchObject({
      outcome: "done",
      finishedAt: at,
    });
  });

  it("a thread wait settles from the thread's current state after a restart", async () => {
    const h = harness();
    const finishing = await threadWaitRun(h, "restarted-finish");
    const done = await threadWaitRun(h, "restarted-done", { until: "done", timeout: "1 hour" });

    h.restart();
    // While the host was down the thread finished a turn and was marked Done.
    const finishedAt = h.clock.advance(2 * MINUTE);
    h.receiver.threadFacts.set(finishing.threadId, finished("turn-while-down", finishedAt));
    h.receiver.threadFacts.set(done.threadId, {
      kind: "present",
      done: true,
      doneAt: finishedAt as UtcTimestamp,
    });
    await h.driver.recoverAll();
    await h.driver.idle();

    for (const run of [finishing, done]) {
      expect(
        settledOf(h, run.runId).find((event) => event.payload.seq === 2)?.payload,
      ).toMatchObject({ outcome: "done", finishedAt });
    }
  });

  it("a Done that was undone while the host was down is not seen", async () => {
    const h = harness();
    const { runId, threadId } = await threadWaitRun(h, "undone", { until: "done" });
    h.receiver.threadFacts.set(threadId, { kind: "present", done: false });
    h.restart();
    await h.driver.recoverAll();
    await h.driver.idle();
    expect(settledOf(h, runId).filter((event) => event.payload.seq === 2)).toEqual([]);
  });

  it("a completion before the deadline wins at host start", async () => {
    const h = harness();
    const winner = await threadWaitRun(h, "wins");
    const loser = await threadWaitRun(h, "loses");
    h.receiver.threadFacts.set(winner.threadId, finished("turn-in-time", h.clock.in(5 * MINUTE)));
    h.receiver.threadFacts.set(
      loser.threadId,
      finished("turn-too-late", h.clock.in(10 * MINUTE + 1)),
    );

    h.restart();
    h.clock.advance(20 * MINUTE);
    await h.driver.recoverAll();
    await h.driver.idle();

    const outcomeOf = (runId: string) =>
      settledOf(h, runId).find((event) => event.payload.seq === 2)?.payload;
    expect(outcomeOf(winner.runId)).toMatchObject({
      outcome: "done",
      finishedAt: new Date(Date.parse("2026-12-14T10:00:00.000Z") + 5 * MINUTE).toISOString(),
    });
    expect(outcomeOf(loser.runId)).toMatchObject({ outcome: "timed-out" });
    expect(h.run(winner.runId).pause).toBeUndefined();
    expect(h.run(loser.runId).pause).toBeUndefined();
  });

  it("a thread wait reads the thread once more before it times out", async () => {
    const h = harness();
    const { runId, threadId } = await threadWaitRun(h, "last-read");
    // The finish was never announced; nothing woke the run before its deadline passed.
    h.receiver.threadFacts.set(threadId, finished("turn-unannounced", h.clock.in(9 * MINUTE)));
    h.clock.advance(10 * MINUTE + 1);
    const readsBefore = h.receiver.threadReads.length;
    await h.settle(runId);

    expect(h.receiver.threadReads.length).toBeGreaterThan(readsBefore);
    expect(settledOf(h, runId).find((event) => event.payload.seq === 2)?.payload).toMatchObject({
      outcome: "done",
    });
  });

  it("a finish before the deadline wins when Workflows is off and a later finish is all the switch-on sees", async () => {
    const h = harness();
    const { runId, threadId } = await threadWaitRun(h, "off-then-on");
    await h.driver.recover(runId);
    h.policy.on = false;

    h.clock.advance(2 * MINUTE);
    h.receiver.threadFacts.set(threadId, finished("turn-a", h.clock.now()));
    await h.settle(runId);
    // A later turn replaces the thread's latest finish, and the deadline passes meanwhile.
    h.clock.advance(20 * MINUTE);
    h.receiver.threadFacts.set(threadId, finished("turn-b", h.clock.now()));
    h.policy.on = true;
    await h.settle(runId);

    expect(settledOf(h, runId).find((event) => event.payload.seq === 2)?.payload).toMatchObject({
      outcome: "done",
      finishedAt: new Date(Date.parse("2026-12-14T10:00:00.000Z") + 2 * MINUTE).toISOString(),
    });
  });

  it("times out to null when the thread never finishes", async () => {
    const h = harness();
    const { runId } = await threadWaitRun(h, "never");
    expect(await h.driver.recover(runId)).toMatchObject({
      waiting: ["thread", "timer"],
      wakeAt: new Date(Date.parse(h.clock.in(10 * MINUTE)) + 1).toISOString(),
    });
    h.clock.advance(10 * MINUTE + 1);
    await h.settle(runId);
    expect(h.run(runId).pause).toBeUndefined();
    const again = h.script(runId);
    again.agent("look", { brief: "Look." });
    expect(
      again.wait("watch", { thread: scriptedWorkflowThreadRef(runId, 1, 1), ...THREAD_WAIT }),
    ).toMatchObject({ type: "recorded", result: null });
  });

  it("a purged thread fails a plain wait and returns thread-purged to w.wait.try", async () => {
    const h = harness();
    const plain = await threadWaitRun(h, "purged-plain");
    const tried = await threadWaitRun(h, "purged-try", THREAD_WAIT, "try");
    h.receiver.purgedThreads.add(plain.threadId);
    h.receiver.purgedThreads.add(tried.threadId);
    await h.settle(plain.runId);
    await h.settle(tried.runId);

    expect(h.run(plain.runId).pause?.payload.reason).toBe("step-failed");
    expect(
      settledOf(h, plain.runId).find((event) => event.payload.seq === 2)?.payload,
    ).toMatchObject({
      outcome: "failed",
      failure: "thread-purged",
    });
    expect(h.run(tried.runId).pause).toBeUndefined();
    const again = h.script(tried.runId);
    again.agent("look", { brief: "Look." });
    expect(
      again.wait(
        "watch",
        { thread: scriptedWorkflowThreadRef(tried.runId, 1, 1), ...THREAD_WAIT },
        "try",
      ),
    ).toMatchObject({
      type: "recorded",
      result: { ok: false, outcome: "thread-purged" },
    });
  });

  it("a wait on a permanently erased ref offers Cancel only", async () => {
    const h = harness();
    const { runId, threadId } = await threadWaitRun(h, "erased");
    h.receiver.purgedThreads.add(threadId);
    await h.settle(runId);
    const pausedAt = h.run(runId).pause?.version;
    if (pausedAt === undefined) throw new Error("the run did not pause");

    expect(
      h.driver.command({ kind: "retry", runId, commandId: "retry-1", principal: PERSON, pausedAt }),
    ).toEqual({ status: "refused", reason: "not-admitted" });
    expect(scriptedWorkflowCommandsAdmitted(h.run(runId), "none", { refErased: true })).toEqual([
      "cancel",
    ]);
    expect(
      h.driver.command({ kind: "cancel", runId, commandId: "cancel-1", principal: PERSON }),
    ).toMatchObject({ status: "done" });
  });

  it("a retried thread wait arms with a baseline read at the retry", async () => {
    const h = harness();
    const { runId, threadId } = await threadWaitRun(h, "retried");
    // The thread is archived: the wait fails, and Retry is offered.
    h.receiver.threadFacts.set(threadId, { kind: "unavailable", reason: "archived" });
    await h.settle(runId);
    const paused = h.run(runId).pause;
    expect(paused?.payload.reason).toBe("step-failed");
    expect(settledOf(h, runId).find((event) => event.payload.seq === 2)?.payload).toMatchObject({
      outcome: "failed",
      failure: "failed",
    });

    // The person restores the thread, which has finished a turn since; Retry reads it afresh.
    h.clock.advance(MINUTE);
    h.receiver.threadFacts.set(threadId, finished("turn-before-retry", h.clock.in(-30_000)));
    expect(
      h.driver.command({
        kind: "retry",
        runId,
        commandId: "retry-1",
        principal: PERSON,
        pausedAt: paused?.version ?? 0,
      }),
    ).toMatchObject({ status: "done" });
    await h.settle(runId);

    const attempt = h.run(runId).steps[1]?.attempts[1];
    expect(attempt?.baseline).toEqual({
      latestFinishedTurnId: "turn-before-retry",
      armedAt: h.clock.now(),
    });
    expect(attempt?.deadline).toBe(h.clock.in(10 * MINUTE));
    // The turn finished before the retry is the new baseline: it never settles the wait.
    expect(h.run(runId).steps[1]?.attempts[1]?.settled).toBeUndefined();
    h.receiver.threadFacts.set(threadId, finished("turn-after-retry", h.clock.in(1)));
    h.clock.advance(1);
    await h.settle(runId);
    expect(h.run(runId).steps[1]?.attempts[1]?.settled?.payload).toMatchObject({
      outcome: "done",
    });
  });

  it("wakes the run waiting on a thread when Work commits a change to it", async () => {
    const h = harness();
    const { runId, threadId } = await threadWaitRun(h, "woken");
    await h.driver.recover(runId);
    const woken: string[] = [];
    let listener:
      | Parameters<
          Parameters<typeof wakeScriptedWorkflowRunsOnThreads>[0]["journal"]["subscribeCommitted"]
        >[0]
      | undefined;
    const unsubscribe = wakeScriptedWorkflowRunsOnThreads({
      journal: {
        subscribeCommitted: (next) => {
          listener = next;
          return () => undefined;
        },
      },
      threadOfTurn: (requestId) => (requestId === "request-on-thread" ? threadId : undefined),
      waitingOn: (id) => h.driver.runsWaitingOnThread(id),
      wake: (id) => woken.push(id),
    });
    listener?.({ events: [{ aggregateType: "thread.folder", aggregateId: threadId }] });
    listener?.({ events: [{ aggregateType: "work-turn", aggregateId: "request-on-thread" }] });
    listener?.({ events: [{ aggregateType: "thread.folder", aggregateId: "another-thread" }] });
    unsubscribe();

    expect(woken).toEqual([runId, runId]);
  });
});
