import { THREAD_PROTOCOL, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeCodeOperationId,
  decodeThreadId,
  type ThreadId,
  decodeProjectId,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  type CodeCheckoutId,
  type CodeCheckoutIdentity,
  type CodeEvidenceReference,
  type CodeOperationId,
  type CodeOperationResult,
  type ThreadWithCheckout,
  type HostRestartRecoveryHold,
  type Project,
  type ProviderExecutionPolicy,
  type ProviderUsageLimit,
  type ThreadWithFolderGrant,
  type FolderTurnState,
} from "@octant/contracts";
import { defaultDeliveryBranchIntent } from "@octant/domain/code-worktree-source-policy";
import type {
  CodeCutOffOperationSettlement,
  CodeOperationObservation,
} from "../checkout/codeOperationObservation";
import type { CodeOperationEventStore } from "../checkout/codeOperationEventStore";
import type { CodeOperationRuntime } from "../checkout/codeOperationRuntime";
import type { CodeOperationExecuteOptions } from "../checkout/codeOperationService";
import { readCodeProviderTurnRecordedState } from "../checkout/codeProviderTurnRecordedState";
import {
  checkoutThreadRestartHold,
  checkoutThreadRestartResumability,
  prepareCheckoutContinuation,
} from "../checkout/checkoutThreadRestartContinuation";
import type { ScriptedWorkflowPullRequestPort } from "../checkout/workflowPullRequestObservation";
import type {
  CheckoutThreadService,
  CheckoutThreadServiceExecutionContext,
} from "../checkout/checkoutThreadService";
import type { CodeUnboundCreationRecovery } from "../checkout/managedCheckoutThreadCreation";
import { releaseQueueBehindRestartContinuation } from "../harness/restartContinuation";
import type { ThreadMessageQueueService } from "../messageQueue/threadMessageQueueService";
import type { ProjectedCheckoutRuntimeWork } from "../persistence/checkoutThreadProjection";
import type { Journal } from "../persistence/journal";
import { INCOMING_MOVE, moveHead } from "../persistence/threadMoveOwnership";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { StructuredOutputStore } from "../structuredOutput/structuredOutputService";
import type { FolderThreadService } from "../folder/folderThreadService";
import type { FolderTurnService } from "../folder/folderTurnService";
import type { ScriptedWorkflowWorkReceiver } from "./scriptedWorkflowAgentLaunchPort";
import {
  scriptedWorkflowTurnOwner,
  type ScriptedWorkflowErasureScope,
} from "./scriptedWorkflowOwnership";
import type { ScriptedWorkflowProjection } from "./scriptedWorkflowProjection";
import type { ScriptedWorkflowToolSource } from "./scriptedWorkflowTools";

/**
 * What the host hands the workflow engine when it attaches: its journal and
 * projection, the structured output store, and Work as the host itself.
 */
export interface ScriptedWorkflowHost {
  readonly journal: Journal;
  readonly projection: ScriptedWorkflowProjection;
  readonly structuredOutputs: StructuredOutputStore;
  readonly [THREAD_ROUTE.folder]: ScriptedWorkflowWorkReceiver;
  /** Code as the host itself; absent on a host with no Code service, where Code steps refuse. */
  readonly [THREAD_ROUTE.checkout]?: ScriptedWorkflowCodeReceiver;
  readonly pullRequests?: ScriptedWorkflowPullRequestPort;
}

export interface ScriptedWorkflowAttachment {
  /**
   * Host start's workflow recovery. The host runs it after its restart
   * continuation paths have decided every cut-off turn, so a workflow's own
   * turns were left to it and no other path continued them.
   */
  readonly recover: () => Promise<void>;
  /** Called as the host stops, before its journal closes. */
  readonly stop?: () => void;
  /**
   * A purge's step before it removes anything: makes the scope's runs quiet
   * and holds new ones back until the purge ends the returned erasure. It
   * throws when a run is still stopping at its bound, and the purge stops.
   */
  readonly quiesce?: (scope: ScriptedWorkflowErasureScope) => Promise<{ readonly end: () => void }>;
  /** What a turn's workflows tool is built over; absent when the engine offers it to no turn. */
  readonly tools?: ScriptedWorkflowToolSource;
}

/** Attaches the engine to a host; layer A ships no production caller. */
export type ScriptedWorkflowAttach = (host: ScriptedWorkflowHost) => ScriptedWorkflowAttachment;

