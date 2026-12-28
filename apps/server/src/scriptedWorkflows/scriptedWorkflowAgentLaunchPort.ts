import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  MAX_SCRIPTED_WORKFLOW_AGENT_OUTPUT_BYTES,
  MAX_SCRIPTED_WORKFLOW_REPLY_BYTES,
  decodeScriptedWorkflowAgentRequest,
  type ScriptedWorkflowAgentRequest,
} from "@octant/contracts/scripted-workflows";
import type { MessageSender, ThreadWithFolderGrant } from "@octant/contracts";
import type { ProviderUsageLimit, UtcTimestamp, FolderTurnState } from "@octant/contracts";
import type {
  ScriptedWorkflowFoldedClaim,
  ScriptedWorkflowFoldedRun,
  ScriptedWorkflowReceiverAnswer,
  ScriptedWorkflowReceiverTurnEnd,
  ScriptedWorkflowThreadWaitFacts,
} from "@octant/domain/scripted-workflow-policy";
import { RESTART_CONTINUATION_PROMPT } from "../harness/restartContinuation";
import { senderName } from "../messageSender/messageSender";
import type {
  OwnedOutputAdmission,
  StructuredOutputOwner,
  StructuredOutputStore,
} from "../structuredOutput/structuredOutputService";
import { FolderThreadServiceError } from "../folder/folderThreadService";
import {
  FOLDER_THREAD_MARKED_DONE_TURN_REFUSAL,
  FolderTurnServiceError,
  type FolderTurnAdmission,
  type FolderTurnStartOptions,
} from "../folder/folderTurnService";
import {
  scriptedWorkflowAttemptThreadId,
  scriptedWorkflowThreadLinkId,
  type ScriptedWorkflowEventStore,
} from "./scriptedWorkflowEventStore";
import {
  frameScriptedWorkflowBrief,
  type ScriptedWorkflowIngestionRecord,
} from "./scriptedWorkflowOutsideContent";
import type {
  ScriptedWorkflowClaimRef,
  ScriptedWorkflowOwnership,
} from "./scriptedWorkflowOwnership";
import {
  redactScriptedWorkflowText,
  redactScriptedWorkflowValue,
} from "./scriptedWorkflowRedaction";
import type {
  ScriptedWorkflowAgentLaunchPort,
  ScriptedWorkflowLaunchClaim,
  ScriptedWorkflowLookupAnswer,
  ScriptedWorkflowPrepareThreadAnswer,
  ScriptedWorkflowSendAnswer,
} from "./scriptedWorkflowRunDriver";

/**
 * What the workflow needs from Work, all of it as the host itself: the
 * host's own scope, no window. The host builds it from the Work services.
 */
export interface ScriptedWorkflowWorkReceiver {
  /** A host-internal read of the thread, whatever its Project now allows. */
  readonly readThread: (threadId: string) => ThreadWithFolderGrant | undefined;
  /** Create a thread with a folder grant in the host's scope. Propagate any refusal. */
  readonly createThread: (command: Readonly<Record<string, unknown>>) => Promise<void>;
  /** Start the turn in the host's scope, returning a drain as a value. */
  readonly startTurn: (
    command: Readonly<Record<string, unknown>>,
    options: FolderTurnStartOptions,
  ) => Promise<FolderTurnAdmission>;
  readonly observeTurn: (
    requestId: string,
  ) =>
    | { readonly status: "found"; readonly turn: FolderTurnState }
    | { readonly status: "absent" }
    | { readonly status: "read-failed" };
  /** Stops one turn by its identity; other turns on the thread are left alone. */
  readonly cancelTurn: (turn: {
    readonly requestId: string;
    readonly threadId: string;
    readonly turnId: string;
  }) => Promise<void>;
  /** A turn runs or is being started on the thread now. */
  readonly threadBusy: (threadId: string) => boolean;
  /** A purge of the thread is recorded and the thread is gone. */
  readonly threadPurged?: (threadId: string) => boolean;
  readonly bindingRevisionOf: (projectId: string) => string | undefined;
  /** The usage-limit defaults' rule for a reset a continuation may wait for. */
  readonly resetValid: (stop: {
    readonly threadId: string;
    readonly turnId: string;
    readonly usageLimit: ProviderUsageLimit;
  }) => boolean;
  /** Why a cut-off turn must wait before it continues (an uncertain tool call), if it must. */
  readonly cutOffHold?: (threadId: string, requestId: string) => string | undefined;
  /** The thread's turns in the order Work accepted them. */
  readonly turnsOnThread: (threadId: string) => ReadonlyArray<FolderTurnState>;
  /**
   * The steps Work's restart path takes before it continues a stopped turn,
   * each idempotent: the resumability check and the harness recovery lift.
   * `held` says why the turn cannot continue now.
   */
  readonly prepareContinuation: (
    threadId: string,
    stoppedRequestId: string,
  ) => Promise<{ readonly status: "ready" } | { readonly status: "held"; readonly detail: string }>;
}

