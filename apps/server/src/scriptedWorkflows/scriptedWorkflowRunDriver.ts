import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import { Schema } from "effect";
import {
  ProjectId,
  type AutomationRun,
  decodeThreadId,
  decodeEventActor,
  decodeUtcTimestamp,
  type EventActor,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  MAX_SCRIPTED_WORKFLOW_HOLD_DETAIL_BYTES,
  MAX_SCRIPTED_WORKFLOW_KEY_BYTES,
  MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES,
  MAX_SCRIPTED_WORKFLOW_OUTPUT_ERRORS_BYTES,
  MAX_SCRIPTED_WORKFLOW_RELEASED_TURNS,
  MAX_SCRIPTED_WORKFLOW_REPLY_BYTES,
  MAX_SCRIPTED_WORKFLOW_REQUEST_BYTES,
  MAX_SCRIPTED_WORKFLOW_TAGS,
  MAX_SCRIPTED_WORKFLOW_TAG_BYTES,
  MAX_SCRIPTED_WORKFLOW_TITLE_BYTES,
  MAX_SCRIPTED_WORKFLOW_URL_BYTES,
  MAX_SCRIPTED_WORKFLOW_VALUE_BYTES,
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RELEASED_TURN_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
  ScriptedWorkflowRunId,
  decodeScriptedWorkflowAgentRequest,
  scriptedWorkflowJsonBytes,
  type ScriptedWorkflowAgentRequest,
  type ScriptedWorkflowApprovalSnapshot,
  type ScriptedWorkflowBy,
  type ScriptedWorkflowCall,
  type ScriptedWorkflowCommandProgress,
  type ScriptedWorkflowHostMessage,
  type ScriptedWorkflowLaunchIdentity,
  type ScriptedWorkflowLaunchReceipt,
  type ScriptedWorkflowPauseReason,
  type ScriptedWorkflowPrincipal,
  type ScriptedWorkflowPullRequestWaitRequest,
  type ScriptedWorkflowRefusalReason,
  type ScriptedWorkflowReleasedTurn,
  type ScriptedWorkflowRunEnded,
  type ScriptedWorkflowRunFailure,
  type ScriptedWorkflowRunFailureKind,
  type ScriptedWorkflowStepSettled,
  type ScriptedWorkflowTryOutcome,
  type ScriptedWorkflowTriggerOrigin,
  type ScriptedWorkflowWaitBaseline,
} from "@octant/contracts/scripted-workflows";
import {
  SCRIPTED_WORKFLOW_REFUSAL_ACTIONS,
  SCRIPTED_WORKFLOW_RETRY_DELAY_MS,
  answerScriptedWorkflowCall,
  canonicalizeScriptedWorkflowJson,
  checkScriptedWorkflowNewCall,
  classifyScriptedWorkflowClaim,
  consumedScriptedWorkflowSlots,
  hasScriptedWorkflowDeadlinePassed,
  isScriptedWorkflowContinuationPause,
  isScriptedWorkflowDrainObligation,
  isScriptedWorkflowRefIssued,
  judgeScriptedWorkflowFinish,
  judgeScriptedWorkflowIdle,
  judgeScriptedWorkflowThreadWait,
  lastScriptedWorkflowTurn,
  openScriptedWorkflowStep,
  readScriptedWorkflowDuration,
  scriptedWorkflowCommandsAdmitted,
  scriptedWorkflowLimitOfPause,
  scriptedWorkflowRecordedResult,
  scriptedWorkflowRefusalReason,
  scriptedWorkflowRunStatus,
  scriptedWorkflowThreadRefsIn,
  scriptedWorkflowTurnEndOutcome,
  readScriptedWorkflowThreadRef,
  settleScriptedWorkflowAgentStep,
  type ScriptedWorkflowButton,
  type ScriptedWorkflowFoldedAttempt,
  type ScriptedWorkflowFoldedClaim,
  type ScriptedWorkflowFoldedRun,
  type ScriptedWorkflowFoldedStep,
  type ScriptedWorkflowOverlay,
  type ScriptedWorkflowReceiverAnswer,
  type ScriptedWorkflowReceiverTurnEnd,
  type ScriptedWorkflowRefusalAction,
  type ScriptedWorkflowRunStatus,
  type ScriptedWorkflowThreadWaitFacts,
} from "@octant/domain/scripted-workflow-policy";
import type {
  ScriptedWorkflowCommandInput,
  ScriptedWorkflowCommandPort,
} from "./scriptedWorkflowCommandTypes";
import {
  readScriptedWorkflowCommand,
  scriptedWorkflowCommandConfirmation,
} from "./scriptedWorkflowCommandRequest";
import type { ForgePullRequestSwitchObservation } from "../checkout/forgePullRequestPorts";
import type { ScriptedWorkflowPullRequestPort } from "../checkout/workflowPullRequestObservation";
import {
  evaluateScriptedWorkflowPullRequestObservation,
  settleScriptedWorkflowPullRequestWait,
} from "./scriptedWorkflowPullRequestWait";
import { deterministicUuid } from "../deterministicUuid";
import { ConcurrencyConflict, DuplicateEventIdentity } from "../persistence/journalErrors";
import { eventActorForPrincipal } from "../principalEventActor";
import {
  scriptedWorkflowAttemptThreadId,
  scriptedWorkflowNewThreadId,
  scriptedWorkflowReceiptId,
  scriptedWorkflowThreadLinkId,
  SCRIPTED_WORKFLOW_SYSTEM_ACTOR,
  type ScriptedWorkflowEventStore,
  type ScriptedWorkflowRunEventDraft,
} from "./scriptedWorkflowEventStore";
import type {
  ScriptedWorkflowClaimRef,
  ScriptedWorkflowErasureScope,
  ScriptedWorkflowFenceAnswer,
  ScriptedWorkflowOwnership,
  ScriptedWorkflowPolicy,
} from "./scriptedWorkflowOwnership";
import type { ScriptedWorkflowOutsideContent } from "./scriptedWorkflowOutsideContent";
import {
  planScriptedWorkflowChild,
  readScriptedWorkflowStartRequest,
  scriptedWorkflowChildFileRefusal,
  scriptedWorkflowChildRefusalReason,
  scriptedWorkflowChildRunId,
  type ScriptedWorkflowChildApprovalAnswer,
  type ScriptedWorkflowChildApprovalRequest,
  type ScriptedWorkflowChildFileRead,
  type ScriptedWorkflowChildRefusal,
} from "./scriptedWorkflowChildRun";
import {
  isValidScriptedWorkflowAnswer,
  normalizeScriptedWorkflowAsk,
  normalizeScriptedWorkflowWait,
  openScriptedWorkflowQuestion,
  openScriptedWorkflowSignalWait,
  openScriptedWorkflowWait,
  readScriptedWorkflowWaitRequest,
  type ScriptedWorkflowOpenWait,
} from "./scriptedWorkflowWait";
import { bindScriptedWorkflowReplayActions } from "./scriptedWorkflowCommandDeclaration";
import {
  fitRedactedText,
  redactScriptedWorkflowText,
  redactScriptedWorkflowValue,
  scriptedWorkflowJsonHoldsSecret,
  scriptedWorkflowTextHoldsSecret,
} from "./scriptedWorkflowRedaction";

// ---------------------------------------------------------------------------
// Ports

export interface ScriptedWorkflowLaunchClaim extends ScriptedWorkflowClaimRef {
  readonly identity: ScriptedWorkflowLaunchIdentity;
}

export type ScriptedWorkflowPrepareThreadAnswer =
  | { readonly status: "ready" }
  | {
      readonly status: "refused";
      readonly answer: ScriptedWorkflowReceiverAnswer;
      readonly message?: string;
    }
  /** The fence refused the creation; `recorded` says whether `launch-refused` was journaled. */
  | { readonly status: "fenced"; readonly recorded: boolean }
  /** A failed creation left these folders behind; the run pauses as `checkout-pending`. */
  | { readonly status: "checkout-pending"; readonly folders: ReadonlyArray<string> }
  /** A record the creation needed could not be read; nothing is recorded and the claim is looked at again later. */
  | { readonly status: "read-failed"; readonly file?: string };

/**
 * What recovering a new thread's unfinished creation found, by the thread id:
 * the thread exists (`bound`), nothing unfinished is left (`clear`), folders
 * are still there (`pending`), or a record could not be read. Of a `pending`
 * answer's folders, `kept` are those Octant keeps because they may hold work:
 * only the person can remove them. The rest could not be removed yet, and
 * asking again tries again.
 */
export type ScriptedWorkflowCreationRecovery =
  | { readonly status: "bound" }
  | { readonly status: "clear" }
  | {
      readonly status: "pending";
      readonly folders: ReadonlyArray<string>;
      readonly kept: ReadonlyArray<string>;
    }
  | { readonly status: "read-failed"; readonly file?: string };

/** The folders a creation left: all of them, and those of them Octant keeps. */
type ScriptedWorkflowLeftFolders = Readonly<{
  folders: ReadonlyArray<string>;
  kept: ReadonlyArray<string>;
}>;

export type ScriptedWorkflowSendAnswer =
  | { readonly status: "accepted"; readonly acceptedAt: UtcTimestamp }
  | {
      readonly status: "refused";
      readonly answer: ScriptedWorkflowReceiverAnswer;
      readonly message?: string;
    }
  /** The fence refused the send; `recorded` says whether `launch-refused` was journaled. */
  | { readonly status: "fenced"; readonly recorded: boolean };

/** A host-internal, read-only lookup of a claim's turn. It never sends again. */
export type ScriptedWorkflowLookupAnswer =
  | {
      readonly status: "found";
      readonly acceptedAt: UtcTimestamp;
      readonly end?: ScriptedWorkflowReceiverTurnEnd;
      readonly reply?: { readonly text: string; readonly truncated: boolean };
      readonly outputErrors?: string;
      readonly holdDetail?: string;
    }
  /** The receiver holds the claim's request id with another turn, or another prompt. */
  | { readonly status: "conflict"; readonly message: string }
  /** A complete read found no turn; `refusal` when the receiver journaled one. */
  | {
      readonly status: "absent";
      readonly refusal?: {
        readonly answer: ScriptedWorkflowReceiverAnswer;
        readonly message?: string;
      };
    }
  | { readonly status: "thread-missing"; readonly known: boolean; readonly purged: boolean }
  | { readonly status: "read-failed" };

export interface ScriptedWorkflowAgentLaunchPort {
  /** Creates the step's thread with its derived id, or adopts one an earlier claim created. */
  readonly prepareThread: (input: {
    readonly claim: ScriptedWorkflowLaunchClaim;
    readonly threadId: string;
    readonly continued: boolean;
    readonly projectId: string;
    readonly request: ScriptedWorkflowAgentRequest;
    readonly run: ScriptedWorkflowFoldedRun;
    /** The synchronous fence, called by a receiver that creates a new thread, before and at its creation. */
    readonly fence: (phase: "creation") => ScriptedWorkflowFenceAnswer;
    /** Aborted once the run's cancel is being finished, and when the host stops. */
    readonly signal: AbortSignal;
  }) => Promise<ScriptedWorkflowPrepareThreadAnswer>;
  /** Holds the thread's output expectation for this claim; `busy` when another writer holds it. */
  readonly hold: (claim: ScriptedWorkflowLaunchClaim) => "held" | "busy";
  readonly release: (claim: ScriptedWorkflowLaunchClaim) => void;
  readonly send: (input: {
    readonly claim: ScriptedWorkflowLaunchClaim;
    readonly threadId: string;
    readonly request: ScriptedWorkflowAgentRequest;
    readonly run: ScriptedWorkflowFoldedRun;
    /** The synchronous fence, called by the receiver at admission and again in preparation. */
    readonly fence: (phase: "admission" | "preparation") => ScriptedWorkflowFenceAnswer;
  }) => Promise<ScriptedWorkflowSendAnswer>;
  readonly lookup: (claim: ScriptedWorkflowLaunchClaim) => Promise<ScriptedWorkflowLookupAnswer>;
  /** Interrupts the claim's own turn by identity; other turns on the thread are left alone. */
  readonly interrupt: (claim: ScriptedWorkflowLaunchClaim) => Promise<void>;
  /** The thread runs no turn now. */
  readonly threadIdle: (threadId: string) => boolean;
  /** The thread exists on the receiver now. */
  readonly threadExists?: (threadId: string) => boolean;
  /**
   * Whether the Project's steps run as Work or Code, read inside the claim's
   * transaction, so it is synchronous. Absent or undefined, a step is Work.
   */
  readonly modeOf?: (projectId: string) => FolderBoundRoute | undefined;
  /**
   * Rolls back a new checkout thread's creation that crashed or failed partway,
   * by the thread id, before the step creates that thread again. Never called
   * under an erasure barrier.
   */
  readonly recoverCreation?: (threadId: string) => Promise<ScriptedWorkflowCreationRecovery>;
  /**
   * A purge erased the thread: its purge is recorded and the thread is gone.
   * Only then is `thread-purged` an outcome, so it commits with the erasure.
   */
  readonly threadPurged?: (threadId: string) => boolean;
  /**
   * What a thread wait reads of the thread now: whether it is Done and when,
   * its newest completed turn, or that it is archived, moved, deleted or
   * erased. A read, made again at every look at the wait.
   */
  readonly readThreadWait: (input: {
    readonly threadId: string;
    readonly projectId: string;
  }) => ScriptedWorkflowThreadWaitFacts;
}

/** Starts and stops a run's worker process (`ScriptedWorkflowActivations`, or a test's stand-in). */
export interface ScriptedWorkflowActivationPort {
  readonly start: (runId: string, activationId: string) => void;
  readonly stop: (runId: string, activationId: string) => void;
  /** The activation's worker is still running or starting; absent, a stopped worker counts as exited. */
  readonly running?: (activationId: string) => boolean;
}

export interface ScriptedWorkflowRunDriverOptions {
  readonly commands?: ScriptedWorkflowCommandPort;
  readonly store: ScriptedWorkflowEventStore;
  readonly ownership: ScriptedWorkflowOwnership;
  readonly policy: ScriptedWorkflowPolicy;
  readonly pullRequests?: ScriptedWorkflowPullRequestPort;
  readonly launch: ScriptedWorkflowAgentLaunchPort;
  readonly activations: ScriptedWorkflowActivationPort;
  readonly uuid: () => string;
  /**
   * The step threads' outside-content marks, read where a value enters the run:
   * at output acceptance, at an agent step's settlement, at a signal and at an
   * agent's start. Required, so a host cannot leave marks unread by omission.
   */
  readonly outsideContent: Pick<ScriptedWorkflowOutsideContent, "threadMarked" | "clearedSince">;
  /** The person's authority over a run's Project, checked again on every repeat. */
  readonly authorizes?: (principal: ScriptedWorkflowPrincipal, projectId: string) => boolean;
  /**
   * The approval a Reauthorize records: the run's own revision, reviewed
   * against the facts as they are at this moment. It is called in the
   * synchronous section that journals, so its answer cannot go stale.
   */
  readonly approval?: (
    run: ScriptedWorkflowFoldedRun,
    request: { readonly principal: ScriptedWorkflowPrincipal; readonly factsDigest: string },
  ) => ScriptedWorkflowApprovalAnswer | undefined;
  /**
   * The approval a child below its reviewed level runs under, read from the
   * facts at that level in the synchronous section that claims the child.
   * Absent, such a child is refused: nothing can approve it.
   */
  readonly childApproval?: (
    request: ScriptedWorkflowChildApprovalRequest,
  ) => ScriptedWorkflowChildApprovalAnswer;
  /**
   * A workflow's file as it is on disk now, read before each new child. Absent,
   * a start has no file to compare with the reviewed digest.
   */
  readonly childFile?: (
    projectId: string,
    workflow: string,
  ) => Promise<ScriptedWorkflowChildFileRead>;
  /** How long a purge waits for runs to go quiet before it stops; 10 seconds. */
  readonly quiesceTimeoutMs?: number;
  /**
   * Told after every recovery where the run now waits, so the host can arm the
   * timer a `wakeAt` asks for. The driver keeps no timer of its own.
   */
  readonly recovered?: (runId: string, recovery: ScriptedWorkflowRecovery) => void;
}

/**
 * What a Reauthorize may be approved with, or why no approval can hold. A
 * facts-changed refusal carries the facts now so the sheet shows the new diff.
 */
export type ScriptedWorkflowApprovalAnswer =
  | {
      readonly status: "approved";
      readonly snapshot: ScriptedWorkflowApprovalSnapshot;
      readonly factsDigest: string;
      readonly approvalDigest: string;
    }
  | {
      readonly status: "refused";
      readonly reason: ScriptedWorkflowReauthorizeRefusal;
      readonly facts?: Readonly<Record<string, unknown>>;
      readonly factsDigest?: string;
    };

/** `facts-changed` is the reviewed digest no longer holding; the rest are facts no approval can hold. */
export type ScriptedWorkflowReauthorizeRefusal =
  | "facts-changed"
  | "project-inactive"
  | "above-project-limit"
  | "provider-disabled"
  | "model-unavailable"
  | "provider-refuses-unattended"
  | "unsupported-platform";

/** The purge waited its bound and a run still had a turn, a send or a worker going. */
export class ScriptedWorkflowStillStopping extends Error {
  constructor() {
    super("A workflow run is still stopping. Try again in a moment.");
    this.name = "ScriptedWorkflowStillStopping";
  }
}

/** A purge's hold on a scope: released once its erasure is done or the purge stopped. */
export interface ScriptedWorkflowErasure {
  readonly end: () => void;
}

const QUIESCE_TIMEOUT_MS = 10_000;
/** How long a cancel waits for its one creation recovery before it ends the run anyway. */
const CANCEL_RECOVERY_TIMEOUT_MS = 10_000;
const QUIESCE_POLL_MS = 25;

// ---------------------------------------------------------------------------
// Results

export interface ScriptedWorkflowRecovery {
  readonly status: ScriptedWorkflowRunStatus | "missing";
  readonly overlay: ScriptedWorkflowOverlay;
  /** What the run waits on: `send`, `evidence`, `turn`, `timer`, `activation`, `admission`, `thread`, `answer`, `signal`, `child`. */
  readonly waiting: ReadonlyArray<string>;
  readonly wakeAt?: string;
}

export type ScriptedWorkflowCommand =
  | {
      readonly kind: "continue" | "continue-at-reset" | "retry" | "run-again";
      readonly runId: string;
      readonly commandId: string;
      readonly principal: ScriptedWorkflowPrincipal;
      readonly pausedAt: number;
    }
  | {
      readonly kind: "reauthorize";
      readonly runId: string;
      readonly commandId: string;
      readonly principal: ScriptedWorkflowPrincipal;
      /** For an `authority-changed` pause; absent when it lifts a revocation. */
      readonly pausedAt?: number;
      /** The run's own revision, as the sheet showed it. */
      readonly revisionId: string;
      /** The digest of the facts the sheet showed. */
      readonly factsDigest: string;
    }
  | {
      readonly kind: "cancel";
      readonly runId: string;
      readonly commandId: string;
      readonly principal: ScriptedWorkflowPrincipal;
      readonly reason?: string;
    }
  | {
      /** A question's answer: the exact question and attempt, and a choice it offers. */
      readonly kind: "answer";
      readonly commandConfirmation?: true;
      readonly runId: string;
      readonly commandId: string;
      readonly principal: ScriptedWorkflowPrincipal;
      readonly requestId: string;
      readonly attempt: number;
      readonly choice: string;
      readonly reason?: string;
    }
  | {
      /** Settles a question unanswered; the script reads null, as for a timeout. */
      readonly kind: "withdraw";
      readonly runId: string;
      readonly commandId: string;
      readonly principal: ScriptedWorkflowPrincipal;
      readonly requestId: string;
      readonly attempt: number;
    };

export type ScriptedWorkflowCommandOutcome =
  | {
      readonly status: "done";
      readonly repeated: boolean;
      readonly outcome: {
        readonly aggregateType: string;
        readonly aggregateId: string;
        readonly aggregateVersion: number;
      };
    }
  | {
      readonly status: "refused";
      readonly reason:
        | "not-found"
        | "unauthorized"
        | "invalid-command-id"
        | "secret-in-control-value"
        | "command-id-reused"
        | "pause-changed"
        | "not-admitted"
        | "not-open"
        | "invalid-answer"
        | "wrong-revision"
        | ScriptedWorkflowReauthorizeRefusal
        | "ended"
        | "conflict";
      /** `facts-changed`: the facts now and their digest. */
      readonly facts?: Readonly<Record<string, unknown>>;
      readonly factsDigest?: string;
    };

/**
 * A signal for one wait of one run. `principal` is the person, or the agent of
 * the run's own thread (the service checked it): `{ kind: "agent" }`.
 */
export interface ScriptedWorkflowSignalCommand {
  readonly runId: string;
  readonly waitId: string;
  /** The signal's only receipt key, scoped to its run. */
  readonly signalId: string;
  readonly value: unknown;
  readonly principal: ScriptedWorkflowPrincipal | ScriptedWorkflowBy;
  /**
   * The agent thread that signals, which the service checked owns the run.
   * Host-only: the principal never names a thread. Its outside-content mark
   * marks the run with the signal.
   */
  readonly callerThreadId?: string;
}

export type ScriptedWorkflowSignalOutcome =
  | Extract<ScriptedWorkflowCommandOutcome, { readonly status: "done" }>
  | {
      readonly status: "refused";
      readonly reason:
        | "not-found"
        | "unauthorized"
        | "invalid-signal-id"
        | "secret-in-control-value"
        | "secret-in-key"
        | "invalid-value"
        | "value-too-large"
        | "signal-id-reused"
        | "wait-not-open"
        | "conflict";
    };

export interface ScriptedWorkflowStartRequest {
  readonly definitionId: string;
  readonly input: unknown;
  readonly origin: "person" | "agent";
  readonly principal?: ScriptedWorkflowPrincipal;
  readonly commandId?: string;
  readonly key?: string;
  readonly ownerThreadId?: string;
  /** The revision the caller meant to start; another current revision refuses as `revision-changed`. */
  readonly expectedRevisionId?: string;
}

export type ScriptedWorkflowStartOutcome =
  | { readonly status: "started"; readonly runId: string; readonly repeated: boolean }
  | {
      readonly status: "refused";
      readonly reason:
        | "not-enabled"
        | "revision-changed"
        | "invalid-input"
        | "value-too-large"
        | "secret-in-key"
        | "secret-in-control-value"
        | "command-id-reused"
        | "key-reused"
        | "unauthorized"
        | "erasing"
        | "workflows-off";
    };

/** What the host answers a worker message with; `ignored` for a stale activation or an old idle. */
export type ScriptedWorkflowActivationAnswer =
  | ScriptedWorkflowHostMessage
  | { readonly type: "ignored" };

// ---------------------------------------------------------------------------

interface ActivationState {
  readonly id: string;
  nextSeq: number;
  answers: number;
  pendingNew?: { readonly call: ScriptedWorkflowCall };
  openHostCall?: number;
  pendingCallback?: { readonly seq: number; readonly attempt: number };
}

type Observation = "appended" | "nothing" | { readonly wait: string; readonly wakeAt?: string };

const DEFAULT_AGENT_TIMEOUT_MS = 2 * 60 * 60 * 1_000;
const DEFAULT_CORRECTIONS = 2;
const RECOVERY_PASSES = 64;

const toRunId = Schema.decodeUnknownSync(ScriptedWorkflowRunId);
const toProjectId = Schema.decodeUnknownSync(ProjectId);

const claimKey = (c: ScriptedWorkflowClaimRef) =>
  `${c.runId}:${c.seq}:${c.attempt}:${c.slot}:${c.claim}`;

function launchClaim(
  runId: string,
  claim: ScriptedWorkflowFoldedClaim,
): ScriptedWorkflowLaunchClaim {
  return {
    runId,
    seq: claim.seq,
    attempt: claim.attempt,
    slot: claim.slot,
    claim: claim.claim,
    identity: claim.identity,
  };
}

function claimFields(claim: ScriptedWorkflowClaimRef) {
  return { seq: claim.seq, attempt: claim.attempt, slot: claim.slot, claim: claim.claim };
}

