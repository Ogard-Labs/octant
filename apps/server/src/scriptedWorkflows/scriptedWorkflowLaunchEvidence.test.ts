import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NativeHarnessSessionView,
  THREAD_EXTERNAL_CONTENT_AGGREGATE,
  THREAD_EXTERNAL_CONTENT_EVENT_NAMES,
  decodeCodeOperationId,
  decodeCodeOperationResult,
  decodeThreadId,
  decodeEventActor,
  decodeHostAnswer,
  decodeProjectId,
  decodeShellBootstrap,
  decodeSpendCeilingCommandResult,
  decodeSpendCeilingSnapshot,
  type UtcTimestamp,
} from "@octant/contracts";
import type { ScriptedWorkflowRunEvent } from "@octant/contracts/scripted-workflows";
import { changeProjectLifecycle } from "@octant/domain/project-policy";
import { CodeOperationEventStore } from "../checkout/codeOperationEventStore";
import { OutlivingSessions } from "../providers/outlivingSessions";
import { ProviderService } from "../providers/providerService";
import { FolderThreadProjection } from "../folder/folderThreadProjection";
import { FolderTurnService, FolderTurnServiceError } from "../folder/folderTurnService";
import { Gate, type ScriptedTestScript } from "./scriptedTestScript.test-support";
import { scriptedWorkflowChildRunId } from "./scriptedWorkflowChildRun";
import { ExternalContentClearStore } from "../context/externalContentClearStore";
import {
  scriptedWorkflowNewThreadId,
  scriptedWorkflowThreadLinkId,
} from "./scriptedWorkflowEventStore";
import {
  RealWorkflowHost,
  git,
  heldReply,
  type RealWorkflowService,
} from "./scriptedWorkflowRealHost.test-support";
import { redactScriptedWorkflowValue } from "./scriptedWorkflowRedaction";

/*
 * Launch evidence through the real Work runtime. Work, its journal, its turn
 * projection and the provider path are real; the tests hold Work at a barrier
 * by wrapping the receiver's calls (thread creation, the turn start and its
 * fence), the provider's own reply, or a Work service call, and "crash" with
 * the host's restart. Every claim is read back from the workflow's journal and
 * from the provider's log, which lives outside the host.
 */

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const host of hosts.splice(0)) await host.close();
});

async function realHost(): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  await host.start();
  return host;
}

const PERSON = { kind: "local-user" } as const;
const WAIT = { timeout: 20_000, interval: 25 } as const;
const settled = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type EventName = ScriptedWorkflowRunEvent["name"];

function eventsNamed<N extends EventName>(
  host: RealWorkflowHost,
  runId: string,
  name: N,
): Array<Extract<ScriptedWorkflowRunEvent, { name: N }>> {
  return host.engine.store.projection
    .runEvents(runId)
    .filter(
      (event): event is Extract<ScriptedWorkflowRunEvent, { name: N }> => event.name === name,
    );
}

function runOf(host: RealWorkflowHost, runId: string) {
  const run = host.engine.store.readRun(runId);
  if (run === undefined) throw new Error(`no run ${runId}`);
  return run;
}

function linkedThreadId(host: RealWorkflowHost, runId: string): string | undefined {
  return host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1))
    ?.workflowLinkedThreadId;
}

/** The first claim's Work identity, as Work's own records name it. */
function firstClaim(host: RealWorkflowHost, runId: string) {
  const claim = runOf(host, runId).steps[0]?.attempts[0]?.claims[0];
  if (claim?.identity.mode !== "work") throw new Error("the step has no Work claim");
  return { claim, requestId: claim.identity.requestId, turnId: claim.identity.turnId };
}

/** Starts a run whose one agent step is `marker`'s brief. */
async function startAgent(
  host: RealWorkflowHost,
  marker: string,
  options: Readonly<Record<string, unknown>> = {},
) {
  const definitionId = host.enable();
  const runId = await host.startRun(definitionId);
  host.script(runId).agent("triage", { brief: `${marker} Label the report.`, ...options });
  return { definitionId, runId };
}

async function waitForEvent(host: RealWorkflowHost, runId: string, name: EventName) {
  await vi.waitFor(() => expect(host.names(runId)).toContain(name), WAIT);
}

/** A crash and the boot after it, once host start's workflow recovery has run. */
async function crash(host: RealWorkflowHost): Promise<void> {
  await host.restart();
  await host.boot.recovered;
  await host.engine.driver.idle();
}

/** Holds Work's thread creation: at the call, or once it has created the thread. */
function holdCreation(host: RealWorkflowHost, side: "before" | "after"): Gate {
  const gate = new Gate();
  const work = host.engine.host.work;
  const original = work.createThread;
  vi.spyOn(work, "createThread").mockImplementation(async (command) => {
    if (side === "before") await gate.arrive();
    await original(command);
    if (side === "after") await gate.arrive();
  });
  return gate;
}

interface StartTurnHooks {
  readonly before?: () => Promise<void>;
  /** Called with each fence question Work asks, before the workflow answers it. */
  readonly onFence?: (phase: string | undefined) => void;
  /** Called with the workflow's answer, before Work sees it. */
  readonly afterFence?: (phase: string | undefined, current: boolean) => void;
  readonly after?: () => Promise<void>;
}

/** Wraps Work's turn start so a test sees the fence's phases and holds the call at either end. */
function interceptStartTurn(host: RealWorkflowHost, hooks: StartTurnHooks) {
  const work = host.engine.host.work;
  const original = work.startTurn;
  return vi.spyOn(work, "startTurn").mockImplementation(async (command, options) => {
    await hooks.before?.();
    const admission = await original(command, {
      ...options,
      admissionCurrent: (phase) => {
        hooks.onFence?.(phase);
        const current = options.admissionCurrent?.(phase) ?? true;
        hooks.afterFence?.(phase, current);
        return current;
      },
    });
    await hooks.after?.();
    return admission;
  });
}

/** Runs `commit` once, at Work's first fence question in `phase`. */
function commitAtFence(
  host: RealWorkflowHost,
  phase: "admission" | "preparation",
  commit: () => void,
) {
  let done = false;
  return interceptStartTurn(host, {
    onFence: (asked) => {
      if (asked !== phase || done) return;
      done = true;
      commit();
    },
  });
}

/** Makes the workflow's appends of the named events fail while `failing.on` is set. */
function failAppends(host: RealWorkflowHost, names: ReadonlyArray<EventName>) {
  const failing = { on: true };
  const store = host.engine.store;
  const original = store.appendRun.bind(store);
  vi.spyOn(store, "appendRun").mockImplementation((run, drafts, actor) => {
    if (failing.on && drafts.some((draft) => names.includes(draft.name))) {
      throw new Error("The journal refused the append.");
    }
    return original(run, drafts, actor);
  });
  return failing;
}

/** Makes every read of the turn by `requestId` fail while `failing.on` is set, whichever boot reads it. */
function failTurnReads(requestId: string) {
  const failing = { on: true };
  const original = FolderTurnService.prototype.observeTurn;
  vi.spyOn(FolderTurnService.prototype, "observeTurn").mockImplementation(function (
    this: FolderTurnService,
    id,
  ) {
    if (failing.on && String(id) === requestId) return { status: "read-failed" };
    return original.call(this, id);
  });
  return failing;
}

/** Counts the workflow's reads of the turn by `requestId` through the receiver. */
function countTurnReads(host: RealWorkflowHost, requestId: string) {
  const work = host.engine.host.work;
  const original = work.observeTurn;
  const counted = { reads: 0 };
  vi.spyOn(work, "observeTurn").mockImplementation((id) => {
    if (id === requestId) counted.reads += 1;
    return original(id);
  });
  return counted;
}

type Column = "cancel" | "disable" | "switch-off" | "archive" | "erasure";

/** What an erasure column started, so the row's test can wait for it. */
const erasures = new WeakMap<RealWorkflowHost, Promise<unknown>>();
const barriers = new WeakMap<RealWorkflowHost, () => void>();

/**
 * Archives or unarchives the Project in the journal, in the same synchronous
 * step the Project service commits it with, so a test can land it inside one
 * of Work's synchronous fence questions.
 */
function setProjectLifecycle(
  host: RealWorkflowHost,
  lifecycle: "active" | "archived",
  projectId: string = host.projectId,
): void {
  const persistence = host.boot.persistence;
  const project = persistence.readProject(decodeProjectId(projectId));
  if (project === undefined) throw new Error("the Project is missing");
  const next = changeProjectLifecycle(project, lifecycle, new Date().toISOString() as UtcTimestamp);
  persistence.journal.append({
    aggregate: { aggregateType: "project", aggregateId: project.id },
    expectedVersion: project.version,
    events: [
      {
        eventId: randomUUID(),
        eventName: "project.lifecycle-changed@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000001" },
        occurredAt: new Date().toISOString(),
        payload: { project: next },
      },
    ],
  });
}

function commit(
  host: RealWorkflowHost,
  definitionId: string,
  runId: string,
  column: Column,
  synchronous = false,
): void {
  switch (column) {
    case "archive":
      setProjectLifecycle(host, "archived");
      return;
    case "erasure":
      // Work's fence questions are synchronous, so a commit inside one can only
      // raise the barrier the purge raises first; the purge itself runs after.
      if (synchronous) {
        barriers.set(
          host,
          host.engine.ownership.raiseBarrier({ kind: "project", projectId: host.projectId }),
        );
      } else {
        erasures.set(host, eraseProject(host));
      }
      return;
    case "cancel": {
      const outcome = host.engine.driver.command({
        kind: "cancel",
        runId,
        commandId: "cancel-1",
        principal: PERSON,
      });
      expect(outcome.status).toBe("done");
      return;
    }
    case "disable":
      host.disable(definitionId);
      return;
    case "switch-off":
      host.policy.on = false;
      return;
  }
}

async function archiveProject(host: RealWorkflowHost): Promise<void> {
  const projectId = decodeProjectId(host.projectId);
  const project = host.boot.persistence.readProject(projectId);
  if (project === undefined) throw new Error("the Project is missing");
  await host.boot.json("/api/projects/commands", "POST", {
    kind: "change-project-lifecycle",
    projectId: host.projectId,
    expectedVersion: project.version,
    lifecycle: "archived",
  });
}

function eraseProject(host: RealWorkflowHost) {
  return host.boot.json("/api/host-control/thread-purge", "POST", {
    scope: { kind: "project", projectId: host.projectId },
    confirm: true,
  });
}

async function markThreadDone(host: RealWorkflowHost, threadId: string): Promise<void> {
  const thread = host.engine.host.work.readThread(threadId);
  if (thread === undefined) throw new Error("the thread is missing");
  await host.boot.json("/api/work/threads/commands", "POST", {
    kind: THREAD_COMMAND.folder.confirmCompletion,
    threadId,
    expectedVersion: thread.version,
    deliveryTarget: thread.title,
  });
}