export interface ScriptedWorkflowWorkLaunchOptions {
  readonly store: ScriptedWorkflowEventStore;
  readonly ownership: Pick<ScriptedWorkflowOwnership, "recordRefusal">;
  readonly outputs: StructuredOutputStore;
  readonly work: ScriptedWorkflowWorkReceiver;
  /**
   * The driver's own admission, which reads the thread's outside-content mark
   * in the transaction that accepts the output; bound late, since the driver
   * takes this port.
   */
  readonly admitOutput: (claim: ScriptedWorkflowClaimRef, value: unknown) => OwnedOutputAdmission;
  /**
   * Records the ingestion receipt a run marked as holding outside content
   * needs on the step's thread before each send. Absent, such a run's step is
   * refused as `ingestion-unrecorded` and claimed again later.
   */
  readonly recordIngestion?: ScriptedWorkflowIngestionRecorder;
}

/** Records a marked run's receipt; `threadBusy` refuses a record that would land in another turn. */
export type ScriptedWorkflowIngestionRecorder = (
  threadId: string,
  claim: ScriptedWorkflowClaimRef,
  threadBusy?: () => boolean,
) => ScriptedWorkflowIngestionRecord;

/**
 * A run marked as holding outside content records its receipt on the step's
 * thread before each send: the person may have cleared the thread's mark since
 * the last one. Undefined lets the send go on: an unmarked run, a receipt that
 * holds, or a claim no longer current, which the next fence call refuses with
 * its real cause.
 *
 * A record made after the send has awaited since its busy check passes
 * `threadBusy`: a turn the person started in the meantime refuses the send as
 * the busy check would, with nothing recorded.
 */
export function scriptedWorkflowIngestionRefusal(
  run: ScriptedWorkflowFoldedRun,
  threadId: string,
  claim: ScriptedWorkflowClaimRef,
  record: ScriptedWorkflowIngestionRecorder | undefined,
  threadBusy?: () => boolean,
):
  | {
      readonly status: "refused";
      readonly answer: "ingestion-unrecorded" | "thread-busy";
      readonly message: string;
    }
  | undefined {
  if (!run.outsideContent) return undefined;
  let recorded: ScriptedWorkflowIngestionRecord | undefined;
  try {
    recorded = record?.(threadId, claim, threadBusy);
  } catch {
    recorded = "refused";
  }
  if (recorded === "recorded" || recorded === "already-recorded" || recorded === "not-current") {
    return undefined;
  }
  if (recorded === "thread-busy") {
    return {
      status: "refused",
      answer: "thread-busy",
      message: "Another turn is running on the step's thread.",
    };
  }
  return {
    status: "refused",
    answer: "ingestion-unrecorded",
    message: "The thread's outside-content receipt is not recorded.",
  };
}

export const claimKey = (claim: ScriptedWorkflowClaimRef) =>
  `${claim.runId}:${claim.seq}:${claim.attempt}:${claim.slot}:${claim.claim}`;

export function agentRequest(run: ScriptedWorkflowFoldedRun, seq: number) {
  try {
    return decodeScriptedWorkflowAgentRequest(run.steps[seq - 1]?.request);
  } catch {
    return undefined;
  }
}

/** The schema text a turn is asked to submit to; the store validates against the schema itself. */
export function outputInstruction(schema: unknown): string {
  return `Submit your final structured result using octant_submit_output matching this JSON Schema:\n${JSON.stringify(schema)}`;
}

/**
 * The prompt a claim sends. A first turn sends the brief. A correction names
 * the errors journaled with the previous turn's end, or asks generically
 * when none were journaled (a crash between the error and the claim). A
 * continuation sends the restart prompt after a cut-off, and the stopped
 * turn's own prompt after a usage limit, as Resume now does.
 *
 * A brief is framed as untrusted when the run was marked before the claim that
 * first sent it. Code recomputes this prompt from the current journal to check
 * the digest its turn recorded, so a mark committed after that claim, such as
 * the claim's own marked output, must not change it.
 */
