import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeUtcTimestamp,
  LOCAL_HOST_ID,
  type ProviderUsageLimit,
  type FolderTurnState,
} from "@octant/contracts";
import { ManagedWorktreeService } from "../checkout/managedWorktreeService";
import { deterministicUuid } from "../deterministicUuid";
import { readAggregateVersion } from "../persistence/folderlessThreadProjection";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import type { PersistenceService } from "../persistence/persistenceService";
import {
  scriptedWorkflowNewThreadId,
  scriptedWorkflowThreadLinkId,
} from "./scriptedWorkflowEventStore";
import { scriptedWorkflowChildRunId } from "./scriptedWorkflowChildRun";
import type { ScriptedWorkflowErasureScope } from "./scriptedWorkflowOwnership";
import {
  FIXTURE_MODEL,
  heldReply,
  RealWorkflowHost,
} from "./scriptedWorkflowRealHost.test-support";
import { Gate } from "./scriptedTestScript.test-support";

/*
 * A purge over the real host: the person's purge route, Work's threads and
 * turns, the retention service and the workflow engine attached at startup.
 * Each test holds its step's turn open at the provider, so the purge meets a
 * run that is still working.
 */

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const host of hosts.splice(0)) await host.close();
});

const WAIT = { timeout: 20_000, interval: 50 } as const;
const HOUR_MS = 60 * 60 * 1000;
const PERSON = { kind: "local-user" } as const;
const SYSTEM_ACTOR = { kind: "system", actorId: "00000000-0000-4000-8000-000000000002" } as const;
const STILL_STOPPING = "A workflow run is still stopping. Try again in a moment.";

type Json = Readonly<Record<string, unknown>>;
const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function realHost(options: { readonly quiesceTimeoutMs?: number } = {}) {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  if (options.quiesceTimeoutMs !== undefined) host.quiesceTimeoutMs = options.quiesceTimeoutMs;
  await host.start();
  // Every step's turn stays open at the provider until the purge stops it.
  const held = heldReply();
  host.provider.respond = () => held.reply;
  return host;
}

/** A folder thread the person made, through Work's own route. */
async function personThread(host: RealWorkflowHost): Promise<string> {
  const threadId = randomUUID();
  const bindingRevisionId = host.engine.host.work.bindingRevisionOf(host.projectId);
  if (bindingRevisionId === undefined) throw new Error("The Project has no binding revision.");
  await host.boot.json("/api/work/threads/commands", "POST", {
    kind: THREAD_COMMAND.folder.create,
    threadId,
    projectId: host.projectId,
    title: "The person's thread",
    providerInstanceId: host.providerInstanceId,
    modelId: FIXTURE_MODEL,
    hostId: LOCAL_HOST_ID,
    bindingRevisionId,
    workingDirectory: ".",
    access: "auto",
  });
  return threadId;
}

/** The test's one definition, enabled once: enabling again would change its authority. */
function definitionOf(host: RealWorkflowHost): string {
  const definitionId = deterministicUuid(`scripted-workflow-definition:${host.projectId}:triage`);
  return host.engine.store.projection.definition(definitionId) === undefined
    ? host.enable("triage")
    : definitionId;
}

/** Starts a run, from the page or from an agent on `ownerThreadId`; returns its id. */
async function startRun(host: RealWorkflowHost, ownerThreadId?: string): Promise<string> {
  const definitionId = definitionOf(host);
  if (ownerThreadId === undefined) return host.startRun(definitionId);
  const started = host.engine.driver.startRun({
    definitionId,
    input: {},
    origin: "agent",
    key: randomUUID(),
    ownerThreadId,
  });
  if (started.status !== "started") throw new Error(`start refused: ${started.reason}`);
  await host.engine.driver.idle();
  return started.runId;
}

/** The first step of a run, its turn open at the provider. */
interface OpenStep {
  readonly runId: string;
  readonly threadId: string;
  readonly requestId: string;
  readonly turnId: string;
}

