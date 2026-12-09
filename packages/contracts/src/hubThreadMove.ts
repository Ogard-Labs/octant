/**
 * Moving a thread from one hub member to another before a planned shutdown,
 * and the Code handover that stands in when a move cannot finish.
 *
 * The source freezes the thread before anything leaves it, the destination
 * opens what arrives as a new thread under its own journal, and the source
 * erases its copy only after the destination commits. Every request carries
 * the move id so a lost answer is asked again rather than repeated.
 */

import { Schema } from "effect";
import { GuidString, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { HubMemberId } from "./hubAndSpokes";
import { OctantMode } from "./modes";
import { ProjectId } from "./projects";
import { WorkAccess } from "./workThreads";

const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const bounded = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

export const ThreadMoveId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("ThreadMoveId"),
);
export type ThreadMoveId = typeof ThreadMoveId.Type;

export const HandoverId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("HandoverId"),
);
export type HandoverId = typeof HandoverId.Type;

/** A Git commit id, SHA-1 or SHA-256. */
const CommitId = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/));

/** A thread named by its mode and its id; each mode brands its own id. */
export const MovedThreadReference = Schema.Struct({
  mode: OctantMode,
  threadId: GuidString,
});
export type MovedThreadReference = typeof MovedThreadReference.Type;

/**
 * Why a move could not finish. Every failed move journals exactly one of
 * these and shows it to the person; `refused` answers a missing Move in item,
 * Owners unticked, and a source the destination no longer lists in the same
 * words, so the answer reveals nothing about which.
 */
export const THREAD_MOVE_FAILURE_REASONS = [
  "busy",
  "delegated",
  "unlock-required",
  "refused",
  "no-eligible-project",
  "destination-unreachable",
  "transfer-failed",
  /** The destination has no provider of the kind the thread ran on, so it cannot continue it. */
  "no-matching-provider",
  /** Multi-repository worktree sets are not movable to another computer yet. */
  "worktree-set",
] as const;
export const ThreadMoveFailureReason = Schema.Literals(THREAD_MOVE_FAILURE_REASONS);
export type ThreadMoveFailureReason = typeof ThreadMoveFailureReason.Type;

/** Why a handover finished without reaching any other computer. */
export const HandoverShortfall = Schema.Literals(["push-failed", "no-remote"]);
export type HandoverShortfall = typeof HandoverShortfall.Type;

/**
 * What became of the agent's own summary turn the person asked for: added to
 * the note, or the note went without it because the provider was not ready,
 * the turn failed, or it ran past its bound and was cancelled.
 */
export const HandoverAgentSummary = Schema.Literals([
  "added",
  "unavailable",
  "failed",
  "timed-out",
]);
export type HandoverAgentSummary = typeof HandoverAgentSummary.Type;

/**
 * What a move carries. `index-snapshot` and `working-tree-snapshot` travel
 * inside the Git bundle as two commits, because one commit holds one tree and
 * a file staged at one version and edited again holds two. `work-files` holds
 * the files of a Work thread's own folder in one part; the thread bundle's
 * file list gives each file its own size and digest, so the offer stays one
 * manifest row however many files the folder holds.
 */
export const ThreadMovePartKind = Schema.Literals([
  "thread-bundle",
  "attachment",
  "original-input",
  "generated-image",
  "browser-capture",
  "canvas",
  "git-bundle",
  "work-files",
]);
export type ThreadMovePartKind = typeof ThreadMovePartKind.Type;

export const ThreadMovePart = Schema.Struct({
  partId: bounded(64),
  kind: ThreadMovePartKind,
  bytes: NonNegativeInt,
  sha256: digest,
});
export type ThreadMovePart = typeof ThreadMovePart.Type;

/** Every part of one move, with its size and digest. There is no size limit. */
export const ThreadMoveManifest = Schema.Struct({
  parts: Schema.Array(ThreadMovePart).check(
    Schema.isMinLength(1),
    Schema.makeFilter((parts) =>
      new Set(parts.map((part) => part.partId)).size === parts.length
        ? true
        : "Part ids must not repeat.",
    ),
    Schema.makeFilter((parts) =>
      parts.filter((part) => part.kind === "thread-bundle").length === 1
        ? true
        : "A move carries exactly one thread bundle.",
    ),
  ),
});
export type ThreadMoveManifest = typeof ThreadMoveManifest.Type;

/** The most an agent may write of what is left to do, carried to the moved thread's first turn. */
export const MAX_MOVE_CONTINUATION_CHARACTERS = 120_000;
export const ThreadMoveContinuation = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_MOVE_CONTINUATION_CHARACTERS),
);

/**
 * The signed offer the source sends. A Chat thread may name no Project; Work
 * and Code always name one on the destination.
 */

export const ThreadMoveOffer = Schema.Struct({
  moveId: ThreadMoveId,
  source: MovedThreadReference,
  title: bounded(256),
  /**
   * The thread's agent asked for this move, so the destination starts one
   * turn once it commits. A person's own move starts none.
   */
  requested: Schema.optional(Schema.Literal(true)),
  /**
   * What the thread's agent wrote is left to do, which that turn starts
   * with. Absent, it starts with a fixed sentence.
   */
  continuation: Schema.optional(ThreadMoveContinuation),
  destinationProjectId: Schema.optional(ProjectId),
  /** For Code: the remote URLs the source checkout has, to match the destination's clone. */
  repositoryRemotes: Schema.optional(Schema.Array(bounded(2_048)).check(Schema.isMaxLength(16))),
  manifest: ThreadMoveManifest,
}).check(
  Schema.makeFilter((offer) =>
    offer.source.mode === "chat" || offer.destinationProjectId !== undefined
      ? true
      : "A Work or Code thread moves into a Project.",
  ),
  Schema.makeFilter((offer) =>
    offer.source.mode !== "code" || (offer.repositoryRemotes?.length ?? 0) > 0
      ? true
      : "A Code thread names the repository it belongs to.",
  ),
);
export type ThreadMoveOffer = typeof ThreadMoveOffer.Type;

/** The destination's answers, one per step; every one names the move. */
export const ThreadMoveReady = Schema.Struct({
  status: Schema.Literal("ready"),
  moveId: ThreadMoveId,
  /** A one-use receiving ticket bound to this move id. */
  ticket: bounded(128),
});
export type ThreadMoveReady = typeof ThreadMoveReady.Type;