export function promptFor(
  run: ScriptedWorkflowFoldedRun,
  claim: ScriptedWorkflowLaunchClaim,
  request: ScriptedWorkflowAgentRequest,
  stoppedPrompt: (previous: ScriptedWorkflowFoldedClaim) => string | undefined,
): string {
  const schema = request.output;
  const withSchema = (text: string) =>
    schema === undefined ? text : `${text}\n\n${outputInstruction(schema)}`;
  const briefSentBy = (claimedVersion: number | undefined) => {
    const markedAt = run.outsideContentVersion;
    const framed =
      markedAt !== undefined && (claimedVersion === undefined || markedAt < claimedVersion);
    return withSchema(framed ? frameScriptedWorkflowBrief(request.brief) : request.brief);
  };
  const previous = [...claimsBefore(run, claim)]
    .reverse()
    .find((candidate) => candidate.ended !== undefined && !withdrawn(candidate));
  if (claim.slot.startsWith("correction-")) {
    const errors = previous?.ended?.payload.outputErrors;
    return withSchema(
      errors === undefined
        ? "Your output did not match the requested schema. Submit it again."
        : `Your output did not match the requested schema:\n${errors}\nCorrect it and submit again.`,
    );
  }
  if (claim.slot.startsWith("continuation-")) {
    if (previous?.ended?.payload.outcome === "usage-limited") {
      // The stopped turn's prompt as that claim sent it.
      return stoppedPrompt(previous) ?? briefSentBy(previous.claimedVersion);
    }
    return RESTART_CONTINUATION_PROMPT;
  }
  const own = run.steps[claim.seq - 1]?.attempts
    .find((attempt) => attempt.attempt === claim.attempt)
    ?.claims.find((candidate) => candidate.slot === claim.slot && candidate.claim === claim.claim);
  return briefSentBy(own?.claimedVersion);
}

/** Who a step's turn says sent it: the workflow, by the name its run started with. */
export function scriptedWorkflowSender(run: ScriptedWorkflowFoldedRun): MessageSender {
  return { kind: "automation", ...senderName(run.started.workflow) };
}

/**
 * The attempt's claims journaled before this one, in journal order; all of
 * them while this one is still being claimed. Claim numbers restart in each
 * slot, so only the order says which came first.
 */
function claimsBefore(
  run: ScriptedWorkflowFoldedRun,
  claim: ScriptedWorkflowClaimRef,
): ReadonlyArray<ScriptedWorkflowFoldedClaim> {
  const claims =
    run.steps[claim.seq - 1]?.attempts.find((attempt) => attempt.attempt === claim.attempt)
      ?.claims ?? [];
  const own = claims.findIndex(
    (candidate) => candidate.slot === claim.slot && candidate.claim === claim.claim,
  );
  return own < 0 ? claims : claims.slice(0, own);
}

/**
 * A claim whose accepted turn was refused in preparation, before any provider
 * request. It reads like an unsent claim, so it is never the turn a later
 * claim corrects or continues, nor a turn that supersedes a continuation.
 */
export function withdrawn(claim: ScriptedWorkflowFoldedClaim): boolean {
  return claim.ended?.payload.outcome === "refused";
}

/** The stopped turn a continuation slot continues: the attempt's last accepted claim before it. */
export function stoppedClaim(
  run: ScriptedWorkflowFoldedRun,
  claim: ScriptedWorkflowClaimRef,
): ScriptedWorkflowFoldedClaim | undefined {
  return [...claimsBefore(run, claim)]
    .reverse()
    .find((candidate) => candidate.accepted !== undefined && !withdrawn(candidate));
}

/**
 * The predecessor rule for a Work continuation, read from Work's own turns.
 * Call the stopped turn A and the continuation's turn B. Before Work accepts
 * B, A is still the thread's latest turn; once Work accepted B, the thread's
 * turns after A are exactly B. Throughout, the thread is not Done and still
 * runs on A's provider instance, which an account move changes.
 */
