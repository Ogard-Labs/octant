import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type {
  ProviderExecutionPolicy,
  ProviderModelOptionValues,
  WindowId,
} from "@octant/contracts";

/** What a coordinator hears when it may not send its worker anything now. */
export const WORKER_MODEL_REFUSED =
  "Nothing was sent. Your scope no longer reaches this worker, or the provider rule of a Project in it refuses this worker's model or yours.";

/** What either side hears when a person ended the direction before the message left. */
export const THREAD_HANDED_BACK =
  "Nothing was sent. The person handed this thread back while the message was on its way.";

export type ThreadSendMode = "auto" | "queue" | "steer" | "restart";

export type ThreadOrganizeAction =
  | "pin"
  | "unpin"
  | "snooze"
  | "unsnooze"
  | "settle"
  | "unsettle"
  | "archive"
  | "unarchive"
  | "mark-unread";

export type ThreadQueueAction =
  | "list"
  | "read"
  | "edit"
  | "cancel"
  | "reorder"
  | "promote-to-steer";

export type ThreadPendingRequestAction = "list" | "read" | "respond";

export type ThreadTransferAction = "fork" | "merge-back" | "status";

export type ThreadUpdateAction = "rename" | "regenerate-title";

export interface ThreadWorkspaceStrategy {
  readonly type: "root" | "worktree" | "existing_worktree";
  readonly baseRef?: string;
  readonly branch?: string;
  readonly startFromOrigin?: boolean;
  readonly worktreePath?: string;
}

/**
 * The thread a call acts for when it is not one of the port's own mode: a
 * thread of the other mode in another Project, or (with `fromComputer`) an
 * agent's thread on another of the person's computers, whose messages say so.
 */
export interface OutsideCaller {
  readonly threadId: string;
  readonly projectId: string;
  readonly fromComputer?: string;
}

/** The levels a launched checkout thread may name. */
export const CODE_LAUNCH_LEVELS = ["approval-gated", "auto-accept-edits", "full-access"] as const;
/** The levels a launched folder thread may name. */
export const WORK_LAUNCH_LEVELS = [
  "ask-first",
  "auto-accept-edits",
  "auto",
  "full-access",
] as const;
export type ThreadLaunchLevel =
  | (typeof CODE_LAUNCH_LEVELS)[number]
  | (typeof WORK_LAUNCH_LEVELS)[number];

export interface ThreadLaunchSpec {
  readonly title: string;
  readonly message?: string;
  readonly workspaceStrategy?: ThreadWorkspaceStrategy;
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  readonly reasoning?: string;
  readonly options?: Readonly<Record<string, string | boolean>>;
  readonly modelOptionValues?: ProviderModelOptionValues;
  /** A Code level in a checkout Project, a Work level in a folder Project; never Plan. */
  readonly level?: ThreadLaunchLevel;
  readonly outputSchema?: Readonly<Record<string, unknown>>;
}

export interface ThreadLifecycleToolOutcome {
  readonly result: unknown;
  readonly isError: boolean;
}

/**
 * Starts threads in another folder or checkout Project of this host for an agent's
 * `launch`, after the tool admitted that Project with
 * `siblingThreadActionable`. The caller's level and its ask are bound where
 * the turn is wired. A thread with no level named starts at the lower of the
 * caller's level and New thread's there; one named above the caller's asks,
 * and under Strict every launch asks. Each new thread is marked before its
 * first message, which is framed as data.
 */
export type CrossProjectLaunch = (
  input: {
    readonly windowId: WindowId;
    readonly callerThreadId: string;
    readonly callerProjectId: string;
    readonly projectId: string;
    readonly mode: FolderBoundRoute;
    readonly strict: boolean;
    readonly threads: ReadonlyArray<ThreadLaunchSpec>;
    /** The other computer an agent's launch came from, named in each first message. */
    readonly fromComputer?: string;
  },
  signal?: AbortSignal,
) => Promise<ThreadLifecycleToolOutcome>;

