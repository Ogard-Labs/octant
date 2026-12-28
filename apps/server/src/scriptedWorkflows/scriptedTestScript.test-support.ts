import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UtcTimestamp } from "@octant/contracts";
import {
  SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  type ScriptedWorkflowCallForm,
  type ScriptedWorkflowHostMessage,
  type ScriptedWorkflowLevel,
  type ScriptedWorkflowRefusalPhase,
  type ScriptedWorkflowStepKind,
} from "@octant/contracts/scripted-workflows";
import {
  canonicalizeScriptedWorkflowJson,
  type ScriptedWorkflowFoldedRun,
  type ScriptedWorkflowReceiverAnswer,
  type ScriptedWorkflowReceiverTurnEnd,
  type ScriptedWorkflowThreadWaitFacts,
} from "@octant/domain/scripted-workflow-policy";
import type { ScriptedWorkflowPullRequestPort } from "../checkout/workflowPullRequestObservation";
import { deterministicUuid } from "../deterministicUuid";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { catchUpProjection } from "../persistence/projection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  ScriptedWorkflowEventStore,
  type ScriptedWorkflowRunEventDraft,
} from "./scriptedWorkflowEventStore";
import {
  ScriptedWorkflowOwnership,
  type ScriptedWorkflowClaimRef,
  type ScriptedWorkflowLiveFacts,
  type ScriptedWorkflowPolicy,
} from "./scriptedWorkflowOwnership";
import type { ScriptedWorkflowActivations } from "./scriptedWorkflowActivations";
import type { ScriptedWorkflowSettings } from "./scriptedWorkflowSettings";
import type { ScriptedWorkflowChildFileRead } from "./scriptedWorkflowChildRun";
import {
  ScriptedWorkflowRunDriver,
  scriptedWorkflowDigest,
  type ScriptedWorkflowActivationAnswer,
  type ScriptedWorkflowAgentLaunchPort,
  type ScriptedWorkflowCreationRecovery,
  type ScriptedWorkflowLaunchClaim,
  type ScriptedWorkflowLookupAnswer,
  type ScriptedWorkflowSendAnswer,
} from "./scriptedWorkflowRunDriver";

/*
 * Test support for the workflow engine: a harness over a real journal on a
 * real SQLite file that can restart on the same file, a fake clock and
 * policy, a fake receiver standing in for Work, and a script that speaks the
 * worker's messages with no worker. The fakes prove the state machine only;
 * they never count as evidence about the real runtimes.
 */

export const T0 = "2026-12-14T10:00:00.000Z";
export const PROJECT_ID = "6a0c2f1e-3b4d-4e5f-8a6b-7c8d9e0f1a2b";

// ---------------------------------------------------------------------------
// Clock and policy

export class ScriptedTestClock {
  #now = Date.parse(T0);

  readonly now = (): string => new Date(this.#now).toISOString();

  set(iso: string): void {
    this.#now = Date.parse(iso);
  }

  advance(ms: number): string {
    this.#now += ms;
    return this.now();
  }

  /** The time `ms` from now, as a timestamp. */
  in(ms: number): string {
    return new Date(this.#now + ms).toISOString();
  }
}

export class ScriptedTestPolicy implements ScriptedWorkflowPolicy {
  on = true;
  facts: ScriptedWorkflowLiveFacts = "hold";
  predecessor = true;
  unattendedRefused = false;
  ingestion = true;
  resumeAtReset = false;
  activeRuns = 8;
  stepsPerRun = 200;
  stepsMaximum = 1_000;
  agentTurnsPerRun = 25;
  agentTurnsMaximum = 100;
  workflowConcurrency = 1;
  /** The person's settings as the engine reads them; the fields above apply when absent. */
  readonly #settings: (() => ScriptedWorkflowSettings) | undefined;

  constructor(settings?: () => ScriptedWorkflowSettings) {
    this.#settings = settings;
  }

  readonly switchedOn = (): boolean => this.#settings?.().switchedOn ?? this.on;
  /** The phase of each live-facts read, in order; undefined for the claim's own check. */
  readonly liveFactsPhases: Array<ScriptedWorkflowRefusalPhase | undefined> = [];
  /** The phase each predecessor check was asked at, in order. */
  readonly predecessorPhases: Array<"before-acceptance" | "after-acceptance"> = [];

  readonly liveFacts = (
    _run: ScriptedWorkflowFoldedRun,
    _claim?: ScriptedWorkflowClaimRef,
    phase?: ScriptedWorkflowRefusalPhase,
  ): ScriptedWorkflowLiveFacts => {
    this.liveFactsPhases.push(phase);
    return this.facts;
  };
  readonly predecessorHolds = (
    _run: ScriptedWorkflowFoldedRun,
    _claim: ScriptedWorkflowClaimRef,
    phase: "before-acceptance" | "after-acceptance",
  ): boolean => {
    this.predecessorPhases.push(phase);
    return this.predecessor;
  };
  readonly ingestionRecorded = (): boolean => this.ingestion;
  readonly refusesUnattended = (): boolean => this.unattendedRefused;
  readonly limits = () =>
    this.#settings?.().limits ?? {
      activeRuns: this.activeRuns,
      stepsPerRun: this.stepsPerRun,
      stepsMaximum: this.stepsMaximum,
      agentTurnsPerRun: this.agentTurnsPerRun,
      agentTurnsMaximum: this.agentTurnsMaximum,
    };
  readonly resumeAtResetByDefault = (): boolean =>
    this.#settings?.().resumeAtResetByDefault ?? this.resumeAtReset;
  readonly concurrency = (): number => this.workflowConcurrency;
}

// ---------------------------------------------------------------------------
// The fake receiver

/** One gate a send can stop at, released by the test. */
export class Gate {
  #release: (() => void) | undefined;
  #reached: (() => void) | undefined;
  readonly released: Promise<void>;
  /** Resolves when a send arrives at this gate. */
  readonly reached: Promise<void>;
  arrived = false;