function receiptOf(identity: ScriptedWorkflowLaunchIdentity): ScriptedWorkflowLaunchReceipt {
  switch (identity.mode) {
    case THREAD_ROUTE.folder:
      return { mode: THREAD_ROUTE.folder, turnId: identity.turnId };
    case THREAD_ROUTE.checkout:
      return {
        mode: THREAD_ROUTE.checkout,
        operationId: identity.operationId,
        requestedSessionId: identity.sessionId,
      };
    case "child":
      return { mode: "child", childRunId: identity.childRunId };
  }
}

/** The run an agent's start key names, so a repeat finds it without asking again. */
export function scriptedWorkflowAgentRunId(
  ownerThreadId: string,
  definitionId: string,
  key: string,
): string {
  return deterministicUuid(`scripted-workflow-run:agent:${ownerThreadId}:${definitionId}:${key}`);
}

export function scriptedWorkflowDigest(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

function addMs(at: string, ms: number): UtcTimestamp {
  return new Date(Date.parse(at) + ms).toISOString() as UtcTimestamp;
}

export function principalActor(principal: ScriptedWorkflowPrincipal): EventActor {
  if (principal.kind === "remote-device") {
    return decodeEventActor({
      kind: "remote-device",
      actorId: principal.deviceId,
      deviceId: principal.deviceId,
    });
  }
  return eventActorForPrincipal(undefined);
}

/**
 * Drives runs from their journaled state. One decision per run at a time,
 * through a queue per run, and every append names the version it read, so a
 * writer that lost a race reads the run again and never replays the effect
 * that lost. Recovery folds the run's committed events and acts on that
 * state alone, so a crash at any point leads back into the same table.
 *
 * The host constructs one driver per host; it starts nothing while Workflows
 * is off (the policy's switch), and `recover` stops what a switch-off left.
 */
export class ScriptedWorkflowRunDriver {
  readonly #store: ScriptedWorkflowEventStore;
  readonly #ownership: ScriptedWorkflowOwnership;
  readonly #policy: ScriptedWorkflowPolicy;
  readonly #commands: ScriptedWorkflowCommandPort | undefined;
  readonly #activeCommands = new Map<
    string,
    { readonly controller: AbortController; readonly threadId?: string }
  >();
  readonly #launch: ScriptedWorkflowAgentLaunchPort;
  readonly #activations: ScriptedWorkflowActivationPort;
  readonly #uuid: () => string;
  readonly #outsideContent: ScriptedWorkflowRunDriverOptions["outsideContent"];
  readonly #authorizes: (principal: ScriptedWorkflowPrincipal, projectId: string) => boolean;
  readonly #approval: ScriptedWorkflowRunDriverOptions["approval"];
  readonly #childApproval: ScriptedWorkflowRunDriverOptions["childApproval"];
  readonly #childFile: ScriptedWorkflowRunDriverOptions["childFile"];
  readonly #queues = new Map<string, Promise<unknown>>();
  readonly #inFlight = new Map<string, Promise<void>>();
  /** The abort of each claim's thread preparation while it is in flight, by claim key. */
  readonly #creationAborts = new Map<string, AbortController>();
  /** When each turn was last asked to stop; a restart forgets it, so the request goes out again. */
  readonly #interruptedAt = new Map<string, number>();
  /**
   * Claims whose thread preparation could not read a record, by claim key,
   * with when to look again. Nothing is journaled for them; a restart forgets
   * it, and the claim is then looked up as usual.
   */
  readonly #creationReadWaits = new Map<string, string>();
  /** Runs whose cancel asked for creation recovery once, with the folders still left. */
  readonly #cancelRecoveries = new Map<string, ScriptedWorkflowLeftFolders>();
  readonly #background = new Set<Promise<unknown>>();
  readonly #activation = new Map<string, ActivationState>();
  /** Workers asked to stop, by run, until each has exited: a purge waits for them. */
  readonly #stopping = new Map<string, Set<string>>();
  /** The thread each run's open thread wait watches, so Work's events on it can wake the run. */
  readonly #threadWaits = new Map<string, string>();
  readonly #pullRequests: ScriptedWorkflowPullRequestPort | undefined;
  readonly #pullRequestWaits = new Map<string, string>();
  readonly #quiesceTimeoutMs: number;
  readonly #recovered: ScriptedWorkflowRunDriverOptions["recovered"];
  #admission: Promise<unknown> = Promise.resolve();
  #closed = false;

  constructor(options: ScriptedWorkflowRunDriverOptions) {
    this.#store = options.store;
    this.#ownership = options.ownership;
    this.#policy = options.policy;
    this.#commands = options.commands;
    this.#launch = options.launch;
    this.#pullRequests = options.pullRequests;
    this.#activations = options.activations;
    this.#uuid = options.uuid;
    this.#outsideContent = options.outsideContent;
    this.#authorizes = options.authorizes ?? (() => true);
    this.#approval = options.approval;
    this.#childApproval = options.childApproval;
    this.#childFile = options.childFile;
    this.#quiesceTimeoutMs = options.quiesceTimeoutMs ?? QUIESCE_TIMEOUT_MS;
    this.#recovered = options.recovered;
  }

  /**
   * The host is stopping: a recovery already under way, a timer or a Work-turn
   * wake does nothing further, so no worker starts and no turn is sent that
   * nothing would stop. The journal keeps every run's state for the next host.
   */
  close(): void {
    this.#closed = true;
    for (const { controller } of this.#activeCommands.values()) controller.abort();
    for (const runId of this.#pullRequestWaits.keys()) this.#releasePullRequestWait(runId);
    for (const controller of this.#creationAborts.values()) controller.abort();
  }

  /** Resolves once no decision, send or wake-up of this driver is pending. */
  async idle(): Promise<void> {
    for (let round = 0; round < 1_000; round += 1) {
      await this.#admission;
      const pending = [...this.#queues.values(), ...this.#inFlight.values(), ...this.#background];
      if (pending.length === 0) return;
      await Promise.allSettled(pending);
    }
  }

  /**
   * Revoked when the run's epoch, or an ancestor's, is older than its
   * definition's or the definition is gone; Suspended while Workflows is off.
   * A disabled definition's run that was reauthorized holds the current epoch
   * and is not Revoked, and its children go with it.
   */
  overlay(run: ScriptedWorkflowFoldedRun): ScriptedWorkflowOverlay {
    if (this.#ownership.revoked(run)) return "revoked";
    return this.#policy.switchedOn() ? "none" : "suspended";
  }

  /**
   * The buttons the run admits now, by the rule the command path enforces, so
   * a page never decides what a button does.
   */
  admits(run: ScriptedWorkflowFoldedRun): ReadonlyArray<ScriptedWorkflowButton> {
    return scriptedWorkflowCommandsAdmitted(run, this.overlay(run), this.#commandContext(run));
  }

  /** A read: it changes nothing and has no recovery effect. */
  read(runId: string): ScriptedWorkflowFoldedRun | undefined {
    return this.#store.readRun(runId);
  }

  /** The runs whose open thread wait watches this thread, as the last recovery of each saw it. */
  runsWaitingOnThread(threadId: string): ReadonlyArray<string> {
    return [...this.#threadWaits].flatMap(([runId, watched]) =>
      watched === threadId ? [runId] : [],
    );
  }

  // -------------------------------------------------------------------------
  // Starting and admission

  startRun(input: ScriptedWorkflowStartRequest): ScriptedWorkflowStartOutcome {
    return this.#startRun(input, 0);
  }

  #startRun(input: ScriptedWorkflowStartRequest, pass: number): ScriptedWorkflowStartOutcome {
    const definition = this.#store.projection.definition(input.definitionId);
    const enabled = definition?.enabled;
    // A disabled definition keeps its enabled record, so a repeat of a start
    // made before the Disable can still find its run below.
    if (definition === undefined || enabled === undefined) {
      return { status: "refused", reason: "not-enabled" };
    }
    const projectId = String(enabled.projectId);
    if (input.principal !== undefined && !this.#authorizes(input.principal, projectId)) {
      return { status: "refused", reason: "unauthorized" };
    }
    const canonical = canonicalizeScriptedWorkflowJson(input.input);
    if (canonical.status !== "canonical") return { status: "refused", reason: "invalid-input" };
    const redactedInput = redactScriptedWorkflowValue(input.input);
    if (redactedInput.status === "refused") return { status: "refused", reason: "secret-in-key" };
    if (scriptedWorkflowJsonBytes(redactedInput.value) > MAX_SCRIPTED_WORKFLOW_VALUE_BYTES) {
      return { status: "refused", reason: "value-too-large" };
    }
    const id = input.origin === "person" ? input.commandId : input.key;
    if (id === undefined || id.length === 0 || utf8Bytes(id) > MAX_SCRIPTED_WORKFLOW_KEY_BYTES) {
      return { status: "refused", reason: "invalid-input" };
    }
    if (input.ownerThreadId !== undefined && !UUID_PATTERN.test(input.ownerThreadId)) {
      return { status: "refused", reason: "invalid-input" };
    }
    // Before the run's and the receipt's ids are derived from it.
    if (scriptedWorkflowTextHoldsSecret(id)) {
      return { status: "refused", reason: "secret-in-control-value" };
    }
    // A purge of this Project or of the owner thread is under way: a run
    // started now would be created underneath its erasure.
    if (this.#ownership.refusesStart(String(enabled.projectId), input.ownerThreadId)) {
      return { status: "refused", reason: "erasing" };
    }
    const runId =
      input.origin === "person"
        ? deterministicUuid(`scripted-workflow-run:person:${projectId}:${input.definitionId}:${id}`)
        : scriptedWorkflowAgentRunId(input.ownerThreadId ?? "", input.definitionId, id);
    // Digests are of what was asked, not of what the journal keeps after
    // redaction: a repeat sends the same input, and two inputs that differ only
    // in a redacted secret are still two requests.
    const requestDigest = scriptedWorkflowDigest(canonical.text);
    const principal = input.principal ?? { kind: "local-user" as const };
    const receiptId = scriptedWorkflowReceiptId("command", id);
    const valueDigest = scriptedWorkflowDigest(`start:${input.definitionId}:${canonical.text}`);
    const existing = this.#store.readRun(runId);
    if (existing !== undefined) {
      if (input.origin === "agent") {
        return existing.started.requestDigest === requestDigest
          ? { status: "started", runId, repeated: true }
          : { status: "refused", reason: "key-reused" };
      }
      const receipt = this.#store.projection.receipt(receiptId)?.payload;
      if (
        receipt !== undefined &&
        receipt.kind === "start" &&
        isSamePrincipal(receipt.principal, principal) &&
        receipt.valueDigest === valueDigest
      ) {
        return { status: "started", runId, repeated: true };
      }
      return { status: "refused", reason: "command-id-reused" };
    }
    // A repeat answers its first outcome above; only a new run meets the
    // current definition, revision and switch.
    if (!definition.active) return { status: "refused", reason: "not-enabled" };
    if (
      input.expectedRevisionId !== undefined &&
      input.expectedRevisionId !== String(enabled.revisionId)
    ) {
      return { status: "refused", reason: "revision-changed" };
    }
    // The callers read the switch before they await a file read or a person's
    // answer, so it is read again here, with nothing awaited before the append.
    if (!this.#policy.switchedOn()) return { status: "refused", reason: "workflows-off" };
    if (input.origin === "person" && this.#store.projection.receipt(receiptId) !== undefined) {
      return { status: "refused", reason: "command-id-reused" };
    }
    try {
      this.#store.transaction(() => {
        this.#store.appendRun(
          { runId, version: 0 },
          [
            {
              name: "run-started",
              payload: {
                projectId: enabled.projectId,
                definitionId: enabled.definitionId,
                revisionId: enabled.revisionId,
                authorizationEpoch: definition.epoch,
                approvalDigest: enabled.approvalDigest,
                workflow: enabled.name,
                runLevel: enabled.snapshot.level,
                ...(input.ownerThreadId === undefined
                  ? {}
                  : { ownerThreadId: input.ownerThreadId }),
                rootRunId: toRunId(runId),
                ancestors: [enabled.definitionId],
                origin: input.origin,
                ...(input.origin === "agent" ? { by: { kind: "agent" as const }, key: id } : {}),
                // An agent's input comes from its thread; a field, not a record, so
                // the person's start receipt still names version 1.
                ...(input.origin === "agent" &&
                input.ownerThreadId !== undefined &&
                this.#outsideContent.threadMarked(input.ownerThreadId)
                  ? { outsideContent: "start-input" as const }
                  : {}),
                input: redactedInput.value,
                requestDigest,
              },
            },
          ],
          // A person's start names the person; an agent's names no thread.
          input.origin === "person" ? principalActor(principal) : undefined,
        );
        if (input.origin === "person") {
          this.#store.appendReceipt(
            receiptId,
            {
              scope: "command",
              id,
              kind: "start",
              principal,
              target: { kind: "definition", definitionId: enabled.definitionId },
              valueDigest,
              projectId: enabled.projectId,
              runId: toRunId(runId),
              definitionId: enabled.definitionId,
              outcome: {
                aggregateType: SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
                aggregateId: runId,
                aggregateVersion: 1,
              },
            },
            principalActor(principal),
          );
        }
      });
    } catch (error) {
      if (!isRace(error) || pass >= 3) throw error;
      // Another writer started this run, or used this command id, first. Its
      // records are not in this host's projection yet, so retrying without
      // reading them again would repeat the same losing append.
      this.#store.reloadRun(runId);
      this.#store.reload(SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE, receiptId);
      return this.#startRun(input, pass + 1);
    }
    this.#track(this.admitQueued());
    return { status: "started", runId, repeated: false };
  }

  handoffTrigger(input: {
    readonly occurrenceId: string;
    readonly projectId: string;
    readonly definitionId: string;
    readonly revisionId: string;
    readonly input: unknown;
    readonly origin: ScriptedWorkflowTriggerOrigin;
    readonly triggerLabel?: string;
    readonly triggerPullRequest?: string;
    readonly complete: (handoff: NonNullable<AutomationRun["workflowHandoff"]>) => void;
  }): "started" | "workflows-off" | "workflow-not-enabled" | "authority-mismatch" {
    if (!this.#policy.switchedOn()) return "workflows-off";
    const definition = this.#store.projection.definition(input.definitionId);
    const revision = definition?.enabled;
    if (
      definition?.active !== true ||
      revision === undefined ||
      String(revision.revisionId) !== input.revisionId ||
      String(revision.projectId) !== input.projectId
    )
      return "workflow-not-enabled";
    if (this.#ownership.refusesStart(input.projectId, undefined)) return "authority-mismatch";

    const canonical = canonicalizeScriptedWorkflowJson(input.input);
    if (canonical.status !== "canonical") return "authority-mismatch";
    const runId = toRunId(deterministicUuid(`scripted-workflow-run:trigger:${input.occurrenceId}`));
    const at = this.#store.now();
    // The routine's expected version is checked first. No retry joins this
    // transaction: a stale occurrence cannot commit an orphaned workflow.
    this.#store.transaction(() => {
      input.complete({ workflowRunId: runId, startedAt: at });
      this.#store.appendRun({ runId, version: 0 }, [
        {
          name: "run-started",
          payload: {
            projectId: revision.projectId,
            definitionId: revision.definitionId,
            revisionId: revision.revisionId,
            authorizationEpoch: definition.epoch,
            approvalDigest: revision.approvalDigest,
            workflow: revision.name,
            runLevel: revision.snapshot.level,
            rootRunId: runId,
            ancestors: [revision.definitionId],
            origin: "trigger",
            triggerOrigin: input.origin,
            ...(input.origin.trigger === "integration-event" &&
            input.triggerPullRequest !== undefined
              ? { triggerPullRequest: input.triggerPullRequest }
              : {}),
            ...(input.triggerLabel === undefined ? {} : { triggerLabel: input.triggerLabel }),
            ...(input.origin.trigger === "file-arrival" ||
            input.origin.trigger === "integration-event"
              ? { outsideContent: "trigger-input" as const }
              : {}),
            input: input.input,
            requestDigest: scriptedWorkflowDigest(canonical.text),
          },
        },
      ]);
    });
    this.#track(this.admitQueued());
    return "started";
  }

  /**
   * Admits queued root runs host-wide, in the order they started: a run waits
   * while its workflow is at `concurrency` or the host at its active-run limit.
   */
  admitQueued(): Promise<void> {
    const next = this.#admission.then(() => this.#admitQueuedNow());
    this.#admission = next.catch(() => undefined);
    return next;
  }

  #admitQueuedNow(): void {
    const runs = this.#store.projection
      .runIds()
      .map((runId) => this.#store.readRun(runId))
      .filter(
        (run): run is ScriptedWorkflowFoldedRun =>
          run !== undefined && run.started.parentRunId === undefined,
      );
    const active = runs.filter((run) => run.admitted && run.ended === undefined);
    let hostActive = active.length;
    const perWorkflow = new Map<string, number>();
    for (const run of active) {
      const key = String(run.started.definitionId);
      perWorkflow.set(key, (perWorkflow.get(key) ?? 0) + 1);
    }
    for (const run of runs) {
      if (run.admitted || run.ended !== undefined) continue;
      if (run.cancel !== undefined) {
        this.#wake(run.runId);
        continue;
      }
      if (run.conflict !== undefined) continue;
      if (hostActive >= this.#policy.limits().activeRuns) return;
      const key = String(run.started.definitionId);
      if ((perWorkflow.get(key) ?? 0) >= this.#policy.concurrency(key)) continue;
      if (this.overlay(run) !== "none") continue;
      if (
        this.#appendFresh(run.runId, (fresh) =>
          fresh.admitted ? undefined : [{ name: "run-admitted", payload: {} }],
        ) === undefined
      ) {
        continue;
      }
      hostActive += 1;
      perWorkflow.set(key, (perWorkflow.get(key) ?? 0) + 1);
      this.#wake(run.runId);
    }
  }

  // -------------------------------------------------------------------------
  // Recovery

  /** Host start: hold every drain obligation's expectation again, then recover every run. */
  async recoverAll(): Promise<void> {
    for (const runId of this.#store.projection.runIds()) {
      const run = this.#store.readRun(runId);
      if (run === undefined) continue;
      for (const claim of allClaims(run)) {
        if (isScriptedWorkflowDrainObligation(claim) || holdsWhileUncertain(run, claim)) {
          this.#launch.hold(launchClaim(runId, claim));
        }
      }
    }
    for (const runId of this.#store.projection.runIds()) await this.recover(runId);
    await this.admitQueued();
  }

  /** Acts on the run's folded state until nothing more can happen now. */
  recover(runId: string): Promise<ScriptedWorkflowRecovery> {
    const recovery = this.#enqueue<ScriptedWorkflowRecovery>(runId, async () => {
      for (let pass = 0; pass < RECOVERY_PASSES; pass += 1) {
        if (this.#closed) return this.#standingRecovery(runId);
        const outcome = await this.#recoverOnce(runId);
        if (outcome !== "again") return outcome;
      }
      // Still changing after every pass: report where it stands and look again later.
      const run = this.#store.readRun(runId);
      if (run === undefined) return { status: "missing", overlay: "none", waiting: [] };
      return {
        status: scriptedWorkflowRunStatus(run),
        overlay: this.overlay(run),
        waiting: ["timer"],
        wakeAt: addMs(this.#store.now(), SCRIPTED_WORKFLOW_RETRY_DELAY_MS),
      };
    });
    const notify = this.#recovered;
    if (notify === undefined) return recovery;
    return recovery.then((outcome) => {
      try {
        notify(runId, outcome);
      } catch {
        // A host's timer failing never changes what the run decided.
      }
      return outcome;
    });
  }

  // -------------------------------------------------------------------------
  // Purge

  /**
   * Makes a scope quiet before a purge erases it, and holds it quiet until
   * the purge ends the returned erasure. A thread scope is the thread's own
   * run trees, and every other run's attempt on that thread; a Project scope
   * is every run of the Project. Runs in scope are cancelled (cause
   * `erasure`, one transaction, the durable part), their turns interrupted
   * and drained, their workers stopped, and then each surviving step thread
   * they claimed turns on is given a released-turn record, before anything
   * is removed. Another run's attempt on a purged thread is interrupted and
   * held; it settles `thread-purged` once the erasure is done. Past the
   * bound the barrier lifts and the purge stops with nothing erased.
   */
  async quiesce(scope: ScriptedWorkflowErasureScope): Promise<ScriptedWorkflowErasure> {
    const release = this.#ownership.raiseBarrier(scope);
    const deadline = Date.now() + this.#quiesceTimeoutMs;
    const inScope = this.#store.projection
      .runIds()
      .filter((runId) => this.#inErasureScope(runId, scope));
    const onThread =
      scope.kind === "thread"
        ? this.#store.projection
            .runIds()
            .filter(
              (runId) =>
                !inScope.includes(runId) && this.#claimsOnThread(runId, scope.threadId).length > 0,
            )
        : [];
    const end = () => {
      release();
      for (const runId of onThread) this.#wake(runId);
      // A thread wait on the erased thread now reads it as purged.
      if (scope.kind === "thread") {
        for (const runId of this.runsWaitingOnThread(scope.threadId)) this.#wake(runId);
      }
    };
    try {
      this.#cancelForErasure(inScope);
      if (scope.kind === "thread") {
        for (const runId of onThread) {
          const active = this.#activeCommands.get(runId);
          if (active?.threadId === scope.threadId) active.controller.abort();
        }
      }
      for (;;) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new ScriptedWorkflowStillStopping();
        await within(
          Promise.all([...inScope, ...onThread].map((runId) => this.recover(runId))),
          remaining,
        );
        const quiet =
          inScope.every((runId) => this.#quietForErasure(runId)) &&
          (scope.kind !== "thread" ||
            onThread.every((runId) => this.#threadQuiet(runId, scope.threadId)));
        if (quiet) break;
        await delay(Math.min(QUIESCE_POLL_MS, Math.max(0, deadline - Date.now())));
      }
      this.#recordReleasedTurns(inScope, scope);
    } catch (error) {
      end();
      throw error;
    }
    return { end };
  }

  #inErasureScope(runId: string, scope: ScriptedWorkflowErasureScope): boolean {
    const run = this.#store.readRun(runId);
    if (run === undefined) return false;
    if (scope.kind === "project") return String(run.started.projectId) === scope.projectId;
    let current: ScriptedWorkflowFoldedRun | undefined = run;
    for (let depth = 0; current !== undefined && depth <= 17; depth += 1) {
      if (String(current.started.ownerThreadId ?? "") === scope.threadId) return true;
      const parentId: string | undefined =
        current.started.parentRunId === undefined ? undefined : String(current.started.parentRunId);
      current = parentId === undefined ? undefined : this.#store.readRun(parentId);
    }
    return false;
  }

  /** The run's claims whose attempt runs on this thread. */
  #claimsOnThread(runId: string, threadId: string): ReadonlyArray<ScriptedWorkflowFoldedClaim> {
    const run = this.#store.readRun(runId);
    if (run === undefined) return [];
    return run.steps.flatMap((step) =>
      step.attempts.flatMap((attempt) =>
        attempt.claims.length > 0 && this.#threadOf(run, step, attempt) === threadId
          ? attempt.claims
          : [],
      ),
    );
  }

  /** One transaction: every run of the scope not already ending gets `cancel-requested`. */
  #cancelForErasure(runIds: ReadonlyArray<string>): void {
    for (let pass = 0; ; pass += 1) {
      try {
        this.#store.transaction(() => {
          for (const runId of runIds) {
            const run = this.#store.readRun(runId);
            if (run === undefined || run.ended !== undefined || run.cancel !== undefined) continue;
            this.#store.appendRun(run, [
              { name: "cancel-requested", payload: { cause: "erasure" } },
            ]);
          }
        });
        break;
      } catch (error) {
        if (!isRace(error) || pass >= 3) throw error;
        for (const runId of runIds) this.#store.reloadRun(runId);
      }
    }
    for (const runId of runIds) this.#stopActivation(runId);
  }

  /** Ended, with no turn that may still run, no send or creation in flight and no worker left. */
  #quietForErasure(runId: string): boolean {
    const run = this.#store.readRun(runId);
    if (run === undefined) return true;
    if (run.ended === undefined || this.#activeCommands.has(runId)) return false;
    return (
      allClaims(run).every(
        (claim) =>
          !isScriptedWorkflowDrainObligation(claim) &&
          !this.#inFlight.has(claimKey(launchClaim(runId, claim))),
      ) && this.#workersExited(runId)
    );
  }

  /** Every claim this run made on the thread has its evidence and no turn left running. */
  #threadQuiet(runId: string, threadId: string): boolean {
    if (this.#activeCommands.get(runId)?.threadId === threadId) return false;
    return this.#claimsOnThread(runId, threadId).every(
      (claim) =>
        !isScriptedWorkflowDrainObligation(claim) &&
        !this.#inFlight.has(claimKey(launchClaim(runId, claim))),
    );
  }

  /**
   * Gives each surviving step thread of these runs a record of every turn
   * identity the runs claimed there, so the turns read as released, not as
   * nobody's, once the runs are erased. Idempotent: a retry adds only what is
   * missing, also for runs a previous pass already ended.
   */
  #recordReleasedTurns(runIds: ReadonlyArray<string>, scope: ScriptedWorkflowErasureScope): void {
    const byThread = new Map<string, ScriptedWorkflowReleasedTurn[]>();
    for (const runId of runIds) {
      const run = this.#store.readRun(runId);
      if (run === undefined) continue;
      for (const step of run.steps) {
        for (const attempt of step.attempts) {
          if (attempt.claims.length === 0) continue;
          const threadId = this.#threadOf(run, step, attempt);
          if (threadId === undefined) continue;
          if (scope.kind === "thread" && threadId === scope.threadId) continue;
          if (this.#launch.threadExists?.(threadId) === false) continue;
          const turns = byThread.get(threadId) ?? [];
          for (const claim of attempt.claims) {
            const identity = claim.identity;
            if (identity.mode === THREAD_ROUTE.folder) {
              turns.push({
                mode: THREAD_ROUTE.folder,
                requestId: identity.requestId,
                turnId: identity.turnId,
              });
            } else if (identity.mode === THREAD_ROUTE.checkout) {
              turns.push({ mode: THREAD_ROUTE.checkout, operationId: identity.operationId });
            }
          }
          byThread.set(threadId, turns);
        }
      }
    }
    for (const [threadId, turns] of byThread) this.#appendReleased(threadId, turns);
  }

  #appendReleased(threadId: string, turns: ReadonlyArray<ScriptedWorkflowReleasedTurn>): void {
    for (let pass = 0; ; pass += 1) {
      const recorded = new Set(this.#store.projection.releasedTurnsOn(threadId).map(releasedKey));
      const missing = [
        ...new Map(
          turns.filter((turn) => !recorded.has(releasedKey(turn))).map((t) => [releasedKey(t), t]),
        ).values(),
      ];
      if (missing.length === 0) return;
      const events: Array<{ readonly eventName: string; readonly payload: unknown }> = [];
      for (let at = 0; at < missing.length; at += MAX_SCRIPTED_WORKFLOW_RELEASED_TURNS) {
        events.push({
          eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.turnReleased,
          payload: {
            threadId,
            released: missing.slice(at, at + MAX_SCRIPTED_WORKFLOW_RELEASED_TURNS),
          },
        });
      }
      try {
        this.#store.append(
          SCRIPTED_WORKFLOW_RELEASED_TURN_AGGREGATE_TYPE,
          threadId,
          this.#store.projection.releasedVersion(threadId),
          events,
        );
        return;
      } catch (error) {
        if (!isRace(error) || pass >= 3) throw error;
        this.#store.reload(SCRIPTED_WORKFLOW_RELEASED_TURN_AGGREGATE_TYPE, threadId);
      }
    }
  }

  /** Where a run stands, with nothing waited on: a closed driver acts on no run. */
  #standingRecovery(runId: string): ScriptedWorkflowRecovery {
    const run = this.#store.readRun(runId);
    if (run === undefined) return { status: "missing", overlay: "none", waiting: [] };
    return { status: scriptedWorkflowRunStatus(run), overlay: this.overlay(run), waiting: [] };
  }

  async #recoverOnce(runId: string): Promise<ScriptedWorkflowRecovery | "again"> {
    const run = this.#store.readRun(runId);
    this.#threadWaits.delete(runId);
    const demandKey = this.#pullRequestWaits.get(runId);
    if (demandKey !== undefined && this.#currentPullRequestWait(runId, demandKey) === undefined) {
      this.#releasePullRequestWait(runId);
    }
    if (run === undefined) return { status: "missing", overlay: "none", waiting: [] };
    const now = this.#store.now();
    const status = scriptedWorkflowRunStatus(run);
    const overlay = this.overlay(run);
    const open = openScriptedWorkflowStep(run);
    const waits: Array<{ readonly wait: string; readonly wakeAt?: string }> = [];
    const result = (): ScriptedWorkflowRecovery => {
      const wakeAt = waits
        .map((w) => w.wakeAt)
        .filter((at): at is string => at !== undefined)
        .sort()[0];
      return {
        status,
        overlay,
        waiting: [...new Set(waits.map((w) => w.wait))],
        ...(wakeAt === undefined ? {} : { wakeAt }),
      };
    };

    if (status === "cancelling") {
      const outcome = await this.#finishCancel(run);
      if (outcome === "again") return "again";
      waits.push(...outcome);
      return result();
    }
    if (status === "queued") {
      waits.push({ wait: "admission" });
      return result();
    }
    if (status === "ended" || status === "paused" || overlay !== "none")
      this.#stopActivation(runId);
    if (run.conflict !== undefined) {
      // An impossible history: acting on it could repeat or lose a launch. Only Cancel is admitted.
      this.#stopActivation(runId);
      return result();
    }

    // Observe every claim whose turn may still run, whichever step or attempt it belongs to.
    // Only the open attempt's own claims hold back its next claim: an earlier attempt's turn
    // runs on its own thread, and one continuing the same thread is waited for as a busy thread.
    let openAttemptWaits = 0;
    for (const claim of allClaims(run)) {
      const evidence = classifyScriptedWorkflowClaim(claim);
      const needsRecord =
        (evidence.kind === "uncertain" && !evidence.recorded) ||
        (evidence.kind === "accepted" && !evidence.acceptanceRecorded);
      if (!isScriptedWorkflowDrainObligation(claim) && !needsRecord) continue;
      const inOpenAttempt =
        open !== undefined && claim.seq === open.step.seq && claim.attempt === open.attempt.attempt;
      const interrupt =
        status === "ended" ||
        !inOpenAttempt ||
        (status !== "paused" && hasScriptedWorkflowDeadlinePassed(now, open.attempt.deadline)) ||
        this.#ownership.attemptThreadErasing(run, claim.seq, claim.attempt);
      const observed = await this.#observe(runId, claim, interrupt);
      if (observed === "appended") return "again";
      if (observed === "nothing") continue;
      waits.push(observed);
      if (inOpenAttempt) openAttemptWaits += 1;
    }
    if (status === "ended") return result();

    if (status === "paused") {
      const scheduled = run.pause?.scheduled;
      if (scheduled === undefined || overlay !== "none") return result();
      if (Date.parse(now) < Date.parse(scheduled.at)) {
        waits.push({ wait: "timer", wakeAt: scheduled.at });
        return result();
      }
      return this.#continueAtReset(run) ? "again" : result();
    }

    if (open === undefined) {
      if (overlay === "none") {
        // An activation parked on a host call that has since settled replays it in a new one.
        if (this.#activation.get(runId)?.openHostCall !== undefined) this.#stopActivation(runId);
        this.#ensureActivation(runId);
        waits.push({ wait: "activation" });
      }
      return result();
    }
    const { step, attempt } = open;
    switch (step.kind) {
      case "step":
        if (overlay === "none") {
          this.#ensureActivation(runId);
          waits.push({ wait: "activation" });
        }
        return result();
      case "sleep":
        if (overlay !== "none") return result();
        if (attempt.deadline !== undefined && Date.parse(now) < Date.parse(attempt.deadline)) {
          waits.push({ wait: "timer", wakeAt: attempt.deadline });
          return result();
        }
        this.#settle(runId, step.seq, attempt.attempt, { outcome: "done", value: null });
        return "again";
      case "ask": {
        // Only a person's answer or withdrawal settles a question before its
        // deadline, and neither needs a worker. A deadline that passed while
        // the run was Suspended or Revoked settles when it can run again.
        if (overlay !== "none") return result();
        const deadline = attempt.deadline;
        if (deadline === undefined) {
          waits.push({ wait: "answer" });
          return result();
        }
        if (!hasScriptedWorkflowDeadlinePassed(now, deadline)) {
          // An answer at the deadline itself is in time, so the timer fires just after it.
          waits.push({ wait: "timer", wakeAt: addMs(deadline, 1) });
          return result();
        }
        this.#settle(runId, step.seq, attempt.attempt, {
          outcome: "timed-out",
          closedBy: "deadline",
        });
        return "again";
      }
      case "command": {
        if (overlay !== "none") return result();
        const next = await this.#driveCommand(run, step, attempt);
        if (next === "again") return next;
        waits.push({ wait: next });
        return result();
      }
      case "wait": {
        const wait = openScriptedWorkflowWait(run);
        if (wait === undefined) {
          this.#failRun(runId, {
            kind: "invalid-arguments",
            message: "The wait's request cannot be read.",
            seq: step.seq,
          });
          return "again";
        }
        return (await this.#driveWait(run, wait, overlay, now, waits)) ? "again" : result();
      }
      case "start": {
        // A claimed child is driven by its own recovery; its end settles this step.
        const child = this.#claimedChildOf(attempt);
        if (child !== undefined) {
          const ended = this.#store.readRun(child);
          if (ended?.ended !== undefined) {
            // Its end and this settlement commit together, so only a history this host did not write lands here.
            this.#appendFresh(runId, (fresh) => this.#startSettlement(fresh, ended));
            return "again";
          }
          if (ended !== undefined) this.#wake(child);
          waits.push({ wait: "child" });
          return result();
        }
        if (overlay !== "none") return result();
        return (await this.#startChild(run, step.seq, attempt.attempt)) ? "again" : result();
      }
      case "agent": {
        if (openAttemptWaits > 0) return result();
        // A purge of this step's thread holds the step until its erasure ends:
        // the step then settles `thread-purged`, or, if the purge stopped, goes on.
        if (this.#ownership.attemptThreadErasing(run, step.seq, attempt.attempt)) {
          waits.push({ wait: "erasure" });
          return result();
        }
        const outcome = await this.#decideAgent(run, step, attempt, overlay, now);
        if (outcome === "again") return "again";
        waits.push(...outcome);
        return result();
      }
    }
  }

  /** Keep launch evidence separate from settlement. Recovery can replay a durable end,
   * but a claim with no conclusive receipt may already have affected the Project. */
  async #driveCommand(
    run: ScriptedWorkflowFoldedRun,
    step: ScriptedWorkflowFoldedStep,
    attempt: ScriptedWorkflowFoldedAttempt,
  ): Promise<"again" | "answer" | "command"> {
    const { runId } = run;
    const seq = step.seq;
    const number = attempt.attempt;
    const { progress, operationId: priorId, bindingDigest: approved } = attempt.command ?? {};
    const fail = (reason: string, failure: ScriptedWorkflowTryOutcome = "failed") => {
      this.#settle(runId, seq, number, {
        outcome: "failed",
        failure,
        reason: fitRedactedText(reason, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
      });
      return "again" as const;
    };
    if (this.#activeCommands.has(runId)) return "command";
    switch (progress?.stage) {
      case "confirmation":
        return "answer";
      case "unsent":
        return fail(progress.message);
      case "answered":
        if (progress.choice === "Skip") return fail("The person skipped this command.", "declined");
        break;
      case "claimed":
      case "spawned":
      case "uncertain":
        this.#settle(runId, seq, number, { outcome: "unknown" });
        return "again";
      case "ended":
        this.#settle(runId, seq, number, { outcome: "done", value: progress.result });
        return "again";
    }

    const revision = this.#store.projection.revision(run.started.revisionId);
    const read = readScriptedWorkflowCommand(run, revision, step.request);
    const level = run.started.runLevel;
    if (
      read.status !== "read" ||
      revision === undefined ||
      (level !== "auto" && level !== "full-access")
    ) {
      this.#failRun(runId, {
        kind: "invalid-arguments",
        message: "The command is not part of the reviewed revision.",
        seq,
      });
      return "again";
    }
    const port = this.#commands;
    if (!port) return fail("Command execution is unavailable on this host.");
    const thread = read.request.thread;
    const threadId = thread === undefined ? undefined : this.#watchedThread(run, thread);
    if (thread !== undefined && threadId === undefined)
      return fail("The command's checkout is no longer available.", "thread-purged");
    const target = thread === undefined ? undefined : readScriptedWorkflowThreadRef(thread);
    const ref = target === undefined ? undefined : { ...target, slot: "first", claim: 1 };
    if (
      target !== undefined &&
      this.#ownership.attemptThreadErasing(run, target.seq, target.attempt)
    )
      return "command";
    const holds = (current: ScriptedWorkflowFoldedRun) => {
      if (
        this.#closed ||
        !this.#workerMayAct(current) ||
        current.lastResumeVersion !== run.lastResumeVersion ||
        current.outsideContent !== run.outsideContent
      )
        return false;
      if (
        thread !== undefined &&
        target !== undefined &&
        (this.#watchedThread(current, thread) !== threadId ||
          this.#ownership.attemptThreadErasing(current, target.seq, target.attempt))
      )
        return false;
      return this.#policy.liveFacts(current, ref, "preparation") === "hold";
    };
    if (!holds(run)) {
      if (this.#workerMayAct(run) && !this.#closed)
        this.#pause(runId, "authority-changed", "The command's approved access no longer holds.", {
          seq,
          attempt: number,
        });
      return "again";
    }
    const operationId = priorId ?? this.#uuid();
    const input: ScriptedWorkflowCommandInput = {
      runId,
      operationId,
      projectId: String(run.started.projectId),
      ...(threadId === undefined ? {} : { threadId }),
      level,
      command: read.command,
      folder: read.folder,
      environment: read.request.env ?? {},
      timeoutMs: read.timeoutMs,
      outsideContent: run.outsideContent,
    };
    const prepared = await port.prepare(input).catch(() => ({
      status: "refused" as const,
      message: "The command's folder or access could not be verified.",
    }));
    if (this.#closed) return "command";
    const fresh = this.#store.readRun(runId);
    if (fresh === undefined || fresh.version !== run.version || !holds(fresh)) return "again";
    if (prepared.status !== "ready") return fail(prepared.message);
    const bindingDigest = scriptedWorkflowDigest(
      JSON.stringify([
        seq,
        number,
        revision.declarationDigest,
        read.request.key,
        run.lastResumeVersion,
        input,
        prepared.cwd,
        prepared.policyDigest,
        prepared.destinations,
      ]),
    );
    const append = (record: ScriptedWorkflowCommandProgress["progress"]) =>
      this.#appendFresh(runId, (current) => {
        const open = openScriptedWorkflowStep(current);
        if (
          open?.step.seq !== seq ||
          open.attempt.attempt !== number ||
          current.ended !== undefined
        )
          return undefined;
        if (record.stage === "claimed" || record.stage === "confirmation") {
          if (current.version !== run.version || !holds(current)) return undefined;
        } else if (open.attempt.command?.operationId !== operationId) return undefined;
        return [
          {
            name: "command-progress",
            payload: { seq, attempt: number, operationId, progress: record },
          },
        ];
      });
    if (input.outsideContent && level === "auto") {
      if (progress === undefined) {
        const detail = scriptedWorkflowCommandConfirmation(input, prepared);
        if (detail === undefined)
          return fail("The complete command confirmation is too large to show.");
        append({ stage: "confirmation", bindingDigest, detail });
        return "again";
      }
      if (approved !== bindingDigest)
        return fail("The approved command, folder or access changed. Review a new attempt.");
    }
    if (append({ stage: "claimed", bindingDigest }) === undefined) return "again";
    const controller = new AbortController();
    this.#activeCommands.set(runId, {
      controller,
      ...(threadId === undefined ? {} : { threadId }),
    });
    const execute = async () => {
      let started = false;
      try {
        const end = await port.execute(input, prepared, {
          signal: controller.signal,
          beforeSpawn: () => {
            if (started || controller.signal.aborted || this.#closed) return false;
            // A different writer may have committed a cancel since preparation.
            this.#store.reloadRun(runId);
            const current = this.#store.readRun(runId);
            const claim = current && openScriptedWorkflowStep(current)?.attempt.command;
            return (
              current !== undefined &&
              claim?.operationId === operationId &&
              claim.progress.stage === "claimed" &&
              holds(current)
            );
          },
          onStarted: () => {
            started = true;
            if (!this.#closed) append({ stage: "spawned" });
          },
        });
        if (this.#closed) return;
        if (end.status === "ended" && started) {
          append({ stage: "ended", result: end.result, outsideContent: end.outsideContent });
        } else {
          append({
            stage: end.status === "unsent" && !started ? "unsent" : "uncertain",
            message: fitRedactedText(
              end.status === "ended" ? "The spawn receipt is missing." : end.message,
              MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES,
            ),
          });
        }
      } finally {
        this.#activeCommands.delete(runId);
        if (!this.#closed) this.#wake(runId);
      }
    };
    this.#track(execute());
    return "command";
  }

  /**
   * Looks at an open wait. A signal wait settles only on its deadline: the
   * signal itself settles it at the door. A thread wait reads the thread now,
   * every time it is looked at: when Work announced a change, at host start,
   * and once more when its deadline passes, so a finish before the deadline
   * wins however late the run notices it. While the run is Suspended or Revoked
   * a finish in time (or the thread being gone) still settles, so a later turn
   * cannot replace it; only the timeout waits until the run can act. Returns
   * whether it settled, so the caller looks again.
   */
  async #driveWait(
    run: ScriptedWorkflowFoldedRun,
    wait: ScriptedWorkflowOpenWait,
    overlay: ScriptedWorkflowOverlay,
    now: UtcTimestamp,
    waits: Array<{ readonly wait: string; readonly wakeAt?: string }>,
  ): Promise<boolean> {
    const { attempt, step, request } = wait;
    if ("pullRequest" in request) {
      if (
        overlay !== "none" ||
        this.#ownership.erasingRun(run) ||
        this.#pullRequestThreadErasing(run, request)
      )
        return false;
      return this.#drivePullRequestWait(run, wait, request, now, waits);
    }
    const deadline = attempt.deadline;
    const settle = (settled: SettleFields): true => {
      this.#settle(run.runId, step.seq, attempt.attempt, settled);
      return true;
    };
    // An answer or a signal at the deadline itself is in time, so the timer fires just after it.
    const arm = (): void => {
      if (deadline !== undefined) waits.push({ wait: "timer", wakeAt: addMs(deadline, 1) });
    };
    if ("signal" in request) {
      if (overlay !== "none") return false;
      if (deadline === undefined) {
        waits.push({ wait: "signal" });
        return false;
      }
      if (!hasScriptedWorkflowDeadlinePassed(now, deadline)) {
        arm();
        return false;
      }
      return settle({ outcome: "timed-out" });
    }
    const watched = this.#watchedThread(run, request.thread);
    if (watched !== undefined) this.#threadWaits.set(run.runId, watched);
    if (attempt.baseline === undefined) {
      this.#failRun(run.runId, {
        kind: "invalid-arguments",
        message: "The thread wait's baseline cannot be read.",
        seq: step.seq,
      });
      return true;
    }
    const judged = judgeScriptedWorkflowThreadWait({
      baseline: attempt.baseline,
      until: request.until,
      facts: this.#threadFactsOf(run, request.thread),
      deadline,
      now,
    });
    switch (judged.status) {
      case "settled":
        return settle({ outcome: "done", finishedAt: judged.at });
      case "timed-out":
        // A deadline that passed while the run could not act settles when it can again.
        return overlay === "none" ? settle({ outcome: "timed-out" }) : false;
      case "failed":
        return settle({ outcome: "failed", failure: judged.outcome, reason: judged.message });
      case "waiting":
        waits.push({ wait: "thread" });
        if (overlay === "none") arm();
        return false;
    }
  }

  #releasePullRequestWait(runId: string): void {
    const key = this.#pullRequestWaits.get(runId);
    if (key === undefined) return;
    this.#pullRequestWaits.delete(runId);
    this.#pullRequests?.release(key);
  }

  #currentPullRequestWait(runId: string, key: string) {
    const run = this.#store.readRun(runId);
    if (this.#closed || run === undefined || !this.#workerMayAct(run)) return;
    const wait = openScriptedWorkflowWait(run);
    if (
      wait === undefined ||
      `${runId}:${wait.waitId}` !== key ||
      !("pullRequest" in wait.request) ||
      this.#pullRequestThreadErasing(run, wait.request)
    )
      return;
    return { run, wait, request: wait.request };
  }

  #pullRequestThreadErasing(
    run: ScriptedWorkflowFoldedRun,
    request: ScriptedWorkflowPullRequestWaitRequest,
  ): boolean {
    if (typeof request.pullRequest !== "object") return false;
    const id = this.#watchedThread(run, request.pullRequest);
    return id !== undefined && this.#ownership.isThreadErasing(id);
  }

  #checkoutThreadForPullRequest(
    run: ScriptedWorkflowFoldedRun,
    request: ScriptedWorkflowPullRequestWaitRequest,
  ) {
    if (typeof request.pullRequest !== "object") return undefined;
    const ref = readScriptedWorkflowThreadRef(request.pullRequest);
    const attempt = run.steps[ref.seq - 1]?.attempts[ref.attempt - 1];
    if (
      !isScriptedWorkflowRefIssued(run, request.pullRequest) ||
      !attempt?.claims.some(({ identity }) => identity.mode === THREAD_ROUTE.checkout)
    ) {
      return {
        outcome: "failed",
        reason: "no-pull-request: The wait needs a Code step owned by this run.",
      } as const;
    }
    // A completed Code step keeps its ref after a purge erases its link.
    const id = this.#watchedThread(run, request.pullRequest);
    if (id === undefined) {
      return {
        outcome: "failed",
        failure: "thread-purged",
        reason: "The thread was erased.",
      } as const;
    }
    const threadId = decodeThreadId(id);
    if (!this.#pullRequests?.threadInProject(threadId, run.started.projectId)) {
      return {
        outcome: "failed",
        reason: "The thread was archived, moved or deleted.",
      } as const;
    }
    return threadId;
  }

  async #drivePullRequestWait(
    run: ScriptedWorkflowFoldedRun,
    wait: ScriptedWorkflowOpenWait,
    request: ScriptedWorkflowPullRequestWaitRequest,
    now: UtcTimestamp,
    waits: Array<{ readonly wait: string; readonly wakeAt?: string }>,
  ): Promise<boolean> {
    const { runId } = run;
    const { step, attempt, waitId } = wait;
    const { deadline, pullRequestPin: pin } = attempt;
    const key = `${runId}:${waitId}`;
    const settle = (fields: SettleFields): true => {
      this.#releasePullRequestWait(runId);
      this.#settle(runId, step.seq, attempt.attempt, fields);
      return true;
    };
    const settled = settleScriptedWorkflowPullRequestWait({
      evidence: attempt.pullRequestEvidence,
      deadline,
      now,
    });
    if (settled.outcome !== "waiting") return settle(settled);
    if (this.#policy.liveFacts(run) !== "hold") {
      this.#releasePullRequestWait(runId);
      return this.#pause(runId, "authority-changed", "The workflow's approved authority changed.", {
        seq: step.seq,
        attempt: attempt.attempt,
      });
    }
    const port = this.#pullRequests;
    if (port === undefined)
      return settle({
        outcome: "failed",
        reason: "unsupported-forge: Pull-request observation is unavailable on this host.",
      });

    const projectId = run.started.projectId;
    const threadId = this.#checkoutThreadForPullRequest(run, request);
    const target = request.pullRequest;
    if (typeof threadId === "object") return settle(threadId);

    if (pin === undefined) {
      const url = target === "trigger" ? run.started.triggerPullRequest : target;
      const resolved =
        threadId !== undefined
          ? await port.pin(projectId, { threadId })
          : typeof url === "number"
            ? await port.pin(projectId, { number: url })
            : typeof url === "string"
              ? await port.pin(projectId, { url })
              : undefined;
      const current = this.#currentPullRequestWait(runId, key);
      if (current === undefined || current.wait.attempt.pullRequestPin !== undefined) return true;
      if (hasScriptedWorkflowDeadlinePassed(this.#store.now(), deadline))
        return settle({ outcome: "timed-out" });
      if (
        this.#policy.liveFacts(current.run) !== "hold" ||
        this.#checkoutThreadForPullRequest(current.run, current.request) !== threadId
      )
        return true;
      if (resolved?.status !== "pinned")
        return settle({
          outcome: "failed",
          reason:
            resolved?.reason ??
            "no-pull-request: The host did not approve a pull request for this trigger.",
        });
      this.#appendFresh(runId, () => {
        const fresh = this.#currentPullRequestWait(runId, key);
        if (
          fresh === undefined ||
          fresh.wait.attempt.pullRequestPin !== undefined ||
          this.#policy.liveFacts(fresh.run) !== "hold"
        )
          return;
        return [
          {
            name: "pull-request-wait-armed",
            payload: { seq: step.seq, attempt: attempt.attempt, pin: resolved.pin },
          },
        ];
      });
      return true;
    }

    if (this.#pullRequestWaits.get(runId) !== key) {
      const permission = await port.authorize(projectId, pin, threadId);
      const current = this.#currentPullRequestWait(runId, key);
      if (
        current === undefined ||
        this.#policy.liveFacts(current.run) !== "hold" ||
        this.#checkoutThreadForPullRequest(current.run, current.request) !== threadId
      )
        return true;
      if (hasScriptedWorkflowDeadlinePassed(this.#store.now(), deadline))
        return settle({ outcome: "timed-out" });
      if (permission.status === "refused")
        return settle({ outcome: "failed", reason: permission.reason });

      this.#pullRequestWaits.set(runId, key);
      port.demand({
        key,
        target: { projectId, host: pin.host, owner: pin.owner, name: pin.name, number: pin.number },
        current: () => {
          if (this.#currentPullRequestWait(runId, key) !== undefined) return true;
          this.#releasePullRequestWait(runId);
          return false;
        },
        authorize: async (phase) => {
          const latest = this.#currentPullRequestWait(runId, key);
          if (latest === undefined) return false;
          if (
            phase === "read" &&
            hasScriptedWorkflowDeadlinePassed(this.#store.now(), latest.wait.attempt.deadline)
          ) {
            this.#releasePullRequestWait(runId);
            this.#wake(runId);
            return false;
          }
          const pin = latest.wait.attempt.pullRequestPin;
          if (pin === undefined) return false;
          const currentThread = this.#checkoutThreadForPullRequest(latest.run, latest.request);
          if (this.#policy.liveFacts(latest.run) === "hold" && currentThread === threadId) {
            const permission = await port.authorize(projectId, pin, threadId);
            const current = this.#currentPullRequestWait(runId, key);
            if (current === undefined) return false;
            if (
              this.#policy.liveFacts(current.run) === "hold" &&
              this.#checkoutThreadForPullRequest(current.run, current.request) === threadId
            ) {
              if (permission.status === "authorized") return true;
              this.#recordPullRequestObservation(
                runId,
                key,
                undefined,
                this.#store.now(),
                permission.reason,
              );
              return false;
            }
          }
          this.#releasePullRequestWait(runId);
          this.#wake(runId);
          return false;
        },
        queueDelivery: (deliver) => this.#enqueue(runId, deliver),
        onObservation: (observation, observedAt) => {
          this.#recordPullRequestObservation(
            runId,
            key,
            observation,
            decodeUtcTimestamp(observedAt),
          );
        },
      });
    }
    waits.push({ wait: "pull-request" });
    if (deadline !== undefined) waits.push({ wait: "timer", wakeAt: addMs(deadline, 1) });
    return false;
  }

  #recordPullRequestObservation(
    runId: string,
    key: string,
    observation: ForgePullRequestSwitchObservation | undefined,
    observedAt: UtcTimestamp,
    refusal?: string,
  ): void {
    let terminal = false;
    const appended = this.#appendFresh(runId, () => {
      const current = this.#currentPullRequestWait(runId, key);
      if (current === undefined || this.#policy.liveFacts(current.run) !== "hold") return;
      const { step, attempt } = current.wait;
      const pin = attempt.pullRequestPin;
      if (
        pin === undefined ||
        hasScriptedWorkflowDeadlinePassed(observedAt, attempt.deadline) ||
        (attempt.pullRequestObservedAt !== undefined && observedAt < attempt.pullRequestObservedAt)
      )
        return;
      // A purge or archive can finish between delivery authorization and this append.
      const thread = this.#checkoutThreadForPullRequest(current.run, current.request);
      if (typeof thread === "object") {
        terminal = true;
        return settleDrafts(step, attempt.attempt, thread);
      }
      let reason = refusal;
      if (observation?.status === "unavailable") {
        switch (observation.waitRefusal) {
          case "unauthenticated":
            reason = "forge-unauthorized: Sign in to the forge to observe this pull request.";
            break;
          case "no-pull-request":
            reason = "no-pull-request: The forge could not find this pull request.";
            break;
          case "unsupported-forge":
            reason = "unsupported-forge: This forge cannot observe workflow pull-request waits.";
            break;
        }
      }
      if (
        observation?.status === "observed" &&
        ((pin.nodeId !== undefined &&
          observation.pullRequestNodeId !== undefined &&
          observation.pullRequestNodeId !== pin.nodeId) ||
          (observation.baseRepository !== undefined &&
            observation.baseRepository.toLowerCase() !== `${pin.owner}/${pin.name}`.toLowerCase()))
      ) {
        reason =
          "no-pull-request: The forge no longer returns the pinned pull request in this repository.";
      }
      if (reason !== undefined) {
        terminal = true;
        return settleDrafts(step, attempt.attempt, { outcome: "failed", reason });
      }
      if (
        observation?.status !== "observed" ||
        (pin.nodeId !== undefined && observation.pullRequestNodeId === undefined)
      )
        return;
      const evidence = evaluateScriptedWorkflowPullRequestObservation({
        until: current.request.until,
        observation,
        observedAt,
        previous: attempt.pullRequestEvidence,
        deadline: attempt.deadline,
      });
      const nodeId =
        pin.nodeId === undefined &&
        observation.pullRequestNodeId !== undefined &&
        /^[A-Za-z0-9+/=_-]{1,256}$/.test(observation.pullRequestNodeId)
          ? observation.pullRequestNodeId
          : undefined;
      if (
        attempt.pullRequestObservedAt !== undefined &&
        evidence === undefined &&
        nodeId === undefined
      )
        return;
      const drafts: ScriptedWorkflowRunEventDraft[] = [
        {
          name: "pull-request-wait-observed",
          payload: {
            seq: step.seq,
            attempt: attempt.attempt,
            observedAt,
            ...(evidence === undefined ? {} : { evidence }),
            ...(nodeId === undefined ? {} : { nodeId }),
          },
        },
      ];
      const decision = settleScriptedWorkflowPullRequestWait({
        evidence,
        now: observedAt,
        deadline: attempt.deadline,
      });
      terminal = decision.outcome !== "waiting";
      if (decision.outcome !== "waiting")
        drafts.push(...settleDrafts(step, attempt.attempt, decision));
      return drafts;
    });
    if (appended !== undefined && terminal) {
      this.#releasePullRequestWait(runId);
      this.#wake(runId);
    } else if (refusal !== undefined) {
      this.#releasePullRequestWait(runId);
      this.#wake(runId);
    }
  }

  /** The thread a ref names, through its link; a purge erased the link with the thread. */
  #watchedThread(
    run: ScriptedWorkflowFoldedRun,
    ref: Parameters<typeof readScriptedWorkflowThreadRef>[0],
  ): string | undefined {
    const parts = readScriptedWorkflowThreadRef(ref);
    if (parts.runId !== run.runId) return undefined;
    return this.#store.projection.link(
      scriptedWorkflowThreadLinkId(parts.runId, parts.seq, parts.attempt),
    )?.workflowLinkedThreadId;
  }

  #threadFactsOf(
    run: ScriptedWorkflowFoldedRun,
    ref: Parameters<typeof readScriptedWorkflowThreadRef>[0],
  ): ScriptedWorkflowThreadWaitFacts {
    const threadId = this.#watchedThread(run, ref);
    if (threadId === undefined) return { kind: "purged" };
    return this.#launch.readThreadWait({ threadId, projectId: String(run.started.projectId) });
  }

  /** What a thread wait counts finishes from: the thread's latest finished turn, and now. */
  #waitBaseline(
    run: ScriptedWorkflowFoldedRun,
    ref: Parameters<typeof readScriptedWorkflowThreadRef>[0],
    now: UtcTimestamp,
  ): ScriptedWorkflowWaitBaseline {
    const facts = this.#threadFactsOf(run, ref);
    const latest = facts.kind === "present" ? facts.latestCompletedTurn : undefined;
    return {
      ...(latest === undefined ? {} : { latestFinishedTurnId: latest.turnId }),
      armedAt: now,
    };
  }

  /** Records a claim's evidence and its turn's end from the receiver's own records. */
  async #observe(
    runId: string,
    claim: ScriptedWorkflowFoldedClaim,
    interrupt: boolean,
  ): Promise<Observation> {
    const ref = launchClaim(runId, claim);
    if (this.#inFlight.has(claimKey(ref))) return { wait: "send" };
    const readWait = this.#creationReadWaits.get(claimKey(ref));
    if (readWait !== undefined) {
      if (Date.parse(this.#store.now()) < Date.parse(readWait))
        return { wait: "evidence", wakeAt: readWait };
      this.#creationReadWaits.delete(claimKey(ref));
    }
    const evidence = classifyScriptedWorkflowClaim(claim);
    if (evidence.kind === "unsent") return "nothing";
    if (evidence.kind === "uncertain") {
      if (evidence.recorded) return "nothing";
      return this.#recordUncertain(ref, evidence.message) ? "appended" : "nothing";
    }
    // Acceptance is monotonic: output, or a withdrawal in preparation, proves it.
    if (evidence.kind === "accepted" && !evidence.acceptanceRecorded) {
      const acceptedAt = (claim.output?.occurredAt ?? this.#store.now()) as UtcTimestamp;
      const appended = this.#appendFresh(runId, (run) => {
        const fresh = findClaim(run, ref);
        if (fresh === undefined || fresh.accepted !== undefined) return undefined;
        return [
          {
            name: "launch-accepted",
            payload: { ...claimFields(ref), receipt: receiptOf(ref.identity), acceptedAt },
          },
        ];
      });
      return appended === undefined ? "nothing" : "appended";
    }
    if (evidence.kind === "accepted" && evidence.ended !== undefined) return "nothing";

    const lookup = await this.#lookup(ref);
    const fresh = this.#store.readRun(runId);
    const freshClaim = fresh === undefined ? undefined : findClaim(fresh, ref);
    if (fresh === undefined || freshClaim === undefined) return "nothing";
    if (classifyScriptedWorkflowClaim(freshClaim).kind !== evidence.kind) return "appended";
    const now = this.#store.now();
    switch (lookup.status) {
      case "read-failed":
        // Unavailable evidence is not uncertainty: look again, and past the deadline also interrupt.
        if (interrupt) await this.#interrupt(ref);
        return { wait: "evidence", wakeAt: addMs(now, SCRIPTED_WORKFLOW_RETRY_DELAY_MS) };
      case "conflict":
        return this.#recordUncertain(ref, lookup.message) ? "appended" : "nothing";
      case "thread-missing":
        // A purge quiets an attempt before it erases the thread, so an
        // accepted turn whose end was never recorded is not proof of anything.
        if (evidence.kind === "accepted") {
          return this.#recordUncertain(
            ref,
            lookup.purged
              ? "The step's thread was purged before its turn's end was recorded."
              : "The step's thread is missing and no purge is recorded.",
          )
            ? "appended"
            : "nothing";
        }
        if (lookup.purged) return this.#recordPurged(ref) ? "appended" : "nothing";
        if (lookup.known) {
          return this.#recordUncertain(
            ref,
            "The step's thread is missing and no purge is recorded.",
          )
            ? "appended"
            : "nothing";
        }
        return this.#recordUnsent(ref, "absent", "unknown") ? "appended" : "nothing";
      case "absent": {
        if (evidence.kind === "accepted") {
          return this.#recordUncertain(ref, "The receiver has no record of an accepted turn.")
            ? "appended"
            : "nothing";
        }
        const reason =
          evidence.kind === "refused-at-admission"
            ? scriptedWorkflowRefusalReason({ from: "fence", cause: evidence.cause })
            : lookup.refusal !== undefined
              ? scriptedWorkflowRefusalReason({ from: "receiver", answer: lookup.refusal.answer })
              : "unknown";
        const proof =
          evidence.kind === "refused-at-admission" || lookup.refusal !== undefined
            ? "answer"
            : "absent";
        return this.#recordUnsent(ref, proof, reason, lookup.refusal?.message)
          ? "appended"
          : "nothing";
      }
      case "found": {
        if (evidence.kind === "refused-at-admission") {
          return this.#recordUncertain(
            ref,
            "A turn exists for a claim the fence refused at admission.",
          )
            ? "appended"
            : "nothing";
        }
        if (evidence.kind !== "accepted" || !evidence.acceptanceRecorded) {
          const appended = this.#appendFresh(runId, (run) => {
            const current = findClaim(run, ref);
            if (current === undefined || current.accepted !== undefined) return undefined;
            return [
              {
                name: "launch-accepted",
                payload: {
                  ...claimFields(ref),
                  receipt: receiptOf(ref.identity),
                  acceptedAt: lookup.acceptedAt,
                },
              },
            ];
          });
          return appended === undefined ? "nothing" : "appended";
        }
        if (lookup.end !== undefined) {
          const end = lookup.end;
          const appended = this.#appendFresh(runId, (run) => {
            const current = findClaim(run, ref);
            if (current === undefined || current.ended !== undefined) return undefined;
            return [
              {
                name: "turn-ended",
                payload: {
                  ...claimFields(ref),
                  ...scriptedWorkflowTurnEndOutcome(current, end),
                  ...(lookup.outputErrors === undefined
                    ? {}
                    : {
                        outputErrors: fitRedactedText(
                          lookup.outputErrors,
                          MAX_SCRIPTED_WORKFLOW_OUTPUT_ERRORS_BYTES,
                        ),
                      }),
                  ...(lookup.holdDetail === undefined
                    ? {}
                    : {
                        holdDetail: fitRedactedText(
                          lookup.holdDetail,
                          MAX_SCRIPTED_WORKFLOW_HOLD_DETAIL_BYTES,
                        ),
                      }),
                },
              },
            ];
          });
          if (appended !== undefined) this.#release(ref);
          return appended === undefined ? "nothing" : "appended";
        }
        this.#launch.hold(ref);
        if (interrupt) await this.#interrupt(ref);
        return { wait: "turn", wakeAt: addMs(now, SCRIPTED_WORKFLOW_RETRY_DELAY_MS) };
      }
    }
  }

  /**
   * Asks the receiver to stop a turn once, and again only after the retry delay:
   * recovery observes a draining turn on every pass, and each pass would
   * otherwise repeat the request.
   */
  async #interrupt(ref: ScriptedWorkflowLaunchClaim): Promise<void> {
    const key = claimKey(ref);
    const now = Date.parse(this.#store.now());
    const last = this.#interruptedAt.get(key);
    if (last !== undefined && now - last < SCRIPTED_WORKFLOW_RETRY_DELAY_MS) return;
    this.#interruptedAt.set(key, now);
    try {
      await this.#launch.interrupt(ref);
    } catch {
      // Not delivered: the next observation asks again.
      this.#interruptedAt.delete(key);
    }
  }

  #release(ref: ScriptedWorkflowLaunchClaim): void {
    this.#interruptedAt.delete(claimKey(ref));
    this.#launch.release(ref);
  }

  /**
   * Decides an open agent step once every claim of its attempt has evidence
   * and no accepted turn runs: claim the slot that is due, follow the latest
   * refusal, or settle by the settlement rule. Under Revoked or Suspended it
   * records settlements but claims nothing.
   */
  async #decideAgent(
    run: ScriptedWorkflowFoldedRun,
    step: ScriptedWorkflowFoldedStep,
    attempt: ScriptedWorkflowFoldedAttempt,
    overlay: ScriptedWorkflowOverlay,
    now: UtcTimestamp,
  ): Promise<"again" | Array<{ readonly wait: string; readonly wakeAt?: string }>> {
    const request = readAgentRequest(step.request);
    if (request === undefined) {
      this.#failRun(run.runId, {
        kind: "invalid-arguments",
        message: "The agent step's request cannot be read.",
      });
      return "again";
    }
    // Every turn of the attempt has ended, and a purge erased its thread:
    // the purge's record is the outcome's evidence, so it commits only once
    // the thread is gone, and a crash after the erasure settles the same way.
    if (this.#attemptThreadPurged(run, step, attempt)) {
      this.#settle(run.runId, step.seq, attempt.attempt, {
        outcome: "failed",
        failure: "thread-purged",
      });
      return "again";
    }
    const deadlinePassed = hasScriptedWorkflowDeadlinePassed(now, attempt.deadline);
    const latest = attempt.claims.at(-1);
    const slotClaimed = attempt.claims.some((claim) => claim.slot === attempt.dueSlot);
    if (latest === undefined || !slotClaimed) {
      if (deadlinePassed) {
        this.#settle(run.runId, step.seq, attempt.attempt, {
          outcome: "timed-out",
          failure: "timed-out",
        });
        return "again";
      }
      if (overlay !== "none") return [];
      return this.#claim(run.runId, step.seq, attempt.attempt, attempt.dueSlot) ? "again" : [];
    }
    const evidence = classifyScriptedWorkflowClaim(latest);
    const refusal =
      evidence.kind === "unsent"
        ? { reason: evidence.reason, version: evidence.version, at: evidence.occurredAt }
        : evidence.kind === "accepted" && evidence.ended?.outcome === "refused"
          ? {
              reason:
                evidence.ended.refusedBecause === undefined
                  ? ("unknown" as const)
                  : scriptedWorkflowRefusalReason({
                      from: "fence",
                      cause: evidence.ended.refusedBecause,
                    }),
              version: latest.ended?.version ?? 0,
              at: evidence.ended.endedAt,
            }
          : undefined;
    if (refusal !== undefined) {
      if (deadlinePassed) {
        this.#settle(run.runId, step.seq, attempt.attempt, {
          outcome: "timed-out",
          failure: "timed-out",
        });
        return "again";
      }
      if (overlay !== "none") return [];
      // The erasure barrier refused it and the purge has since stopped: the
      // thread is still there, so the claim is made again.
      if (latest.refused?.cause === "erasing") {
        if (
          this.#ownership.erasingRun(run) ||
          this.#ownership.attemptThreadErasing(run, step.seq, attempt.attempt)
        )
          return [{ wait: "erasure" }];
        return this.#reclaim(run, step, attempt, latest, now);
      }
      if (run.lastResumeVersion > refusal.version) {
        return this.#reclaim(run, step, attempt, latest, now);
      }
      return this.#followRefusal(run, step, attempt, latest, refusal.reason, refusal.at, now);
    }
    if (evidence.kind !== "accepted" || evidence.ended === undefined) return [];

    const output = attempt.claims.find((claim) => claim.output !== undefined)?.output;
    const lastTurn = lastScriptedWorkflowTurn(attempt);
    const decision = settleScriptedWorkflowAgentStep({
      cancelRequested: false,
      now,
      ...(attempt.deadline === undefined ? {} : { deadline: attempt.deadline }),
      ...(output === undefined ? {} : { output: { occurredAt: output.occurredAt } }),
      ...(lastTurn === undefined ? {} : { lastTurn }),
      hasSchema: request.output !== undefined,
      corrections: request.corrections,
      correctionsUsed: consumedScriptedWorkflowSlots(attempt, "correction"),
      resumeAtResetByDefault: this.#policy.resumeAtResetByDefault(),
    });
    switch (decision.decision) {
      case "settle": {
        if (decision.outcome === "done") {
          const read = await this.#readReply(run.runId, attempt);
          // A reply that could not be read is unavailable, not absent: settling now would lose it.
          if (read.status === "read-failed") {
            return [{ wait: "evidence", wakeAt: addMs(now, SCRIPTED_WORKFLOW_RETRY_DELAY_MS) }];
          }
          const reply = read.reply;
          this.#settle(run.runId, step.seq, attempt.attempt, {
            outcome: "done",
            ...(reply === undefined ? {} : { reply: reply.text, truncated: reply.truncated }),
          });
          return "again";
        }
        if (decision.outcome === "failed") {
          this.#settle(run.runId, step.seq, attempt.attempt, {
            outcome: "failed",
            failure: decision.failure,
          });
          return "again";
        }
        if (decision.outcome === "timed-out") {
          this.#settle(run.runId, step.seq, attempt.attempt, {
            outcome: "timed-out",
            failure: "timed-out",
          });
          return "again";
        }
        this.#settle(run.runId, step.seq, attempt.attempt, { outcome: "cancelled" });
        return "again";
      }
      case "claim-correction":
        if (overlay !== "none") return [];
        return this.#claim(run.runId, step.seq, attempt.attempt, decision.slot) ? "again" : [];
      case "pause": {
        const ended = lastTurn;
        const nextContinuation = `continuation-${consumedScriptedWorkflowSlots(attempt, "continuation") + 1}`;
        const remainingMs = remainingOf(attempt.deadline, ended?.endedAt ?? now);
        const appended = this.#appendFresh(run.runId, (fresh) => {
          if (
            fresh.pause !== undefined ||
            openScriptedWorkflowStep(fresh)?.attempt.attempt !== attempt.attempt
          )
            return undefined;
          const paused: ScriptedWorkflowRunEventDraft = {
            name: "paused",
            payload: {
              reason: decision.reason,
              seq: step.seq,
              attempt: attempt.attempt,
              slot: nextContinuation,
              message:
                decision.reason === "cut-off"
                  ? (ended?.holdDetail ??
                    "A host restart cut off the step's turn; it may have done part of its work.")
                  : "The step's turn stopped at a usage limit.",
              ...(ended?.resetAt === undefined ? {} : { resetAt: ended.resetAt }),
              ...(remainingMs === undefined ? {} : { remainingMs }),
            },
          };
          if (decision.reason === "usage-limited" && decision.scheduleContinueAt !== undefined) {
            return [
              paused,
              {
                name: "continue-scheduled",
                payload: {
                  pausedAt: fresh.version + 1,
                  at: decision.scheduleContinueAt as UtcTimestamp,
                  cause: "default",
                },
              },
            ];
          }
          return [paused];
        });
        return appended === undefined ? [] : "again";
      }
      case "refused":
      case "no-turn":
        return [];
    }
  }

  async #followRefusal(
    run: ScriptedWorkflowFoldedRun,
    step: ScriptedWorkflowFoldedStep,
    attempt: ScriptedWorkflowFoldedAttempt,
    latest: ScriptedWorkflowFoldedClaim,
    reason: ScriptedWorkflowRefusalReason,
    recordedAt: string,
    now: UtcTimestamp,
  ): Promise<"again" | Array<{ readonly wait: string; readonly wakeAt?: string }>> {
    const action = SCRIPTED_WORKFLOW_REFUSAL_ACTIONS[reason];
    switch (action.action) {
      case "finish-cancel":
        return [];
      case "nothing":
        return this.#reclaim(run, step, attempt, latest, now);
      case "settle-timed-out":
        this.#settle(run.runId, step.seq, attempt.attempt, {
          outcome: "timed-out",
          failure: "timed-out",
        });
        return "again";
      case "fail-step":
        this.#settle(run.runId, step.seq, attempt.attempt, {
          outcome: "failed",
          failure: action.failure,
        });
        return "again";
      case "pause":
        return this.#pause(run.runId, action.reason, "The step's turn was refused.", {
          seq: step.seq,
          attempt: attempt.attempt,
          slot: latest.slot,
          remainingMs: remainingOf(attempt.deadline, recordedAt),
        })
          ? "again"
          : [];
      case "claim-again": {
        if (action.when === "after-delay") {
          const due = addMs(recordedAt, action.delayMs ?? SCRIPTED_WORKFLOW_RETRY_DELAY_MS);
          if (Date.parse(now) < Date.parse(due)) return [{ wait: "timer", wakeAt: due }];
        }
        if (action.when === "thread-idle") {
          const threadId = this.#threadOf(run, step, attempt);
          if (threadId !== undefined && !this.#launch.threadIdle(threadId)) {
            return [
              {
                wait: "thread",
                wakeAt: addMs(now, action.delayMs ?? SCRIPTED_WORKFLOW_RETRY_DELAY_MS),
              },
            ];
          }
          if (action.failsIfHeldElsewhere === true) {
            // This run's own earlier claim is waited for until its end is recorded.
            if (threadId !== undefined && this.#ownObligationOnThread(run, threadId, latest)) {
              return [
                {
                  wait: "thread",
                  wakeAt: addMs(now, action.delayMs ?? SCRIPTED_WORKFLOW_RETRY_DELAY_MS),
                },
              ];
            }
            const probe = launchClaim(run.runId, latest);
            if (this.#launch.hold(probe) === "busy") {
              this.#settle(run.runId, step.seq, attempt.attempt, {
                outcome: "failed",
                failure: "output-busy",
              });
              return "again";
            }
            this.#launch.release(probe);
          }
        }
        return this.#reclaim(run, step, attempt, latest, now);
      }
    }
  }

  /**
   * Claims the latest claim's slot again after it went unsent. A new Code
   * thread whose earlier claim never linked it may have left a checkout
   * behind, so its creation is recovered first, by the thread id: the thread
   * already exists (`bound`) or nothing is left (`clear`), and the claim is
   * made; a folder still there pauses the run as `checkout-pending`; a record
   * that cannot be read records nothing and looks again after the retry delay.
   * This sits in the driver, not the receiver, so no caller can recover under
   * an erasure barrier: there the claim waits on the erasure instead.
   */
  async #reclaim(
    run: ScriptedWorkflowFoldedRun,
    step: ScriptedWorkflowFoldedStep,
    attempt: ScriptedWorkflowFoldedAttempt,
    latest: ScriptedWorkflowFoldedClaim,
    now: UtcTimestamp,
  ): Promise<"again" | Array<{ readonly wait: string; readonly wakeAt?: string }>> {
    const threadId = this.#unlinkedCodeCreation(run, step, attempt);
    if (threadId !== undefined && this.#launch.recoverCreation !== undefined) {
      if (
        this.#ownership.erasingRun(run) ||
        this.#ownership.attemptThreadErasing(run, step.seq, attempt.attempt)
      )
        return [{ wait: "erasure" }];
      const recovered = await this.#launch
        .recoverCreation(threadId)
        .catch((): ScriptedWorkflowCreationRecovery => ({ status: "read-failed" }));
      if (recovered.status === "pending") {
        return this.#pause(run.runId, "checkout-pending", checkoutPendingMessage(recovered), {
          seq: step.seq,
          attempt: attempt.attempt,
          slot: latest.slot,
          remainingMs: remainingOf(attempt.deadline, now),
        })
          ? "again"
          : [];
      }
      if (recovered.status === "read-failed") {
        return [{ wait: "evidence", wakeAt: addMs(now, SCRIPTED_WORKFLOW_RETRY_DELAY_MS) }];
      }
    }
    return this.#claim(run.runId, step.seq, attempt.attempt, latest.slot) ? "again" : [];
  }

  /**
   * The new checkout thread an attempt claimed and never linked, when it has one:
   * its creation may have stopped partway. A step that continues another
   * step's thread, a Work step, and a linked thread have none.
   */
  #unlinkedCodeCreation(
    run: ScriptedWorkflowFoldedRun,
    step: ScriptedWorkflowFoldedStep,
    attempt: ScriptedWorkflowFoldedAttempt,
  ): string | undefined {
    if (step.kind !== "agent") return undefined;
    const request = readAgentRequest(step.request);
    if (request === undefined || request.thread !== undefined) return undefined;
    if (!attempt.claims.some((claim) => claim.identity.mode === THREAD_ROUTE.checkout))
      return undefined;
    if (
      this.#store.projection.link(
        scriptedWorkflowThreadLinkId(run.runId, step.seq, attempt.attempt),
      ) !== undefined
    )
      return undefined;
    return scriptedWorkflowNewThreadId(run.runId, step.seq, attempt.attempt);
  }

  #ownObligationOnThread(
    run: ScriptedWorkflowFoldedRun,
    threadId: string,
    latest: ScriptedWorkflowFoldedClaim,
  ): boolean {
    return allClaims(run).some((claim) => {
      if (claim === latest || !isScriptedWorkflowDrainObligation(claim)) return false;
      const step = run.steps[claim.seq - 1];
      const attempt = step?.attempts.find((candidate) => candidate.attempt === claim.attempt);
      return (
        step !== undefined &&
        attempt !== undefined &&
        this.#threadOf(run, step, attempt) === threadId
      );
    });
  }

  /**
   * Claims a slot in one transaction: reads the run again, checks admission
   * from current records, and appends `launch-claimed` with the launch's full
   * identity. The send runs after the commit, in the background.
   */
  #claim(runId: string, seq: number, attemptNo: number, slot: string): boolean {
    const now = this.#store.now();
    let claimed: { readonly claim: ScriptedWorkflowLaunchClaim } | undefined;
    let changed = false;
    const write = () =>
      this.#store.transaction(() => {
        const run = this.#store.readRun(runId);
        if (
          this.#closed ||
          run === undefined ||
          scriptedWorkflowRunStatus(run) !== "running" ||
          this.overlay(run) !== "none"
        )
          return;
        if (
          this.#ownership.erasingRun(run) ||
          this.#ownership.attemptThreadErasing(run, seq, attemptNo)
        )
          return;
        const open = openScriptedWorkflowStep(run);
        if (open === undefined || open.step.seq !== seq || open.attempt.attempt !== attemptNo)
          return;
        const { step, attempt } = open;
        const latest = attempt.claims.at(-1);
        if (
          latest !== undefined &&
          latest.slot === slot &&
          isScriptedWorkflowDrainObligation(latest)
        )
          return;
        const claimNo = attempt.claims.filter((claim) => claim.slot === slot).length + 1;
        const ref: ScriptedWorkflowClaimRef = {
          runId,
          seq,
          attempt: attemptNo,
          slot,
          claim: claimNo,
        };
        const remainingMs = remainingOf(attempt.deadline, now);
        const pauseAt = (reason: ScriptedWorkflowPauseReason, message: string) => {
          this.#store.appendRun(run, [
            {
              name: "paused",
              payload: {
                reason,
                seq,
                attempt: attemptNo,
                slot,
                message,
                ...(remainingMs === undefined ? {} : { remainingMs }),
              },
            },
          ]);
          changed = true;
        };
        if (
          slot.startsWith("continuation-") &&
          this.#policy.predecessorHolds?.(run, ref, "before-acceptance") === false
        ) {
          pauseAt(
            "continuation-superseded",
            "Another turn ran on the thread after the stopped one.",
          );
          return;
        }
        const facts = this.#policy.liveFacts(run, ref);
        if (facts !== "hold") {
          pauseAt(
            facts === "authority" ? "authority-changed" : facts,
            facts === "authority"
              ? "A fact the workflow was approved with no longer holds."
              : facts === "plan-mode"
                ? "The step's thread has Plan access."
                : "The step's thread changed since the workflow was approved.",
          );
          return;
        }
        if (this.#treeAgentTurns(run) >= this.#policy.limits().agentTurnsPerRun) {
          pauseAt("limit", "The run reached its agent-turn limit.");
          return;
        }
        if (this.#policy.refusesUnattended?.(run) === true) {
          this.#store.appendRun(
            run,
            settleDrafts(step, attemptNo, { outcome: "failed", failure: "unattended-refused" }),
          );
          changed = true;
          return;
        }
        const seed = `scripted-workflow-launch:${runId}:${seq}:${attemptNo}:${slot}:${claimNo}`;
        const identity: ScriptedWorkflowLaunchIdentity =
          this.#launch.modeOf?.(String(run.started.projectId)) === THREAD_ROUTE.checkout
            ? {
                mode: THREAD_ROUTE.checkout,
                operationId: deterministicUuid(`${seed}:operation`),
                sessionId: deterministicUuid(`${seed}:session`),
              }
            : {
                mode: THREAD_ROUTE.folder,
                requestId: deterministicUuid(`${seed}:request`),
                turnId: deterministicUuid(`${seed}:turn`),
              };
        this.#store.appendRun(run, [
          { name: "launch-claimed", payload: { ...claimFields(ref), identity } },
        ]);
        claimed = { claim: { ...ref, identity } };
      });
    try {
      write();
    } catch (error) {
      if (!isRace(error)) throw error;
      this.#store.reloadRun(runId);
      return true;
    }
    if (claimed !== undefined) {
      this.#launchClaim(claimed.claim);
      return true;
    }
    return changed;
  }

  #treeAgentTurns(run: ScriptedWorkflowFoldedRun): number {
    let total = 0;
    for (const runId of this.#store.projection.runIds()) {
      const other = this.#store.readRun(runId);
      if (
        other !== undefined &&
        String(other.started.rootRunId) === String(run.started.rootRunId)
      ) {
        total += other.agentTurnsReserved;
      }
    }
    return total;
  }

  #threadOf(
    run: ScriptedWorkflowFoldedRun,
    step: ScriptedWorkflowFoldedStep,
    attempt: ScriptedWorkflowFoldedAttempt,
  ): string | undefined {
    return scriptedWorkflowAttemptThreadId(
      this.#store.projection,
      run.runId,
      step.seq,
      attempt.attempt,
    );
  }

  /** A purge erased the thread this attempt runs on, and recorded it. */
  #attemptThreadPurged(
    run: ScriptedWorkflowFoldedRun,
    step: ScriptedWorkflowFoldedStep,
    attempt: ScriptedWorkflowFoldedAttempt,
  ): boolean {
    const threadId = this.#threadOf(run, step, attempt);
    return threadId !== undefined && this.#launch.threadPurged?.(threadId) === true;
  }

  /** Thread, link, hold and send for a committed claim; its answer is recorded as evidence. */
  #launchClaim(claim: ScriptedWorkflowLaunchClaim): void {
    const key = claimKey(claim);
    const send = (async () => {
      if (this.#closed) return;
      const run = this.#store.readRun(claim.runId);
      const step = run?.steps[claim.seq - 1];
      const request = step === undefined ? undefined : readAgentRequest(step.request);
      if (run === undefined || step === undefined || request === undefined) return;
      let threadId: string;
      if (request.thread !== undefined) {
        const parts = readScriptedWorkflowThreadRef(request.thread);
        const link = this.#store.projection.link(
          scriptedWorkflowThreadLinkId(parts.runId, parts.seq, parts.attempt),
        );
        if (link === undefined) {
          this.#recordUnsent(
            claim,
            "answer",
            "turn-refused",
            "The step's thread was purged.",
            "thread-purged",
          );
          return;
        }
        threadId = link.workflowLinkedThreadId;
      } else {
        threadId = scriptedWorkflowNewThreadId(claim.runId, claim.seq, claim.attempt);
      }
      const controller = new AbortController();
      this.#creationAborts.set(key, controller);
      const prepared = await this.#launch.prepareThread({
        claim,
        threadId,
        continued: request.thread !== undefined,
        projectId: String(run.started.projectId),
        request,
        run,
        fence: (phase) => this.#ownership.admissionCurrent(claim, phase),
        signal: controller.signal,
      });
      if (prepared.status === "fenced") {
        this.#recordFenced(claim, prepared.recorded);
        return;
      }
      if (prepared.status === "checkout-pending") {
        // The claim is unsent and the run pauses in one append; Continue claims
        // again, and recovery runs before the thread is created again.
        this.#recordUnsent(
          claim,
          "answer",
          "unknown",
          checkoutPendingMessage({ folders: prepared.folders, kept: [] }),
          undefined,
          "checkout-pending",
        );
        return;
      }
      if (prepared.status === "read-failed") {
        this.#creationReadWaits.set(
          key,
          addMs(this.#store.now(), SCRIPTED_WORKFLOW_RETRY_DELAY_MS),
        );
        return;
      }
      if (prepared.status === "refused") {
        this.#recordUnsent(
          claim,
          "answer",
          scriptedWorkflowRefusalReason({ from: "receiver", answer: prepared.answer }),
          prepared.message,
        );
        return;
      }
      // The host stopped while the thread was prepared: the next host finds
      // the claim without evidence and settles it from the journal.
      if (this.#closed) return;
      this.#recordLink(claim, threadId, String(run.started.projectId));
      if (this.#launch.hold(claim) === "busy") {
        this.#recordUnsent(claim, "answer", "output-busy");
        return;
      }
      const answer = await this.#launch.send({
        claim,
        threadId,
        request,
        run,
        fence: (phase) => this.#ownership.admissionCurrent(claim, phase),
      });
      switch (answer.status) {
        case "accepted":
          this.#appendFresh(claim.runId, (fresh) => {
            const current = findClaim(fresh, claim);
            if (
              current === undefined ||
              current.accepted !== undefined ||
              current.unsent !== undefined
            )
              return undefined;
            return [
              {
                name: "launch-accepted",
                payload: {
                  ...claimFields(claim),
                  receipt: receiptOf(claim.identity),
                  acceptedAt: answer.acceptedAt,
                },
              },
            ];
          });
          return;
        case "refused":
          this.#recordUnsent(
            claim,
            "answer",
            scriptedWorkflowRefusalReason({ from: "receiver", answer: answer.answer }),
            answer.message,
          );
          return;
        case "fenced":
          this.#recordFenced(claim, answer.recorded);
          return;
      }
    })()
      .catch(() => {
        // A send that threw has no answer; its evidence is looked up once nothing is in flight.
      })
      .finally(() => {
        this.#creationAborts.delete(key);
        this.#inFlight.delete(key);
        this.#wake(claim.runId);
      });
    this.#inFlight.set(key, send);
  }

  /**
   * A refusal by the fence, at creation or at admission: the claim is unsent
   * with the fence's journaled cause. A refusal in preparation has an accepted
   * turn, so nothing more is recorded here.
   */
  #recordFenced(claim: ScriptedWorkflowLaunchClaim, recorded: boolean): void {
    const current = this.#store.readRun(claim.runId);
    const refused = current === undefined ? undefined : findClaim(current, claim)?.refused;
    // A refusal the fence could not record leaves nothing journaled: the claim is decided again.
    const reason =
      recorded && refused !== undefined
        ? scriptedWorkflowRefusalReason({ from: "fence", cause: refused.cause })
        : "unknown";
    if (refused?.phase === "preparation") return;
    this.#recordUnsent(claim, "answer", reason);
  }

  #recordLink(claim: ScriptedWorkflowClaimRef, threadId: string, projectId: string): void {
    const linkId = scriptedWorkflowThreadLinkId(claim.runId, claim.seq, claim.attempt);
    if (this.#store.projection.link(linkId) !== undefined) return;
    try {
      this.#store.appendThreadLink(linkId, {
        workflowLinkedThreadId: threadId,
        runId: toRunId(claim.runId),
        projectId: toProjectId(projectId),
        seq: claim.seq,
        attempt: claim.attempt,
      });
    } catch (error) {
      if (!isRace(error)) throw error;
    }
  }

  /**
   * `launch-unsent` with its proof and reason, and in the same transaction the
   * refusal map's pause or settlement when the claim is still the current
   * attempt's latest. The claim's turn goes back to the count.
   */
  #recordUnsent(
    claim: ScriptedWorkflowLaunchClaim,
    proof: "answer" | "absent",
    reason: ScriptedWorkflowRefusalReason,
    message?: string,
    failure?: ScriptedWorkflowTryOutcome,
    pauseAs?: ScriptedWorkflowPauseReason,
  ): boolean {
    const now = this.#store.now();
    const appended = this.#appendFresh(claim.runId, (run) => {
      const current = findClaim(run, claim);
      if (current === undefined) return undefined;
      const evidence = classifyScriptedWorkflowClaim(current);
      if (evidence.kind !== "none" && evidence.kind !== "refused-at-admission") return undefined;
      const drafts: ScriptedWorkflowRunEventDraft[] = [
        {
          name: "launch-unsent",
          payload: {
            ...claimFields(claim),
            proof,
            reason,
            ...(message === undefined
              ? {}
              : { message: fitRedactedText(message, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES) }),
          },
        },
      ];
      const open = openScriptedWorkflowStep(run);
      const isLatest =
        open !== undefined &&
        open.step.seq === claim.seq &&
        open.attempt.attempt === claim.attempt &&
        open.attempt.claims.at(-1) === current;
      if (!isLatest || scriptedWorkflowRunStatus(run) !== "running") return drafts;
      if (failure !== undefined)
        return [
          ...drafts,
          ...settleDrafts(open.step, claim.attempt, { outcome: "failed", failure }),
        ];
      const action: ScriptedWorkflowRefusalAction =
        pauseAs === undefined
          ? SCRIPTED_WORKFLOW_REFUSAL_ACTIONS[reason]
          : { action: "pause", reason: pauseAs };
      if (action.action === "pause") {
        const remainingMs = remainingOf(open.attempt.deadline, now);
        drafts.push({
          name: "paused",
          payload: {
            reason: action.reason,
            seq: claim.seq,
            attempt: claim.attempt,
            slot: claim.slot,
            message:
              (message === undefined
                ? undefined
                : fitRedactedText(message, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES)) ??
              "The step's turn was refused.",
            ...(remainingMs === undefined ? {} : { remainingMs }),
          },
        });
      } else if (action.action === "settle-timed-out") {
        drafts.push(
          ...settleDrafts(open.step, claim.attempt, { outcome: "timed-out", failure: "timed-out" }),
        );
      } else if (action.action === "fail-step") {
        drafts.push(
          ...settleDrafts(open.step, claim.attempt, { outcome: "failed", failure: action.failure }),
        );
      }
      return drafts;
    });
    if (appended !== undefined) this.#release(claim);
    return appended !== undefined;
  }

  /** An uncertain launch settles its step `unknown` and pauses the run, in one transaction. */
  #recordUncertain(claim: ScriptedWorkflowLaunchClaim, message: string): boolean {
    return (
      this.#appendFresh(claim.runId, (run) => {
        const current = findClaim(run, claim);
        if (current === undefined || current.uncertain !== undefined) return undefined;
        const drafts: ScriptedWorkflowRunEventDraft[] = [
          {
            name: "launch-uncertain",
            payload: {
              ...claimFields(claim),
              message: fitRedactedText(message, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
            },
          },
        ];
        const open = openScriptedWorkflowStep(run);
        if (
          open !== undefined &&
          open.step.seq === claim.seq &&
          open.attempt.attempt === claim.attempt &&
          run.cancel === undefined &&
          run.ended === undefined
        ) {
          drafts.push(...settleDrafts(open.step, claim.attempt, { outcome: "unknown" }));
        }
        return drafts;
      }) !== undefined
    );
  }

  #recordPurged(claim: ScriptedWorkflowLaunchClaim): boolean {
    return this.#recordUnsent(
      claim,
      "absent",
      "unknown",
      "The step's thread was purged.",
      "thread-purged",
    );
  }

  async #readReply(
    runId: string,
    attempt: ScriptedWorkflowFoldedAttempt,
  ): Promise<
    | {
        readonly status: "read";
        readonly reply?: { readonly text: string; readonly truncated: boolean };
      }
    | { readonly status: "read-failed" }
  > {
    for (let index = attempt.claims.length - 1; index >= 0; index -= 1) {
      const claim = attempt.claims[index];
      if (
        claim === undefined ||
        claim.ended === undefined ||
        claim.ended.payload.outcome === "refused"
      )
        continue;
      const lookup = await this.#lookup(launchClaim(runId, claim));
      if (lookup.status === "read-failed") return { status: "read-failed" };
      if (lookup.status !== "found" || lookup.reply === undefined) return { status: "read" };
      const whole = redactScriptedWorkflowText(lookup.reply.text);
      const text = fitRedactedText(whole, MAX_SCRIPTED_WORKFLOW_REPLY_BYTES);
      return {
        status: "read",
        reply: {
          text,
          truncated: lookup.reply.truncated || text.length < whole.length,
        },
      };
    }
    return { status: "read" };
  }

  /** A lookup that throws says nothing about the turn, so it reads as a failed read. */
  async #lookup(ref: ScriptedWorkflowLaunchClaim): Promise<ScriptedWorkflowLookupAnswer> {
    try {
      return await this.#launch.lookup(ref);
    } catch {
      return { status: "read-failed" };
    }
  }

  #settle(runId: string, seq: number, attempt: number, settled: SettleFields): void {
    const appended = this.#appendFresh(runId, (run) => {
      // A cancel settles the step itself, as `cancelled`, once its turns have drained.
      if (run.cancel !== undefined || run.ended !== undefined) return undefined;
      const open = openScriptedWorkflowStep(run);
      if (open === undefined || open.step.seq !== seq || open.attempt.attempt !== attempt)
        return undefined;
      // Read in the builder, so every retry of the append reads the marks again.
      return [
        ...(open.step.kind === "agent" && settled.outcome === "done"
          ? this.#agentSettlementMarks(run, open.step, open.attempt)
          : []),
        ...settleDrafts(open.step, attempt, settled),
      ];
    });
    if (appended !== undefined) this.#releaseSettled(runId, seq, attempt);
  }

  /**
   * The mark an agent step's reply brings into the run, before the script
   * sees it. The step's thread may hold outside content now; or a person may
   * have cleared its mark at or after the attempt's first claim, which can
   * remove a mark the reply was written under, since a clear is refused only
   * while a turn runs. The first claim, not the acceptance, bounds it: output
   * can be recorded before the acceptance is, and Code's acceptance time
   * falls back to the clock when its record cannot be read. A reply that could
   * not be read never reaches the script, and a mark that cannot be read
   * answers marked.
   *
   * Agent settlements that carry no reply or value (failed, timed out,
   * cancelled, unknown, and those recorded outside `#settle`) bring no agent
   * text into the run and so mark nothing; one that starts carrying a value
   * needs this mark too.
   */
  #agentSettlementMarks(
    run: ScriptedWorkflowFoldedRun,
    step: ScriptedWorkflowFoldedStep,
    attempt: ScriptedWorkflowFoldedAttempt,
  ): ReadonlyArray<ScriptedWorkflowRunEventDraft> {
    if (run.outsideContent) return [];
    const threadId = this.#threadOf(run, step, attempt);
    const firstClaimedAt = attempt.claims[0]?.claimedAt;
    const marked =
      threadId === undefined ||
      firstClaimedAt === undefined ||
      this.#outsideContent.threadMarked(threadId) ||
      this.#outsideContent.clearedSince(threadId, firstClaimedAt);
    return marked ? [{ name: "outside-content", payload: { source: "agent-settlement" } }] : [];
  }

  /**
   * Once a step settles, its claims give up what they still hold. A Code
   * turn a restart cut off keeps the person's queued messages held until its
   * step settles, and a step that settles on output the cut-off turn already
   * submitted ends no further claim that would let them go.
   */
  #releaseSettled(runId: string, seq: number, attempt: number): void {
    const claims =
      this.#store
        .readRun(runId)
        ?.steps[seq - 1]?.attempts.find((candidate) => candidate.attempt === attempt)?.claims ?? [];
    for (const claim of claims) {
      if (claim.identity.mode !== "child" && !isScriptedWorkflowDrainObligation(claim))
        this.#release(launchClaim(runId, claim));
    }
  }

  #pause(
    runId: string,
    reason: ScriptedWorkflowPauseReason,
    message: string,
    at: {
      readonly seq?: number;
      readonly attempt?: number;
      readonly slot?: string;
      readonly remainingMs?: number | undefined;
    } = {},
  ): boolean {
    this.#stopActivation(runId);
    return (
      this.#appendFresh(runId, (run) => {
        if (run.pause !== undefined || run.ended !== undefined || run.cancel !== undefined)
          return undefined;
        return [
          {
            name: "paused",
            payload: {
              reason,
              message: fitRedactedText(message, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
              ...(at.seq === undefined ? {} : { seq: at.seq }),
              ...(at.attempt === undefined ? {} : { attempt: at.attempt }),
              ...(at.slot === undefined ? {} : { slot: at.slot }),
              ...(at.remainingMs === undefined ? {} : { remainingMs: at.remainingMs }),
            },
          },
        ];
      }) !== undefined
    );
  }

  /** A due scheduled continue, if the pause it answers is still current. */
  #continueAtReset(run: ScriptedWorkflowFoldedRun): boolean {
    const pause = run.pause;
    if (pause === undefined || pause.scheduled === undefined) return false;
    const { seq, attempt, slot } = pause.payload;
    if (seq !== undefined && attempt !== undefined && slot !== undefined) {
      const ref = { runId: run.runId, seq, attempt, slot, claim: 1 };
      if (this.#policy.predecessorHolds?.(run, ref, "before-acceptance") === false) {
        // The continuation is superseded: the scheduled continue is dropped with a new pause.
        return (
          this.#appendFresh(run.runId, (fresh) =>
            fresh.pause?.version === pause.version
              ? [
                  {
                    name: "paused",
                    payload: {
                      reason: "continuation-superseded",
                      seq,
                      attempt,
                      message: "Another turn ran on the thread after the stopped one.",
                    },
                  },
                ]
              : undefined,
          ) !== undefined
        );
      }
    }
    const now = this.#store.now();
    return (
      this.#appendFresh(run.runId, (fresh) => {
        if (fresh.pause?.version !== pause.version) return undefined;
        return [
          {
            name: "continued",
            payload: {
              pausedAt: pause.version,
              cause: "usage-reset",
              action: "continuation-turn",
              ...(seq === undefined ? {} : { seq }),
              ...(attempt === undefined ? {} : { attempt }),
              ...(slot === undefined ? {} : { slot }),
              ...(pause.payload.remainingMs === undefined
                ? {}
                : { deadline: addMs(now, pause.payload.remainingMs) }),
            },
          },
        ];
      }) !== undefined
    );
  }

  // -------------------------------------------------------------------------
  // Child runs

  /** The child run the attempt's claim names, if it claimed one. */
  #claimedChildOf(attempt: ScriptedWorkflowFoldedAttempt): string | undefined {
    const identity = attempt.claims.at(-1)?.identity;
    return identity?.mode === "child" ? String(identity.childRunId) : undefined;
  }

  /**
   * Starts the child an open `start` step asks for. The checks that need a
   * file read come first, because a claim is one synchronous transaction; the
   * claim then reads the child's workflow again and refuses to go on if it
   * changed in between. A child that cannot start fails the step with its
   * cause named. Returns whether the journal changed.
   */
  async #startChild(
    run: ScriptedWorkflowFoldedRun,
    seq: number,
    attemptNo: number,
  ): Promise<boolean> {
    const step = run.steps[seq - 1];
    const request = step === undefined ? undefined : readScriptedWorkflowStartRequest(step.request);
    if (request === undefined) {
      this.#failRun(run.runId, {
        kind: "invalid-arguments",
        message: "The start step's request cannot be read.",
        seq,
      });
      return true;
    }
    const refuse = (cause: ScriptedWorkflowChildRefusal): true => {
      this.#settle(run.runId, seq, attemptNo, {
        outcome: "failed",
        failure: "failed",
        reason: fitRedactedText(
          scriptedWorkflowChildRefusalReason(request.workflow, cause),
          MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES,
        ),
      });
      return true;
    };
    const plan = planScriptedWorkflowChild({
      projection: this.#store.projection,
      parent: run,
      workflow: request.workflow,
    });
    if (plan.status === "refused") return refuse(plan.cause);
    if (this.#childFile !== undefined) {
      const file = await this.#childFile(String(run.started.projectId), request.workflow);
      const refusal = scriptedWorkflowChildFileRefusal(file, plan.enabled.sourceDigest);
      if (refusal !== undefined) return refuse(refusal);
    }
    const outcome = this.#claimChild(run.runId, seq, attemptNo, request, plan.revisionId);
    if (outcome.status === "refused") return refuse(outcome.cause);
    if (outcome.status === "claimed") this.#wake(outcome.childRunId);
    return outcome.status !== "unchanged";
  }

  /**
   * One transaction: the parent's `launch-claimed` naming the child, and the
   * child's `run-started` and `run-admitted`. A child takes no queue slot and
   * reserves no agent turn, so nothing here counts against the tree.
   */
  #claimChild(
    runId: string,
    seq: number,
    attemptNo: number,
    request: { readonly workflow: string; readonly input: unknown },
    checkedRevisionId: string,
  ):
    | { readonly status: "claimed"; readonly childRunId: string }
    | { readonly status: "refused"; readonly cause: ScriptedWorkflowChildRefusal }
    | { readonly status: "unchanged" | "changed" } {
    let answer:
      | { readonly status: "claimed"; readonly childRunId: string }
      | { readonly status: "refused"; readonly cause: ScriptedWorkflowChildRefusal }
      | { readonly status: "unchanged" | "changed" } = { status: "unchanged" };
    try {
      this.#store.transaction(() => {
        const run = this.#store.readRun(runId);
        if (
          this.#closed ||
          run === undefined ||
          scriptedWorkflowRunStatus(run) !== "running" ||
          this.overlay(run) !== "none" ||
          this.#ownership.erasingRun(run) ||
          this.#ownership.refusesStart(String(run.started.projectId))
        )
          return;
        const open = openScriptedWorkflowStep(run);
        if (
          open === undefined ||
          open.step.seq !== seq ||
          open.attempt.attempt !== attemptNo ||
          open.attempt.claims.length > 0
        )
          return;
        const plan = planScriptedWorkflowChild({
          projection: this.#store.projection,
          parent: run,
          workflow: request.workflow,
        });
        if (plan.status === "refused") {
          answer = plan;
          return;
        }
        // The file was checked against another revision: look again before claiming.
        if (plan.revisionId !== checkedRevisionId) {
          answer = { status: "changed" };
          return;
        }
        const canonical = canonicalizeScriptedWorkflowJson(request.input);
        if (canonical.status !== "canonical") {
          answer = { status: "refused", cause: "not-enabled" };
          return;
        }
        let attenuated:
          | {
              readonly snapshot: ScriptedWorkflowApprovalSnapshot;
              readonly factsDigest: string;
              readonly approvalDigest: string;
            }
          | undefined;
        if (plan.attenuated) {
          const approved = this.#childApproval?.({
            parent: run,
            definitionId: plan.definitionId,
            revisionId: plan.revisionId,
            level: plan.level,
          });
          if (approved === undefined || approved.status === "refused") {
            answer = { status: "refused", cause: "authority" };
            return;
          }
          attenuated = approved;
        }
        const childRunId = scriptedWorkflowChildRunId(runId, seq, attemptNo);
        const ref: ScriptedWorkflowClaimRef = {
          runId,
          seq,
          attempt: attemptNo,
          slot: open.attempt.dueSlot,
          claim: 1,
        };
        this.#store.appendRun(run, [
          {
            name: "launch-claimed",
            payload: {
              ...claimFields(ref),
              identity: { mode: "child", childRunId: toRunId(childRunId) },
            },
          },
        ]);
        this.#store.appendRun({ runId: childRunId, version: 0 }, [
          {
            name: "run-started",
            payload: {
              projectId: plan.enabled.projectId,
              definitionId: plan.enabled.definitionId,
              revisionId: plan.enabled.revisionId,
              authorizationEpoch: plan.epoch,
              approvalDigest: attenuated?.approvalDigest ?? plan.enabled.approvalDigest,
              workflow: plan.enabled.name,
              runLevel: plan.level,
              rootRunId: run.started.rootRunId,
              parentRunId: toRunId(runId),
              parentSeq: seq,
              parentAttempt: attemptNo,
              ancestors: plan.ancestors,
              origin: "parent",
              input: request.input,
              requestDigest: scriptedWorkflowDigest(canonical.text),
              ...(run.outsideContent ? { outsideContent: "inherited" as const } : {}),
              ...(attenuated === undefined
                ? {}
                : {
                    attenuated: {
                      snapshot: attenuated.snapshot,
                      factsDigest: attenuated.factsDigest,
                    },
                  }),
            },
          },
          { name: "run-admitted", payload: {} },
        ]);
        answer = { status: "claimed", childRunId };
      });
    } catch (error) {
      if (!isRace(error)) throw error;
      this.#store.reloadRun(runId);
      this.#store.reloadRun(scriptedWorkflowChildRunId(runId, seq, attemptNo));
      return { status: "changed" };
    }
    return answer;
  }

  /**
   * What ending a child does to its parent: the open `start` step it was
   * claimed for settles, `cancelled` once the parent asked to stop, and a
   * marked child marks its parent before the result reaches the script.
   * Nothing when the parent is no longer waiting for this child.
   */
  #startSettlement(
    parent: ScriptedWorkflowFoldedRun,
    child: ScriptedWorkflowFoldedRun,
  ): ReadonlyArray<ScriptedWorkflowRunEventDraft> | undefined {
    if (parent.ended !== undefined) return undefined;
    const open = openScriptedWorkflowStep(parent);
    if (
      open === undefined ||
      open.step.kind !== "start" ||
      open.step.seq !== child.started.parentSeq ||
      open.attempt.attempt !== child.started.parentAttempt ||
      this.#claimedChildOf(open.attempt) !== child.runId
    )
      return undefined;
    return [
      ...(child.outsideContent && !parent.outsideContent
        ? [{ name: "outside-content" as const, payload: { source: "child-result" as const } }]
        : []),
      {
        name: "step-settled",
        payload: {
          seq: open.step.seq,
          attempt: open.attempt.attempt,
          outcome: parent.cancel === undefined ? "done" : "cancelled",
        },
      },
    ];
  }

  /** A start step's child end, for the script's recorded result. */
  #childEndOf(run: ScriptedWorkflowFoldedRun, seq: number): ScriptedWorkflowRunEnded | undefined {
    const step = run.steps[seq - 1];
    if (step?.kind !== "start") return undefined;
    const attempt = step.attempts.at(-1);
    const child = attempt === undefined ? undefined : this.#claimedChildOf(attempt);
    return child === undefined ? undefined : this.#store.readRun(child)?.ended?.payload;
  }

  /**
   * Ends a run. Its `run-ended` and, for a child, its parent's settlement of
   * the `start` step commit together, so a parent never waits on a child that
   * has ended. Builds from the run as it is now and tries again when it loses
   * a race. Returns whether the run ended here.
   */
  #endRun(
    runId: string,
    build: (
      run: ScriptedWorkflowFoldedRun,
    ) => ReadonlyArray<ScriptedWorkflowRunEventDraft> | undefined,
  ): boolean {
    let parentRunId: string | undefined;
    let ended = false;
    for (let tries = 0; tries < 4 && !ended; tries += 1) {
      const run = this.#store.readRun(runId);
      if (run === undefined) return false;
      const drafts = build(run);
      if (drafts === undefined || drafts.length === 0) return false;
      parentRunId =
        run.started.parentRunId === undefined ? undefined : String(run.started.parentRunId);
      const parent = parentRunId === undefined ? undefined : this.#store.readRun(parentRunId);
      const settlement = parent === undefined ? undefined : this.#startSettlement(parent, run);
      try {
        this.#store.transaction(() => {
          this.#store.appendRun(run, drafts);
          if (parent !== undefined && settlement !== undefined) {
            this.#store.appendRun(parent, settlement);
          }
        });
        ended = true;
      } catch (error) {
        if (!isRace(error)) throw error;
        this.#store.reloadRun(runId);
        if (parentRunId !== undefined) this.#store.reloadRun(parentRunId);
      }
    }
    if (!ended) return false;
    this.#releaseAll(runId);
    this.#track(this.admitQueued());
    if (parentRunId !== undefined) this.#wake(parentRunId);
    return true;
  }

  // -------------------------------------------------------------------------
  // Cancel

  async #finishCancel(
    run: ScriptedWorkflowFoldedRun,
  ): Promise<"again" | Array<{ readonly wait: string; readonly wakeAt?: string }>> {
    this.#stopActivation(run.runId);
    const command = this.#activeCommands.get(run.runId);
    if (command !== undefined) {
      command.controller.abort();
      return [{ wait: "command" }];
    }
    // A thread creation still in flight stops making what the cancel would only remove.
    for (const [key, controller] of this.#creationAborts) {
      if (key.startsWith(`${run.runId}:`)) controller.abort();
    }
    const waits: Array<{ readonly wait: string; readonly wakeAt?: string }> = [];
    for (const claim of allClaims(run)) {
      const evidence = classifyScriptedWorkflowClaim(claim);
      const needsRecord =
        (evidence.kind === "uncertain" && !evidence.recorded) ||
        (evidence.kind === "accepted" && !evidence.acceptanceRecorded);
      if (!isScriptedWorkflowDrainObligation(claim) && !needsRecord) continue;
      const observed = await this.#observe(run.runId, claim, true);
      if (observed === "appended") return "again";
      if (observed !== "nothing") waits.push(observed);
    }
    // A child still running is told to stop, and its end settles this step.
    const open = openScriptedWorkflowStep(run);
    const childId = open?.step.kind === "start" ? this.#claimedChildOf(open.attempt) : undefined;
    const child = childId === undefined ? undefined : this.#store.readRun(childId);
    if (child !== undefined && child.ended === undefined) {
      if (child.cancel === undefined) {
        this.#appendFresh(child.runId, (fresh) =>
          fresh.cancel !== undefined || fresh.ended !== undefined
            ? undefined
            : [{ name: "cancel-requested", payload: { cause: "parent" } }],
        );
      }
      this.#wake(child.runId);
      waits.push({ wait: "child" });
    }
    if (waits.length > 0) return waits;
    const cancel = run.cancel;
    if (cancel === undefined) return "again";
    const left = cancelLeftMessage(await this.#recoverForCancel(run));
    const appended = this.#endRun(run.runId, (fresh) => {
      if (fresh.ended !== undefined) return undefined;
      const drafts: ScriptedWorkflowRunEventDraft[] = [];
      const open = openScriptedWorkflowStep(fresh);
      if (open !== undefined) {
        drafts.push({
          name: "step-settled",
          payload: {
            seq: open.step.seq,
            attempt: open.attempt.attempt,
            outcome: "cancelled",
            ...(open.attempt.command?.progress.stage === "ended"
              ? { value: open.attempt.command.progress.result }
              : {}),
          },
        });
      }
      const failed = cancel.payload.cause === "run-failed";
      const given = failed ? cancel.payload.failure?.message : cancel.payload.reason;
      const reason =
        left === undefined
          ? given
          : fitRedactedText(
              given === undefined ? left : `${given} ${left}`,
              MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES,
            );
      drafts.push({
        name: "run-ended",
        payload: {
          outcome: failed ? "failed" : "cancelled",
          ...(reason === undefined ? {} : { reason }),
        },
      });
      return drafts;
    });
    if (appended) this.#cancelRecoveries.delete(run.runId);
    return appended ? "again" : [];
  }

  /**
   * At a cancel's end, asks once to recover every new checkout thread an attempt
   * claimed and never linked, so a folder a failed creation left is removed
   * now rather than at the next host start. The wait is bounded: a folder
   * that will not come off is named in the run's end, never waited on. Under
   * an erasure barrier nothing is recovered; the purge and the next host
   * start deal with the folder.
   */
  async #recoverForCancel(run: ScriptedWorkflowFoldedRun): Promise<ScriptedWorkflowLeftFolders> {
    const asked = this.#cancelRecoveries.get(run.runId);
    if (asked !== undefined) return asked;
    const recoverCreation = this.#launch.recoverCreation;
    const folders: string[] = [];
    const kept: string[] = [];
    this.#cancelRecoveries.set(run.runId, { folders, kept });
    if (recoverCreation === undefined || this.#ownership.erasingRun(run)) {
      return { folders, kept };
    }
    const threads: string[] = [];
    for (const step of run.steps) {
      for (const attempt of step.attempts) {
        if (this.#ownership.attemptThreadErasing(run, step.seq, attempt.attempt)) continue;
        const threadId = this.#unlinkedCodeCreation(run, step, attempt);
        if (threadId !== undefined) threads.push(threadId);
      }
    }
    const recoveries = threads.map(async (threadId) => {
      const recovered = await recoverCreation(threadId).catch(() => undefined);
      if (recovered?.status === "pending") {
        folders.push(...recovered.folders);
        kept.push(...recovered.kept);
      }
    });
    await within(Promise.all(recoveries), CANCEL_RECOVERY_TIMEOUT_MS);
    return { folders: [...folders], kept: [...kept] };
  }

  #failRun(runId: string, failure: ScriptedWorkflowRunFailure): void {
    this.#stopActivation(runId);
    this.#appendFresh(runId, (run) =>
      run.cancel !== undefined || run.ended !== undefined
        ? undefined
        : [
            {
              name: "cancel-requested",
              payload: {
                cause: "run-failed",
                // A message can quote a name or a path out of the script's own values.
                failure: {
                  ...failure,
                  message: fitRedactedText(failure.message, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
                },
              },
            },
          ],
    );
    this.#wake(runId);
  }

  /** At run end: every hold except a drain obligation's, which stays until its turn's end is recorded. */
  #releaseAll(runId: string): void {
    const run = this.#store.readRun(runId);
    if (run === undefined) return;
    for (const claim of allClaims(run)) {
      if (!isScriptedWorkflowDrainObligation(claim)) this.#release(launchClaim(runId, claim));
    }
  }

  /** After Retry or Run again: an uncertain claim of an earlier attempt gives up its hold. */
  #releaseSupersededUncertain(runId: string): void {
    const run = this.#store.readRun(runId);
    if (run === undefined) return;
    for (const claim of allClaims(run)) {
      const uncertain = classifyScriptedWorkflowClaim(claim).kind === "uncertain";
      if (
        uncertain &&
        !holdsWhileUncertain(run, claim) &&
        !isScriptedWorkflowDrainObligation(claim)
      ) {
        this.#release(launchClaim(runId, claim));
      }
    }
  }

  // -------------------------------------------------------------------------
  // Output admission

  /**
   * Admits a claim's submitted output in one transaction: the run and its
   * ancestors are live, this claim is still the step's current claim, and the
   * attempt's deadline has not passed. Validation and redaction happen in the
   * output port before this call.
   */
  /**
   * Accepts a step's output and, in the same record, whether the step's
   * thread holds outside content now: a person's clear or a purge before the
   * step settles cannot take that mark back. A claim with no thread to read
   * is marked.
   */
  admitOutput(
    claim: ScriptedWorkflowClaimRef,
    value: unknown,
  ): "accepted" | "expired" | "already-accepted" | "stale-output" | "not-recorded" {
    try {
      return this.#store.transaction(() => {
        const run = this.#store.readRun(claim.runId);
        const current = run === undefined ? undefined : findClaim(run, claim);
        if (run === undefined || current === undefined) return "stale-output";
        if (current.output !== undefined) {
          const before = canonicalizeScriptedWorkflowJson(current.output.value);
          const after = canonicalizeScriptedWorkflowJson(value);
          return before.status === "canonical" &&
            after.status === "canonical" &&
            before.text === after.text
            ? "accepted"
            : "already-accepted";
        }
        const open = openScriptedWorkflowStep(run);
        const latest = open?.attempt.claims.at(-1);
        if (
          run.cancel !== undefined ||
          run.ended !== undefined ||
          open === undefined ||
          latest !== current
        ) {
          return "stale-output";
        }
        if (hasScriptedWorkflowDeadlinePassed(this.#store.now(), open.attempt.deadline))
          return "expired";
        const threadId = scriptedWorkflowAttemptThreadId(
          this.#store.projection,
          claim.runId,
          claim.seq,
          claim.attempt,
        );
        const outsideContent =
          threadId === undefined || this.#outsideContent.threadMarked(threadId);
        this.#store.appendRun(run, [
          { name: "output-accepted", payload: { ...claimFields(claim), value, outsideContent } },
        ]);
        return "accepted";
      });
    } catch {
      return "not-recorded";
    } finally {
      this.#wake(claim.runId);
    }
  }

  // -------------------------------------------------------------------------
  // Commands

  /**
   * A person's command on a run. Its receipt commits in the command's own
   * transaction, only on success. A repeat from the same principal with the
   * same kind, target and value answers its first outcome after authority
   * is checked again; the id with anything else is `command-id-reused`.
   */
  command(command: ScriptedWorkflowCommand): ScriptedWorkflowCommandOutcome {
    if (
      command.commandId.length === 0 ||
      utf8Bytes(command.commandId) > MAX_SCRIPTED_WORKFLOW_KEY_BYTES
    ) {
      return { status: "refused", reason: "invalid-command-id" };
    }
    // Before the receipt's id is derived from it.
    if (scriptedWorkflowTextHoldsSecret(command.commandId)) {
      return { status: "refused", reason: "secret-in-control-value" };
    }
    const run = this.#store.readRun(command.runId);
    if (run === undefined) return { status: "refused", reason: "not-found" };
    if (!this.#authorizes(command.principal, String(run.started.projectId))) {
      return { status: "refused", reason: "unauthorized" };
    }
    if (command.kind === "reauthorize" && command.revisionId !== String(run.started.revisionId)) {
      return { status: "refused", reason: "wrong-revision" };
    }
    const receiptId = scriptedWorkflowReceiptId("command", command.commandId);
    const valueDigest = scriptedWorkflowDigest(
      command.kind === "answer" || command.kind === "withdraw"
        ? JSON.stringify([
            command.kind,
            command.runId,
            command.requestId,
            command.attempt,
            command.kind === "answer" ? command.choice : "",
            command.kind === "answer" ? (command.reason ?? "") : "",
            ...(command.kind === "answer" && command.commandConfirmation
              ? ["command-confirmation"]
              : []),
          ])
        : `${command.kind}:${command.runId}:${"pausedAt" in command ? String(command.pausedAt ?? "") : ""}:${
            command.kind === "cancel" ? (command.reason ?? "") : ""
          }${command.kind === "reauthorize" ? `:${command.revisionId}:${command.factsDigest}` : ""}`,
    );
    const answerFromReceipt = (): ScriptedWorkflowCommandOutcome | undefined => {
      const receipt = this.#store.projection.receipt(receiptId);
      if (receipt === undefined) return undefined;
      const p = receipt.payload;
      const sameTarget = p.target.kind === "run" && String(p.target.runId) === command.runId;
      const samePrincipal = isSamePrincipal(p.principal, command.principal);
      if (
        !sameTarget ||
        !samePrincipal ||
        p.kind !== command.kind ||
        p.valueDigest !== valueDigest
      ) {
        return { status: "refused", reason: "command-id-reused" };
      }
      return { status: "done", repeated: true, outcome: p.outcome };
    };
    const repeated = answerFromReceipt();
    if (repeated !== undefined) return repeated;

    if (command.kind === "answer" || command.kind === "withdraw") {
      // The question's own rules, not the pause's: an answer journals on a
      // Suspended or Revoked run, and nothing it causes runs until it can.
      const decided = this.#questionDrafts(run, command);
      if ("status" in decided) return decided;
      return this.#commit(run, command, receiptId, valueDigest, decided, answerFromReceipt);
    }
    if (run.ended !== undefined) return { status: "refused", reason: "ended" };
    const overlay = this.overlay(run);
    const answersPause =
      command.kind !== "cancel" && !(command.kind === "reauthorize" && overlay === "revoked");
    if (answersPause && (run.pause === undefined || command.pausedAt !== run.pause.version)) {
      return { status: "refused", reason: "pause-changed" };
    }
    if (
      !scriptedWorkflowCommandsAdmitted(run, overlay, this.#commandContext(run)).includes(
        command.kind,
      )
    ) {
      return { status: "refused", reason: "not-admitted" };
    }
    // Read in the same synchronous section as the append below, so the
    // approval the person reviewed is checked against the facts at commit.
    let approved: Extract<ScriptedWorkflowApprovalAnswer, { status: "approved" }> | undefined;
    if (command.kind === "reauthorize") {
      const answer = this.#approval?.(run, {
        principal: command.principal,
        factsDigest: command.factsDigest,
      });
      if (answer === undefined) return { status: "refused", reason: "not-admitted" };
      if (answer.status === "refused") {
        return {
          status: "refused",
          reason: answer.reason,
          ...(answer.facts === undefined ? {} : { facts: answer.facts }),
          ...(answer.factsDigest === undefined ? {} : { factsDigest: answer.factsDigest }),
        };
      }
      approved = answer;
    }
    const drafts = this.#commandDrafts(run, command, overlay, approved);
    if (drafts === undefined) return { status: "refused", reason: "not-admitted" };
    // A new approval is what the run may do from here on: it is kept whole or not at all.
    if (
      drafts.some(
        (draft) =>
          draft.name === "reauthorized" && scriptedWorkflowJsonHoldsSecret(draft.payload.snapshot),
      )
    ) {
      return { status: "refused", reason: "secret-in-control-value" };
    }
    return this.#commit(run, command, receiptId, valueDigest, drafts, answerFromReceipt);
  }

  /**
   * A signal for one wait. The checks run in the plan's order: the value, then
   * the receipt for `(runId, signalId)`, then whether `waitId` names the open
   * signal wait. A refused signal leaves no receipt, so the same id can be
   * sent again once its wait is open; a delivered one is a receipt, appended in
   * the settlement's own transaction. It journals while Workflows is off and
   * while the run is Suspended or Revoked, until the wait's deadline.
   */
  signal(command: ScriptedWorkflowSignalCommand): ScriptedWorkflowSignalOutcome {
    if (
      command.signalId.length === 0 ||
      utf8Bytes(command.signalId) > MAX_SCRIPTED_WORKFLOW_KEY_BYTES
    ) {
      return { status: "refused", reason: "invalid-signal-id" };
    }
    if (scriptedWorkflowTextHoldsSecret(command.signalId)) {
      return { status: "refused", reason: "secret-in-control-value" };
    }
    const value = readSignalValue(command.value);
    if (value.status === "refused") return value;
    const scope = `signal:${command.runId}`;
    const receiptId = scriptedWorkflowReceiptId(scope, command.signalId);
    for (let pass = 0; pass < 4; pass += 1) {
      const run = this.#store.readRun(command.runId);
      if (run === undefined) return { status: "refused", reason: "not-found" };
      if (
        command.principal.kind !== "agent" &&
        !this.#authorizes(command.principal, String(run.started.projectId))
      ) {
        return { status: "refused", reason: "unauthorized" };
      }
      const receipt = this.#store.projection.receipt(receiptId);
      if (receipt !== undefined) {
        const p = receipt.payload;
        const same =
          p.kind === "signal" &&
          p.target.kind === "wait" &&
          String(p.target.runId) === command.runId &&
          p.target.waitId === command.waitId &&
          isSamePrincipal(p.principal, command.principal) &&
          p.valueDigest === value.digest;
        return same
          ? { status: "done", repeated: true, outcome: p.outcome }
          : { status: "refused", reason: "signal-id-reused" };
      }
      const now = this.#store.now();
      const open = openScriptedWorkflowSignalWait(run, now);
      if (open === undefined || open.waitId !== command.waitId) {
        return { status: "refused", reason: "wait-not-open" };
      }
      let outcomeVersion = 0;
      // An agent's act never names a thread in an actor: `by` says whose it is.
      const actor =
        command.principal.kind === "agent"
          ? SCRIPTED_WORKFLOW_SYSTEM_ACTOR
          : principalActor(command.principal);
      try {
        // An agent's signal value comes from its thread; a person's names none.
        const marks: ReadonlyArray<ScriptedWorkflowRunEventDraft> =
          command.principal.kind === "agent" &&
          command.callerThreadId !== undefined &&
          !run.outsideContent &&
          this.#outsideContent.threadMarked(command.callerThreadId)
            ? [{ name: "outside-content", payload: { source: "signal" } }]
            : [];
        this.#store.transaction(() => {
          outcomeVersion = this.#store.appendRun(
            run,
            [
              ...marks,
              {
                name: "step-settled",
                payload: {
                  seq: open.step.seq,
                  attempt: open.attempt.attempt,
                  outcome: "done",
                  value: value.value,
                  signal: {
                    signalId: command.signalId,
                    waitId: open.waitId,
                    valueDigest: value.digest,
                    receivedAt: now,
                    ...(command.principal.kind === "agent" ? { by: { kind: "agent" } } : {}),
                  },
                },
              },
            ],
            actor,
          );
          this.#store.appendReceipt(
            receiptId,
            {
              scope,
              id: command.signalId,
              kind: "signal",
              principal: command.principal,
              target: { kind: "wait", runId: toRunId(command.runId), waitId: open.waitId },
              valueDigest: value.digest,
              projectId: run.started.projectId,
              runId: toRunId(command.runId),
              definitionId: run.started.definitionId,
              outcome: {
                aggregateType: SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
                aggregateId: command.runId,
                aggregateVersion: outcomeVersion,
              },
            },
            actor,
          );
        });
      } catch (error) {
        if (!isRace(error)) throw error;
        // Another writer moved the run or took the receipt: decide again from what it left.
        this.#store.reloadRun(command.runId);
        this.#store.reload(SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE, receiptId);
        continue;
      }
      this.#wake(command.runId);
      return {
        status: "done",
        repeated: false,
        outcome: {
          aggregateType: SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
          aggregateId: command.runId,
          aggregateVersion: outcomeVersion,
        },
      };
    }
    return { status: "refused", reason: "conflict" };
  }

  /**
   * The settlement an answer or a withdrawal journals, or why it is refused.
   * The question must be this exact one and still open: a later answer is
   * refused at the door and leaves no receipt.
   */
  #questionDrafts(
    run: ScriptedWorkflowFoldedRun,
    command: Extract<ScriptedWorkflowCommand, { readonly kind: "answer" | "withdraw" }>,
  ):
    | ReadonlyArray<ScriptedWorkflowRunEventDraft>
    | Extract<ScriptedWorkflowCommandOutcome, { readonly status: "refused" }> {
    const now = this.#store.now();
    const question = openScriptedWorkflowQuestion(run, now);
    if (
      question === undefined ||
      question.requestId !== command.requestId ||
      question.attempt.attempt !== command.attempt
    ) {
      return { status: "refused", reason: "not-open" };
    }
    const { seq } = question.step;
    const attempt = question.attempt.attempt;
    if (question.step.kind === "command") {
      const operationId = question.attempt.command?.operationId;
      if (
        operationId === undefined ||
        command.kind !== "answer" ||
        command.commandConfirmation !== true ||
        command.reason !== undefined ||
        (command.choice !== "Run" && command.choice !== "Skip")
      )
        return { status: "refused", reason: "invalid-answer" };
      return [
        {
          name: "command-progress",
          payload: {
            seq,
            attempt,
            operationId,
            progress: {
              stage: "answered",
              choice: command.choice,
              answeredAt: now as UtcTimestamp,
              by: command.principal,
            },
          },
        },
      ];
    }
    if (command.kind === "answer" && command.commandConfirmation)
      return { status: "refused", reason: "invalid-answer" };
    if (command.kind === "withdraw") {
      return [
        { name: "step-settled", payload: { seq, attempt, outcome: "done", closedBy: "withdraw" } },
      ];
    }
    const reason =
      command.reason === undefined
        ? undefined
        : fitRedactedText(command.reason, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES);
    if (!isValidScriptedWorkflowAnswer(question.request, { choice: command.choice, reason })) {
      return { status: "refused", reason: "invalid-answer" };
    }
    return [
      {
        name: "step-settled",
        payload: {
          seq,
          attempt,
          outcome: "done",
          closedBy: "answer",
          answer: {
            requestId: command.requestId,
            choice: command.choice,
            ...(reason === undefined ? {} : { reason }),
            answeredAt: now as UtcTimestamp,
            by: command.principal,
          },
        },
      },
    ];
  }

  /** Journals a command's drafts and its receipt in one transaction; a lost race answers from the winner's receipt. */
  #commit(
    run: ScriptedWorkflowFoldedRun,
    command: ScriptedWorkflowCommand,
    receiptId: string,
    valueDigest: string,
    drafts: ReadonlyArray<ScriptedWorkflowRunEventDraft>,
    answerFromReceipt: () => ScriptedWorkflowCommandOutcome | undefined,
  ): ScriptedWorkflowCommandOutcome {
    let outcomeVersion = 0;
    try {
      this.#store.transaction(() => {
        if (drafts.length > 0) {
          outcomeVersion = this.#store.appendRun(run, drafts, principalActor(command.principal));
        } else {
          outcomeVersion = run.cancel?.version ?? run.version;
        }
        this.#store.appendReceipt(
          receiptId,
          {
            scope: "command",
            id: command.commandId,
            kind: command.kind,
            principal: command.principal,
            target: { kind: "run", runId: toRunId(command.runId) },
            valueDigest,
            projectId: run.started.projectId,
            runId: toRunId(command.runId),
            definitionId: run.started.definitionId,
            outcome: {
              aggregateType: SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
              aggregateId: command.runId,
              aggregateVersion: outcomeVersion,
            },
          },
          principalActor(command.principal),
        );
      });
    } catch (error) {
      if (!isRace(error)) throw error;
      this.#store.reloadRun(command.runId);
      this.#store.reload(SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE, receiptId);
      return answerFromReceipt() ?? { status: "refused", reason: "conflict" };
    }
    if (command.kind === "cancel") this.#stopActivation(command.runId);
    if (command.kind === "retry" || command.kind === "run-again") {
      this.#releaseSupersededUncertain(command.runId);
    }
    this.#wake(command.runId);
    return {
      status: "done",
      repeated: false,
      outcome: {
        aggregateType: SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
        aggregateId: command.runId,
        aggregateVersion: outcomeVersion,
      },
    };
  }

  /**
   * An agent stopping a run its thread owns. It journals `cancel-requested`
   * with the agent as its cause, under the system actor (an event never names
   * a thread), and writes no receipt: stopping a run twice is the same stop.
   */
  agentCancel(
    runId: string,
    reason?: string,
  ):
    | { readonly status: "done" }
    | { readonly status: "refused"; readonly reason: "not-found" | "ended" | "conflict" } {
    for (let pass = 0; pass < 4; pass += 1) {
      const run = this.#store.readRun(runId);
      if (run === undefined) return { status: "refused", reason: "not-found" };
      if (run.ended !== undefined) return { status: "refused", reason: "ended" };
      if (run.cancel !== undefined) return { status: "done" };
      try {
        this.#store.transaction(() =>
          this.#store.appendRun(run, [
            {
              name: "cancel-requested",
              payload: {
                cause: "agent",
                by: { kind: "agent" },
                ...(reason === undefined
                  ? {}
                  : { reason: fitRedactedText(reason, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES) }),
              },
            },
          ]),
        );
      } catch (error) {
        if (!isRace(error)) throw error;
        this.#store.reloadRun(runId);
        continue;
      }
      this.#stopActivation(runId);
      this.#wake(runId);
      return { status: "done" };
    }
    return { status: "refused", reason: "conflict" };
  }

  #commandContext(run: ScriptedWorkflowFoldedRun): {
    readonly validReset: boolean;
    readonly limitAtMaximum: boolean;
    readonly refErased: boolean;
    readonly revokedThroughAncestorOnly: boolean;
  } {
    const limits = this.#policy.limits();
    const resetAt = run.pause?.payload.resetAt;
    const open = openScriptedWorkflowStep(run);
    const last = open === undefined ? undefined : lastScriptedWorkflowTurn(open.attempt);
    const pausedStep =
      run.pause?.payload.seq === undefined ? undefined : run.steps[run.pause.payload.seq - 1];
    return {
      revokedThroughAncestorOnly: this.#ownership.revokedThroughAncestorOnly(run),
      // A wait on a thread a purge erased can never succeed: Cancel is all that is left.
      refErased:
        pausedStep?.kind === "wait" &&
        pausedStep.attempts.at(-1)?.settled?.payload.failure === "thread-purged",
      validReset:
        resetAt !== undefined &&
        last?.resetValid === true &&
        Date.parse(resetAt) > Date.parse(this.#store.now()),
      limitAtMaximum:
        run.pause === undefined
          ? false
          : scriptedWorkflowLimitOfPause(run.pause.payload) === "steps"
            ? limits.stepsPerRun >= limits.stepsMaximum
            : limits.agentTurnsPerRun >= limits.agentTurnsMaximum,
    };
  }

  #commandDrafts(
    run: ScriptedWorkflowFoldedRun,
    command: ScriptedWorkflowCommand,
    overlay: ScriptedWorkflowOverlay,
    approved: Extract<ScriptedWorkflowApprovalAnswer, { status: "approved" }> | undefined,
  ): ReadonlyArray<ScriptedWorkflowRunEventDraft> | undefined {
    const now = this.#store.now();
    const pause = run.pause;
    const open = openScriptedWorkflowStep(run);
    const remaining = pause?.payload.remainingMs;
    switch (command.kind) {
      case "answer":
      case "withdraw":
        // Settled by `#questionDrafts`: a question has no pause to answer.
        return undefined;
      case "cancel":
        if (run.cancel !== undefined) return [];
        return [
          {
            name: "cancel-requested",
            payload: {
              cause: "person",
              commandId: command.commandId,
              ...(command.reason === undefined
                ? {}
                : { reason: fitRedactedText(command.reason, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES) }),
            },
          },
        ];
      case "continue": {
        if (pause === undefined) return undefined;
        const continuation = isScriptedWorkflowContinuationPause(pause.payload.reason);
        const attempt = open?.attempt;
        return [
          {
            name: "continued",
            payload: {
              pausedAt: pause.version,
              commandId: command.commandId,
              cause: "person",
              action: continuation ? "continuation-turn" : "resume",
              ...(pause.payload.seq === undefined ? {} : { seq: pause.payload.seq }),
              ...(pause.payload.attempt === undefined ? {} : { attempt: pause.payload.attempt }),
              ...(continuation && attempt !== undefined
                ? {
                    slot: `continuation-${consumedScriptedWorkflowSlots(attempt, "continuation") + 1}`,
                  }
                : {}),
              ...(remaining === undefined ? {} : { deadline: addMs(now, remaining) }),
            },
          },
        ];
      }
      case "continue-at-reset": {
        const resetAt = pause?.payload.resetAt;
        if (pause === undefined || resetAt === undefined) return undefined;
        return [
          {
            name: "continue-scheduled",
            payload: {
              pausedAt: pause.version,
              commandId: command.commandId,
              at: resetAt,
              cause: "person",
            },
          },
        ];
      }
      case "retry":
      case "run-again": {
        const seq = pause?.payload.seq ?? open?.step.seq ?? run.steps.at(-1)?.seq;
        const step = seq === undefined ? undefined : run.steps[seq - 1];
        if (pause === undefined || step === undefined) return undefined;
        const attempt = (step.attempts.at(-1)?.attempt ?? 0) + 1;
        const waitRequest =
          step.kind === "wait" ? readScriptedWorkflowWaitRequest(step.request) : undefined;
        const timeoutMs =
          step.kind === "agent"
            ? readAgentRequest(step.request)?.timeoutMs
            : waitRequest?.timeoutMs;
        // A new attempt of a thread wait counts finishes from its own arming.
        const baseline =
          waitRequest !== undefined && "thread" in waitRequest
            ? this.#waitBaseline(run, waitRequest.thread, now)
            : undefined;
        return [
          {
            name: "attempt-authorized",
            payload: {
              pausedAt: pause.version,
              commandId: command.commandId,
              seq: step.seq,
              attempt,
              kind: command.kind,
              ...(timeoutMs === undefined ? {} : { deadline: addMs(now, timeoutMs) }),
              ...(baseline === undefined ? {} : { baseline }),
            },
          },
        ];
      }
      case "reauthorize": {
        const definition = this.#store.projection.definition(String(run.started.definitionId));
        // A disabled definition's run can still be reauthorized, one by one:
        // Disable keeps every revision, and the run takes the current epoch.
        if (definition === undefined || approved === undefined) return undefined;
        const answers =
          overlay === "revoked"
            ? { definitionEpoch: definition.epoch }
            : pause !== undefined
              ? { pausedAt: pause.version }
              : undefined;
        if (answers === undefined) return undefined;
        return [
          {
            name: "reauthorized",
            payload: {
              answers,
              commandId: command.commandId,
              principal: command.principal,
              revisionId: run.started.revisionId,
              authorizationEpoch: definition.epoch,
              snapshot: approved.snapshot,
              factsDigest: approved.factsDigest,
              approvalDigest: approved.approvalDigest,
              ...("pausedAt" in answers && remaining !== undefined
                ? { deadline: addMs(now, remaining) }
                : {}),
            },
          },
        ];
      }
    }
  }

  // -------------------------------------------------------------------------
  // Activations: the host side of the worker protocol

  #ensureActivation(runId: string): void {
    if (this.#activation.has(runId)) return;
    const id = this.#uuid();
    this.#activation.set(runId, { id, nextSeq: 1, answers: 0 });
    this.#activations.start(runId, id);
  }

  #stopActivation(runId: string): void {
    const state = this.#activation.get(runId);
    if (state === undefined) return;
    this.#activation.delete(runId);
    this.#activations.stop(runId, state.id);
    if (this.#activations.running === undefined) return;
    const stopping = this.#stopping.get(runId) ?? new Set<string>();
    stopping.add(state.id);
    this.#stopping.set(runId, stopping);
  }

  /** The run's worker, and every worker it was asked to stop, has exited. */
  #workersExited(runId: string): boolean {
    if (this.#activation.has(runId)) return false;
    const stopping = this.#stopping.get(runId);
    if (stopping === undefined) return true;
    for (const id of stopping) if (this.#activations.running?.(id) !== true) stopping.delete(id);
    if (stopping.size > 0) return false;
    this.#stopping.delete(runId);
    return true;
  }

  #current(runId: string, activationId: string): ActivationState | undefined {
    const state = this.#activation.get(runId);
    return state?.id === activationId ? state : undefined;
  }

  /**
   * Whether the run's worker may still change it. A cancel, a pause, Revoked,
   * Suspended or a damaged history stops the worker, and a message already in
   * flight when one commits must journal nothing.
   */
  #workerMayAct(run: ScriptedWorkflowFoldedRun): boolean {
    return (
      run.ended === undefined &&
      run.cancel === undefined &&
      run.pause === undefined &&
      run.conflict === undefined &&
      this.overlay(run) === "none" &&
      !this.#ownership.erasingRun(run)
    );
  }

  #refuseWorker(runId: string, state: ActivationState): ScriptedWorkflowHostMessage {
    this.#stopActivation(runId);
    return this.#answer(state, { type: "stop" });
  }

  #answer(
    state: ActivationState,
    message: ScriptedWorkflowHostMessage,
  ): ScriptedWorkflowHostMessage {
    state.answers += 1;
    return message;
  }

  /**
   * The worker's `described` on an execute load: the declaration as the
   * script evaluated it, compared by digest with the run's own revision
   * before `run` is called.
   */
  described(
    runId: string,
    activationId: string,
    declaration: unknown,
  ): ScriptedWorkflowActivationAnswer {
    const state = this.#current(runId, activationId);
    const run = this.#store.readRun(runId);
    if (state === undefined || run === undefined) return { type: "ignored" };
    if (!this.#workerMayAct(run)) return this.#refuseWorker(runId, state);
    const revision = this.#store.projection.revision(run.started.revisionId);
    if (revision === undefined) {
      return this.#workerBroke(runId, state, "The run's revision is not in the journal.");
    }
    const canonical = canonicalizeScriptedWorkflowJson(
      bindScriptedWorkflowReplayActions(declaration, revision.declaration),
    );
    if (
      canonical.status !== "canonical" ||
      scriptedWorkflowDigest(canonical.text) !== revision.declarationDigest
    ) {
      this.#pause(
        runId,
        "diverged",
        "Replay differs from the journal: the declaration changed (declaration-changed).",
      );
      return this.#answer(state, { type: "diverged" });
    }
    return this.#answer(state, { type: "begin" });
  }

  /**
   * `w.title`, `w.subject` and `w.tags`: display only, never a step. A label
   * read while journaled steps are still ahead of the script is replay and
   * journals nothing; compared with the run's latest label instead, an early
   * title would be journaled again on every activation and the shown title
   * would flip back and forth. Past the journal, a field is journaled only
   * when its value changes. It is not a request, so the worker waits for no
   * answer; a refused label fails the run and stops the worker.
   */
  label(
    runId: string,
    activationId: string,
    label: {
      readonly title?: unknown;
      readonly subject?: unknown;
      readonly tags?: unknown;
    },
  ): ScriptedWorkflowActivationAnswer {
    const state = this.#current(runId, activationId);
    const run = this.#store.readRun(runId);
    if (state === undefined || run === undefined) return { type: "ignored" };
    if (!this.#workerMayAct(run)) return this.#refuseWorker(runId, state);
    const read = readScriptedWorkflowLabel(label);
    if (read.status === "refused") {
      this.#failRun(runId, { kind: read.kind, message: read.message });
      return this.#answer(state, { type: "stop" });
    }
    if (state.nextSeq <= run.steps.length) return { type: "ignored" };
    const changed = Object.fromEntries(
      Object.entries(read.label).filter(
        ([field, value]) =>
          JSON.stringify(value) !==
          JSON.stringify((run.label as Readonly<Record<string, unknown>>)[field]),
      ),
    );
    if (Object.keys(changed).length === 0) return { type: "ignored" };
    this.#appendFresh(runId, (fresh) =>
      this.#workerMayAct(fresh) ? [{ name: "labelled", payload: changed }] : undefined,
    );
    return { type: "ignored" };
  }

  /** The worker's `call`: the next step, compared with the journal before anything launches. */
  call(
    runId: string,
    activationId: string,
    call: ScriptedWorkflowCall,
  ): ScriptedWorkflowActivationAnswer {
    const state = this.#current(runId, activationId);
    const run = this.#store.readRun(runId);
    if (state === undefined || run === undefined) return { type: "ignored" };
    if (!this.#workerMayAct(run)) return this.#refuseWorker(runId, state);
    if (
      state.pendingNew !== undefined ||
      state.openHostCall !== undefined ||
      state.pendingCallback !== undefined
    ) {
      this.#failRun(runId, {
        kind: "parallel-step",
        message: "A step was called while another was still pending.",
        seq: call.seq,
      });
      return this.#answer(state, { type: "stop" });
    }
    const answer = answerScriptedWorkflowCall(
      run,
      call,
      state.nextSeq,
      this.#childEndOf(run, call.seq),
    );
    switch (answer.answer) {
      case "out-of-order":
        return this.#workerBroke(runId, state, "The worker called steps out of order.");
      case "diverged":
        this.#pause(
          runId,
          "diverged",
          `Replay differs from the journal at step ${answer.seq} (${answer.divergence}).`,
          {
            seq: answer.seq,
          },
        );
        return this.#answer(state, { type: "diverged" });
      case "recorded":
        state.nextSeq += 1;
        return this.#answer(state, { type: "recorded", seq: answer.seq, result: answer.result });
      case "run-callback":
        state.nextSeq += 1;
        state.pendingCallback = { seq: answer.seq, attempt: answer.attempt };
        return this.#answer(state, {
          type: "run-callback",
          seq: answer.seq,
          attempt: answer.attempt,
        });
      case "open":
        state.nextSeq += 1;
        state.openHostCall = answer.seq;
        return this.#answer(state, { type: "open", seq: answer.seq });
      case "new":
        state.pendingNew = { call };
        return this.#answer(state, { type: "new", seq: answer.seq });
    }
  }

  /** The worker's `args` for a new step: checked, digested again and journaled with its deadline. */
  args(
    runId: string,
    activationId: string,
    seq: number,
    args: unknown,
  ): ScriptedWorkflowActivationAnswer {
    const state = this.#current(runId, activationId);
    const run = this.#store.readRun(runId);
    if (state === undefined || run === undefined) return { type: "ignored" };
    if (!this.#workerMayAct(run)) return this.#refuseWorker(runId, state);
    const pending = state.pendingNew;
    if (pending === undefined || pending.call.seq !== seq) {
      return this.#workerBroke(runId, state, "The worker sent arguments no call asked for.");
    }
    delete state.pendingNew;
    const call = pending.call;
    const fail = (kind: ScriptedWorkflowRunFailureKind, message: string) => {
      this.#failRun(runId, { kind, message, seq });
      return this.#answer(state, { type: "stop" });
    };
    const canonical = canonicalizeScriptedWorkflowJson(args);
    if (canonical.status !== "canonical")
      return fail(
        "invalid-arguments",
        `Step arguments hold ${canonical.reason} at ${canonical.path}.`,
      );
    if (scriptedWorkflowDigest(canonical.text) !== call.argsDigest) {
      return this.#workerBroke(
        runId,
        state,
        "The worker's argument digest does not match its arguments.",
      );
    }
    const check = checkScriptedWorkflowNewCall(run, call, this.#policy.limits().stepsPerRun);
    if (check.status === "refused") return fail(check.failure, check.message);
    if (check.status === "limit") {
      this.#pause(runId, "limit", "The run reached its step limit.");
      return this.#answer(state, { type: "stop" });
    }
    for (const ref of scriptedWorkflowThreadRefsIn(args)) {
      if (!isScriptedWorkflowRefIssued(run, ref))
        return fail("foreign-ref", "A step names a thread this run never issued.");
    }
    if (scriptedWorkflowTextHoldsSecret(call.name))
      return fail("secret-in-control-value", "A step's name holds a secret.");
    if (call.kind === "agent" && args !== null && typeof args === "object") {
      const options = args as Readonly<Record<string, unknown>>;
      if (scriptedWorkflowJsonHoldsSecret(options["model"]))
        return fail("secret-in-control-value", "w.agent's model holds a secret.");
      if (scriptedWorkflowJsonHoldsSecret(options["output"]))
        return fail("secret-in-control-value", "w.agent's output schema holds a secret.");
    }
    // The digest above stays that of the raw arguments, which is what a replaying worker sends.
    const redacted = redactScriptedWorkflowValue(args);
    if (redacted.status === "refused")
      return fail("secret-in-key", "A key in a step's arguments holds a secret.");
    const now = this.#store.now();
    let request: unknown = redacted.value;
    let deadline: UtcTimestamp | undefined;
    let baseline: ScriptedWorkflowWaitBaseline | undefined;
    switch (call.kind) {
      case "command": {
        const read = readScriptedWorkflowCommand(
          run,
          this.#store.projection.revision(run.started.revisionId),
          args,
        );
        if (read.status !== "read") return fail("invalid-arguments", read.message);
        request = read.request;
        break;
      }
      case "ask": {
        if (call.form === "try") {
          return fail(
            "invalid-arguments",
            "w.ask has no try form: a question nobody answers returns null.",
          );
        }
        const normalized = normalizeScriptedWorkflowAsk(redacted.value);
        if (normalized.status !== "read") return fail("invalid-arguments", normalized.message);
        request = normalized.request;
        if (normalized.request.timeoutMs !== undefined) {
          deadline = addMs(now, normalized.request.timeoutMs);
        }
        break;
      }
      case "wait": {
        const normalized = normalizeScriptedWorkflowWait(redacted.value, call.form);
        if (normalized.status !== "read") return fail("invalid-arguments", normalized.message);
        request = normalized.request;
        if (normalized.request.timeoutMs !== undefined) {
          deadline = addMs(now, normalized.request.timeoutMs);
        }
        // Counted from here: a turn finished before the wait was armed never settles it.
        if ("thread" in normalized.request) {
          baseline = this.#waitBaseline(run, normalized.request.thread, now);
        }
        break;
      }
      case "start": {
        const normalized = readScriptedWorkflowStartRequest(redacted.value);
        if (normalized === undefined) {
          return fail(
            "invalid-arguments",
            "w.start needs the name of an enabled workflow and a JSON input.",
          );
        }
        request = normalized;
        break;
      }
      case "sleep": {
        const duration =
          args !== null &&
          typeof args === "object" &&
          "duration" in args &&
          typeof args.duration === "string"
            ? readScriptedWorkflowDuration(args.duration)
            : undefined;
        if (duration?.status !== "read")
          return fail("invalid-arguments", 'A sleep needs a duration such as "5 minutes".');
        deadline = addMs(now, duration.ms);
        break;
      }
      case "agent": {
        const normalized = normalizeAgentArgs(redacted.value);
        if (normalized.status !== "read") return fail("invalid-arguments", normalized.message);
        request = normalized.request;
        deadline = addMs(now, normalized.request.timeoutMs);
        break;
      }
      case "step":
        break;
    }
    if (scriptedWorkflowJsonBytes(request) > MAX_SCRIPTED_WORKFLOW_REQUEST_BYTES) {
      return fail("value-too-large", "A step's request is over 96 KiB.");
    }
    const appended = this.#appendFresh(runId, (fresh) =>
      fresh.steps.length !== seq - 1
        ? undefined
        : [
            {
              name: "step-requested",
              payload: {
                seq,
                attempt: 1,
                kind: call.kind,
                form: call.form,
                name: call.name,
                argsDigest: call.argsDigest,
                request,
                ...(deadline === undefined ? {} : { deadline }),
                ...(baseline === undefined ? {} : { baseline }),
              },
            },
          ],
    );
    if (appended === undefined)
      return this.#workerBroke(runId, state, "The step could not be journaled.");
    state.nextSeq += 1;
    if (call.kind === "step") {
      state.pendingCallback = { seq, attempt: 1 };
      return this.#answer(state, { type: "run-callback", seq, attempt: 1 });
    }
    state.openHostCall = seq;
    this.#wake(runId);
    return this.#answer(state, { type: "open", seq });
  }

  /** A `w.step` callback's result, journaled as the step's settlement. */
  callbackResult(
    runId: string,
    activationId: string,
    result: {
      readonly seq: number;
      readonly outcome: "done" | "failed";
      readonly value?: unknown;
      readonly reason?: string;
    },
  ): ScriptedWorkflowActivationAnswer {
    const state = this.#current(runId, activationId);
    if (state === undefined) return { type: "ignored" };
    const before = this.#store.readRun(runId);
    if (before === undefined || !this.#workerMayAct(before))
      return this.#refuseWorker(runId, state);
    const pending = state.pendingCallback;
    if (pending === undefined || pending.seq !== result.seq) {
      return this.#workerBroke(runId, state, "The worker reported a callback no call started.");
    }
    delete state.pendingCallback;
    if (result.outcome === "done") {
      const value = result.value ?? null;
      const canonical = canonicalizeScriptedWorkflowJson(value);
      if (canonical.status !== "canonical") {
        this.#failRun(runId, {
          kind: "invalid-arguments",
          message: `A step returned ${canonical.reason}.`,
          seq: result.seq,
        });
        return this.#answer(state, { type: "stop" });
      }
      const redacted = redactScriptedWorkflowValue(value);
      if (redacted.status === "refused") {
        this.#failRun(runId, {
          kind: "secret-in-key",
          message: "A key in a step's value holds a secret.",
          seq: result.seq,
        });
        return this.#answer(state, { type: "stop" });
      }
      if (scriptedWorkflowJsonBytes(redacted.value) > MAX_SCRIPTED_WORKFLOW_VALUE_BYTES) {
        this.#failRun(runId, {
          kind: "value-too-large",
          message: "A step's value is over 64 KiB.",
          seq: result.seq,
        });
        return this.#answer(state, { type: "stop" });
      }
      this.#settle(runId, result.seq, pending.attempt, {
        outcome: "done",
        value: redacted.value,
      });
    } else {
      this.#settle(runId, result.seq, pending.attempt, {
        outcome: "failed",
        failure: "failed",
        reason: fitRedactedText(
          result.reason ?? "The step failed.",
          MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES,
        ),
      });
    }
    const run = this.#store.readRun(runId);
    const step = run?.steps[result.seq - 1];
    if (run === undefined || step === undefined || run.pause !== undefined) {
      this.#stopActivation(runId);
      return this.#answer(state, { type: "stop" });
    }
    return this.#answer(state, {
      type: "result",
      seq: result.seq,
      result: scriptedWorkflowRecordedResult(run, step),
    });
  }

  /** The worker's `idle`: park on an open host call; a pending callback, or nothing open, is stalled. */
  idleReport(
    runId: string,
    activationId: string,
    idle: { readonly answered: number },
  ): ScriptedWorkflowActivationAnswer {
    const state = this.#current(runId, activationId);
    if (state === undefined) return { type: "ignored" };
    const judgement = judgeScriptedWorkflowIdle({
      answered: idle.answered,
      latestHostAnswer: state.answers,
      ...(state.openHostCall === undefined ? {} : { openHostCallSeq: state.openHostCall }),
      ...(state.pendingCallback === undefined
        ? {}
        : { pendingCallbackSeq: state.pendingCallback.seq }),
    });
    switch (judgement.status) {
      case "ignored":
        return { type: "ignored" };
      case "park":
        this.#stopActivation(runId);
        return this.#answer(state, { type: "stop" });
      case "stalled":
        this.#failRun(runId, {
          kind: "stalled",
          message: "The script awaits something that can never settle.",
          ...(judgement.seq === undefined ? {} : { seq: judgement.seq }),
        });
        return this.#answer(state, { type: "stop" });
    }
  }

  /** The script returned (or called `w.stop` or `w.skip`). */
  finished(
    runId: string,
    activationId: string,
    finished: {
      readonly outcome: "completed" | "stopped" | "skipped";
      readonly value?: unknown;
      readonly reason?: string;
    },
  ): ScriptedWorkflowActivationAnswer {
    const state = this.#current(runId, activationId);
    const run = this.#store.readRun(runId);
    if (state === undefined || run === undefined) return { type: "ignored" };
    if (!this.#workerMayAct(run)) return this.#refuseWorker(runId, state);
    const judgement = judgeScriptedWorkflowFinish({
      journaledSteps: run.steps.length,
      replayedThrough: state.nextSeq - 1,
      // A call the host answered `new` is open too: the script returned
      // before sending its arguments, so the step never reached the journal.
      openHostCall:
        state.openHostCall !== undefined ||
        state.pendingCallback !== undefined ||
        state.pendingNew !== undefined,
    });
    if (judgement.status === "unsettled-step") {
      this.#failRun(runId, {
        kind: "unsettled-step",
        message: "The script finished with a step still open.",
      });
      return this.#answer(state, { type: "stop" });
    }
    if (judgement.status === "diverged") {
      this.#pause(runId, "diverged", "The script finished before replaying every journaled step.");
      return this.#answer(state, { type: "diverged" });
    }
    const redacted = redactScriptedWorkflowValue(finished.value);
    if (redacted.status === "refused") {
      this.#failRun(runId, {
        kind: "secret-in-key",
        message: "A key in the run's result holds a secret.",
      });
      return this.#answer(state, { type: "stop" });
    }
    const value = redacted.value;
    if (
      value !== undefined &&
      scriptedWorkflowJsonBytes(value) > MAX_SCRIPTED_WORKFLOW_VALUE_BYTES
    ) {
      this.#failRun(runId, {
        kind: "value-too-large",
        message: "The run's result is over 64 KiB.",
      });
      return this.#answer(state, { type: "stop" });
    }
    this.#stopActivation(runId);
    this.#endRun(runId, (fresh) =>
      fresh.ended !== undefined || fresh.cancel !== undefined || fresh.pause !== undefined
        ? undefined
        : [
            {
              name: "run-ended",
              payload: {
                outcome: finished.outcome,
                ...(value === undefined ? {} : { value }),
                ...(finished.reason === undefined
                  ? {}
                  : {
                      reason: fitRedactedText(finished.reason, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
                    }),
              },
            },
          ],
    );
    return this.#answer(state, { type: "stop" });
  }

  /** A script error is journaled as the run's failure first; the cancel steps then drain the open step. */
  scriptError(
    runId: string,
    activationId: string,
    error: { readonly kind: ScriptedWorkflowRunFailureKind; readonly message: string },
  ): ScriptedWorkflowActivationAnswer {
    const state = this.#current(runId, activationId);
    const run = this.#store.readRun(runId);
    if (state === undefined || run === undefined) return { type: "ignored" };
    // An error in flight when a pause, Revoked or Suspended commits fails
    // nothing: the run must stay continuable, as for every other message.
    if (!this.#workerMayAct(run)) return this.#refuseWorker(runId, state);
    this.#failRun(runId, { kind: error.kind, message: error.message });
    return this.#answer(state, { type: "stop" });
  }

  /**
   * The worker could not start, died, broke protocol or ran past its script
   * time. That pauses the run only while the script runs: an open host-driven
   * step goes on without a worker.
   */
  workerFailed(runId: string, activationId: string, message: string): void {
    const state = this.#current(runId, activationId);
    if (state === undefined) return;
    this.#stopActivation(runId);
    const run = this.#store.readRun(runId);
    const open = run === undefined ? undefined : openScriptedWorkflowStep(run);
    if (open !== undefined && open.step.kind !== "step") {
      this.#wake(runId);
      return;
    }
    this.#pause(runId, "worker-failed", message);
  }

  #workerBroke(
    runId: string,
    state: ActivationState,
    message: string,
  ): ScriptedWorkflowActivationAnswer {
    this.workerFailed(runId, state.id, message);
    return this.#answer(state, { type: "stop" });
  }

  // -------------------------------------------------------------------------
  // Plumbing

  #enqueue<A>(runId: string, task: () => Promise<A>): Promise<A> {
    const previous = this.#queues.get(runId) ?? Promise.resolve();
    const next = previous.then(task, task);
    const tail = next.catch(() => undefined);
    this.#queues.set(runId, tail);
    void tail.then(() => {
      if (this.#queues.get(runId) === tail) this.#queues.delete(runId);
    });
    return next;
  }

  #wake(runId: string): void {
    this.#track(this.recover(runId));
  }

  #track(work: Promise<unknown>): void {
    const tracked = work.catch(() => undefined);
    this.#background.add(tracked);
    void tracked.then(() => this.#background.delete(tracked));
  }

  /**
   * Builds drafts from the run as it is now and appends them at its version.
   * A writer that lost the race reads the run again from the journal and
   * decides again; it never replays the drafts it built before.
   */
  #appendFresh(
    runId: string,
    build: (
      run: ScriptedWorkflowFoldedRun,
    ) => ReadonlyArray<ScriptedWorkflowRunEventDraft> | undefined,
  ): number | undefined {
    for (let tries = 0; tries < 4; tries += 1) {
      const run = this.#store.readRun(runId);
      if (run === undefined) return undefined;
      const drafts = build(run);
      if (drafts === undefined || drafts.length === 0) return undefined;
      try {
        return this.#store.transaction(() => this.#store.appendRun(run, drafts));
      } catch (error) {
        if (!isRace(error)) throw error;
        this.#store.reloadRun(runId);
      }
    }
    return undefined;
  }
}