export interface ScriptedWorkflowWorkReceiverDependencies {
  readonly threads: Pick<FolderThreadService, "execute">;
  readonly turns: Pick<
    FolderTurnService,
    | "startHostTurn"
    | "observeTurn"
    | "cancelFirstTurn"
    | "isTurnStarting"
    | "holdsThreadForNow"
    | "restartContinuationReadiness"
  >;
  readonly turnsOnThread: (
    threadId: ReturnType<typeof decodeThreadId>,
  ) => ReadonlyArray<FolderTurnState>;
  readonly liftRestartRecovery: (
    threadId: string,
  ) => Promise<
    { readonly kind: "none" | "lifted" } | { readonly kind: "held"; readonly detail: string }
  >;
  readonly readThread: (
    threadId: ReturnType<typeof decodeThreadId>,
  ) => ThreadWithFolderGrant | undefined;
  /** The host's record that a purge erased this folder thread. */
  readonly purgeRecorded: (threadId: string) => boolean;
  readonly readProject: (projectId: Project["id"]) => Project | undefined;
  readonly resetValid: (stop: {
    readonly threadId: string;
    readonly turnId: string;
    readonly usageLimit: ProviderUsageLimit;
  }) => boolean;
  readonly cutOffHold: (turn: {
    readonly threadId: string;
    readonly turnId: string;
  }) => string | undefined;
}

function decoded<T>(decode: (value: unknown) => T, value: string): T | undefined {
  try {
    return decode(value);
  } catch {
    return undefined;
  }
}

/** Work's services as the workflow calls them: in the host's own scope, with no window. */
export function createScriptedWorkflowWorkReceiver(
  deps: ScriptedWorkflowWorkReceiverDependencies,
): ScriptedWorkflowWorkReceiver {
  const readThread = (threadId: string) => {
    const id = decoded(decodeThreadId, threadId);
    return id === undefined ? undefined : deps.readThread(id);
  };
  return {
    readThread,
    createThread: async (command) => {
      await deps.threads.execute(ROUTINE_HOST_SCOPE_ID, command);
    },
    startTurn: (command, options) =>
      deps.turns.startHostTurn(ROUTINE_HOST_SCOPE_ID, command, options),
    observeTurn: (requestId) => {
      const id = decoded(decodeFolderTurnRequestId, requestId);
      return id === undefined ? { status: "absent" } : deps.turns.observeTurn(id);
    },
    cancelTurn: async (turn) => {
      await deps.turns.cancelFirstTurn(ROUTINE_HOST_SCOPE_ID, {
        kind: THREAD_COMMAND.folder.cancelTurn,
        requestId: decodeFolderTurnRequestId(turn.requestId),
        threadId: decodeThreadId(turn.threadId),
        turnId: decodeFolderTurnId(turn.turnId),
      });
    },
    threadPurged: (threadId) => deps.purgeRecorded(threadId) && readThread(threadId) === undefined,
    threadBusy: (threadId) => {
      const id = decoded(decodeThreadId, threadId);
      if (id === undefined) return false;
      // A compaction or an adoption refuses a turn only until it ends.
      if (deps.turns.isTurnStarting(id) || deps.turns.holdsThreadForNow(id)) return true;
      // A turn stopped by a usage limit waits for nothing on the thread: Work
      // accepts a Resume now beside it, so it does not hold a continuation back.
      return deps
        .turnsOnThread(id)
        .some(
          (turn) =>
            turn.status === "accepted" ||
            turn.status === "running" ||
            (turn.status === "waiting" && turn.failure?.usageLimit === undefined),
        );
    },
    bindingRevisionOf: (projectId) => {
      const id = decoded(decodeProjectId, projectId);
      const project = id === undefined ? undefined : deps.readProject(id);
      if (
        project === undefined ||
        project.type !== THREAD_ROUTE.folder ||
        project.lifecycle !== "active"
      ) {
        return undefined;
      }
      const latest = project.bindingHistory.at(-1)?.revisionId;
      return latest === undefined ? undefined : String(latest);
    },
    turnsOnThread: (threadId) => {
      const id = decoded(decodeThreadId, threadId);
      return id === undefined ? [] : deps.turnsOnThread(id);
    },
    prepareContinuation: async (threadId, stoppedRequestId) => {
      const requestId = decoded(decodeFolderTurnRequestId, stoppedRequestId);
      if (requestId !== undefined) {
        // Read from the turn's own settlement, so every later start answers
        // as the start that cut it off did.
        const stopped = deps.turns.observeTurn(requestId);
        const readiness = deps.turns.restartContinuationReadiness(readThread(threadId), {
          requestId,
          reachedRuntime:
            stopped.status !== "found" || stopped.turn.failure?.cause !== "restart-before-provider",
        });
        if (readiness.kind === "owed" && readiness.cannotResume !== undefined) {
          return { status: "held", detail: readiness.cannotResume };
        }
      }
      const lifted = await deps.liftRestartRecovery(threadId);
      return lifted.kind === "held"
        ? { status: "held", detail: lifted.detail }
        : { status: "ready" };
    },
    resetValid: deps.resetValid,
    // Work keys a cut-off turn's tool-call certainty by its request id.
    cutOffHold: (threadId, requestId) => deps.cutOffHold({ threadId, turnId: requestId }),
  };
}