export const ThreadMoveRefused = Schema.Struct({
  status: Schema.Literal("refused"),
  moveId: ThreadMoveId,
  reason: Schema.Literals([
    "refused",
    "unlock-required",
    "no-eligible-project",
    "transfer-failed",
    "no-matching-provider",
  ]),
});
export type ThreadMoveRefused = typeof ThreadMoveRefused.Type;

export const ThreadMoveArrived = Schema.Struct({
  status: Schema.Literal("arrived"),
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
});
export type ThreadMoveArrived = typeof ThreadMoveArrived.Type;

export const ThreadMoveCommitted = Schema.Struct({
  status: Schema.Literal("committed"),
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
});
export type ThreadMoveCommitted = typeof ThreadMoveCommitted.Type;

/**
 * What the destination holds for a move, read by a source that lost an answer
 * or restarted. `receiving` names the chunks already acknowledged so the
 * transfer resumes after the last of them.
 */
export const ThreadMoveDestinationState = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("receiving"),
    moveId: ThreadMoveId,
    acknowledged: Schema.Array(Schema.Struct({ partId: bounded(64), chunks: NonNegativeInt })),
  }),
  Schema.Struct({
    state: Schema.Literals(["arrived", "committed"]),
    moveId: ThreadMoveId,
    thread: MovedThreadReference,
  }),
  Schema.Struct({
    state: Schema.Literals(["discarded", "unknown"]),
    moveId: ThreadMoveId,
  }),
]);
export type ThreadMoveDestinationState = typeof ThreadMoveDestinationState.Type;

/** A handover notice: where the person can continue the work, never the work itself. */
export const HandoverNotice = Schema.Struct({
  handoverId: HandoverId,
  title: bounded(256),
  repositoryRemote: bounded(2_048),
  branch: bounded(255),
  /** The provider kind and model the thread ran on, so the destination continues on its own of that kind. */
  providerDriverKind: Schema.optional(bounded(64)),
  modelId: Schema.optional(bounded(256)),
});
export type HandoverNotice = typeof HandoverNotice.Type;

/** What a person chooses for one thread in Prepare to shut down. */
export const ShutdownChoice = Schema.Literals([
  "move",
  "move-after-turn",
  "stop-and-move",
  "hand-over",
  "leave-here",
]);
export type ShutdownChoice = typeof ShutdownChoice.Type;

export const THREAD_MOVE_EVENT_NAMES = {
  moveStarted: "thread.move-started@1",
  movedIn: "thread.moved-in@1",
  movedInLimited: "thread.moved-in@2",
  moveRequested: "thread.move-requested@1",
  arrivalAdopted: "thread.move-arrival-adopted@1",
  moveCommitted: "thread.move-committed@1",
  movedOut: "thread.moved-out@1",
  moveFailed: "thread.move-failed@1",
  handoverStarted: "thread.handover-started@1",
  keptWorktreeRemoved: "thread.moved-out-worktree-removed@1",
} as const;

/** The source froze the thread; nothing left the source before this was recorded. */
export const ThreadMoveStarted = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  destinationMemberId: HubMemberId,
  startedAt: UtcTimestamp,
});
export type ThreadMoveStarted = typeof ThreadMoveStarted.Type;

/** The destination opened what arrived as a new thread; it adopts no journal. */
export const ThreadMovedIn = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  origin: Schema.Struct({
    memberId: HubMemberId,
    thread: MovedThreadReference,
  }),
  /** The owner device whose unlock signed the move. */
  ownerMemberId: HubMemberId,
  arrivedAt: UtcTimestamp,
});
export type ThreadMovedIn = typeof ThreadMovedIn.Type;

/**
 * Who a move arrived as: `own`, signed by an owner device's unlock as the
 * person's own thread; `member`, on the sending member's Move in grant alone,
 * at most at that grant's level and, below Full access, limited to that
 * member until a person here adopts it.
 */
export const ThreadMoveArrival = Schema.Literals(["own", "member"]);
export type ThreadMoveArrival = typeof ThreadMoveArrival.Type;

/** `thread.moved-in@2`: as the first version, with how the move arrived. */
export const ThreadMovedInV2 = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  origin: Schema.Struct({
    memberId: HubMemberId,
    thread: MovedThreadReference,
  }),
  /** The owner device whose unlock signed the move; absent for a member arrival. */
  ownerMemberId: Schema.optional(HubMemberId),
  arrival: ThreadMoveArrival,
  /** For a limited arrival: the sending member's grant level here, which the thread runs at most at. */
  level: Schema.optional(WorkAccess),
  arrivedAt: UtcTimestamp,
});
export type ThreadMovedInV2 = typeof ThreadMovedInV2.Type;

/** A person here took a limited arrival as their own thread, lifting its fence. */
export const ThreadMoveArrivalAdopted = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  adoptedAt: UtcTimestamp,
});
export type ThreadMoveArrivalAdopted = typeof ThreadMoveArrivalAdopted.Type;

/**
 * An agent's request to move its own thread, and what became of it. Nothing
 * moves on `requested`; the person accepts it by starting the move from the
 * card, declines it, or it is cancelled when the thread stops waiting for it.
 */
export const ThreadMoveRequestId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("ThreadMoveRequestId"),
);
export type ThreadMoveRequestId = typeof ThreadMoveRequestId.Type;

export const ThreadMoveRequestChange = Schema.Literals([
  "requested",
  "accepted",
  "declined",
  "cancelled",
]);
export type ThreadMoveRequestChange = typeof ThreadMoveRequestChange.Type;

export const ThreadMoveRequested = Schema.Struct({
  requestId: ThreadMoveRequestId,
  thread: MovedThreadReference,
  change: ThreadMoveRequestChange,
  /** The computer the agent suggested; the person may pick another. */
  memberId: Schema.optional(HubMemberId),
  /** That computer's own id for the Project the agent suggested. */
  projectId: Schema.optional(ProjectId),
  /** Only on `requested`: what the agent wrote is left to do. */
  continuation: Schema.optional(ThreadMoveContinuation),
  occurredAt: UtcTimestamp,
});
export type ThreadMoveRequested = typeof ThreadMoveRequested.Type;