// ---------------------------------------------------------------------------

type SettleFields = Omit<ScriptedWorkflowStepSettled, "runId" | "seq" | "attempt">;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids count their own UTF-8 bytes, as the contract's key schema does. */
type ScriptedWorkflowLabelRead =
  | {
      readonly status: "read";
      readonly label: {
        readonly title?: string;
        readonly subject?: string;
        readonly tags?: ReadonlyArray<string>;
      };
    }
  | {
      readonly status: "refused";
      readonly kind: ScriptedWorkflowRunFailureKind;
      readonly message: string;
    };

/** A label's fields within their bounds: a title, an http(s) link and up to 8 tags. */
function readScriptedWorkflowLabel(label: {
  readonly title?: unknown;
  readonly subject?: unknown;
  readonly tags?: unknown;
}): ScriptedWorkflowLabelRead {
  const read: { title?: string; subject?: string; tags?: ReadonlyArray<string> } = {};
  const refused = (message: string) =>
    ({ status: "refused", kind: "invalid-arguments", message }) as const;
  if (label.title !== undefined) {
    const title =
      typeof label.title === "string" ? redactScriptedWorkflowText(label.title) : undefined;
    if (title === undefined || scriptedWorkflowJsonBytes(title) > MAX_SCRIPTED_WORKFLOW_TITLE_BYTES)
      return refused("w.title takes text of at most 512 bytes.");
    read.title = title;
  }
  if (label.subject !== undefined) {
    if (
      typeof label.subject !== "string" ||
      scriptedWorkflowJsonBytes(label.subject) > MAX_SCRIPTED_WORKFLOW_URL_BYTES ||
      !/^https?:\/\//i.test(label.subject) ||
      !URL.canParse(label.subject)
    )
      return refused("w.subject takes an http(s) link of at most 2 KiB.");
    if (scriptedWorkflowTextHoldsSecret(label.subject))
      return {
        status: "refused",
        kind: "secret-in-control-value",
        message: "w.subject's link holds a secret.",
      };
    read.subject = label.subject;
  }
  if (label.tags !== undefined) {
    const tags =
      Array.isArray(label.tags) && label.tags.every((tag): tag is string => typeof tag === "string")
        ? label.tags.map(redactScriptedWorkflowText)
        : undefined;
    if (
      tags === undefined ||
      tags.length > MAX_SCRIPTED_WORKFLOW_TAGS ||
      !tags.every((tag) => scriptedWorkflowJsonBytes(tag) <= MAX_SCRIPTED_WORKFLOW_TAG_BYTES)
    )
      return refused("w.tags takes up to 8 tags of at most 64 bytes.");
    read.tags = tags;
  }
  return { status: "read", label: read };
}