async function openStep(
  host: RealWorkflowHost,
  marker: string,
  ownerThreadId?: string,
): Promise<OpenStep> {
  const runId = await startRun(host, ownerThreadId);
  host.script(runId).agent("triage", { brief: `${marker} Label the report.` });
  await vi.waitFor(() => expect(host.provider.requestsMarked(marker)).toHaveLength(1), WAIT);
  const claim = host.engine.store.readRun(runId)?.steps[0]?.attempts[0]?.claims[0];
  if (claim?.identity.mode !== "work") throw new Error("The step has no Work claim.");
  const link = host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1));
  if (link === undefined) throw new Error("The step has no thread.");
  return {
    runId,
    threadId: link.workflowLinkedThreadId,
    requestId: claim.identity.requestId,
    turnId: claim.identity.turnId,
  };
}

/** A run that started a child, whose own agent step has its turn open at the provider. */
async function openChildStep(
  host: RealWorkflowHost,
  marker: string,
  ownerThreadId?: string,
): Promise<OpenStep & { readonly parentId: string }> {
  host.enable("kid");
  const parentId = await startRun(host, ownerThreadId);
  host.script(parentId).start("run-kid", "kid", {});
  await host.settle(parentId);
  const runId = scriptedWorkflowChildRunId(parentId, 1, 1);
  host.script(runId).agent("triage", { brief: `${marker} Label the report.` });
  await vi.waitFor(() => expect(host.provider.requestsMarked(marker)).toHaveLength(1), WAIT);
  const claim = host.engine.store.readRun(runId)?.steps[0]?.attempts[0]?.claims[0];
  if (claim?.identity.mode !== "work") throw new Error("The child's step has no Work claim.");
  const link = host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1));
  if (link === undefined) throw new Error("The child's step has no thread.");
  return {
    parentId,
    runId,
    threadId: link.workflowLinkedThreadId,
    requestId: claim.identity.requestId,
    turnId: claim.identity.turnId,
  };
}

function purgeThread(host: RealWorkflowHost, threadId: string) {
  return host.boot.json("/api/host-control/thread-purge", "POST", {
    scope: { kind: "thread", mode: "work", threadId },
    confirm: true,
  });
}

function eraseProject(host: RealWorkflowHost) {
  return host.boot.json("/api/host-control/thread-purge", "POST", {
    scope: { kind: "project", projectId: host.projectId },
    confirm: true,
  });
}

/** Calls the engine's own quiesce, then records what held once the scope was quiet. */
function atQuiet<T>(host: RealWorkflowHost, read: (scope: ScriptedWorkflowErasureScope) => T) {
  const seen: T[] = [];
  const driver = host.engine.driver;
  const quiesce = driver.quiesce.bind(driver);
  vi.spyOn(driver, "quiesce").mockImplementation(async (scope) => {
    const erasure = await quiesce(scope);
    seen.push(read(scope));
    return erasure;
  });
  return seen;
}

/** Holds Work's turn cancel until `open`; the purge's interrupt waits on it. */
function holdCancels(host: RealWorkflowHost) {
  let open: (pass: boolean) => void = () => undefined;
  const gate = new Promise<boolean>((resolve) => {
    open = resolve;
  });
  const work = host.engine.host.work;
  const cancel = work.cancelTurn.bind(work);
  vi.spyOn(work, "cancelTurn").mockImplementation(async (turn) => {
    if (await gate) await cancel(turn);
  });
  return {
    /** Lets every held cancel through to Work. */
    release: () => open(true),
    /** Ends the held cancels without reaching Work, as a crashed host never does. */
    drop: () => open(false),
  };
}

const ENDED: ReadonlyArray<FolderTurnState["status"]> = ["completed", "cancelled", "failed"];

function turnEnded(host: RealWorkflowHost, requestId: string): boolean {
  const status = host.turn(requestId)?.status;
  return status !== undefined && ENDED.includes(status);
}

