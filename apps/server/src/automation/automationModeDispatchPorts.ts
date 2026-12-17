import type {
  AutomationDigest,
  AutomationFirstTurnRequestId,
  AutomationThreadRun,
  AutomationThreadId,
  ChatThreadId,
  CodeThreadId,
  WorkThreadId,
  UtcTimestamp,
  WindowId,
} from "@octant/contracts";

export type AutomationThreadCreationOutcome =
  | {
      readonly kind: "created";
      readonly threadId: AutomationThreadId;
      readonly createdAt: UtcTimestamp;
    }
  | {
      readonly kind: "existing";
      readonly threadId: AutomationThreadId;
    }
  | {
      readonly kind: "failed";
      readonly reason: "thread-creation-failed" | "unavailable" | "unauthorized" | "conflict";
      readonly message: string;
    };

export type AutomationFirstTurnLaunchOutcome =
  | {
      readonly kind: "accepted";
      readonly runtimeReceipt: string;
      readonly acceptedAt: UtcTimestamp;
    }
  | {
      readonly kind: "waiting-capacity";
      readonly message: string;
    }
  | {
      readonly kind: "failed";
      readonly reason:
        | "provider-launch-failed"
        | "recovery-failed"
        | "playbook-not-started"
        | "cancelled";
      readonly message: string;
      /** The port refused before it sent anything to the provider. */
      readonly sentNothing?: true;
    };

/**
 * Code adapter behind the ordinary managed-worktree / provider-turn path.
 * Implementations must be idempotent for the deterministic thread id and
 * first-turn request id derived from the occurrence.
 */
export interface AutomationCodeDispatchPort {
  readonly createApprovalGatedThread: (input: {
    readonly run: AutomationThreadRun;
    readonly threadId: CodeThreadId;
    readonly title: string;
    /** The routine host scope; a routine never acts through a window. */
    readonly scopeId: WindowId;
  }) => Promise<AutomationThreadCreationOutcome>;
  readonly startOrRecoverFirstTurn: (input: {
    readonly run: AutomationThreadRun;
    readonly threadId: CodeThreadId;
    readonly firstTurnRequestId: AutomationFirstTurnRequestId;
    readonly promptDigest: AutomationDigest;
    /** The routine host scope; a routine never acts through a window. */
    readonly scopeId: WindowId;
  }) => Promise<AutomationFirstTurnLaunchOutcome>;
}

/**
 * Work adapter behind the ordinary create-thread / first-turn path.
 * Production wiring uses {@link createAutomationWorkDispatchPort}.
 */
export interface AutomationWorkDispatchPort {
  readonly available: boolean;
  readonly unavailableReason: string | undefined;
  readonly createThread: (input: {
    readonly run: AutomationThreadRun;
    readonly threadId: WorkThreadId;
    readonly title: string;
    /** The routine host scope; a routine never acts through a window. */
    readonly scopeId: WindowId;
  }) => Promise<AutomationThreadCreationOutcome>;
  readonly startOrRecoverFirstTurn: (input: {
    readonly run: AutomationThreadRun;
    readonly threadId: WorkThreadId;
    readonly firstTurnRequestId: AutomationFirstTurnRequestId;
    readonly promptDigest: AutomationDigest;
    /** The routine host scope; a routine never acts through a window. */
    readonly scopeId: WindowId;
    /**
     * An in-thread run's thread's provider and model now. The run follows
     * them, since the person changed them; absent, the routine's own.
     */
    readonly threadProfile?: { readonly providerInstanceId: string; readonly modelId: string };
  }) => Promise<AutomationFirstTurnLaunchOutcome>;
}

/**
 * Chat adapter behind the ordinary create-thread / send-turn path. A Chat
 * routine keeps Chat's authority, so the adapter hands the host's own Chat
 * service nothing a Chat thread could not already do.
 */
export interface AutomationChatDispatchPort {
  readonly createThread: (input: {
    readonly run: AutomationThreadRun;
    readonly threadId: ChatThreadId;
    readonly title: string;
  }) => Promise<AutomationThreadCreationOutcome>;
  readonly startOrRecoverFirstTurn: (input: {
    readonly run: AutomationThreadRun;
    readonly threadId: ChatThreadId;
    readonly firstTurnRequestId: AutomationFirstTurnRequestId;
    readonly promptDigest: AutomationDigest;
    /** Present when a person explicitly confirmed or started this run. */
    readonly windowId?: WindowId;
  }) => Promise<AutomationFirstTurnLaunchOutcome>;
}

export interface AutomationCapacityAdmissionPort {
  readonly admit: (input: {
    readonly reservationId: string;
    readonly providerInstanceId: string;
    readonly modelId: string;
    readonly subjectThreadId: string;
  }) =>
    | {
        readonly kind: "admitted";
        /**
         * Returns the admission when the launch ends. `reachedProvider` is
         * false only when nothing was sent: no launch claim was taken, the
         * run was cancelled first, the launch threw while preparing, the port
         * refused before sending, or the turn path itself answered that the
         * provider is full.
         */
        readonly release: (launch: { readonly reachedProvider: boolean }) => void;
      }
    | { readonly kind: "waiting"; readonly message: string };
}