/**
 * Wakes the run that owns a folder turn whenever Work commits a change to it,
 * as routines observe `work-turn:<requestId>`. The wake is only a wake-up:
 * the run reads its turn again by identity and settles on that alone.
 */
export function wakeScriptedWorkflowRunsOnFolderTurns(input: {
  readonly journal: Pick<Journal, "subscribeCommitted">;
  readonly projection: ScriptedWorkflowProjection;
  readonly wake: (runId: string) => void;
}): () => void {
  return input.journal.subscribeCommitted((append) => {
    const woken = new Set<string>();
    for (const event of append.events) {
      if (event.aggregateType !== THREAD_PROTOCOL.folderTurn) continue;
      const owner = scriptedWorkflowTurnOwner(input.projection, {
        mode: THREAD_ROUTE.folder,
        requestId: event.aggregateId,
      });
      if (owner.status !== "owned" || woken.has(owner.runId)) continue;
      woken.add(owner.runId);
      input.wake(owner.runId);
    }
  });
}

/**
 * Wakes the runs waiting on a folder thread whenever Work commits a change to
 * the thread or to one of its turns, which is when a finished turn or a Done
 * can have settled a thread wait. As for turns, the wake is only a wake-up:
 * the run reads the thread again and judges the wait on what it finds.
 */
export function wakeScriptedWorkflowRunsOnThreads(input: {
  readonly journal: {
    readonly subscribeCommitted: (
      listener: (append: {
        readonly events: ReadonlyArray<{
          readonly aggregateType: string;
          readonly aggregateId: string;
        }>;
      }) => void,
    ) => () => void;
  };
  readonly threadOfTurn: (requestId: string) => string | undefined;
  readonly waitingOn: (threadId: string) => ReadonlyArray<string>;
  readonly wake: (runId: string) => void;
}): () => void {
  return input.journal.subscribeCommitted((append) => {
    const woken = new Set<string>();
    for (const event of append.events) {
      let threadId: string | undefined;
      if (event.aggregateType === "thread.folder") {
        threadId = event.aggregateId;
      } else if (event.aggregateType === THREAD_PROTOCOL.folderTurn) {
        threadId = input.threadOfTurn(event.aggregateId);
      }
      if (threadId === undefined) continue;
      for (const runId of input.waitingOn(threadId)) {
        if (woken.has(runId)) continue;
        woken.add(runId);
        input.wake(runId);
      }
    }
  });
}

/** A new checkout thread for a step: the run decides its model and level, the host its checkout. */
export interface ScriptedWorkflowCheckoutThreadCreation {
  readonly threadId: string;
  readonly projectId: string;
  readonly title: string;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly autoApprove: boolean;
}

/**
 * What the workflow needs from Code, all of it as the host itself: the
 * host's own scope, no window. The host builds it from the Code services.
 */