  constructor() {
    this.released = new Promise((resolve) => {
      this.#release = resolve;
    });
    this.reached = new Promise((resolve) => {
      this.#reached = resolve;
    });
  }

  arrive(): Promise<void> {
    this.arrived = true;
    this.#reached?.();
    return this.released;
  }

  open(): void {
    this.#release?.();
  }
}

/** How the next send behaves. Unset fields take the ordinary path. */
/** A receiver turn end without its time; distributive, so each kind keeps its own fields. */
export type FakeTurnEnd = ScriptedWorkflowReceiverTurnEnd extends infer End
  ? End extends ScriptedWorkflowReceiverTurnEnd
    ? Omit<End, "endedAt">
    : never
  : never;

export interface FakeSendPlan {
  /** Stop before the thread is ready. */
  readonly thread?: Gate;
  /** Refuse while creating or adopting the thread. */
  readonly threadRefusal?: ScriptedWorkflowReceiverAnswer;
  /** Call the fence at creation, after the thread gate, as a receiver that creates a new thread does. */
  readonly creationFence?: true;
  /** Answer the thread's preparation with a checkout left behind or a failed read, as Code's creation can. */
  readonly threadAnswer?:
    | { readonly status: "checkout-pending"; readonly folders: ReadonlyArray<string> }
    | { readonly status: "read-failed"; readonly file?: string };
  /** Stop after the thread is ready, before the receiver calls the fence at admission. */
  readonly admission?: Gate;
  /** Refuse with this answer instead of accepting (after the fence passes). */
  readonly refuse?: { readonly answer: ScriptedWorkflowReceiverAnswer; readonly message?: string };
  /** After accepting: stop at this gate, then call the fence in preparation. */
  readonly preparation?: Gate;
  /** Accept but record the request id under another turn id (an identity conflict). */
  readonly conflictingTurn?: boolean;
  /** The host process dies: the send never answers. With `accepted`, the turn was recorded first. */
  readonly crash?: "before-record" | "after-record";
  /** Stop after the turn is recorded, before the answer reaches the driver. */
  readonly answer?: Gate;
  /** The turn ends at once, the moment it is accepted. */
  readonly endsWith?: FakeTurnEnd;
  readonly reply?: string;
}

export interface FakeTurn {
  readonly requestId: string;
  readonly turnId: string;
  readonly threadId: string;
  readonly acceptedAt: string;
  end?: ScriptedWorkflowReceiverTurnEnd;
  reply?: string;
  outputErrors?: string;
}

/**
 * A stand-in for Work: durable turn records keyed by request id (they
 * survive a host restart, as Work's projection does), threads, the output
 * expectation holds, and scripted answers. The fence is the real one.
 */
export class FakeReceiver implements ScriptedWorkflowAgentLaunchPort {
  readonly turns = new Map<string, FakeTurn>();
  /** What a thread wait reads of each thread; a thread with no entry is present, not Done, with no finished turn. */
  readonly threadFacts = new Map<string, ScriptedWorkflowThreadWaitFacts>();
  /** Every thread a thread wait read, in order. */
  readonly threadReads: string[] = [];
  readonly threads = new Set<string>();
  readonly purgedThreads = new Set<string>();
  readonly busyThreads = new Set<string>();
  /** Thread id → the owner key holding its output expectation. */
  readonly holds = new Map<string, string>();
  /** Refusals the receiver journaled at admission, by request id. */
  readonly journaledRefusals = new Map<string, ScriptedWorkflowReceiverAnswer>();
  readonly interrupted: string[] = [];
  readonly sends: ScriptedWorkflowLaunchClaim[] = [];
  readonly fenceAnswers: Array<{
    readonly phase: string;
    readonly status: string;
    readonly cause?: string;
  }> = [];
  /** The abort signal each thread preparation was given, in order. */
  readonly creationSignals: AbortSignal[] = [];
  /** Projects whose steps run as Code; every other Project is Work. */
  readonly checkoutProjects = new Set<string>();
  /** What the next creation recoveries answer, in order; then `clear`. */
  readonly recoveries: ScriptedWorkflowCreationRecovery[] = [];
  /** Each thread preparation and creation recovery, in order: `prepare:<thread>` or `recover:<thread>`. */
  readonly creationLog: string[] = [];
  readonly #plans: FakeSendPlan[] = [];
  readonly #threadOfClaim = new Map<string, string>();
  readFails = false;
  /** A lookup that throws instead of answering, as a receiver whose read crashed would. */
  lookupThrows = false;
  /** Request ids whose turn cannot be read, while every other turn can. */
  readonly unreadableRequests = new Set<string>();
  /** Runs before the next lookups, one each in order: a point where the test can act mid-lookup. */
  readonly beforeLookup: Array<() => void | Promise<void>> = [];
  /** Interrupting a running turn ends it as stopped, as Work records a cancelled turn. */
  interruptEnds = true;