function rows(host: RealWorkflowHost, sql: string, ...args: ReadonlyArray<string>) {
  return host.boot.persistence.connection
    .prepare(sql)
    .all(...args)
    .filter(isRecord);
}

/** Journal rows of any workflow record but released turns that name `id`. */
function workflowRowsNaming(host: RealWorkflowHost, id: string): number {
  return rows(
    host,
    `SELECT stream FROM event_journal
     WHERE stream LIKE 'scripted-workflow-%'
       AND stream != 'scripted-workflow-released-turn'
       AND (aggregate_id = ? OR instr(payload_json, ?) > 0)`,
    id,
    id,
  ).length;
}

function ownership(host: RealWorkflowHost, step: OpenStep) {
  return host.engine.ownership.ownsTurn(
    { mode: "work", requestId: step.requestId, turnId: step.turnId },
    step.threadId,
  );
}

function releasedOn(host: RealWorkflowHost, threadId: string) {
  return host.engine.store.projection.releasedTurnsOn(threadId);
}

// ---------------------------------------------------------------------------

describe("the erasure barrier", () => {
  // Enable joins the barrier with the Enable surface; this layer has no Enable route.
  it("the barrier refuses a start, a claim and a worker message in the scope while it is raised", async () => {
    const host = await realHost();
    const runId = await startRun(host);
    const definitionId = definitionOf(host);
    const script = host.script(runId);

    // The run's first step creates this thread; its purge holds the claim back.
    const stepThread = scriptedWorkflowNewThreadId(runId, 1, 1);
    const releaseStepThread = host.engine.ownership.raiseBarrier({
      kind: "thread",
      threadId: stepThread,
    });
    script.agent("triage", { brief: "[fx:barrier] Label the report." });
    await host.settle(runId);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(host.engine.store.readRun(runId)?.steps[0]?.attempts[0]?.claims).toEqual([]);
    expect(host.provider.requestsMarked("[fx:barrier]")).toHaveLength(0);

    // A thread's barrier refuses an agent's start on it.
    const owner = randomUUID();
    const releaseOwner = host.engine.ownership.raiseBarrier({ kind: "thread", threadId: owner });
    expect(
      host.engine.driver.startRun({
        definitionId,
        input: {},
        origin: "agent",
        key: "barrier",
        ownerThreadId: owner,
      }),
    ).toEqual({ status: "refused", reason: "erasing" });

    // A Project's barrier refuses a start from the page and the run's worker.
    const releaseProject = host.engine.ownership.raiseBarrier({
      kind: "project",
      projectId: host.projectId,
    });
    expect(
      host.engine.driver.startRun({
        definitionId,
        input: {},
        origin: "person",
        commandId: randomUUID(),
        principal: PERSON,
      }),
    ).toEqual({ status: "refused", reason: "erasing" });
    expect(script.step("note", 1)).toMatchObject({ type: "stop" });

    // Lifted, the run claims its step and the turn reaches the provider.
    releaseProject();
    releaseOwner();
    releaseStepThread();
    await host.settle(runId);
    await vi.waitFor(
      () => expect(host.provider.requestsMarked("[fx:barrier]")).toHaveLength(1),
      WAIT,
    );
  }, 60_000);
});