export interface ScriptedWorkflowCodeReceiver {
  /** A host-internal read of the thread; throws when the read fails. */
  readonly readThread: (threadId: string) => ThreadWithCheckout | undefined;
  /** Any record of the thread id exists, a purge's tombstone included. */
  readonly threadOnRecord: (threadId: string) => boolean;
  /** A purge of the thread is recorded and the thread is gone. */
  readonly threadPurged: (threadId: string) => boolean;
  /** The thread's provider turns, by operation id, oldest first. */
  readonly providerTurnsOnThread: (threadId: string) => ReadonlyArray<string>;
  /** A provider turn runs or is being prepared on the thread in this process. */
  readonly threadBusy: (threadId: string) => boolean;
  /**
   * Creates a managed checkout thread from the Project's checkout in the host's
   * scope. `onCreationBoundary` runs just before Code makes the worktree, and
   * a throw from it stops the creation. Throws Code's own refusal.
   */
  readonly createThread: (
    creation: ScriptedWorkflowCheckoutThreadCreation,
    options: { readonly signal: AbortSignal; readonly onCreationBoundary: () => void },
  ) => Promise<void>;
  readonly recoverUnboundCreation: (threadId: string) => Promise<CodeUnboundCreationRecovery>;
  /** Stages a turn's prompt as the evidence its start names. */
  readonly stageEvidence: (threadId: string, prompt: string) => Promise<CodeEvidenceReference>;
  /** `start-provider-turn` through the Code runtime in the host's scope. */
  readonly startTurn: (
    command: Readonly<Record<string, unknown>>,
    options: CodeOperationExecuteOptions,
  ) => Promise<CodeOperationResult>;
  readonly observeOperation: (operationId: string) => CodeOperationObservation;
  /** The host's own interrupt: it writes no stop marker. */
  readonly interruptOperation: (input: {
    readonly threadId: string;
    readonly operationId: string;
  }) => Promise<"interrupted" | "not-found" | "ended">;
  readonly settleCutOffOperation: (
    threadId: string,
    operationId: string,
  ) => Promise<CodeCutOffOperationSettlement>;
  /** The operation runs or is being prepared in this process. */
  readonly operationLive: (operationId: string) => boolean;
  /** Why the cut-off turn must wait for its person before it continues, if it must. */
  readonly restartHold: (
    threadId: string,
    operationId: string,
  ) => { readonly reason: HostRestartRecoveryHold; readonly detail: string } | undefined;
  /** Lifts the harness recovery and settles the thread's cut-off turns; records no attempt. */
  readonly prepareContinuation: (
    threadId: string,
  ) => Promise<{ readonly status: "ready" } | { readonly status: "held"; readonly detail: string }>;
  /** Lifts the thread's harness recovery for one cut-off operation. */
  readonly liftRestartRecovery: (threadId: string, operationId: string) => Promise<void>;
  /** Lets the messages a restart held behind the thread's turn follow it. */
  readonly releaseRestartQueue: (threadId: string) => Promise<void>;
  /** The usage-limit defaults' rule for a reset a continuation may wait for. */
  readonly resetValid: (stop: {
    readonly threadId: string;
    readonly turnId: string;
    readonly usageLimit: ProviderUsageLimit;
  }) => boolean;
  /** The prompt a usage-limited operation preserved to be sent again. */
  readonly stoppedPrompt: (operationId: string) => string | undefined;
  /** The operation's reply as its transcript shows it. */
  readonly replyOf: (threadId: string, operationId: string) => string | undefined;
}

export interface ScriptedWorkflowCodeReceiverDependencies {
  readonly code: Pick<
    CheckoutThreadService,
    "execute" | "recoverUnboundCreation" | "stageEvidence"
  >;
  readonly runtime: Pick<
    CodeOperationRuntime,
    | "execute"
    | "observeOperation"
    | "interruptOperation"
    | "settleCutOffOperation"
    | "operationLive"
    | "turnUnderWay"
    | "settleCutOffTurns"
  >;
  /** What a window's first read does after a restart: it revalidates the waiting checkouts. */
  readonly recoverCheckouts: () => Promise<void>;
  readonly journal: Journal;
  readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly readCheckout: (checkoutId: CodeCheckoutId) => CodeCheckoutIdentity | undefined;
  readonly readRuntimeWorks: (threadId: ThreadId) => ReadonlyArray<ProjectedCheckoutRuntimeWork>;
  readonly threadOnRecord: (threadId: string) => boolean;
  /** The host's record that a purge erased this checkout thread. */
  readonly purgeRecorded: (threadId: string) => boolean;
  readonly readEvidence: (reference: CodeEvidenceReference) => string | undefined;
  readonly replyOf: (threadId: ThreadId, operationId: CodeOperationId) => string | undefined;
  readonly providerSessionForThread: CodeOperationEventStore["providerSessionForThread"];
  /** Restart continuation's own check for a tool call nobody saw finish. */
  readonly uncertainToolCall: (turn: {
    readonly threadId: string;
    readonly turnId: string;
  }) => string | undefined;
  readonly liftRestartRecovery: (
    threadId: string,
    operationId?: string,
  ) => Promise<
    { readonly kind: "none" | "lifted" } | { readonly kind: "held"; readonly detail: string }
  >;
  readonly threadMessageQueue: Pick<ThreadMessageQueueService, "read" | "execute">;
  readonly resetValid: ScriptedWorkflowCodeReceiver["resetValid"];
  readonly clock?: () => string;
}