describe("a launch refused or deferred by the receiving service", () => {
  it("a refusal and draining are unsent", async () => {
    // Draining answers as a value: the claim is unsent and waits to be claimed again.
    const draining = await realHost();
    await draining.boot.json("/api/host-control/drain", "POST", { action: "drain", minutes: 1 });
    const drained = await startAgent(draining, "[fx:drain]");
    await waitForEvent(draining, drained.runId, "launch-unsent");
    expect(eventsNamed(draining, drained.runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "capacity",
    });
    expect(draining.names(drained.runId)).not.toContain("launch-accepted");
    expect(draining.turn(firstClaim(draining, drained.runId).requestId)).toBeUndefined();
    expect(runOf(draining, drained.runId).agentTurnsReserved).toBe(0);
    expect(draining.provider.requests).toHaveLength(0);

    // A refusal by Work's own standing check: the Project went away between creation and start.
    const refusing = await realHost();
    const gate = new Gate();
    interceptStartTurn(refusing, { before: () => gate.arrive() });
    const refused = await startAgent(refusing, "[fx:refuse]");
    await gate.reached;
    await archiveProject(refusing);
    gate.open();
    await waitForEvent(refusing, refused.runId, "launch-unsent");
    expect(eventsNamed(refusing, refused.runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "authority",
    });
    await vi.waitFor(
      () => expect(runOf(refusing, refused.runId).pause?.payload.reason).toBe("authority-changed"),
      WAIT,
    );
    expect(runOf(refusing, refused.runId).agentTurnsReserved).toBe(0);
    expect(refusing.provider.requests).toHaveLength(0);

    // The same refusal from Work's thread creation is an authority change too.
    const creating = await realHost();
    const creation = holdCreation(creating, "before");
    const uncreated = await startAgent(creating, "[fx:uncreated]");
    await creation.reached;
    await archiveProject(creating);
    creation.open();
    await waitForEvent(creating, uncreated.runId, "launch-unsent");
    expect(eventsNamed(creating, uncreated.runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "authority",
    });
    await vi.waitFor(
      () =>
        expect(runOf(creating, uncreated.runId).pause?.payload.reason).toBe("authority-changed"),
      WAIT,
    );
    expect(creating.provider.requests).toHaveLength(0);
  }, 120_000);

  it("a stale answer waits for the thread only while it is busy, and otherwise pauses the run with one claim", async () => {
    // A changed binding, folder or model also answers stale, and no wait clears it.
    const changed = await realHost();
    vi.spyOn(FolderTurnService.prototype, "startHostTurn").mockRejectedValueOnce(
      new FolderTurnServiceError({
        category: "stale",
        message: "The Project folder changed. Reload and try again.",
      }),
    );
    const refused = await startAgent(changed, "[fx:stale]");
    await vi.waitFor(
      () => expect(runOf(changed, refused.runId).pause?.payload.reason).toBe("turn-refused"),
      WAIT,
    );
    await changed.settle(refused.runId);
    expect(eventsNamed(changed, refused.runId, "launch-claimed")).toHaveLength(1);
    expect(eventsNamed(changed, refused.runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "turn-refused",
    });
    expect(changed.provider.requests).toHaveLength(0);
    vi.restoreAllMocks();

    // A compaction that starts while the send is under way holds the thread for now.
    const compacted = await realHost();
    let compacting = false;
    vi.spyOn(FolderTurnService.prototype, "holdsThreadForNow").mockImplementation(() => compacting);
    vi.spyOn(FolderTurnService.prototype, "startHostTurn").mockImplementationOnce(async () => {
      compacting = true;
      throw new FolderTurnServiceError({
        category: "stale",
        message: "This session is being compacted. Send again when it finishes.",
      });
    });
    const waiting = await startAgent(compacted, "[fx:compacting]");
    await waitForEvent(compacted, waiting.runId, "launch-unsent");
    expect(eventsNamed(compacted, waiting.runId, "launch-unsent")[0]?.payload).toMatchObject({
      reason: "thread-busy",
    });
    // While the compaction runs, the claim waits and nothing more is claimed.
    await compacted.settle(waiting.runId);
    expect(eventsNamed(compacted, waiting.runId, "launch-claimed")).toHaveLength(1);
    expect(runOf(compacted, waiting.runId).pause).toBeUndefined();

    compacting = false;
    await vi.waitFor(async () => {
      await compacted.settle(waiting.runId);
      expect(compacted.names(waiting.runId)).toContain("step-settled");
    }, WAIT);
    expect(eventsNamed(compacted, waiting.runId, "launch-claimed")).toHaveLength(2);
    expect(compacted.provider.requestsMarked("[fx:compacting]")).toHaveLength(1);
  }, 90_000);

  it("a fenced refusal journals its cause before Work answers, and reads the same after a crash", async () => {
    const host = await realHost();
    const answered: string[][] = [];
    // The fence answers Work synchronously; what the journal held at that moment is what a crash would keep.
    let runId = "";
    let off = false;
    interceptStartTurn(host, {
      onFence: (phase) => {
        if (phase === "admission" && !off) {
          off = true;
          host.policy.on = false;
        }
      },
      afterFence: (phase, current) => {
        if (phase === "admission" && !current) answered.push(host.names(runId));
      },
    });
    const unsentBlocked = failAppends(host, ["launch-unsent"]);
    const started = await startAgent(host, "[fx:fence]");
    runId = started.runId;
    await vi.waitFor(() => expect(answered).toHaveLength(1), WAIT);
    expect(answered[0]).toContain("launch-refused");
    expect(answered[0]).not.toContain("launch-unsent");

    // Crash before the workflow recorded the answer: only the fence's own record is left.
    await settled(200);
    expect(host.names(runId)).toContain("launch-refused");
    expect(host.names(runId)).not.toContain("launch-unsent");
    unsentBlocked.on = false;
    await crash(host);

    expect(eventsNamed(host, runId, "launch-refused")).toHaveLength(1);
    expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "suspended",
      phase: "admission",
    });
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "suspended",
    });
    expect(host.provider.requests).toHaveLength(0);
    expect(runOf(host, runId).agentTurnsReserved).toBe(0);

    // Switch-on claims again, and the one turn that follows is the only provider request.
    host.policy.on = true;
    await host.settle(runId);
    await waitForEvent(host, runId, "step-settled");
    expect(host.provider.requestsMarked("[fx:fence]")).toHaveLength(1);
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(2);
  }, 90_000);

  it("a thread marked Done during preparation pauses the run as thread-changed", async () => {
    const host = await realHost();
    const gate = new Gate();
    interceptStartTurn(host, { before: () => gate.arrive() });
    const { runId } = await startAgent(host, "[fx:done]");
    await gate.reached;
    const threadId = linkedThreadId(host, runId);
    if (threadId === undefined) throw new Error("the step's thread is not linked");
    await markThreadDone(host, threadId);
    gate.open();

    await waitForEvent(host, runId, "launch-unsent");
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "thread-changed",
    });
    await vi.waitFor(
      () => expect(runOf(host, runId).pause?.payload.reason).toBe("thread-changed"),
      WAIT,
    );
    expect(host.engine.host.work.readThread(threadId)?.completionConfirmed).toBe(true);
    expect(host.engine.host.work.turnsOnThread(threadId)).toHaveLength(0);
    expect(host.provider.requests).toHaveLength(0);
    expect(runOf(host, runId).agentTurnsReserved).toBe(0);
  }, 60_000);

  it("a restart before turn-accepted is unsent, after it accepted", async () => {
    // Before: the claim and its thread exist, Work has accepted nothing.
    const before = await realHost();
    const gate = new Gate();
    interceptStartTurn(before, { before: () => gate.arrive() });
    const unsent = await startAgent(before, "[fx:before-accept]");
    await gate.reached;
    expect(before.names(unsent.runId)).not.toContain("launch-accepted");
    await crash(before);
    await waitForEvent(before, unsent.runId, "step-settled");
    expect(eventsNamed(before, unsent.runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "absent",
    });
    // The next claim adopts the thread the first created and sends the turn once.
    expect(eventsNamed(before, unsent.runId, "launch-claimed")).toHaveLength(2);
    expect(before.provider.requestsMarked("[fx:before-accept]")).toHaveLength(1);
    const threadId = linkedThreadId(before, unsent.runId);
    expect(before.engine.host.work.turnsOnThread(String(threadId))).toHaveLength(1);

    // After: Work accepted the turn and its provider request is out.
    const after = await realHost();
    const held = heldReply();
    after.provider.respond = () => held.reply;
    const accepted = await startAgent(after, "[fx:after-accept]");
    await vi.waitFor(
      () => expect(after.provider.requestsMarked("[fx:after-accept]")).toHaveLength(1),
      WAIT,
    );
    await crash(after);
    held.release({ kind: "text", text: "Too late." });
    expect(eventsNamed(after, accepted.runId, "launch-unsent")).toHaveLength(0);
    expect(eventsNamed(after, accepted.runId, "launch-accepted")).toHaveLength(1);
    expect(eventsNamed(after, accepted.runId, "launch-claimed")).toHaveLength(1);
    expect(eventsNamed(after, accepted.runId, "turn-ended")[0]?.payload.outcome).toBe("cut-off");
    expect(runOf(after, accepted.runId).pause?.payload.reason).toBe("cut-off");
    expect(after.provider.requestsMarked("[fx:after-accept]")).toHaveLength(1);
  }, 120_000);

  it("Disable during preparation of an accepted turn refuses it before the provider request and gives its turn back", async () => {
    const host = await realHost();
    let definitionId = "";
    let runId = "";
    commitAtFence(host, "preparation", () => host.disable(definitionId));
    const started = await startAgent(host, "[fx:disable]");
    definitionId = started.definitionId;
    runId = started.runId;
    await vi.waitFor(() => expect(eventsNamed(host, runId, "turn-ended")).toHaveLength(1), WAIT);
    const { requestId } = firstClaim(host, runId);
    expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "revoked",
      phase: "preparation",
    });
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(1);
    expect(eventsNamed(host, runId, "turn-ended")[0]?.payload).toMatchObject({
      outcome: "refused",
      refusedBecause: "revoked",
    });
    expect(host.turn(requestId)).toMatchObject({
      status: "failed",
      failure: { cause: "admission-withdrawn" },
    });
    expect(host.provider.requests).toHaveLength(0);
    expect(runOf(host, runId).agentTurnsReserved).toBe(0);
    expect(host.names(runId)).not.toContain("step-settled");
    expect(host.engine.driver.overlay(runOf(host, runId))).toBe("revoked");
  }, 60_000);

  it("a crash after that refusal was journaled reads refused once, before and after Work wrote its failure, with zero provider requests", async () => {
    // Before: Work never wrote the withdrawal, so its restart settlement records an interruption.
    const before = await realHost();
    let beforeDefinition = "";
    commitAtFence(before, "preparation", () => before.disable(beforeDefinition));
    const journal = before.engine.host.journal;
    const append = journal.append.bind(journal);
    vi.spyOn(journal, "append").mockImplementation((input, options) => {
      if (JSON.stringify(input).includes("admission-withdrawn")) {
        throw new Error("The journal refused the append.");
      }
      return append(input, options);
    });
    const unwritten = await startAgent(before, "[fx:crash-before]");
    beforeDefinition = unwritten.definitionId;
    await waitForEvent(before, unwritten.runId, "launch-refused");
    await waitForEvent(before, unwritten.runId, "launch-accepted");
    const beforeRequestId = firstClaim(before, unwritten.runId).requestId;
    expect(before.turn(beforeRequestId)?.status).toBe("running");
    await crash(before);
    await vi.waitFor(
      () => expect(eventsNamed(before, unwritten.runId, "turn-ended")).toHaveLength(1),
      WAIT,
    );
    expect(before.turn(beforeRequestId)).toMatchObject({
      status: "failed",
      failure: { cause: "restart" },
    });
    expect(eventsNamed(before, unwritten.runId, "turn-ended")[0]?.payload).toMatchObject({
      outcome: "refused",
      refusedBecause: "revoked",
    });
    expect(before.provider.requests).toHaveLength(0);
    expect(runOf(before, unwritten.runId).agentTurnsReserved).toBe(0);

    // After: Work wrote the withdrawal, and the workflow had not yet recorded the end.
    const after = await realHost();
    let afterDefinition = "";
    commitAtFence(after, "preparation", () => after.disable(afterDefinition));
    const endBlocked = failAppends(after, ["turn-ended"]);
    const written = await startAgent(after, "[fx:crash-after]");
    afterDefinition = written.definitionId;
    await waitForEvent(after, written.runId, "launch-refused");
    await vi.waitFor(
      () =>
        expect(after.turn(firstClaim(after, written.runId).requestId)).toMatchObject({
          status: "failed",
          failure: { cause: "admission-withdrawn" },
        }),
      WAIT,
    );
    expect(after.names(written.runId)).not.toContain("turn-ended");
    endBlocked.on = false;
    await crash(after);
    await vi.waitFor(
      () => expect(eventsNamed(after, written.runId, "turn-ended")).toHaveLength(1),
      WAIT,
    );
    expect(eventsNamed(after, written.runId, "turn-ended")[0]?.payload).toMatchObject({
      outcome: "refused",
      refusedBecause: "revoked",
    });
    expect(after.turn(firstClaim(after, written.runId).requestId)?.failure?.cause).toBe(
      "admission-withdrawn",
    );
    expect(after.provider.requests).toHaveLength(0);
    expect(runOf(after, written.runId).agentTurnsReserved).toBe(0);
  }, 120_000);

  it("a refusal whose record failed is never dispatched", async () => {
    // At admission: the refusal is not journaled, so Work is refused without a cause.
    const admission = await realHost();
    const recordBlocked = failAppends(admission, ["launch-refused"]);
    commitAtFence(admission, "admission", () => {
      admission.policy.on = false;
    });
    const refused = await startAgent(admission, "[fx:unrecorded]");
    await waitForEvent(admission, refused.runId, "launch-unsent");
    expect(eventsNamed(admission, refused.runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "unknown",
    });
    expect(admission.names(refused.runId)).not.toContain("launch-refused");
    await settled(300);
    expect(admission.provider.requests).toHaveLength(0);
    expect(runOf(admission, refused.runId).agentTurnsReserved).toBe(0);

    // The next claim, once the record can be written, sends the one turn.
    recordBlocked.on = false;
    admission.policy.on = true;
    await admission.settle(refused.runId);
    await waitForEvent(admission, refused.runId, "step-settled");
    expect(admission.provider.requestsMarked("[fx:unrecorded]")).toHaveLength(1);

    // In preparation: the accepted turn is withdrawn before its provider request all the same.
    const preparation = await realHost();
    preparation.provider.respond = () => ({ kind: "text", text: "Done." });
    const preparationBlocked = failAppends(preparation, ["launch-refused"]);
    commitAtFence(preparation, "preparation", () => {
      preparation.policy.on = false;
    });
    const withdrawn = await startAgent(preparation, "[fx:unrecorded-prep]");
    await waitForEvent(preparation, withdrawn.runId, "turn-ended");
    expect(preparation.names(withdrawn.runId)).not.toContain("launch-refused");
    expect(preparation.turn(firstClaim(preparation, withdrawn.runId).requestId)).toMatchObject({
      status: "failed",
      failure: { cause: "admission-withdrawn" },
    });
    await settled(300);
    expect(preparation.provider.requests).toHaveLength(0);
    expect(runOf(preparation, withdrawn.runId).agentTurnsReserved).toBe(0);
    preparationBlocked.on = false;
  }, 120_000);
});