/** A move request still waiting on the person, as a window or a phone reads it. */
export const PendingThreadMoveRequest = Schema.Struct({
  requestId: ThreadMoveRequestId,
  thread: MovedThreadReference,
  memberId: Schema.optional(HubMemberId),
  memberName: Schema.optional(bounded(256)),
  projectId: Schema.optional(ProjectId),
  /** How long the agent's text is; the text itself is the thread's, shown in its transcript. */
  continuationCharacters: Schema.optional(Schema.Number),
  requestedAt: UtcTimestamp,
});
export type PendingThreadMoveRequest = typeof PendingThreadMoveRequest.Type;

export const ThreadMoveCommittedEvent = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  /** `source` when the source sent the commit; `activated-anyway` when a person on the destination did. */
  by: Schema.Literals(["source", "activated-anyway"]),
  committedAt: UtcTimestamp,
});
export type ThreadMoveCommittedEvent = typeof ThreadMoveCommittedEvent.Type;

/** The source learned `committed`; the erase follows through the ordinary purge. */
export const ThreadMovedOut = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  destination: Schema.Struct({
    memberId: HubMemberId,
    thread: MovedThreadReference,
  }),
  /** True when the managed worktree stays because it holds files that did not move. */
  worktreeKept: Schema.Boolean,
  movedOutAt: UtcTimestamp,
});
export type ThreadMovedOut = typeof ThreadMovedOut.Type;

export const ThreadMoveFailed = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  reason: ThreadMoveFailureReason,
  failedAt: UtcTimestamp,
});
export type ThreadMoveFailed = typeof ThreadMoveFailed.Type;

export const ThreadHandoverStarted = Schema.Struct({
  handoverId: HandoverId,
  thread: MovedThreadReference,
  branch: bounded(255),
  /** Absent when the person did not ask for the agent's summary, and on handovers recorded before it existed. */
  agentSummary: Schema.optional(HandoverAgentSummary),
  startedAt: UtcTimestamp,
});
export type ThreadHandoverStarted = typeof ThreadHandoverStarted.Type;

/** A person removed the worktree a moved-out thread left beside the managed folder. */
export const ThreadMovedOutWorktreeRemoved = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  worktree: bounded(4_096),
  removedAt: UtcTimestamp,
});
export type ThreadMovedOutWorktreeRemoved = typeof ThreadMovedOutWorktreeRemoved.Type;

/**
 * A moved Work or Code thread's earlier conversation, kept on the thread it
 * arrived as and erased with it. Its first turn here carries it once, as a
 * disclosed handoff; it is the person's own conversation, not outside content.
 */
export const THREAD_MOVED_HISTORY_AGGREGATE = "thread-moved-history";
export const THREAD_MOVED_HISTORY_EVENT_NAMES = {
  imported: "thread.moved-history-imported@1",
  delivered: "thread.moved-history-delivered@1",
} as const;

export const MovedHistoryEntry = Schema.Struct({
  role: Schema.Literals(["person", "assistant"]),
  text: Schema.String.check(Schema.isMaxLength(1_000_000)),
  occurredAt: UtcTimestamp,
});
export type MovedHistoryEntry = typeof MovedHistoryEntry.Type;

export const MovedHistoryImported = Schema.Struct({
  threadId: GuidString,
  moveId: ThreadMoveId,
  entries: Schema.Array(MovedHistoryEntry).check(Schema.isMaxLength(10_000)),
  importedAt: UtcTimestamp,
  /**
   * Set when the entry is a handover note read from a Git branch, which the
   * first turn reads framed as outside content. Absent: a moved conversation.
   */
  origin: Schema.optional(Schema.Literal("handover-note")),
});
export type MovedHistoryImported = typeof MovedHistoryImported.Type;

export const MovedHistoryDelivered = Schema.Struct({
  threadId: GuidString,
  deliveredAt: UtcTimestamp,
});
export type MovedHistoryDelivered = typeof MovedHistoryDelivered.Type;

/**
 * The most threads one unlock moves. The batch's thread list rides inside the
 * destination's owner challenge, whose body the owner routes cap at 16 KiB, so
 * a longer list moves in further batches, each with its own unlock.
 */
export const SHUTDOWN_BATCH_MAX = 64;

/**
 * What an owner device asks the destination for after a fresh own-class
 * unlock: a one-use ticket letting one named computer move one thread here.
 */
export const OwnerThreadMoveTicketRequest = Schema.Struct({
  sourceMemberId: HubMemberId,
  /**
   * Prepare to shut down's batch: the threads this one unlock may move, each
   * once. Absent, the ticket opens one move of any thread from that source.
   */
  threads: Schema.optional(
    Schema.Array(MovedThreadReference).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(SHUTDOWN_BATCH_MAX),
    ),
  ),
});
export type OwnerThreadMoveTicketRequest = typeof OwnerThreadMoveTicketRequest.Type;

/**
 * The source asks a member which of its Projects would take a thread of this
 * mode (for Code, which are bound to a clone of the same repository). The
 * answer names Projects only; it opens nothing.
 */
export const ThreadMoveProjectsRequest = Schema.Struct({
  mode: OctantMode,
  repositoryRemotes: Schema.optional(Schema.Array(bounded(2_048)).check(Schema.isMaxLength(16))),
});
export type ThreadMoveProjectsRequest = typeof ThreadMoveProjectsRequest.Type;

export const ThreadMoveProjectChoice = Schema.Struct({
  projectId: ProjectId,
  title: bounded(256),
});
export type ThreadMoveProjectChoice = typeof ThreadMoveProjectChoice.Type;

export const ThreadMoveProjects = Schema.Struct({
  status: Schema.Literal("listed"),
  projects: Schema.Array(ThreadMoveProjectChoice).check(Schema.isMaxLength(256)),
  /** A Chat thread may also arrive in no Project. */
  noProjectAllowed: Schema.Boolean,
});
export type ThreadMoveProjects = typeof ThreadMoveProjects.Type;

// ── Window routes ──────────────────────────────────────────────────────────
// A window on the source asks for these through the loopback desktop bridge.

/** The thread a window's Environment tool shows. */
export const ThreadMoveThreadRequest = Schema.Struct({
  thread: MovedThreadReference,
});
export type ThreadMoveThreadRequest = typeof ThreadMoveThreadRequest.Type;