export function scriptedWorkflowWorkPredecessorHolds(
  work: Pick<ScriptedWorkflowWorkReceiver, "observeTurn" | "readThread" | "turnsOnThread">,
): (
  run: ScriptedWorkflowFoldedRun,
  claim: ScriptedWorkflowClaimRef,
  phase: "before-acceptance" | "after-acceptance",
) => boolean {
  return (run, claim, phase) => {
    // The driver asks before acceptance while it claims, so B may not be journaled yet.
    const claims =
      run.steps[claim.seq - 1]?.attempts.find((attempt) => attempt.attempt === claim.attempt)
        ?.claims ?? [];
    const own = claims.find(
      (candidate) => candidate.slot === claim.slot && candidate.claim === claim.claim,
    );
    // The attempt's own withdrawn continuations sent nothing; they are not "another turn".
    const withdrawnTurns = new Set(
      claims.flatMap((candidate) =>
        candidate.identity.mode === THREAD_ROUTE.folder && withdrawn(candidate)
          ? [candidate.identity.requestId]
          : [],
      ),
    );
    const stopped = stoppedClaim(run, claim);
    if (stopped?.identity.mode !== THREAD_ROUTE.folder) return false;
    const read = work.observeTurn(stopped.identity.requestId);
    if (read.status !== "found") return false;
    const predecessor = read.turn;
    const threadId = String(predecessor.threadId);
    const thread = work.readThread(threadId);
    if (thread === undefined || thread.completionConfirmed === true) return false;
    if (String(thread.providerInstanceId) !== String(predecessor.authority.providerInstanceId)) {
      return false;
    }
    const turns = work.turnsOnThread(threadId).map((turn) => String(turn.requestId));
    const index = turns.indexOf(String(predecessor.requestId));
    if (index < 0) return false;
    const after = turns.slice(index + 1).filter((requestId) => !withdrawnTurns.has(requestId));
    if (phase === "before-acceptance") return after.length === 0;
    return (
      own?.identity.mode === THREAD_ROUTE.folder &&
      after.length === 1 &&
      after[0] === own.identity.requestId
    );
  };
}

export function truncateReply(text: string): {
  readonly text: string;
  readonly truncated: boolean;
} {
  const redacted = redactScriptedWorkflowText(text);
  if (Buffer.byteLength(JSON.stringify(redacted), "utf8") <= MAX_SCRIPTED_WORKFLOW_REPLY_BYTES) {
    return { text: redacted, truncated: false };
  }
  // The driver fits the encoded text exactly; this keeps the read bounded first.
  return { text: redacted.slice(0, MAX_SCRIPTED_WORKFLOW_REPLY_BYTES), truncated: true };
}

/** How Work recorded the turn's end, by the turn-end order; undefined while it runs or waits. */
function turnEnd(
  work: ScriptedWorkflowWorkReceiver,
  turn: FolderTurnState,
): ScriptedWorkflowReceiverTurnEnd | undefined {
  const endedAt = turn.updatedAt;
  const usageLimit = turn.failure?.usageLimit;
  switch (turn.status) {
    case "accepted":
    case "running":
      return undefined;
    case "waiting":
      // Waiting for the person (an approval) is not an end; a usage limit is.
      if (usageLimit === undefined) return undefined;
      return {
        kind: "usage-limited",
        endedAt,
        ...(usageLimit.resetsAt === undefined ? {} : { resetAt: usageLimit.resetsAt }),
        resetValid: work.resetValid({
          threadId: String(turn.threadId),
          turnId: String(turn.turnId),
          usageLimit,
        }),
      };
    case "completed":
      return { kind: "completed", endedAt };
    case "cancelled":
      return { kind: "stopped", endedAt };
    case "failed":
      if (turn.failure?.cause === "restart" || turn.failure?.cause === "restart-before-provider") {
        return { kind: "restart-interrupted", endedAt };
      }
      if (turn.failure?.cause === "admission-withdrawn") return { kind: "withdrawn", endedAt };
      if (usageLimit !== undefined) {
        return {
          kind: "usage-limited",
          endedAt,
          ...(usageLimit.resetsAt === undefined ? {} : { resetAt: usageLimit.resetsAt }),
          resetValid: work.resetValid({
            threadId: String(turn.threadId),
            turnId: String(turn.turnId),
            usageLimit,
          }),
        };
      }
      return { kind: "failed", endedAt };
  }
}