describe("a claim whose thread may not exist", () => {
  it("a crash after the claim and before thread creation is unsent, and the next claim creates the thread", async () => {
    const host = await realHost();
    const gate = holdCreation(host, "before");
    const { runId } = await startAgent(host, "[fx:no-thread]");
    await gate.reached;
    expect(linkedThreadId(host, runId)).toBeUndefined();
    await crash(host);

    await waitForEvent(host, runId, "step-settled");
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "absent",
    });
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(2);
    const threadId = linkedThreadId(host, runId);
    expect(host.engine.host.work.readThread(String(threadId))).toBeDefined();
    expect(host.engine.host.work.turnsOnThread(String(threadId))).toHaveLength(1);
    expect(host.provider.requestsMarked("[fx:no-thread]")).toHaveLength(1);
  }, 90_000);

  it("a linked thread missing with no recorded purge is uncertain", async () => {
    const host = await realHost();
    const gate = new Gate();
    interceptStartTurn(host, { before: () => gate.arrive() });
    const { runId } = await startAgent(host, "[fx:missing-thread]");
    await gate.reached;
    const threadId = linkedThreadId(host, runId);
    expect(threadId).toBeDefined();
    // On the next start the thread is gone, and nothing recorded a purge of it.
    const read = FolderThreadProjection.prototype.read;
    vi.spyOn(FolderThreadProjection.prototype, "read").mockImplementation(function (
      this: FolderThreadProjection,
      id,
    ) {
      return String(id) === threadId ? undefined : read.call(this, id);
    });
    await crash(host);

    await waitForEvent(host, runId, "launch-uncertain");
    expect(eventsNamed(host, runId, "launch-uncertain")[0]?.payload.message).toBe(
      "The step's thread is missing and no purge is recorded.",
    );
    expect(host.names(runId)).not.toContain("launch-unsent");
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(host.provider.requests).toHaveLength(0);
  }, 90_000);
});

