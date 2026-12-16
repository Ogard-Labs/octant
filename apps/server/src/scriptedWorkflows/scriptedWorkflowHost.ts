import {
  decodeProjectId,
  decodeWorkThreadId,
  decodeWorkTurnId,
  decodeWorkTurnRequestId,
  type Project,
  type ProviderUsageLimit,
  type WorkThread,
  type WorkTurnState,
} from "@octant/contracts";
import type { Journal } from "../persistence/journal";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { StructuredOutputStore } from "../structuredOutput/structuredOutputService";
import type { WorkThreadService } from "../work/workThreadService";
import type { WorkTurnService } from "../work/workTurnService";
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
  readonly work: ScriptedWorkflowWorkReceiver;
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
  readonly threads: Pick<WorkThreadService, "execute">;
  readonly turns: Pick<
    WorkTurnService,
    | "startHostTurn"
    | "observeTurn"
    | "cancelFirstTurn"
    | "isTurnStarting"
    | "holdsThreadForNow"
    | "restartContinuationReadiness"
  >;
  readonly turnsOnThread: (
    threadId: ReturnType<typeof decodeWorkThreadId>,
  ) => ReadonlyArray<WorkTurnState>;
  readonly liftRestartRecovery: (
    threadId: string,
  ) => Promise<
    { readonly kind: "none" | "lifted" } | { readonly kind: "held"; readonly detail: string }
  >;
  readonly readThread: (threadId: ReturnType<typeof decodeWorkThreadId>) => WorkThread | undefined;
  /** The host's record that a purge erased this Work thread. */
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
    const id = decoded(decodeWorkThreadId, threadId);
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
      const id = decoded(decodeWorkTurnRequestId, requestId);
      return id === undefined ? { status: "absent" } : deps.turns.observeTurn(id);
    },
    cancelTurn: async (turn) => {
      await deps.turns.cancelFirstTurn(ROUTINE_HOST_SCOPE_ID, {
        kind: "cancel-work-turn",
        requestId: decodeWorkTurnRequestId(turn.requestId),
        threadId: decodeWorkThreadId(turn.threadId),
        turnId: decodeWorkTurnId(turn.turnId),
      });
    },
    threadPurged: (threadId) => deps.purgeRecorded(threadId) && readThread(threadId) === undefined,
    threadBusy: (threadId) => {
      const id = decoded(decodeWorkThreadId, threadId);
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
      if (project === undefined || project.type !== "work" || project.lifecycle !== "active") {
        return undefined;
      }
      const latest = project.bindingHistory.at(-1)?.revisionId;
      return latest === undefined ? undefined : String(latest);
    },
    turnsOnThread: (threadId) => {
      const id = decoded(decodeWorkThreadId, threadId);
      return id === undefined ? [] : deps.turnsOnThread(id);
    },
    prepareContinuation: async (threadId, stoppedRequestId) => {
      const requestId = decoded(decodeWorkTurnRequestId, stoppedRequestId);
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
 * Wakes the run that owns a Work turn whenever Work commits a change to it,
 * as routines observe `work-turn:<requestId>`. The wake is only a wake-up:
 * the run reads its turn again by identity and settles on that alone.
 */
export function wakeScriptedWorkflowRunsOnWorkTurns(input: {
  readonly journal: Pick<Journal, "subscribeCommitted">;
  readonly projection: ScriptedWorkflowProjection;
  readonly wake: (runId: string) => void;
}): () => void {
  return input.journal.subscribeCommitted((append) => {
    const woken = new Set<string>();
    for (const event of append.events) {
      if (event.aggregateType !== "work-turn") continue;
      const owner = scriptedWorkflowTurnOwner(input.projection, {
        mode: "work",
        requestId: event.aggregateId,
      });
      if (owner.status !== "owned" || woken.has(owner.runId)) continue;
      woken.add(owner.runId);
      input.wake(owner.runId);
    }
  });
}

/**
 * Wakes the runs waiting on a Work thread whenever Work commits a change to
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
      if (event.aggregateType === "work-thread") {
        threadId = event.aggregateId;
      } else if (event.aggregateType === "work-turn") {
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