describe("purging a workflow's threads", () => {
  it("purging the owner cancels, interrupts and drains the run tree before removing it", async () => {
    const host = await realHost();
    const owner = await personThread(host);
    const step = await openStep(host, "[fx:owner]", owner);
    const seen = atQuiet(host, (scope) => {
      const run = host.engine.store.readRun(step.runId);
      return {
        scope,
        cancel: run?.cancel?.payload.cause,
        ended: run?.ended !== undefined,
        turnEnded: turnEnded(host, step.requestId),
        released: releasedOn(host, step.threadId),
        ownerStillThere: host.engine.host.work.readThread(owner) !== undefined,
      };
    });

    await purgeThread(host, owner);

    expect(seen).toEqual([
      {
        scope: { kind: "thread", threadId: owner },
        cancel: "erasure",
        ended: true,
        turnEnded: true,
        released: [{ mode: "work", requestId: step.requestId, turnId: step.turnId }],
        ownerStillThere: true,
      },
    ]);
    expect(host.engine.store.readRun(step.runId)).toBeUndefined();
    expect(host.engine.host.work.readThread(owner)).toBeUndefined();
    // The step's thread is the person's now, its turn released, not owned.
    expect(host.engine.host.work.readThread(step.threadId)).toBeDefined();
    expect(ownership(host, step)).toBe("released");
  }, 60_000);

  it("purging the owner removes the whole tree, child runs and their step turns included", async () => {
    const host = await realHost();
    const owner = await personThread(host);
    const step = await openChildStep(host, "[fx:tree]", owner);
    const seen = atQuiet(host, () => ({
      parent: host.engine.store.readRun(step.parentId)?.ended?.payload.outcome,
      child: host.engine.store.readRun(step.runId)?.ended?.payload.outcome,
      childCause: host.engine.store.readRun(step.runId)?.cancel?.payload.cause,
      turnEnded: turnEnded(host, step.requestId),
    }));

    await purgeThread(host, owner);

    expect(seen).toEqual([
      { parent: "cancelled", child: "cancelled", childCause: "erasure", turnEnded: true },
    ]);
    expect(host.engine.store.projection.runIds()).toEqual([]);
    expect(workflowRowsNaming(host, step.runId)).toBe(0);
    expect(workflowRowsNaming(host, step.parentId)).toBe(0);
    expect(releasedOn(host, step.threadId)).toEqual([
      { mode: "work", requestId: step.requestId, turnId: step.turnId },
    ]);
  }, 60_000);

  it("after erasure a fresh read of the running host shows nothing of the scope", async () => {
    const host = await realHost();
    const owner = await personThread(host);
    const step = await openStep(host, "[fx:fresh]", owner);

    await purgeThread(host, owner);

    expect(host.engine.store.projection.runIds()).not.toContain(step.runId);
    expect(
      host.engine.store.projection.link(scriptedWorkflowThreadLinkId(step.runId, 1, 1)),
    ).toBeUndefined();
    expect(await host.engine.driver.recover(step.runId)).toMatchObject({ status: "missing" });
    expect(workflowRowsNaming(host, step.runId)).toBe(0);
    expect(workflowRowsNaming(host, owner)).toBe(0);
  }, 60_000);

  it("no claim succeeds after erasure, also after a restart, and no erased turn is running", async () => {
    const host = await realHost();
    const owner = await personThread(host);
    const step = await openStep(host, "[fx:after]", owner);
    const activationId = host.engine.activations.current(step.runId);
    if (activationId === undefined) throw new Error("The run has no activation.");
    const requests = host.provider.requests.length;

    await purgeThread(host, owner);
    // The erased run's worker asks for another step: nothing is claimed.
    host.engine.driver.call(step.runId, activationId, {
      seq: 2,
      kind: "agent",
      form: "call",
      name: "again",
      argsDigest: "0".repeat(64),
    });
    await host.engine.driver.idle();
    expect(turnEnded(host, step.requestId)).toBe(true);

    await host.restart();
    await host.boot.recovered;
    expect(await host.engine.driver.recover(step.runId)).toMatchObject({ status: "missing" });
    expect(host.engine.store.readRun(step.runId)).toBeUndefined();
    expect(turnEnded(host, step.requestId)).toBe(true);
    expect(host.engine.host.work.turnsOnThread(step.threadId)).toHaveLength(1);
    expect(host.provider.requests).toHaveLength(requests);
  }, 60_000);

  it("purging a step thread settles its open step as thread-purged only after the attempt is quiet", async () => {
    const host = await realHost();
    const step = await openStep(host, "[fx:step]");
    const seen = atQuiet(host, () => ({
      settled: host.engine.store.readRun(step.runId)?.steps[0]?.attempts[0]?.settled,
      turnEnded: turnEnded(host, step.requestId),
    }));

    await purgeThread(host, step.threadId);

    expect(seen).toEqual([{ settled: undefined, turnEnded: true }]);
    await vi.waitFor(
      () =>
        expect(
          host.engine.store.readRun(step.runId)?.steps[0]?.attempts[0]?.settled?.payload,
        ).toMatchObject({ outcome: "failed", failure: "thread-purged" }),
      WAIT,
    );
    // The run is not the thread's; it stays, and so does its record of the step.
    expect(host.engine.store.readRun(step.runId)).toBeDefined();
    expect(host.engine.host.work.readThread(step.threadId)).toBeUndefined();
  }, 60_000);

  it("a Work creation that commits after the cancel leaves an empty linked thread that the purge accounts for", async () => {
    const host = await realHost();
    const owner = await personThread(host);
    const runId = await startRun(host, owner);

    // The step's thread creation waits until the purge's cancel is on the journal.
    let creating: () => void = () => undefined;
    const reached = new Promise<void>((resolve) => {
      creating = resolve;
    });
    let commit: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      commit = resolve;
    });
    const work = host.engine.host.work;
    const create = work.createThread.bind(work);
    vi.spyOn(work, "createThread").mockImplementation(async (command) => {
      creating();
      await gate;
      await create(command);
    });
    host.script(runId).agent("triage", { brief: "[fx:late] Label the report." });
    await reached;

    const purge = purgeThread(host, owner);
    await vi.waitFor(
      () => expect(host.engine.store.readRun(runId)?.cancel?.payload.cause).toBe("erasure"),
      WAIT,
    );
    commit();
    await purge;

    const stepThread = scriptedWorkflowNewThreadId(runId, 1, 1);
    expect(host.engine.host.work.readThread(stepThread)).toBeDefined();
    expect(host.engine.host.work.turnsOnThread(stepThread)).toEqual([]);
    expect(host.provider.requestsMarked("[fx:late]")).toHaveLength(0);
    // The claim the creation was for is released on the thread; the run and its link are gone.
    expect(releasedOn(host, stepThread)).toHaveLength(1);
    expect(host.engine.store.readRun(runId)).toBeUndefined();
    expect(workflowRowsNaming(host, stepThread)).toBe(0);
  }, 60_000);
});

