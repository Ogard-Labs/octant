import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import {
  decodeCodeOperationId,
  decodeThreadId,
  decodeProviderSessionId,
  decodeUtcTimestamp,
  type CheckoutThreadFailure,
  type UtcTimestamp,
} from "@octant/contracts";
import { MAX_SCRIPTED_WORKFLOW_AGENT_OUTPUT_BYTES } from "@octant/contracts/scripted-workflows";
import type {
  ScriptedWorkflowFoldedRun,
  ScriptedWorkflowReceiverAnswer,
  ScriptedWorkflowReceiverTurnEnd,
} from "@octant/domain/scripted-workflow-policy";
import {
  permissionModeOfFolderThreadAccess,
  threadAccessOf,
} from "@octant/domain/guardrail-policy";
import type {
  CodeOperationObservation,
  CodeOperationObservedRecord,
} from "../checkout/codeOperationObservation";
import { CheckoutThreadServiceError } from "../checkout/checkoutThreadService";
import type {
  OwnedOutputAdmission,
  StructuredOutputOwner,
  StructuredOutputStore,
} from "../structuredOutput/structuredOutputService";
import {
  agentRequest,
  claimKey,
  promptFor,
  scriptedWorkflowSender,
  scriptedWorkflowIngestionRefusal,
  stoppedClaim,
  truncateReply,
  withdrawn,
  type ScriptedWorkflowIngestionRecorder,
} from "./scriptedWorkflowAgentLaunchPort";
import {
  scriptedWorkflowAttemptThreadId,
  scriptedWorkflowThreadLinkId,
  type ScriptedWorkflowEventStore,
} from "./scriptedWorkflowEventStore";
import type { ScriptedWorkflowCodeReceiver } from "./scriptedWorkflowHost";
import type {
  ScriptedWorkflowClaimRef,
  ScriptedWorkflowFenceAnswer,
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

export interface ScriptedWorkflowCodeLaunchOptions {
  readonly store: ScriptedWorkflowEventStore;
  readonly ownership: Pick<ScriptedWorkflowOwnership, "recordRefusal">;
  readonly outputs: StructuredOutputStore;
  readonly code: ScriptedWorkflowCodeReceiver;
  /**
   * The driver's own admission, which reads the thread's outside-content mark
   * in the transaction that accepts the output; bound late, since the driver
   * takes this port.
   */
  readonly admitOutput: (claim: ScriptedWorkflowClaimRef, value: unknown) => OwnedOutputAdmission;
  /**
   * Records the ingestion receipt a run marked as holding outside content
   * needs on the step's thread, once it exists and before each send. Absent,
   * such a run's step is refused as `ingestion-unrecorded` and claimed again
   * later.
   */
  readonly recordIngestion?: ScriptedWorkflowIngestionRecorder;
  readonly clock?: () => string;
}

/** How long a send waits for Code to let go of a turn whose end is already journaled. */
const ENDED_TURN_RELEASE_MS = 2_000;
const ENDED_TURN_POLL_MS = 20;

/** Code's message for a paused harness session; the only `waiting` refusal no wait clears. */
const HARNESS_PAUSED = "Resume the harness session to continue.";

/** How a refusal Code recorded or threw reads as a receiver answer. */
function checkoutThreadFailureAnswer(
  failure: CheckoutThreadFailure,
): ScriptedWorkflowReceiverAnswer {
  if (failure.cause === "spend-ceiling") return "spend-refused";
  switch (failure.category) {
    case "unauthorized":
      return "unauthorized";
    // A drain, or a store or model that cannot answer now: claimed again after 30 seconds.
    case "unavailable":
      return "draining";
    // A compaction, a checkpoint read or a session adoption ends by itself; a
    // paused harness session waits for the person.
    case "waiting":
      return failure.message.endsWith(HARNESS_PAUSED) ? "harness-paused" : "thread-busy";
    default:
      return "other-refusal";
  }
}

/**
 * The pause for a step's thread whose branch exists already. The branch is
 * derived from the thread id, so Continue meets the same branch until it is
 * gone; Code's own message for this case asks a window's person to check a
 * refreshed name, which a step never has.
 */
function branchTakenMessage(branch: string): string {
  return (
    `The branch ${branch} for the step's thread already exists, so the thread was not created. ` +
    "Retry starts the step on a new thread and keeps the branch and any commit on it. " +
    `To use this thread, delete the branch, then press Continue: git branch -D ${branch} discards any commit only that branch holds. ` +
    "Cancel ends the run."
  );
}

function sha256(text: string): string {
  return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

type ResultRecord = Extract<CodeOperationObservedRecord, { readonly kind: "result" }>;
type EndRecord = Extract<CodeOperationObservedRecord, { readonly kind: "result" | "state" }>;

/** A start result that put the turn on its way: the turn ran, whatever followed. */
function launched(record: CodeOperationObservedRecord): record is ResultRecord {
  return (
    record.kind === "result" &&
    (record.state === "running" || record.state === "waiting" || record.state === "completed")
  );
}

/**
 * The predecessor rule for a Code continuation, read from Code's own
 * operations. Call the stopped operation A and the continuation's own B.
 * Before Code accepts B, no provider turn but B follows A on the thread (Code
 * opens B's turn before its final acceptance check); once it accepted B, the
 * thread's turns after A are exactly B. Throughout, the thread
 * is active and not Done, and still runs on the provider instance and model
 * the run approved for the step, which an account move changes.
 */
export function scriptedWorkflowCodePredecessorHolds(
  code: Pick<
    ScriptedWorkflowCodeReceiver,
    "readThread" | "providerTurnsOnThread" | "observeOperation"
  >,
  approvedModel: (
    run: ScriptedWorkflowFoldedRun,
    seq: number,
  ) => { readonly providerInstanceId: string; readonly model: string } | undefined,
): (
  run: ScriptedWorkflowFoldedRun,
  claim: ScriptedWorkflowClaimRef,
  phase: "before-acceptance" | "after-acceptance",
) => boolean {
  return (run, claim, phase) => {
    const claims =
      run.steps[claim.seq - 1]?.attempts.find((attempt) => attempt.attempt === claim.attempt)
        ?.claims ?? [];
    const own = claims.find(
      (candidate) => candidate.slot === claim.slot && candidate.claim === claim.claim,
    );
    // The attempt's own withdrawn continuations sent nothing; they are not "another turn".
    const withdrawnTurns = new Set(
      claims.flatMap((candidate) =>
        candidate.identity.mode === THREAD_ROUTE.checkout && withdrawn(candidate)
          ? [candidate.identity.operationId]
          : [],
      ),
    );
    const stopped = stoppedClaim(run, claim);
    if (stopped?.identity.mode !== THREAD_ROUTE.checkout) return false;
    const read = code.observeOperation(stopped.identity.operationId);
    if (read.status !== "read") return false;
    const threadId = read.records.find((record) => record.kind !== "stop-requested");
    if (threadId === undefined || !("threadId" in threadId)) return false;
    let thread;
    try {
      thread = code.readThread(threadId.threadId);
    } catch {
      return false;
    }
    if (
      thread === undefined ||
      thread.lifecycle !== "active" ||
      thread.markedDoneAt !== undefined
    ) {
      return false;
    }
    const approved = approvedModel(run, claim.seq);
    if (
      approved === undefined ||
      String(thread.providerInstanceId) !== approved.providerInstanceId ||
      String(thread.modelId) !== approved.model
    ) {
      return false;
    }
    const turns = code.providerTurnsOnThread(threadId.threadId);
    const index = turns.indexOf(stopped.identity.operationId);
    if (index < 0) return false;
    const after = turns.slice(index + 1).filter((operationId) => !withdrawnTurns.has(operationId));
    const onlyOwn =
      own?.identity.mode === THREAD_ROUTE.checkout &&
      after.length === 1 &&
      after[0] === own.identity.operationId;
    // Code opens the continuation's own turn before its last acceptance
    // check, so that turn may already follow A then; any other turn may not.
    if (phase === "before-acceptance") return after.length === 0 || onlyOwn;
    return onlyOwn;
  };
}

/**
 * The workflow's launch port for Code agent steps. Every call runs as the
 * host itself. The claim's operation id is the turn's, so a repeated send
 * lands on the operation the first one started, and a lookup reads that
 * exact operation by its id alone.
 */
export function createScriptedWorkflowCodeLaunchPort(
  options: ScriptedWorkflowCodeLaunchOptions,
): ScriptedWorkflowAgentLaunchPort {
  const { store, code, outputs } = options;
  const clock = options.clock ?? (() => new Date().toISOString());
  /** Cut-off claims whose thread's restart queue this process already let go. */
  const queuesReleased = new Set<string>();

  const linkedThread = (claim: ScriptedWorkflowClaimRef): string | undefined =>
    store.projection.link(scriptedWorkflowThreadLinkId(claim.runId, claim.seq, claim.attempt))
      ?.workflowLinkedThreadId;
  const attemptThread = (claim: ScriptedWorkflowClaimRef): string | undefined =>
    linkedThread(claim) ??
    scriptedWorkflowAttemptThreadId(store.projection, claim.runId, claim.seq, claim.attempt);

  const owner = (claim: ScriptedWorkflowLaunchClaim): StructuredOutputOwner | undefined =>
    claim.identity.mode !== THREAD_ROUTE.checkout
      ? undefined
      : {
          key: claimKey(claim),
          // The Code tool builder binds a turn's output port to its operation id.
          turnId: claim.identity.operationId,
          redact: redactScriptedWorkflowValue,
          maxValueBytes: MAX_SCRIPTED_WORKFLOW_AGENT_OUTPUT_BYTES,
          admit: (value) => options.admitOutput(claim, value),
        };

  const readThread = (threadId: string) => {
    try {
      return { status: "read" as const, thread: code.readThread(threadId) };
    } catch {
      return { status: "read-failed" as const };
    }
  };

  /**
   * The digest the claim's start must carry, when it can be known: the
   * prompt it sends, which the evidence store keys by the SHA-256 of its
   * bytes. A usage continuation sends the stopped turn's own prompt, so
   * either that turn's digest or the brief's matches.
   */
  const expectedDigests = (
    claim: ScriptedWorkflowLaunchClaim,
  ): ReadonlyArray<string> | undefined => {
    const run = store.readRun(claim.runId);
    const request = run === undefined ? undefined : agentRequest(run, claim.seq);
    if (run === undefined || request === undefined) return undefined;
    let stoppedDigest: string | undefined;
    let resends = false;
    const text = promptFor(run, claim, request, (previous) => {
      resends = true;
      if (previous.identity.mode !== THREAD_ROUTE.checkout) return undefined;
      const read = code.observeOperation(previous.identity.operationId);
      if (read.status !== "read") return undefined;
      const started = read.records.find((record) => record.kind === "started");
      stoppedDigest = started?.kind === "started" ? started.promptDigest : undefined;
      return undefined;
    });
    if (!resends) return [sha256(text)];
    return stoppedDigest === undefined ? undefined : [stoppedDigest, sha256(text)];
  };

  /**
   * Once the step that holds a restart cut-off settles, moves to another
   * attempt or its run ends, the messages the restart held behind that turn
   * follow it: the workflow no longer continues it.
   */
  const releaseSettledCutOffs = (runId: string): void => {
    const run = store.readRun(runId);
    if (run === undefined) return;
    for (const step of run.steps) {
      const latest = step.attempts.at(-1);
      for (const attempt of step.attempts) {
        const done = run.ended !== undefined || attempt.settled !== undefined || attempt !== latest;
        if (!done) continue;
        for (const claim of attempt.claims) {
          if (
            claim.identity.mode !== THREAD_ROUTE.checkout ||
            claim.ended?.payload.outcome !== "cut-off"
          )
            continue;
          const ref = {
            runId,
            seq: step.seq,
            attempt: attempt.attempt,
            slot: claim.slot,
            claim: claim.claim,
          };
          const key = claimKey(ref);
          const threadId = attemptThread(ref);
          if (threadId === undefined || queuesReleased.has(key)) continue;
          queuesReleased.add(key);
          void code.releaseRestartQueue(threadId).catch(() => {
            queuesReleased.delete(key);
          });
        }
      }
    }
  };

  /** The turn's end by the turn-end order; undefined while it runs or waits on a live ask. */
  const turnEnd = (
    threadId: string,
    operationId: string,
    after: ReadonlyArray<CodeOperationObservedRecord>,
    openAsks: number,
  ): ScriptedWorkflowReceiverTurnEnd | "unended" => {
    const stopMarked = after.some((record) => record.kind === "stop-requested");
    const last = [...after]
      .reverse()
      .find((record): record is EndRecord => record.kind === "result" || record.kind === "state");
    if (last === undefined) return "unended";
    const endedAt = decodeUtcTimestamp(last.at);
    const usageLimit = last.failure?.usageLimit;
    const usageLimited = (
      limit: NonNullable<typeof usageLimit>,
    ): ScriptedWorkflowReceiverTurnEnd => ({
      kind: "usage-limited",
      endedAt,
      ...(limit.resetsAt === undefined ? {} : { resetAt: limit.resetsAt }),
      resetValid: code.resetValid({ threadId, turnId: operationId, usageLimit: limit }),
    });
    switch (last.state) {
      case "running":
      case "refused":
        return "unended";
      case "waiting":
        if (usageLimit !== undefined) return usageLimited(usageLimit);
        // A turn this process still runs is waiting on the person live; one
        // that ended asking reads as completed, never as running.
        if (openAsks > 0 && !code.operationLive(operationId)) return { kind: "completed", endedAt };
        return "unended";
      case "completed":
        return { kind: "completed", endedAt };
      case "interrupted":
        if (last.failure?.cause === "restart") return { kind: "restart-interrupted", endedAt };
        return { kind: "stopped", endedAt };
      case "failed":
        if (last.failure?.cause === "restart") return { kind: "restart-interrupted", endedAt };
        if (usageLimit !== undefined) return usageLimited(usageLimit);
        return stopMarked ? { kind: "stopped", endedAt } : { kind: "failed", endedAt };
    }
  };

  const lookupRead = async (
    claim: ScriptedWorkflowLaunchClaim,
    operationId: string,
    settleCutOff: boolean,
  ): Promise<ScriptedWorkflowLookupAnswer> => {
    const read: CodeOperationObservation = code.observeOperation(operationId);
    if (read.status !== "read") return { status: "read-failed" };
    const linked = linkedThread(claim);
    if (read.records.length === 0) {
      const threadId = attemptThread(claim);
      if (threadId === undefined) return { status: "absent" };
      const thread = readThread(threadId);
      if (thread.status === "read-failed") return { status: "read-failed" };
      if (thread.thread !== undefined) return { status: "absent" };
      return {
        status: "thread-missing",
        known: linked !== undefined || code.threadOnRecord(threadId),
        purged: code.threadPurged(threadId),
      };
    }
    const elsewhere = read.records.some(
      (record) =>
        record.kind !== "stop-requested" && linked !== undefined && record.threadId !== linked,
    );
    if (elsewhere)
      return { status: "conflict", message: "The operation id names a turn on another thread." };
    const started = read.records.find((record) => record.kind === "started");
    if (started?.kind === "started") {
      const expected = expectedDigests(claim);
      if (expected !== undefined && !expected.includes(started.promptDigest)) {
        return {
          status: "conflict",
          message: "The operation id names a turn with another prompt.",
        };
      }
    }
    const runningAt = read.records.findIndex(launched);
    if (
      runningAt < 0 &&
      started?.kind === "started" &&
      settleCutOff &&
      !read.records.some((record) => record.kind === "result" || record.kind === "state") &&
      !code.operationLive(operationId)
    ) {
      // A start no process runs any more, with no end. Code refuses every
      // other turn on the thread until it reads this one settled (a restart
      // run showed the next claim's send refused as "stopped before the
      // provider started"), so its restart settlement is recorded first.
      const settled = await code.settleCutOffOperation(started.threadId, operationId);
      if (settled.status === "read-failed" || settled.status === "append-failed")
        return { status: "read-failed" };
      if (settled.status !== "live") return lookupRead(claim, operationId, false);
    }
    if (runningAt < 0) {
      // Never launched. A person's Stop reads from any of its records; a
      // refusal names its cause; a start with nothing else, or only a
      // restart's settlement, sent nothing to its provider.
      const stoppedByPerson = read.records.some(
        (record) =>
          record.kind === "stop-requested" ||
          (record.kind === "result" &&
            record.state === "interrupted" &&
            record.failure?.cause !== "restart"),
      );
      if (stoppedByPerson) return { status: "absent", refusal: { answer: "stopped" } };
      const refused = read.records.find(
        (record): record is EndRecord =>
          (record.kind === "result" || record.kind === "state") &&
          (record.state === "refused" || record.state === "failed") &&
          record.failure !== undefined &&
          record.failure.cause !== "restart",
      );
      if (refused?.failure !== undefined) {
        return {
          status: "absent",
          refusal: {
            answer: checkoutThreadFailureAnswer(refused.failure),
            message: refused.failure.message,
          },
        };
      }
      return { status: "absent", refusal: { answer: "nothing-journaled" } };
    }
    const running = read.records[runningAt];
    if (running === undefined || running.kind !== "result") return { status: "read-failed" };
    const threadId = running.threadId;
    const end = turnEnd(threadId, operationId, read.records.slice(runningAt), read.openAsks.length);
    if (end === "unended" && settleCutOff && !code.operationLive(operationId)) {
      // A turn no process runs any more was cut off by a restart: it is
      // settled by its id alone, and read again.
      const settled = await code.settleCutOffOperation(threadId, operationId);
      switch (settled.status) {
        case "unlaunched":
          return { status: "absent", refusal: { answer: "nothing-journaled" } };
        case "settled":
        case "ended":
          return lookupRead(claim, operationId, false);
        case "read-failed":
        case "append-failed":
          return { status: "read-failed" };
        case "live":
          break;
      }
    }
    const ended = end === "unended" ? undefined : end;
    const errors = outputs.lastErrors(threadId, claimKey(claim));
    const reply = ended === undefined ? undefined : code.replyOf(threadId, operationId);
    const hold =
      ended?.kind === "restart-interrupted" ? code.restartHold(threadId, operationId) : undefined;
    return {
      status: "found",
      acceptedAt: decodeUtcTimestamp(running.at),
      ...(ended === undefined ? {} : { end: ended }),
      ...(reply === undefined ? {} : { reply: truncateReply(reply) }),
      ...(errors === undefined || errors.length === 0
        ? {}
        : { outputErrors: redactScriptedWorkflowText(errors.join("\n")) }),
      ...(hold === undefined ? {} : { holdDetail: hold.detail }),
    };
  };

  const ingestionRefusal = (
    run: ScriptedWorkflowFoldedRun,
    threadId: string,
    claim: ScriptedWorkflowClaimRef,
    threadBusy?: () => boolean,
  ) => scriptedWorkflowIngestionRefusal(run, threadId, claim, options.recordIngestion, threadBusy);

  /**
   * Code journals a turn's end before its runtime lets go of the thread, and
   * nothing is journaled when it does. A correction, or the next step on the
   * same thread, sent at the end the run recorded found the thread still busy
   * with that same turn on the real runtime, and waited out the whole retry
   * delay. While a turn this run already recorded as ended is still live in
   * Code, the send waits a short while for the thread to come free. Answers
   * whether it did.
   */
  const endedTurnsLetGo = async (
    run: ScriptedWorkflowFoldedRun,
    threadId: string,
  ): Promise<boolean> => {
    const ended = run.steps.flatMap((step) =>
      step.attempts.flatMap((attempt) =>
        attempt.claims.flatMap((candidate) =>
          candidate.identity.mode === THREAD_ROUTE.checkout && candidate.ended !== undefined
            ? [candidate.identity.operationId]
            : [],
        ),
      ),
    );
    if (!ended.some((operationId) => code.operationLive(operationId))) return false;
    const deadline = Date.now() + ENDED_TURN_RELEASE_MS;
    while (code.threadBusy(threadId)) {
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, ENDED_TURN_POLL_MS));
    }
    return true;
  };

  const acceptedAtOf = (operationId: string): UtcTimestamp => {
    const read = code.observeOperation(operationId);
    const record = read.status === "read" ? read.records.find(launched) : undefined;
    return decodeUtcTimestamp(record?.at ?? clock());
  };

  return {
    prepareThread: async (input): Promise<ScriptedWorkflowPrepareThreadAnswer> => {
      if (input.claim.identity.mode !== THREAD_ROUTE.checkout) {
        return { status: "refused", answer: "other-refusal", message: "Not a Code step." };
      }
      const existing = readThread(input.threadId);
      if (existing.status === "read-failed") return { status: "read-failed" };
      // A thread an earlier claim created is adopted; a continued one must still exist.
      if (existing.thread !== undefined) return { status: "ready" };
      if (input.continued) {
        return {
          status: "refused",
          answer: "other-refusal",
          message: "The step's thread is gone.",
        };
      }
      const before = input.fence("creation");
      if (before.status !== "current") {
        return { status: "fenced", recorded: before.status === "refused" };
      }
      // The run's own approval, not the current revision's: a newer Enable approves new starts only.
      const snapshot = store.projection.approvedSnapshotOf(input.run);
      const model =
        (input.request.model === undefined ? undefined : snapshot?.models[input.request.model]) ??
        snapshot?.defaultModel;
      if (model === undefined) {
        return {
          status: "refused",
          answer: "unauthorized",
          message: "The workflow's approved model is unavailable.",
        };
      }
      const access = threadAccessOf(permissionModeOfFolderThreadAccess(input.run.started.runLevel));
      let kept: ScriptedWorkflowFenceAnswer | undefined;
      try {
        await code.createThread(
          {
            threadId: input.threadId,
            projectId: input.projectId,
            title:
              input.request.title ??
              `${String(input.run.started.workflow)}: ${input.run.steps[input.claim.seq - 1]?.name ?? "step"}`,
            providerInstanceId: model.providerInstanceId,
            modelId: model.model,
            executionPolicy: access.executionPolicy,
            autoApprove: access.autoApprove,
          },
          {
            signal: input.signal,
            onCreationBoundary: () => {
              const answer = input.fence("creation");
              if (answer.status === "current") return;
              kept = answer;
              throw new Error("The workflow's claim is no longer current.");
            },
          },
        );
      } catch (error) {
        if (kept !== undefined) return { status: "fenced", recorded: kept.status === "refused" };
        // A cancel or an erasure that lands past the boundary stops Code's
        // creation with Code's own failure (an aborted signal, or "waiting"
        // under the erasure's barrier). The fence names that cause, so the
        // claim reads as cancelled rather than as a refusal Code chose.
        const after = input.fence("creation");
        if (after.status !== "current") {
          return { status: "fenced", recorded: after.status === "refused" };
        }
        const branch =
          error instanceof CheckoutThreadServiceError &&
          error.creationRefusal?.reason === "branch-collision"
            ? error.creationRefusal.branch
            : undefined;
        return {
          status: "refused",
          answer:
            error instanceof CheckoutThreadServiceError && error.failure.category === "unauthorized"
              ? "unauthorized"
              : "other-refusal",
          message:
            branch !== undefined
              ? branchTakenMessage(branch)
              : error instanceof Error
                ? error.message
                : "The step's thread was not created.",
        };
      }
      const created = readThread(input.threadId);
      if (created.status === "read-failed") return { status: "read-failed" };
      if (created.thread === undefined) {
        return {
          status: "refused",
          answer: "other-refusal",
          message: "The step's thread was not created.",
        };
      }
      return ingestionRefusal(input.run, input.threadId, input.claim) ?? { status: "ready" };
    },

    recoverCreation: (threadId) => code.recoverUnboundCreation(threadId),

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
      releaseSettledCutOffs(claim.runId);
    },

    send: async (input): Promise<ScriptedWorkflowSendAnswer> => {
      const { claim } = input;
      if (claim.identity.mode !== THREAD_ROUTE.checkout) {
        return { status: "refused", answer: "other-refusal", message: "Not a Code step." };
      }
      const identity = claim.identity;
      const thread = code.readThread(input.threadId);
      if (thread === undefined) {
        return {
          status: "refused",
          answer: "other-refusal",
          message: "The step's thread is gone.",
        };
      }
      // Another turn on a continued thread runs first; a repeat of this
      // claim's own send is answered by Code from the operation it started.
      if (code.threadBusy(input.threadId) && !(await endedTurnsLetGo(input.run, input.threadId))) {
        const own = code.observeOperation(identity.operationId);
        if (own.status !== "read" || own.records.length === 0) {
          return {
            status: "refused",
            answer: "thread-busy",
            message: "Another turn is running on the step's thread.",
          };
        }
      }
      // After the busy check, so a person's turn still running on a continued
      // thread is not marked in the middle of that turn, and before the
      // continuation's early fence, which needs the receipt. The busy check
      // lets a repeat of this claim's own send through on a busy thread, so a
      // receipt that would write asks again whether a turn is running.
      const unmarked = ingestionRefusal(input.run, input.threadId, claim, () =>
        code.threadBusy(input.threadId),
      );
      if (unmarked !== undefined) return unmarked;
      const continuation = claim.slot.startsWith("continuation-");
      const stopped = continuation ? stoppedClaim(input.run, claim) : undefined;
      const stoppedOperation =
        stopped?.identity.mode === THREAD_ROUTE.checkout ? stopped.identity.operationId : undefined;
      const afterCutOff = stopped?.ended?.payload.outcome === "cut-off";
      if (continuation) {
        // Fenced first, so a stale or revoked continuation lifts nothing.
        const current = input.fence("admission");
        if (current.status !== "current") {
          return { status: "fenced", recorded: current.status === "refused" };
        }
        if (stoppedOperation !== undefined && afterCutOff) {
          const hold = code.restartHold(input.threadId, stoppedOperation);
          if (hold !== undefined) {
            return { status: "refused", answer: "cannot-resume", message: hold.detail };
          }
          const prepared = await code.prepareContinuation(input.threadId);
          if (prepared.status === "held") {
            return { status: "refused", answer: "cannot-resume", message: prepared.detail };
          }
        }
      }
      const text = promptFor(input.run, claim, input.request, (previous) =>
        previous.identity.mode === THREAD_ROUTE.checkout
          ? code.stoppedPrompt(previous.identity.operationId)
          : undefined,
      );
      let prompt;
      try {
        prompt = await code.stageEvidence(input.threadId, text);
      } catch (error) {
        // Code refuses to stage a prompt on a thread the host may no longer
        // send to, such as one whose Project was archived after its creation.
        // That refusal has no answer of its own to read later, so the fence
        // names the change that caused it, as it would at admission.
        if (!(error instanceof CheckoutThreadServiceError)) throw error;
        const answer = input.fence("admission");
        if (answer.status !== "current") {
          return { status: "fenced", recorded: answer.status === "refused" };
        }
        return {
          status: "refused",
          answer: checkoutThreadFailureAnswer(error.failure),
          message: error.failure.message,
        };
      }
      // Again after the awaits since the busy check: a clear in between would
      // otherwise leave the fence without the receipt, and a turn the person
      // started in between must not get the receipt in its middle.
      const unrecorded = ingestionRefusal(input.run, input.threadId, claim, () =>
        code.threadBusy(input.threadId),
      );
      if (unrecorded !== undefined) return unrecorded;
      let fenced: ScriptedWorkflowFenceAnswer | undefined;
      // The receiver's own refusal (spend ceiling, or an extension no longer in force), journaled before it answered.
      let receiver: ScriptedWorkflowFenceAnswer | undefined;
      const current = (): boolean => {
        const answer = input.fence("admission");
        if (answer.status !== "current") fenced ??= answer;
        return answer.status === "current";
      };
      let result;
      try {
        result = await code.startTurn(
          {
            kind: "start-provider-turn",
            operationId: decodeCodeOperationId(identity.operationId),
            threadId: decodeThreadId(input.threadId),
            checkoutId: thread.checkoutId,
            // The claim's requested session; Code may take up another, which the receipt never records.
            sessionId: decodeProviderSessionId(identity.sessionId),
            prompt,
          },
          {
            sender: scriptedWorkflowSender(input.run),
            admissionCurrent: current,
            acceptanceCurrent: current,
            recordSpendRefusal: () => {
              receiver = options.ownership.recordRefusal(claim, "spend-ceiling");
            },
            recordAuthorityRefusal: () => {
              receiver = options.ownership.recordRefusal(claim, "authority");
            },
          },
        );
      } catch (error) {
        if (receiver !== undefined)
          return { status: "fenced", recorded: receiver.status === "refused" };
        if (fenced !== undefined)
          return { status: "fenced", recorded: fenced.status === "refused" };
        if (error instanceof CheckoutThreadServiceError) {
          return {
            status: "refused",
            answer: checkoutThreadFailureAnswer(error.failure),
            message: error.failure.message,
          };
        }
        // No answer: the claim's evidence is looked up once nothing is in flight.
        throw error;
      }
      if (result.kind === "provider-turn-state") {
        if (
          result.state === "running" ||
          result.state === "waiting" ||
          result.state === "completed"
        ) {
          if (continuation && afterCutOff && stoppedOperation !== undefined) {
            // The person's messages held behind the cut-off turn now follow
            // the workflow's continuation, as they follow the host's own.
            await code.releaseRestartQueue(input.threadId).catch(() => undefined);
            await code.liftRestartRecovery(input.threadId, stoppedOperation).catch(() => undefined);
          }
          return { status: "accepted", acceptedAt: acceptedAtOf(identity.operationId) };
        }
        if (result.state === "interrupted" && result.failure?.cause !== "restart") {
          return {
            status: "refused",
            answer: "stopped",
            message: "The turn was stopped before it ran.",
          };
        }
      }
      if (receiver !== undefined)
        return { status: "fenced", recorded: receiver.status === "refused" };
      if (fenced !== undefined) return { status: "fenced", recorded: fenced.status === "refused" };
      const failure =
        result.kind === "operation-failed" || result.kind === "provider-turn-state"
          ? result.failure
          : undefined;
      if (failure === undefined)
        throw new Error("The host returned no outcome when starting the checkout step.");
      return {
        status: "refused",
        answer: checkoutThreadFailureAnswer(failure),
        message: failure.message,
      };
    },

    lookup: async (claim): Promise<ScriptedWorkflowLookupAnswer> => {
      if (claim.identity.mode !== THREAD_ROUTE.checkout) return { status: "read-failed" };
      return lookupRead(claim, claim.identity.operationId, true);
    },

    interrupt: async (claim) => {
      if (claim.identity.mode !== THREAD_ROUTE.checkout) return;
      const read = code.observeOperation(claim.identity.operationId);
      const recorded =
        read.status === "read"
          ? read.records.find((record) => record.kind !== "stop-requested")
          : undefined;
      const threadId =
        recorded !== undefined && "threadId" in recorded ? recorded.threadId : attemptThread(claim);
      if (threadId === undefined) {
        if (read.status === "read") return;
        throw new Error("The step's turn could not be read to stop it.");
      }
      // The host's own interrupt: no stop marker, so it never reads as the person's Stop.
      await code.interruptOperation({ threadId, operationId: claim.identity.operationId });
    },

    threadIdle: (threadId) => !code.threadBusy(threadId),
    threadExists: (threadId) => {
      const read = readThread(threadId);
      // A thread that cannot be read is not taken for gone.
      return read.status === "read-failed" || read.thread !== undefined;
    },
    threadPurged: (threadId) => code.threadPurged(threadId),
    readThreadWait: () => ({ kind: "unavailable", reason: "deleted" }),
  };
}
