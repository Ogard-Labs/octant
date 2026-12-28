import type { EventEnvelope, UtcTimestamp } from "@octant/contracts";
import {
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
  decodeScriptedWorkflowRunEvent,
  type ScriptedWorkflowRunEvent,
} from "@octant/contracts/scripted-workflows";
import {
  foldScriptedWorkflowRun,
  scriptedWorkflowThreadRef,
} from "@octant/domain/scripted-workflow-policy";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deterministicUuid } from "../deterministicUuid";
import { ConcurrencyConflict, DuplicateEventIdentity } from "../persistence/journalErrors";
import { Gate, PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";
import {
  scriptedWorkflowEventId,
  scriptedWorkflowNewThreadId,
  scriptedWorkflowReceiptId,
} from "./scriptedWorkflowEventStore";
import { ScriptedWorkflowRunDriver } from "./scriptedWorkflowRunDriver";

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
const DIGEST = `sha256:${"0".repeat(64)}`;

interface JournaledEvent {
  readonly envelope: EventEnvelope;
  readonly event: ScriptedWorkflowRunEvent;
}

/** The run's events as the journal holds them, envelope and decoded form side by side. */
function journaled(h: ScriptedTestHarness, runId: string): ReadonlyArray<JournaledEvent> {
  const envelopes = h.host.journal.replayAggregate({
    aggregateType: SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
    aggregateId: runId,
    afterVersion: 0,
    limit: 1000,
  });
  return envelopes.map((envelope) => {
    const event = decodeScriptedWorkflowRunEvent({
      eventName: envelope.eventName,
      payload: envelope.payload,
      aggregateVersion: envelope.aggregateVersion,
      occurredAt: envelope.occurredAt,
    });
    if (event === undefined) throw new Error(`unreadable event ${envelope.eventName}`);
    return { envelope, event };
  });
}

function eventsNamed<N extends ScriptedWorkflowRunEvent["name"]>(
  events: ReadonlyArray<JournaledEvent>,
  name: N,
): ReadonlyArray<{
  readonly envelope: EventEnvelope;
  readonly event: Extract<ScriptedWorkflowRunEvent, { name: N }>;
}> {
  const found: Array<{
    envelope: EventEnvelope;
    event: Extract<ScriptedWorkflowRunEvent, { name: N }>;
  }> = [];
  for (const entry of events) {
    if (entry.event.name === name) {
      found.push({
        envelope: entry.envelope,
        event: entry.event as Extract<ScriptedWorkflowRunEvent, { name: N }>,
      });
    }
  }
  return found;
}

function pauseVersion(h: ScriptedTestHarness, runId: string): number {
  const pause = h.run(runId).pause;
  if (pause === undefined) throw new Error("the run is not paused");
  return pause.version;
}

function pauseReason(h: ScriptedTestHarness, runId: string): string | undefined {
  return h.run(runId).pause?.payload.reason;
}

/** Starts a run whose first agent step is refused with an ordinary refusal, so it pauses as `turn-refused`. */
async function runPausedByRefusal(
  h: ScriptedTestHarness,
  name = "triage",
  startId = "start-1",
): Promise<string> {
  const definitionId = h.enable(name);
  const runId = await h.start(definitionId, startId);
  h.receiver.plan({ refuse: { answer: "other-refusal", message: "The service said no." } });
  h.script(runId).agent("triage", { brief: "Triage it." });
  await h.settle(runId);
  expect(pauseReason(h, runId)).toBe("turn-refused");
  return runId;
}

/** A host start: restart on the same file, then the driver's own recovery. */
async function restartAndRecover(h: ScriptedTestHarness): Promise<void> {
  h.restart();
  await h.driver.recoverAll();
  await h.driver.idle();
}

function requireDone(outcome: ReturnType<ScriptedWorkflowRunDriver["command"]>) {
  if (outcome.status !== "done") throw new Error(`command refused: ${outcome.reason}`);
  return outcome;
}

describe("scripted workflow run driver", () => {
  it("records two unsent claims, two corrections and two continues in one step as distinct events", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    const script = h.script(runId);
    // Two claims the receiver proves unsent, then a turn that completes without output, a
    // correction that completes again, and a second correction that a restart cuts off.
    h.receiver.plan({ refuse: { answer: "draining" } });
    h.receiver.plan({ refuse: { answer: "draining" } });
    h.receiver.plan({ endsWith: { kind: "completed" } });
    h.receiver.plan({ endsWith: { kind: "completed" } });
    h.receiver.plan({ endsWith: { kind: "restart-interrupted" } });
    script.agent("triage", { brief: "Triage it.", output: { type: "object" } });

    await h.settle(runId);
    expect(
      h.run(runId).steps[0]?.attempts[0]?.claims.map((claim) => `${claim.slot}:${claim.claim}`),
    ).toEqual(["first:1"]);
    h.clock.advance(30_000);
    await h.settle(runId);
    h.clock.advance(30_000);
    await h.settle(runId);
    expect(pauseReason(h, runId)).toBe("cut-off");

    // Two person Continues: each answers a cut-off, and each is cut off again.
    h.receiver.plan({ endsWith: { kind: "restart-interrupted" } });
    requireDone(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "continue-1",
        principal: PERSON,
        pausedAt: pauseVersion(h, runId),
      }),
    );
    await h.settle(runId);
    expect(pauseReason(h, runId)).toBe("cut-off");
    h.receiver.plan({ endsWith: { kind: "completed" } });
    requireDone(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "continue-2",
        principal: PERSON,
        pausedAt: pauseVersion(h, runId),
      }),
    );
    await h.settle(runId);

    const events = journaled(h, runId);
    const claimed = eventsNamed(events, "launch-claimed");
    expect(claimed.map(({ event }) => `${event.payload.slot}:${event.payload.claim}`)).toEqual([
      "first:1",
      "first:2",
      "first:3",
      "correction-1:1",
      "correction-2:1",
      "continuation-1:1",
      "continuation-2:1",
    ]);
    const unsent = eventsNamed(events, "launch-unsent");
    expect(
      unsent.map(
        ({ event }) => `${event.payload.slot}:${event.payload.claim}:${event.payload.reason}`,
      ),
    ).toEqual(["first:1:capacity", "first:2:capacity"]);
    const continued = eventsNamed(events, "continued");
    expect(continued.map(({ event }) => `${event.payload.action}:${event.payload.slot}`)).toEqual([
      "continuation-turn:continuation-1",
      "continuation-turn:continuation-2",
    ]);

    const requestIds = claimed.map(({ event }) =>
      event.payload.identity.mode === "work" ? event.payload.identity.requestId : "",
    );
    expect(new Set(requestIds).size).toBe(claimed.length);
    // Every event lands at its own version with the id that version derives, so none repeats.
    expect(events.map(({ envelope }) => envelope.aggregateVersion)).toEqual(
      events.map((_, index) => index + 1),
    );
    expect(new Set(events.map(({ envelope }) => envelope.eventId)).size).toBe(events.length);
    for (const { envelope } of events) {
      expect(envelope.eventId).toBe(
        scriptedWorkflowEventId(
          SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
          runId,
          envelope.aggregateVersion,
        ),
      );
    }
  });

  it("a writer that loses on a repeated event id or a stale version reads the run again and never replays the losing effect", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    const stale = h.run(runId);
    h.store.appendRun(stale, [{ name: "labelled", payload: { title: "Competing" } }]);

    let failure: unknown;
    try {
      h.store.appendRun(stale, [{ name: "labelled", payload: { title: "Stale" } }]);
    } catch (error) {
      failure = error;
    }
    expect(
      failure instanceof DuplicateEventIdentity || failure instanceof ConcurrencyConflict,
    ).toBe(true);
    expect(
      eventsNamed(journaled(h, runId), "labelled").map(({ event }) => event.payload.title),
    ).toEqual(["Competing"]);

    // A competing writer lands between the claim and the send; the driver reads on and sends once.
    const thread = new Gate();
    h.receiver.plan({ thread });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await thread.reached;
    h.store.appendRun(h.run(runId), [{ name: "labelled", payload: { title: "Between" } }]);
    thread.open();
    await h.settle(runId);

    expect(h.receiver.sends).toHaveLength(1);
    const names = h.names(runId);
    expect(names.filter((name) => name === "launch-claimed")).toHaveLength(1);
    expect(names.filter((name) => name === "launch-accepted")).toHaveLength(1);
    expect(
      eventsNamed(journaled(h, runId), "labelled").map(({ event }) => event.payload.title),
    ).toEqual(["Competing", "Between"]);

    // The writers above share this host's projection. Another connection on the same file does
    // not: its event is journaled but unseen here, so the driver's own write at the version it
    // knows is the one that loses, and the driver has to read the run again and decide again.
    const unclaimed = async () => {
      const other = newHarness();
      const otherRunId = await other.start(other.enable());
      // Switched off in the tick the step is journaled, so its claim has not been made yet.
      other.script(otherRunId).agent("triage", { brief: "Triage it." });
      other.policy.on = false;
      await other.driver.idle();
      expect(other.names(otherRunId).at(-1)).toBe("step-requested");
      return { other, otherRunId };
    };

    {
      // A claim that loses to a harmless event reads on, claims again and sends once.
      const { other, otherRunId } = await unclaimed();
      other.appendElsewhere(otherRunId, [{ name: "labelled", payload: { title: "Elsewhere" } }]);
      expect(other.run(otherRunId).label.title).toBeUndefined();
      other.policy.on = true;
      const reloaded = vi.spyOn(other.store, "reloadRun");
      await other.settle(otherRunId);
      expect(reloaded).toHaveBeenCalledWith(otherRunId);
      expect(other.run(otherRunId).label.title).toBe("Elsewhere");
      expect(other.names(otherRunId).filter((name) => name === "launch-claimed")).toHaveLength(1);
      expect(other.names(otherRunId).filter((name) => name === "launch-accepted")).toHaveLength(1);
      expect(other.receiver.sends).toHaveLength(1);
    }

    {
      // A claim that loses to a Cancel is never made: the driver finishes the cancel instead.
      const { other, otherRunId } = await unclaimed();
      other.appendElsewhere(otherRunId, [
        { name: "cancel-requested", payload: { cause: "person", commandId: "cancel-elsewhere" } },
      ]);
      expect(other.run(otherRunId).cancel).toBeUndefined();
      other.policy.on = true;
      const reloaded = vi.spyOn(other.store, "reloadRun");
      await other.settle(otherRunId);
      expect(reloaded).toHaveBeenCalledWith(otherRunId);
      expect(other.run(otherRunId).cancel?.payload.commandId).toBe("cancel-elsewhere");
      expect(other.names(otherRunId)).not.toContain("launch-claimed");
      expect(other.names(otherRunId).filter((name) => name === "cancel-requested")).toHaveLength(1);
      expect(other.run(otherRunId).ended?.payload.outcome).toBe("cancelled");
      expect(other.receiver.sends).toHaveLength(0);
    }

    {
      // A command that loses answers `conflict` with no effect and no receipt, and the run is
      // read again, so the same command then lands on top of the competing event.
      const other = newHarness();
      const otherRunId = await other.start(other.enable());
      other.appendElsewhere(otherRunId, [{ name: "labelled", payload: { title: "Elsewhere" } }]);
      const cancel = {
        kind: "cancel",
        runId: otherRunId,
        commandId: "cancel-1",
        principal: PERSON,
      } as const;
      const reloaded = vi.spyOn(other.store, "reloadRun");
      expect(other.driver.command(cancel)).toEqual({ status: "refused", reason: "conflict" });
      expect(reloaded).toHaveBeenCalledWith(otherRunId);
      expect(other.names(otherRunId)).not.toContain("cancel-requested");
      expect(other.store.projection.receipt(scriptedWorkflowReceiptId("command", "cancel-1"))).toBe(
        undefined,
      );
      requireDone(other.driver.command(cancel));
      await other.settle(otherRunId);
      expect(other.names(otherRunId).filter((name) => name === "labelled")).toHaveLength(1);
      expect(other.names(otherRunId).filter((name) => name === "cancel-requested")).toHaveLength(1);
      expect(other.run(otherRunId).ended?.payload.outcome).toBe("cancelled");
    }

    {
      // A settlement that loses is built again from the run as it now stands and lands once.
      const other = newHarness();
      const otherRunId = await other.start(other.enable());
      other.script(otherRunId).sleep("nap", "5 minutes");
      await other.driver.idle();
      other.clock.advance(5 * 60_000);
      other.appendElsewhere(otherRunId, [{ name: "labelled", payload: { title: "Elsewhere" } }]);
      const reloaded = vi.spyOn(other.store, "reloadRun");
      await other.driver.recover(otherRunId);
      expect(reloaded).toHaveBeenCalledWith(otherRunId);
      await other.driver.idle();
      expect(other.run(otherRunId).label.title).toBe("Elsewhere");
      expect(other.names(otherRunId).filter((name) => name === "step-settled")).toHaveLength(1);
      expect(other.run(otherRunId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("done");
    }
  });

  it("a Start that loses to the same Start on another host answers that host's run, and a reuse is still refused", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    const elsewhere = h.openElsewhere();
    try {
      const request = {
        definitionId,
        input: { issue: 1 },
        origin: "person",
        commandId: "start-1",
        principal: PERSON,
      } as const;
      const first = elsewhere.driver.startRun(request);
      if (first.status !== "started") throw new Error(`start refused: ${first.reason}`);
      await elsewhere.driver.idle();

      // This host has not read the other host's run, so its append loses.
      expect(h.driver.startRun(request)).toEqual({
        status: "started",
        runId: first.runId,
        repeated: true,
      });
      expect(eventsNamed(journaled(h, first.runId), "run-started")).toHaveLength(1);

      const second = elsewhere.driver.startRun({ ...request, commandId: "start-2" });
      if (second.status !== "started") throw new Error(`start refused: ${second.reason}`);
      await elsewhere.driver.idle();
      expect(h.driver.startRun({ ...request, commandId: "start-2", input: { issue: 2 } })).toEqual({
        status: "refused",
        reason: "command-id-reused",
      });
    } finally {
      elsewhere.connection.close();
    }
  });

  it("an unsent claim gives its turn back to the count", async () => {
    const h = newHarness();
    h.policy.agentTurnsPerRun = 1;
    const runId = await h.start(h.enable());
    const admission = new Gate();
    h.receiver.plan({ admission, refuse: { answer: "draining" } });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await admission.reached;
    expect(h.run(runId).agentTurnsReserved).toBe(1);

    admission.open();
    await h.settle(runId);
    expect(h.names(runId)).toContain("launch-unsent");
    expect(h.run(runId).agentTurnsReserved).toBe(0);
    expect(h.run(runId).pause).toBeUndefined();

    // The refused claim did not exhaust the limit of one: the next claim is made, not paused as `limit`.
    h.clock.advance(30_000);
    await h.settle(runId);
    expect(h.names(runId).filter((name) => name === "launch-claimed")).toHaveLength(2);
    expect(h.names(runId)).not.toContain("paused");
    expect(h.run(runId).agentTurnsReserved).toBe(1);
  });

  it("a child claim reserves no turn", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    const base = h.store.projection.runEvents(runId);
    const decode = (
      eventName: string,
      payload: unknown,
      version: number,
    ): ScriptedWorkflowRunEvent => {
      const event = decodeScriptedWorkflowRunEvent({
        eventName,
        payload,
        aggregateVersion: version,
        occurredAt: h.clock.now() as UtcTimestamp,
      });
      if (event === undefined) throw new Error(`unreadable event ${eventName}`);
      return event;
    };
    const stepRequested = decode(
      SCRIPTED_WORKFLOW_EVENT_NAMES.stepRequested,
      {
        runId,
        seq: 1,
        attempt: 1,
        kind: "start",
        form: "call",
        name: "child",
        argsDigest: DIGEST,
        request: { workflow: "child" },
      },
      3,
    );
    const childClaim = decode(
      SCRIPTED_WORKFLOW_EVENT_NAMES.launchClaimed,
      {
        runId,
        seq: 1,
        attempt: 1,
        slot: "first",
        claim: 1,
        identity: { mode: "child", childRunId: deterministicUuid("child-run") },
      },
      4,
    );
    const turnClaim = decode(
      SCRIPTED_WORKFLOW_EVENT_NAMES.launchClaimed,
      {
        runId,
        seq: 1,
        attempt: 1,
        slot: "correction-1",
        claim: 1,
        identity: {
          mode: "work",
          requestId: deterministicUuid("request"),
          turnId: deterministicUuid("turn"),
        },
      },
      5,
    );

    expect(foldScriptedWorkflowRun([...base, stepRequested, childClaim])?.agentTurnsReserved).toBe(
      0,
    );
    expect(
      foldScriptedWorkflowRun([...base, stepRequested, childClaim, turnClaim])?.agentTurnsReserved,
    ).toBe(1);
  });

  it("a repeated command id answers its first outcome after authority is checked again", async () => {
    const h = newHarness();
    const runId = await runPausedByRefusal(h);
    const command = {
      kind: "continue",
      runId,
      commandId: "continue-1",
      principal: PERSON,
      pausedAt: pauseVersion(h, runId),
    } as const;
    const first = requireDone(h.driver.command(command));
    expect(first.repeated).toBe(false);
    await h.settle(runId);

    const second = h.driver.command(command);
    expect(second).toEqual({ status: "done", repeated: true, outcome: first.outcome });

    // The same id from a person who no longer has authority is refused, not answered from the receipt.
    const withoutAuthority = new ScriptedWorkflowRunDriver({
      store: h.store,
      ownership: h.host.ownership,
      policy: h.policy,
      launch: h.receiver,
      activations: h.host.activations,
      uuid: () => deterministicUuid("unused"),
      outsideContent: { threadMarked: () => false, clearedSince: () => false },
      authorizes: () => false,
    });
    expect(withoutAuthority.command(command)).toEqual({
      status: "refused",
      reason: "unauthorized",
    });
  });

  it("a command id reused for another action is refused", async () => {
    const h = newHarness();
    const runId = await runPausedByRefusal(h);
    const pausedAt = pauseVersion(h, runId);
    requireDone(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "command-1",
        principal: PERSON,
        pausedAt,
      }),
    );
    await h.settle(runId);

    expect(
      h.driver.command({
        kind: "retry",
        runId,
        commandId: "command-1",
        principal: PERSON,
        pausedAt,
      }),
    ).toEqual({
      status: "refused",
      reason: "command-id-reused",
    });
    expect(
      h.driver.command({ kind: "cancel", runId, commandId: "command-1", principal: PERSON }),
    ).toEqual({
      status: "refused",
      reason: "command-id-reused",
    });
  });

  it("a refused command leaves no receipt", async () => {
    const h = newHarness();
    const runId = await runPausedByRefusal(h);
    const pausedAt = pauseVersion(h, runId);
    const before = h.names(runId);

    const refused = h.driver.command({
      kind: "continue",
      runId,
      commandId: "stale-1",
      principal: PERSON,
      pausedAt: pausedAt - 1,
    });
    expect(refused).toEqual({ status: "refused", reason: "pause-changed" });

    const receiptId = scriptedWorkflowReceiptId("command", "stale-1");
    expect(h.store.projection.receipt(receiptId)).toBeUndefined();
    expect(
      h.host.journal.replayAggregate({
        aggregateType: SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
        aggregateId: receiptId,
        afterVersion: 0,
        limit: 10,
      }),
    ).toEqual([]);
    expect(h.names(runId)).toEqual(before);
  });

  it("a command for an earlier pause is refused", async () => {
    const h = newHarness();
    const runId = await runPausedByRefusal(h);
    const firstPause = pauseVersion(h, runId);
    h.receiver.plan({ refuse: { answer: "other-refusal" } });
    requireDone(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "continue-1",
        principal: PERSON,
        pausedAt: firstPause,
      }),
    );
    await h.settle(runId);
    const secondPause = pauseVersion(h, runId);
    expect(secondPause).toBeGreaterThan(firstPause);

    // A delayed duplicate of the first Continue, under another id, must not act on the later pause.
    expect(
      h.driver.command({
        kind: "retry",
        runId,
        commandId: "retry-1",
        principal: PERSON,
        pausedAt: firstPause,
      }),
    ).toEqual({ status: "refused", reason: "pause-changed" });
    expect(pauseVersion(h, runId)).toBe(secondPause);
  });

  it("cancel needs no pause version", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    h.receiver.plan({});
    h.script(runId).agent("triage", { brief: "Triage it." });
    await h.settle(runId);
    expect(h.run(runId).pause).toBeUndefined();
    expect(h.receiver.runningTurns()).toHaveLength(1);

    requireDone(
      h.driver.command({ kind: "cancel", runId, commandId: "cancel-1", principal: PERSON }),
    );
    for (let round = 0; round < 3 && h.run(runId).ended === undefined; round += 1)
      await h.settle(runId);

    expect(h.run(runId).ended?.payload.outcome).toBe("cancelled");
    expect(h.receiver.interrupted).toHaveLength(1);
  });

  it("a receipt commits in the command's own transaction and answers a retry after a restart", async () => {
    const h = newHarness();
    const runId = await runPausedByRefusal(h);
    const command = {
      kind: "continue",
      runId,
      commandId: "continue-1",
      principal: PERSON,
      pausedAt: pauseVersion(h, runId),
    } as const;
    const first = requireDone(h.driver.command(command));
    await h.settle(runId);

    const effect = eventsNamed(journaled(h, runId), "continued");
    expect(effect).toHaveLength(1);
    expect(first.outcome.aggregateVersion).toBe(effect[0]?.envelope.aggregateVersion);
    const receiptId = scriptedWorkflowReceiptId("command", "continue-1");
    const receipt = h.host.journal.replayAggregate({
      aggregateType: SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
      aggregateId: receiptId,
      afterVersion: 0,
      limit: 10,
    });
    expect(receipt).toHaveLength(1);
    // One transaction: nothing lands between the effect and its receipt.
    expect(receipt[0]?.globalSequence).toBe((effect[0]?.envelope.globalSequence ?? 0) + 1);

    await restartAndRecover(h);
    const repeated = h.driver.command(command);
    expect(repeated).toEqual({ status: "done", repeated: true, outcome: first.outcome });
    expect(h.store.projection.receipt(receiptId)?.payload.outcome.aggregateVersion).toBe(
      effect[0]?.envelope.aggregateVersion,
    );
    expect(eventsNamed(journaled(h, runId), "continued")).toHaveLength(1);
  });

  it("a command id reused against another target is refused", async () => {
    const h = newHarness();
    const first = await runPausedByRefusal(h, "triage", "start-1");
    const second = await runPausedByRefusal(h, "review", "start-2");
    requireDone(
      h.driver.command({
        kind: "continue",
        runId: first,
        commandId: "command-1",
        principal: PERSON,
        pausedAt: pauseVersion(h, first),
      }),
    );
    await h.settle(first);

    expect(
      h.driver.command({
        kind: "continue",
        runId: second,
        commandId: "command-1",
        principal: PERSON,
        pausedAt: pauseVersion(h, second),
      }),
    ).toEqual({ status: "refused", reason: "command-id-reused" });
    expect(pauseReason(h, second)).toBe("turn-refused");
  });

  it("a refusal journaled before the receiver answered is read back with its cause after a crash", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    const admission = new Gate();
    h.receiver.plan({ admission });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await admission.reached;

    // The fence refuses the claim and journals why; the host dies before the driver records anything.
    const claim = h.run(runId).steps[0]?.attempts[0]?.claims[0];
    if (claim === undefined) throw new Error("no claim");
    h.policy.facts = "plan-mode";
    const fenced = h.host.ownership.admissionCurrent(
      { runId, seq: claim.seq, attempt: claim.attempt, slot: claim.slot, claim: claim.claim },
      "admission",
    );
    expect(fenced).toEqual({ status: "refused", cause: "plan-mode" });
    expect(h.names(runId).at(-1)).toBe("launch-refused");
    h.policy.facts = "hold";

    await restartAndRecover(h);

    const events = journaled(h, runId);
    const unsent = eventsNamed(events, "launch-unsent");
    expect(unsent).toHaveLength(1);
    expect(unsent[0]?.event.payload).toMatchObject({ proof: "answer", reason: "plan-mode" });
    expect(pauseReason(h, runId)).toBe("plan-mode");
    const names = events.map(({ event }) => event.name);
    expect(names.indexOf("launch-refused")).toBeLessThan(names.indexOf("launch-unsent"));
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("a refusal at the creation boundary reads as unsent with its cause after a restart", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    const runId = await h.start(definitionId);
    const thread = new Gate();
    h.receiver.plan({ thread, creationFence: true });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await thread.reached;
    h.disable(definitionId);
    thread.open();
    await h.settle(runId);

    const before = journaled(h, runId).map(({ event }) => event.name);
    await restartAndRecover(h);

    const events = journaled(h, runId);
    expect(events.map(({ event }) => event.name)).toEqual(before);
    expect(eventsNamed(events, "launch-refused").map(({ event }) => event.payload)).toEqual([
      expect.objectContaining({ cause: "revoked", phase: "creation", by: "fence" }),
    ]);
    expect(eventsNamed(events, "launch-unsent").map(({ event }) => event.payload)).toEqual([
      expect.objectContaining({ proof: "answer", reason: "revoked" }),
    ]);
    expect(h.receiver.threads.size).toBe(0);
    expect(h.receiver.sends).toHaveLength(0);
    expect(h.driver.overlay(h.run(runId))).toBe("revoked");
  });

  it("a cancel aborts a creation in flight", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    const thread = new Gate();
    h.receiver.plan({ thread });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await thread.reached;
    const signal = h.receiver.creationSignals[0];
    expect(signal?.aborted).toBe(false);

    requireDone(
      h.driver.command({ kind: "cancel", runId, commandId: "cancel-1", principal: PERSON }),
    );
    await vi.waitFor(() => expect(signal?.aborted).toBe(true));
    thread.open();
    await h.settle(runId);
    expect(h.run(runId).ended?.payload.outcome).toBe("cancelled");
  });

  it("impossible histories (an acceptance after a journaled refusal, two acceptances for one claim) read as uncertain", async () => {
    const histories = {
      "an acceptance after a journaled refusal": (turnId: string, acceptedAt: UtcTimestamp) =>
        [
          { cause: "authority", phase: "admission", by: "fence" },
          { receipt: { mode: "work", turnId }, acceptedAt },
        ] as const,
      "two acceptances for one claim": (turnId: string, acceptedAt: UtcTimestamp) =>
        [
          { receipt: { mode: "work", turnId }, acceptedAt },
          { receipt: { mode: "work", turnId }, acceptedAt },
        ] as const,
    };

    for (const [label, build] of Object.entries(histories)) {
      const h = newHarness();
      const runId = await h.start(h.enable());
      const thread = new Gate();
      h.receiver.plan({ thread });
      h.script(runId).agent("triage", { brief: "Triage it." });
      await thread.reached;
      // The claim is journaled and the send never answers: a crash and restart leave only the journal.
      h.restart();
      const claim = h.run(runId).steps[0]?.attempts[0]?.claims[0];
      if (claim === undefined || claim.identity.mode !== "work") throw new Error("no work claim");
      const ref = { seq: claim.seq, attempt: claim.attempt, slot: claim.slot, claim: claim.claim };
      const [one, two] = build(claim.identity.turnId, h.clock.now() as UtcTimestamp);
      const drafts =
        "cause" in one
          ? ([
              { name: "launch-refused", payload: { ...ref, ...one } },
              { name: "launch-accepted", payload: { ...ref, ...two } },
            ] as const)
          : ([
              { name: "launch-accepted", payload: { ...ref, ...one } },
              { name: "launch-accepted", payload: { ...ref, ...two } },
            ] as const);
      h.store.appendRun(h.run(runId), drafts);

      const sendsBefore = h.receiver.sends.length;
      await h.driver.recoverAll();
      await h.driver.idle();

      const names = h.names(runId);
      expect(names.slice(-3), label).toEqual(["launch-uncertain", "step-settled", "paused"]);
      const settled = h.run(runId).steps[0]?.attempts[0]?.settled;
      expect(settled?.payload.outcome, label).toBe("unknown");
      expect(pauseReason(h, runId), label).toBe("unknown-outcome");
      expect(h.receiver.sends, label).toHaveLength(sendsBefore);
    }
  });

  it("a reply that cannot be read keeps the step open until it can be read", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    h.receiver.plan({ reply: "All good." });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await h.settle(runId);
    const turn = h.receiver.runningTurns()[0];
    if (turn === undefined) throw new Error("the agent step has no running turn");
    // The turn's end is journaled, so only the reply is left to read.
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

    h.receiver.readFails = true;
    const waiting = await h.driver.recover(runId);
    expect(waiting.waiting).toEqual(["evidence"]);
    expect(waiting.wakeAt).toBe(h.clock.in(30_000));
    expect(h.names(runId)).not.toContain("step-settled");
    expect(h.run(runId).steps[0]?.attempts[0]?.settled).toBeUndefined();

    h.receiver.readFails = false;
    h.clock.advance(30_000);
    await h.settle(runId);
    expect(h.run(runId).steps[0]?.attempts[0]?.settled?.payload).toMatchObject({
      outcome: "done",
      reply: "All good.",
    });
    expect(eventsNamed(journaled(h, runId), "step-settled")).toHaveLength(1);
  });

  it("Run again on a step that continues a thread claims it after an uncertain launch", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    h.receiver.plan({ reply: "One." });
    h.script(runId).agent("first", { brief: "One." });
    await h.settle(runId);
    const firstTurn = h.receiver.runningTurns()[0];
    if (firstTurn === undefined) throw new Error("the first step has no running turn");
    h.receiver.end(firstTurn.requestId, { kind: "completed" });
    await h.settle(runId);

    // The second step continues the first step's thread; its launch is accepted under another turn
    // id, so reading it back finds an identity conflict and the launch is uncertain.
    const replay = h.script(runId);
    replay.agent("first", { brief: "One." });
    h.receiver.plan({ conflictingTurn: true });
    replay.agent("second", { brief: "Two.", thread: scriptedWorkflowThreadRef(runId, 1, 1) });
    await h.settle(runId);
    expect(h.run(runId).pause?.payload.reason).toBe("unknown-outcome");
    expect(h.run(runId).steps[1]?.attempts[0]?.settled?.payload.outcome).toBe("unknown");
    const uncertainTurn = h.receiver.runningTurns()[0];
    if (uncertainTurn === undefined) throw new Error("the uncertain launch has no running turn");
    expect(h.receiver.sends).toHaveLength(2);

    // The person has seen the old turn end and runs the step again.
    h.receiver.end(uncertainTurn.requestId, { kind: "stopped" });
    requireDone(
      h.driver.command({
        kind: "run-again",
        runId,
        commandId: "run-again-1",
        principal: PERSON,
        pausedAt: pauseVersion(h, runId),
      }),
    );
    await h.settle(runId);

    const attempt = h.run(runId).steps[1]?.attempts[1];
    expect(attempt?.claims.map((claim) => `${claim.slot}:${claim.claim}`)).toEqual(["first:1"]);
    expect(attempt?.claims[0]?.accepted).toBeDefined();
    expect(attempt?.settled).toBeUndefined();
    expect(eventsNamed(journaled(h, runId), "launch-unsent")).toEqual([]);
    expect(h.run(runId).pause).toBeUndefined();
    expect(h.receiver.sends).toHaveLength(3);
  });

  it("a repeated Start from another principal, or an agent key reused with other input, is refused as reused", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    const input = { ticket: 1 };
    const person = {
      definitionId,
      input,
      origin: "person",
      commandId: "start-1",
      principal: PERSON,
    } as const;
    const started = h.driver.startRun(person);
    if (started.status !== "started") throw new Error("the first Start was refused");
    expect(started.repeated).toBe(false);

    // The same person repeats it: the first run answers.
    expect(h.driver.startRun(person)).toEqual({
      status: "started",
      runId: started.runId,
      repeated: true,
    });
    // The same id from a paired device, or with other input, is another request.
    expect(
      h.driver.startRun({ ...person, principal: { kind: "remote-device", deviceId: "device-1" } }),
    ).toEqual({ status: "refused", reason: "command-id-reused" });
    expect(h.driver.startRun({ ...person, input: { ticket: 2 } })).toEqual({
      status: "refused",
      reason: "command-id-reused",
    });

    const ownerThreadId = deterministicUuid("owner-thread");
    const agent = {
      definitionId,
      input,
      origin: "agent",
      key: "agent-key-1",
      ownerThreadId,
    } as const;
    const first = h.driver.startRun(agent);
    if (first.status !== "started") throw new Error("the agent's Start was refused");
    expect(first.repeated).toBe(false);
    expect(h.driver.startRun({ ...agent, input: { ticket: 2 } })).toEqual({
      status: "refused",
      reason: "key-reused",
    });
    expect(h.driver.startRun(agent)).toEqual({
      status: "started",
      runId: first.runId,
      repeated: true,
    });
    expect([...h.store.projection.runIds()].sort()).toEqual([started.runId, first.runId].sort());
  });

  it("a damaged run history admits only Cancel and launches nothing", async () => {
    const h = newHarness();
    const paused = await runPausedByRefusal(h, "review", "start-1");
    const unclaimed = await h.start(h.enable("triage"), "start-2");
    h.script(unclaimed).agent("triage", { brief: "Triage it." });
    h.policy.on = false;
    await h.driver.idle();
    expect(h.names(unclaimed).at(-1)).toBe("step-requested");
    const sends = h.receiver.sends.length;
    const started = h.host.activations.started.length;

    // An acceptance for a claim that was never made: nothing can be trusted about the launch.
    const damage = (runId: string) =>
      h.store.appendRun(h.run(runId), [
        {
          name: "launch-accepted",
          payload: {
            seq: 1,
            attempt: 1,
            slot: "first",
            claim: 9,
            receipt: { mode: "work", turnId: deterministicUuid("no-such-turn") },
            acceptedAt: h.clock.now() as UtcTimestamp,
          },
        },
      ]);
    damage(paused);
    damage(unclaimed);
    expect(h.run(paused).conflict).toBeDefined();
    expect(h.run(unclaimed).conflict).toBeDefined();

    // Nothing is claimed, sent or started, however often the runs are recovered.
    h.policy.on = true;
    const before = h.names(unclaimed);
    for (const runId of [paused, unclaimed]) await h.driver.recover(runId);
    await h.driver.recoverAll();
    await h.driver.idle();
    expect(h.names(unclaimed)).toEqual(before);
    expect(h.names(unclaimed)).not.toContain("launch-claimed");
    expect(h.names(paused).filter((name) => name === "launch-claimed")).toHaveLength(1);
    expect(h.receiver.sends).toHaveLength(sends);
    expect(h.host.activations.started).toHaveLength(started);
    expect(h.host.activations.current(unclaimed)).toBeUndefined();

    // Every answer to the pause is refused; only Cancel is admitted.
    for (const kind of ["continue", "retry", "run-again"] as const) {
      expect(
        h.driver.command({
          kind,
          runId: paused,
          commandId: `${kind}-1`,
          principal: PERSON,
          pausedAt: pauseVersion(h, paused),
        }),
      ).toEqual({ status: "refused", reason: "not-admitted" });
    }
    expect(
      h.driver.command({
        kind: "reauthorize",
        runId: paused,
        commandId: "reauthorize-1",
        principal: PERSON,
        pausedAt: pauseVersion(h, paused),
        revisionId: String(h.run(paused).started.revisionId),
        factsDigest: DIGEST,
      }),
    ).toEqual({ status: "refused", reason: "not-admitted" });
    expect(h.receiver.sends).toHaveLength(sends);

    for (const [runId, commandId] of [
      [paused, "cancel-1"],
      [unclaimed, "cancel-2"],
    ] as const) {
      requireDone(h.driver.command({ kind: "cancel", runId, commandId, principal: PERSON }));
      await h.settle(runId);
      expect(h.run(runId).ended?.payload.outcome).toBe("cancelled");
    }
    expect(h.names(unclaimed)).not.toContain("launch-claimed");
    expect(h.receiver.sends).toHaveLength(sends);
  });
});

