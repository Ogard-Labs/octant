import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  type ThreadRoute,
  THREAD_STREAM_BY_ROUTE,
  isThreadStream,
  type ThreadStream,
} from "@octant/contracts/thread-route";
import type { EventActor } from "@octant/contracts";
import { Deferred, Effect, Result, Option, Stream } from "effect";
import {
  decodeUtcTimestamp,
  decodeCapacityReservationId,
  decodeContextEntryId,
  decodeProviderSessionId,
  type ContextCommand,
  type ContextEntryId,
  type ContextSourceRef,
  type ContextCommandResult,
  type ContextCompactionAvailability,
  type ContextCompactionCause,
  type ContextCompactionExecutor,
  type ClaudeQuietCompaction,
  type ContextCompactionRecord,
  type ContextCompactionRefusalReason,
  type ContextCompactionSettledRecord,
  type ContextCompactionState,
  type ContextInspectorSnapshot,
  type ContextSubjectRef,
  type KnownTokenMeasurement,
  type ProjectProviderPolicy,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderModel,
  type ProviderModelId,
  type ProviderModelOptionValues,
  type WindowId,
} from "@octant/contracts";
import {
  addTurnUsage,
  isProviderAllowedByProjectPolicy,
  resolveModelContextWindow,
} from "@octant/domain";
import { unsupportedModelOptionValues } from "@octant/domain/folderless-thread-policy";
import {
  decideReturnCompactionOffer,
  decideSessionCompaction,
  type ReturnCompactionOffer,
  type SessionCompactionFacts,
} from "@octant/domain/context-compaction";
import type {
  ProviderAcquireInput,
  ProviderDriver,
  ProviderSessionCompaction,
  ProviderSessionResume,
} from "@octant/provider-sdk/driver";
import { heldTurnContext } from "../providers/heldTurnContext";
import { decodeSpendCeilingReservationId, type SpendCeilingService } from "../spendCeilingService";
import { FOLDER_TURN_SAFE_INPUT_TOKENS } from "../folder/folderTurnContext";
import {
  ContextHarnessError,
  contextSourceKey,
  type CompactionSummaryOutcome,
  type ContextHarnessService,
  type ReportedCompactionUsage,
  type RuntimeCompactionOutcome,
  type SessionConversationMessage,
} from "./contextHarnessService";
import {
  ProviderCapacitySchedulerRejected,
  type ProviderCapacityScheduler,
} from "./providerCapacityScheduler";
import {
  ContextSummaryGenerationFailed,
  makeContextSummaryGenerator,
} from "./contextSummaryGenerator";
import type { ContextMaintenanceMaterial } from "./contextMaintenancePort";
import { compactedSince, type PromptCache } from "./promptCache";

export type CompactSessionCommand = Extract<ContextCommand, { readonly kind: "compact-session" }>;

/** A refusal decided before anything was journaled, reserved, or sent. */
export interface ContextCompactionRefusal {
  readonly kind: "compaction-refused";
  readonly reason: ContextCompactionRefusalReason;
}

export type SessionCompactionStart = ContextCommandResult | ContextCompactionRefusal;

/**
 * What asking for a background summary did. `runtime-kept` sends the caller
 * back to a foreground compaction: only a conversation the host plans can be
 * summarized without the session that holds it. `unused-since-compaction`
 * does too: one the thread paid for went unused since its latest compaction,
 * and a second would let every turn above the share pay for another.
 */
export type SessionCompactionPreparation =
  | { readonly kind: "preparing" }
  | { readonly kind: "already-prepared" }
  | { readonly kind: "runtime-kept" }
  | { readonly kind: "unused-since-compaction" }
  | ContextCompactionRefusal;

const refused = (reason: ContextCompactionRefusalReason): ContextCompactionRefusal => ({
  kind: "compaction-refused",
  reason,
});

/**
 * A runtime compaction is a model call over the whole session that streams
 * nothing until it ends, so the host summary's 30-second bound would end most
 * real ones. It gets the inactivity bound a checkout turn has instead.
 */
const DEFAULT_RUNTIME_COMPACTION_TIMEOUT_MS = 5 * 60_000;
/** Bound on stopping the session once the compaction is over or abandoned. */
const DEFAULT_RUNTIME_SHUTDOWN_TIMEOUT_MS = 3_000;
/**
 * How long a compaction that has answered waits for the run carrying it to
 * close. A runtime reports the request's usage with that run, and Claude
 * settles its compaction on the boundary before the command's closing result.
 */
const DEFAULT_RUNTIME_SETTLE_GRACE_MS = 1_000;

type RuntimeCompactionSupport = "supported" | "unsupported" | "unavailable";

export interface SessionCompactionThread {
  readonly mode: ThreadRoute;
  readonly projectId?: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  /**
   * The provider policy of the Project the thread's turns are admitted under.
   * A folder or checkout Project carries one; a memory Project is a virtual container
   * with none, so a text thread supplies none and its provider is never
   * policy-refused. Absent on a Project that never set one, and read as
   * allow-all there, as a turn reads it.
   */
  readonly providerPolicy?: ProjectProviderPolicy;
  /** The model options the thread's next turn would send. */
  readonly modelOptionValues?: ProviderModelOptionValues;
}

/**
 * Why a turn on the thread would be refused for its own standing: its Project
 * or the thread is archived or gone, or the folder binding the thread was made
 * on has moved. Judged by the decision the thread kind's turns pass.
 */
export type SessionCompactionTurnRefusal = "project-unavailable" | "binding-changed";

/**
 * The session a runtime keeps for a thread, opened as the thread's next turn
 * would open it: the same session, under the same confinement, and never with
 * more authority than that turn. It offers no tools.
 */
export interface RuntimeCompactionSession {
  readonly acquire: ProviderAcquireInput;
  readonly resume: ProviderSessionResume;
}

/** What a thread kind whose runtime keeps the conversation lends its compaction. */
export interface RuntimeCompactionSessions {
  /**
   * Whether the thread has a session its next turn would resume. Read on every
   * inspection, so it reads stored facts only.
   */
  readonly exists: (threadId: string) => boolean;
  /**
   * How full the session's window was at its latest usage report, as the
   * runtime reported it, and when. Absent here, the host's own plan of the
   * thread stands in.
   */
  readonly occupancy?: (threadId: string) =>
    | {
        readonly tokens: number;
        readonly observedAt: string;
        /** The model's window at that report, when the runtime said. */
        readonly contextWindow?: number;
      }
    | undefined;
  /**
   * How to open that session, resolved when the compaction runs. Undefined
   * when the session, or the room it runs in, is gone; the runtime is then
   * never asked anything.
   */
  readonly open: (
    threadId: string,
    windowId: WindowId | undefined,
  ) => Promise<RuntimeCompactionSession | undefined>;
}

/** What one thread kind lends a compaction of its own threads. */
export interface SessionCompactionThreads {
  /** Undefined once the thread is gone. */
  readonly read: (threadId: string) => SessionCompactionThread | undefined;
  readonly turnRunning: (threadId: string) => boolean;
  /**
   * The conversation the thread's next turn would carry, oldest first. Absent
   * for a kind whose conversation the host never plans.
   */
  readonly conversation?: (threadId: string) => ReadonlyArray<SessionConversationMessage>;
  /**
   * Resolves the conversation to summarize when compaction runs, when loading
   * full turn content (such as attached text files) requires async storage
   * reads that synchronous availability inspection avoids. Absent, uses
   * `conversation`.
   */
  readonly conversationForCompaction?: (
    threadId: string,
  ) => Promise<ReadonlyArray<SessionConversationMessage>>;
  /** The thread's own scratch folder, where its provider sessions start. */
  readonly scratchRoot?: (threadId: string) => Promise<string>;
  /**
   * Removes a scratch folder made for one request only, once that request
   * ended, so nothing of the thread outlives it there. Absent where the
   * folder is the thread's own and its purge removes it.
   */
  readonly releaseScratchRoot?: (threadId: string) => Promise<void>;
  /**
   * Carries a compaction that ended onto the thread's live stream. Absent
   * where that stream already reads the journaled outcome itself.
   */
  readonly settled?: (threadId: string, compaction: ContextCompactionSettledRecord) => void;
  /** Absent for a kind whose runtime sessions cannot be compacted here. */
  readonly runtimeSessions?: RuntimeCompactionSessions;
  /**
   * Whether a turn on the thread would be refused for its own standing.
   * Absent for a kind whose turns judge nothing beyond what the window's
   * access to the thread already decides.
   */
  readonly turnRefusal?: (threadId: string) => SessionCompactionTurnRefusal | undefined;
}