/**
 * A signal's value as it is journaled: redacted in place, at most 64 KiB, and
 * digested from its canonical form, so the receipt binds the same bytes a
 * repeat of the signal would send.
 */
function readSignalValue(value: unknown):
  | { readonly status: "read"; readonly value: unknown; readonly digest: string }
  | {
      readonly status: "refused";
      readonly reason: "invalid-value" | "secret-in-key" | "value-too-large";
    } {
  const canonical = canonicalizeScriptedWorkflowJson(value);
  if (canonical.status !== "canonical") return { status: "refused", reason: "invalid-value" };
  const redacted = redactScriptedWorkflowValue(value);
  if (redacted.status === "refused") return { status: "refused", reason: "secret-in-key" };
  if (scriptedWorkflowJsonBytes(redacted.value) > MAX_SCRIPTED_WORKFLOW_VALUE_BYTES) {
    return { status: "refused", reason: "value-too-large" };
  }
  const settled = canonicalizeScriptedWorkflowJson(redacted.value);
  if (settled.status !== "canonical") return { status: "refused", reason: "invalid-value" };
  return { status: "read", value: redacted.value, digest: scriptedWorkflowDigest(settled.text) };
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function isSamePrincipal(
  a: ScriptedWorkflowPrincipal | ScriptedWorkflowBy,
  b: ScriptedWorkflowPrincipal | ScriptedWorkflowBy,
): boolean {
  if (a.kind !== b.kind) return false;
  return (
    a.kind === "local-user" ||
    a.kind === "agent" ||
    (b.kind === "remote-device" && String(a.deviceId) === String(b.deviceId))
  );
}

/**
 * An uncertain claim keeps its hold while its attempt is the step's latest and
 * the run lives: its turn may still be running. Retry or Run again moves on,
 * which is the person accepting that the earlier launch may have run.
 */
function holdsWhileUncertain(
  run: ScriptedWorkflowFoldedRun,
  claim: ScriptedWorkflowFoldedClaim,
): boolean {
  if (run.ended !== undefined || classifyScriptedWorkflowClaim(claim).kind !== "uncertain")
    return false;
  const latest = run.steps[claim.seq - 1]?.attempts.at(-1);
  return latest?.attempt === claim.attempt;
}

/**
 * `step-settled`, and for a failure of the plain form the `step-failed`
 * pause in the same transaction; an uncertain launch pauses `unknown-outcome`.
 */
function settleDrafts(
  step: ScriptedWorkflowFoldedStep,
  attempt: number,
  settled: SettleFields,
): ScriptedWorkflowRunEventDraft[] {
  const drafts: ScriptedWorkflowRunEventDraft[] = [
    { name: "step-settled", payload: { seq: step.seq, attempt, ...settled } },
  ];
  if (settled.outcome === "unknown") {
    drafts.push({
      name: "paused",
      payload: {
        reason: "unknown-outcome",
        seq: step.seq,
        attempt,
        message: "The step's launch may have run; its outcome is unknown.",
      },
    });
  } else if (
    (settled.outcome === "failed" ||
      // A question or wait that ran out of time is an ordinary answer, not a failure.
      (settled.outcome === "timed-out" && step.kind !== "ask" && step.kind !== "wait")) &&
    step.form === "call"
  ) {
    drafts.push({
      name: "paused",
      payload: {
        reason: "step-failed",
        seq: step.seq,
        attempt,
        message:
          settled.reason ??
          `Step "${step.name}" ${settled.outcome === "timed-out" ? "timed out" : "failed"}.`,
      },
    });
  }
  return drafts;
}

function remainingOf(deadline: string | undefined, from: string): number | undefined {
  if (deadline === undefined) return undefined;
  return Math.max(0, Date.parse(deadline) - Date.parse(from));
}

/** Every claim of a launched turn. A child's claim is not a turn: it has no evidence to look up. */
function allClaims(run: ScriptedWorkflowFoldedRun): ReadonlyArray<ScriptedWorkflowFoldedClaim> {
  return run.steps.flatMap((step) =>
    step.attempts.flatMap((attempt) =>
      attempt.claims.filter((claim) => claim.identity.mode !== "child"),
    ),
  );
}

function findClaim(
  run: ScriptedWorkflowFoldedRun,
  ref: ScriptedWorkflowClaimRef,
): ScriptedWorkflowFoldedClaim | undefined {
  return run.steps[ref.seq - 1]?.attempts
    .find((attempt) => attempt.attempt === ref.attempt)
    ?.claims.find((claim) => claim.slot === ref.slot && claim.claim === ref.claim);
}

function readAgentRequest(request: unknown): ScriptedWorkflowAgentRequest | undefined {
  try {
    return decodeScriptedWorkflowAgentRequest(request);
  } catch {
    return undefined;
  }
}

/** `w.agent`'s options as the script wrote them, normalized into the journaled request. */
function normalizeAgentArgs(
  args: unknown,
):
  | { readonly status: "read"; readonly request: ScriptedWorkflowAgentRequest }
  | { readonly status: "refused"; readonly message: string } {
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return { status: "refused", message: "w.agent needs an options object with a brief." };
  }
  const { timeout, corrections, ...rest } = args as Readonly<Record<string, unknown>>;
  let timeoutMs = DEFAULT_AGENT_TIMEOUT_MS;
  if (timeout !== undefined) {
    const duration =
      typeof timeout === "string" ? readScriptedWorkflowDuration(timeout) : undefined;
    if (duration?.status !== "read")
      return { status: "refused", message: "w.agent's timeout is not a duration." };
    timeoutMs = duration.ms;
  }
  const hasOutput = rest["output"] !== undefined;
  const request = {
    ...rest,
    corrections: hasOutput ? (corrections ?? DEFAULT_CORRECTIONS) : 0,
    timeoutMs,
  };
  const decoded = readAgentRequest(request);
  if (decoded === undefined)
    return { status: "refused", message: "w.agent's options are not valid." };
  return { status: "read", request: decoded };
}

