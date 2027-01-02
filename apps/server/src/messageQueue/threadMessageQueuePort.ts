import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import type {
  MessageSender,
  ThreadMessageQueueCommand,
  ThreadMessageQueueHoldReason,
  ThreadMessageQueuePayload,
  ThreadMessageQueueRefusalReason,
  ThreadMessageQueueScope,
  ThreadQueueMessageId,
  WindowId,
  CodeOperationId,
} from "@octant/contracts";

export interface ThreadMessageQueueTail {
  readonly id: string;
  readonly status: "active" | "completed" | "failed" | "cancelled";
  /**
   * The mode never learned how this tail ended (Code's `ambiguous`). The queue
   * holds on it as it does on a failure; a reader that must know the thread is
   * idle cannot take it for one.
   */
  readonly unconfirmed?: true;
  /**
   * The mode itself recorded this turn as failed: Chat's attempt outcome,
   * Work's turn status, or Code's runtime work is exactly `failed`. A turn the
   * host or a person interrupted, one a restart cut off, and one whose end is
   * unconfirmed are not ordinary failures, and the queue holds on them.
   */
  readonly ordinaryFailure?: true;
}
export interface ThreadMessageQueueInspectionInput {
  readonly scope: ThreadMessageQueueScope;
  readonly windowId: WindowId;
  readonly intent: "read" | "dispatch" | ThreadMessageQueueCommand["kind"];
  readonly payload?: ThreadMessageQueuePayload;
}
export type ThreadMessageQueueInspection =
  | {
      readonly status: "ready" | "busy";
      readonly providerInstanceId?: string;
      readonly binding: string;
      readonly tail?: ThreadMessageQueueTail;
      readonly privateContextJson?: string;
    }
  | {
      readonly status: "held";
      readonly reason: ThreadMessageQueueRefusalReason;
      /** What the host says beside the reason, when the reason alone would not. */
      readonly message?: string;
    };

export const MAX_THREAD_MESSAGE_QUEUE_PRIVATE_CONTEXT_BYTES = 64 * 1024;
export interface ThreadMessageQueueResource {
  readonly scope: ThreadMessageQueueScope;
  readonly messageId: ThreadQueueMessageId;
  readonly payload: ThreadMessageQueuePayload;
  /** Who wrote the message when it was not the person here; it grants nothing. */
  readonly sender?: MessageSender;
  readonly privateContextJson?: string;
}

/**
 * Mode admission remains the authority boundary. Inspection authorizes the
 * exact live window on every read and command; dispatch rechecks the same
 * provider, model/options, Project/root and execution-policy fingerprint.
 * Tail identity is separate: a normal completion must not change that binding.
 */
export interface ThreadMessageQueueModePort {
  /** Synchronous pins close the discard race before the atomic private write. */
  readonly retain: (
    input: ThreadMessageQueueResource & {
      readonly reason: "enqueue" | "restore";
    },
  ) =>
    | { readonly status: "retained"; readonly privateContextJson?: string }
    | { readonly status: "refused"; readonly reason: ThreadMessageQueueRefusalReason };
  /** Transfer staging ownership only after the queue append commits. */
  readonly commit: (input: ThreadMessageQueueResource) => void;
  /** A refused cleanup keeps the private record for an idempotent retry. */
  readonly release: (
    input: ThreadMessageQueueResource & {
      readonly reason: "accepted" | "removed" | "purged" | "rollback";
    },
  ) => Promise<{ readonly status: "released" } | { readonly status: "refused" }>;

  readonly inspect: (
    input: ThreadMessageQueueInspectionInput,
  ) => Promise<ThreadMessageQueueInspection>;
  /**
   * Chat and Work use messageId as their stable submission identity. Code uses
   * the persisted operation identity for this attempt so a refused attempt
   * cannot poison a later explicit resume with its cached refusal.
   * Return accepted when admission is durable, without waiting for the reply.
   * Private context is host-produced metadata, never execution authority.
   */
  readonly admit: (input: {
    readonly scope: ThreadMessageQueueScope;
    readonly messageId: ThreadQueueMessageId;
    readonly codeOperationId?: CodeOperationId;
    readonly payload: ThreadMessageQueuePayload;
    /** Passed on to the turn, which records it. */
    readonly sender?: MessageSender;
    /** Where the message came from, which a turn under the host's own id reads. */
    readonly coordinatorScopeOrigin?: CoordinatorScopeOrigin | undefined;
    readonly binding: string;
    readonly windowId: WindowId;
    readonly privateContextJson?: string;
    readonly signal: AbortSignal;
  }) => Promise<
    | { readonly status: "accepted" }
    | { readonly status: "refused"; readonly reason: ThreadMessageQueueHoldReason }
    | { readonly status: "unknown" }
  >;
  /**
   * Delivers the queue's next message into the thread's running turn rather
   * than holding it for a turn of its own (maintainer decision, 2026-11-21;
   * Chat since maintainer decision, 2026-12-13).
   * Asked only while the thread is busy and every dispatch check passed.
   * `steered` means the runtime took it and the turn's transcript records it;
   * `refused` means the runtime would not take it or failed, so the message
   * waits for the next turn; `unavailable` means nothing was tried (no
   * steering runtime, a message that is more than text, or a scope that is
   * not the person's own window here), so a later pass may ask again.
   */
  readonly steer?: (input: {
    readonly scope: ThreadMessageQueueScope;
    readonly messageId: ThreadQueueMessageId;
    readonly payload: ThreadMessageQueuePayload;
    /** Passed on to the record of the steered message. */
    readonly sender?: MessageSender;
    readonly windowId: WindowId;
    /** What the message holds of a coordinator's scope. Absent when it holds nothing. */
    readonly coordinatorScopeOrigin?: CoordinatorScopeOrigin | undefined;
    /**
     * Called once every check passed and the running turn's runtime is about
     * to be asked, so the queue shows the message as being sent only then,
     * never for an offer ruled out at once.
     */
    readonly asking?: () => void;
  }) => Promise<"steered" | "refused" | "unavailable">;
  /** not-admitted is proof from durable mode state, never an absent live handle. */
  readonly reconcile: (input: {
    readonly scope: ThreadMessageQueueScope;
    readonly messageId: ThreadQueueMessageId;
    readonly codeOperationId?: CodeOperationId;
  }) => Promise<{
    readonly status: "not-admitted" | "accepted" | "completed" | "failed" | "cancelled" | "unknown";
    /** With `failed`: the mode recorded the turn as failed, as the tail's field says. */
    readonly ordinaryFailure?: true;
  }>;
}

export function queueHoldReason(
  reason: ThreadMessageQueueRefusalReason,
): ThreadMessageQueueHoldReason {
  if (reason === "unauthorized") return "authority-revoked";
  if (reason === "not-found") return "thread-unavailable";
  if (
    reason === "not-editable" ||
    reason === "invalid-order" ||
    reason === "queue-full" ||
    reason === "invalid-payload" ||
    reason === "storage-unavailable" ||
    reason === "artifact-command"
  )
    return "admission-refused";
  return reason;
}