/** One member computer as the Computer card lists it for one thread. */
export const ThreadMoveDestination = Schema.Struct({
  memberId: HubMemberId,
  name: bounded(256),
  role: Schema.Literals(["hub", "spoke"]),
  /** Whether it answered just now. */
  reachable: Schema.Boolean,
  /** Set when it answered but cannot take this thread. */
  refusal: Schema.optional(Schema.Literals(["refused", "no-eligible-project"])),
  projects: Schema.Array(ThreadMoveProjectChoice).check(Schema.isMaxLength(256)),
  noProjectAllowed: Schema.Boolean,
});
export type ThreadMoveDestination = typeof ThreadMoveDestination.Type;

export const ThreadMoveDestinations = Schema.Struct({
  status: Schema.Literal("listed"),
  /** Why the thread cannot move from here at all, before any destination is asked. */
  blocked: Schema.optional(Schema.Literals(["busy", "delegated", "refused", "worktree-set"])),
  /** A turn runs or the thread waits on the person: Move after this turn is offered. */
  busy: Schema.Boolean,
  destinations: Schema.Array(ThreadMoveDestination).check(Schema.isMaxLength(64)),
});
export type ThreadMoveDestinations = typeof ThreadMoveDestinations.Type;

export const ThreadMoveChallengeRequest = Schema.Struct({
  destinationMemberId: HubMemberId,
});
export type ThreadMoveChallengeRequest = typeof ThreadMoveChallengeRequest.Type;

/**
 * The destination's owner challenge for the move ticket, with every field the
 * unlock key signs, so this Mac's Touch ID prompt signs exactly that one action.
 */
export const ThreadMoveUnlockChallenge = Schema.Struct({
  challengeId: GuidString,
  nonce: bounded(64),
  hostMemberId: HubMemberId,
  ownerMemberId: HubMemberId,
  method: Schema.Literal("POST"),
  path: bounded(128),
  bodyHash: digest,
  expiresAt: PositiveInt,
});
export type ThreadMoveUnlockChallenge = typeof ThreadMoveUnlockChallenge.Type;

export const ThreadMoveChallengeOutcome = Schema.Union([
  Schema.Struct({ status: Schema.Literal("challenge"), challenge: ThreadMoveUnlockChallenge }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    kind: Schema.Literals(["unlock-required", "destination-unreachable", "refused"]),
  }),
]);
export type ThreadMoveChallengeOutcome = typeof ThreadMoveChallengeOutcome.Type;

/**
 * When the move starts: now, once the running turn ends, or after stopping
 * the running turn, its child runs, and its pending approvals and questions
 * (Stop and move, only ever the person's explicit choice).
 */
export const ThreadMoveTiming = Schema.Literals(["now", "after-turn", "stop-and-move"]);
export type ThreadMoveTiming = typeof ThreadMoveTiming.Type;

export const ThreadMoveStartRequest = Schema.Struct({
  thread: MovedThreadReference,
  destinationMemberId: HubMemberId,
  destinationProjectId: Schema.optional(ProjectId),
  timing: ThreadMoveTiming,
  /**
   * The raw ES256 signature this Mac's unlock key made over the challenge.
   * Absent, the move goes on the source's Move in grant alone and arrives as
   * that grant allows.
   */
  unlock: Schema.optional(
    Schema.Struct({
      challengeId: GuidString,
      signature: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,512}$/)),
    }),
  ),
  /** The agent's move request this move accepts, which carries its text. */
  requestId: Schema.optional(ThreadMoveRequestId),
});
export type ThreadMoveStartRequest = typeof ThreadMoveStartRequest.Type;

export const ThreadMoveStartOutcome = Schema.Union([
  Schema.Struct({ status: Schema.Literals(["started", "waiting-for-turn"]) }),
  Schema.Struct({ status: Schema.Literal("refused"), reason: ThreadMoveFailureReason }),
]);
export type ThreadMoveStartOutcome = typeof ThreadMoveStartOutcome.Type;

/**
 * What a window or a paired device reads for one thread's move cards: the
 * agent's requests still waiting on the person, and, for a thread that moved
 * in limited, the member it is limited to until a person here adopts it.
 */
export const ThreadMoveRequestsRead = Schema.Struct({
  status: Schema.Literal("read"),
  requests: Schema.Array(PendingThreadMoveRequest).check(Schema.isMaxLength(1)),
  limited: Schema.optional(
    Schema.Struct({
      memberName: bounded(256),
      level: WorkAccess,
    }),
  ),
});
export type ThreadMoveRequestsRead = typeof ThreadMoveRequestsRead.Type;

/**
 * A person's answer on a move card: accept the agent's suggestion (the
 * computer and Project it named; the move sheet chooses any other), decline
 * it, or adopt a thread that moved in limited.
 */
export const ThreadMoveRequestCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["accept", "decline"]),
    thread: MovedThreadReference,
    requestId: ThreadMoveRequestId,
  }),
  Schema.Struct({ kind: Schema.Literal("adopt"), thread: MovedThreadReference }),
]);
export type ThreadMoveRequestCommand = typeof ThreadMoveRequestCommand.Type;

export const ThreadMoveRequestOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literals(["started", "waiting-for-turn", "declined", "adopted"]),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Union([
      ThreadMoveFailureReason,
      Schema.Literals(["no-such-request", "no-suggestion"]),
    ]),
  }),
]);
export type ThreadMoveRequestOutcome = typeof ThreadMoveRequestOutcome.Type;

export const ThreadMoveControlRequest = Schema.Struct({
  moveId: ThreadMoveId,
});
export type ThreadMoveControlRequest = typeof ThreadMoveControlRequest.Type;

/** A thread handed over from this host: frozen, with its branch, until it is continued or taken back. */
export const HandedOverThread = Schema.Struct({
  handoverId: HandoverId,
  thread: MovedThreadReference,
  branch: bounded(255),
  pushed: Schema.Boolean,
  shortfall: Schema.optional(HandoverShortfall),
  /**
   * The commit carrying this handover's note. A continued report must name
   * it: anyone who can push to the repository can write another branch whose
   * tip claims this handover's id, and continuing that one must not erase
   * this thread. Absent in a record written before it was kept.
   */
  commit: Schema.optional(CommitId),
  refusedFiles: Schema.Array(bounded(4_096)).check(Schema.isMaxLength(1_000)),
  handedOverAt: UtcTimestamp,
});
export type HandedOverThread = typeof HandedOverThread.Type;