export interface SessionCompactionOptions {
  readonly harness: ContextHarnessService;
  readonly threads: Partial<Record<ThreadStream, SessionCompactionThreads>>;
  /** Code is always available; only Chat and Work can be turned off. */
  readonly modeEnabled: (mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.folder) => boolean;
  /**
   * Who keeps the instance's folderless and folder conversation, read from its driver
   * kind; undefined for an instance that no longer exists. It must not depend
   * on readiness: a signed-out runtime still owns its session. A checkout thread's
   * session is always kept by a runtime, Octant Harness on a direct endpoint.
   */
  readonly conversationOwner: (
    providerInstanceId: ProviderInstanceId,
  ) => "runtime" | "host" | undefined;
  /**
   * Whether a window is still open. A rule compacts a checkout thread only under
   * an open window, since a closed one could not resume the session and would
   * leave a failed compaction behind. Absent, every window counts as open.
   */
  readonly windowOpen?: (windowId: WindowId) => boolean;
  /**
   * Whether the runtime that keeps the instance's sessions in this mode can
   * compact them, as its adapter last reported. Undefined while the host has
   * not observed that runtime yet: it may compact once it is reachable, so it
   * is unavailable rather than unable.
   */
  readonly runtimeCompaction?: (
    providerInstanceId: ProviderInstanceId,
    mode: ThreadRoute,
  ) => RuntimeCompactionSupport | undefined;
  /**
   * Whether the instance's sessions may not be opened now, as Octant Harness's
   * may not while it is off. A runtime opens the session it compacts, so it is
   * unavailable then. A summary the host writes opens none and is not held up.
   */
  readonly sessionsWithheld?: (providerInstanceId: ProviderInstanceId) => boolean;
  /**
   * The instance and model facts the Project's provider policy is judged on
   * (their EU and zero-retention tags); undefined for an instance that no
   * longer exists.
   */
  readonly providerFacts: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => { readonly provider: ProviderInstance; readonly model?: ProviderModel } | undefined;
  /**
   * Whether the thread's harness session admits a turn: the same admission
   * every folderless, folder and checkout turn asks before it starts. Absent means every
   * turn is admitted.
   */
  readonly harnessAdmission?: (scope: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
    readonly projectId?: string;
  }) => "admitted" | "paused" | "draining";
  /** The instance's driver; undefined when it is disabled, signed out or unreachable. */
  readonly availableDriver: (providerInstanceId: ProviderInstanceId) => ProviderDriver | undefined;
  readonly capacity: Pick<
    ProviderCapacityScheduler,
    | "providerFacts"
    | "updateProviderFacts"
    | "submit"
    | "markRunning"
    | "releaseUnstarted"
    | "recordTerminal"
  >;
  readonly spendCeiling?: Pick<SpendCeilingService, "admit" | "settle" | "snapshot">;
  /**
   * Whether the person turned background compaction on, read when a summary
   * prepared in the background is about to be used. Absent reads as off.
   */
  readonly backgroundCompaction?: (providerInstanceId: ProviderInstanceId) => boolean;
  readonly uuid: () => string;
  /**
   * When the thread's last turn ended and the prompt cache it left, as the
   * host estimated it. Only a Claude turn that reported cache use leaves
   * one. Absent, the window is never offered to compact on return.
   */
  readonly promptCacheAfterLastTurn?: (
    subject: ContextSubjectRef,
  ) => { readonly endedAt: string; readonly cache: PromptCache } | undefined;
  /**
   * The person's rule for a Claude thread whose cache has expired, as the
   * account that ran its last turn follows it; read on every inspection.
   */
  readonly claudeQuietCompaction?: (
    providerInstanceId: ProviderInstanceId,
  ) => ClaudeQuietCompaction;
  /** Epoch milliseconds. */
  readonly clock?: () => number;
  readonly summaryTimeoutMs?: number;
  readonly summaryShutdownTimeoutMs?: number;
  readonly runtimeTimeoutMs?: number;
  readonly runtimeShutdownTimeoutMs?: number;
  readonly runtimeSettleGraceMs?: number;
}

/**
 * Who asks. `host-policy` is the host acting on a rule the person set in
 * Settings, which stands in for the confirm a window shows; it is admitted
 * exactly where a local window is.
 */
type Principal = "local-window" | "host-policy" | "remote-device";

const NEVER_CANCELLED = new AbortController().signal;

interface AdmittedRun {
  readonly owner: "host" | "runtime";
  readonly thread: SessionCompactionThread;
  readonly threads: SessionCompactionThreads;
  readonly driver: ProviderDriver;
}

interface Admission {
  readonly availability: ContextCompactionAvailability;
  /** Present only when the compaction is available. */
  readonly run?: AdmittedRun;
}

/** What the runtime said, before the host knows what became of the thread. */
type RuntimeAnswer =
  | ProviderSessionCompaction
  | { readonly kind: "timed-out" }
  // Nothing reached the runtime's compaction: the session could not be opened.
  | { readonly kind: "not-asked" };

/**
 * Runs a person's request to compact a thread's session: decides every
 * refusal before anything is journaled, reserves provider capacity and spend
 * for it, and has whoever owns the conversation compact it.
 *
 * Where the host plans the conversation (Chat and Work on a direct endpoint),
 * it summarizes through {@link ContextHarnessService.compactSession}. Where a
 * runtime keeps it, only that runtime can change what its session sends, so
 * the session is resumed and the runtime is asked through its connection's
 * `compact`; a runtime that cannot is refused rather than summarized behind
 * its back.
 */
export class SessionCompactionService {
  readonly #options: SessionCompactionOptions;
  readonly #running = new Map<string, Promise<void>>();

  constructor(options: SessionCompactionOptions) {
    this.#options = options;
  }

