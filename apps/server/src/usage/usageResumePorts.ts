/**
 * The mode adapters the usage-resume scheduler re-checks and dispatches
 * through. Each port re-reads the authoritative projection at fire time —
 * the opt-in is only as good as the stop it recorded, so a thread, turn,
 * provider, or reset fact that moved invalidates the resume rather than
 * resuming against stale evidence.
 */
import { THREAD_PROTOCOL, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { Schema } from "effect";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";
import {
  decodeAggregateVersion,
  decodeAgentRunId,
  decodeFolderlessAttemptId,
  decodeThreadWithoutFolder,
  decodeThreadId,
  type ThreadId,
  decodeFolderlessTurnId,
  decodeCodeOperationId,
  decodeThreadWithCheckout,
  decodeProviderSessionId,
  decodeThreadWithFolderGrant,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  UtcTimestamp,
  FolderThreadAccess,
  type AgentRun,
  type AgentRunAuthority,
  type AgentRunCommandResult,
  type AgentRunId,
  type ThreadWithoutFolder,
  type FolderlessThreadView,
  type CodeEvidenceBatchResponse,
  type CodeEvidenceContentId,
  type CodeEvidenceReference,
  type CodeOperationCommand,
  type CodeOperationEventFrame,
  type CodeOperationResult,
  type ThreadWithCheckout,
  type MessageSender,
  type ProviderExecutionPolicy,
  type UsageResumeRecord,
  type UsageResumeSettled,
  type WindowId,
  type ThreadWithFolderGrant,
  type FolderTurnLookupResult,
  type FolderTurnState,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import { effectiveAgentRunExecutionTarget } from "@octant/domain";
import { copiedMessageSender } from "@octant/domain/message-sender-policy";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { FolderlessThreadServiceExecutionContext } from "../folderless/folderlessThreadService";
import type { CodeOperationExecuteOptions } from "../checkout/codeOperationService";
import { readCodeProviderTurnRecordedState } from "../checkout/codeProviderTurnRecordedState";
import { CheckoutThreadServiceError } from "../checkout/checkoutThreadService";
import type { Journal } from "../persistence/journal";
import { readAggregateVersion } from "../persistence/folderlessThreadProjection";
import type { ProjectedCheckoutRuntimeWork } from "../persistence/checkoutThreadProjection";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type {
  UsageResumeModePort,
  UsageResumePorts,
  UsageResumeSettledOutcome,
} from "./usageResumeService";

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

/**
 * The settle update is the single place the host lifts the shelf mark it
 * owns: a dispatched resume consumes the snooze that was set against the
 * limit it just dispatched, and nothing else — a snooze the person set, or
 * one already lifted, stays untouched.
 */
function settledThread<
  T extends {
    readonly snooze?: { readonly origin?: "user" | "usage-limit" | undefined } | undefined;
  },
>(thread: T, outcome: UsageResumeSettledOutcome): T {
  if (outcome === "dispatched" && thread.snooze?.origin === "usage-limit") {
    const { snooze: _spent, ...rest } = thread;
    return rest as T;
  }
  return thread;
}

/**
 * What the ports need from the host. Every function is a narrow cut of the
 * service the mode already exposes — a resume is a normal send, so it goes
 * through the ordinary command path and inherits its authority checks.
 */
export interface UsageResumePortDependencies {
  readonly connection: SqliteConnection;
  readonly journal: Pick<Journal, "replayAggregate">;
  readonly clock: () => Date;
  readonly uuid: () => string;
  readonly [THREAD_ROUTE.text]: {
    readonly readThread: (threadId: ThreadId) => ThreadWithoutFolder | undefined;
    readonly readThreadView: (threadId: ThreadId) => FolderlessThreadView | undefined;
    readonly execute: (
      input: unknown,
      executionContext?: FolderlessThreadServiceExecutionContext,
    ) => Promise<unknown>;
    /** Whether the thread's session is being compacted, which holds every new turn. */
    readonly compacting?: (threadId: ThreadId) => boolean;
  };
  readonly [THREAD_ROUTE.folder]: {
    /** Whether Work is enabled in the host's shell settings right now. */
    readonly isEnabled: () => boolean;
    readonly readThread: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
    readonly listTurns: (threadId: ThreadId) => ReadonlyArray<FolderTurnState>;
    /** Whether the thread's session is being compacted, which holds every new turn. */
    readonly compacting?: (threadId: ThreadId) => boolean;
    readonly startFirstTurn: (
      windowId: WindowId,
      input: unknown,
      options?: {
        readonly limitRecovery?: boolean;
        readonly accessCeiling?: FolderThreadAccess;
        readonly sender?: MessageSender;
      },
    ) => Promise<FolderTurnLookupResult>;
    /**
     * The live Work projection is kept in memory rather than rebuilt from a
     * journaled row, so a settle committed by the scheduler has to be folded
     * back into it or reads keep reporting `scheduled`.
     */
    readonly applySettled?: (
      usageResumePayload: unknown,
      threadUpdate:
        | { readonly kind: "thread-updated"; readonly thread: ThreadWithFolderGrant }
        | undefined,
    ) => void;
  };
  readonly agentRun: {
    readonly readRun: (runId: AgentRunId) => AgentRun | undefined;
    /**
     * The window-free live grant for a scheduled resume; undefined when the
     * parent thread's durable posture can no longer be read.
     */
    readonly liveAuthority: (run: AgentRun) => AgentRunAuthority | undefined;
    /** The ordinary run resume path — capacity, authority, workspace checks. */
    readonly resume: (
      runId: AgentRunId,
      expectedVersion: number,
      liveAuthority: AgentRunAuthority,
    ) => AgentRunCommandResult | Promise<AgentRunCommandResult>;
    /**
     * Folds a scheduler-committed settle into the in-memory run projection,
     * which the journal does not drive.
     */
    readonly applySettled?: (settled: UsageResumeSettled) => void;
  };
  readonly [THREAD_ROUTE.checkout]: {
    readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
    /** Whether the thread's session is being compacted, which holds every new turn. */
    readonly compacting?: (threadId: ThreadId) => boolean;
    readonly readRuntimeWorks: (threadId: ThreadId) => ReadonlyArray<ProjectedCheckoutRuntimeWork>;
    readonly readOperationContents?: (
      windowId: WindowId,
      input: {
        readonly threadId: ThreadId;
        readonly items: ReadonlyArray<{
          readonly operationId: CodeOperationEventFrame["operationId"];
          readonly contentId: CodeEvidenceContentId;
        }>;
      },
    ) => Promise<CodeEvidenceBatchResponse> | CodeEvidenceBatchResponse;
    readonly stageEvidence?: (
      windowId: WindowId,
      threadId: ThreadId,
      text: string,
    ) => Promise<CodeEvidenceReference> | CodeEvidenceReference;
    readonly executeOperation?: (
      windowId: WindowId,
      command: CodeOperationCommand,
      options?: CodeOperationExecuteOptions,
    ) => Promise<CodeOperationResult> | CodeOperationResult;
  };
}

const invalid = (detail: string) => ({ kind: "invalid" as const, detail });
const refused = (detail: string) => ({ kind: "refused" as const, detail });
/**
 * A compaction holds the thread's turns only until it ends, so a
 * continuation it refused is offered again rather than spent.
 */
const COMPACTION_DEFERRAL = {
  kind: "deferred" as const,
  detail: "The session is being compacted; the continuation runs once it finishes.",
};
const refusalDetail = (error: unknown): string =>
  error instanceof Error ? error.message : "The continuation could not be admitted.";

/**
 * The opt-in must still be the thread's one scheduled resume — same recorded
 * stop — or the settle it rides belongs to something else.
 */
const scheduledFor = (
  state: { readonly record: UsageResumeRecord; readonly status: string } | undefined,
  record: UsageResumeRecord,
): boolean =>
  state !== undefined &&
  state.status === "scheduled" &&
  String(state.record.turnId) === String(record.turnId) &&
  String(state.record.attemptId) === String(record.attemptId) &&
  String(state.record.providerInstanceId) === String(record.providerInstanceId) &&
  state.record.resetsAt === record.resetsAt;

/** What sending a stopped turn again came to: admitted, refused, or held back until later. */
export type StoppedTurnResend =
  | { readonly kind: "dispatched" }
  | { readonly kind: "refused"; readonly detail: string }
  | { readonly kind: "deferred"; readonly detail: string };

/**
 * Sends a folderless attempt that stopped on a usage limit again as a retry. A limit
 * retry must actually send: `thread.text.resumeTurn` only reattaches the provider
 * session and persists another waiting attempt, while `thread.text.retryTurn` is
 * the admission path that runs a new attempt.
 */
export async function resendFolderlessStoppedAttempt(
  deps: UsageResumePortDependencies,
  stop: {
    readonly threadId: string;
    readonly turnId: string;
    readonly attemptId: string | undefined;
  },
  context: FolderlessThreadServiceExecutionContext,
): Promise<StoppedTurnResend> {
  const threadId = decodeThreadId(stop.threadId);
  if (stop.attemptId === undefined) {
    return refused("The recorded stop names no attempt.");
  }
  try {
    await deps[THREAD_ROUTE.text].execute(
      {
        kind: THREAD_COMMAND.text.retryTurn,
        threadId,
        expectedVersion: decodeAggregateVersion(
          readAggregateVersion(deps.connection, "thread.text", String(threadId)),
        ),
        turnId: decodeFolderlessTurnId(stop.turnId),
        attemptId: decodeFolderlessAttemptId(stop.attemptId),
      },
      context,
    );
    return { kind: "dispatched" };
  } catch (error) {
    if (deps[THREAD_ROUTE.text].compacting?.(threadId) === true) return COMPACTION_DEFERRAL;
    return refused(refusalDetail(error));
  }
}

function folderlessThreadPort(deps: UsageResumePortDependencies): UsageResumeModePort {
  return {
    inspect: async (record) => {
      const threadId = decodeThreadId(record.threadId);
      const thread = deps[THREAD_ROUTE.text].readThread(threadId);
      if (thread === undefined || thread.lifecycle !== "active") {
        return invalid("The thread is no longer active.");
      }
      if (String(thread.providerInstanceId) !== String(record.providerInstanceId)) {
        return invalid("The thread's provider changed.");
      }
      if (!scheduledFor(thread.usageResume, record)) {
        return invalid("The scheduled resume is no longer current.");
      }
      const view = deps[THREAD_ROUTE.text].readThreadView(threadId);
      const turn = activeFolderlessTurns(view?.turns ?? []).at(-1);
      const attempt = turn?.attempts.at(-1);
      if (
        turn === undefined ||
        attempt === undefined ||
        String(turn.id) !== record.turnId ||
        String(attempt.id) !== String(record.attemptId)
      ) {
        return invalid("The recorded stop is no longer the conversation's tail.");
      }
      if (attempt.outcome !== "waiting" || attempt.usageLimit === undefined) {
        return invalid("The attempt is no longer waiting on a usage limit.");
      }
      if (attempt.usageLimit.resetsAt !== record.resetsAt) {
        return invalid("The provider moved the reset the opt-in was made against.");
      }
      if (attempt.resumeCursor === undefined) {
        return invalid("The attempt no longer carries provider resume state.");
      }
      return { kind: "ready" };
    },
    dispatch: async (record) =>
      resendFolderlessStoppedAttempt(
        deps,
        { threadId: record.threadId, turnId: record.turnId, attemptId: record.attemptId },
        { limitRecovery: true },
      ),
    settleUpdate: (record, outcome, detail, nextVersion) => {
      const thread = deps[THREAD_ROUTE.text].readThread(decodeThreadId(record.threadId));
      if (thread === undefined) return undefined;
      const next = settledThread(thread, outcome);
      return {
        eventName: "thread.updated@1",
        payload: {
          kind: "thread-updated",
          thread: decodeThreadWithoutFolder({
            ...next,
            usageResume: {
              record,
              status: outcome,
              ...(detail === undefined ? {} : { detail }),
            },
            version: nextVersion,
            updatedAt: decodeTimestamp(deps.clock().toISOString()),
          }),
        },
      };
    },
  };
}

const decodeFolderThreadAccess = Schema.decodeUnknownOption(FolderThreadAccess);

/**
 * The level a Work continuation is held to, when the stopped turn was held
 * apart from its thread: its acceptance journaled the level only then (a
 * routine's own level, a goal-loop round's or a delegation's ceiling that
 * moved it off the thread's). The turn path clamps it to the thread's level
 * as it stands. A turn that followed its thread journals none, and its
 * continuation follows the thread as the next turn would; so does a held turn
 * stopped before the level was journaled. A level that cannot be read holds
 * the continuation at Ask first.
 */
function heldFolderTurnLevel(
  deps: UsageResumePortDependencies,
  requestId: string,
): FolderThreadAccess | undefined {
  const accepted = deps.journal
    .replayAggregate({
      aggregateType: THREAD_PROTOCOL.folderTurn,
      aggregateId: requestId,
      afterVersion: 0,
      limit: 1,
    })
    .find((event) => event.eventName === "thread.folder.turn-accepted@1");
  const payload = accepted?.payload;
  if (typeof payload !== "object" || payload === null || !("access" in payload)) return undefined;
  const access = decodeFolderThreadAccess(payload.access);
  return access._tag === "Some" ? access.value : "ask-first";
}

/**
 * Sends the folder thread's stopped turn again, as the host and never through a
 * window: it needs none open and borrows no window's identity or Project
 * binding. The turn path still rechecks the thread's Project access and
 * posture. The prompt goes out on the thread's own account as it stands.
 */
export async function resendFolderStoppedTurn(
  deps: UsageResumePortDependencies,
  stop: { readonly threadId: string; readonly turnId: string },
): Promise<StoppedTurnResend> {
  // The resume runs as the host, never through a window: it needs none
  // open and borrows no window's identity or Project binding. The turn
  // path still rechecks the thread's Project access and posture.
  const scopeId = ROUTINE_HOST_SCOPE_ID;
  // The folder turn path does not read the mode switch, and a window used
  // to stand in for it (no window opens on a disabled mode). The host
  // has no such stand-in, so it asks the switch itself.
  if (!deps[THREAD_ROUTE.folder].isEnabled()) {
    return refused("Folder threads are turned off on this host.");
  }
  const thread = deps[THREAD_ROUTE.folder].readThread(decodeThreadId(stop.threadId));
  const turn = deps[THREAD_ROUTE.folder].listTurns(decodeThreadId(stop.threadId)).at(-1);
  if (thread === undefined || turn === undefined || thread.bindingRevisionId === undefined) {
    return refused("The thread's recorded stop is unavailable.");
  }
  const held = heldFolderTurnLevel(deps, String(turn.requestId));
  try {
    const result = await deps[THREAD_ROUTE.folder].startFirstTurn(
      scopeId,
      {
        kind: THREAD_COMMAND.folder.startTurn,
        requestId: decodeFolderTurnRequestId(deps.uuid()),
        threadId: thread.id,
        turnId: decodeFolderTurnId(deps.uuid()),
        prompt: turn.prompt,
        ...(turn.extensionSelections === undefined
          ? {}
          : { extensionSelections: turn.extensionSelections }),
        authority: {
          hostId: LOCAL_HOST_ID,
          projectId: thread.projectId,
          bindingRevisionId: thread.bindingRevisionId,
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
        },
      },
      // A held turn's continuation is held under its level, which the
      // turn path clamps to the thread's level as it stands now.
      {
        limitRecovery: true,
        ...(held === undefined ? {} : { accessCeiling: held }),
        // The same words again, so the same sender.
        ...(turn.sender === undefined
          ? {}
          : { sender: copiedMessageSender(turn.sender, turn.prompt) }),
      },
    );
    return result.kind === "accepted"
      ? { kind: "dispatched" }
      : refused("message" in result ? result.message : "The continuation was not admitted.");
  } catch (error) {
    if (deps[THREAD_ROUTE.folder].compacting?.(thread.id) === true) return COMPACTION_DEFERRAL;
    // Marked Done after inspection passed: defer, so the next inspection
    // ends the opt-in as invalidated with its note rather than as failed.
    if (deps[THREAD_ROUTE.folder].readThread(thread.id)?.completionConfirmed === true) {
      return { kind: "deferred", detail: "The thread was marked Done." };
    }
    return refused(refusalDetail(error));
  }
}

function folderThreadPort(deps: UsageResumePortDependencies): UsageResumeModePort {
  const stoppedTurn = (record: UsageResumeRecord) =>
    deps[THREAD_ROUTE.folder].listTurns(decodeThreadId(record.threadId)).at(-1);
  return {
    inspect: async (record) => {
      const threadId = decodeThreadId(record.threadId);
      const thread = deps[THREAD_ROUTE.folder].readThread(threadId);
      if (thread === undefined || thread.lifecycle !== "active") {
        return invalid("The thread is no longer active.");
      }
      // The opt-in was to continue at the reset. Held until the person
      // reactivates the thread, it would run at a time they never chose, so
      // it ends here with a note they see on the thread.
      if (thread.completionConfirmed === true) {
        return invalid("The thread was marked Done.");
      }
      if (String(thread.providerInstanceId) !== String(record.providerInstanceId)) {
        return invalid("The thread's provider changed.");
      }
      if (thread.bindingRevisionId === undefined) {
        return invalid("The thread has no bound project revision.");
      }
      if (!scheduledFor(thread.usageResume, record)) {
        return invalid("The scheduled resume is no longer current.");
      }
      const turn = stoppedTurn(record);
      if (turn === undefined || String(turn.turnId) !== record.turnId) {
        return invalid("The recorded stop is no longer the thread's latest turn.");
      }
      if (turn.status !== "waiting" || turn.failure?.usageLimit === undefined) {
        return invalid("The turn is no longer waiting on a usage limit.");
      }
      if (turn.failure.usageLimit.resetsAt !== record.resetsAt) {
        return invalid("The provider moved the reset the opt-in was made against.");
      }
      if (turn.resumeCursor === undefined) {
        return invalid("The turn no longer carries provider resume state.");
      }
      return { kind: "ready" };
    },
    dispatch: async (record) =>
      resendFolderStoppedTurn(deps, { threadId: record.threadId, turnId: record.turnId }),
    settleUpdate: (record, outcome, detail, nextVersion) => {
      const thread = deps[THREAD_ROUTE.folder].readThread(decodeThreadId(record.threadId));
      if (thread === undefined) return undefined;
      const next = settledThread(thread, outcome);
      return {
        eventName: "thread.updated@1",
        payload: {
          kind: "thread-updated",
          thread: decodeThreadWithFolderGrant({
            ...next,
            usageResume: {
              record,
              status: outcome,
              ...(detail === undefined ? {} : { detail }),
            },
            version: nextVersion,
            updatedAt: decodeTimestamp(deps.clock().toISOString()),
          }),
        },
      };
    },
    settleApplied: (usageResumePayload, emitted) => {
      deps[THREAD_ROUTE.folder].applySettled?.(
        usageResumePayload,
        emitted === undefined
          ? undefined
          : (emitted.payload as {
              readonly kind: "thread-updated";
              readonly thread: ThreadWithFolderGrant;
            }),
      );
    },
  };
}

/**
 * The provider-turn tail a checkout thread recorded on the operation aggregate —
 * the journaled stop the opt-in binds to, re-read at fire time.
 */
/**
 * What a Code continuation is held to, when the stopped turn was held apart
 * from its thread: its start journaled the Auto it ran with only then (a
 * level chosen for one message, a routine's own level or Auto). The
 * continuation runs at no higher level than that turn's, clamped to the
 * thread's grant as it stands, and without Auto the turn lacked. A turn that
 * followed its thread journals no fact, and its continuation follows the
 * thread as the next turn would; so does a held turn stopped before the fact
 * was journaled. A held start with no level holds it at Ask first; a start
 * that cannot be decoded throws, so the resume settles failed and sends
 * nothing, as the stop's own reader already does for an unreadable stream.
 */
function heldCheckoutTurn(
  deps: UsageResumePortDependencies,
  operationId: string,
):
  | {
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly autoApprove: boolean;
    }
  | undefined {
  const first = deps.journal.replayAggregate({
    aggregateType: THREAD_PROTOCOL.checkoutOperation,
    aggregateId: operationId,
    afterVersion: 0,
    limit: 256,
  });
  for (const committed of first) {
    if (committed.eventName !== "thread.checkout.operation-event-recorded@1") continue;
    const frame = decodeCodeOperationEventFrame(committed.payload);
    if (frame.event.kind !== "conversation-turn-started") continue;
    if (frame.event.autoApprove === undefined) return undefined;
    return {
      executionPolicy: frame.event.executionPolicy ?? "approval-gated",
      autoApprove: frame.event.autoApprove,
    };
  }
  return undefined;
}

/**
 * Sends the checkout thread's stopped prompt again as a new provider turn, as the
 * host, keeping the level and Auto the stopped turn was held to.
 */
/**
 * Why a Code resend may no longer be admitted: the thread left the account it
 * was checked on, or a provider turn other than the stop (or the resend's own,
 * once journaled) became its latest.
 */
function checkoutResendStaleBecause(
  deps: UsageResumePortDependencies,
  threadId: ThreadId,
  providerInstanceId: string,
  currentTurnIds: ReadonlyArray<string>,
): string | undefined {
  const thread = deps[THREAD_ROUTE.checkout].readThread(threadId);
  if (thread === undefined || thread.lifecycle !== "active") {
    return "The thread is no longer active.";
  }
  if (String(thread.providerInstanceId) !== providerInstanceId) {
    return "The thread moved to another account before it could continue.";
  }
  const latest = deps[THREAD_ROUTE.checkout]
    .readRuntimeWorks(threadId)
    .filter(({ work }) => work.kind === "provider-turn")
    .at(-1);
  return latest === undefined || currentTurnIds.includes(String(latest.work.id))
    ? undefined
    : "A newer message took the thread's next turn.";
}

export async function resendCheckoutStoppedTurn(
  deps: UsageResumePortDependencies,
  stop: { readonly threadId: string; readonly turnId: string },
): Promise<StoppedTurnResend> {
  const scopeId = ROUTINE_HOST_SCOPE_ID;
  const threadId = decodeThreadId(stop.threadId);
  const checkout = deps[THREAD_ROUTE.checkout];
  const thread = checkout.readThread(threadId);
  const stopped = readCodeProviderTurnRecordedState(deps.journal, stop.turnId);
  const evidence = stopped?.evidence;
  if (
    thread === undefined ||
    evidence === undefined ||
    checkout.readOperationContents === undefined ||
    checkout.stageEvidence === undefined ||
    checkout.executeOperation === undefined
  ) {
    return refused("The recorded stop's preserved prompt is unavailable.");
  }
  // Checked before the prompt is staged: a turn the compaction would
  // refuse must not leave staged evidence behind it.
  if (checkout.compacting?.(threadId) === true) return COMPACTION_DEFERRAL;
  const operationId = decodeCodeOperationId(deps.uuid());
  // The prompt is read and staged before the turn is admitted, and the start
  // command names no account: admission runs on whatever account the thread
  // holds by then. The person may move the thread, or send a newer message,
  // in between, so admission rechecks the account and the stop it was
  // checked against, and refuses rather than sending on another account.
  const staleBecause = () =>
    checkoutResendStaleBecause(deps, threadId, String(thread.providerInstanceId), [
      stop.turnId,
      String(operationId),
    ]);
  try {
    const batch = await checkout.readOperationContents(scopeId, {
      threadId,
      items: [{ operationId: decodeCodeOperationId(stop.turnId), contentId: evidence.contentId }],
    });
    const text = batch.items.at(0)?.text;
    if (text === undefined || text.trim().length === 0) {
      return refused("The recorded stop's preserved prompt is unavailable.");
    }
    const prompt = await checkout.stageEvidence(scopeId, threadId, text);
    const staleBeforeAdmission = staleBecause();
    if (staleBeforeAdmission !== undefined) return refused(staleBeforeAdmission);
    const held = heldCheckoutTurn(deps, stop.turnId);
    const admissionCurrent = () => staleBecause() === undefined;
    const result = await checkout.executeOperation(
      scopeId,
      {
        kind: "start-provider-turn",
        operationId,
        threadId: thread.id,
        checkoutId: thread.checkoutId,
        sessionId: decodeProviderSessionId(deps.uuid()),
        prompt,
        ...(held === undefined ? {} : { executionPolicy: held.executionPolicy }),
      },
      {
        limitRecovery: true,
        admissionCurrent,
        ...(held === undefined ? {} : { continuesHeldTurn: { autoApprove: held.autoApprove } }),
        // The same words again, so the same sender.
        ...(stopped?.sender === undefined ? {} : { sender: stopped.sender }),
      },
    );
    return result.kind === "provider-turn-state" &&
      (result.state === "running" || result.state === "waiting" || result.state === "completed")
      ? { kind: "dispatched" }
      : refused(
          staleBecause() ??
            (result.kind === "provider-turn-state" && result.failure !== undefined
              ? result.failure.message
              : "The continuation was not admitted."),
        );
  } catch (error) {
    // A compaction that began while the prompt was being staged refuses the
    // turn as `waiting`; the continuation waits it out. The refusal says so
    // itself: by now the compaction may already have ended.
    if (error instanceof CheckoutThreadServiceError && error.failure.category === "waiting") {
      return { kind: "deferred", detail: error.failure.message };
    }
    return refused(refusalDetail(error));
  }
}

function checkoutThreadPort(deps: UsageResumePortDependencies): UsageResumeModePort {
  return {
    inspect: async (record) => {
      const threadId = decodeThreadId(record.threadId);
      const thread = deps[THREAD_ROUTE.checkout].readThread(threadId);
      if (thread === undefined || thread.lifecycle !== "active") {
        return invalid("The thread is no longer active.");
      }
      if (String(thread.providerInstanceId) !== String(record.providerInstanceId)) {
        return invalid("The thread's provider changed.");
      }
      if (!scheduledFor(thread.usageResume, record)) {
        return invalid("The scheduled resume is no longer current.");
      }
      const latest = deps[THREAD_ROUTE.checkout]
        .readRuntimeWorks(threadId)
        .filter(({ work }) => work.kind === "provider-turn")
        .at(-1);
      if (latest === undefined || String(latest.work.id) !== record.turnId) {
        return invalid("The recorded stop is no longer the thread's latest provider turn.");
      }
      const stopped = readCodeProviderTurnRecordedState(deps.journal, record.turnId);
      if (
        stopped === undefined ||
        stopped.state !== "waiting" ||
        stopped.failure?.usageLimit === undefined
      ) {
        return invalid("The provider turn is no longer waiting on a usage limit.");
      }
      if (stopped.failure.usageLimit.resetsAt !== record.resetsAt) {
        return invalid("The provider moved the reset the opt-in was made against.");
      }
      if (stopped.evidence === undefined) {
        return invalid("The turn preserved no provider prompt state.");
      }
      return { kind: "ready" };
    },
    dispatch: async (record) =>
      resendCheckoutStoppedTurn(deps, { threadId: record.threadId, turnId: record.turnId }),
    settleUpdate: (record, outcome, detail, nextVersion) => {
      const thread = deps[THREAD_ROUTE.checkout].readThread(decodeThreadId(record.threadId));
      if (thread === undefined) return undefined;
      const next = settledThread(thread, outcome);
      return {
        eventName: "thread.updated@1",
        payload: {
          kind: "thread-updated",
          thread: decodeThreadWithCheckout({
            ...next,
            usageResume: {
              record,
              status: outcome,
              ...(detail === undefined ? {} : { detail }),
            },
            version: nextVersion,
            updatedAt: decodeTimestamp(deps.clock().toISOString()),
          }),
        },
      };
    },
  };
}

/**
 * A child run's resume is the ordinary resume path — the same start a
 * person-driven Resume takes — so capacity gating, live-authority clamps,
 * workspace checks, and the approvals freshness check all apply unchanged.
 * The opt-in's premise is the run's own journaled wait: still `waiting` on
 * the same disclosed reset, on the same execution provider the route
 * recorded, with the opt-in still current.
 */
function agentRunPort(deps: UsageResumePortDependencies): UsageResumeModePort {
  return {
    inspect: async (record) => {
      const run = deps.agentRun.readRun(decodeAgentRunId(record.threadId));
      if (run === undefined) {
        return invalid("The run no longer exists.");
      }
      if (run.lifecycleStatus !== "waiting") {
        return invalid("The run left its waiting stop.");
      }
      if (run.usageLimit === undefined) {
        return invalid("The run is no longer waiting on a usage limit.");
      }
      if (run.usageLimit.resetsAt !== record.resetsAt) {
        return invalid("The provider moved the reset the opt-in was made against.");
      }
      if (
        String(effectiveAgentRunExecutionTarget(run.routingReceipt).providerInstanceId) !==
        String(record.providerInstanceId)
      ) {
        return invalid("The run's execution provider changed.");
      }
      if (!scheduledFor(run.usageResume, record)) {
        return invalid("The scheduled resume is no longer current.");
      }
      return { kind: "ready" };
    },
    dispatch: async (record) => {
      const run = deps.agentRun.readRun(decodeAgentRunId(record.threadId));
      if (run === undefined) {
        return refused("The run no longer exists.");
      }
      const liveAuthority = deps.agentRun.liveAuthority(run);
      if (liveAuthority === undefined) {
        return refused("The run's parent thread grant is unavailable.");
      }
      try {
        const result = await deps.agentRun.resume(run.id, run.version, liveAuthority);
        return result.kind === "run-updated"
          ? { kind: "dispatched" }
          : refused(
              result.kind === "run-command-failed"
                ? result.message
                : "The resume did not start the run.",
            );
      } catch (error) {
        return refused(refusalDetail(error));
      }
    },
    settleApplied: (usageResumePayload) => {
      deps.agentRun.applySettled?.(usageResumePayload as UsageResumeSettled);
    },
  };
}

export function createUsageResumePorts(deps: UsageResumePortDependencies): UsageResumePorts {
  return {
    [THREAD_ROUTE.text]: folderlessThreadPort(deps),
    [THREAD_ROUTE.folder]: folderThreadPort(deps),
    [THREAD_ROUTE.checkout]: checkoutThreadPort(deps),
    agentRun: agentRunPort(deps),
  };
}