describe("erasing a Project", () => {
  it("erasing a Project quiesces its runs, then removes its definitions and runs", async () => {
    const host = await realHost();
    const step = await openStep(host, "[fx:project]");
    const definitionId = definitionOf(host);
    const seen = atQuiet(host, (scope) => ({
      scope,
      ended: host.engine.store.readRun(step.runId)?.ended !== undefined,
      definition: host.engine.store.projection.definition(definitionId) !== undefined,
    }));

    await eraseProject(host);

    expect(seen).toEqual([
      { scope: { kind: "project", projectId: host.projectId }, ended: true, definition: true },
    ]);
    expect(host.engine.store.projection.definition(definitionId)).toBeUndefined();
    expect(host.engine.store.readRun(step.runId)).toBeUndefined();
    expect(workflowRowsNaming(host, host.projectId)).toBe(0);
    // No retention window selected the step's thread: it stays, with its turn released.
    expect(turnEnded(host, step.requestId)).toBe(true);
    expect(ownership(host, step)).toBe("released");
  }, 60_000);
});

describe("erasing a Project with a child run", () => {
  it("erasing a Project ends a parent and its child before removing both", async () => {
    const host = await realHost();
    const step = await openChildStep(host, "[fx:project-tree]");
    const seen = atQuiet(host, () => ({
      parent: host.engine.store.readRun(step.parentId)?.ended?.payload.outcome,
      child: host.engine.store.readRun(step.runId)?.ended?.payload.outcome,
      turnEnded: turnEnded(host, step.requestId),
    }));

    await eraseProject(host);

    expect(seen).toEqual([{ parent: "cancelled", child: "cancelled", turnEnded: true }]);
    expect(host.engine.store.projection.runIds()).toEqual([]);
    expect(workflowRowsNaming(host, host.projectId)).toBe(0);
    expect(ownership(host, step)).toBe("released");
  }, 60_000);
});