function refusalAnswer(
  error: FolderTurnServiceError,
  threadBusy: () => boolean,
): ScriptedWorkflowReceiverAnswer {
  switch (error.failure.category) {
    case "unauthorized":
      return "unauthorized";
    case "invalid":
      return error.failure.message === FOLDER_THREAD_MARKED_DONE_TURN_REFUSAL
        ? "thread-done"
        : "other-refusal";
    case "stale":
      // Work also answers `stale` for a changed binding, folder or model,
      // which no wait clears: only a thread that is busy now waits for idle.
      return threadBusy() ? "thread-busy" : "other-refusal";
    default:
      return "other-refusal";
  }
}

/**
 * The workflow's launch port for Work agent steps. Every call runs as the
 * host itself. The claim's ids are the turn's request and turn ids, so a
 * repeated send lands on the turn the first one started, and a lookup reads
 * that exact turn.
 */
export function createScriptedWorkflowWorkLaunchPort(
  options: ScriptedWorkflowWorkLaunchOptions,
): ScriptedWorkflowAgentLaunchPort {
  const { store, work, outputs } = options;

  const linkedThread = (claim: ScriptedWorkflowClaimRef): string | undefined =>
    store.projection.link(scriptedWorkflowThreadLinkId(claim.runId, claim.seq, claim.attempt))
      ?.workflowLinkedThreadId;

  const owner = (claim: ScriptedWorkflowLaunchClaim): StructuredOutputOwner | undefined =>
    claim.identity.mode !== THREAD_ROUTE.folder
      ? undefined
      : {
          key: claimKey(claim),
          turnId: claim.identity.turnId,
          redact: redactScriptedWorkflowValue,
          maxValueBytes: MAX_SCRIPTED_WORKFLOW_AGENT_OUTPUT_BYTES,
          admit: (value) => options.admitOutput(claim, value),
        };

  return {
    prepareThread: async (input): Promise<ScriptedWorkflowPrepareThreadAnswer> => {
      if (input.claim.identity.mode !== THREAD_ROUTE.folder) {
        return { status: "refused", answer: "other-refusal", message: "Not a Work step." };
      }
      // A thread an earlier claim created is adopted; a continued one must still exist.
      if (work.readThread(input.threadId) !== undefined) return { status: "ready" };
      if (input.continued) {
        return {
          status: "refused",
          answer: "other-refusal",
          message: "The step's thread is gone.",
        };
      }
      // The run's own approval, not the current revision's: a newer Enable approves new starts only.
      const snapshot = store.projection.approvedSnapshotOf(input.run);
      const model =
        (input.request.model === undefined ? undefined : snapshot?.models[input.request.model]) ??
        snapshot?.defaultModel;
      const bindingRevisionId = work.bindingRevisionOf(input.projectId);
      if (model === undefined || bindingRevisionId === undefined) {
        return {
          status: "refused",
          answer: "unauthorized",
          message: "The workflow's approved model or Project binding is unavailable.",
        };
      }
      try {
        await work.createThread({
          kind: THREAD_COMMAND.folder.create,
          threadId: input.threadId,
          projectId: input.projectId,
          title:
            input.request.title ??
            `${String(input.run.started.workflow)}: ${input.run.steps[input.claim.seq - 1]?.name ?? "step"}`,
          providerInstanceId: model.providerInstanceId,
          modelId: model.model,
          hostId: LOCAL_HOST_ID,
          bindingRevisionId,
          workingDirectory: ".",
          access: input.run.started.runLevel,
        });
        return { status: "ready" };
      } catch (error) {
        // A creation that raced an earlier claim's is adopted.
        if (work.readThread(input.threadId) !== undefined) return { status: "ready" };
        return {
          status: "refused",
          answer:
            error instanceof FolderThreadServiceError && error.failure.category === "unauthorized"
              ? "unauthorized"
              : "other-refusal",
          message: error instanceof Error ? error.message : "The step's thread was not created.",
        };
      }
    },

    hold: (claim) => {
      const threadId = linkedThread(claim);
      const run = store.readRun(claim.runId);
      const schema = run === undefined ? undefined : agentRequest(run, claim.seq)?.output;
      const held = owner(claim);
      // A step with no schema, or one whose thread does not exist yet, has nothing to hold.
      if (threadId === undefined || schema === undefined || held === undefined) return "held";
      if (typeof schema !== "object" || schema === null || Array.isArray(schema)) return "held";
      return outputs.hold(threadId, held, schema as Readonly<Record<string, unknown>>);
    },

    release: (claim) => {
      const threadId = linkedThread(claim);
      if (threadId !== undefined) outputs.release(threadId, claimKey(claim));
    },

    send: async (input): Promise<ScriptedWorkflowSendAnswer> => {
      const { claim } = input;
      if (claim.identity.mode !== THREAD_ROUTE.folder) {
        return { status: "refused", answer: "other-refusal", message: "Not a Work step." };
      }
      const identity = claim.identity;
      const thread = work.readThread(input.threadId);
      if (thread === undefined) {
        return {
          status: "refused",
          answer: "other-refusal",
          message: "The step's thread is gone.",
        };
      }
      const bindingRevisionId =
        thread.bindingRevisionId === undefined
          ? work.bindingRevisionOf(String(thread.projectId))
          : String(thread.bindingRevisionId);
      if (bindingRevisionId === undefined) {
        return {
          status: "refused",
          answer: "unauthorized",
          message: "The thread has no bound Project revision.",
        };
      }
      // Another turn on a continued thread runs first; a repeat of this
      // claim's own send is answered by Work from the turn it started.
      if (
        work.threadBusy(input.threadId) &&
        work.observeTurn(identity.requestId).status !== "found"
      ) {
        return {
          status: "refused",
          answer: "thread-busy",
          message: "Another turn is running on the step's thread.",
        };
      }
      // After the busy check, so a person's turn still running on a continued
      // thread is not marked in the middle of that turn. The busy check lets a
      // repeat of this claim's own send through on a busy thread, so a receipt
      // that would write asks again whether a turn is running.
      const unrecorded = scriptedWorkflowIngestionRefusal(
        input.run,
        input.threadId,
        claim,
        options.recordIngestion,
        () => work.threadBusy(input.threadId),
      );
      if (unrecorded !== undefined) return unrecorded;
      if (claim.slot.startsWith("continuation-")) {
        // Fenced first, so a stale or revoked continuation lifts no harness recovery.
        const current = input.fence("admission");
        if (current.status !== "current") {
          return { status: "fenced", recorded: current.status === "refused" };
        }
        const stopped = stoppedClaim(input.run, claim);
        if (stopped?.identity.mode === THREAD_ROUTE.folder) {
          const prepared = await work.prepareContinuation(
            input.threadId,
            stopped.identity.requestId,
          );
          if (prepared.status === "held") {
            return { status: "refused", answer: "cannot-resume", message: prepared.detail };
          }
        }
      }
      const prompt = promptFor(input.run, claim, input.request, (previous) => {
        if (previous.identity.mode !== THREAD_ROUTE.folder) return undefined;
        const read = work.observeTurn(previous.identity.requestId);
        return read.status === "found" ? read.turn.prompt : undefined;
      });
      // Again after the continuation's preparation, which awaits: a clear in
      // between would otherwise leave the fence without the receipt, and a
      // turn started in between must not get the receipt in its middle.
      const cleared = scriptedWorkflowIngestionRefusal(
        input.run,
        input.threadId,
        claim,
        options.recordIngestion,
        () => work.threadBusy(input.threadId),
      );
      if (cleared !== undefined) return cleared;
      let fenced: ReturnType<typeof input.fence> | undefined;
      // The receiver's own refusal (spend ceiling, or an extension no longer in force), journaled before it answered.
      let spend: ReturnType<ScriptedWorkflowOwnership["recordRefusal"]> | undefined;
      let admission: FolderTurnAdmission;
      try {
        admission = await work.startTurn(
          {
            kind: THREAD_COMMAND.folder.startTurn,
            requestId: identity.requestId,
            threadId: input.threadId,
            turnId: identity.turnId,
            prompt,
            authority: {
              hostId: LOCAL_HOST_ID,
              projectId: String(thread.projectId),
              bindingRevisionId,
              workingDirectory: thread.workingDirectory ?? ".",
              ...(thread.workingFolderId === undefined
                ? {}
                : { workingFolderId: String(thread.workingFolderId) }),
              confinementPosture: "project-root-confined",
              providerInstanceId: String(thread.providerInstanceId),
              modelId: String(thread.modelId),
            },
          },
          {
            runLevel: input.run.started.runLevel,
            sender: scriptedWorkflowSender(input.run),
            admissionCurrent: (phase) => {
              const answer = input.fence(phase ?? "admission");
              if (answer.status !== "current") fenced ??= answer;
              return answer.status === "current";
            },
            recordSpendRefusal: () => {
              spend = options.ownership.recordRefusal(claim, "spend-ceiling");
            },
            recordAuthorityRefusal: () => {
              spend = options.ownership.recordRefusal(claim, "authority");
            },
          },
        );
      } catch (error) {
        if (spend !== undefined) return { status: "fenced", recorded: spend.status === "refused" };
        if (fenced !== undefined) {
          return { status: "fenced", recorded: fenced.status === "refused" };
        }
        if (error instanceof FolderTurnServiceError) {
          return {
            status: "refused",
            answer: refusalAnswer(error, () => work.threadBusy(input.threadId)),
            message: error.failure.message,
          };
        }
        // No answer: the claim's evidence is looked up once nothing is in flight.
        throw error;
      }
      switch (admission.kind) {
        case "draining":
          return { status: "refused", answer: "draining", message: admission.failure.message };
        case "accepted":
          if (
            String(admission.turn.requestId) !== identity.requestId ||
            String(admission.turn.turnId) !== identity.turnId
          ) {
            // Another turn holds the request id: only a lookup can classify it.
            throw new Error("The request id names another turn.");
          }
          return { status: "accepted", acceptedAt: admission.turn.acceptedAt };
        case "ambiguous":
          throw new Error(admission.message);
        case "not-created":
          return { status: "refused", answer: "other-refusal", message: admission.message };
      }
    },

    lookup: async (claim): Promise<ScriptedWorkflowLookupAnswer> => {
      if (claim.identity.mode !== THREAD_ROUTE.folder) return { status: "read-failed" };
      const identity = claim.identity;
      const read = work.observeTurn(identity.requestId);
      if (read.status === "read-failed") return { status: "read-failed" };
      const threadId = linkedThread(claim);
      if (read.status === "absent") {
        // The purge erased the link with the thread, so the run's own steps
        // name the thread whose purge record is read.
        const attemptThread =
          threadId ??
          scriptedWorkflowAttemptThreadId(store.projection, claim.runId, claim.seq, claim.attempt);
        if (attemptThread !== undefined && work.threadPurged?.(attemptThread) === true) {
          return { status: "thread-missing", known: threadId !== undefined, purged: true };
        }
        if (threadId !== undefined && work.readThread(threadId) === undefined) {
          return { status: "thread-missing", known: true, purged: false };
        }
        return { status: "absent" };
      }
      const turn = read.turn;
      if (
        String(turn.turnId) !== identity.turnId ||
        (threadId !== undefined && String(turn.threadId) !== threadId)
      ) {
        return { status: "conflict", message: "The request id names another turn." };
      }
      const end = turnEnd(work, turn);
      const errors = outputs.lastErrors(String(turn.threadId), claimKey(claim));
      const holdDetail =
        end?.kind === "restart-interrupted"
          ? work.cutOffHold?.(String(turn.threadId), identity.requestId)
          : undefined;
      return {
        status: "found",
        acceptedAt: turn.acceptedAt,
        ...(end === undefined ? {} : { end }),
        ...(end === undefined || turn.response === undefined
          ? {}
          : { reply: truncateReply(turn.response) }),
        ...(errors === undefined || errors.length === 0
          ? {}
          : { outputErrors: redactScriptedWorkflowText(errors.join("\n")) }),
        ...(holdDetail === undefined ? {} : { holdDetail }),
      };
    },

    interrupt: async (claim) => {
      if (claim.identity.mode !== THREAD_ROUTE.folder) return;
      const read = work.observeTurn(claim.identity.requestId);
      if (read.status === "absent") return;
      // A failed read still stops the claim's turn by identity on its linked
      // thread; with no thread to name, the driver asks again after its delay.
      const threadId = read.status === "found" ? String(read.turn.threadId) : linkedThread(claim);
      if (threadId === undefined) throw new Error("The step's turn could not be read to stop it.");
      await work.cancelTurn({
        requestId: claim.identity.requestId,
        threadId,
        turnId: claim.identity.turnId,
      });
    },

    threadIdle: (threadId) => !work.threadBusy(threadId),
    threadExists: (threadId) => work.readThread(threadId) !== undefined,
    threadPurged: (threadId) => work.threadPurged?.(threadId) === true,
    readThreadWait: ({ threadId, projectId }) => readThreadWaitFacts(work, threadId, projectId),
  };
}

