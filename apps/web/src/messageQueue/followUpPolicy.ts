import {
  THREAD_ROUTE,
  decodeThreadId,
  type CheckoutAttachmentId,
  type FolderAttachmentId,
  type ThreadId,
  type ThreadMessageQueueCommand,
} from "@octant/contracts";
import { messageTiming, type TurnSendPreference } from "./turnSendPreference";
import type { ThreadMessageQueue } from "./useThreadMessageQueue";

export type FollowUpCompactionSend = "none" | "holds" | "queues";

export interface FollowUpRouteInput {
  readonly activeTurn: boolean;
  readonly compactionSend: FollowUpCompactionSend;
  readonly queue: Pick<ThreadMessageQueue, "available" | "busy" | "uncertain" | "snapshot">;
  readonly turnSendPreference: TurnSendPreference;
}

export type FollowUpSubmissionPlan =
  | { readonly kind: "blocked" }
  | { readonly kind: "enqueue"; readonly timing: "next-turn" | undefined }
  | { readonly kind: "direct" };

/**
 * Whether a follow-up must enter the host message queue instead of starting a
 * turn directly. Both folder and checkout workspaces follow this same rule:
 * an active turn, rule-started compaction, any waiting item, a paused queue or
 * a held queue all route through the host queue so order is preserved.
 */
export function shouldQueueFollowUp(
  input: Pick<FollowUpRouteInput, "activeTurn" | "compactionSend" | "queue">,
): boolean {
  const snapshot = input.queue.snapshot;
  return (
    input.activeTurn ||
    input.compactionSend === "queues" ||
    (snapshot?.items.length ?? 0) > 0 ||
    snapshot?.paused === true ||
    snapshot?.holdReason !== undefined
  );
}

/**
 * Queue and compaction gate shared by follow-up submission controls. Manual
 * compaction holds sending, uncertain or busy queue changes wait for
 * confirmation, and a thread that must queue never falls back to a direct send
 * when the host queue is unavailable.
 */
export function canSubmitFollowUpState(
  input: Pick<FollowUpRouteInput, "activeTurn" | "compactionSend" | "queue">,
): boolean {
  if (input.compactionSend === "holds") return false;
  if (input.queue.busy || input.queue.uncertain) return false;
  if (shouldQueueFollowUp(input) && !input.queue.available) return false;
  return true;
}

/**
 * Decides how a follow-up is submitted once any compaction preflight settles.
 * Only an active turn honors the running-turn Queue/Steer choice and its
 * opposite-send shortcut; an idle paused, held or compacting thread keeps its
 * existing queue order without applying the running-turn timing preference.
 */
export function decideFollowUpSubmission(
  input: FollowUpRouteInput,
  options?: {
    readonly opposite?: boolean;
    readonly compactFirst?: boolean;
  },
): FollowUpSubmissionPlan {
  if (!canSubmitFollowUpState(input)) return { kind: "blocked" };
  const compactFirst = options?.compactFirst === true;
  if (shouldQueueFollowUp(input) || compactFirst) {
    if (!input.queue.available) return { kind: "blocked" };
    return {
      kind: "enqueue",
      timing: input.activeTurn
        ? messageTiming(input.turnSendPreference, options?.opposite === true)
        : undefined,
    };
  }
  return { kind: "direct" };
}

/**
 * Runs compaction preflight only when the thread is not already queueing, then
 * applies the shared submission rule.
 */
export async function resolveFollowUpSubmission(
  input: FollowUpRouteInput,
  options?: {
    readonly opposite?: boolean;
    readonly preflightCompaction?: () => Promise<boolean>;
  },
): Promise<FollowUpSubmissionPlan> {
  if (!canSubmitFollowUpState(input)) return { kind: "blocked" };
  const opposite = options?.opposite === true;
  if (shouldQueueFollowUp(input)) {
    return decideFollowUpSubmission(input, { opposite, compactFirst: false });
  }
  const compactFirst =
    options?.preflightCompaction === undefined ? false : await options.preflightCompaction();
  return decideFollowUpSubmission(input, { opposite, compactFirst });
}

/** Accessible label for the follow-up send control across folder and checkout workspaces. */
export function followUpSendAriaLabel(
  input: FollowUpRouteInput,
  options?: { readonly directLabel?: string },
): string {
  if (!shouldQueueFollowUp(input)) return options?.directLabel ?? "Send follow-up";
  if (!input.activeTurn) return "Queue message";
  return input.turnSendPreference === "queue"
    ? "Queue for the next turn"
    : "Send into the running turn";
}

/** Identifies the host and thread that started a follow-up request. */
export function followUpOriginKey(hostId: string | undefined, threadId: string): string {
  return `${hostId ?? "local"}:${threadId}`;
}

/**
 * Late acknowledgements may clear the composer only while the same host and
 * thread remain mounted and no newer edit has changed the draft revision.
 */
export function canClearFollowUpDraft(input: {
  readonly mounted: boolean;
  readonly currentOrigin: string;
  readonly sentOrigin: string;
  readonly currentRevision: number;
  readonly sentRevision: number;
}): boolean {
  return (
    input.mounted &&
    input.currentOrigin === input.sentOrigin &&
    input.currentRevision === input.sentRevision
  );
}

type RecoveredRefusalCleanupOptions =
  | {
      readonly mode: typeof THREAD_ROUTE.checkout;
      readonly discardAttachment: (
        threadId: ThreadId,
        attachmentId: CheckoutAttachmentId,
      ) => Promise<void> | undefined;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly discardAttachment: (
        threadId: ThreadId,
        attachmentId: FolderAttachmentId,
      ) => Promise<void> | undefined;
    };

/**
 * Releases only the attachment IDs recorded on a refused recovered enqueue
 * command, scoped to that command's own thread rather than whichever thread is
 * currently active in the workspace.
 */
export function createRecoveredRefusalCleanup(
  options: RecoveredRefusalCleanupOptions,
): (command: ThreadMessageQueueCommand) => Promise<void> {
  return async (command) => {
    if (command.kind !== "enqueue") return;
    if (command.scope.mode !== options.mode || command.payload.mode !== options.mode) return;
    const threadId = decodeThreadId(String(command.scope.threadId));
    if (options.mode === THREAD_ROUTE.checkout && command.payload.mode === THREAD_ROUTE.checkout) {
      await Promise.allSettled(
        (command.payload.attachmentIds ?? []).map((attachmentId) =>
          options.discardAttachment(threadId, attachmentId),
        ),
      );
      return;
    }
    if (options.mode === THREAD_ROUTE.folder && command.payload.mode === THREAD_ROUTE.folder) {
      await Promise.allSettled(
        (command.payload.attachmentIds ?? []).map((attachmentId) =>
          options.discardAttachment(threadId, attachmentId),
        ),
      );
    }
  };
}