describe("a purge that stops", () => {
  it("a run that cannot quiesce in time stops the purge with nothing erased, and a retry succeeds", async () => {
    const host = await realHost({ quiesceTimeoutMs: 500 });
    const owner = await personThread(host);
    const step = await openStep(host, "[fx:slow]", owner);
    const cancels = holdCancels(host);

    await expect(purgeThread(host, owner)).rejects.toThrow(STILL_STOPPING);
    expect(host.engine.host.work.readThread(owner)).toBeDefined();
    expect(host.engine.store.readRun(step.runId)).toBeDefined();
    expect(workflowRowsNaming(host, step.runId)).toBeGreaterThan(0);
    // The barrier is down: the Project takes a new run.
    expect(
      host.engine.driver.startRun({
        definitionId: definitionOf(host),
        input: {},
        origin: "person",
        commandId: randomUUID(),
        principal: PERSON,
      }),
    ).toMatchObject({ status: "started" });

    cancels.release();
    await purgeThread(host, owner);
    expect(host.engine.host.work.readThread(owner)).toBeUndefined();
    expect(host.engine.store.readRun(step.runId)).toBeUndefined();
    expect(ownership(host, step)).toBe("released");
  }, 60_000);

  /** Starts the owner's purge, and crashes the host once the run's cancel is journaled. */
  async function crashDuringQuiescence(host: RealWorkflowHost, owner: string, step: OpenStep) {
    const cancels = holdCancels(host);
    const purge = purgeThread(host, owner).then(
      () => "finished",
      () => "stopped",
    );
    await vi.waitFor(
      () => expect(host.engine.store.readRun(step.runId)?.cancel?.payload.cause).toBe("erasure"),
      WAIT,
    );
    await host.restart();
    cancels.drop();
    await purge;
    await host.boot.recovered;
  }

  it("a crash during quiescence finishes the cancel at the next start, and a retry starts over with a fresh selection", async () => {
    const host = await realHost();
    const owner = await personThread(host);
    const step = await openStep(host, "[fx:crash]", owner);

    await crashDuringQuiescence(host, owner, step);

    await vi.waitFor(
      () => expect(host.engine.store.readRun(step.runId)?.ended).toBeDefined(),
      WAIT,
    );
    expect(host.engine.host.work.readThread(owner)).toBeDefined();
    // The barrier lived in the crashed host's memory: the owner starts another run.
    const second = await startRun(host, owner);

    await purgeThread(host, owner);
    expect(host.engine.store.readRun(step.runId)).toBeUndefined();
    expect(host.engine.store.readRun(second)).toBeUndefined();
    expect(host.engine.host.work.readThread(owner)).toBeUndefined();
  }, 60_000);

  it("a retry after a crash that followed the cancel still records the released turns of runs that already ended, before any removal", async () => {
    const host = await realHost();
    const owner = await personThread(host);
    const step = await openStep(host, "[fx:retry]", owner);
    await crashDuringQuiescence(host, owner, step);
    await vi.waitFor(
      () => expect(host.engine.store.readRun(step.runId)?.ended).toBeDefined(),
      WAIT,
    );
    expect(releasedOn(host, step.threadId)).toEqual([]);
    const seen = atQuiet(host, () => ({
      released: releasedOn(host, step.threadId),
      runStillThere: host.engine.store.readRun(step.runId) !== undefined,
    }));

    await purgeThread(host, owner);

    expect(seen).toEqual([
      {
        released: [{ mode: "work", requestId: step.requestId, turnId: step.turnId }],
        runStillThere: true,
      },
    ]);
    expect(ownership(host, step)).toBe("released");
  }, 60_000);
});

// ---------------------------------------------------------------------------
// A surviving step thread's stops, written to the journal the way Work writes
// a usage-limited stop, while the host is down.