/**
 * What a thread wait reads of a folder thread, as an automation's thread-finish
 * wait reads it: only a turn that completed counts as finished, newest by its
 * last update, and Done is the thread's completion mark. A thread a purge
 * erased is `purged`; one archived, moved to another Project or deleted is
 * `unavailable`, which a person may retry once it is back.
 */
function readThreadWaitFacts(
  work: Pick<ScriptedWorkflowWorkReceiver, "readThread" | "turnsOnThread" | "threadPurged">,
  threadId: string,
  projectId: string,
): ScriptedWorkflowThreadWaitFacts {
  const thread = work.readThread(threadId);
  if (thread === undefined) {
    return work.threadPurged?.(threadId) === true
      ? { kind: "purged" }
      : { kind: "unavailable", reason: "deleted" };
  }
  if (thread.lifecycle === "deleting" || thread.lifecycle === "deleted") {
    return { kind: "unavailable", reason: "deleted" };
  }
  if (thread.lifecycle === "archived") return { kind: "unavailable", reason: "archived" };
  if (String(thread.projectId) !== projectId) return { kind: "unavailable", reason: "moved" };
  let latestCompletedTurn:
    | { readonly turnId: string; readonly completedAt: UtcTimestamp }
    | undefined;
  for (const turn of work.turnsOnThread(threadId)) {
    if (turn.status !== "completed") continue;
    if (latestCompletedTurn === undefined || turn.updatedAt >= latestCompletedTurn.completedAt) {
      latestCompletedTurn = { turnId: String(turn.turnId), completedAt: turn.updatedAt };
    }
  }
  const doneAt = thread.markedDoneAt ?? thread.completedAt;
  return {
    kind: "present",
    done: thread.completionConfirmed === true || thread.completedAt !== undefined,
    ...(doneAt === undefined ? {} : { doneAt }),
    ...(latestCompletedTurn === undefined ? {} : { latestCompletedTurn }),
  };
}