  /** The inspector snapshot with whether this caller may compact it now. */
  inspect(
    subject: ContextSubjectRef,
    afterSequence: number | undefined,
    principal: Principal,
  ): ContextInspectorSnapshot {
    const snapshot = this.#options.harness.inspect(subject, afterSequence);
    return { ...snapshot, compaction: this.#admission(subject, principal).availability };
  }

  /**
   * Whether this caller may compact the thread now, its latest compaction, and
   * who would compact it. A checkout thread has no context plan, so this is the
   * only read that tells its window; it decides exactly as {@link start} does.
   */
  state(subject: ContextSubjectRef, principal: Principal): ContextCompactionState {
    const admission = this.#admission(subject, principal);
    const latestCompaction = this.#options.harness.latestCompaction(subject);
    const completedCompactions = this.#options.harness.completedCompactions(subject);
    const executor = admission.run === undefined ? undefined : this.#executor(admission.run);
    // `start` refuses a run it cannot name an executor for, so this does too.
    const compaction: ContextCompactionAvailability =
      admission.availability.status === "available" && executor === undefined
        ? { status: "refused", reason: "provider-unavailable" }
        : admission.availability;
    // Offered only where the person could compact now, so choosing it is
    // never refused for a reason the window could have known.
    const offer = compaction.status === "available" ? this.#returnOffer(subject) : undefined;
    return {
      subject,
      compaction,
      ...(latestCompaction === undefined ? {} : { latestCompaction }),
      ...(completedCompactions.length === 0 ? {} : { completedCompactions }),
      ...(compaction.status === "available" && executor !== undefined ? { executor } : {}),
      ...(offer === undefined
        ? {}
        : {
            returnOffer: {
              cacheExpiresAt: decodeUtcTimestamp(new Date(offer.cacheExpiresAt).toISOString()),
            },
          }),
    };
  }

  /**
   * Whether the thread qualifies for compacting before the person's next
   * message once its Claude prompt cache has probably expired. Reads stored
   * facts only, so every inspection can ask.
   */
  #returnOffer(subject: ContextSubjectRef): ReturnCompactionOffer | undefined {
    const last = this.#options.promptCacheAfterLastTurn?.(subject);
    if (last === undefined) return undefined;
    // The cache, and so the rule, belong to the account that ran the turn.
    const rule = this.#options.claudeQuietCompaction?.(last.cache.providerInstanceId);
    if (rule !== "when-you-return") return undefined;
    const fill = this.windowFill(subject);
    if (fill === undefined) return undefined;
    const endedAt = Date.parse(last.endedAt);
    return decideReturnCompactionOffer({
      rule,
      cacheExpiresAt: endedAt + last.cache.minutes * 60_000,
      now: this.#options.clock?.() ?? Date.now(),
      compactedSinceLastTurn: compactedSince(
        this.#options.harness.latestCompaction(subject),
        endedAt,
      ),
      // The cache belongs to the account that ran the turn; a thread moved to
      // another account or runtime since then has no deadline Octant knows.
      runtimeKeepsSession:
        fill.keeper === "runtime" &&
        String(fill.providerInstanceId) === String(last.cache.providerInstanceId),
      tokens: fill.tokens,
      contextWindow: fill.contextWindow,
    });
  }