async function setUsageDefaults(host: RealWorkflowHost): Promise<void> {
  const work = await host.boot.json("/api/work/threads/bootstrap", "GET");
  const stored = isRecord(work) && isRecord(work.settings) ? work.settings : undefined;
  await host.boot.json("/api/work/threads/commands", "POST", {
    kind: THREAD_COMMAND.folder.updateSettings,
    expectedVersion: typeof stored?.version === "number" ? stored.version : 0,
    defaultAccess: typeof stored?.defaultAccess === "string" ? stored.defaultAccess : "ask-first",
    restartContinuation: true,
  });
  const shell = await host.boot.json("/api/shell/bootstrap", "POST");
  if (!isRecord(shell) || !isRecord(shell.settings)) throw new Error("The shell has no settings.");
  await host.boot.json("/api/shell/commands", "POST", {
    kind: "replace-settings",
    windowId: host.windowId,
    expectedVersion: shell.settingsVersion,
    settings: {
      ...shell.settings,
      usageLimitResumeAtResetByDefault: true,
      usageLimitSnoozeUntilResetByDefault: true,
    },
  });
}

/** Stops the host, lets `write` use its journal alone, and boots it again. */
async function whileStopped(
  host: RealWorkflowHost,
  write: (persistence: PersistenceService) => void,
): Promise<void> {
  host.provider.abandonOpen();
  await host.boot.stop();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        write(yield* Persistence);
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: host.directory }))),
  );
  await host.start();
  await host.boot.recovered;
}

function usageLimited(persistence: PersistenceService, step: OpenStep, limit: ProviderUsageLimit) {
  const at = new Date().toISOString();
  persistence.journal.append({
    aggregate: { aggregateType: "work-turn", aggregateId: step.requestId },
    expectedVersion: readAggregateVersion(persistence.connection, "work-turn", step.requestId),
    events: [
      {
        eventId: randomUUID(),
        eventName: "thread.folder.turn-updated@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: SYSTEM_ACTOR,
        occurredAt: at,
        payload: {
          kind: "turn-updated",
          requestId: step.requestId,
          threadId: step.threadId,
          turnId: step.turnId,
          status: "waiting",
          failure: {
            category: "rate-limited",
            message: "The provider's usage limit stopped this turn.",
            usageLimit: limit,
          },
          updatedAt: at,
        },
      },
    ],
  });
}

describe("a surviving step thread", () => {
  it("a surviving step thread's stops are offered to the person and never armed, over two boots", async () => {
    const host = await realHost();
    await setUsageDefaults(host);
    const owner = await personThread(host);
    const step = await openStep(host, "[fx:stop]", owner);
    const limit = {
      kind: "temporary",
      resetsAt: decodeUtcTimestamp(new Date(Date.now() + HOUR_MS).toISOString()),
    } as const;
    await whileStopped(host, (persistence) => usageLimited(persistence, step, limit));

    await purgeThread(host, owner);

    for (const boot of ["after the purge", "after one restart", "after two restarts"]) {
      // The stop stays on the thread for the person to resume.
      expect({ boot, turn: host.turn(step.requestId) }).toMatchObject({
        boot,
        turn: { status: "waiting", failure: { usageLimit: limit } },
      });
      expect({ boot, owner: ownership(host, step) }).toEqual({ boot, owner: "released" });
      // Nothing arms it: no default, no scheduled resume.
      expect(
        rows(host, "SELECT key FROM usage_limit_default_store WHERE thread_id = ?", step.threadId),
      ).toEqual([]);
      expect(
        rows(host, "SELECT * FROM usage_resume_projection WHERE aggregate_id = ?", step.threadId),
      ).toEqual([]);
      expect(host.engine.host.work.readThread(step.threadId)?.usageResume).toBeUndefined();
      if (boot !== "after two restarts") {
        await host.restart();
        await host.boot.recovered;
      }
    }
    expect(host.provider.requestsMarked("[fx:stop]")).toHaveLength(1);
  }, 90_000);
});

// ---------------------------------------------------------------------------
// A checkout Project erased while a step's thread creation is under way.

