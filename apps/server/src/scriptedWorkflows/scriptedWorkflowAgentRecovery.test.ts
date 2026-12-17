import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeUtcTimestamp,
  LOCAL_HOST_ID,
  TOOL_EFFECT_AGGREGATE_TYPE,
  TOOL_EFFECT_EVENT_NAMES,
  USAGE_RESUME_SCHEDULED,
  type ProviderUsageLimit,
  type UtcTimestamp,
  type WorkTurnState,
} from "@octant/contracts";
import {
  decodeScriptedWorkflowAgentRequest,
  SCRIPTED_WORKFLOW_EVENT_NAMES,
} from "@octant/contracts/scripted-workflows";
import { judgeScriptedWorkflowThreadWait } from "@octant/domain/scripted-workflow-policy";
import { RESTART_CONTINUATION_PROMPT } from "../harness/restartContinuation";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import type { PersistenceService } from "../persistence/persistenceService";
import { readAggregateVersion } from "../persistence/chatProjection";
import { JournalWriteFailed } from "../persistence/journalErrors";
import {
  createScriptedWorkflowWorkLaunchPort,
  scriptedWorkflowWorkPredecessorHolds,
} from "./scriptedWorkflowAgentLaunchPort";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import {
  FIXTURE_MODEL,
  heldReply,
  RealWorkflowHost,
  type FixtureReply,
} from "./scriptedWorkflowRealHost.test-support";

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const host of hosts.splice(0)) await host.close();
});

const HOUR_MS = 60 * 60 * 1000;
const LOCAL_ACTOR = {
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000002",
} as const;
const SYSTEM_ACTOR = { kind: "system", actorId: "00000000-0000-4000-8000-000000000002" } as const;

type Json = Readonly<Record<string, unknown>>;
const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// ---------------------------------------------------------------------------
// The host and the person's settings

/**
 * One host with the restart-continuation setting and both usage-limit defaults
 * set together to `defaults`: every title runs with them on and with them off.
 */
async function realHost(defaults: boolean): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  await host.start();
  await setDefaults(host, defaults);
  return host;
}

async function setDefaults(host: RealWorkflowHost, on: boolean): Promise<void> {
  const work = await host.boot.json("/api/work/threads/bootstrap", "GET");
  const stored = isRecord(work) && isRecord(work.settings) ? work.settings : undefined;
  await host.boot.json("/api/work/threads/commands", "POST", {
    kind: "update-work-settings",
    expectedVersion: typeof stored?.version === "number" ? stored.version : 0,
    defaultAccess: typeof stored?.defaultAccess === "string" ? stored.defaultAccess : "ask-first",
    restartContinuation: on,
  });
  const shell = await host.boot.json("/api/shell/bootstrap", "POST");
  if (!isRecord(shell) || !isRecord(shell.settings)) throw new Error("The shell has no settings.");
  await host.boot.json("/api/shell/commands", "POST", {
    kind: "replace-settings",
    windowId: host.windowId,
    expectedVersion: shell.settingsVersion,
    settings: {
      ...shell.settings,
      usageLimitResumeAtResetByDefault: on,
      usageLimitSnoozeUntilResetByDefault: on,
    },
  });
}

// ---------------------------------------------------------------------------
// Steps, restarts and stops

/** What the first step of a run claimed: the turn, its thread and the run. */
interface Step {
  readonly runId: string;
  readonly requestId: string;
  readonly turnId: string;
  readonly threadId: string;
}

/** Replies to the provider's requests in order, the last one for every request after. */
function replyInOrder(host: RealWorkflowHost, ...replies: ReadonlyArray<FixtureReply>): void {
  const queue = [...replies];
  host.provider.respond = () => queue.shift() ?? { kind: "text", text: "Done." };
}

/** Starts a run whose one agent step's turn is open at the provider and not answered. */
async function startOpenStep(
  host: RealWorkflowHost,
  marker: string,
  options: { readonly level?: "auto" | "full-access"; readonly brief?: string } = {},
): Promise<Step> {
  const definitionId = host.enable("triage", options.level ?? "auto");
  const runId = await host.startRun(definitionId);
  host.script(runId).agent("triage", { brief: options.brief ?? `${marker} Label the report.` });
  await vi.waitFor(() => expect(host.provider.requestsMarked(marker)).toHaveLength(1), {
    timeout: 15_000,
    interval: 50,
  });
  return stepOf(host, runId);
}

function stepOf(host: RealWorkflowHost, runId: string, slot = "first"): Step {
  const claim = host.engine.store
    .readRun(runId)
    ?.steps[0]?.attempts[0]?.claims.find((candidate) => candidate.slot === slot);
  if (claim?.identity.mode !== "work") throw new Error(`The step has no Work claim in ${slot}.`);
  const turn = host.turn(claim.identity.requestId);
  const link = host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1));
  const threadId = turn === undefined ? link?.workflowLinkedThreadId : String(turn.threadId);
  if (threadId === undefined) throw new Error("The step has no thread.");
  return { runId, ...claim.identity, threadId };
}

/** Shutdown can settle the harness before SQLite closes. A crash leaves the turn open for replay. */
async function stopAtCrash(host: RealWorkflowHost): Promise<void> {
  host.provider.abandonOpen();
  vi.spyOn(host.boot.persistence.journal, "append").mockImplementation(() => {
    throw new JournalWriteFailed({ operation: "append" });
  });
  await host.boot.stop();
}

async function crash(host: RealWorkflowHost): Promise<void> {
  await stopAtCrash(host);
  await host.start();
  await host.boot.recovered;
}

function runOf(host: RealWorkflowHost, runId: string) {
  const run = host.engine.store.readRun(runId);
  if (run === undefined) throw new Error("The run is missing.");
  return run;
}

function pauseOf(host: RealWorkflowHost, runId: string) {
  return runOf(host, runId).pause;
}

function claimsOf(host: RealWorkflowHost, runId: string) {
  return runOf(host, runId).steps[0]?.attempts.at(-1)?.claims ?? [];
}

