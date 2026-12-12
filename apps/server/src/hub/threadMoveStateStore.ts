// What a host remembers about thread moves: the ones it is receiving (which
// parts have arrived, and the thread they became) and the ones it is sending
// (the frozen thread, where it is going, and how far it got). The journal
// records each step with its principal; this file is what a restart reads to
// resume a transfer or finish a commit. It sits beside the hub state in the
// Octant data folder where only the person's account reads it, and a file that
// cannot be read back exactly is treated as no state.

import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  HandedOverThread,
  HandoverContinuedReport,
  HandoverId,
  HandoverNotice,
  HubMemberId,
  MovedThreadReference,
  ThreadMoveDeparture,
  ThreadMoveFailureReason,
  ThreadMoveId,
  ThreadMoveContinuation,
  ThreadMoveOffer,
  ThreadMoveRequestId,
  ProjectId,
  ThreadMovePartLeftBehind,
  THREAD_MOVE_PARTS_LEFT_BEHIND_NAMED,
  UtcTimestamp,
  WorkAccess,
} from "@octant/contracts";
import { Schema } from "effect";

const SUBDIR = "hub";
const FILE = "thread-moves.json";
/** Where the parts of each move are staged, one folder per move id. */
export const THREAD_MOVE_PARTS_SUBDIR = join(SUBDIR, "thread-moves");
const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

/**
 * A move this host is receiving. `receiving` counts the chunks each part has
 * delivered so a cut transfer resumes; `arrived` and `committed` name the
 * thread it became; `discarded` keeps the id so a late request is answered
 * rather than started again.
 */
export const ReceivedMove = Schema.Struct({
  moveId: ThreadMoveId,
  senderMemberId: HubMemberId,
  /** The owner whose unlock signed the move; absent when it came on Move in alone. */
  ownerMemberId: Schema.optional(HubMemberId),
  /** A move without an unlock, below Full access: the level the thread arrives limited to. */
  limitedTo: Schema.optional(WorkAccess),
  offer: ThreadMoveOffer,
  state: Schema.Literals(["receiving", "arrived", "committed", "discarded"]),
  chunks: Schema.Record(Schema.String, NonNegativeInt),
  thread: Schema.optional(MovedThreadReference),
  receivedAt: UtcTimestamp,
  /** Updated on every request from the source, so Activate anyway can tell silence. */
  lastHeardAt: UtcTimestamp,
  /**
   * A committed move an agent asked for: its first turn here still `waiting`
   * for the thread to be free, or `refused` by this host, so the agent's note
   * stays with the thread for the person.
   */
  continuation: Schema.optional(Schema.Literals(["waiting", "refused"])),
});
export type ReceivedMove = typeof ReceivedMove.Type;

/** A part this host packed for a move it is sending, staged until the move commits. */
export const SentMovePart = Schema.Struct({
  partId: Schema.Trimmed.check(Schema.isNonEmpty()).pipe(Schema.check(Schema.isMaxLength(64))),
  /** Chunks the destination acknowledged, so a resumed transfer starts after them. */
  acknowledgedChunks: NonNegativeInt,
});
export type SentMovePart = typeof SentMovePart.Type;

/**
 * A move this host is sending. The thread is frozen from `frozen` until the
 * move fails (and unfreezes) or commits (and the thread is erased).
 */
export const SentMove = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  targetMemberId: HubMemberId,
  offer: Schema.optional(ThreadMoveOffer),
  parts: Schema.Array(SentMovePart),
  state: Schema.Literals(["frozen", "offered", "arrived", "committed"]),
  destinationThread: Schema.optional(MovedThreadReference),
  /** Parts the thread owned that could not be read when it was packed, for the receipt. */
  partsLeftBehind: Schema.optional(
    Schema.Array(ThreadMovePartLeftBehind).pipe(
      Schema.check(Schema.isMaxLength(THREAD_MOVE_PARTS_LEFT_BEHIND_NAMED)),
    ),
  ),
  /** How many parts could not be read, named or not. */
  partsLeftBehindCount: Schema.optional(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))),
  startedAt: UtcTimestamp,
});
export type SentMove = typeof SentMove.Type;

/**
 * A move of this thread that could not finish. The thread shows This thread
 * can't move until the person dismisses it or the thread moves.
 */
export const ThreadMoveFailureNotice = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  reason: ThreadMoveFailureReason,
  failedAt: UtcTimestamp,
});
export type ThreadMoveFailureNotice = typeof ThreadMoveFailureNotice.Type;

/** A handover a member told this computer about, kept until it is continued here. */
export const ReceivedHandover = Schema.Struct({
  senderMemberId: HubMemberId,
  notice: HandoverNotice,
  receivedAt: UtcTimestamp,
});
export type ReceivedHandover = typeof ReceivedHandover.Type;

/**
 * A handover continued here whose source has not yet confirmed it erased its
 * copy, kept and sent again until it does: an unreachable source would
 * otherwise keep its frozen copy for good.
 */
