import { Schema } from "effect";
import { GuidString } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";

/**
 * A snooze hides a thread from the active list until `until` passes. The
 * thread stays active in every other respect: a running turn keeps running
 * and its transcript keeps journaling. `duringTurn` records that a turn was
 * running when the snooze was set, so that turn ending is the "something
 * happened" that wakes the thread early.
 */
export const ThreadSnooze = Schema.Struct({
  until: UtcTimestamp,
  /** Code alone sets this opaque pointer. Replacing the snooze drops it even at the same clock tick. */
  checkWaitGeneration: Schema.optional(GuidString),
  at: UtcTimestamp,
  /** Most recent conversation activity when snoozed. Older and empty threads may have none. */
  lastActivityAt: Schema.optional(UtcTimestamp),
  duringTurn: Schema.optional(Schema.Boolean),
  /**
   * Who parked the thread. A snooze the limit-recovery surface wrote carries
   * `usage-limit` so automated cleanup can drop exactly that record and never
   * erase a wake time the person chose; absent means an ordinary user snooze
   * (including every record written before this field existed).
   */
  origin: Schema.optional(Schema.Literals(["user", "usage-limit"])),
});
export type ThreadSnooze = typeof ThreadSnooze.Type;

/**
 * The latest turn is stopped on a provider usage limit, as a thread's
 * navigation row reports it. `resetsAt` is the provider's declared reset;
 * absent for a billing stop, which no clock clears, and when the provider did
 * not say. Absent from an older host, whose rows then say nothing of a limit.
 */
export const ThreadUsageLimited = Schema.Struct({
  resetsAt: Schema.optional(UtcTimestamp),
});
export type ThreadUsageLimited = typeof ThreadUsageLimited.Type;

export const ThreadLimitedFields = {
  limited: Schema.optional(ThreadUsageLimited),
} as const;

/**
 * The latest turn failed and no retry or later turn has replaced it, as a
 * thread's navigation row reports it. Carried only when true. An interrupted,
 * cancelled, completed or copied turn reports nothing. Absent from an older
 * host, whose rows then say nothing of a failure.
 */
export const ThreadTurnFailedFields = {
  latestTurnFailed: Schema.optional(Schema.Literal(true)),
} as const;

/** What settled a thread: a person, an agent's organize action, or a host rule. */
export const ThreadSettledBy = Schema.Literals([
  "person",
  "agent",
  "marked-done",
  "finished-report",
  "quiet-automation",
  "pull-request-merged",
  "pull-request-closed",
  "inactivity",
]);
export type ThreadSettledBy = typeof ThreadSettledBy.Type;

/**
 * The two resting states a text, folder or checkout thread can carry beside
 * archive. Both are optional so a journal written before they existed
 * replays as "in play"; absent means the same.
 *
 * `completedAt` is when the person put the thread away: in the
 * Put away shelf, still readable, not archived. `snooze` is the thread's
 * current snooze, if any; absent means the thread is awake.
 */
export const ThreadRestFields = {
  completedAt: Schema.optional(UtcTimestamp),
  snooze: Schema.optional(ThreadSnooze),
  /**
   * The person's choice that the host never settles this thread on its own.
   * Absent means the rules decide. It is a standing choice, not a resting
   * state, so Un-settle and wake leave it. A person's Settle still works.
   */
  autoSettle: Schema.optional(Schema.Literal("never")),
  /**
   * Why the thread is settled, set with `completedAt` and cleared with it.
   * Absent on a thread settled before the cause was recorded.
   */
  settledBy: Schema.optional(ThreadSettledBy),
  /**
   * When the person last brought the thread back (Un-settle or wake), so the
   * inactivity rule counts its window from then and does not settle it again
   * at once. Only those two set it; renames, pins and snoozes leave it.
   */
  unsettledAt: Schema.optional(UtcTimestamp),
} as const;

/**
 * What a pin, a rename or a snooze leaves beside the `updatedAt` it stamps:
 * `at` is that stamp and `activityAt` is when the thread last moved before it.
 */
export const ThreadQuietUpdate = Schema.Struct({
  at: UtcTimestamp,
  activityAt: UtcTimestamp,
});
export type ThreadQuietUpdate = typeof ThreadQuietUpdate.Type;

/**
 * Lists order and age a thread by `updatedAt`, which every row command
 * stamps, so a thread a person only pinned, renamed or snoozed would read
 * "now" and jump to the top. Those three are not activity: a reader takes
 * `quietUpdate.activityAt` while `quietUpdate.at` still equals `updatedAt`,
 * and `updatedAt` otherwise. The stamp itself stays, because retention counts
 * from it, and any later command voids the record by stamping a new time, so
 * nothing clears it. Absent from an older host.
 */
export const ThreadActivityFields = {
  quietUpdate: Schema.optional(ThreadQuietUpdate),
  /**
   * What a Settle leaves beside the `updatedAt` it stamps, in the same shape:
   * `at` is that stamp and `activityAt` when the thread last moved before it.
   * A Settle is activity, so lists read the stamp; this is what a reopen that
   * undoes the Settle puts back (`undoesSettle`), while the thread is still
   * settled at `at` and `updatedAt` still equals it. Set with `completedAt`
   * and dropped with it. Absent from an older host and on a thread settled
   * before; a client sends `undoesSettle` only for a thread that carries it.
   */
  settledFrom: Schema.optional(ThreadQuietUpdate),
} as const;

/**
 * What a reopen command may say about itself. `undoesSettle` marks it as the
 * Undo of the Settle just made: the host then leaves the thread's place and
 * age as they were before that Settle, if nothing has changed the thread
 * since, and stamps `updatedAt` with a `quietUpdate` beside it. Absent, the
 * reopen is the person's return and counts as activity. A host that predates
 * the field refuses it, so a client sends it only for a thread whose record
 * carries `settledFrom`, which such a host never writes.
 */
export const ThreadReopenFields = {
  undoesSettle: Schema.optional(Schema.Literal(true)),
} as const;