function isRace(error: unknown): boolean {
  return error instanceof ConcurrencyConflict || error instanceof DuplicateEventIdentity;
}

function releasedKey(turn: ScriptedWorkflowReleasedTurn): string {
  return turn.mode === THREAD_ROUTE.folder
    ? `folder:${turn.requestId}:${turn.turnId}`
    : `checkout:${turn.operationId}`;
}

/**
 * The pause message for checkouts a creation left: it names the folders. A
 * kept folder is never removed by Octant, so Continue alone cannot clear it;
 * its message says how the person discards it or keeps it instead.
 */
function checkoutPendingMessage(left: ScriptedWorkflowLeftFolders): string {
  const { kept, stuck } = splitLeftFolders(left);
  const parts: string[] = [];
  if (kept.length > 0) {
    parts.push(
      `A checkout the step's thread creation made was kept because it may hold work: ${kept.join(", ")}. ` +
        `To discard it and its changes, run ${discardCommands(kept)}, then press Continue. ` +
        "To keep it, use Retry for a new thread, or Cancel.",
    );
  }
  if (stuck.length > 0 || kept.length === 0) {
    const named = stuck.length === 0 ? "" : `: ${stuck.join(", ")}`;
    parts.push(
      `A checkout the step's thread creation made could not be removed${named}. Continue tries again.`,
    );
  }
  return fitRedactedText(parts.join(" "), MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES);
}