  /** The cause a "Compact first" records, while the offer it answers still holds. */
  #returnedCause(subject: ContextSubjectRef): ContextCompactionCause | undefined {
    const offer = this.#returnOffer(subject);
    if (offer?.kind !== "offer") return undefined;
    const now = this.#options.clock?.() ?? Date.now();
    return {
      kind: "returned",
      cacheExpiredMinutes: Math.max(0, Math.floor((now - offer.cacheExpiresAt) / 60_000)),
    };
  }

  /**
   * `windowId` is the window that asked, or for a rule the window whose turn
   * crossed it. A checkout thread's session runs in its checkout, which is
   * resolved under that window's authority as its turns are, so a rule never
   * compacts a checkout thread without one. `cause` is the rule's, when a rule asks.
   */
  start(
    command: CompactSessionCommand,
    principal: Principal,
    windowId?: WindowId,
    cause?: ContextCompactionCause,
    /** The paired device that asked, when one did; it is who the request is journaled as. */
    deviceActor?: EventActor,
  ): SessionCompactionStart {
    const { harness } = this.#options;
    const subject = command.subject;
    // A paired device is refused even for an id it repeats: it may not learn
    // or steer a local window's compaction.
    if (principal === "remote-device") return refused("remote-client");
    const existing = harness.compaction(subject, command.compactionId);
    if (existing !== undefined) return started(existing);
    // Refused before anything is journaled: a Code session opened without an
    // open window would be asked nothing and leave a failed compaction behind.
    // A window that asks always names itself; only a rule can lack one, or
    // hold one that has since closed.
    if (
      principal === "host-policy" &&
      String(subject.aggregateType) === "thread.checkout" &&
      (windowId === undefined || this.#options.windowOpen?.(windowId) === false)
    ) {
      return refused("no-session");
    }

    const admission = this.#admission(subject, principal);
    if (admission.availability.status === "refused") {
      return refused(admission.availability.reason);
    }
    if (admission.run === undefined) return refused("no-session");
    // A person who chose "Compact first" asks as any window does; the cause
    // says why only while the offer they answered still holds.
    const ruleCause =
      cause ??
      (principal === "local-window" && command.occasion === "returned"
        ? this.#returnedCause(subject)
        : undefined);
    const run = admission.run;
    const { thread, threads } = run;
    const planned = this.#planned(subject);
    // The host summarizes only a planned conversation; the admission saw one.
    if (run.owner === "host" && planned === undefined) return refused("no-session");
    const executor = this.#executor(run);
    if (executor === undefined) return refused("provider-unavailable");
    const tokensBefore = run.owner === "runtime" ? this.#occupancy(threads, subject) : undefined;
    if (run.owner === "runtime" && tokensBefore === undefined) return refused("no-session");

    // Fixed now, with the request: the reservation pays for exactly what the
    // handover will send, and the summary covers the conversation as it was
    // when the rule asked.
    const handover =
      ruleCause?.kind === "limit-near" && run.owner === "runtime"
        ? this.#tryHandoverBasis(run, String(subject.aggregateId))
        : undefined;
    const reservation = this.#reserve(subject, thread, planned, handover?.reservedTokens ?? 0);
    if (reservation.kind === "refused") return reservation.refusal;

    let requested: ReturnType<ContextHarnessService["requestCompaction"]>;
    try {
      requested = harness.requestCompaction({
        subject,
        compactionId: command.compactionId,
        executor,
        requestedBy: principal === "host-policy" ? "host-policy" : "local-window",
        ...(ruleCause === undefined ? {} : { cause: ruleCause }),
        ...(deviceActor === undefined ? {} : { actor: deviceActor }),
      });
    } catch (error) {
      reservation.releaseUnstarted();
      throw error;
    }
    if (requested.kind === "existing") {
      reservation.releaseUnstarted();
      return started(requested.record);
    }
    reservation.markRunning();
    const key = subjectKey(subject);
    let work: Promise<void>;
    if (run.owner === "runtime" && tokensBefore !== undefined) {
      work = this.#runRuntime(command, run, windowId, tokensBefore, reservation.release, handover);
    } else {
      // Fixed in the turn of the event loop that journaled the request: a plan
      // appended while the summary is being set up must fail this compaction,
      // not be folded into it.
      const conversation = threads.conversation?.(String(subject.aggregateId)) ?? [];
      work = this.#run(
        command,
        thread,
        threads,
        run.driver,
        { conversation, version: requested.version },
        reservation.release,
      );
    }
    const settled = work.finally(() => {
      this.#running.delete(key);
    });
    this.#running.set(key, settled);
    return started(requested.record);
  }

  /**
   * Writes a rule's summary of a host-planned thread in the background,
   * without marking the thread compacting, so no message waits for it. It is
   * admitted and reserved against the spend ceiling exactly as {@link start}
   * would for `host-policy`; a refusal prepares nothing and the caller runs
   * today's path. The thread's next request commits it under `compactionId`
   * as an ordinary rule compaction when the summarized part is unchanged
   * ({@link ContextHarnessService.usePreparedCompaction}), and discards it
   * otherwise.
   */
  prepare(
    command: CompactSessionCommand,
    cause: ContextCompactionCause,
  ): SessionCompactionPreparation {
    const { harness } = this.#options;
    const subject = command.subject;
    if (harness.compaction(subject, command.compactionId) !== undefined) {
      return { kind: "already-prepared" };
    }
    const admission = this.#admission(subject, "host-policy");
    if (admission.availability.status === "refused") {
      return refused(admission.availability.reason);
    }
    const run = admission.run;
    if (run === undefined) return refused("no-session");
    if (run.owner !== "host") return { kind: "runtime-kept" };
    const { thread, threads } = run;
    const planned = this.#planned(subject);
    if (
      planned === undefined ||
      threads.scratchRoot === undefined ||
      thread.mode === THREAD_ROUTE.checkout
    ) {
      return refused("no-session");
    }
    if (harness.preparationWentUnused(subject)) return { kind: "unused-since-compaction" };
    if (!harness.beginPreparation(subject)) return { kind: "already-prepared" };
    const reservation = this.#reserve(subject, thread, planned);
    if (reservation.kind === "refused") {
      harness.discardPreparation(subject);
      return reservation.refusal;
    }
    reservation.markRunning();
    const threadId = String(subject.aggregateId);
    const conversation = threads.conversation?.(threadId) ?? [];
    const key = `${subjectKey(subject)}\u0000prepare`;
    const work = this.#prepare(command, cause, run, conversation, reservation.release).finally(
      () => {
        this.#running.delete(key);
      },
    );
    this.#running.set(key, work);
    return { kind: "preparing" };
  }

  async #prepare(
    command: CompactSessionCommand,
    cause: ContextCompactionCause,
    run: AdmittedRun,
    conversation: ReadonlyArray<SessionConversationMessage>,
    release: (usage?: ReportedCompactionUsage) => void,
  ): Promise<void> {
    const { harness } = this.#options;
    const { thread, threads } = run;
    const subject = command.subject;
    const threadId = String(subject.aggregateId);
    let usage: ReportedCompactionUsage | undefined;
    let requested = false;
    let held = false;
    try {
      if (threads.scratchRoot === undefined) return;
      const scratchRoot = await threads.scratchRoot(threadId);
      const sources = new Set(conversation.map((message) => contextSourceKey(message.source)));
      const materialConversation =
        threads.conversationForCompaction === undefined
          ? undefined
          : (await threads.conversationForCompaction(threadId)).filter((message) =>
              sources.has(contextSourceKey(message.source)),
            );
      const generate = makeContextSummaryGenerator({
        driver: run.driver,
        providerInstanceId: thread.providerInstanceId,
        scratchRoot,
        sessionId: decodeProviderSessionId(this.#options.uuid()),
        mode: thread.mode,
        observeUsage: (reported) => {
          usage = reported;
        },
        ...(this.#options.summaryTimeoutMs === undefined
          ? {}
          : { timeoutMs: this.#options.summaryTimeoutMs }),
        ...(this.#options.summaryShutdownTimeoutMs === undefined
          ? {}
          : { shutdownTimeoutMs: this.#options.summaryShutdownTimeoutMs }),
      });
      const result = await harness.prepareSessionCompaction({
        subject,
        conversation,
        ...(materialConversation === undefined ? {} : { materialConversation }),
        generateSummary: async (request): Promise<CompactionSummaryOutcome> => {
          requested = true;
          try {
            return { kind: "generated", summary: await generate(request, NEVER_CANCELLED) };
          } catch {
            return { kind: "failed", reason: "summary-failed" };
          }
        },
        reportedUsage: () => usage,
      });
      if (result.kind !== "prepared") return;
      held = harness.holdPreparation(subject, {
        compactionId: command.compactionId,
        cause,
        prepared: result.prepared,
        stillWanted: () => this.#preparationWanted(run, threadId),
        committed: () => this.#announceSettled(command, threads),
      });
    } catch {
      // A summary that could not be written leaves the thread as it was; the
      // rule's next crossing, or the person, can still compact it.
    } finally {
      if (!held) {
        // A summary request that went out was paid for, whether it failed or
        // its thread finished meanwhile.
        if (requested) harness.recordUnusedPreparation(subject);
        harness.discardPreparation(subject);
      }
      release(usage);
    }
  }

  /**
   * Whether a summary written in the background may still be used: the
   * switch is still on, and the thread is still the one it was written for,
   * on the same provider and model, able to take a turn.
   */
  #preparationWanted(run: AdmittedRun, threadId: string): boolean {
    if (this.#options.backgroundCompaction?.(run.thread.providerInstanceId) !== true) return false;
    const current = run.threads.read(threadId);
    return (
      current !== undefined &&
      String(current.providerInstanceId) === String(run.thread.providerInstanceId) &&
      String(current.modelId) === String(run.thread.modelId) &&
      this.#modeEnabled(current) &&
      run.threads.turnRefusal?.(threadId) === undefined
    );
  }

  /**
   * How full the thread's window was at its latest report, and who keeps its
   * conversation, for a rule to judge. `keeper` is `octant` where Octant keeps
   * it (the host plan, or Octant Harness on a direct endpoint) and `runtime`
   * where a runtime does. Reads stored facts only; undefined for a thread
   * that is gone or has reported nothing.
   */
  windowFill(subject: ContextSubjectRef):
    | {
        readonly tokens: number;
        readonly contextWindow: number | undefined;
        readonly keeper: "octant" | "runtime";
        readonly providerInstanceId: ProviderInstanceId;
      }
    | undefined {
    const kind = String(subject.aggregateType);
    const threadId = String(subject.aggregateId);
    const threads = isThreadStream(kind) ? this.#options.threads[kind] : undefined;
    const thread = threads?.read(threadId);
    if (threads === undefined || thread === undefined) return undefined;
    const owner = this.#owner(threads, thread);
    const planned = this.#planned(subject);
    const report = threads.runtimeSessions?.occupancy?.(threadId);
    // Read as a compaction reads it, so a report older than the latest
    // compaction is not taken for what the window holds now.
    const tokens = this.#occupancy(threads, subject)?.tokens;
    if (tokens === undefined) return undefined;
    // A runtime's report, else the plan's, else the model's own window as
    // the request-fitting rules settle it: Octant Harness reports none for a
    // Checkout thread, and plans none for it either.
    const model = this.#options.providerFacts(thread.providerInstanceId, thread.modelId)?.model;
    const contextWindow =
      report?.contextWindow ??
      planned?.latestUsage?.contextWindow ??
      planned?.next.plan.inspection?.modelLimits.contextWindow ??
      (model === undefined ? undefined : resolveModelContextWindow(model)?.contextWindow);
    // A checkout thread on an instance whose driver keeps no conversation of its
    // own runs on Octant Harness, which Octant keeps as it keeps a plan.
    const keeper =
      owner === "host" || this.#options.conversationOwner(thread.providerInstanceId) === "host"
        ? "octant"
        : "runtime";
    return { tokens, contextWindow, keeper, providerInstanceId: thread.providerInstanceId };
  }

  /** Resolves once every compaction this process started has settled. */
  async settled(): Promise<void> {
    await Promise.all(this.#running.values());
  }

  /**
   * Reserves the spend and, for a thread the host plans, the provider slot the
   * compaction's own request takes. Spend is decided before any provider slot
   * is taken: a ceiling that can cover one token and not this request must
   * refuse with nothing reserved. A thread with no plan (Code) reserves no
   * slot, as its turns reserve none.
   */
  #reserve(
    subject: ContextSubjectRef,
    thread: SessionCompactionThread,
    planned: ContextInspectorSnapshot | undefined,
    /** A second request the compaction makes, such as a handover summary. */
    extraTokens = 0,
  ):
    | { readonly kind: "refused"; readonly refusal: ContextCompactionRefusal }
    | {
        readonly kind: "reserved";
        readonly releaseUnstarted: () => void;
        readonly markRunning: () => void;
        readonly release: (usage?: ReportedCompactionUsage) => void;
      } {
    const { capacity } = this.#options;
    const upperBound = upperBoundTokens(planned) + extraTokens;
    const spendReservationId = decodeSpendCeilingReservationId(this.#options.uuid());
    const spend = this.#options.spendCeiling?.admit({
      reservationId: spendReservationId,
      threadId: String(subject.aggregateId),
      threadType: THREAD_STREAM_BY_ROUTE[thread.mode],
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      turnUpperBoundTokens: upperBound,
      countsAsTurn: false,
    });
    if (spend?.status === "refused") {
      return { kind: "refused", refusal: refused("spend-ceiling-reached") };
    }
    const settleSpend = (spent: number) => {
      if (spend?.status === "admitted") {
        this.#options.spendCeiling?.settle({
          reservationId: spendReservationId,
          ...(spent > 0 ? { observedTokens: spent } : {}),
        });
      }
    };

    if (planned === undefined) {
      return {
        kind: "reserved",
        releaseUnstarted: () => settleSpend(0),
        markRunning: () => undefined,
        release: (usage) => settleSpend(spentTokens(usage)),
      };
    }

    const capacityReservationId = decodeCapacityReservationId(this.#options.uuid());
    let submission: ReturnType<ProviderCapacityScheduler["submit"]>;
    try {
      // A host that has not run a turn on this provider since it started has
      // no capacity facts for it yet; the plan's own service limits stand in,
      // one request at a time, until a turn reports the provider's real ones.
      if (capacity.providerFacts(thread.providerInstanceId) === undefined) {
        capacity.updateProviderFacts({
          limits: planned.serviceLimits,
          enforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
        });
      }
      submission = capacity.submit({
        reservationId: capacityReservationId,
        subject,
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        estimatedTokens: upperBound,
        requests: 1,
        // The compaction request shares the thread's provider slot like any
        // other managed child of the thread.
        origin: "subagent",
      });
    } catch (error) {
      settleSpend(0);
      if (error instanceof ProviderCapacitySchedulerRejected) {
        return { kind: "refused", refusal: refused("provider-unavailable") };
      }
      throw error;
    }
    if (submission.status !== "dispatched") {
      capacity.recordTerminal({ reservationId: capacityReservationId, outcome: "cancelled" });
      settleSpend(0);
      return { kind: "refused", refusal: refused("provider-unavailable") };
    }
    return {
      kind: "reserved",
      // Before the request is journaled nothing has reached the provider, so
      // both reservations return whole instead of ending as unmeasured work.
      releaseUnstarted: () => {
        capacity.releaseUnstarted(capacityReservationId);
        settleSpend(0);
      },
      markRunning: () => capacity.markRunning(capacityReservationId),
      release: (usage) => {
        const spent = spentTokens(usage);
        // Reconcile only against usage the provider reported; an unmeasured
        // request releases its reservation rather than inventing a figure.
        capacity.recordTerminal(
          spent > 0
            ? { reservationId: capacityReservationId, outcome: "completed", actualTokens: spent }
            : { reservationId: capacityReservationId, outcome: "interrupted" },
        );
        settleSpend(spent);
      },
    };
  }

  async #run(
    command: CompactSessionCommand,
    thread: SessionCompactionThread,
    threads: SessionCompactionThreads,
    driver: ProviderDriver,
    basis: {
      readonly conversation: ReadonlyArray<SessionConversationMessage>;
      readonly version: number;
    },
    release: (usage?: ReportedCompactionUsage) => void,
  ): Promise<void> {
    const { harness } = this.#options;
    const threadId = String(command.subject.aggregateId);
    let usage: ReportedCompactionUsage | undefined;
    try {
      if (threads.scratchRoot === undefined || thread.mode === THREAD_ROUTE.checkout) {
        throw new Error("The host plans no conversation for this thread.");
      }
      const scratchRoot = await threads.scratchRoot(threadId);
      // Keep the exact sources fixed when the compaction request was journaled,
      // while enriching their content with async-loaded attachments if provided.
      let conversation = basis.conversation;
      if (threads.conversationForCompaction !== undefined) {
        const allowedSources = new Set(
          basis.conversation.map((message) => contextSourceKey(message.source)),
        );
        conversation = (await threads.conversationForCompaction(threadId)).filter((message) =>
          allowedSources.has(contextSourceKey(message.source)),
        );
      }
      const generate = makeContextSummaryGenerator({
        driver,
        providerInstanceId: thread.providerInstanceId,
        scratchRoot,
        sessionId: decodeProviderSessionId(this.#options.uuid()),
        mode: thread.mode,
        observeUsage: (reported) => {
          usage = reported;
        },
        ...(this.#options.summaryTimeoutMs === undefined
          ? {}
          : { timeoutMs: this.#options.summaryTimeoutMs }),
        ...(this.#options.summaryShutdownTimeoutMs === undefined
          ? {}
          : { shutdownTimeoutMs: this.#options.summaryShutdownTimeoutMs }),
      });
      await harness.compactSession({
        subject: command.subject,
        compactionId: command.compactionId,
        conversation,
        plannedVersion: basis.version,
        generateSummary: async (request): Promise<CompactionSummaryOutcome> => {
          try {
            // Nothing cancels a requested compaction: it is no turn's child,
            // and a host that stops mid-request closes it as interrupted on
            // its next start.
            return { kind: "generated", summary: await generate(request, NEVER_CANCELLED) };
          } catch (error) {
            return {
              kind: "failed",
              reason:
                error instanceof ContextSummaryGenerationFailed && error.reason === "timed-out"
                  ? "timed-out"
                  : "summary-failed",
            };
          }
        },
        reportedUsage: () => usage,
        subjectAvailability: () => {
          const current = threads.read(threadId);
          if (current === undefined) return "deleted";
          // A provider or model change is journaled on the thread, not on the
          // context ledger, so the ledger version alone would still commit a
          // summary written for the session the thread has left.
          if (
            String(current.providerInstanceId) !== String(thread.providerInstanceId) ||
            String(current.modelId) !== String(thread.modelId)
          ) {
            return "context-changed";
          }
          return this.#modeEnabled(current) ? "available" : "mode-disabled";
        },
      });
    } catch {
      // The request is journaled, so it must not be left running: a failure
      // outside the summary itself (a scratch folder, the journal) still ends
      // it, unless the thread's purge already erased it.
      this.#failStillRunning(command, "summary-failed");
    } finally {
      release(usage);
      this.#announceSettled(command, threads);
    }
  }

  /**
   * Resumes the runtime's session, asks it to compact, and journals what it
   * answered. The session is stopped afterwards whatever happened: a runtime
   * that compacted leaves the session terminal (Claude closes its command,
   * Codex ends the run), so the next turn resumes it as every turn does.
   */
  async #runRuntime(
    command: CompactSessionCommand,
    run: AdmittedRun,
    windowId: WindowId | undefined,
    tokensBefore: KnownTokenMeasurement,
    release: (usage?: ReportedCompactionUsage) => void,
    handoverBasis?: HandoverBasis,
  ): Promise<void> {
    const { harness } = this.#options;
    const threadId = String(command.subject.aggregateId);
    let usage: ReportedCompactionUsage | undefined;
    let handoverUsage: ReportedCompactionUsage | undefined;
    try {
      // Written first, from the conversation the runtime still holds in full:
      // after its compaction only the runtime's own summary remains, and no
      // other provider can read that one.
      const handover =
        handoverBasis === undefined
          ? undefined
          : await this.#writeHandover(run, threadId, handoverBasis, (reported) => {
              handoverUsage = reported;
            });
      let answer: RuntimeAnswer;
      try {
        const session = await run.threads.runtimeSessions?.open(threadId, windowId);
        answer =
          session === undefined
            ? { kind: "not-asked" }
            : await this.#compactRuntime(run.driver, session, command.compactionId, (reported) => {
                usage = reported;
              });
      } catch {
        answer = { kind: "not-asked" };
      }
      const outcome = this.#runtimeOutcome(run, threadId, answer, tokensBefore);
      harness.settleRuntimeCompaction({
        subject: command.subject,
        compactionId: command.compactionId,
        outcome:
          outcome.kind === "compacted" && handover !== undefined
            ? { ...outcome, handover }
            : outcome,
        // The handover's request is part of what this compaction spent.
        usage: combinedUsage(usage, handoverUsage),
      });
    } catch {
      // The runtime was asked; a journal that could not take its answer must
      // not leave the request running, and cannot attest the session is intact.
      this.#failStillRunning(command, "runtime-failed", true);
    } finally {
      release(combinedUsage(usage, handoverUsage));
      this.#announceSettled(command, run.threads);
    }
  }

  /**
   * Writes the summary a move to another provider carries, with the thread's
   * own provider, from the conversation the host holds for it: Chat's and
   * Work's turns, or a checkout thread's public prompts and replies. A summary
   * that fails leaves the compaction to go on without one.
   */
  async #writeHandover(
    run: AdmittedRun,
    threadId: string,
    basis: HandoverBasis,
    observeUsage: (usage: ReportedCompactionUsage) => void,
  ): Promise<{ readonly content: string; readonly throughSource: ContextSourceRef } | undefined> {
    const { thread, threads, driver } = run;
    if (threads.scratchRoot === undefined) return undefined;
    try {
      const { materials } = basis;
      const generate = makeContextSummaryGenerator({
        driver,
        providerInstanceId: thread.providerInstanceId,
        scratchRoot: await threads.scratchRoot(threadId),
        sessionId: decodeProviderSessionId(this.#options.uuid()),
        mode: thread.mode,
        observeUsage,
        ...(this.#options.summaryTimeoutMs === undefined
          ? {}
          : { timeoutMs: this.#options.summaryTimeoutMs }),
        ...(this.#options.summaryShutdownTimeoutMs === undefined
          ? {}
          : { shutdownTimeoutMs: this.#options.summaryShutdownTimeoutMs }),
      });
      const summary = await generate(
        { providerInstanceId: thread.providerInstanceId, modelId: thread.modelId, materials },
        NEVER_CANCELLED,
      );
      const content = summary.content.trim().slice(0, MAX_HANDOVER_SUMMARY_CHARACTERS).trim();
      return content.length === 0 ? undefined : { content, throughSource: basis.throughSource };
    } catch {
      return undefined;
    } finally {
      await threads.releaseScratchRoot?.(threadId).catch(() => undefined);
    }
  }

  /**
   * What a handover summary would read for this thread, and what it may
   * spend; undefined where none can be written (a thread whose conversation
   * the host does not hold).
   */
  #tryHandoverBasis(run: AdmittedRun, threadId: string): HandoverBasis | undefined {
    try {
      return this.#handoverBasis(run, threadId);
    } catch {
      // A conversation the host cannot read costs the handover, never the
      // compaction the rule asked for.
      return undefined;
    }
  }

  #handoverBasis(run: AdmittedRun, threadId: string): HandoverBasis | undefined {
    const { threads } = run;
    if (threads.conversation === undefined || threads.scratchRoot === undefined) return undefined;
    const selected = handoverMaterials(threads.conversation(threadId), () =>
      decodeContextEntryId(this.#options.uuid()),
    );
    if (selected === undefined) return undefined;
    const inputTokens = selected.materials.reduce((sum, material) => sum + material.sizeTokens, 0);
    return { ...selected, reservedTokens: inputTokens + HANDOVER_SUMMARY_RESERVED_OUTPUT_TOKENS };
  }

  /**
   * What a runtime's answer means for the thread as it is now. A runtime that
   * compacted has changed its session whatever became of the thread, so a
   * thread whose mode was turned off meanwhile still records it; a thread
   * deleted meanwhile discards it. Only an outcome nobody can vouch for is
   * recorded against the thread's absence.
   */
  #runtimeOutcome(
    run: AdmittedRun,
    threadId: string,
    answer: RuntimeAnswer,
    tokensBefore: KnownTokenMeasurement,
  ): RuntimeCompactionOutcome {
    let outcome: RuntimeCompactionOutcome;
    switch (answer.kind) {
      case "compacted":
        outcome = {
          kind: "compacted",
          tokensBefore:
            answer.tokensBefore === undefined
              ? tokensBefore
              : { kind: "known", tokens: answer.tokensBefore, accuracy: "provider-reported" },
          ...(answer.tokensAfter === undefined ? {} : { tokensAfter: answer.tokensAfter }),
        };
        break;
      case "refused":
        // Every adapter refusal is decided before the runtime is asked.
        outcome = { kind: "failed", reason: "runtime-failed", sessionMayHaveChanged: false };
        break;
      case "failed":
        outcome = {
          kind: "failed",
          reason: "runtime-failed",
          sessionMayHaveChanged: answer.sessionMayHaveChanged,
        };
        break;
      case "timed-out":
        outcome = { kind: "failed", reason: "timed-out", sessionMayHaveChanged: true };
        break;
      case "not-asked":
        outcome = { kind: "failed", reason: "subject-unavailable", sessionMayHaveChanged: false };
        break;
    }
    let current: SessionCompactionThread | undefined;
    try {
      current = run.threads.read(threadId);
    } catch {
      return outcome;
    }
    const mayHaveChanged =
      outcome.kind === "compacted" || (outcome.kind === "failed" && outcome.sessionMayHaveChanged);
    if (current === undefined) {
      return {
        kind: "failed",
        reason: "subject-unavailable",
        sessionMayHaveChanged: mayHaveChanged,
      };
    }
    if (!this.#modeEnabled(current) && outcome.kind === "failed" && mayHaveChanged) {
      return { kind: "failed", reason: "subject-unavailable", sessionMayHaveChanged: true };
    }
    return outcome;
  }

  /**
   * Opens the session in its own scope, asks for the compaction, and stops the
   * session when the scope closes. A compaction that outlives its bound is
   * interrupted first, then the session is stopped. Codex runs a compaction
   * as a turn of its own in an app-server other sessions share, and keeps
   * running it after the session is stopped here; only its `interrupt` ends
   * that turn, and a later turn would otherwise queue behind it and read its
   * events as its own. Claude and Octant Harness refuse an interrupt with no
   * turn in flight, and the stop ends their compaction.
   */
  async #compactRuntime(
    driver: ProviderDriver,
    session: RuntimeCompactionSession,
    compactionId: string,
    observeUsage: (usage: ReportedCompactionUsage) => void,
  ): Promise<RuntimeAnswer> {
    const timeoutMs = this.#options.runtimeTimeoutMs ?? DEFAULT_RUNTIME_COMPACTION_TIMEOUT_MS;
    const shutdownMs =
      this.#options.runtimeShutdownTimeoutMs ?? DEFAULT_RUNTIME_SHUTDOWN_TIMEOUT_MS;
    const graceMs = this.#options.runtimeSettleGraceMs ?? DEFAULT_RUNTIME_SETTLE_GRACE_MS;
    const sessionId = session.resume.sessionId;
    const program = Effect.gen(function* () {
      const acquired = yield* Effect.result(driver.acquire(session.acquire));
      if (Result.isFailure(acquired)) return { kind: "not-asked" } as const;
      const connection = acquired.success;
      const stop = connection.stop(sessionId).pipe(
        Effect.timeoutOption(shutdownMs),
        Effect.catchCause(() => Effect.void),
      );
      yield* Effect.addFinalizer(() => stop);
      const events = yield* connection.subscribe;
      const closed = yield* Deferred.make<void>();
      // The session is this compaction's alone while it runs: no turn starts
      // during a compaction, so every usage report on it is the compaction's.
      // A report restates the request's total, so the latest one stands.
      yield* events.pipe(
        Stream.filter((event) => String(event.sessionId) === String(sessionId)),
        Stream.runForEach((event) =>
          event.kind === "usage"
            ? Effect.sync(() =>
                observeUsage({
                  inputTokens: event.inputTokens,
                  outputTokens: event.outputTokens,
                  ...(event.costUsd === undefined ? {} : { costUsd: event.costUsd }),
                  ...(event.estimatedCostUsd === undefined
                    ? {}
                    : { estimatedCostUsd: event.estimatedCostUsd }),
                }),
              )
            : event.kind === "completed" ||
                event.kind === "failed" ||
                event.kind === "interrupted" ||
                event.kind === "waiting"
              ? Deferred.succeed(closed, undefined)
              : Effect.void,
        ),
        Effect.catchCause(() => Effect.void),
        Effect.forkScoped,
      );
      const resumed = yield* Effect.result(connection.resume(session.resume));
      if (Result.isFailure(resumed) || String(resumed.success.sessionId) !== String(sessionId)) {
        return { kind: "not-asked" } as const;
      }
      // A capability claimed for a connection that offers no `compact` is a
      // broken adapter; the runtime was never asked.
      const compact = connection.compact;
      if (compact === undefined) return { kind: "not-asked" } as const;
      // Once asked, the runtime may keep only a share of earlier prompts, so
      // the next turn sends its standing context again.
      heldTurnContext.forget(sessionId);
      const answered = yield* Effect.result(
        compact({ sessionId, compactionId }).pipe(Effect.timeoutOption(timeoutMs)),
      );
      if (Result.isFailure(answered)) {
        return {
          kind: "failed",
          message: "The runtime could not report its compaction.",
          sessionMayHaveChanged: true,
        } as const;
      }
      if (Option.isNone(answered.success)) {
        const interrupted = yield* connection.interrupt(sessionId).pipe(
          Effect.timeoutOption(shutdownMs),
          Effect.map(Option.isSome),
          Effect.catchCause(() => Effect.succeed(false)),
        );
        // The interrupted run reports its end before the session goes.
        if (interrupted) yield* Deferred.await(closed).pipe(Effect.timeoutOption(graceMs));
        yield* stop;
        return { kind: "timed-out" } as const;
      }
      if (answered.success.value.kind !== "refused") {
        yield* Deferred.await(closed).pipe(Effect.timeoutOption(graceMs));
      }
      return answered.success.value;
    });
    return await Effect.runPromise(
      Effect.scoped(program).pipe(
        Effect.catchCause(() =>
          Effect.succeed<RuntimeAnswer>({
            kind: "failed",
            message: "The runtime's session ended unexpectedly.",
            sessionMayHaveChanged: true,
          }),
        ),
      ),
    );
  }

  /** Ends a journaled request a failure left running, unless a purge erased it. */
  #failStillRunning(
    command: CompactSessionCommand,
    reason: "summary-failed" | "runtime-failed",
    sessionMayHaveChanged = false,
  ): void {
    const { harness } = this.#options;
    try {
      if (harness.compaction(command.subject, command.compactionId)?.status !== "running") return;
      if (sessionMayHaveChanged) {
        harness.settleRuntimeCompaction({
          subject: command.subject,
          compactionId: command.compactionId,
          outcome: { kind: "failed", reason, sessionMayHaveChanged },
          usage: undefined,
        });
      } else {
        harness.failCompaction(command.subject, command.compactionId, reason);
      }
    } catch {
      // Storage is unavailable; the next start closes it as interrupted.
    }
  }

  #announceSettled(command: CompactSessionCommand, threads: SessionCompactionThreads): void {
    if (threads.settled === undefined) return;
    let record: ContextCompactionRecord | undefined;
    try {
      record = this.#options.harness.compaction(command.subject, command.compactionId);
    } catch {
      // Storage is unavailable; the window reads the outcome on its next inspection.
      return;
    }
    // A purge erased it, or the next start closes it as interrupted.
    if (record === undefined || record.status === "running") return;
    threads.settled(String(command.subject.aggregateId), record);
  }

  /**
   * Decides in the order the domain names its refusals, and reads only what
   * the answer still depends on: the facts that cost nothing first, then the
   * conversation or session, and the provider driver and the spend ceiling
   * only for a request nothing has refused yet. Inspecting a thread runs this
   * on every read, including a paired device's, which is refused before any
   * of it.
   */
  #admission(subject: ContextSubjectRef, principal: Principal): Admission {
    const { harness } = this.#options;
    const kind = String(subject.aggregateType);
    const threadId = String(subject.aggregateId);
    const threads = isThreadStream(kind) ? this.#options.threads[kind] : undefined;
    const thread = threads?.read(threadId);
    const owner = this.#owner(threads, thread);
    // Undefined while the runtime has not been observed: it may compact once
    // reachable, which is a transient refusal, not a permanent one.
    const support =
      owner === "runtime" && thread !== undefined && threads?.runtimeSessions !== undefined
        ? this.#runtimeSupport(thread)
        : "unsupported";
    // Stored facts only, and none of them for a paired device, which is
    // refused before any of this matters.
    const standing =
      principal !== "remote-device" && thread !== undefined
        ? threads?.turnRefusal?.(threadId)
        : undefined;
    const facts = {
      principal,
      modeEnabled: thread === undefined || this.#modeEnabled(thread),
      owner,
      runtimeCompaction: support ?? "supported",
      turnAdmission:
        principal === "remote-device" || thread === undefined
          ? "admitted"
          : standing === "project-unavailable"
            ? "project-unavailable"
            : this.#turnAdmission(threadId, thread),
      compactionRunning: false,
      turnRunning: false,
      hasSession: true,
      providerAvailable: true,
      spendCeilingReached: false,
      somethingToCompact: true,
    } as const satisfies SessionCompactionFacts;
    // These refusals come before any fact that needs a read.
    const permanent = decideSessionCompaction(facts);
    if (permanent.status === "refused") return { availability: permanent };

    const preview =
      owner === "host" &&
      thread !== undefined &&
      threads?.conversation !== undefined &&
      thread.mode !== THREAD_ROUTE.checkout
        ? harness.previewSessionCompaction({
            subject,
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
            conversation: threads.conversation(threadId),
          })
        : undefined;
    const planned = owner === "runtime" ? this.#planned(subject) : undefined;
    // A thread whose binding moved can take no turn, so it has no session a
    // turn would carry on.
    const hasSession =
      standing === "binding-changed"
        ? false
        : owner === "runtime"
          ? thread !== undefined &&
            threads?.runtimeSessions?.exists(threadId) === true &&
            this.#occupancy(threads, subject) !== undefined
          : preview !== undefined && preview.kind !== "no-session";
    // The provider policy is judged before a driver is built for the provider:
    // a driver for a provider the Project excludes must never exist to be
    // asked, and the policy needs only stored facts.
    const policyAllows = thread === undefined || this.#policyAllowsProvider(thread);
    const transient = decideSessionCompaction({
      ...facts,
      hasSession,
      compactionRunning:
        this.#running.has(subjectKey(subject)) ||
        harness.latestCompaction(subject)?.status === "running",
      turnRunning: thread !== undefined && threads !== undefined && threads.turnRunning(threadId),
      providerAvailable: policyAllows && support !== undefined,
    });
    if (transient.status === "refused") return { availability: transient };

    // A driver that cannot be constructed is unavailable. Letting the throw
    // out would fail the whole inspection, not only compaction.
    let driver: ProviderDriver | undefined;
    if (thread !== undefined) {
      try {
        driver = this.#options.availableDriver(thread.providerInstanceId);
      } catch {
        driver = undefined;
      }
    }
    const compactionBound =
      driver === undefined
        ? undefined
        : owner === "runtime"
          ? upperBoundTokens(planned)
          : preview?.kind === "summarize"
            ? harness.inspect(subject).next.plan.safeInputBudget
            : undefined;
    const spend =
      thread === undefined || driver === undefined
        ? undefined
        : this.#options.spendCeiling?.snapshot({
            principalKind: "local-window",
            threadId,
            threadType: THREAD_STREAM_BY_ROUTE[thread.mode],
            ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
            ...(compactionBound === undefined ? {} : { turnUpperBoundTokens: compactionBound }),
          });
    const availability = decideSessionCompaction({
      ...facts,
      providerAvailable: driver !== undefined,
      spendCeilingReached: spend !== undefined && "refusal" in spend && spend.refusal !== undefined,
      // A runtime decides for itself whether its session holds anything to
      // compact, and answers before it is asked anything.
      somethingToCompact: owner === "runtime" || preview?.kind === "summarize",
    });
    return availability.status === "available" &&
      thread !== undefined &&
      threads !== undefined &&
      driver !== undefined
      ? { availability, run: { owner, thread, threads, driver } }
      : { availability };
  }

  /**
   * Who keeps the thread's conversation. A kind with no compaction support of
   * its own is a runtime's that cannot compact; a checkout thread's session is
   * always a runtime's, Octant Harness included.
   */
  #owner(
    threads: SessionCompactionThreads | undefined,
    thread: SessionCompactionThread | undefined,
  ): "host" | "runtime" {
    if (threads === undefined) return "runtime";
    if (thread === undefined) return "host";
    if (thread.mode === THREAD_ROUTE.checkout) return "runtime";
    return this.#options.conversationOwner(thread.providerInstanceId) === "runtime"
      ? "runtime"
      : "host";
  }

  #runtimeSupport(thread: SessionCompactionThread): RuntimeCompactionSupport | undefined {
    const { runtimeCompaction, sessionsWithheld } = this.#options;
    if (sessionsWithheld?.(thread.providerInstanceId) === true) return undefined;
    return runtimeCompaction === undefined
      ? "unsupported"
      : runtimeCompaction(thread.providerInstanceId, thread.mode);
  }

  #executor(run: AdmittedRun): ContextCompactionExecutor | undefined {
    const { thread } = run;
    if (run.owner === "host") {
      return {
        kind: "host",
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
      };
    }
    const facts = this.#options.providerFacts(thread.providerInstanceId, thread.modelId);
    if (facts === undefined) return undefined;
    return {
      kind: "runtime",
      driverKind: facts.provider.driverKind,
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
    };
  }

  /**
   * How full the runtime's window is before it compacts, read by the harness
   * as an automatic compaction reads it. A session with no figure at all has
   * never reported an exchange, so it has nothing to compact.
   */
  #occupancy(
    threads: SessionCompactionThreads,
    subject: ContextSubjectRef,
  ): KnownTokenMeasurement | undefined {
    return this.#options.harness.occupancyBefore(
      subject,
      threads.runtimeSessions?.occupancy?.(String(subject.aggregateId)),
    );
  }

  /** The subject's latest plan, or undefined for one the host never planned. */
  #planned(subject: ContextSubjectRef): ContextInspectorSnapshot | undefined {
    try {
      return this.#options.harness.inspect(subject);
    } catch (error) {
      if (error instanceof ContextHarnessError && error.category === "not-planned") {
        return undefined;
      }
      throw error;
    }
  }

  /**
   * Whether the thread's next turn would be admitted for its saved model
   * options and its harness session, judged as that turn judges them. The
   * options are checked against the catalog the host stored, since inspecting
   * must not probe the provider.
   */
  #turnAdmission(
    threadId: string,
    thread: SessionCompactionThread,
  ): "admitted" | "model-options-unsupported" | "thread-paused" | "host-draining" {
    const facts = this.#options.providerFacts(thread.providerInstanceId, thread.modelId);
    const model = facts?.model;
    if (
      unsupportedModelOptionValues(
        thread.modelOptionValues,
        model?.options ?? [],
        facts?.provider.driverKind,
      ).length > 0
    ) {
      return "model-options-unsupported";
    }
    const admission = this.#options.harnessAdmission?.({
      threadId,
      mode: thread.mode,
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
    });
    if (admission === "draining") return "host-draining";
    return admission === "paused" ? "thread-paused" : "admitted";
  }

  #modeEnabled(thread: SessionCompactionThread): boolean {
    return thread.mode === THREAD_ROUTE.checkout || this.#options.modeEnabled(thread.mode);
  }

  /**
   * Whether the Project's provider policy lets this thread's provider and model
   * see its conversation: the rule a turn passes before it sends, judged by the
   * same function. A provider that no longer exists is not allowed.
   */
  #policyAllowsProvider(thread: SessionCompactionThread): boolean {
    const facts = this.#options.providerFacts(thread.providerInstanceId, thread.modelId);
    return (
      facts !== undefined &&
      isProviderAllowedByProjectPolicy(
        { providerPolicy: thread.providerPolicy },
        facts.provider,
        facts.model,
      )
    );
  }
}