/** How many of the files a kept worktree held a departure names. */
export const KEPT_FILES_LISTED = 200;

/**
 * A path inside a kept worktree, as Git lists it. A file name may begin or end
 * with a space, so it is not trimmed: one such name refused here would make the
 * whole move state unreadable.
 */
const KeptFilePath = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_096));

/** The longest name a receipt keeps for a part left behind. */
export const THREAD_MOVE_PART_NAME_LENGTH = 512;
/**
 * How many parts left behind a receipt names; the rest are only counted. The
 * source applies this when it packs, before anything is erased, so the
 * "Moved to" record it saves after the erase always fits.
 */
export const THREAD_MOVE_PARTS_LEFT_BEHIND_NAMED = 1_000;

/**
 * A part the thread owned that the move could not carry, because its bytes
 * could not be read on the source when the move packed it. The erase still
 * removes it with the thread, so the receipt names it rather than letting it
 * vanish unannounced.
 */
export const ThreadMovePartLeftBehind = Schema.Struct({
  kind: ThreadMovePartKind,
  name: bounded(THREAD_MOVE_PART_NAME_LENGTH),
});
export type ThreadMovePartLeftBehind = typeof ThreadMovePartLeftBehind.Type;

/** A thread that moved away from this host, for its "Moved to" tombstone. */
export const ThreadMoveDeparture = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  destinationMemberId: HubMemberId,
  destinationThread: MovedThreadReference,
  /** A worktree moved out of the managed folder because it held what the move did not carry. */
  keptWorktree: Schema.optional(bounded(4_096)),
  /**
   * A Work thread's own folder, left where it is because it held what the
   * move did not carry. It is the person's folder, so nothing offers to
   * remove it.
   */
  keptFolder: Schema.optional(bounded(4_096)),
  /**
   * What the kept worktree or folder held that the move did not carry,
   * relative to it: the first `KEPT_FILES_LISTED`, with `keptFileCount`
   * counting them all.
   */
  keptFiles: Schema.optional(
    Schema.Array(KeptFilePath).check(Schema.isMaxLength(KEPT_FILES_LISTED)),
  ),
  keptFileCount: Schema.optional(NonNegativeInt),
  /** A person removed the kept worktree, so nothing of it is left on this computer. */
  keptWorktreeRemovedAt: Schema.optional(UtcTimestamp),
  /** The Project's own checkout kept the thread's changes too. */
  changesRemainInCheckout: Schema.Boolean,
  /** Parts the move could not carry, the first ones named; absent when every part travelled. */
  partsLeftBehind: Schema.optional(
    Schema.Array(ThreadMovePartLeftBehind).check(
      Schema.isMaxLength(THREAD_MOVE_PARTS_LEFT_BEHIND_NAMED),
    ),
  ),
  /** How many parts the move could not carry, named or not. */
  partsLeftBehindCount: Schema.optional(PositiveInt),
  movedAt: UtcTimestamp,
});
export type ThreadMoveDeparture = typeof ThreadMoveDeparture.Type;

/** Where one thread stands, as its Environment tool and its notices show it. */
export const ThreadMoveThreadStatus = Schema.Struct({
  status: Schema.Literal("read"),
  /** Moving away: frozen here while the move runs. */
  sending: Schema.optional(
    Schema.Struct({
      moveId: ThreadMoveId,
      destinationMemberId: HubMemberId,
      destinationName: bounded(256),
      state: Schema.Literals(["frozen", "offered", "arrived", "committed"]),
      bytesSent: NonNegativeInt,
      bytesTotal: NonNegativeInt,
      startedAt: UtcTimestamp,
    }),
  ),
  /** Set to move once the running turn ends. */
  waiting: Schema.optional(
    Schema.Struct({
      destinationMemberId: HubMemberId,
      destinationName: bounded(256),
      /** The person chose Stop and move: the turn was told to stop, and the move starts once it has. */
      stopping: Schema.optional(Schema.Boolean),
    }),
  ),
  /** Held until an owner phone confirms the move, or the wait runs out. */
  waitingForPhone: Schema.optional(
    Schema.Struct({
      destinationMemberId: HubMemberId,
      destinationName: bounded(256),
      expiresAt: PositiveInt,
    }),
  ),
  /**
   * The last move or wait a window started for this thread has ended: it
   * moved, could not move, or the person pressed Don't move. Kept until the
   * thread starts another move and never dismissed, so a batch that named the
   * thread reads that it ended even after its failure notice is put away.
   */
  settled: Schema.optional(Schema.Struct({ settledAt: UtcTimestamp })),
  /** Arrived here and not yet committed by its source. */
  arriving: Schema.optional(
    Schema.Struct({
      moveId: ThreadMoveId,
      originMemberId: HubMemberId,
      originName: bounded(256),
      /** The source has been silent for five minutes: Activate anyway is offered. */
      mayActivateAnyway: Schema.Boolean,
    }),
  ),
  /** The last move of this thread that could not finish, until the person dismisses it. */
  failure: Schema.optional(
    Schema.Struct({
      moveId: ThreadMoveId,
      reason: ThreadMoveFailureReason,
      failedAt: UtcTimestamp,
    }),
  ),
  /** Handed over through its branch: frozen here until continued elsewhere or taken back. */
  handedOver: Schema.optional(HandedOverThread),
  /** The thread moved away and was erased here: its "Moved to" tombstone. */
  departed: Schema.optional(
    Schema.Struct({
      ...ThreadMoveDeparture.fields,
      destinationName: bounded(256),
      /**
       * The destination's own web app, read from its entry in the roster this
       * host holds when asked; absent when the roster no longer lists it or it
       * serves no web app. Open there opens the moved thread on it.
       */
      destinationWebOrigin: Schema.optional(bounded(512)),
    }),
  ),
});
export type ThreadMoveThreadStatus = typeof ThreadMoveThreadStatus.Type;

/**
 * A window on the hub turning Accept moved threads on or off. The hub keeps
 * no peer grants, so this switch stands where a spoke's Move in item does;
 * every move still needs an owner's own fresh unlock on the hub.
 */
export const HubAcceptMovedThreadsRequest = Schema.Struct({
  enabled: Schema.Boolean,
});
export type HubAcceptMovedThreadsRequest = typeof HubAcceptMovedThreadsRequest.Type;
export const decodeHubAcceptMovedThreadsRequest = Schema.decodeUnknownSync(
  HubAcceptMovedThreadsRequest,
  STRICT_DECODE_OPTIONS,
);