  constructor(readonly clock: ScriptedTestClock) {}

  /** Queues the behaviour of the next send. */
  plan(plan: FakeSendPlan): void {
    this.#plans.push(plan);
  }

  turnOf(claim: {
    readonly identity: ScriptedWorkflowLaunchClaim["identity"];
  }): FakeTurn | undefined {
    return this.turns.get(turnKeyOf(claim.identity));
  }

  readonly modeOf = (projectId: string): "work" | "code" | undefined =>
    this.checkoutProjects.has(projectId) ? "code" : undefined;

  readonly recoverCreation = async (
    threadId: string,
  ): Promise<ScriptedWorkflowCreationRecovery> => {
    this.creationLog.push(`recover:${threadId}`);
    return this.recoveries.shift() ?? { status: "clear" };
  };

  /** Records the receiver's end of a turn, as Work's terminal record. */
  end(requestId: string, end: FakeTurnEnd & { readonly endedAt?: string }, reply?: string): void {
    const turn = this.turns.get(requestId);
    if (turn === undefined) throw new Error(`no turn for ${requestId}`);
    turn.end = {
      ...end,
      endedAt: (end.endedAt ?? this.clock.now()) as UtcTimestamp,
    } as ScriptedWorkflowReceiverTurnEnd;
    if (reply !== undefined) turn.reply = reply;
  }

  runningTurns(): FakeTurn[] {
    return [...this.turns.values()].filter((turn) => turn.end === undefined);
  }

  readonly prepareThread: ScriptedWorkflowAgentLaunchPort["prepareThread"] = async ({
    claim,
    threadId,
    fence,
    signal,
  }) => {
    const plan = this.#plans[0] ?? {};
    this.creationSignals.push(signal);
    this.creationLog.push(`prepare:${threadId}`);
    this.#threadOfClaim.set(keyOf(claim), threadId);
    if (plan.thread !== undefined) await plan.thread.arrive();
    if (plan.creationFence === true) {
      const creation = fence("creation");
      this.fenceAnswers.push({ phase: "creation", ...creation });
      if (creation.status !== "current") {
        this.#plans.shift();
        return { status: "fenced", recorded: creation.status === "refused" };
      }
    }
    if (plan.threadRefusal !== undefined) {
      this.#plans.shift();
      return { status: "refused", answer: plan.threadRefusal };
    }
    if (plan.threadAnswer !== undefined) {
      this.#plans.shift();
      return plan.threadAnswer;
    }
    this.threads.add(threadId);
    return { status: "ready" };
  };

  readonly hold = (claim: ScriptedWorkflowLaunchClaim): "held" | "busy" => {
    const threadId = this.#threadOfClaim.get(keyOf(claim)) ?? deriveThread(claim);
    const holder = this.holds.get(threadId);
    if (holder !== undefined && holder !== keyOf(claim)) return "busy";
    this.holds.set(threadId, keyOf(claim));
    return "held";
  };

  readonly release = (claim: ScriptedWorkflowLaunchClaim): void => {
    for (const [threadId, holder] of this.holds)
      if (holder === keyOf(claim)) this.holds.delete(threadId);
  };