function started(record: ContextCompactionRecord): ContextCommandResult {
  return record.status === "completed"
    ? {
        kind: "compaction-started",
        compactionId: record.receipt.compactionId,
        executor: record.receipt.executor,
      }
    : { kind: "compaction-started", compactionId: record.compactionId, executor: record.executor };
}

/**
 * The most a compaction's own request may spend: the plan's safe input budget
 * where the host plans the thread, or the bound a checkout turn is admitted under.
 */
function upperBoundTokens(planned: ContextInspectorSnapshot | undefined): number {
  return planned?.next.plan.safeInputBudget ?? FOLDER_TURN_SAFE_INPUT_TOKENS;
}

function spentTokens(usage: ReportedCompactionUsage | undefined): number {
  return usage === undefined ? 0 : usage.inputTokens + usage.outputTokens;
}

function subjectKey(subject: ContextSubjectRef): string {
  return `${subject.aggregateType}\u0000${subject.aggregateId}`;
}

/**
 * What a switch can carry in its three summary blocks of 4,000 characters,
 * less their framing sentence, so the summary's end (usually where the work
 * stands) is never the part a switch drops. A longer answer is cut, never
 * refused.
 */
const MAX_HANDOVER_SUMMARY_CHARACTERS = 11_500;

/**
 * The most of a conversation a handover summary reads, newest first. A
 * runtime thread near its limit can hold more than one request should carry;
 * the newest exchanges matter most to the next model, and a provider switch
 * hands those over raw as well.
 */