/** What a cancelled run's end says of the folders its creations left, if any. */
function cancelLeftMessage(left: ScriptedWorkflowLeftFolders): string | undefined {
  const { kept, stuck } = splitLeftFolders(left);
  const parts: string[] = [];
  if (stuck.length > 0) {
    parts.push(
      `This folder could not be removed. Octant removes it when it next starts: ${stuck.join(", ")}`,
    );
  }
  if (kept.length > 0) {
    parts.push(
      `This folder was kept because it may hold work: ${kept.join(", ")}. ` +
        `To discard it and its changes, run ${discardCommands(kept)}.`,
    );
  }
  return parts.length === 0 ? undefined : parts.join(" ");
}

function splitLeftFolders(left: ScriptedWorkflowLeftFolders): {
  readonly kept: ReadonlyArray<string>;
  readonly stuck: ReadonlyArray<string>;
} {
  const kept = new Set(left.kept);
  return { kept: [...kept], stuck: left.folders.filter((folder) => !kept.has(folder)) };
}

/**
 * Plain `git worktree remove` refuses some of the folders Octant keeps (ones
 * with modified or untracked files, or initialized submodules), so the way
 * out names `--force`.
 */
function discardCommands(folders: ReadonlyArray<string>): string {
  return folders.map((folder) => `git worktree remove --force ${folder}`).join(" and ");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits for the work, or for `ms`, whichever comes first; the work goes on either way. */
async function within(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work.then(
        () => undefined,
        () => undefined,
      ),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