function turnsOn(host: RealWorkflowHost, threadId: string): ReadonlyArray<WorkTurnState> {
  return host.engine.host.work.turnsOnThread(threadId);
}

/** A person's Continue on the run's current pause. */
function personContinues(host: RealWorkflowHost, runId: string) {
  return host.engine.driver.command({
    kind: "continue",
    runId,
    commandId: randomUUID(),
    principal: { kind: "local-user" },
    pausedAt: pauseOf(host, runId)?.version ?? 0,
  });
}

function personContinuesAtReset(host: RealWorkflowHost, runId: string) {
  return host.engine.driver.command({
    kind: "continue-at-reset",
    runId,
    commandId: randomUUID(),
    principal: { kind: "local-user" },
    pausedAt: pauseOf(host, runId)?.version ?? 0,
  });
}

/** The rows of a table the restart and usage paths write, read from the host's own store. */
function rows(host: RealWorkflowHost, sql: string, ...args: ReadonlyArray<string>) {
  return host.boot.persistence.connection
    .prepare(sql)
    .all(...args)
    .filter(isRecord);
}

function continuationAttempts(host: RealWorkflowHost, threadId: string) {
  return rows(
    host,
    "SELECT thread_id, operation_id, attempts FROM code_restart_continuation_store WHERE thread_id = ?",
    threadId,
  );
}

function usageDefaultRecords(host: RealWorkflowHost, threadId: string) {
  return rows(host, "SELECT key FROM usage_limit_default_store WHERE thread_id = ?", threadId);
}

function usageResumeRows(host: RealWorkflowHost, threadId: string) {
  return rows(host, "SELECT * FROM usage_resume_projection WHERE aggregate_id = ?", threadId);
}

async function settled(host: RealWorkflowHost, runId: string): Promise<void> {
  await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), {
    timeout: 15_000,
    interval: 50,
  });
}

/** The pause kind a run reached after `waitFor`, once recovery has nothing left to do. */
async function pausedAs(host: RealWorkflowHost, runId: string, reason: string): Promise<void> {
  await vi.waitFor(
    async () => {
      await host.settle(runId);
      expect(pauseOf(host, runId)?.payload.reason).toBe(reason);
    },
    { timeout: 15_000, interval: 50 },
  );
}

// ---------------------------------------------------------------------------
// A provider usage limit
//
// The loopback provider speaks the Ollama protocol, whose driver never reports a
// usage limit: only the Claude and Codex runtimes do. So the stop is journaled
// the way Work journals it (a waiting turn whose failure carries the provider's
// limit), and everything after it is real: Work's projection rebuilt at boot,
// the usage-limit defaults, the usage resume service, the workflow's recovery.