describe("a lookup of a claim's evidence", () => {
  it("a lookup is not used while a send or preparation is in flight", async () => {
    // A send in flight: Work has not begun the turn's preparation.
    const sending = await realHost();
    const sendGate = new Gate();
    const sendStart = interceptStartTurn(sending, { before: () => sendGate.arrive() });
    const sent = await startAgent(sending, "[fx:in-flight]");
    await sendGate.reached;
    const sendRequestId = firstClaim(sending, sent.runId).requestId;
    const sendReads = countTurnReads(sending, sendRequestId);
    for (let pass = 0; pass < 3; pass += 1) await sending.engine.driver.recover(sent.runId);
    expect(sendReads.reads).toBe(0);
    expect(sending.names(sent.runId)).not.toContain("launch-unsent");
    sendGate.open();
    await waitForEvent(sending, sent.runId, "step-settled");
    expect(sendStart).toHaveBeenCalledTimes(1);
    expect(sending.provider.requestsMarked("[fx:in-flight]")).toHaveLength(1);

    // Preparation in flight: Work accepted the turn, but its answer has not reached the workflow.
    const preparing = await realHost();
    const held = heldReply();
    preparing.provider.respond = () => held.reply;
    const answerGate = new Gate();
    const preparationStart = interceptStartTurn(preparing, {
      after: async () => {
        await vi.waitFor(
          () => expect(preparing.provider.requestsMarked("[fx:preparing]")).toHaveLength(1),
          WAIT,
        );
        await answerGate.arrive();
      },
    });
    const prepared = await startAgent(preparing, "[fx:preparing]");
    await answerGate.reached;
    const preparingReads = countTurnReads(
      preparing,
      firstClaim(preparing, prepared.runId).requestId,
    );
    for (let pass = 0; pass < 3; pass += 1) await preparing.engine.driver.recover(prepared.runId);
    expect(preparingReads.reads).toBe(0);
    expect(preparing.names(prepared.runId)).not.toContain("launch-accepted");
    answerGate.open();
    await waitForEvent(preparing, prepared.runId, "launch-accepted");
    held.release({ kind: "text", text: "Done." });
    await waitForEvent(preparing, prepared.runId, "step-settled");
    expect(preparationStart).toHaveBeenCalledTimes(1);
    expect(preparing.provider.requestsMarked("[fx:preparing]")).toHaveLength(1);
  }, 120_000);

  it("a failed or partial read is never proof", async () => {
    const host = await realHost();
    const gate = new Gate();
    interceptStartTurn(host, { before: () => gate.arrive() });
    const { runId } = await startAgent(host, "[fx:read-failed]");
    await gate.reached;
    const { requestId } = firstClaim(host, runId);
    const reads = failTurnReads(requestId);
    await crash(host);

    // With the read failing, the claim has no evidence either way: no proof, no second claim, no pause.
    for (let pass = 0; pass < 3; pass += 1) {
      const recovery = await host.engine.driver.recover(runId);
      expect(recovery.waiting).toContain("evidence");
    }
    const names = host.names(runId);
    expect(names).not.toContain("launch-unsent");
    expect(names).not.toContain("launch-uncertain");
    expect(names).not.toContain("launch-accepted");
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(runOf(host, runId).pause).toBeUndefined();
    expect(host.provider.requests).toHaveLength(0);

    // A read that completes is proof: the turn never existed, so the claim is unsent.
    reads.on = false;
    await host.settle(runId);
    await waitForEvent(host, runId, "step-settled");
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.proof).toBe("absent");
    expect(host.provider.requestsMarked("[fx:read-failed]")).toHaveLength(1);
  }, 90_000);

  it("a read that keeps failing past the deadline keeps the claim open and interrupts its turn, and never makes it uncertain", async () => {
    const host = await realHost();
    const held = heldReply();
    host.provider.respond = () => held.reply;
    const answerGate = new Gate();
    interceptStartTurn(host, {
      after: async () => {
        await vi.waitFor(
          () => expect(host.provider.requestsMarked("[fx:past-deadline]")).toHaveLength(1),
          WAIT,
        );
        await answerGate.arrive();
      },
    });
    const { runId } = await startAgent(host, "[fx:past-deadline]", { timeout: "1 second" });
    await answerGate.reached;
    const { requestId } = firstClaim(host, runId);
    const reads = failTurnReads(requestId);
    const stopRequests: unknown[] = [];
    const stopTurn = FolderTurnService.prototype.cancelFirstTurn;
    vi.spyOn(FolderTurnService.prototype, "cancelFirstTurn").mockImplementation(function (
      this: FolderTurnService,
      windowId,
      command,
    ) {
      stopRequests.push(command);
      return stopTurn.call(this, windowId, command);
    });
    await crash(host);

    await settled(1_300);
    for (let pass = 0; pass < 3; pass += 1) await host.engine.driver.recover(runId);
    expect(host.names(runId)).not.toContain("launch-uncertain");
    expect(host.names(runId)).not.toContain("step-settled");
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(runOf(host, runId).pause?.payload.reason).not.toBe("unknown-outcome");
    // The claim's turn is stopped by identity while its read keeps failing.
    expect(JSON.stringify(stopRequests)).toContain(requestId);

    reads.on = false;
    await host.settle(runId);
    await host.settle(runId);
    expect(host.names(runId)).not.toContain("launch-uncertain");
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    held.release({ kind: "text", text: "Too late." });
  }, 90_000);

  it("a read delayed past the deadline makes no replacement claim, and the acceptance it then reveals is recorded and drained, its hold kept until the turn ends", async () => {
    const host = await realHost();
    const held = heldReply();
    host.provider.respond = () => held.reply;
    // The answer is lost after Work accepted the turn: the workflow has no evidence from its send.
    // It is lost only once reads fail, or the workflow would find the turn by reading it.
    const lost = new Gate();
    interceptStartTurn(host, {
      after: async () => {
        await vi.waitFor(
          () => expect(host.provider.requestsMarked("[fx:delayed]")).toHaveLength(1),
          WAIT,
        );
        await lost.arrive();
        throw new Error("The answer was lost.");
      },
    });
    const output = {
      type: "object",
      properties: { label: { type: "string" } },
      required: ["label"],
      additionalProperties: false,
    };
    const { runId } = await startAgent(host, "[fx:delayed]", {
      timeout: "1 second",
      output,
    });
    await lost.reached;
    const { requestId } = firstClaim(host, runId);
    const threadId = linkedThreadId(host, runId);
    if (threadId === undefined) throw new Error("the step's thread is not linked");
    const reads = failTurnReads(requestId);
    lost.open();
    // The stop waits at Work, so the turn still runs until the test opens the gate.
    const stop = new Gate();
    const stopRequested: string[] = [];
    const cancelTurn = FolderTurnService.prototype.cancelFirstTurn;
    vi.spyOn(FolderTurnService.prototype, "cancelFirstTurn").mockImplementation(async function (
      this: FolderTurnService,
      windowId,
      command,
    ) {
      stopRequested.push(
        typeof command === "object" && command !== null && "requestId" in command
          ? String(command.requestId)
          : "",
      );
      await stop.arrive();
      return cancelTurn.call(this, windowId, command);
    });

    await settled(1_400);
    // Not awaited: past the deadline the workflow stops the claim's turn by
    // identity on its linked thread, though it cannot read it, and that stop
    // waits at the gate.
    void host.engine.driver.recover(runId);
    await vi.waitFor(() => expect(stopRequested).toEqual([requestId]), {
      timeout: 3_000,
      interval: 25,
    });
    // Unread, the claim proves nothing: no replacement claim and no settlement.
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(host.names(runId)).not.toContain("launch-accepted");
    expect(host.names(runId)).not.toContain("step-settled");
    // Nothing else writes to the thread's expectation while the turn may still run.
    const other = {
      key: "another-writer",
      turnId: "another-turn",
      redact: redactScriptedWorkflowValue,
      maxValueBytes: 1024,
      admit: () => "not-recorded" as const,
    };
    expect(host.engine.host.structuredOutputs.hold(threadId, other, output)).toBe("busy");

    reads.on = false;
    stop.open();
    await host.engine.driver.recover(runId);
    await waitForEvent(host, runId, "launch-accepted");
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    await waitForEvent(host, runId, "turn-ended");
    await host.settle(runId);
    await waitForEvent(host, runId, "step-settled");
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(eventsNamed(host, runId, "step-settled")[0]?.payload.outcome).toBe("timed-out");
    expect(host.engine.host.structuredOutputs.hold(threadId, other, output)).toBe("held");
    host.engine.host.structuredOutputs.release(threadId, other.key);
    held.release({ kind: "text", text: "Too late." });
  }, 90_000);
});

describe("a crash around the provider request", () => {
  it("a crash just before the provider request leaves zero requests in the provider's log, and one just after leaves exactly one", async () => {
    // Just before: the request is held on the way to the provider.
    const before = await realHost();
    const realFetch = globalThis.fetch;
    const chat = new Gate();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      // Only the turn's own request: Octant's capability probe goes to the same path.
      if (
        url.startsWith(before.provider.baseUrl) &&
        url.endsWith("/api/chat") &&
        typeof init?.body === "string" &&
        init.body.includes("[fx:before-request]")
      ) {
        await chat.arrive();
      }
      return realFetch(input, init);
    });
    const unreached = await startAgent(before, "[fx:before-request]");
    await chat.reached;
    expect(before.provider.requests).toHaveLength(0);
    fetchSpy.mockRestore();
    await crash(before);
    expect(before.provider.requests).toHaveLength(0);
    expect(eventsNamed(before, unreached.runId, "launch-accepted")).toHaveLength(1);
    expect(runOf(before, unreached.runId).pause?.payload.reason).toBe("cut-off");

    // Just after: the provider logged the request and is still working on it.
    const after = await realHost();
    const held = heldReply();
    after.provider.respond = () => held.reply;
    const reached = await startAgent(after, "[fx:after-request]");
    await vi.waitFor(() => expect(after.provider.requests).toHaveLength(1), WAIT);
    await crash(after);
    held.release({ kind: "text", text: "Too late." });
    await settled(300);
    expect(after.provider.requests).toHaveLength(1);
    expect(eventsNamed(after, reached.runId, "launch-claimed")).toHaveLength(1);
    expect(runOf(after, reached.runId).pause?.payload.reason).toBe("cut-off");
  }, 120_000);

  it("a turn whose agent is closed while the host still writes is left for the restart, not recorded as failed", async () => {
    const host = await realHost();
    const held = heldReply();
    host.provider.respond = () => held.reply;
    const { runId } = await startAgent(host, "[fx:slow-stop]");
    await vi.waitFor(() => expect(host.provider.requests).toHaveLength(1), WAIT);
    const { requestId } = firstClaim(host, runId);
    // Closing the agents ends their turns a moment later, usually on a journal
    // that has closed too. Waiting there lets each turn end while it is open.
    const closeAgents = OutlivingSessions.prototype.close;
    vi.spyOn(OutlivingSessions.prototype, "close").mockImplementation(async function (
      this: OutlivingSessions,
    ) {
      await closeAgents.call(this);
      await settled(300);
    });
    await crash(host);
    held.release({ kind: "text", text: "Too late." });

    expect(host.turn(requestId)?.failure?.cause).toBe("restart");
    expect(runOf(host, runId).pause?.payload.reason).toBe("cut-off");
  }, 90_000);
});

describe("which of two events wins", () => {
  it("a deadline that passes at the fence settles timed out", async () => {
    const host = await realHost();
    const gate = new Gate();
    interceptStartTurn(host, { before: () => gate.arrive() });
    const { runId } = await startAgent(host, "[fx:expired]", { timeout: "1 second" });
    await gate.reached;
    await settled(1_300);
    gate.open();

    await waitForEvent(host, runId, "step-settled");
    expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "expired",
      phase: "admission",
    });
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.reason).toBe("expired");
    expect(eventsNamed(host, runId, "step-settled")[0]?.payload.outcome).toBe("timed-out");
    expect(host.provider.requests).toHaveLength(0);
    expect(runOf(host, runId).agentTurnsReserved).toBe(0);
  }, 60_000);

  it("startup with an ended run interrupts its accepted turn", async () => {
    const host = await realHost();
    const held = heldReply();
    host.provider.respond = () => held.reply;
    const { runId } = await startAgent(host, "[fx:ended]");
    await vi.waitFor(
      () => expect(host.provider.requestsMarked("[fx:ended]")).toHaveLength(1),
      WAIT,
    );
    const { requestId } = firstClaim(host, runId);
    host.engine.store.appendRun(runOf(host, runId), [
      { name: "run-ended", payload: { outcome: "cancelled" } },
    ]);
    await crash(host);
    held.release({ kind: "text", text: "Too late." });

    // Work's own start has already settled the turn the crash cut off, so no live turn is left to stop.
    await vi.waitFor(() => expect(eventsNamed(host, runId, "turn-ended")).toHaveLength(1), WAIT);
    expect(host.turn(requestId)?.status).toBe("failed");
    expect(host.engine.host.work.threadBusy(String(linkedThreadId(host, runId)))).toBe(false);
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(runOf(host, runId).ended?.payload.outcome).toBe("cancelled");
    expect(host.provider.requests).toHaveLength(1);
  }, 90_000);
});

type Row = "before-creation" | "after-creation" | "fence" | "acceptance" | "dispatch" | "receipt";

interface Cell {
  readonly runId: string;
  readonly definitionId: string;
  readonly script: ScriptedTestScript;
  readonly held: ReturnType<typeof heldReply>;
  /** Lets whatever the row held go on. */
  readonly release: () => void;
}

const MARKER = "[fx:grid]";

/** Starts a run with one agent step and commits the column's event at the row's moment. */
async function arrive(host: RealWorkflowHost, row: Row, column: Column): Promise<Cell> {
  const held = heldReply();
  host.provider.respond = () => held.reply;
  let gate = new Gate();
  let release = () => gate.open();
  const definitionId = host.enable();
  const runId = await host.startRun(definitionId);
  const now = () => commit(host, definitionId, runId, column, row === "acceptance");
  switch (row) {
    case "before-creation":
      gate = holdCreation(host, "before");
      break;
    case "after-creation":
      gate = holdCreation(host, "after");
      break;
    case "fence":
      interceptStartTurn(host, { before: () => gate.arrive() });
      break;
    case "acceptance":
      // The last fence question before the provider request: Work accepted the turn already.
      commitAtFence(host, "preparation", now);
      release = () => undefined;
      break;
    case "dispatch":
      release = () => undefined;
      break;
    case "receipt":
      // The provider request is out before the answer reaches the workflow.
      interceptStartTurn(host, {
        after: async () => {
          await vi.waitFor(
            () => expect(host.provider.requestsMarked(MARKER)).toHaveLength(1),
            WAIT,
          );
          await gate.arrive();
        },
      });
      break;
  }
  const script = host.script(runId);
  script.agent("triage", { brief: `${MARKER} Label the report.` });
  if (row === "dispatch") {
    await vi.waitFor(() => expect(host.provider.requestsMarked(MARKER)).toHaveLength(1), WAIT);
    now();
  } else if (row !== "acceptance") {
    await gate.reached;
    now();
  }
  return { runId, definitionId, script, held, release: () => release() };
}