describe("a Code step's new thread", () => {
  const FOLDER = "/Users/octant/.octant-worktrees/repo/left-behind";

  /** A checkout Project's run whose first step's creation left a folder, so it paused as checkout-pending. */
  async function pausedOnCheckout(h: ScriptedTestHarness): Promise<string> {
    h.receiver.checkoutProjects.add(PROJECT_ID);
    const runId = await h.start(h.enable());
    h.receiver.plan({ threadAnswer: { status: "checkout-pending", folders: [FOLDER] } });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await h.settle(runId);
    expect(pauseReason(h, runId)).toBe("checkout-pending");
    return runId;
  }

  it("a Code step claims a Code identity", async () => {
    const h = newHarness();
    h.receiver.checkoutProjects.add(PROJECT_ID);
    const runId = await h.start(h.enable());
    h.receiver.plan({ endsWith: { kind: "completed" } });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await h.settle(runId);

    const seed = `scripted-workflow-launch:${runId}:1:1:first:1`;
    expect(
      eventsNamed(journaled(h, runId), "launch-claimed").map(({ event }) => event.payload.identity),
    ).toEqual([
      {
        mode: "code",
        operationId: deterministicUuid(`${seed}:operation`),
        sessionId: deterministicUuid(`${seed}:session`),
      },
    ]);
    expect(h.names(runId)).toContain("launch-accepted");
  });

  it("a folder that cannot be removed pauses the run as checkout-pending and names it, and Continue creates once it is gone", async () => {
    const h = newHarness();
    const runId = await pausedOnCheckout(h);
    const thread = scriptedWorkflowNewThreadId(runId, 1, 1);
    expect(h.run(runId).pause?.payload.message).toContain(FOLDER);
    expect(h.receiver.threads.has(thread)).toBe(false);

    h.receiver.plan({ endsWith: { kind: "completed" } });
    requireDone(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "continue-1",
        principal: PERSON,
        pausedAt: pauseVersion(h, runId),
      }),
    );
    await h.settle(runId);

    expect(h.receiver.creationLog).toEqual([
      `prepare:${thread}`,
      `recover:${thread}`,
      `prepare:${thread}`,
    ]);
    expect(h.receiver.threads.has(thread)).toBe(true);
    expect(h.receiver.sends).toHaveLength(1);
  });

  it("a folder kept because it changed pauses the run with how to discard or keep it, not with Continue trying again", async () => {
    const h = newHarness();
    const runId = await pausedOnCheckout(h);
    h.receiver.recoveries.push({ status: "pending", folders: [FOLDER], kept: [FOLDER] });

    requireDone(
      h.driver.command({
        kind: "continue",
        runId,
        commandId: "continue-kept",
        principal: PERSON,
        pausedAt: pauseVersion(h, runId),
      }),
    );
    await h.settle(runId);

    expect(pauseReason(h, runId)).toBe("checkout-pending");
    const message = h.run(runId).pause?.payload.message;
    expect(message).toContain(`git worktree remove --force ${FOLDER}`);
    expect(message).toContain("Retry");
    expect(message).not.toContain("could not be removed");
    expect(message).not.toContain("Continue tries again");
  });

  it("a cancel names a kept folder as kept, not as one Octant removes when it next starts", async () => {
    const h = newHarness();
    const runId = await pausedOnCheckout(h);
    h.receiver.recoveries.push({ status: "pending", folders: [FOLDER], kept: [FOLDER] });

    requireDone(
      h.driver.command({ kind: "cancel", runId, commandId: "cancel-kept", principal: PERSON }),
    );
    await h.settle(runId);

    const reason = h.run(runId).ended?.payload.reason;
    expect(reason).toContain(`git worktree remove --force ${FOLDER}`);
    expect(reason).not.toContain("Octant removes it when it next starts");
  });

  it("an earlier creation is recovered before the step creates that thread again", async () => {
    const h = newHarness();
    h.receiver.checkoutProjects.add(PROJECT_ID);
    const runId = await h.start(h.enable());
    const thread = scriptedWorkflowNewThreadId(runId, 1, 1);
    h.receiver.plan({ threadRefusal: "draining" });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await h.settle(runId);
    expect(h.receiver.creationLog).toEqual([`prepare:${thread}`]);

    h.clock.advance(30_000);
    await h.settle(runId);

    expect(h.receiver.creationLog).toEqual([
      `prepare:${thread}`,
      `recover:${thread}`,
      `prepare:${thread}`,
    ]);
  });

  it("a recovery that cannot read waits and tries again", async () => {
    const h = newHarness();
    h.receiver.checkoutProjects.add(PROJECT_ID);
    const runId = await h.start(h.enable());
    const thread = scriptedWorkflowNewThreadId(runId, 1, 1);
    h.receiver.plan({ threadRefusal: "draining" });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await h.settle(runId);
    h.clock.advance(30_000);
    h.receiver.recoveries.push({ status: "read-failed", file: "/data/receipt.json" });
    const before = h.names(runId);

    const recovery = await h.driver.recover(runId);
    await h.driver.idle();

    expect(h.names(runId)).toEqual(before);
    expect(recovery.waiting).toContain("evidence");
    expect(recovery.wakeAt).toBe(new Date(Date.parse(h.clock.now()) + 30_000).toISOString());
    expect(h.receiver.creationLog).toEqual([`prepare:${thread}`, `recover:${thread}`]);

    h.clock.advance(30_000);
    await h.settle(runId);
    expect(h.receiver.creationLog).toEqual([
      `prepare:${thread}`,
      `recover:${thread}`,
      `recover:${thread}`,
      `prepare:${thread}`,
    ]);
  });

  it("a cancel before any replacement claim ends the run without waiting on a folder and names the folder left", async () => {
    const h = newHarness();
    const runId = await pausedOnCheckout(h);
    const thread = scriptedWorkflowNewThreadId(runId, 1, 1);
    h.receiver.recoveries.push({ status: "pending", folders: [FOLDER], kept: [] });

    requireDone(
      h.driver.command({ kind: "cancel", runId, commandId: "cancel-1", principal: PERSON }),
    );
    await h.settle(runId);

    expect(h.receiver.creationLog).toEqual([`prepare:${thread}`, `recover:${thread}`]);
    expect(h.run(runId).ended?.payload).toMatchObject({ outcome: "cancelled" });
    expect(h.run(runId).ended?.payload.reason).toContain(
      `This folder could not be removed. Octant removes it when it next starts: ${FOLDER}`,
    );
  });

  it("no creation recovery runs under an erasure barrier", async () => {
    const h = newHarness();
    const runId = await pausedOnCheckout(h);

    const erasure = await h.driver.quiesce({ kind: "project", projectId: PROJECT_ID });
    erasure.end();

    expect(h.run(runId).ended?.payload).toMatchObject({ outcome: "cancelled" });
    expect(h.receiver.creationLog.filter((entry) => entry.startsWith("recover:"))).toEqual([]);
  });

  it("a creation whose records cannot be read records nothing and is looked at again later", async () => {
    const h = newHarness();
    h.receiver.checkoutProjects.add(PROJECT_ID);
    const runId = await h.start(h.enable());
    h.receiver.plan({ threadAnswer: { status: "read-failed", file: "/data/receipt.json" } });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await h.driver.idle();
    const before = h.names(runId);

    const recovery = await h.driver.recover(runId);

    expect(h.names(runId)).toEqual(before);
    expect(recovery.waiting).toContain("evidence");
    expect(recovery.wakeAt).toBe(new Date(Date.parse(h.clock.now()) + 30_000).toISOString());
  });

  it("a Work step's claim keeps its Work identity", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable());
    h.receiver.plan({ endsWith: { kind: "completed" } });
    h.script(runId).agent("triage", { brief: "Triage it." });
    await h.settle(runId);

    const seed = `scripted-workflow-launch:${runId}:1:1:first:1`;
    expect(
      eventsNamed(journaled(h, runId), "launch-claimed").map(({ event }) => event.payload.identity),
    ).toEqual([
      {
        mode: "work",
        requestId: deterministicUuid(`${seed}:request`),
        turnId: deterministicUuid(`${seed}:turn`),
      },
    ]);
    expect(h.receiver.creationLog.filter((entry) => entry.startsWith("recover:"))).toEqual([]);
  });
});