/** Stops the host, lets `write` use its journal alone, and boots it again. */
async function whileStopped(
  host: RealWorkflowHost,
  write: (persistence: PersistenceService) => void,
): Promise<void> {
  await stopAtCrash(host);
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

function usageLimited(
  persistence: PersistenceService,
  step: Step,
  limit: ProviderUsageLimit,
  at = new Date().toISOString(),
): void {
  persistence.journal.append({
    aggregate: { aggregateType: "work-turn", aggregateId: step.requestId },
    expectedVersion: readAggregateVersion(persistence.connection, "work-turn", step.requestId),
    events: [
      {
        eventId: randomUUID(),
        eventName: "work.turn-updated@1",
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

/** The settlement an earlier start wrote for a turn it cut off while the turn was still only accepted. */
function cutOffBeforeProvider(persistence: PersistenceService, step: Step): void {
  const at = new Date().toISOString();
  persistence.journal.append({
    aggregate: { aggregateType: "work-turn", aggregateId: step.requestId },
    expectedVersion: readAggregateVersion(persistence.connection, "work-turn", step.requestId),
    events: [
      {
        eventId: randomUUID(),
        eventName: "work.turn-updated@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: SYSTEM_ACTOR,
        occurredAt: at,
        payload: {
          kind: "turn-updated",
          requestId: step.requestId,
          threadId: step.threadId,
          turnId: step.turnId,
          status: "failed",
          failure: {
            category: "interrupted",
            message: "Octant restarted before this turn finished.",
            cause: "restart-before-provider",
          },
          updatedAt: at,
        },
      },
    ],
  });
}

/** A side-effecting call the turn started and nobody saw finish, as the ledger journals its start. */
function toolCallStarted(persistence: PersistenceService, step: Step): void {
  persistence.journal.append({
    aggregate: { aggregateType: TOOL_EFFECT_AGGREGATE_TYPE, aggregateId: step.requestId },
    expectedVersion: readAggregateVersion(
      persistence.connection,
      TOOL_EFFECT_AGGREGATE_TYPE,
      step.requestId,
    ),
    events: [
      {
        eventId: randomUUID(),
        eventName: TOOL_EFFECT_EVENT_NAMES.intended,
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: SYSTEM_ACTOR,
        occurredAt: new Date().toISOString(),
        payload: {
          threadId: step.threadId,
          turnId: step.requestId,
          toolCallId: "call-1",
          toolName: "write",
          effect: "side-effecting",
          origin: "host",
        },
      },
    ],
  });
}

/** The person's opt-in to resume at the reset, journaled on the thread as the command would. */
function resumeScheduled(
  persistence: PersistenceService,
  step: Step,
  limit: ProviderUsageLimit & { readonly resetsAt: UtcTimestamp },
  providerInstanceId: string,
): void {
  persistence.journal.append({
    aggregate: { aggregateType: "work-thread", aggregateId: step.threadId },
    expectedVersion: readAggregateVersion(persistence.connection, "work-thread", step.threadId),
    events: [
      {
        eventId: randomUUID(),
        eventName: USAGE_RESUME_SCHEDULED,
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: LOCAL_ACTOR,
        occurredAt: new Date().toISOString(),
        payload: {
          resume: {
            threadId: step.threadId,
            turnId: step.turnId,
            providerInstanceId,
            usageLimit: limit,
            resetsAt: limit.resetsAt,
            scheduledAt: new Date().toISOString(),
          },
        },
      },
    ],
  });
}

const later = (ms: number) => decodeUtcTimestamp(new Date(Date.now() + ms).toISOString());

/** An open step whose turn a usage limit stopped, after the host's next boot. */
async function usageStoppedStep(
  host: RealWorkflowHost,
  marker: string,
  limit: ProviderUsageLimit,
): Promise<Step> {
  const held = heldReply();
  replyInOrder(host, held.reply);
  const step = await startOpenStep(host, marker);
  await whileStopped(host, (persistence) => usageLimited(persistence, step, limit));
  return step;
}

// ---------------------------------------------------------------------------
// A thread the workflow does not own

async function ordinaryTurn(
  host: RealWorkflowHost,
  prompt: string,
  existingThread?: string,
): Promise<{ readonly threadId: string; readonly requestId: string; readonly turnId: string }> {
  const threadId = existingThread ?? randomUUID();
  const bindingRevisionId = host.engine.host.work.bindingRevisionOf(host.projectId);
  if (bindingRevisionId === undefined) throw new Error("The Project has no binding revision.");
  if (existingThread === undefined) {
    await host.boot.json("/api/work/threads/commands", "POST", {
      kind: "create-work-thread",
      threadId,
      projectId: host.projectId,
      title: "Ordinary thread",
      providerInstanceId: host.providerInstanceId,
      modelId: FIXTURE_MODEL,
      hostId: LOCAL_HOST_ID,
      bindingRevisionId,
      workingDirectory: ".",
      access: "auto",
    });
  }
  const requestId = randomUUID();
  const turnId = randomUUID();
  await host.boot.json("/api/work/turns", "POST", {
    kind: "start-work-thread-turn",
    requestId,
    threadId,
    turnId,
    prompt,
    authority: {
      hostId: LOCAL_HOST_ID,
      projectId: host.projectId,
      bindingRevisionId,
      workingDirectory: ".",
      confinementPosture: "project-root-confined",
      providerInstanceId: host.providerInstanceId,
      modelId: FIXTURE_MODEL,
    },
  });
  return { threadId, requestId, turnId };
}

// ---------------------------------------------------------------------------

describe.each([
  ["on", true],
  ["off", false],
] as const)("with the restart and usage defaults %s", (_state, defaults) => {
  describe("a workflow's turns after a restart", () => {
    it("restart continuation leaves a workflow turn alone and records only the cut-off", async () => {
      const host = await realHost(defaults);
      const held = heldReply();
      replyInOrder(host, held.reply);
      const step = await startOpenStep(host, "[fx:cut]");

      await crash(host);
      held.release({ kind: "text", text: "Too late." });

      const turn = host.turn(step.requestId);
      expect(turn).toMatchObject({ status: "failed", failure: { cause: "restart" } });
      // Nothing continued it: the thread holds the one cut-off turn and the provider saw one request.
      expect(turnsOn(host, step.threadId)).toHaveLength(1);
      expect(host.provider.requestsMarked("[fx:cut]")).toHaveLength(1);
      expect(continuationAttempts(host, step.threadId)).toEqual([]);
      const ended = claimsOf(host, step.runId)[0]?.ended;
      expect(ended?.payload.outcome).toBe("cut-off");
      expect(pauseOf(host, step.runId)?.payload.reason).toBe("cut-off");
    }, 60_000);

    it("no continuation attempt or harness lift happens until the workflow continues", async () => {
      const host = await realHost(defaults);
      replyInOrder(host, heldReply().reply);
      const step = await startOpenStep(host, "[fx:wait]");
      await crash(host);

      // The restart paths ran before recovery and left the stopped turn alone,
      // and the harness session the restart parked is still waiting for its lift.
      expect(pauseOf(host, step.runId)?.payload.reason).toBe("cut-off");
      expect(continuationAttempts(host, step.threadId)).toEqual([]);
      const probe = () => ordinaryTurn(host, "[fx:probe] Is this thread open?", step.threadId);
      await expect(probe()).rejects.toThrow("This thread is paused");
      expect(turnsOn(host, step.threadId)).toHaveLength(1);
      expect(host.provider.requests).toHaveLength(1);
      expect(host.names(step.runId).filter((name) => name === "launch-claimed")).toHaveLength(1);

      expect(personContinues(host, step.runId).status).toBe("done");
      await settled(host, step.runId);
      // Only the workflow's own claim lifted it, and continued the turn as a turn of its own.
      const own = stepOf(host, step.runId, "continuation-1");
      expect(turnsOn(host, step.threadId).map((turn) => String(turn.requestId))).toEqual([
        step.requestId,
        own.requestId,
      ]);
      const accepted = await probe();
      await expect
        .poll(() => host.turn(accepted.requestId)?.status, { timeout: 15_000 })
        .toBe("completed");
      expect(continuationAttempts(host, step.threadId)).toEqual([]);
    }, 60_000);

    it("a restart during a step's turn pauses the run as cut-off with the hold's detail", async () => {
      const host = await realHost(defaults);
      replyInOrder(host, heldReply().reply);
      const step = await startOpenStep(host, "[fx:tool]");

      // The turn's file write had started and nobody saw it finish when the host stopped.
      await whileStopped(host, (persistence) => toolCallStarted(persistence, step));

      const pause = pauseOf(host, step.runId);
      expect(pause?.payload.reason).toBe("cut-off");
      expect(pause?.payload.message).toBe(
        'Octant stopped while the tool "write" was running, so it may or may not have taken effect. Check it, then continue.',
      );
      expect(host.provider.requests).toHaveLength(1);
      expect(turnsOn(host, step.threadId)).toHaveLength(1);
    }, 60_000);

    it("a turn an earlier start cut off before it reached its provider still cannot resume on a later start", async () => {
      const host = await realHost(defaults);
      replyInOrder(host, heldReply().reply);
      const step = await startOpenStep(host, "[fx:never-sent]");
      // This start finds the turn settled already; only the turn's own record says it never reached its provider.
      await whileStopped(host, (persistence) => cutOffBeforeProvider(persistence, step));
      await pausedAs(host, step.runId, "cut-off");

      expect(personContinues(host, step.runId).status).toBe("done");
      await vi.waitFor(
        () =>
          expect(pauseOf(host, step.runId)?.payload.message).toBe(
            "The turn stopped before it reached its provider, so its message was never sent. Send it again.",
          ),
        { timeout: 20_000, interval: 50 },
      );
      expect(pauseOf(host, step.runId)?.payload.reason).toBe("cut-off");
      expect(host.provider.requests).toHaveLength(1);
      expect(turnsOn(host, step.threadId)).toHaveLength(1);
    }, 60_000);

    it("continue dispatches one continuation with the restart prompt", async () => {
      const host = await realHost(defaults);
      replyInOrder(host, heldReply().reply, { kind: "text", text: "Picked it up." });
      const step = await startOpenStep(host, "[fx:go]");
      await crash(host);

      const command = personContinues(host, step.runId);
      expect(command.status).toBe("done");
      await settled(host, step.runId);

      const own = stepOf(host, step.runId, "continuation-1");
      expect(host.turn(own.requestId)).toMatchObject({
        status: "completed",
        prompt: RESTART_CONTINUATION_PROMPT,
      });
      expect(turnsOn(host, step.threadId)).toHaveLength(2);
      expect(host.provider.requests).toHaveLength(2);
      expect(host.provider.requests[1]?.userMessages.join("\n")).toContain(
        RESTART_CONTINUATION_PROMPT,
      );
      expect(
        host.engine.store.readRun(step.runId)?.steps[0]?.attempts[0]?.settled?.payload,
      ).toMatchObject({ outcome: "done", reply: "Picked it up." });
      // A second Continue on the same pause is refused: the pause it answered is gone.
      expect(personContinues(host, step.runId).status).toBe("refused");
      expect(host.provider.requests).toHaveLength(2);
    }, 60_000);

    it("the continuation's own accepted turn passes Work's checks after acceptance", async () => {
      const host = await realHost(defaults);
      replyInOrder(host, heldReply().reply, { kind: "text", text: "Done after the restart." });
      const step = await startOpenStep(host, "[fx:after-acceptance]");
      await crash(host);
      expect(personContinues(host, step.runId).status).toBe("done");
      await settled(host, step.runId);

      // The turn passed the fence both before and after Work accepted it, so it reached the provider.
      expect(host.names(step.runId)).not.toContain("launch-refused");
      expect(host.provider.requests).toHaveLength(2);
      const own = stepOf(host, step.runId, "continuation-1");
      expect(host.turn(own.requestId)?.status).toBe("completed");
      // Read from Work's own turns: once the continuation is accepted, the stopped turn is
      // no longer the thread's latest, and the thread's turns after it are exactly the continuation.
      const holds = scriptedWorkflowWorkPredecessorHolds(host.engine.host.work);
      const ref = { runId: step.runId, seq: 1, attempt: 1, slot: "continuation-1", claim: 1 };
      expect(holds(runOf(host, step.runId), ref, "after-acceptance")).toBe(true);
      expect(holds(runOf(host, step.runId), ref, "before-acceptance")).toBe(false);
    }, 60_000);

    it("another turn after the stopped one, before or after acceptance, a Done thread or a changed account supersedes the continuation and sends nothing", async () => {
      const supersededBy = async (
        marker: string,
        interfere: (host: RealWorkflowHost, step: Step) => Promise<void>,
      ) => {
        const host = await realHost(defaults);
        replyInOrder(host, heldReply().reply);
        const step = await startOpenStep(host, marker);
        await crash(host);
        await interfere(host, step);
        const turns = turnsOn(host, step.threadId).length;
        const requests = host.provider.requests.length;

        expect(personContinues(host, step.runId).status).toBe("done");
        await pausedAs(host, step.runId, "continuation-superseded");

        // Nothing was claimed or sent, and only Retry and Cancel are offered.
        expect(claimsOf(host, step.runId).map((claim) => claim.slot)).toEqual(["first"]);
        expect(turnsOn(host, step.threadId)).toHaveLength(turns);
        expect(host.provider.requests).toHaveLength(requests);
        expect(personContinues(host, step.runId)).toMatchObject({ status: "refused" });
        await host.close();
        hosts.splice(hosts.indexOf(host), 1);
      };

      // Before acceptance: the person sent a turn of their own after the stopped one.
      await supersededBy("[fx:other-turn]", async (host, step) => {
        await host.engine.host.work.prepareContinuation(step.threadId, step.requestId);
        const other = await ordinaryTurn(host, "[fx:other] A turn of my own.", step.threadId);
        await vi.waitFor(() => expect(host.turn(other.requestId)?.status).toBe("completed"), {
          timeout: 15_000,
          interval: 50,
        });
      });
      // The person marked the thread Done.
      await supersededBy("[fx:done]", async (host, step) => {
        await host.boot.json("/api/work/threads/commands", "POST", {
          kind: "confirm-work-thread-completion",
          threadId: step.threadId,
          expectedVersion: host.engine.host.work.readThread(step.threadId)?.version,
          deliveryTarget: host.engine.host.work.readThread(step.threadId)?.title,
        });
        expect(host.engine.host.work.readThread(step.threadId)?.completionConfirmed).toBe(true);
      });
      // The person moved the thread to another account of the provider.
      await supersededBy("[fx:account]", async (host, step) => {
        const other = randomUUID();
        await host.boot.json("/api/providers/commands", "POST", {
          kind: "create-ollama-provider",
          instanceId: other,
          expectedVersion: 0,
          displayName: "Second account",
          configuration: { kind: "ollama-native-http", baseUrl: host.provider.baseUrl },
        });
        await host.engine.host.work.prepareContinuation(step.threadId, step.requestId);
        await host.boot.json("/api/work/threads/commands", "POST", {
          kind: "move-work-thread-account",
          threadId: step.threadId,
          expectedVersion: host.engine.host.work.readThread(step.threadId)?.version,
          providerInstanceId: other,
        });
        expect(String(host.engine.host.work.readThread(step.threadId)?.providerInstanceId)).toBe(
          other,
        );
      });

      // After acceptance: the continuation's turn was accepted, then another turn followed it,
      // so the thread's turns after the stopped one are no longer exactly the continuation.
      const host = await realHost(defaults);
      replyInOrder(host, heldReply().reply);
      const step = await startOpenStep(host, "[fx:after]");
      await crash(host);
      expect(personContinues(host, step.runId).status).toBe("done");
      await settled(host, step.runId);
      const holds = scriptedWorkflowWorkPredecessorHolds(host.engine.host.work);
      const ref = { runId: step.runId, seq: 1, attempt: 1, slot: "continuation-1", claim: 1 };
      expect(holds(runOf(host, step.runId), ref, "after-acceptance")).toBe(true);
      const later = await ordinaryTurn(host, "[fx:later] After the continuation.", step.threadId);
      await vi.waitFor(() => expect(host.turn(later.requestId)?.status).toBe("completed"), {
        timeout: 15_000,
        interval: 50,
      });
      expect(holds(runOf(host, step.runId), ref, "after-acceptance")).toBe(false);
    }, 180_000);

    it("a stale claim does nothing and pauses nothing", async () => {
      const host = await realHost(defaults);
      replyInOrder(host, heldReply().reply);
      const step = await startOpenStep(host, "[fx:stale]");
      await crash(host);
      const run = runOf(host, step.runId);
      const before = { names: host.names(step.runId), pause: pauseOf(host, step.runId)?.version };
      const request = decodeScriptedWorkflowAgentRequest(run.steps[0]?.request);
      const port = createScriptedWorkflowWorkLaunchPort({
        store: host.engine.store,
        ownership: host.engine.ownership,
        outputs: host.engine.host.structuredOutputs,
        work: host.engine.host.work,
        admitOutput: () => "not-recorded",
      });

      // A send for a claim that is not the step's current one, as a late activation would make.
      const claim = {
        runId: step.runId,
        seq: 1,
        attempt: 1,
        slot: "continuation-1",
        claim: 1,
        identity: { mode: "work", requestId: randomUUID(), turnId: randomUUID() },
      } as const;
      const answer = await port.send({
        claim,
        threadId: step.threadId,
        request,
        run,
        fence: (phase) => host.engine.ownership.admissionCurrent(claim, phase),
      });

      expect(answer).toEqual({ status: "fenced", recorded: false });
      await host.settle(step.runId);
      expect(host.names(step.runId)).toEqual(before.names);
      expect(pauseOf(host, step.runId)?.version).toBe(before.pause);
      expect(turnsOn(host, step.threadId)).toHaveLength(1);
      expect(host.provider.requests).toHaveLength(1);
    }, 60_000);

    it("a refused continuation keeps its slot", async () => {
      const host = await realHost(defaults);
      replyInOrder(host, heldReply().reply, { kind: "text", text: "Done on the second try." });
      const step = await startOpenStep(host, "[fx:slot]");
      await crash(host);

      // The step's thread reads as in Plan at the send, after the claim: Work refuses at admission.
      let reads = 0;
      Object.defineProperty(host.policy, "facts", {
        configurable: true,
        get: () => (++reads === 2 ? "plan-mode" : "hold"),
      });
      expect(personContinues(host, step.runId).status).toBe("done");
      await pausedAs(host, step.runId, "plan-mode");
      expect(claimsOf(host, step.runId).map((claim) => `${claim.slot}#${claim.claim}`)).toEqual([
        "first#1",
        "continuation-1#1",
      ]);
      expect(turnsOn(host, step.threadId)).toHaveLength(1);
      expect(host.provider.requests).toHaveLength(1);

      Object.defineProperty(host.policy, "facts", {
        configurable: true,
        value: "hold",
        writable: true,
      });
      expect(personContinues(host, step.runId).status).toBe("done");
      await settled(host, step.runId);

      // The refusal never became a turn, so the next claim takes the same slot.
      expect(claimsOf(host, step.runId).map((claim) => `${claim.slot}#${claim.claim}`)).toEqual([
        "first#1",
        "continuation-1#1",
        "continuation-1#2",
      ]);
      expect(turnsOn(host, step.threadId)).toHaveLength(2);
      expect(host.provider.requests).toHaveLength(2);
      const own = claimsOf(host, step.runId).at(-1)?.identity;
      expect(own?.mode === "work" ? host.turn(own.requestId)?.prompt : undefined).toBe(
        RESTART_CONTINUATION_PROMPT,
      );
    }, 60_000);

    it("a second restart while paused changes nothing", async () => {
      for (const kind of ["cut-off", "usage-limited"] as const) {
        const host = await realHost(defaults);
        let step: Step;
        if (kind === "cut-off") {
          replyInOrder(host, heldReply().reply);
          step = await startOpenStep(host, "[fx:twice-cut]");
          await crash(host);
        } else {
          step = await usageStoppedStep(host, "[fx:twice-usage]", {
            kind: "temporary",
            resetsAt: later(HOUR_MS),
          });
        }
        await pausedAs(host, step.runId, kind);
        const before = {
          names: host.names(step.runId),
          pauseVersion: pauseOf(host, step.runId)?.version,
          turns: turnsOn(host, step.threadId).map((turn) => `${turn.requestId}:${turn.status}`),
          requests: host.provider.requests.length,
        };

        await crash(host);
        await new Promise((resolve) => setTimeout(resolve, 300));

        expect(host.names(step.runId)).toEqual(before.names);
        expect(pauseOf(host, step.runId)?.version).toBe(before.pauseVersion);
        expect(
          turnsOn(host, step.threadId).map((turn) => `${turn.requestId}:${turn.status}`),
        ).toEqual(before.turns);
        expect(host.provider.requests).toHaveLength(before.requests);
        expect(continuationAttempts(host, step.threadId)).toEqual([]);
      }
    }, 90_000);

    it("the ownership check holds across a second crash", async () => {
      const host = await realHost(defaults);
      // The workflow's own continuation is open at the provider when the host stops again.
      replyInOrder(host, heldReply().reply, heldReply().reply);
      const step = await startOpenStep(host, "[fx:crash-twice]");
      await crash(host);
      expect(personContinues(host, step.runId).status).toBe("done");
      await vi.waitFor(() => expect(host.provider.requests).toHaveLength(2), {
        timeout: 15_000,
        interval: 50,
      });
      const own = stepOf(host, step.runId, "continuation-1");

      await crash(host);
      await new Promise((resolve) => setTimeout(resolve, 300));

      // Work's restart path would continue this turn with the setting on, had it not asked who owns it.
      expect(host.turn(own.requestId)).toMatchObject({
        status: "failed",
        failure: { cause: "restart" },
      });
      expect(turnsOn(host, step.threadId)).toHaveLength(2);
      expect(host.provider.requests).toHaveLength(2);
      expect(continuationAttempts(host, step.threadId)).toEqual([]);
      expect(pauseOf(host, step.runId)?.payload).toMatchObject({
        reason: "cut-off",
        slot: "continuation-2",
      });
    }, 90_000);

    it("the startup order holds", async () => {
      const host = await realHost(defaults);
      replyInOrder(host, heldReply().reply, heldReply().reply);
      const step = await startOpenStep(host, "[fx:order]");
      // A thread nobody owns, cut off at the same restart: the restart path is live on this host.
      const ordinary = await ordinaryTurn(host, "[fx:ordinary] Summarize the report.");
      await vi.waitFor(
        () => expect(host.provider.requestsMarked("[fx:ordinary]")).toHaveLength(1),
        {
          timeout: 15_000,
          interval: 50,
        },
      );

      await crash(host);

      expect(host.startupLog.slice(-2)).toEqual(["workflow-attached", "workflow-recovery"]);
      const sequenceOf = (aggregateId: string, eventName: string, like: string) =>
        rows(
          host,
          `SELECT MIN(global_sequence) AS sequence FROM event_journal
           WHERE aggregate_id = ? AND event_name = ? AND payload_json LIKE ?`,
          aggregateId,
          eventName,
          like,
        )[0]?.sequence;
      const settledBefore = sequenceOf(
        step.requestId,
        "work.turn-updated@1",
        '%"cause":"restart"%',
      );
      const endedAfter = sequenceOf(
        step.runId,
        SCRIPTED_WORKFLOW_EVENT_NAMES.turnEnded,
        "%cut-off%",
      );
      expect(typeof settledBefore).toBe("number");
      expect(typeof endedAfter).toBe("number");
      // Work settled the cut-off turn before the workflow's recovery read it.
      expect(Number(settledBefore)).toBeLessThan(Number(endedAfter));
      expect(claimsOf(host, step.runId)[0]?.ended?.payload.outcome).toBe("cut-off");
      expect(turnsOn(host, step.threadId)).toHaveLength(1);
      // The continuation path ran in between, and skipped only the turn the workflow claimed.
      if (defaults) {
        await vi.waitFor(() => expect(turnsOn(host, ordinary.threadId)).toHaveLength(2), {
          timeout: 15_000,
          interval: 50,
        });
      } else {
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(turnsOn(host, ordinary.threadId)).toHaveLength(1);
      }
    }, 90_000);
  });

  describe("a workflow's turns stopped by a usage limit", () => {
    it("usage-limit defaults create no record and arm no timer for a workflow turn", async () => {
      const host = await realHost(defaults);
      replyInOrder(host, heldReply().reply, heldReply().reply);
      const step = await startOpenStep(host, "[fx:defaults]");
      const ordinary = await ordinaryTurn(host, "[fx:ordinary] Summarize the report.");
      await vi.waitFor(
        () => expect(host.provider.requestsMarked("[fx:ordinary]")).toHaveLength(1),
        {
          timeout: 15_000,
          interval: 50,
        },
      );

      // Both turns stop at the same limit, with a reset an hour ahead.
      const limit = { kind: "temporary", resetsAt: later(HOUR_MS) } as const;
      usageLimited(host.boot.persistence, step, limit);
      usageLimited(host.boot.persistence, { ...ordinary, runId: step.runId }, limit);
      await new Promise((resolve) => setTimeout(resolve, 500));

      expect(usageDefaultRecords(host, step.threadId)).toEqual([]);
      expect(usageResumeRows(host, step.threadId)).toEqual([]);
      expect(host.engine.host.work.readThread(step.threadId)?.usageResume).toBeUndefined();
      // The defaults are live: a thread nobody owns is armed when they are on, and left alone when off.
      expect(usageDefaultRecords(host, ordinary.threadId)).toHaveLength(defaults ? 1 : 0);
    }, 60_000);

    it("a pending record for a workflow turn is invalidated at startup, future or due", async () => {
      for (const when of ["future", "due"] as const) {
        const host = await realHost(defaults);
        replyInOrder(host, heldReply().reply);
        const step = await startOpenStep(host, `[fx:${when}]`);
        const resetsAt = when === "future" ? later(HOUR_MS) : later(-60_000);
        const limit = { kind: "exhausted", resetsAt } as const;

        // The record is on the journal when the host starts, as one left by an earlier boot is.
        await whileStopped(host, (persistence) => {
          usageLimited(persistence, step, limit);
          resumeScheduled(persistence, step, limit, host.providerInstanceId);
        });

        await vi.waitFor(
          () =>
            expect(usageResumeRows(host, step.threadId)).toMatchObject([
              { status: "invalidated", detail: "A workflow run continues this turn." },
            ]),
          { timeout: 15_000, interval: 50 },
        );
        // Nothing fired: no turn after the stopped one, and the run still waits for its person.
        expect(turnsOn(host, step.threadId)).toHaveLength(1);
        expect(host.provider.requests).toHaveLength(1);
        await pausedAs(host, step.runId, "usage-limited");
        await host.close();
        hosts.splice(hosts.indexOf(host), 1);
      }
    }, 120_000);

    it("the person's resume-at-reset command on a workflow turn is refused and names the run", async () => {
      const host = await realHost(defaults);
      const step = await usageStoppedStep(host, "[fx:resume-at-reset]", {
        kind: "temporary",
        resetsAt: later(HOUR_MS),
      });
      const thread = host.engine.host.work.readThread(step.threadId);

      const refused = host.boot.json("/api/work/threads/commands", "POST", {
        kind: "schedule-work-usage-resume",
        threadId: step.threadId,
        turnId: step.turnId,
        expectedVersion: thread?.version,
      });

      await expect(refused).rejects.toThrow(
        /belongs to the workflow run .*triage.*Continue it from the run/,
      );
      expect(usageResumeRows(host, step.threadId)).toEqual([]);
      expect(turnsOn(host, step.threadId)).toHaveLength(1);
    }, 60_000);

    it("a Resume now sent by a person is an ordinary turn and supersedes the continuation", async () => {
      const host = await realHost(defaults);
      const step = await usageStoppedStep(host, "[fx:resume-now]", {
        kind: "temporary",
        resetsAt: later(HOUR_MS),
      });
      await pausedAs(host, step.runId, "usage-limited");
      const stopped = host.turn(step.requestId);

      // The person's own Resume now: the stopped prompt, as a new turn on the same thread.
      // The restart this test uses to put the stop in place parked the harness session, so the
      // person's resume of it comes first; Work's own lift stands in for that click.
      await host.engine.host.work.prepareContinuation(step.threadId, step.requestId);
      const resumed = await ordinaryTurn(host, stopped?.prompt ?? "", step.threadId);
      await vi.waitFor(() => expect(host.turn(resumed.requestId)?.status).toBe("completed"), {
        timeout: 15_000,
        interval: 50,
      });
      expect(
        host.engine.store.projection.ownerOf(`work-request:${resumed.requestId}`),
      ).toBeUndefined();

      expect(personContinues(host, step.runId).status).toBe("done");
      await pausedAs(host, step.runId, "continuation-superseded");

      // The person's turn is the only one after the stopped one; the run sent nothing.
      expect(turnsOn(host, step.threadId).map((turn) => String(turn.requestId))).toEqual([
        step.requestId,
        resumed.requestId,
      ]);
      expect(host.provider.requests).toHaveLength(2);
      expect(claimsOf(host, step.runId).map((claim) => claim.slot)).toEqual(["first"]);
    }, 60_000);

    it("a usage continuation sends the stopped prompt", async () => {
      const host = await realHost(defaults);
      const step = await usageStoppedStep(host, "[fx:stopped-prompt]", {
        kind: "temporary",
        resetsAt: later(HOUR_MS),
      });
      await pausedAs(host, step.runId, "usage-limited");
      replyInOrder(host, { kind: "text", text: "Labelled after the reset." });
      const stoppedPrompt = host.turn(step.requestId)?.prompt;

      expect(personContinues(host, step.runId).status).toBe("done");
      await settled(host, step.runId);

      const own = stepOf(host, step.runId, "continuation-1");
      expect(stoppedPrompt).toContain("[fx:stopped-prompt]");
      expect(host.turn(own.requestId)?.prompt).toBe(stoppedPrompt);
      expect(host.turn(own.requestId)?.prompt).not.toBe(RESTART_CONTINUATION_PROMPT);
      expect(host.provider.requests).toHaveLength(2);
      expect(host.provider.requests[1]?.userMessages.join("\n")).toContain("[fx:stopped-prompt]");
      expect(turnsOn(host, step.threadId)).toHaveLength(2);
    }, 60_000);

    it("a continuation withdrawn in preparation is not the stopped turn: the next one still sends the stopped prompt and passes the predecessor rule", async () => {
      const host = await realHost(defaults);
      const step = await usageStoppedStep(host, "[fx:withdrawn-continuation]", {
        kind: "temporary",
        resetsAt: later(HOUR_MS),
      });
      await pausedAs(host, step.runId, "usage-limited");
      const stoppedPrompt = host.turn(step.requestId)?.prompt;

      // The thread reads as in Plan once Work prepares the accepted continuation.
      const work = host.engine.host.work;
      const original = work.startTurn;
      const intercepted = vi.spyOn(work, "startTurn").mockImplementation(async (command, options) =>
        original(command, {
          ...options,
          admissionCurrent: (phase) => {
            if (phase === "preparation") host.policy.facts = "plan-mode";
            return options.admissionCurrent?.(phase) ?? true;
          },
        }),
      );
      expect(personContinues(host, step.runId).status).toBe("done");
      await pausedAs(host, step.runId, "plan-mode");
      const withdrawnTurn = stepOf(host, step.runId, "continuation-1");
      expect(host.turn(withdrawnTurn.requestId)).toMatchObject({
        status: "failed",
        failure: { cause: "admission-withdrawn" },
      });
      expect(host.provider.requests).toHaveLength(1);

      intercepted.mockRestore();
      host.policy.facts = "hold";
      replyInOrder(host, { kind: "text", text: "Labelled after the withdrawal." });
      expect(personContinues(host, step.runId).status).toBe("done");
      await settled(host, step.runId);

      const own = claimsOf(host, step.runId).at(-1);
      expect(`${own?.slot}#${own?.claim}`).toBe("continuation-1#2");
      const ownRequest = own?.identity.mode === "work" ? own.identity.requestId : "";
      expect(host.turn(ownRequest)?.prompt).toBe(stoppedPrompt);
      expect(runOf(host, step.runId).pause).toBeUndefined();
      expect(host.provider.requests).toHaveLength(2);
      expect(turnsOn(host, step.threadId)).toHaveLength(3);
    }, 60_000);

    it("a person's continue racing the reset dispatches one continuation", async () => {
      /** A run stopped at a reset a few seconds ahead, with the workflow's own reset default on. */
      const stoppedUntilReset = async (marker: string) => {
        const host = await realHost(defaults);
        host.policy.resumeAtReset = true;
        const step = await usageStoppedStep(host, marker, {
          kind: "temporary",
          resetsAt: later(2_500),
        });
        await pausedAs(host, step.runId, "usage-limited");
        expect(runOf(host, step.runId).pause?.scheduled).toBeDefined();
        replyInOrder(host, { kind: "text", text: "Done once." });
        await new Promise((resolve) => setTimeout(resolve, 2_700));
        return { host, step };
      };

      // The reset default alone: the run continues itself once the reset is due.
      const alone = await stoppedUntilReset("[fx:reset-alone]");
      await alone.host.settle(alone.step.runId);
      await settled(alone.host, alone.step.runId);
      expect(claimsOf(alone.host, alone.step.runId).map((claim) => claim.slot)).toEqual([
        "first",
        "continuation-1",
      ]);
      expect(alone.host.provider.requests).toHaveLength(2);

      // The person's Continue and the timer's due continue arrive together.
      const { host, step } = await stoppedUntilReset("[fx:race]");
      const [, command] = await Promise.all([
        host.settle(step.runId),
        Promise.resolve().then(() => personContinues(host, step.runId)),
      ]);
      await settled(host, step.runId);

      expect(command.status === "done" || command.reason === "pause-changed").toBe(true);
      expect(claimsOf(host, step.runId).map((claim) => claim.slot)).toEqual([
        "first",
        "continuation-1",
      ]);
      expect(host.names(step.runId).filter((name) => name === "continued")).toHaveLength(1);
      expect(turnsOn(host, step.threadId)).toHaveLength(2);
      expect(host.provider.requests).toHaveLength(2);
    }, 60_000);

    it("continue at reset is not offered for a billing limit, a missing or past reset, or an account handoff", async () => {
      const offered = async (
        limit: ProviderUsageLimit,
        prepare?: (host: RealWorkflowHost, step: Step) => Promise<void>,
      ) => {
        const host = await realHost(defaults);
        replyInOrder(host, heldReply().reply);
        const step = await startOpenStep(host, "[fx:offer]");
        await prepare?.(host, step);
        await whileStopped(host, (persistence) => usageLimited(persistence, step, limit));
        await pausedAs(host, step.runId, "usage-limited");
        const answer = personContinuesAtReset(host, step.runId);
        await host.close();
        hosts.splice(hosts.indexOf(host), 1);
        return answer;
      };

      // A valid reset is offered, so the refusals below are the rule and not a broken button.
      expect(await offered({ kind: "temporary", resetsAt: later(HOUR_MS) })).toMatchObject({
        status: "done",
      });
      const notOffered = { status: "refused", reason: "not-admitted" };
      expect(await offered({ kind: "billing", resetsAt: later(HOUR_MS) })).toMatchObject(
        notOffered,
      );
      expect(await offered({ kind: "exhausted" })).toMatchObject(notOffered);
      expect(await offered({ kind: "exhausted", resetsAt: later(-60_000) })).toMatchObject(
        notOffered,
      );
      expect(
        await offered({ kind: "temporary", resetsAt: later(HOUR_MS) }, async (host, step) => {
          // The person opted this thread into an account handoff, which owns the stop.
          const other = randomUUID();
          await host.boot.json("/api/providers/commands", "POST", {
            kind: "create-ollama-provider",
            instanceId: other,
            expectedVersion: 0,
            displayName: "Second account",
            configuration: { kind: "ollama-native-http", baseUrl: host.provider.baseUrl },
          });
          await host.boot.json("/api/work/threads/commands", "POST", {
            kind: "set-work-thread-usage-limit-handoff",
            threadId: step.threadId,
            expectedVersion: host.engine.host.work.readThread(step.threadId)?.version,
            providerInstanceId: other,
          });
        }),
      ).toMatchObject(notOffered);
    }, 180_000);
  });
});

describe("a thread wait reading a real Work thread", () => {
  it("settles on a person's Done mark that did not put the thread away, after the turn it armed on", async () => {
    const host = await realHost(false);
    const turn = await ordinaryTurn(host, "[fx:look] Look.");
    await vi.waitFor(() => expect(host.turn(turn.requestId)?.status).toBe("completed"), {
      timeout: 15_000,
      interval: 50,
    });
    const port = createScriptedWorkflowWorkLaunchPort({
      store: host.engine.store,
      ownership: host.engine.ownership,
      outputs: host.engine.host.structuredOutputs,
      work: host.engine.host.work,
      admitOutput: () => "not-recorded",
    });
    const read = () => port.readThreadWait({ threadId: turn.threadId, projectId: host.projectId });
    const armed = read();
    if (armed.kind !== "present") throw new Error("The thread is not readable.");
    const baseline = {
      armedAt: decodeUtcTimestamp(new Date().toISOString()),
      ...(armed.latestCompletedTurn === undefined
        ? {}
        : { latestFinishedTurnId: armed.latestCompletedTurn.turnId }),
    };
    const judged = () =>
      judgeScriptedWorkflowThreadWait({
        baseline,
        until: "done",
        facts: read(),
        deadline: undefined,
        now: new Date().toISOString(),
      });
    expect(judged()).toEqual({ status: "waiting" });

    // The thread stays out when marked, so the mark is the only Done there is.
    const work = host.engine.host.work;
    await host.boot.json("/api/work/threads/commands", "POST", {
      kind: "set-work-thread-auto-settle",
      threadId: turn.threadId,
      expectedVersion: work.readThread(turn.threadId)?.version,
      autoSettle: "never",
    });
    await host.boot.json("/api/work/threads/commands", "POST", {
      kind: "confirm-work-thread-completion",
      threadId: turn.threadId,
      expectedVersion: work.readThread(turn.threadId)?.version,
      deliveryTarget: work.readThread(turn.threadId)?.title,
    });
    const marked = work.readThread(turn.threadId);
    expect(marked).toMatchObject({ completionConfirmed: true });
    expect(marked?.completedAt).toBeUndefined();

    expect(judged()).toMatchObject({ status: "settled" });
  }, 60_000);
});