/**
 * Extended thread lifecycle, queue, pending-request, search, attachment, and
 * worktree control port for `octant_threads`.
 *
 * Every mutation re-checks thread identity on the server; the tool refuses
 * every mutation in Plan before calling. `strict` is whether Strict is on for
 * the caller now: under Strict every action asks the person, and otherwise
 * only a launch that names a level above the caller's asks. Read operations
 * stay Plan-safe and mark external content where they expose text from other
 * threads.
 */
export interface ThreadLifecycleToolPort {
  readonly search: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly query: string;
      readonly projectId?: string;
      readonly limit?: number;
      /** Authoritative admission check for candidate threads before reading metadata/transcript. */
      readonly admitCandidate?: (reference: string) => boolean;
      /** Authoritative admission check (including provider history policy) before reading transcript text. */
      readonly canReadTranscript?: (reference: string) => Promise<boolean>;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly readPaginated?: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly reference?: string;
      readonly view?: "messages" | "activity";
      readonly afterPosition?: number;
      readonly beforePosition?: number;
      readonly limit?: number;
      readonly itemId?: string;
      readonly textOffset?: number;
      readonly maxCharsPerItem?: number;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly launch: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      /** The caller turn's level now; a launch naming a level above it asks. */
      readonly posture: ProviderExecutionPolicy;
      readonly strict: boolean;
      readonly threads: ReadonlyArray<ThreadLaunchSpec>;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly sendDirect: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly strict: boolean;
      readonly reference: string;
      readonly message: string;
      readonly mode: ThreadSendMode;
      readonly freshContext?: boolean;
      readonly outputSchema?: Readonly<Record<string, unknown>>;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly interrupt: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly strict: boolean;
      readonly reference?: string;
      readonly reason?: string;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly organize: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly strict: boolean;
      readonly reference?: string;
      readonly action: ThreadOrganizeAction;
      /** Recheck the turn and its authority over the named thread after a pin approval. */
      readonly mayPin?: () => boolean;
      readonly snoozedUntil?: string;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly update: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly strict: boolean;
      readonly reference?: string;
      readonly action: ThreadUpdateAction;
      readonly title?: string;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly configure: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly strict: boolean;
      readonly reference?: string;
      readonly modelSelection?: {
        readonly providerInstanceId?: string;
        readonly modelId: string;
        readonly reasoning?: string;
        readonly options?: Readonly<Record<string, string | boolean>>;
      };
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly transfer: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly strict: boolean;
      readonly reference?: string;
      readonly action: ThreadTransferAction;
      readonly title?: string;
      readonly targetReference?: string;
      readonly throughOperationId?: string;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly queue: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly strict: boolean;
      readonly reference?: string;
      readonly action: ThreadQueueAction;
      readonly queuedId?: string;
      readonly text?: string;
      readonly beforeId?: string | null;
      readonly limit?: number;
      readonly cursor?: number;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly pendingRequests: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly strict: boolean;
      readonly reference?: string;
      readonly action: ThreadPendingRequestAction;
      readonly requestId?: string;
      readonly answers?: Readonly<Record<string, unknown>>;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly attach: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly strict: boolean;
      readonly reference?: string;
      readonly paths: ReadonlyArray<string>;
      readonly message?: string;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly worktreeStatus?: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly worktreeList?: (
    input: {
      readonly windowId: WindowId;
      readonly callerThreadId: string;
      readonly reference?: string;
      readonly query?: string;
      readonly refKind?: "all" | "local" | "remote";
      readonly limit?: number;
      readonly cursor?: number;
    },
    signal?: AbortSignal,
  ) => Promise<ThreadLifecycleToolOutcome>;

  readonly waitForOutput?: (
    input: {
      readonly reference: string;
      readonly timeoutMs: number;
    },
    signal?: AbortSignal,
  ) => Promise<{ readonly submitted: boolean; readonly output?: unknown }>;
}

/**
 * Search and paged reads alone, for a mode whose thread actions the tool does
 * not carry: the same admission and marks as plain `read`, and nothing more.
 */
export type ThreadReadToolPort = Pick<ThreadLifecycleToolPort, "search"> &
  Required<Pick<ThreadLifecycleToolPort, "readPaginated">>;

/** Shown when a thread has no checkout for the requested operation. */
export const CHECKOUT_REQUIRED_MESSAGE = "This operation requires a checkout.";