const MAX_HANDOVER_MATERIAL_CHARACTERS = 400_000;

/** What a handover summary may answer with: its stored bound, in tokens, rounded up. */
const HANDOVER_SUMMARY_RESERVED_OUTPUT_TOKENS = 3_000;

interface HandoverBasis {
  readonly materials: ReadonlyArray<ContextMaintenanceMaterial>;
  /** The newest message read; a move checks it is still in the thread. */
  readonly throughSource: ContextSourceRef;
  /** The summary request's input plus its bounded answer. */
  readonly reservedTokens: number;
}

function handoverMaterials(
  conversation: ReadonlyArray<SessionConversationMessage>,
  entryId: () => ContextEntryId,
):
  | {
      readonly materials: ReadonlyArray<ContextMaintenanceMaterial>;
      readonly throughSource: ContextSourceRef;
    }
  | undefined {
  const kept: Array<ContextMaintenanceMaterial> = [];
  let throughSource: ContextSourceRef | undefined;
  let characters = 0;
  for (let index = conversation.length - 1; index >= 0; index -= 1) {
    const message = conversation[index];
    if (message === undefined || message.content.trim().length === 0) continue;
    const content = `${message.role === "user" ? "User" : "Assistant"}: ${message.content}`;
    if (characters + content.length > MAX_HANDOVER_MATERIAL_CHARACTERS) break;
    characters += content.length;
    throughSource ??= message.source;
    kept.push({ entryId: entryId(), content, sizeTokens: Math.ceil(content.length / 4) });
  }
  return throughSource === undefined ? undefined : { materials: kept.reverse(), throughSource };
}

function combinedUsage(
  left: ReportedCompactionUsage | undefined,
  right: ReportedCompactionUsage | undefined,
): ReportedCompactionUsage | undefined {
  if (left === undefined) return right;
  if (right === undefined) return left;
  const { inputTokens, outputTokens, costUsd, estimatedCostUsd } = addTurnUsage(left, right);
  // A charge only one of them named would read as the whole charge.
  const wholeCharge = left.costUsd !== undefined && right.costUsd !== undefined;
  return {
    inputTokens,
    outputTokens,
    ...(wholeCharge && costUsd !== undefined ? { costUsd } : {}),
    ...(estimatedCostUsd === undefined ? {} : { estimatedCostUsd }),
  };
}