// ── Prepare to shut down ───────────────────────────────────────────────────

/** One member computer as Prepare to shut down lists it. */
export const ShutdownListedMember = Schema.Struct({
  memberId: HubMemberId,
  name: bounded(256),
  role: Schema.Literals(["hub", "spoke"]),
  reachable: Schema.Boolean,
  refusal: Schema.optional(Schema.Literal("refused")),
});
export type ShutdownListedMember = typeof ShutdownListedMember.Type;

/** Whether one member can take one listed thread, and into which Projects. */
export const ShutdownPlacement = Schema.Struct({
  memberId: HubMemberId,
  reason: Schema.optional(ThreadMoveFailureReason),
  projects: Schema.Array(ThreadMoveProjectChoice).check(Schema.isMaxLength(256)),
  noProjectAllowed: Schema.Boolean,
});
export type ShutdownPlacement = typeof ShutdownPlacement.Type;

export const ShutdownThreadRow = Schema.Struct({
  thread: MovedThreadReference,
  title: bounded(256),
  projectName: Schema.optional(bounded(256)),
  /** A turn runs or the thread waits on the person. */
  busy: Schema.Boolean,
  /** Open, but with no turn in the last 14 days: folded under Older threads. */
  older: Schema.Boolean,
  placements: Schema.Array(ShutdownPlacement).check(Schema.isMaxLength(64)),
});
export type ShutdownThreadRow = typeof ShutdownThreadRow.Type;

export const ShutdownListing = Schema.Struct({
  status: Schema.Literal("listed"),
  members: Schema.Array(ShutdownListedMember).check(Schema.isMaxLength(64)),
  rows: Schema.Array(ShutdownThreadRow).check(Schema.isMaxLength(2_000)),
  /** The member the person last moved a thread to, for the starting destination. */
  lastMovedTo: Schema.optional(HubMemberId),
});
export type ShutdownListing = typeof ShutdownListing.Type;

const BatchThreads = Schema.Array(MovedThreadReference).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(SHUTDOWN_BATCH_MAX),
);

/** The challenge for one destination's batch: one unlock covers exactly these threads. */
export const ShutdownChallengeRequest = Schema.Struct({
  destinationMemberId: HubMemberId,
  threads: BatchThreads,
});
export type ShutdownChallengeRequest = typeof ShutdownChallengeRequest.Type;

export const ShutdownBatchRow = Schema.Struct({
  thread: MovedThreadReference,
  destinationProjectId: Schema.optional(ProjectId),
  timing: ThreadMoveTiming,
});
export type ShutdownBatchRow = typeof ShutdownBatchRow.Type;

/** One destination's batch, unlocked once; the rows must name exactly the challenged threads. */
export const ShutdownStartRequest = Schema.Struct({
  destinationMemberId: HubMemberId,
  rows: Schema.Array(ShutdownBatchRow).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(SHUTDOWN_BATCH_MAX),
  ),
  unlock: Schema.Struct({
    challengeId: GuidString,
    signature: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,512}$/)),
  }),
});
export type ShutdownStartRequest = typeof ShutdownStartRequest.Type;

/**
 * A batch row this host did not take, and why: its thread is gone, or another
 * move or wait already holds it. Every requested row either starts or is
 * named here, so a window never waits on a row nothing will move.
 */
export const ShutdownRowLeftOut = Schema.Struct({
  thread: MovedThreadReference,
  reason: ThreadMoveFailureReason,
});
export type ShutdownRowLeftOut = typeof ShutdownRowLeftOut.Type;

const RowsLeftOut = Schema.Array(ShutdownRowLeftOut).check(Schema.isMaxLength(SHUTDOWN_BATCH_MAX));

export const ShutdownStartOutcome = Schema.Union([
  Schema.Struct({ status: Schema.Literal("started"), leftOut: Schema.optional(RowsLeftOut) }),
  Schema.Struct({ status: Schema.Literal("refused"), reason: ThreadMoveFailureReason }),
]);
export type ShutdownStartOutcome = typeof ShutdownStartOutcome.Type;

// ── Confirming a move on an owner phone ────────────────────────────────────
// A window with no Touch ID key, or a person who would rather use their phone,
// asks this host to hold the move until an owner phone confirms it. The phone
// reads what waits here, has the destination issue the ticket after its own
// fresh unlock there, and hands this host only the ticket id.

/** How long a move waits for the phone before it ends with `unlock-required`. */
export const THREAD_MOVE_PHONE_WAIT_MS = 5 * 60_000;

/** A window asks the phone to confirm moving one thread. */
export const ThreadMovePhoneAskRequest = Schema.Struct({
  thread: MovedThreadReference,
  destinationMemberId: HubMemberId,
  destinationProjectId: Schema.optional(ProjectId),
  timing: ThreadMoveTiming,
});
export type ThreadMovePhoneAskRequest = typeof ThreadMovePhoneAskRequest.Type;

/** Prepare to shut down asks the phone to confirm one destination's batch. */
export const ShutdownPhoneAskRequest = Schema.Struct({
  destinationMemberId: HubMemberId,
  rows: Schema.Array(ShutdownBatchRow).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(SHUTDOWN_BATCH_MAX),
  ),
});
export type ShutdownPhoneAskRequest = typeof ShutdownPhoneAskRequest.Type;

export const ThreadMovePhoneAskOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("waiting-for-phone"),
    expiresAt: PositiveInt,
    /** The threads held for the phone. */
    held: Schema.Array(MovedThreadReference).check(Schema.isMaxLength(SHUTDOWN_BATCH_MAX)),
    /** Requested threads not held, each with why. */
    leftOut: RowsLeftOut,
  }),
  Schema.Struct({ status: Schema.Literal("refused"), reason: ThreadMoveFailureReason }),
]);
export type ThreadMovePhoneAskOutcome = typeof ThreadMovePhoneAskOutcome.Type;

/** One move waiting on this host for an owner phone, as the phone lists it. */
export const ThreadMovePhoneConfirmation = Schema.Struct({
  confirmationId: GuidString,
  destinationMemberId: HubMemberId,
  destinationName: bounded(256),
  threads: Schema.Array(Schema.Struct({ thread: MovedThreadReference, title: bounded(256) })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(SHUTDOWN_BATCH_MAX),
  ),
  expiresAt: PositiveInt,
});
export type ThreadMovePhoneConfirmation = typeof ThreadMovePhoneConfirmation.Type;