  readonly send: ScriptedWorkflowAgentLaunchPort["send"] = async ({ claim, threadId, fence }) => {
    const plan = this.#plans.shift() ?? {};
    this.sends.push(claim);
    if (plan.admission !== undefined) await plan.admission.arrive();
    // A checkout turn is keyed by its operation id, which is also its turn id.
    const requestId = turnKeyOf(claim.identity);
    const turnId = turnIdOf(claim.identity);
    if (plan.crash === "before-record")
      return new Promise<ScriptedWorkflowSendAnswer>(() => undefined);
    const admission = fence("admission");
    this.fenceAnswers.push({ phase: "admission", ...admission });
    if (admission.status !== "current")
      return { status: "fenced", recorded: admission.status === "refused" };
    if (plan.refuse !== undefined) {
      this.journaledRefusals.set(requestId, plan.refuse.answer);
      return {
        status: "refused",
        answer: plan.refuse.answer,
        ...(plan.refuse.message === undefined ? {} : { message: plan.refuse.message }),
      };
    }
    const acceptedAt = this.clock.now() as UtcTimestamp;
    this.turns.set(requestId, {
      requestId,
      turnId: plan.conflictingTurn === true ? deterministicUuid(`${turnId}:other`) : turnId,
      threadId,
      acceptedAt,
      ...(plan.reply === undefined ? {} : { reply: plan.reply }),
    });
    if (plan.endsWith !== undefined) this.end(requestId, plan.endsWith);
    if (plan.crash === "after-record")
      return new Promise<ScriptedWorkflowSendAnswer>(() => undefined);
    if (plan.preparation !== undefined) {
      const gate = plan.preparation;
      void (async () => {
        await gate.arrive();
        const turn = this.turns.get(requestId);
        if (turn === undefined || turn.end !== undefined) return;
        const answer = fence("preparation");
        this.fenceAnswers.push({ phase: "preparation", ...answer });
        if (answer.status !== "current")
          turn.end = { kind: "withdrawn", endedAt: this.clock.now() as UtcTimestamp };
      })();
    }
    if (plan.answer !== undefined) await plan.answer.arrive();
    return { status: "accepted", acceptedAt };
  };

  readonly lookup = async (
    claim: ScriptedWorkflowLaunchClaim,
  ): Promise<ScriptedWorkflowLookupAnswer> => {
    await this.beforeLookup.shift()?.();
    if (this.lookupThrows) throw new Error("The receiver's read crashed.");
    if (this.readFails) return { status: "read-failed" };
    const requestId = turnKeyOf(claim.identity);
    if (this.unreadableRequests.has(requestId)) return { status: "read-failed" };
    const turn = this.turns.get(requestId);
    const threadId = this.#threadOfClaim.get(keyOf(claim)) ?? deriveThread(claim);
    if (turn !== undefined) {
      if (turn.turnId !== turnIdOf(claim.identity)) {
        return { status: "conflict", message: "The request id is held by another turn." };
      }
      return {
        status: "found",
        acceptedAt: turn.acceptedAt as UtcTimestamp,
        ...(turn.end === undefined ? {} : { end: turn.end }),
        ...(turn.reply === undefined ? {} : { reply: { text: turn.reply, truncated: false } }),
        ...(turn.outputErrors === undefined ? {} : { outputErrors: turn.outputErrors }),
      };
    }
    if (this.purgedThreads.has(threadId))
      return { status: "thread-missing", known: true, purged: true };
    // Code answers a new-thread claim whose thread was never made from the thread itself.
    if (claim.identity.mode === "code" && !this.threads.has(threadId))
      return { status: "thread-missing", known: false, purged: false };
    const refusal = this.journaledRefusals.get(requestId);
    return { status: "absent", ...(refusal === undefined ? {} : { refusal: { answer: refusal } }) };
  };

  readonly interrupt = async (claim: ScriptedWorkflowLaunchClaim): Promise<void> => {
    this.interrupted.push(keyOf(claim));
    const turn = this.turnOf(claim);
    if (turn !== undefined && turn.end === undefined && this.interruptEnds) {
      turn.end = { kind: "stopped", endedAt: this.clock.now() as UtcTimestamp };
    }
  };

  readonly readThreadWait: ScriptedWorkflowAgentLaunchPort["readThreadWait"] = ({ threadId }) => {
    this.threadReads.push(threadId);
    if (this.purgedThreads.has(threadId)) return { kind: "purged" };
    return this.threadFacts.get(threadId) ?? { kind: "present", done: false };
  };