/**
 * The launch port the driver takes: Work's and Code's adapters behind one
 * port. A claim goes to the adapter of its identity's mode, which the claim
 * journaled from the Project's mode. A thread is Code's when Code's adapter
 * knows it, otherwise Work's. Thread waits read folder threads only.
 */
export function createScriptedWorkflowLaunchPort(input: {
  readonly [THREAD_ROUTE.folder]: ScriptedWorkflowAgentLaunchPort;
  readonly [THREAD_ROUTE.checkout]?: ScriptedWorkflowAgentLaunchPort;
  readonly modeOf: (projectId: string) => FolderBoundRoute | undefined;
}): ScriptedWorkflowAgentLaunchPort {
  const { work, code } = input;
  const unavailable = "Steps that need a checkout are unavailable on this host.";
  const of = (claim: ScriptedWorkflowLaunchClaim): ScriptedWorkflowAgentLaunchPort | undefined =>
    claim.identity.mode === THREAD_ROUTE.checkout ? code : work;
  const threadPort = (threadId: string): ScriptedWorkflowAgentLaunchPort =>
    code?.threadExists?.(threadId) === true ? code : work;
  return {
    prepareThread: async (prepare) =>
      (await of(prepare.claim)?.prepareThread(prepare)) ?? {
        status: "refused",
        answer: "other-refusal",
        message: unavailable,
      },
    hold: (claim) => of(claim)?.hold(claim) ?? "held",
    release: (claim) => of(claim)?.release(claim),
    send: async (send) =>
      (await of(send.claim)?.send(send)) ?? {
        status: "refused",
        answer: "other-refusal",
        message: unavailable,
      },
    lookup: async (claim) => (await of(claim)?.lookup(claim)) ?? { status: "read-failed" },
    interrupt: async (claim) => {
      const port = of(claim);
      if (port === undefined) throw new Error(unavailable);
      await port.interrupt(claim);
    },
    threadIdle: (threadId) => threadPort(threadId).threadIdle(threadId),
    threadExists: (threadId) =>
      work.threadExists?.(threadId) === true || code?.threadExists?.(threadId) === true,
    // A purged thread is gone from both, so each answers for its own records.
    threadPurged: (threadId) =>
      work.threadPurged?.(threadId) === true || code?.threadPurged?.(threadId) === true,
    // A host with no Code adapter runs a checkout Project's step as Work, which refuses it.
    modeOf: (projectId) => {
      const mode = input.modeOf(projectId);
      return mode === THREAD_ROUTE.checkout && code === undefined ? THREAD_ROUTE.folder : mode;
    },
    ...(code?.recoverCreation === undefined ? {} : { recoverCreation: code.recoverCreation }),
    readThreadWait: (wait) => work.readThreadWait(wait),
  };
}