/** Code's services as the workflow calls them: in the host's own scope, with no window. */
export function createScriptedWorkflowCodeReceiver(
  deps: ScriptedWorkflowCodeReceiverDependencies,
): ScriptedWorkflowCodeReceiver {
  const clock = deps.clock ?? (() => new Date().toISOString());
  const threadIdOf = (threadId: string) => decoded(decodeThreadId, threadId);
  const readThread = (threadId: string) => {
    const id = threadIdOf(threadId);
    return id === undefined ? undefined : deps.readThread(id);
  };
  const runtimeOnly = <T>(member: T | undefined): T => {
    if (member === undefined) throw new Error("Turns are unavailable on this host.");
    return member;
  };
  return {
    readThread,
    threadOnRecord: deps.threadOnRecord,
    threadPurged: (threadId) => deps.purgeRecorded(threadId) && readThread(threadId) === undefined,
    providerTurnsOnThread: (threadId) => {
      const id = threadIdOf(threadId);
      if (id === undefined) return [];
      return [...deps.readRuntimeWorks(id)]
        .filter(({ work }) => work.kind === "provider-turn")
        .sort((left, right) => left.firstSequence - right.firstSequence)
        .map(({ work }) => String(work.id));
    },
    threadBusy: (threadId) => deps.runtime.turnUnderWay?.(threadId) === true,
    createThread: async (creation, options) => {
      const projectId = decodeProjectId(creation.projectId);
      const prepared = await deps.code.execute(
        ROUTINE_HOST_SCOPE_ID,
        { kind: "prepare-code-project-checkout", projectId },
        options.signal,
      );
      if (prepared.kind !== "checkout-prepared") {
        throw new Error("The Project's checkout could not be prepared.");
      }
      const head = prepared.checkout.head;
      if (head.kind === "none") {
        throw new Error("The Project's folder has no repository to start a worktree from.");
      }
      // A detached checkout starts from its exact commit, as a coordinator's worker does.
      const base = head.kind === "branch" ? head.name : head.oid;
      const context: CheckoutThreadServiceExecutionContext = {
        onCreationBoundary: options.onCreationBoundary,
      };
      await deps.code.execute(
        ROUTINE_HOST_SCOPE_ID,
        {
          kind: THREAD_COMMAND.checkout.createManaged,
          threadId: creation.threadId,
          projectId,
          bindingRevisionId: prepared.bindingRevisionId,
          title: creation.title,
          providerInstanceId: creation.providerInstanceId,
          modelId: creation.modelId,
          executionPolicy: creation.executionPolicy,
          permissionPersistence: "current-session",
          ...(creation.autoApprove ? { autoApprove: true } : {}),
          deliveryTarget: {
            branchIntent: defaultDeliveryBranchIntent(
              base,
              creation.threadId.replace(/-/g, "").slice(0, 12),
            ),
            remoteName: "origin",
            proposedBaseRepository: String(prepared.checkout.repositoryId),
            proposedBaseBranch: base,
            outcomeKind: "local-implementation",
            confirmedAt: clock(),
          },
          sourceBranch: base,
          ...(head.kind === "detached" ? { sourceRevision: head.oid } : {}),
          // Never from the remote: the step makes no network request to create its thread.
          startFromOrigin: false,
        },
        options.signal,
        context,
      );
    },
    recoverUnboundCreation: (threadId) => deps.code.recoverUnboundCreation(threadId),
    stageEvidence: (threadId, prompt) =>
      deps.code.stageEvidence(ROUTINE_HOST_SCOPE_ID, decodeThreadId(threadId), prompt),
    startTurn: async (command, options) => {
      // A restart leaves every checkout waiting until a window's first read
      // revalidates it. A step's turn opens no window, so its own start would
      // be refused as unavailable on every claim until a person looked; the
      // host revalidates first, as that read would.
      const threadId = command["threadId"];
      let thread: ThreadWithCheckout | undefined;
      try {
        thread = typeof threadId === "string" ? readThread(threadId) : undefined;
      } catch {
        thread = undefined;
      }
      if (
        thread !== undefined &&
        deps.readCheckout(thread.checkoutId)?.availability === "waiting"
      ) {
        await deps.recoverCheckouts().catch(() => undefined);
      }
      return deps.runtime.execute(ROUTINE_HOST_SCOPE_ID, command, options);
    },
    observeOperation: (operationId) =>
      deps.runtime.observeOperation?.(operationId) ?? { status: "read-failed" },
    interruptOperation: (input) =>
      runtimeOnly(deps.runtime.interruptOperation)({
        threadId: decodeThreadId(input.threadId),
        operationId: decodeCodeOperationId(input.operationId),
      }),
    settleCutOffOperation: async (threadId, operationId) =>
      (await deps.runtime.settleCutOffOperation?.(threadId, operationId)) ?? {
        status: "read-failed",
      },
    operationLive: (operationId) => deps.runtime.operationLive?.(operationId) === true,
    restartHold: (threadId, operationId) => {
      const thread = readThread(threadId);
      if (thread === undefined) {
        return { reason: "cannot-resume", detail: "The step's thread is gone." };
      }
      // The person's Continue is not an automatic continuation: the setting,
      // the thread's own opt-out, a quit and the crash-loop count hold only
      // the host's own. The checks that guard against repeating work stay.
      const { restartContinuationOff: _optedOut, ...asContinued } = thread;
      return checkoutThreadRestartHold(
        {
          enabled: () => true,
          quitByPerson: false,
          attempts: { read: () => undefined, record: () => undefined },
          uncertainToolCall: deps.uncertainToolCall,
          runtimeWorks: deps.readRuntimeWorks,
          resumability: (held, continuation, cutOffOperationId) => {
            const receipt = moveHead(deps.journal, INCOMING_MOVE, cutOffOperationId)?.record;
            if (receipt?.checkoutStart && receipt.destinationThreadId === held.id)
              return {
                kind: "held",
                detail:
                  "The first message after a move was interrupted. Check this thread before continuing.",
              };
            return checkoutThreadRestartResumability(
              deps.providerSessionForThread(held.id, continuation),
              held,
              cutOffOperationId,
            );
          },
        },
        asContinued,
        operationId,
      );
    },
    prepareContinuation: async (threadId) => {
      const thread = readThread(threadId);
      if (thread === undefined) return { status: "held", detail: "The step's thread is gone." };
      // A restart left every checkout waiting; one that cannot be revalidated
      // stays waiting, and the turn's own admission then says why.
      await deps.recoverCheckouts().catch(() => undefined);
      return prepareCheckoutContinuation(
        {
          liftHarnessRecovery: (id) => deps.liftRestartRecovery(String(id)),
          // The sweep leaves every turn a workflow owns to its run.
          settleCutOffTurns: (id) => deps.runtime.settleCutOffTurns?.(String(id)),
        },
        thread,
      );
    },
    liftRestartRecovery: async (threadId, operationId) => {
      await deps.liftRestartRecovery(threadId, operationId);
    },
    releaseRestartQueue: (threadId) =>
      releaseQueueBehindRestartContinuation(deps.threadMessageQueue, {
        scopeId: ROUTINE_HOST_SCOPE_ID,
        threadId,
        mode: THREAD_ROUTE.checkout,
      }),
    resetValid: deps.resetValid,
    stoppedPrompt: (operationId) => {
      const evidence = readCodeProviderTurnRecordedState(deps.journal, operationId)?.evidence;
      const text = evidence === undefined ? undefined : deps.readEvidence(evidence);
      return text === undefined || text.trim().length === 0 ? undefined : text;
    },
    replyOf: (threadId, operationId) => {
      const id = threadIdOf(threadId);
      const operation = decoded(decodeCodeOperationId, operationId);
      return id === undefined || operation === undefined ? undefined : deps.replyOf(id, operation);
    },
  };
}

/**
 * Wakes the run that owns a Code operation whenever Code commits a change to
 * it, as routines observe `code-operation:<operationId>`. As for Work, the
 * wake is only a wake-up: the run reads its operation again by identity.
 */
export function wakeScriptedWorkflowRunsOnCodeOperations(input: {
  readonly journal: Pick<Journal, "subscribeCommitted">;
  readonly projection: ScriptedWorkflowProjection;
  readonly wake: (runId: string) => void;
}): () => void {
  return input.journal.subscribeCommitted((append) => {
    const woken = new Set<string>();
    for (const event of append.events) {
      if (event.aggregateType !== THREAD_PROTOCOL.checkoutOperation) continue;
      const owner = scriptedWorkflowTurnOwner(input.projection, {
        mode: THREAD_ROUTE.checkout,
        operationId: event.aggregateId,
      });
      if (owner.status !== "owned" || woken.has(owner.runId)) continue;
      woken.add(owner.runId);
      input.wake(owner.runId);
    }
  });
}