  readonly threadIdle = (threadId: string): boolean =>
    !this.busyThreads.has(threadId) &&
    ![...this.turns.values()].some((turn) => turn.threadId === threadId && turn.end === undefined);
}

/** The key a turn is recorded under: Work's request id, or Code's operation id. */
function turnKeyOf(identity: ScriptedWorkflowLaunchClaim["identity"]): string {
  switch (identity.mode) {
    case "work":
      return identity.requestId;
    case "code":
      return identity.operationId;
    case "child":
      return identity.childRunId;
  }
}

/** The turn id a turn is recorded with: Work's turn id, or Code's operation id. */
function turnIdOf(identity: ScriptedWorkflowLaunchClaim["identity"]): string {
  return identity.mode === "work" ? identity.turnId : turnKeyOf(identity);
}

function keyOf(claim: ScriptedWorkflowClaimRef): string {
  return `${claim.runId}:${claim.seq}:${claim.attempt}:${claim.slot}:${claim.claim}`;
}

function deriveThread(claim: ScriptedWorkflowClaimRef): string {
  return deterministicUuid(`scripted-workflow-thread:${claim.runId}:${claim.seq}:${claim.attempt}`);
}

// ---------------------------------------------------------------------------
// Harness

export class FakeActivations {
  readonly started: Array<{ readonly runId: string; readonly activationId: string }> = [];
  readonly stopped: Array<{ readonly runId: string; readonly activationId: string }> = [];

  readonly start = (runId: string, activationId: string): void => {
    this.started.push({ runId, activationId });
  };

  readonly stop = (runId: string, activationId: string): void => {
    this.stopped.push({ runId, activationId });
  };