const BEFORE_ACCEPTANCE: ReadonlyArray<Row> = ["before-creation", "after-creation", "fence"];
const AFTER_DISPATCH: ReadonlyArray<Row> = ["dispatch", "receipt"];
const REFUSAL_CAUSE = {
  cancel: "cancelled",
  disable: "revoked",
  "switch-off": "suspended",
} as const;

describe("each of cancel, Disable and switch-off on both sides of creation, the fence, acceptance, dispatch and receipt has its table outcome", () => {
  const cells = (
    [...BEFORE_ACCEPTANCE, "acceptance", ...AFTER_DISPATCH] as ReadonlyArray<Row>
  ).flatMap((row) =>
    (["cancel", "disable", "switch-off"] as const).map((column) => ({ row, column })),
  );

  it.each(cells)(
    "$column at $row",
    async ({ row, column }) => {
      const host = await realHost();
      const cell = await arrive(host, row, column);
      cell.release();
      const { runId } = cell;
      const cause = REFUSAL_CAUSE[column];
      const overlay = () => host.engine.driver.overlay(runOf(host, runId));
      const claimed = () => eventsNamed(host, runId, "launch-claimed").length;

      if (AFTER_DISPATCH.includes(row)) {
        // The request is out: a cancel stops the turn by identity, the others leave it to end.
        expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
        expect(runOf(host, runId).agentTurnsReserved).toBe(1);
        if (column === "cancel") {
          await waitForEvent(host, runId, "run-ended");
          expect(eventsNamed(host, runId, "turn-ended")[0]?.payload.outcome).toBe("stopped");
          expect(eventsNamed(host, runId, "step-settled")[0]?.payload.outcome).toBe("cancelled");
          expect(runOf(host, runId).ended?.payload.outcome).toBe("cancelled");
        } else {
          await host.settle(runId);
          expect(host.names(runId)).not.toContain("turn-ended");
          expect(overlay()).toBe(column === "disable" ? "revoked" : "suspended");
          cell.held.release({ kind: "text", text: "Done." });
          await waitForEvent(host, runId, "step-settled");
          expect(eventsNamed(host, runId, "turn-ended")[0]?.payload.outcome).toBe("completed");
          expect(eventsNamed(host, runId, "step-settled")[0]?.payload.outcome).toBe("done");
          expect(runOf(host, runId).pause).toBeUndefined();
        }
        expect(claimed()).toBe(1);
        expect(host.provider.requests).toHaveLength(1);
        return;
      }

      const phase = row === "acceptance" ? "preparation" : "admission";
      await vi.waitFor(
        () =>
          expect(
            eventsNamed(host, runId, phase === "preparation" ? "turn-ended" : "launch-unsent"),
          ).toHaveLength(1),
        WAIT,
      );
      await host.settle(runId);
      // Nothing reached the provider and the turn went back to the count.
      expect(host.provider.requests).toHaveLength(0);
      expect(runOf(host, runId).agentTurnsReserved).toBe(0);
      expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
        cause,
        phase,
      });
      if (phase === "preparation") {
        expect(eventsNamed(host, runId, "turn-ended")[0]?.payload).toMatchObject({
          outcome: "refused",
          refusedBecause: cause,
        });
        expect(host.turn(firstClaim(host, runId).requestId)?.failure?.cause).toBe(
          "admission-withdrawn",
        );
      } else {
        expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
          proof: "answer",
          reason: cause,
        });
      }
      switch (column) {
        case "cancel":
          await waitForEvent(host, runId, "run-ended");
          expect(eventsNamed(host, runId, "step-settled")[0]?.payload.outcome).toBe("cancelled");
          expect(runOf(host, runId).ended?.payload.outcome).toBe("cancelled");
          break;
        case "disable":
          expect(overlay()).toBe("revoked");
          expect(runOf(host, runId).pause).toBeUndefined();
          expect(host.names(runId)).not.toContain("step-settled");
          expect(claimed()).toBe(1);
          break;
        case "switch-off":
          expect(overlay()).toBe("suspended");
          expect(runOf(host, runId).pause).toBeUndefined();
          expect(claimed()).toBe(1);
          // Switch-on claims the slot again, and that claim sends the one turn.
          host.policy.on = true;
          await host.settle(runId);
          await vi.waitFor(
            () => expect(host.provider.requestsMarked(MARKER)).toHaveLength(1),
            WAIT,
          );
          expect(claimed()).toBe(2);
          cell.held.release({ kind: "text", text: "Done." });
          await waitForEvent(host, runId, "step-settled");
          expect(eventsNamed(host, runId, "step-settled")[0]?.payload.outcome).toBe("done");
          break;
      }
    },
    60_000,
  );
});

// ---------------------------------------------------------------------------
// Project archive and erasure, with the real policy reading the host's records.

async function realPolicyHost(): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  host.realPolicy = true;
  await host.start();
  return host;
}

const ALL_ROWS: ReadonlyArray<Row> = [...BEFORE_ACCEPTANCE, "acceptance", ...AFTER_DISPATCH];

describe("Project archive on both sides of each real Work barrier", () => {
  it.each(ALL_ROWS.map((row) => ({ row })))(
    "archive at $row",
    async ({ row }) => {
      const host = await realPolicyHost();
      const cell = await arrive(host, row, "archive");
      cell.release();
      const { runId } = cell;

      if (AFTER_DISPATCH.includes(row)) {
        // An already accepted turn runs to its end and is recorded.
        expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
        await host.settle(runId);
        expect(host.names(runId)).not.toContain("turn-ended");
        cell.held.release({ kind: "text", text: "Done." });
        await waitForEvent(host, runId, "step-settled");
        expect(eventsNamed(host, runId, "turn-ended")[0]?.payload.outcome).toBe("completed");
        expect(eventsNamed(host, runId, "step-settled")[0]?.payload.outcome).toBe("done");

        // The next claim is the first to meet the archived Project.
        // The settled step ends the worker's activation; its replacement replays the step first.
        await host.settle(runId);
        const next = host.script(runId);
        next.agent("triage", { brief: `${MARKER} Label the report.` });
        next.agent("second", { brief: "[fx:second] Label it again." });
        await vi.waitFor(
          () => expect(runOf(host, runId).pause?.payload.reason).toBe("authority-changed"),
          WAIT,
        );
        expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
        expect(host.provider.requests).toHaveLength(1);
        return;
      }

      const phase = row === "acceptance" ? "preparation" : "admission";
      await vi.waitFor(
        () =>
          expect(
            eventsNamed(host, runId, phase === "preparation" ? "turn-ended" : "launch-unsent"),
          ).toHaveLength(1),
        WAIT,
      );
      await host.settle(runId);
      if (row === "before-creation") {
        // Work refuses the thread's creation itself: the claim is unsent on that answer.
        expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
          proof: "answer",
          reason: "authority",
        });
      } else {
        expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
          cause: "authority",
          phase,
        });
      }
      expect(host.provider.requests).toHaveLength(0);
      expect(runOf(host, runId).agentTurnsReserved).toBe(0);
      await vi.waitFor(
        () => expect(runOf(host, runId).pause?.payload.reason).toBe("authority-changed"),
        WAIT,
      );
    },
    60_000,
  );
});

describe("Project erasure on both sides of each real Work barrier", () => {
  /** What the run and the provider held when the purge found the Project quiet. */
  function quietState(host: RealWorkflowHost) {
    return () => {
      const runId = host.engine.store.projection.runIds()[0];
      const run = runId === undefined ? undefined : host.engine.store.readRun(runId);
      return {
        cause: run?.cancel?.payload.cause,
        outcome: run?.ended?.payload.outcome,
        requests: host.provider.requestsMarked(MARKER).length,
        turnEnds: runId === undefined ? [] : eventsNamed(host, runId, "turn-ended"),
      };
    };
  }

  it.each(ALL_ROWS.map((row) => ({ row })))(
    "erasure at $row",
    async ({ row }) => {
      const host = await realPolicyHost();
      const quiet: Array<ReturnType<ReturnType<typeof quietState>>> = [];
      const driver = host.engine.driver;
      const quiesce = driver.quiesce.bind(driver);
      vi.spyOn(driver, "quiesce").mockImplementation(async (scope) => {
        const erasure = await quiesce(scope);
        quiet.push(quietState(host)());
        return erasure;
      });
      const cell = await arrive(host, row, "erasure");
      const { runId } = cell;
      cell.release();

      if (row === "acceptance") {
        // The barrier stood when Work asked its last question: the turn is refused
        // before any provider request, and the purge then finds the run quiet.
        await vi.waitFor(
          () => expect(eventsNamed(host, runId, "turn-ended")).toHaveLength(1),
          WAIT,
        );
        expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
          phase: "preparation",
        });
        expect(host.provider.requests).toHaveLength(0);
        barriers.get(host)?.();
        await eraseProject(host);
      } else {
        await erasures.get(host);
      }

      // Cancelled with cause erasure, with the turn stopped by identity once it was out.
      expect(quiet).toHaveLength(1);
      expect(quiet[0]).toMatchObject({ cause: "erasure", outcome: "cancelled" });
      const sent = AFTER_DISPATCH.includes(row);
      expect(quiet[0]?.requests).toBe(sent ? 1 : 0);
      if (sent) expect(quiet[0]?.turnEnds[0]?.payload.outcome).toBe("stopped");
      expect(host.provider.requestsMarked(MARKER)).toHaveLength(sent ? 1 : 0);
      // Nothing of the Project's workflows is left to read.
      expect(host.engine.store.projection.runIds()).toEqual([]);
      expect(host.engine.store.projection.definition(cell.definitionId)).toBeUndefined();
    },
    90_000,
  );
});

describe("a child run when its Project is archived", () => {
  it("pauses at its first claim as its parent would, and leaves the parent waiting on it", async () => {
    const host = await realPolicyHost();
    const parentDef = host.enable("parent", "auto");
    host.enable("kid", "auto");
    const parentId = await host.startRun(parentDef);
    host.script(parentId).start("run-kid", "kid", {});
    await host.settle(parentId);
    const childId = scriptedWorkflowChildRunId(parentId, 1, 1);
    setProjectLifecycle(host, "archived");

    host.script(childId).agent("look", { brief: `${MARKER} Label the report.` });
    await vi.waitFor(
      () => expect(runOf(host, childId).pause?.payload.reason).toBe("authority-changed"),
      WAIT,
    );

    expect(host.provider.requests).toHaveLength(0);
    expect(runOf(host, parentId).pause).toBeUndefined();
    expect(runOf(host, parentId).ended).toBeUndefined();
    expect(runOf(host, parentId).steps[0]?.attempts[0]?.settled).toBeUndefined();
  }, 60_000);
});