describe("a start that meets a switch or a stop after its caller checked", () => {
  const start = (h: ScriptedTestHarness, definitionId: string, commandId = "start-1") =>
    h.driver.startRun({
      definitionId,
      input: {},
      origin: "person",
      commandId,
      principal: PERSON,
    });

  it("refuses a new start while Workflows is off, and still answers a repeat with its first outcome", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    const first = start(h, definitionId);
    if (first.status !== "started") throw new Error("the start was refused");
    h.policy.on = false;

    expect(start(h, definitionId, "start-2")).toEqual({
      status: "refused",
      reason: "workflows-off",
    });
    expect(start(h, definitionId)).toEqual({
      status: "started",
      runId: first.runId,
      repeated: true,
    });
    expect(h.store.projection.runIds()).toEqual([first.runId]);
  });

  it("answers a repeat with its first outcome after the workflow was disabled", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    const first = start(h, definitionId);
    if (first.status !== "started") throw new Error("the start was refused");
    h.disable(definitionId);

    expect(start(h, definitionId)).toEqual({
      status: "started",
      runId: first.runId,
      repeated: true,
    });
    expect(start(h, definitionId, "start-2")).toEqual({ status: "refused", reason: "not-enabled" });
  });

  it("starts no worker for a run it admits after the host stopped", async () => {
    const h = newHarness();
    const definitionId = h.enable();
    h.driver.close();

    expect(start(h, definitionId).status).toBe("started");
    await h.driver.idle();

    expect(h.host.activations.started).toHaveLength(0);
  });
});