export const ThreadMovePhoneConfirmations = Schema.Struct({
  status: Schema.Literal("listed"),
  confirmations: Schema.Array(ThreadMovePhoneConfirmation).check(Schema.isMaxLength(16)),
});
export type ThreadMovePhoneConfirmations = typeof ThreadMovePhoneConfirmations.Type;

/**
 * The phone hands this host the ticket the destination issued it. The
 * threads, destination, and Projects are the ones this host holds for the
 * confirmation; the phone cannot change them.
 */
export const OwnerThreadMoveConfirmRequest = Schema.Struct({
  confirmationId: GuidString,
  ticketId: GuidString,
});
export type OwnerThreadMoveConfirmRequest = typeof OwnerThreadMoveConfirmRequest.Type;

// ── Sizes and an estimate ──────────────────────────────────────────────────

const ThreadMovePartSizes = Schema.Array(
  Schema.Struct({ kind: ThreadMovePartKind, bytes: NonNegativeInt }),
).check(Schema.isMaxLength(16));

/**
 * How much a move of one thread would send now, read without packing or
 * freezing it, one entry per kind of part it carries. `partly-measured` when
 * the size of some kinds could not be read: `bytes` counts only the rest, and
 * `unknownParts` names the kinds left out. `unknown` when the thread could not
 * be measured. Neither ever stops a move.
 */
export const ThreadMoveSize = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("measured"),
    bytes: NonNegativeInt,
    parts: ThreadMovePartSizes,
  }),
  Schema.Struct({
    status: Schema.Literal("partly-measured"),
    bytes: NonNegativeInt,
    parts: ThreadMovePartSizes,
    unknownParts: Schema.Array(ThreadMovePartKind).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(16),
    ),
  }),
  Schema.Struct({ status: Schema.Literal("unknown") }),
]);
export type ThreadMoveSize = typeof ThreadMoveSize.Type;

/**
 * How fast a move to one member is expected to send: what earlier chunks to
 * that member measured, or the stated conservative default when none did.
 */
export const ThreadMoveRate = Schema.Struct({
  basis: Schema.Literals(["measured", "assumed"]),
  bytesPerSecond: PositiveInt,
});
export type ThreadMoveRate = typeof ThreadMoveRate.Type;

/** The most threads one sizes request names; the request body stays under the route's cap. */
export const THREAD_MOVE_SIZES_MAX = 512;

/** The threads a window would move to one member, to size before the move. */
export const ThreadMoveSizesRequest = Schema.Struct({
  destinationMemberId: HubMemberId,
  threads: Schema.Array(MovedThreadReference).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(THREAD_MOVE_SIZES_MAX),
  ),
});
export type ThreadMoveSizesRequest = typeof ThreadMoveSizesRequest.Type;

export const ThreadMoveSizes = Schema.Struct({
  status: Schema.Literal("read"),
  rate: ThreadMoveRate,
  rows: Schema.Array(Schema.Struct({ thread: MovedThreadReference, size: ThreadMoveSize })).check(
    Schema.isMaxLength(THREAD_MOVE_SIZES_MAX),
  ),
});
export type ThreadMoveSizes = typeof ThreadMoveSizes.Type;

// ── Handover ───────────────────────────────────────────────────────────────

/** A window asks what a handover would do, or does it. */
export const HandoverRequest = Schema.Struct({
  thread: MovedThreadReference,
  /** The member to tell, so the handover shows under its Handovers before its next fetch. */
  destinationMemberId: Schema.optional(HubMemberId),
  /**
   * Ask the agent to summarize: one bounded turn of the thread's own agent adds
   * where the work stands and what comes next. Only `true` asks; a request
   * without it spends no provider turn.
   */
  summarize: Schema.optional(Schema.Boolean),
});
export type HandoverRequest = typeof HandoverRequest.Type;

/**
 * Prepare to shut down's Hand over for one row. It acts for the whole host,
 * as the batch does, so it names the head's destination: the source hands
 * over only a Code thread that destination cannot take. It never asks for
 * the agent's summary turn, because the batch has no switch to ask with.
 */
export const ShutdownHandoverRequest = Schema.Struct({
  thread: MovedThreadReference,
  destinationMemberId: HubMemberId,
});
export type ShutdownHandoverRequest = typeof ShutdownHandoverRequest.Type;

/** What a handover would do, before anything is frozen or written. */
export const HandoverPreview = Schema.Struct({
  status: Schema.Literal("preview"),
  branch: bounded(255),
  /** Whether the branch is new: the thread works on the default branch or a detached head. */
  newBranch: Schema.Boolean,
  /** The remote it pushes to; absent when the checkout has none. */
  remote: Schema.optional(bounded(255)),
  note: Schema.String.check(Schema.isMaxLength(32 * 1024)),
});
export type HandoverPreview = typeof HandoverPreview.Type;

export const HandoverRefusal = Schema.Literals([
  "busy",
  "delegated",
  "refused",
  "nothing-to-hand-over",
  "commit-failed",
]);
export type HandoverRefusal = typeof HandoverRefusal.Type;

export const HandoverOutcome = Schema.Union([
  HandoverPreview,
  Schema.Struct({
    status: Schema.Literal("handed-over"),
    handoverId: HandoverId,
    branch: bounded(255),
    pushed: Schema.Boolean,
    shortfall: Schema.optional(HandoverShortfall),
    refusedFiles: Schema.Array(bounded(4_096)).check(Schema.isMaxLength(1_000)),
  }),
  Schema.Struct({ status: Schema.Literal("refused"), reason: HandoverRefusal }),
]);
export type HandoverOutcome = typeof HandoverOutcome.Type;

export const HandoverControlRequest = Schema.Struct({
  handoverId: HandoverId,
});
export type HandoverControlRequest = typeof HandoverControlRequest.Type;

/** The destination tells the source it continued a handover, so the source erases its frozen copy. */
export const HandoverContinuedReport = Schema.Struct({
  handoverId: HandoverId,
  thread: MovedThreadReference,
  /** The commit the destination continued from, whose note named this handover. */
  commit: Schema.optional(CommitId),
});
export type HandoverContinuedReport = typeof HandoverContinuedReport.Type;