export const PendingContinuedReport = Schema.Struct({
  sourceMemberId: HubMemberId,
  report: HandoverContinuedReport,
  continuedAt: UtcTimestamp,
});
export type PendingContinuedReport = typeof PendingContinuedReport.Type;

/**
 * How many settled handovers a host remembers. A settled branch's tip still
 * names its handover, so without this it would be listed again.
 */
export const SETTLED_HANDOVERS_KEPT = 500;

/**
 * The state with one handover remembered as settled: continued here, or made
 * here and since continued elsewhere or taken back. Its branch may still be
 * fetched, and only its id, never the origin name a trailer claims, tells
 * that it is not one to offer.
 */
export function withSettledHandover(
  state: ThreadMoveState,
  handoverId: HandoverId,
): ThreadMoveState {
  return {
    ...state,
    settledHandoverIds: [
      ...(state.settledHandoverIds ?? []).filter((entry) => String(entry) !== String(handoverId)),
      handoverId,
    ].slice(-SETTLED_HANDOVERS_KEPT),
  };
}

/** How many departures a host keeps for "Moved to" tombstones; the oldest go first. */
export const THREAD_MOVE_DEPARTURES_KEPT = 500;

/**
 * An agent's request to move its own thread, waiting on the person. Only one
 * waits per thread; a later request replaces it.
 */
export const StoredMoveRequest = Schema.Struct({
  requestId: ThreadMoveRequestId,
  thread: MovedThreadReference,
  memberId: Schema.optional(HubMemberId),
  projectId: Schema.optional(ProjectId),
  projectName: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  continuation: Schema.optional(ThreadMoveContinuation),
  requestedAt: UtcTimestamp,
});
export type StoredMoveRequest = typeof StoredMoveRequest.Type;

export const ThreadMoveState = Schema.Struct({
  received: Schema.Array(ReceivedMove),
  sent: Schema.Array(SentMove),
  // Absent in a file written before notices and tombstones were kept.
  failures: Schema.optional(Schema.Array(ThreadMoveFailureNotice)),
  departures: Schema.optional(Schema.Array(ThreadMoveDeparture)),
  /** Threads handed over through their branch, frozen until continued elsewhere or taken back. */
  handovers: Schema.optional(Schema.Array(HandedOverThread)),
  /** Handovers other members told this computer about, for the Handovers card. */
  receivedHandovers: Schema.optional(Schema.Array(ReceivedHandover)),
  /** Continued reports the source has not acknowledged yet. */
  pendingContinuedReports: Schema.optional(Schema.Array(PendingContinuedReport)),
  /** Handovers settled here, so a branch found later is not offered again. */
  settledHandoverIds: Schema.optional(Schema.Array(HandoverId)),
  /** Agents' move requests still waiting on the person. */
  requests: Schema.optional(Schema.Array(StoredMoveRequest)),
});
export type ThreadMoveState = typeof ThreadMoveState.Type;

export const EMPTY_THREAD_MOVE_STATE: ThreadMoveState = { received: [], sent: [] };

const decodeState = Schema.decodeUnknownSync(ThreadMoveState, { onExcessProperty: "error" });

/**
 * The threads a move holds when the host starts: every thread a move is still
 * sending (frozen until it fails or commits), every thread handed over and not
 * yet continued or taken back, and every thread that arrived here and is not
 * yet committed.
 */
export function heldThreadsOf(state: ThreadMoveState): ReadonlyArray<MovedThreadReference> {
  return [
    ...state.sent.map((move) => move.thread),
    ...(state.handovers ?? []).map((handover) => handover.thread),
    // A receiving move names its thread before the thread exists, so a stop
    // between opening it and recording the arrival still holds it.
    ...state.received.flatMap((move) =>
      (move.state === "arrived" || move.state === "receiving") && move.thread !== undefined
        ? [move.thread]
        : [],
    ),
  ];
}

export interface ThreadMoveStatePort {
  readonly load: () => ThreadMoveState;
  readonly save: (state: ThreadMoveState) => void;
  /** The folder a move's parts are staged in; created on first use. */
  readonly partsDirectory: (moveId: string) => string;
}

export function createThreadMoveStateStore(dataDirectory: string): ThreadMoveStatePort {
  const directory = join(dataDirectory, SUBDIR);
  const path = join(directory, FILE);
  return {
    load: () => {
      try {
        return decodeState(JSON.parse(readFileSync(path, "utf8")));
      } catch {
        return EMPTY_THREAD_MOVE_STATE;
      }
    },
    save: (state) => {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      chmodSync(directory, 0o700);
      const staging = `${path}.${process.pid}.tmp`;
      writeFileSync(staging, JSON.stringify(Schema.encodeSync(ThreadMoveState)(state)), {
        mode: 0o600,
      });
      chmodSync(staging, 0o600);
      renameSync(staging, path);
    },
    partsDirectory: (moveId) => {
      const folder = join(dataDirectory, THREAD_MOVE_PARTS_SUBDIR, String(moveId));
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      return folder;
    },
  };
}