  /** The run's live activation: started and not stopped since. */
  current(runId: string): string | undefined {
    const last = [...this.started].reverse().find((entry) => entry.runId === runId);
    if (last === undefined) return undefined;
    return this.stopped.some((entry) => entry.activationId === last.activationId)
      ? undefined
      : last.activationId;
  }
}

export interface ScriptedTestHost {
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  readonly automation: ReturnType<typeof createPhase1RuntimeRegistries>["automationProjection"];
  readonly store: ScriptedWorkflowEventStore;
  readonly ownership: ScriptedWorkflowOwnership;
  readonly driver: ScriptedWorkflowRunDriver;
  readonly activations: FakeActivations;
  /** Real worker processes, when the harness was given them; `activations` is then unused. */
  readonly workers?: ScriptedWorkflowActivations;
  readonly crash: CrashableJournal;
}

/** The host process died right after a journal commit, as `crashAfterCommit` arms it. */
export class SimulatedCrash extends Error {
  constructor() {
    super("The host crashed after a journal commit.");
  }
}

/**
 * The journal the engine's store writes through. Armed, it lets the Nth
 * commit from now land and then dies: the writer sees `SimulatedCrash`, and
 * every later write of this host fails the same way, as a dead process
 * writes nothing. A commit inside a transaction counts once the outermost
 * transaction has committed, so the crash never takes back what it follows.
 */
export class CrashableJournal implements Pick<
  Journal,
  "append" | "transaction" | "replayAggregate"
> {
  #depth = 0;
  #remaining: number | undefined;
  #due = false;
  #dead = false;

  constructor(readonly inner: Journal) {}

  get dead(): boolean {
    return this.#dead;
  }

  /** The `commits`th journal commit from now is the last this host makes. */
  arm(commits = 1): void {
    this.#remaining = commits;
  }

  readonly append: Journal["append"] = (input, options) => {
    this.#refuseWhenDead();
    const committed = this.inner.append(input, options);
    if (this.#remaining !== undefined) {
      this.#remaining -= 1;
      if (this.#remaining <= 0) this.#due = true;
    }
    if (this.#depth === 0) this.#dieWhenDue();
    return committed;
  };

  transaction<A>(body: () => A): A {
    this.#refuseWhenDead();
    this.#depth += 1;
    let result: A;
    try {
      result = this.inner.transaction(body);
    } finally {
      this.#depth -= 1;
    }
    if (this.#depth === 0) this.#dieWhenDue();
    return result;
  }

  readonly replayAggregate: Journal["replayAggregate"] = (cursor) =>
    this.inner.replayAggregate(cursor);

  #refuseWhenDead(): void {
    if (this.#dead) throw new SimulatedCrash();
  }

  #dieWhenDue(): void {
    if (!this.#due) return;
    this.#due = false;
    this.#remaining = undefined;
    this.#dead = true;
    throw new SimulatedCrash();
  }
}

/**
 * A host over one SQLite file. `restart()` closes it and opens a new host on
 * the same file, as a crash and restart would: in-memory sends and holds are
 * lost, the receiver's durable records are not.
 */
export class ScriptedTestHarness {
  readonly clock = new ScriptedTestClock();
  readonly policy: ScriptedTestPolicy;
  readonly receiver: FakeReceiver;
  readonly #commands:
    | import("./scriptedWorkflowCommandTypes").ScriptedWorkflowCommandPort
    | undefined;
  readonly #directory: string;
  readonly #path: string;
  /** What a child's file reads as, by workflow name; unset, it is the enabled revision's own digest. */
  readonly files = new Map<string, ScriptedWorkflowChildFileRead>();
  readonly #workers:
    | ((store: ScriptedWorkflowEventStore) => ScriptedWorkflowActivations)
    | undefined;
  readonly #pullRequests: ScriptedWorkflowPullRequestPort | undefined;
  #host: ScriptedTestHost;
  #uuidCounter = 0;

  constructor(
    options: {
      readonly commands?: import("./scriptedWorkflowCommandTypes").ScriptedWorkflowCommandPort;
      /** Real worker processes for each host this harness opens. */
      readonly workers?: (store: ScriptedWorkflowEventStore) => ScriptedWorkflowActivations;
      /** The switch and limits are read from the person's settings, as the engine reads them. */
      readonly settings?: () => ScriptedWorkflowSettings;
      readonly pullRequests?: ScriptedWorkflowPullRequestPort;
    } = {},
  ) {
    this.policy = new ScriptedTestPolicy(options.settings);
    this.#commands = options.commands;
    this.#workers = options.workers;
    this.#pullRequests = options.pullRequests;
    this.#directory = mkdtempSync(join(tmpdir(), "octant-scripted-workflows-"));
    this.#path = join(this.#directory, "octant.sqlite3");
    this.receiver = new FakeReceiver(this.clock);
    this.#host = this.#open();
  }

  get host(): ScriptedTestHost {
    return this.#host;
  }

  get driver(): ScriptedWorkflowRunDriver {
    return this.#host.driver;
  }

  get store(): ScriptedWorkflowEventStore {
    return this.#host.store;
  }

  #open(): ScriptedTestHost {
    const connection = openSqlite(this.#path);
    applyMigrations(connection, MIGRATIONS, () => this.clock.now());
    const runtime = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => this.clock.now(),
    });
    for (const projection of runtime.projections.all()) {
      catchUpProjection({ connection, journal, projection, clock: () => this.clock.now() });
    }
    const crash = new CrashableJournal(journal);
    const store = new ScriptedWorkflowEventStore({
      journal: crash,
      projection: runtime.scriptedWorkflowProjection,
      clock: () => this.clock.now(),
    });
    const ownership = new ScriptedWorkflowOwnership({ store, policy: this.policy });
    const activations = new FakeActivations();
    const workers = this.#workers?.(store);
    const driver = new ScriptedWorkflowRunDriver({
      ...(this.#commands === undefined ? {} : { commands: this.#commands }),
      store,
      ownership,
      policy: this.policy,
      launch: this.receiver,
      ...(this.#pullRequests === undefined ? {} : { pullRequests: this.#pullRequests }),
      activations: workers ?? activations,
      uuid: () => deterministicUuid(`test-uuid:${(this.#uuidCounter += 1)}`),
      // No thread here holds outside content; tests mark a run by its own records.
      outsideContent: { threadMarked: () => false, clearedSince: () => false },
      approval: (run) => ({
        status: "approved",
        snapshot: snapshotFor(run.started.runLevel),
        factsDigest: DIGEST,
        approvalDigest: DIGEST,
      }),
      childApproval: (request) => ({
        status: "approved",
        snapshot: snapshotFor(request.level),
        factsDigest: DIGEST,
        approvalDigest: DIGEST,
      }),
      childFile: async (projectId, name) => {
        const set = this.files.get(name);
        if (set !== undefined) return set;
        const definitionId = store.projection.definitionIdByName(projectId, name);
        const digest =
          definitionId === undefined
            ? undefined
            : store.projection.definition(definitionId)?.enabled?.sourceDigest;
        return digest === undefined
          ? { status: "file-missing" as const }
          : { status: "read" as const, digest };
      },
    });
    workers?.attach(driver);
    return {
      connection,
      journal,
      automation: runtime.automationProjection,
      store,
      ownership,
      driver,
      activations,
      ...(workers === undefined ? {} : { workers }),
      crash,
    };
  }

  /**
   * A second host on the same file, as another process would open it: its
   * own connection, journal and projection, so neither sees the other's
   * writes until it reads them again. The caller closes its connection.
   */
  openElsewhere(): ScriptedTestHost {
    return this.#open();
  }

  /**
   * Appends run events as another writer on the same file would: through its
   * own connection and journal, so this host's projection does not see them
   * and its next write at the version it knows loses the race.
   */
  appendElsewhere(runId: string, drafts: ReadonlyArray<ScriptedWorkflowRunEventDraft>): void {
    const connection = openSqlite(this.#path);
    try {
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => this.clock.now(),
      });
      for (const projection of runtime.projections.all()) {
        catchUpProjection({ connection, journal, projection, clock: () => this.clock.now() });
      }
      const other = new ScriptedWorkflowEventStore({
        journal,
        projection: runtime.scriptedWorkflowProjection,
        clock: () => this.clock.now(),
      });
      const folded = runtime.scriptedWorkflowProjection.run(runId);
      if (folded === undefined) throw new Error(`no run ${runId}`);
      other.appendRun(folded, drafts);
    } finally {
      connection.close();
    }
  }

  /**
   * Runs `drive` until the host dies right after its `commits`th journal
   * commit, then restarts it. Returns the journal's event names at the moment
   * of death. Throws when the host never reached that commit.
   */
  async crashAfterCommit(
    runId: string,
    drive: (host: ScriptedTestHost) => Promise<unknown>,
    commits = 1,
  ): Promise<string[]> {
    const host = this.#host;
    host.crash.arm(commits);
    try {
      await drive(host);
    } catch (error) {
      if (!(error instanceof SimulatedCrash)) throw error;
    }
    if (!host.crash.dead) throw new Error("the host never reached the armed journal commit");
    const names = this.names(runId);
    this.restart();
    return names;
  }

  /** A crash and restart: every in-memory send, hold and activation is lost. */
  restart(): ScriptedTestHost {
    // The dead host's worker processes end with it.
    this.#host.driver.close();
    void this.#host.workers?.stopAll();
    this.#host.connection.close();
    this.receiver.holds.clear();
    this.#host = this.#open();
    return this.#host;
  }

  close(): void {
    this.#host.driver.close();
    void this.#host.workers?.stopAll();
    try {
      this.#host.connection.close();
    } catch {
      // Already closed by a restart in the test.
    }
    rmSync(this.#directory, { recursive: true, force: true });
  }

  /**
   * Enables a workflow at the given level; returns its definition id. A real
   * worker needs the revision's own source and the declaration it evaluates
   * to, which the digest is taken from.
   */
  enable(
    name = "triage",
    level: ScriptedWorkflowLevel = "auto",
    revision?: {
      readonly source: string;
      readonly declaration?: unknown;
      readonly commandsReviewed?: boolean;
    },
  ): string {
    const definitionId =
      this.store.projection.definitionIdByName(PROJECT_ID, name) ??
      deterministicUuid(`scripted-workflow-definition:${PROJECT_ID}:${name}`);
    const prior = this.store.projection.definition(definitionId);
    this.store.append(
      SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
      definitionId,
      prior?.version ?? 0,
      [
        {
          eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.definitionEnabled,
          payload: {
            definitionId,
            projectId: PROJECT_ID,
            name,
            revisionId: deterministicUuid(`revision:${name}:${prior?.version ?? 0}`),
            sourceDigest: revision === undefined ? DIGEST : scriptedWorkflowDigest(revision.source),
            source: revision?.source ?? "export default workflow({ run: async () => null })",
            ...(revision?.commandsReviewed ? { commandsReviewed: true } : {}),
            declaration: revision?.declaration ?? { concurrency: 1 },
            declarationDigest:
              revision === undefined ? DIGEST : digestOfArgs(revision.declaration ?? {}),
            snapshot: snapshotFor(level),
            factsDigest: DIGEST,
            approvalDigest: DIGEST,
            // The first Enable is epoch 1; a later one keeps the epoch Disable raised.
            authorizationEpoch: prior?.epoch ?? 1,
            principal: { kind: "local-user" },
          },
        },
      ],
    );
    return definitionId;
  }

  /** Disable: a new epoch, so every run of the definition is Revoked. */
  disable(definitionId: string): void {
    const prior = this.store.projection.definition(definitionId);
    if (prior === undefined) throw new Error("not enabled");
    this.store.append(SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE, definitionId, prior.version, [
      {
        eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.definitionDisabled,
        payload: { definitionId, authorizationEpoch: prior.epoch + 1 },
      },
    ]);
  }

  /** Starts and admits a run from the page; returns its id. */
  async start(definitionId: string, commandId = "start-1", input: unknown = {}): Promise<string> {
    const started = this.driver.startRun({
      definitionId,
      input,
      origin: "person",
      commandId,
      principal: { kind: "local-user" },
    });
    if (started.status !== "started") throw new Error(`start refused: ${started.reason}`);
    await this.driver.idle();
    return started.runId;
  }

  run(runId: string): ScriptedWorkflowFoldedRun {
    const run = this.store.readRun(runId);
    if (run === undefined) throw new Error(`no run ${runId}`);
    return run;
  }

  /** The run's event names in journal order, short form. */
  names(runId: string): string[] {
    return this.store.projection.runEvents(runId).map((event) => event.name);
  }

  /** A script for the run's current activation. */
  script(runId: string): ScriptedTestScript {
    const activationId = this.#host.activations.current(runId);
    if (activationId === undefined) throw new Error(`run ${runId} has no activation`);
    return new ScriptedTestScript(this.driver, runId, activationId);
  }

  /** Recovers until the run waits on something outside the driver. */
  async settle(runId: string): Promise<void> {
    await this.driver.idle();
    await this.driver.recover(runId);
    await this.driver.idle();
  }
}

export const DIGEST = `sha256:${"0".repeat(64)}`;

function snapshotFor(level: ScriptedWorkflowLevel) {
  return {
    level,
    defaultModel: { providerInstanceId: "provider-test", model: "model-test" },
    models: {},
    facts: { projectActive: true },
  };
}

// ---------------------------------------------------------------------------
// The script: worker messages with no worker

export interface ScriptedTestCall {
  readonly kind: ScriptedWorkflowStepKind;
  readonly name: string;
  readonly args: unknown;
  readonly form?: ScriptedWorkflowCallForm;
}

export function digestOfArgs(args: unknown): string {
  const canonical = canonicalizeScriptedWorkflowJson(args);
  if (canonical.status !== "canonical") throw new Error(`args are not JSON: ${canonical.reason}`);
  return scriptedWorkflowDigest(canonical.text);
}

/**
 * Speaks to the driver as a worker would: one call at a time, `args` when
 * the host answers `new`, a callback's result after `run-callback`.
 */
export class ScriptedTestScript {
  #seq = 0;
  readonly answers: ScriptedWorkflowActivationAnswer[] = [];

  constructor(
    readonly driver: ScriptedWorkflowRunDriver,
    readonly runId: string,
    readonly activationId: string,
  ) {}

  get answered(): number {
    return this.answers.filter((answer) => answer.type !== "ignored").length;
  }

  /**
   * Makes the next call. A `w.step` callback runs `callback` when the host
   * asks for it; its throw is reported as a failed step.
   */
  call(call: ScriptedTestCall, callback?: () => unknown): ScriptedWorkflowActivationAnswer {
    this.#seq += 1;
    const seq = this.#seq;
    const form = call.form ?? "call";
    const first = this.#record(
      this.driver.call(this.runId, this.activationId, {
        seq,
        kind: call.kind,
        form,
        name: call.name,
        argsDigest: digestOfArgs(call.args),
      }),
    );
    let answer: ScriptedWorkflowActivationAnswer = first;
    if (first.type === "new")
      answer = this.#record(this.driver.args(this.runId, this.activationId, seq, call.args));
    if (answer.type === "run-callback") {
      let outcome: { outcome: "done" | "failed"; value?: unknown; reason?: string };
      try {
        outcome = { outcome: "done", value: callback?.() ?? null };
      } catch (error) {
        outcome = {
          outcome: "failed",
          reason: error instanceof Error ? error.message : String(error),
        };
      }
      answer = this.#record(
        this.driver.callbackResult(this.runId, this.activationId, { seq, ...outcome }),
      );
    }
    return answer;
  }

  step(
    name: string,
    value: unknown,
    args: unknown = null,
    form: ScriptedWorkflowCallForm = "call",
  ) {
    return this.call({ kind: "step", name, args, form }, () => value);
  }

  agent(
    name: string,
    options: Record<string, unknown> = { brief: "Do the thing." },
    form: ScriptedWorkflowCallForm = "call",
  ) {
    return this.call({ kind: "agent", name, args: options, form });
  }

  start(
    name: string,
    workflow: string,
    input: unknown = {},
    form: ScriptedWorkflowCallForm = "call",
  ) {
    return this.call({ kind: "start", name, args: { workflow, input }, form });
  }

  sleep(name: string, duration: string) {
    return this.call({ kind: "sleep", name, args: { duration } });
  }

  ask(
    name: string,
    options: Record<string, unknown> = { title: "Ship it?", choices: ["Open", "Hold"] },
    form: ScriptedWorkflowCallForm = "call",
  ) {
    return this.call({ kind: "ask", name, args: options, form });
  }

  wait(name: string, options: Record<string, unknown>, form: ScriptedWorkflowCallForm = "call") {
    return this.call({ kind: "wait", name, args: options, form });
  }

  idle(answered = this.answered): ScriptedWorkflowActivationAnswer {
    return this.#record(this.driver.idleReport(this.runId, this.activationId, { answered }));
  }

  finish(
    value: unknown = null,
    outcome: "completed" | "stopped" | "skipped" = "completed",
  ): ScriptedWorkflowActivationAnswer {
    return this.#record(this.driver.finished(this.runId, this.activationId, { outcome, value }));
  }

  #record<A extends ScriptedWorkflowActivationAnswer>(answer: A): A {
    this.answers.push(answer);
    return answer;
  }
}

export type { ScriptedWorkflowHostMessage };