describe("the first new claim after a Project is unarchived", () => {
  const SOURCE = 'export default workflow({ run: async (w) => { await w.agent("look"); } });\n';

  async function archivedRun(): Promise<{
    readonly host: RealWorkflowHost;
    readonly fx: RealWorkflowService;
    readonly runId: string;
  }> {
    const host = await realPolicyHost();
    const fx = host.workflowService();
    await fx.write("triage", SOURCE);
    const enabled = await fx.enableAs(fx.window);
    if (enabled.status !== "enabled") throw new Error("the enable was refused");
    const started = await fx.service.start(fx.window, {
      projectId: host.projectId,
      name: "triage",
      input: {},
      commandId: "start-1",
    });
    if (started.status !== "started") throw new Error("the start was refused");
    await host.engine.driver.idle();
    setProjectLifecycle(host, "archived");
    host.script(started.runId).agent("triage", { brief: "[fx:unarchive] Label the report." });
    await vi.waitFor(
      () =>
        expect(host.engine.store.readRun(started.runId)?.pause?.payload.reason).toBe(
          "authority-changed",
        ),
      WAIT,
    );
    return { host, fx, runId: started.runId };
  }

  it("is refused while archived and sends once a Reauthorize approves the Project's new version", async () => {
    const { host, fx, runId } = await archivedRun();
    expect(host.provider.requests).toHaveLength(0);

    // An archived Project is a fact no approval can hold.
    const archivedSheet = fx.service.revision(fx.window, runId);
    expect(archivedSheet.status).toBe("found");
    const whileArchived = fx.service.command(fx.window, {
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-archived",
      pausedAt: runOf(host, runId).pause?.version ?? 0,
      revisionId: archivedSheet.status === "found" ? archivedSheet.revisionId : "",
      factsDigest:
        archivedSheet.status === "found" && archivedSheet.current.status === "read"
          ? archivedSheet.current.factsDigest
          : "",
    });
    expect(whileArchived).toMatchObject({ status: "refused", reason: "project-inactive" });

    setProjectLifecycle(host, "active");
    const sheet = fx.service.revision(fx.window, runId);
    if (sheet.status !== "found" || sheet.current.status !== "read") {
      throw new Error("the sheet has no facts to approve");
    }
    const outcome = fx.service.command(fx.window, {
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-active",
      pausedAt: runOf(host, runId).pause?.version ?? 0,
      revisionId: sheet.revisionId,
      factsDigest: sheet.current.factsDigest,
    });

    expect(outcome.status).toBe("done");
    await vi.waitFor(
      () => expect(host.provider.requestsMarked("[fx:unarchive]")).toHaveLength(1),
      WAIT,
    );
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
  }, 90_000);
});