describe("erasing a checkout Project during a Code creation", () => {
  it("erasing a Project during a Code creation asks Code for no recovery under the barrier, and the next host start removes the folder", async () => {
    const host = await RealWorkflowHost.create();
    hosts.push(host);
    host.codeProject = true;
    const erasing = () => host.engine.ownership.isErasing(host.checkoutProjectId);
    // Every recovery the workflow asks Code for, and whether the barrier stood.
    const recoveries: Array<{ readonly threadId: string; readonly erasing: boolean }> = [];
    host.wrapCode = (code) => ({
      ...code,
      recoverUnboundCreation: (threadId) => {
        recoveries.push({ threadId, erasing: erasing() });
        return code.recoverUnboundCreation(threadId);
      },
    });
    await host.start();

    // The creation stops once Code has made the worktree, until the purge's cancel is journaled.
    const made = new Gate();
    const create = ManagedWorktreeService.prototype.create;
    let held = false;
    vi.spyOn(ManagedWorktreeService.prototype, "create").mockImplementation(async function (
      this: ManagedWorktreeService,
      ...args
    ) {
      const created = await create.apply(this, args);
      if (!held) {
        held = true;
        await made.arrive();
      }
      return created;
    });
    // Code's own compensation for the aborted creation runs under the barrier,
    // as the winner table expects. Here it is faked to answer `interrupted`
    // without running, as when it cannot read the receipt, so the folder stays
    // for the next host start. Every rollback is recorded with whether the
    // barrier stood.
    const rollback = ManagedWorktreeService.prototype.rollbackCreation;
    const rollbacks: Array<{ readonly erasing: boolean; readonly status: string }> = [];
    vi.spyOn(ManagedWorktreeService.prototype, "rollbackCreation").mockImplementation(
      async function (this: ManagedWorktreeService, ...args) {
        if (erasing()) {
          rollbacks.push({ erasing: true, status: "interrupted" });
          return { status: "interrupted" };
        }
        const result = await rollback.apply(this, args);
        rollbacks.push({ erasing: false, status: result.status });
        return result;
      },
    );

    const { runId } = await host.startCodeStep("[fx:code-purge]");
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    await made.reached;
    const [folder] = await host.codeWorktrees();
    if (folder === undefined) throw new Error("Code made no worktree");

    const purge = eraseCodeProject(host);
    await vi.waitFor(
      () => expect(host.engine.store.readRun(runId)?.cancel?.payload.cause).toBe("erasure"),
      WAIT,
    );
    made.open();
    await purge;

    // The run is erased; the creation was aborted, and nothing removed its folder.
    expect(host.engine.store.readRun(runId)).toBeUndefined();
    expect(host.engine.host.code?.readThread(threadId)).toBeUndefined();
    // Code's own compensation for the abort was its one attempt; the workflow asked for none.
    expect(rollbacks).toEqual([{ erasing: true, status: "interrupted" }]);
    expect(recoveries).toEqual([]);
    expect(existsSync(folder)).toBe(true);
    expect(host.provider.requests).toHaveLength(0);

    // The next host start's own pass removes the folder no thread was made for.
    vi.restoreAllMocks();
    for (const boot of ["the next start", "the start after it"]) {
      await host.restart();
      await host.boot.recovered;
      expect({ boot, left: existsSync(folder) }).toEqual({ boot, left: false });
      expect({ boot, worktrees: await host.codeWorktrees() }).toEqual({ boot, worktrees: [] });
      expect(host.engine.host.code?.readThread(threadId)).toBeUndefined();
      expect(host.engine.store.readRun(runId)).toBeUndefined();
    }
    expect(recoveries).toEqual([]);
    expect(host.provider.requests).toHaveLength(0);
  }, 120_000);
});

function eraseCodeProject(host: RealWorkflowHost) {
  return host.boot.json("/api/host-control/thread-purge", "POST", {
    scope: { kind: "project", projectId: host.checkoutProjectId },
    confirm: true,
  });
}