/** A handover a member told this computer about, as the Handovers card lists it. */
export const ReceivedHandoverView = Schema.Struct({
  handoverId: HandoverId,
  title: bounded(256),
  branch: bounded(255),
  repositoryRemote: bounded(2_048),
  /**
   * The member that sent the notice. Absent for a handover found on a fetched
   * branch whose `Octant-Origin` trailer names no single member.
   */
  originMemberId: Schema.optional(HubMemberId),
  originName: bounded(256),
  /** Code Projects here bound to a clone of the same repository. */
  projects: Schema.Array(ThreadMoveProjectChoice).check(Schema.isMaxLength(256)),
  receivedAt: UtcTimestamp,
});
export type ReceivedHandoverView = typeof ReceivedHandoverView.Type;

export const HandoverListing = Schema.Struct({
  status: Schema.Literal("listed"),
  handovers: Schema.Array(ReceivedHandoverView).check(Schema.isMaxLength(256)),
});
export type HandoverListing = typeof HandoverListing.Type;

export const HandoverContinueRequest = Schema.Struct({
  handoverId: HandoverId,
  projectId: ProjectId,
});
export type HandoverContinueRequest = typeof HandoverContinueRequest.Type;

export const HandoverContinueOutcome = Schema.Union([
  Schema.Struct({ status: Schema.Literal("continued"), thread: MovedThreadReference }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literals([
      "refused",
      "no-eligible-project",
      "no-matching-provider",
      "transfer-failed",
    ]),
  }),
]);
export type HandoverContinueOutcome = typeof HandoverContinueOutcome.Type;

/**
 * Removing the worktree a moved-out thread left behind. `not-kept-worktree`
 * answers a move that kept no worktree here; `remove-failed` a folder that is
 * no longer a linked worktree of its repository, which is left as it is.
 */
export const KeptWorktreeRemoveOutcome = Schema.Union([
  Schema.Struct({ status: Schema.Literal("removed") }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    kind: Schema.Literals(["not-kept-worktree", "remove-failed"]),
  }),
]);
export type KeptWorktreeRemoveOutcome = typeof KeptWorktreeRemoveOutcome.Type;

export const decodeOwnerThreadMoveTicketRequest = Schema.decodeUnknownSync(
  OwnerThreadMoveTicketRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveOffer = Schema.decodeUnknownSync(
  ThreadMoveOffer,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveDestinationState = Schema.decodeUnknownSync(
  ThreadMoveDestinationState,
  STRICT_DECODE_OPTIONS,
);
export const decodeHandoverNotice = Schema.decodeUnknownSync(HandoverNotice, STRICT_DECODE_OPTIONS);
export const decodeThreadMoveProjectsRequest = Schema.decodeUnknownSync(
  ThreadMoveProjectsRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveProjects = Schema.decodeUnknownSync(
  ThreadMoveProjects,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveThreadRequest = Schema.decodeUnknownSync(
  ThreadMoveThreadRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveChallengeRequest = Schema.decodeUnknownSync(
  ThreadMoveChallengeRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveStartRequest = Schema.decodeUnknownSync(
  ThreadMoveStartRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveControlRequest = Schema.decodeUnknownSync(
  ThreadMoveControlRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveDestinations = Schema.decodeUnknownSync(
  ThreadMoveDestinations,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveChallengeOutcome = Schema.decodeUnknownSync(
  ThreadMoveChallengeOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveStartOutcome = Schema.decodeUnknownSync(
  ThreadMoveStartOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveThreadStatus = Schema.decodeUnknownSync(
  ThreadMoveThreadStatus,
  STRICT_DECODE_OPTIONS,
);
export const decodeShutdownListing = Schema.decodeUnknownSync(
  ShutdownListing,
  STRICT_DECODE_OPTIONS,
);
export const decodeShutdownChallengeRequest = Schema.decodeUnknownSync(
  ShutdownChallengeRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeShutdownStartRequest = Schema.decodeUnknownSync(
  ShutdownStartRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeShutdownStartOutcome = Schema.decodeUnknownSync(
  ShutdownStartOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMovePhoneAskRequest = Schema.decodeUnknownSync(
  ThreadMovePhoneAskRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeShutdownPhoneAskRequest = Schema.decodeUnknownSync(
  ShutdownPhoneAskRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMovePhoneAskOutcome = Schema.decodeUnknownSync(
  ThreadMovePhoneAskOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMovePhoneConfirmations = Schema.decodeUnknownSync(
  ThreadMovePhoneConfirmations,
  STRICT_DECODE_OPTIONS,
);
export const decodeOwnerThreadMoveConfirmRequest = Schema.decodeUnknownSync(
  OwnerThreadMoveConfirmRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeHandoverRequest = Schema.decodeUnknownSync(
  HandoverRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeShutdownHandoverRequest = Schema.decodeUnknownSync(
  ShutdownHandoverRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeHandoverOutcome = Schema.decodeUnknownSync(
  HandoverOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeHandoverControlRequest = Schema.decodeUnknownSync(
  HandoverControlRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeHandoverContinuedReport = Schema.decodeUnknownSync(
  HandoverContinuedReport,
  STRICT_DECODE_OPTIONS,
);
export const decodeHandoverListing = Schema.decodeUnknownSync(
  HandoverListing,
  STRICT_DECODE_OPTIONS,
);
export const decodeHandoverContinueRequest = Schema.decodeUnknownSync(
  HandoverContinueRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeHandoverContinueOutcome = Schema.decodeUnknownSync(
  HandoverContinueOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeKeptWorktreeRemoveOutcome = Schema.decodeUnknownSync(
  KeptWorktreeRemoveOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveSizesRequest = Schema.decodeUnknownSync(
  ThreadMoveSizesRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveSizes = Schema.decodeUnknownSync(
  ThreadMoveSizes,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveRequestsRead = Schema.decodeUnknownSync(
  ThreadMoveRequestsRead,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveRequestCommand = Schema.decodeUnknownSync(
  ThreadMoveRequestCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveRequestOutcome = Schema.decodeUnknownSync(
  ThreadMoveRequestOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeMovedThreadReference = Schema.decodeUnknownSync(
  MovedThreadReference,
  STRICT_DECODE_OPTIONS,
);