describe("Code launch evidence through the real Code runtime", () => {
  async function codeHost(setUp?: (host: RealWorkflowHost) => void): Promise<RealWorkflowHost> {
    const host = await RealWorkflowHost.create();
    hosts.push(host);
    host.codeProject = true;
    setUp?.(host);
    await host.start();
    return host;
  }

  /** Every boot reads the same: the run's records, the operation's and the provider's log are unchanged. */
  async function twoBoots(host: RealWorkflowHost, runId: string, operationId: string) {
    const names = host.names(runId);
    const records = host.codeOperationRecords(operationId);
    const requests = host.provider.requests.length;
    for (let boot = 0; boot < 2; boot += 1) {
      await crash(host);
      await host.settle(runId);
      expect(host.names(runId), `boot ${boot + 1}`).toEqual(names);
      expect(host.codeOperationRecords(operationId), `boot ${boot + 1}`).toEqual(records);
      expect(host.provider.requests, `boot ${boot + 1}`).toHaveLength(requests);
    }
  }

  async function setCodeSpendCeiling(host: RealWorkflowHost): Promise<void> {
    const reading = decodeSpendCeilingSnapshot(
      await host.boot.json(`/api/spend-ceilings?projectId=${host.checkoutProjectId}`, "GET"),
    );
    const result = decodeSpendCeilingCommandResult(
      await host.boot.json("/api/spend-ceilings/commands", "POST", {
        kind: "set-spend-ceiling",
        scope: { kind: "project", projectId: host.checkoutProjectId },
        expectedVersion: reading.project?.version ?? 0,
        policy: { tokenBudget: 1 },
        window: { kind: "calendar", period: "month", timeZone: "UTC" },
      }),
    );
    expect(result.kind).toBe("set");
  }

  /** The source labels of the thread's ingestion records, in journal order. */
  function receiptLabels(host: RealWorkflowHost, threadId: string): ReadonlyArray<string> {
    return host.engine.host.journal
      .replayAggregate({
        aggregateType: THREAD_EXTERNAL_CONTENT_AGGREGATE,
        aggregateId: threadId,
        afterVersion: 0,
        limit: 1_000,
      })
      .flatMap((envelope) =>
        String(envelope.eventName) === THREAD_EXTERNAL_CONTENT_EVENT_NAMES.ingested
          ? [
              (envelope.payload as { readonly provenance: { readonly sourceLabel: string } })
                .provenance.sourceLabel,
            ]
          : [],
      );
  }

  function markOutsideContent(host: RealWorkflowHost, runId: string): void {
    host.engine.store.appendRun(runOf(host, runId), [
      { name: "outside-content", payload: { source: "agent-output" } },
    ]);
  }

  it("a spend refusal before the service is journaled as spend-ceiling before the runtime answers, also after a crash", async () => {
    const host = await codeHost();
    await setCodeSpendCeiling(host);
    const { runId } = await host.startCodeStep("[fx:code-spend]");
    await waitForEvent(host, runId, "launch-unsent");
    await host.engine.driver.idle();

    const names = host.names(runId);
    expect(names.indexOf("launch-refused")).toBeLessThan(names.indexOf("launch-unsent"));
    expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "spend-ceiling",
      by: "receiver",
    });
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.reason).toBe("spend-ceiling");
    expect(host.provider.requests).toHaveLength(0);
    expect(runOf(host, runId).agentTurnsReserved).toBe(0);
    await twoBoots(host, runId, host.codeClaim(runId).operationId);
    expect(eventsNamed(host, runId, "launch-refused")).toHaveLength(1);
  }, 120_000);

  it("a Disable that commits after Code's controller took the turn and before its running record refuses the turn, and nothing is dispatched", async () => {
    const host = await codeHost();
    let definition = "";
    host.codeBarriers.beforeAcceptance = () => host.disable(definition);
    const { definitionId, runId } = await host.startCodeStep("[fx:code-accept]");
    definition = definitionId;
    await waitForEvent(host, runId, "launch-unsent");
    await host.engine.driver.idle();

    const { operationId } = host.codeClaim(runId);
    // Code journaled the start and then its refused result: never a running one.
    const records = host.codeOperationRecords(operationId);
    expect(records.slice(0, 2)).toEqual(["conversation-turn-started", "operation-result"]);
    const observed = host.engine.host.code?.observeOperation(operationId);
    expect(
      observed?.status === "read" ? observed.records.map((record) => record.kind) : [],
    ).toEqual(["started", "result"]);
    expect(observed?.status === "read" ? observed.records[1] : undefined).toMatchObject({
      kind: "result",
      state: "refused",
    });
    expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "revoked",
      phase: "admission",
    });
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(0);
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "revoked",
    });
    expect(host.provider.requests).toHaveLength(0);
    expect(host.engine.host.code?.operationLive(operationId)).toBe(false);
    expect(host.engine.driver.overlay(runOf(host, runId))).toBe("revoked");
    await twoBoots(host, runId, operationId);
  }, 120_000);

  it.each([
    { column: "cancel", cause: "cancelled" },
    { column: "disable", cause: "revoked" },
    { column: "switch-off", cause: "suspended" },
    { column: "archive", cause: "authority" },
  ] as const)(
    "each change that commits between Code's last preparation check and its running record refuses the turn with its own cause: $column",
    async ({ column, cause }) => {
      // An archive is read from the Project's own record, by the real live-fact reader.
      const host = await codeHost((setUp) => {
        setUp.realPolicy = column === "archive";
      });
      const ids = { definitionId: "", runId: "" };
      host.codeBarriers.beforeAcceptance = () => {
        if (column === "archive") setProjectLifecycle(host, "archived", host.checkoutProjectId);
        else commit(host, ids.definitionId, ids.runId, column);
      };
      Object.assign(ids, await host.startCodeStep("[fx:code-change]"));
      await waitForEvent(host, ids.runId, "launch-unsent");
      await host.engine.driver.idle();

      expect(eventsNamed(host, ids.runId, "launch-refused")[0]?.payload).toMatchObject({
        cause,
        phase: "admission",
      });
      expect(eventsNamed(host, ids.runId, "launch-unsent")[0]?.payload.reason).toBe(cause);
      expect(eventsNamed(host, ids.runId, "launch-accepted")).toHaveLength(0);
      // The workflow's own refusal is never the person's Stop: no stop marker.
      expect(host.codeOperationRecords(host.codeClaim(ids.runId).operationId)).not.toContain(
        "conversation-turn-stop-requested",
      );
      expect(host.provider.requests).toHaveLength(0);
      if (column === "cancel") {
        await waitForEvent(host, ids.runId, "run-ended");
        expect(runOf(host, ids.runId).ended?.payload.outcome).toBe("cancelled");
      }
    },
    60_000,
  );

  it("a Disable that commits after Code's running record lets the accepted turn run to its recorded end", async () => {
    const host = await codeHost();
    let definition = "";
    host.provider.respond = () => {
      // The provider's request comes after Code's running record.
      host.disable(definition);
      return { kind: "text", text: "Labelled it." };
    };
    const { definitionId, runId } = await host.startCodeStep("[fx:code-after-running]");
    definition = definitionId;
    await waitForEvent(host, runId, "turn-ended");

    expect(eventsNamed(host, runId, "launch-refused")).toHaveLength(0);
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(1);
    expect(eventsNamed(host, runId, "turn-ended")[0]?.payload.outcome).toBe("completed");
    expect(host.provider.requests).toHaveLength(1);
    expect(host.engine.driver.overlay(runOf(host, runId))).toBe("revoked");
  }, 60_000);

  it("the lookup never replays the operation", async () => {
    const host = await codeHost();
    const { runId } = await host.startCodeStep("[fx:code-lookup]");
    await waitForEvent(host, runId, "step-settled");
    const { operationId } = host.codeClaim(runId);
    const code = host.engine.host.code;
    const records = host.codeOperationRecords(operationId);
    for (let look = 0; look < 3; look += 1) {
      expect(code?.observeOperation(operationId).status).toBe("read");
      await host.settle(runId);
    }
    expect(host.codeOperationRecords(operationId)).toEqual(records);
    await twoBoots(host, runId, operationId);
    expect(host.provider.requestsMarked("[fx:code-lookup]")).toHaveLength(1);
  }, 120_000);

  it("a resumed existing session is never recorded as the selected session: the receipt holds the requested session and the operation, read back after a reboot, and differs from the selected one", async () => {
    const host = await codeHost();
    const first = { brief: "[fx:code-first] Start the notes." };
    const definitionId = host.enable("code-step", "auto", PERSON, host.checkoutProjectId);
    const runId = await host.startRun(definitionId);
    host.script(runId).agent("code-step", first);
    await waitForEvent(host, runId, "step-settled");
    await host.settle(runId);
    const script = host.script(runId);
    script.agent("code-step", first);
    script.agent("second", {
      brief: "[fx:code-second] Continue the notes.",
      thread: { octantWorkflowThread: `${runId}:1:1` },
    });
    await vi.waitFor(() => expect(eventsNamed(host, runId, "step-settled")).toHaveLength(2), WAIT);
    await crash(host);

    const second = runOf(host, runId).steps[1]?.attempts[0]?.claims[0];
    if (second?.identity.mode !== "code") throw new Error("the second step has no Code claim");
    const accepted = eventsNamed(host, runId, "launch-accepted").at(-1)?.payload.receipt;
    expect(accepted).toEqual({
      mode: "code",
      operationId: second.identity.operationId,
      requestedSessionId: second.identity.sessionId,
    });
    // Code took up the thread's own provider session, not the one the claim asked for.
    const sessionOf = (operationId: string) =>
      host
        .codeOperationEvents(operationId)
        .find((event) => event["kind"] === "provider-session-ready")?.["sessionId"];
    const selected = sessionOf(second.identity.operationId);
    expect(selected).toBeDefined();
    expect(selected).toBe(sessionOf(host.codeClaim(runId).operationId));
    expect(selected).not.toBe(second.identity.sessionId);
  }, 120_000);

  it("a marked run's new checkout thread passes its creation boundary, is marked after creation, and its turn is accepted", async () => {
    const host = await codeHost();
    const definitionId = host.enable("code-step", "auto", PERSON, host.checkoutProjectId);
    const runId = await host.startRun(definitionId);
    markOutsideContent(host, runId);
    host.script(runId).agent("code-step", { brief: "[fx:code-marked] Label the report." });
    await waitForEvent(host, runId, "step-settled");

    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    expect(host.engine.host.code?.readThread(threadId)).toBeDefined();
    expect(host.ingestionLog[0]).toEqual({ threadId, answer: "recorded" });
    expect(receiptLabels(host, threadId)).toEqual(["workflow-outside-input"]);
    expect(eventsNamed(host, runId, "launch-refused")).toHaveLength(0);
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(1);
    expect(host.provider.requestsMarked("[fx:code-marked]")).toHaveLength(1);
  }, 60_000);

  it("a mark the person cleared between creation and the send is recorded again before the turn is accepted", async () => {
    const host = await codeHost();
    const definitionId = host.enable("code-step", "auto", PERSON, host.checkoutProjectId);
    const runId = await host.startRun(definitionId);
    markOutsideContent(host, runId);
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const order: string[] = [];
    host.codeBarriers.beforeSend = () => {
      const clears = new ExternalContentClearStore({
        journal: host.engine.host.journal,
        connection: host.boot.persistence.connection,
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
        actor: decodeEventActor({ kind: "local-user", actorId: randomUUID() }),
      });
      const cleared = clears.clear({
        threadId,
        windowId: host.windowId,
        expectedVersion: clears.read(threadId).version,
        principal: "local-window",
        turn: "idle",
      });
      expect(cleared.kind).toBe("cleared");
      order.push("cleared");
    };
    host.provider.respond = () => {
      order.push(`provider after ${host.ingestionLog.length} records`);
      return { kind: "text", text: "Labelled it." };
    };
    host.script(runId).agent("code-step", { brief: "[fx:code-cleared] Label the report." });
    await waitForEvent(host, runId, "step-settled");

    // Recorded once the thread exists, found again before the send, recorded
    // again after the clear, before the turn is handed to Code.
    expect(host.ingestionLog.map((entry) => entry.answer)).toEqual([
      "recorded",
      "already-recorded",
      "recorded",
    ]);
    expect(receiptLabels(host, threadId)).toEqual([
      "workflow-outside-input",
      "workflow-outside-input",
    ]);
    expect(order).toEqual(["cleared", "provider after 3 records"]);
    expect(eventsNamed(host, runId, "launch-refused")).toHaveLength(0);
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(1);
  }, 60_000);

  it("a refusal at the creation boundary makes no worktree and no thread, and reads as unsent with its cause after a restart", async () => {
    const host = await codeHost();
    let run = "";
    host.codeBarriers.beforeCreationBoundary = () => {
      const outcome = host.engine.driver.command({
        kind: "cancel",
        runId: run,
        commandId: "cancel-at-boundary",
        principal: PERSON,
      });
      expect(outcome.status).toBe("done");
    };
    const { runId } = await host.startCodeStep("[fx:code-boundary]");
    run = runId;
    await waitForEvent(host, runId, "run-ended");
    await host.engine.driver.idle();
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const check = async () => {
      expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
        cause: "cancelled",
        phase: "creation",
      });
      expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
        proof: "answer",
        reason: "cancelled",
      });
      expect(host.engine.host.code?.readThread(threadId)).toBeUndefined();
      expect(host.engine.host.code?.threadOnRecord(threadId)).toBe(false);
      expect(await host.codeWorktrees()).toEqual([]);
      expect(host.provider.requests).toHaveLength(0);
    };
    await check();
    await twoBoots(host, runId, host.codeClaim(runId).operationId);
    await check();
  }, 120_000);

  it("Code's own creation failure is not mistaken for a fence refusal", async () => {
    const host = await codeHost();
    let boundaries = 0;
    host.codeBarriers.afterCreationBoundary = () => {
      boundaries += 1;
    };
    const definitionId = host.enable("code-step", "auto", PERSON, host.checkoutProjectId);
    const runId = await host.startRun(definitionId);
    // The branch the step's worktree would take is already taken, so Code cannot make it.
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    await git("-C", host.codeRoot, "branch", `octant/${threadId.replace(/-/g, "").slice(0, 12)}`);
    host.script(runId).agent("code-step", { brief: "[fx:code-own-failure] Label the report." });
    await waitForEvent(host, runId, "launch-unsent");
    await host.engine.driver.idle();

    // The fence answered current at the boundary; the failure is Code's own.
    expect(boundaries).toBe(1);
    expect(eventsNamed(host, runId, "launch-refused")).toHaveLength(0);
    const unsent = eventsNamed(host, runId, "launch-unsent")[0]?.payload;
    expect(unsent).toMatchObject({ proof: "answer" });
    expect(["revoked", "cancelled", "suspended", "authority", "unknown"]).not.toContain(
      unsent?.reason,
    );
    expect(host.engine.host.code?.readThread(threadId)).toBeUndefined();
    expect(host.provider.requests).toHaveLength(0);
  }, 60_000);

  it("a Stop of an accepted checkout turn ends it stopped, and a stop marker after running never makes the claim unsent", async () => {
    const host = await codeHost();
    const held = heldReply();
    host.provider.respond = () => held.reply;
    const { runId } = await host.startCodeStep("[fx:code-stop]");
    await vi.waitFor(() => expect(host.provider.requests).toHaveLength(1), WAIT);
    await waitForEvent(host, runId, "launch-accepted");
    const { operationId } = host.codeClaim(runId);
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const thread = host.engine.host.code?.readThread(threadId);
    if (thread === undefined) throw new Error("the step's thread is missing");
    // The person's Stop, as Code's own cancel command records it.
    await host.engine.host.code?.startTurn(
      {
        kind: "cancel-provider-turn",
        operationId: randomUUID(),
        threadId,
        checkoutId: thread.checkoutId,
        turnOperationId: operationId,
      },
      { initiator: "user" },
    );
    held.release({ kind: "text", text: "Too late." });
    await waitForEvent(host, runId, "turn-ended");

    const records = host.codeOperationRecords(operationId);
    expect(records.indexOf("conversation-turn-stop-requested")).toBeGreaterThan(
      records.indexOf("operation-result"),
    );
    expect(eventsNamed(host, runId, "launch-unsent")).toHaveLength(0);
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(1);
    expect(eventsNamed(host, runId, "turn-ended")[0]?.payload.outcome).toBe("stopped");
  }, 60_000);

  /**
   * Holds Code's next turn start while Code prepares it: after its start
   * record, before the runtime takes the turn on. The runtime asks for the
   * model's tool check there, once for each start.
   */
  function holdCodePreparation(): Gate {
    const gate = new Gate();
    const original = ProviderService.prototype.verifyModelToolsOnFirstUse;
    let held = false;
    vi.spyOn(ProviderService.prototype, "verifyModelToolsOnFirstUse").mockImplementation(
      async function (this: ProviderService, instanceId, modelId) {
        if (!held) {
          held = true;
          await gate.arrive();
        }
        return original.call(this, instanceId, modelId);
      },
    );
    return gate;
  }

  /** The step's new checkout thread, as Code holds it. */
  function stepThread(host: RealWorkflowHost, runId: string) {
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const thread = host.engine.host.code?.readThread(threadId);
    if (thread === undefined) throw new Error("the step's thread is missing");
    return thread;
  }

  /**
   * The person opens the step's thread in their window: a turn the host ran as
   * itself needed no window, but the person reaches the thread from one.
   */
  async function openCheckoutThreadInWindow(
    host: RealWorkflowHost,
    threadId: string,
  ): Promise<void> {
    const bootstrap = decodeShellBootstrap(await host.boot.json("/api/shell/bootstrap", "POST"));
    const result = await host.boot.json("/api/shell/commands", "POST", {
      kind: "apply-workspace-operation",
      windowId: host.windowId,
      expectedVersion: bootstrap.workspaceVersion,
      operation: {
        kind: "switch-project-surface",
        mode: "code",
        surface: {
          kind: "thread",
          id: randomUUID(),
          threadId,
          mode: "code",
          title: "Workflow step",
        },
      },
    });
    expect(result).toMatchObject({ kind: "workspace-replaced" });
  }

  /** The person's Stop of the claim's turn, sent from their window as Code's own cancel command. */
  async function personStop(host: RealWorkflowHost, runId: string): Promise<void> {
    const thread = stepThread(host, runId);
    await openCheckoutThreadInWindow(host, String(thread.id));
    await host.boot.json("/api/code/commands", "POST", {
      kind: "cancel-provider-turn",
      operationId: randomUUID(),
      threadId: String(thread.id),
      checkoutId: String(thread.checkoutId),
      turnOperationId: host.codeClaim(runId).operationId,
    });
  }

  /** What Code's observation of the operation holds, by kind and state. */
  function observed(host: RealWorkflowHost, operationId: string): ReadonlyArray<string> {
    const read = host.engine.host.code?.observeOperation(operationId);
    if (read?.status !== "read") return [];
    return read.records.map((record) =>
      record.kind === "result" || record.kind === "state"
        ? `${record.kind}:${record.state}${record.failure?.cause === undefined ? "" : `:${record.failure.cause}`}`
        : record.kind,
    );
  }

  it("a fenced send is unsent and names its cause", async () => {
    const host = await codeHost();
    const definitionId = host.enable("code-step", "auto", PERSON, host.checkoutProjectId);
    // Disabled once the thread exists and the turn is staged, before Code's admission check.
    host.codeBarriers.beforeSend = () => host.disable(definitionId);
    const runId = await host.startRun(definitionId);
    host.script(runId).agent("code-step", { brief: "[fx:code-fenced] Label the report." });
    await waitForEvent(host, runId, "launch-unsent");
    await host.engine.driver.idle();

    const { operationId } = host.codeClaim(runId);
    expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "revoked",
      phase: "admission",
    });
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "revoked",
    });
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(0);
    expect(observed(host, operationId)).not.toContain("result:running");
    expect(host.provider.requests).toHaveLength(0);
    expect(runOf(host, runId).agentTurnsReserved).toBe(0);
    expect(host.engine.driver.overlay(runOf(host, runId))).toBe("revoked");
    await twoBoots(host, runId, operationId);
  }, 120_000);

  it("a refusal after the start record and before running is unsent, never accepted", async () => {
    const host = await codeHost();
    const definitionId = host.enable("code-step", "auto", PERSON, host.checkoutProjectId);
    host.codeBarriers.beforeAcceptance = () => host.disable(definitionId);
    // The send's answer is lost: only Code's records and the fence's own record survive the crash.
    const unsentBlocked = failAppends(host, ["launch-unsent"]);
    const runId = await host.startRun(definitionId);
    host.script(runId).agent("code-step", { brief: "[fx:code-refused] Label the report." });
    await waitForEvent(host, runId, "launch-refused");
    const { operationId } = host.codeClaim(runId);
    await vi.waitFor(
      () => expect(observed(host, operationId)).toEqual(["started", "result:refused"]),
      WAIT,
    );
    await settled(200);
    expect(host.names(runId)).not.toContain("launch-unsent");
    unsentBlocked.on = false;
    await crash(host);
    await waitForEvent(host, runId, "launch-unsent");
    await host.engine.driver.idle();

    // The lookup reads the start and its refused result as unsent, with the fence's cause.
    expect(observed(host, operationId)).toEqual(["started", "result:refused"]);
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.reason).toBe("revoked");
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(0);
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(host.provider.requests).toHaveLength(0);
    expect(runOf(host, runId).agentTurnsReserved).toBe(0);
    await twoBoots(host, runId, operationId);
  }, 120_000);

  it.each(["before the start record", "after the start record with no result"] as const)(
    "a restart before the start record, and after it with no result, proves the launch unsent: %s",
    async (point) => {
      const host = await codeHost();
      const gate = new Gate();
      if (point === "before the start record") {
        host.codeBarriers.beforeSend = () => gate.arrive();
      } else {
        const held = holdCodePreparation();
        void held.reached.then(() => gate.arrive());
      }
      const { runId } = await host.startCodeStep("[fx:code-cut-start]");
      await gate.reached;
      const { operationId } = host.codeClaim(runId);
      expect(observed(host, operationId)).toEqual(
        point === "before the start record" ? [] : ["started"],
      );
      await crash(host);
      await waitForEvent(host, runId, "step-settled");
      await host.engine.driver.idle();

      expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.reason).toBe("unknown");
      // The first claim never launched; the next one sent the step's one turn.
      expect(observed(host, operationId)).not.toContain("result:running");
      expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(2);
      expect(host.provider.requestsMarked("[fx:code-cut-start]")).toHaveLength(1);
      await twoBoots(host, runId, operationId);
      expect(host.provider.requestsMarked("[fx:code-cut-start]")).toHaveLength(1);
    },
    120_000,
  );

  it("a paused harness session pauses the run as harness-paused", async () => {
    const host = await codeHost();
    const definitionId = host.enable("code-step", "auto", PERSON, host.checkoutProjectId);
    const runId = await host.startRun(definitionId);
    const first = { brief: "[fx:code-harness-first] Start the notes." };
    host.script(runId).agent("code-step", first);
    await waitForEvent(host, runId, "step-settled");
    await host.settle(runId);
    // The person pauses the thread's harness session from their window.
    const threadId = String(stepThread(host, runId).id);
    await openCheckoutThreadInWindow(host, threadId);
    const view = await host.boot.json(`/api/native-harness/sessions/${threadId}`, "GET");
    if (typeof view !== "object" || view === null || !("view" in view)) {
      throw new Error("the harness session is unreadable");
    }
    const { session } = decodeHostAnswer(NativeHarnessSessionView)(view.view);
    await host.boot.json(`/api/native-harness/sessions/${threadId}/commands`, "POST", {
      kind: "pause-native-harness-session",
      sessionId: session.id,
      expectedVersion: session.version,
    });
    const script = host.script(runId);
    script.agent("code-step", first);
    script.agent("second", {
      brief: "[fx:code-harness-second] Continue the notes.",
      thread: { octantWorkflowThread: `${runId}:1:1` },
    });
    await vi.waitFor(
      () => expect(runOf(host, runId).pause?.payload.reason).toBe("harness-paused"),
      WAIT,
    );

    expect(eventsNamed(host, runId, "launch-unsent").at(-1)?.payload).toMatchObject({
      proof: "answer",
      reason: "harness-paused",
    });
    expect(host.provider.requestsMarked("[fx:code-harness-second]")).toHaveLength(0);
    expect(runOf(host, runId).agentTurnsReserved).toBe(1);
  }, 120_000);

  it("a person's Stop while Code prepares a workflow turn fails the step as stopped and claims nothing again", async () => {
    const host = await codeHost();
    const gate = holdCodePreparation();
    const { runId } = await host.startCodeStep("[fx:code-stop-preparing]");
    await gate.reached;
    await personStop(host, runId);
    gate.open();
    await waitForEvent(host, runId, "step-settled");
    await host.settle(runId);

    const { operationId } = host.codeClaim(runId);
    expect(observed(host, operationId)).toEqual([
      "started",
      "stop-requested",
      "result:interrupted",
    ]);
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "stopped",
    });
    expect(eventsNamed(host, runId, "step-settled")[0]?.payload).toMatchObject({
      outcome: "failed",
      failure: "stopped",
    });
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(0);
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(runOf(host, runId).agentTurnsReserved).toBe(0);
    expect(host.provider.requests).toHaveLength(0);
    await twoBoots(host, runId, operationId);
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
  }, 120_000);

  it.each(["marker and result", "result alone", "marker alone"] as const)(
    "a Stop before Code's running record reads stopped from each of its records: %s",
    async (form) => {
      const host = await codeHost();
      const gate = holdCodePreparation();
      const { runId } = await host.startCodeStep("[fx:code-stop-records]");
      await gate.reached;
      const { operationId } = host.codeClaim(runId);
      const threadId = String(stepThread(host, runId).id);
      const journal = host.engine.host.journal;
      if (form === "marker alone") {
        // The Stop's marker lands, and its interrupted result does not.
        const append = journal.append.bind(journal);
        vi.spyOn(journal, "append").mockImplementation((input, options) => {
          const text = JSON.stringify(input);
          if (text.includes(operationId) && text.includes('"interrupted"')) {
            throw new Error("The journal refused the append.");
          }
          return append(input, options);
        });
      }
      if (form === "result alone") {
        // Code's interrupted result for the start, with no stop marker before it.
        new CodeOperationEventStore({
          journal,
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
          actor: decodeEventActor({ kind: "system", actorId: randomUUID() }),
        }).append({
          threadId: decodeThreadId(threadId),
          operationId: decodeCodeOperationId(operationId),
          expectedCursor: 1,
          event: {
            kind: "operation-result",
            result: decodeCodeOperationResult({
              kind: "provider-turn-state",
              operationId,
              state: "interrupted",
            }),
          },
        });
      } else {
        await personStop(host, runId);
      }
      expect(observed(host, operationId)).toEqual(
        {
          "marker and result": ["started", "stop-requested", "result:interrupted"],
          "result alone": ["started", "result:interrupted"],
          "marker alone": ["started", "stop-requested"],
        }[form],
      );
      // The host stops before the send answers: the next boot reads the records alone.
      await crash(host);
      await waitForEvent(host, runId, "step-settled");
      await host.settle(runId);

      expect(observed(host, operationId)).not.toContain("result:running");
      expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.reason).toBe("stopped");
      expect(eventsNamed(host, runId, "step-settled")[0]?.payload).toMatchObject({
        outcome: "failed",
        failure: "stopped",
      });
      expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
      expect(runOf(host, runId).agentTurnsReserved).toBe(0);
      expect(host.provider.requests).toHaveLength(0);
      await twoBoots(host, runId, operationId);
    },
    120_000,
  );

  it("the workflow's cancel during Code preparation reads as cancelled and leaves no stop marker", async () => {
    const host = await codeHost();
    const gate = holdCodePreparation();
    const { runId } = await host.startCodeStep("[fx:code-cancel-preparing]");
    await gate.reached;
    commit(host, "", runId, "cancel");
    gate.open();
    await waitForEvent(host, runId, "run-ended");
    await host.engine.driver.idle();

    const { operationId } = host.codeClaim(runId);
    expect(host.codeOperationRecords(operationId)).not.toContain(
      "conversation-turn-stop-requested",
    );
    expect(observed(host, operationId)).not.toContain("result:running");
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.reason).toBe("cancelled");
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(0);
    expect(runOf(host, runId).ended?.payload.outcome).toBe("cancelled");
    expect(host.provider.requests).toHaveLength(0);
    await twoBoots(host, runId, operationId);
  }, 120_000);

  it("a Stop registered before the acceptance decision decides the claim even when a cancel committed first, and the run still ends cancelled", async () => {
    const host = await codeHost();
    const gate = holdCodePreparation();
    const { runId } = await host.startCodeStep("[fx:code-cancel-then-stop]");
    await gate.reached;
    commit(host, "", runId, "cancel");
    await personStop(host, runId);
    gate.open();
    await waitForEvent(host, runId, "run-ended");
    await host.engine.driver.idle();

    const { operationId } = host.codeClaim(runId);
    expect(observed(host, operationId)).toEqual([
      "started",
      "stop-requested",
      "result:interrupted",
    ]);
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "answer",
      reason: "stopped",
    });
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(0);
    expect(runOf(host, runId).ended?.payload.outcome).toBe("cancelled");
    expect(host.provider.requests).toHaveLength(0);
    await twoBoots(host, runId, operationId);
  }, 120_000);
});
