/**
 * Pure policy for a thread's two resting states.
 *
 * A **completed** thread (shown as Put away) is one the person put away: it leaves the active list
 * for the Put away shelf, stays readable, and is archived by the host only
 * after the window Settings names. A **snoozed** thread is hidden until a wake
 * time; it stays active in every other way, so a running turn keeps running.
 * Nothing here reads a clock or storage — every caller passes `now`.
 */

export interface ThreadSnoozeLike {
  readonly until: string;
  readonly at: string;
  /** A provider turn was running when the snooze was set. */
  readonly duringTurn?: boolean | undefined;
  /** Who parked the thread; the limit-recovery surface names itself. */
  readonly origin?: string | undefined;
}

export interface ThreadRestLike {
  readonly completedAt?: string | undefined;
  readonly settledBy?: string | undefined;
  /** What the Settle recorded for its Undo; see {@link threadSettledFrom}. */
  readonly settledFrom?: { readonly at: string; readonly activityAt: string } | undefined;
  readonly snooze?: ThreadSnoozeLike | undefined;
}

/** What the host currently knows about the thread's live work. */
export interface ThreadRestSignals {
  readonly executing: boolean;
  readonly awaitingInput: boolean;
}

export type ThreadShelf = "active" | "snoozed" | "completed";

/**
 * The lifecycle values the three modes use. Code keeps two legacy values
 * ("waiting", "interrupted") beside active; Chat and Work pass through
 * deletion. Only an active thread can rest, and only an archived or deleted
 * one is closed to the person.
 */
export type RestingThreadLifecycle =
  | "active"
  | "archived"
  | "waiting"
  | "interrupted"
  | "deleting"
  | "deleted";

function lifecycleIsClosed(lifecycle: RestingThreadLifecycle): boolean {
  return lifecycle === "archived" || lifecycle === "deleting" || lifecycle === "deleted";
}

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;

// Existing journals and paired clients require a four-digit UTC timestamp.
// Reserve its last instant for a person's snooze without a timer.
export const INDEFINITE_SNOOZE_UNTIL = "9999-12-31T23:59:59.999Z";

function parseInstant(value: string): number | undefined {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/** The wake time has passed. A wake time that cannot be parsed never hides a thread. */
export function snoozeElapsed(snooze: ThreadSnoozeLike, now: string): boolean {
  if (snooze.until === INDEFINITE_SNOOZE_UNTIL && snooze.origin !== "usage-limit") return false;
  const until = parseInstant(snooze.until);
  const nowMs = parseInstant(now);
  if (until === undefined || nowMs === undefined) return true;
  return until <= nowMs;
}

/**
 * Something happened that outranks the snooze: the agent is blocked on the
 * person, or the turn that was running when the thread was snoozed has ended.
 * A thread snoozed while idle stays asleep until its wake time.
 */
export function snoozeRaisedHand(snooze: ThreadSnoozeLike, signals: ThreadRestSignals): boolean {
  if (signals.awaitingInput) return true;
  return snooze.duringTurn === true && !signals.executing;
}

/**
 * Where the sidebar files the thread right now. A snooze that is still holding
 * outranks completion; once it ends, the thread is what it was underneath.
 */
export function threadShelf(
  thread: ThreadRestLike,
  input: ThreadRestSignals & { readonly now: string },
): ThreadShelf {
  if (
    thread.snooze !== undefined &&
    !snoozeElapsed(thread.snooze, input.now) &&
    !snoozeRaisedHand(thread.snooze, input)
  ) {
    return "snoozed";
  }
  return thread.completedAt === undefined ? "active" : "completed";
}

/**
 * The snooze ended — by its timer or by a raised hand — but the record still
 * carries it. The row reappears where it was, so this is what lets it say so
 * until the person opens the thread.
 */
export function threadWoke(
  thread: ThreadRestLike,
  input: ThreadRestSignals & { readonly now: string },
): boolean {
  if (thread.snooze === undefined) return false;
  return snoozeElapsed(thread.snooze, input.now) || snoozeRaisedHand(thread.snooze, input);
}

/**
 * Work a thread started that is not done: a side task whose thread works,
 * needs the person, or still owes its report here, or a child run still going.
 */
export interface ThreadUnfinishedWork {
  readonly kind: "side-task-working" | "side-task-attention" | "side-task-report" | "child-run";
  /** The side task's title, or the child run's task. */
  readonly title: string;
}

export type CompleteThreadDecision =
  | { readonly status: "ok" }
  | { readonly status: "refused"; readonly reason: "archived" | "executing" | "awaiting-input" }
  | {
      readonly status: "refused";
      readonly reason: "unfinished-work";
      readonly work: ThreadUnfinishedWork;
    };

/**
 * Completing hides the thread, so it is refused while work is in flight: a
 * running turn would finish out of sight, a pending approval or question
 * would never be answered, and a side task's report would bring the thread
 * back. Unfinished work is named before the thread's own turn, because a Work
 * thread with a running child reads as executing too.
 */
export function decideCompleteThread(
  input: ThreadRestSignals & {
    readonly lifecycle: RestingThreadLifecycle;
    readonly unfinishedWork?: ThreadUnfinishedWork | undefined;
  },
): CompleteThreadDecision {
  if (lifecycleIsClosed(input.lifecycle)) return { status: "refused", reason: "archived" };
  if (input.unfinishedWork !== undefined) {
    return { status: "refused", reason: "unfinished-work", work: input.unfinishedWork };
  }
  if (input.executing) return { status: "refused", reason: "executing" };
  if (input.awaitingInput) return { status: "refused", reason: "awaiting-input" };
  return { status: "ok" };
}

const UNFINISHED_TITLE_LENGTH = 80;

/** The sentence a refused Settle shows, naming the work that is not done. */
export function unfinishedWorkRefusal(work: ThreadUnfinishedWork): string {
  const line = work.title.replace(/\s+/g, " ").trim();
  const title =
    line.length <= UNFINISHED_TITLE_LENGTH
      ? line
      : `${line.slice(0, UNFINISHED_TITLE_LENGTH - 1).trimEnd()}…`;
  switch (work.kind) {
    case "side-task-working":
      return `The side task “${title}” is still working. Settle this thread once it is done.`;
    case "side-task-attention":
      return `The side task “${title}” needs you. Answer it before settling this thread.`;
    case "side-task-report":
      return `The side task “${title}” has a report on its way here. Settle this thread once it arrives.`;
    case "child-run":
      return `The child run “${title}” is still running. Settle this thread once it is done.`;
  }
}

/** A thread's latest follow-up suggestions, as far as settling it asks. */
export interface ThreadFollowUpOffer {
  readonly followUps: { readonly suggestions: ReadonlyArray<{ readonly id: string }> };
  /** Suggestions started as a thread of their own; one used in this thread is still open. */
  readonly activatedFollowUpIds: ReadonlyArray<string>;
  /** Individual suggestions the person skipped in this set. */
  readonly dismissedFollowUpIds?: ReadonlyArray<string> | undefined;
  /** The person dismissed the whole set. */
  readonly dismissed?: boolean | undefined;
}

/**
 * Whether the host leaves a thread unsettled for its follow-up suggestions:
 * while one of the latest set is neither started as a thread of its own nor
 * dismissed, settling by itself would hide a next step the person has not
 * looked at, or one they are about to send here. A person's own
 * Settle or Mark done never asks this.
 */
export function holdsHostSettle(offer: ThreadFollowUpOffer | undefined): boolean {
  if (offer === undefined || offer.dismissed === true) return false;
  const taken = new Set([
    ...offer.activatedFollowUpIds.map(String),
    ...(offer.dismissedFollowUpIds ?? []).map(String),
  ]);
  return offer.followUps.suggestions.some((suggestion) => !taken.has(String(suggestion.id)));
}

/**
 * Whether a finished report filed in an earlier turn may still settle its
 * thread: that turn is still the latest one and completed, and the thread has
 * not been settled since the report, which would mean a person brought it back.
 */
export function finishedReportStillStands(input: {
  readonly reportTurnId: string;
  readonly latestTurn: { readonly turnId: string; readonly completed: boolean } | undefined;
  readonly settledSinceReport: boolean;
}): boolean {
  return (
    input.latestTurn?.turnId === input.reportTurnId &&
    input.latestTurn.completed &&
    !input.settledSinceReport
  );
}

/**
 * What a thread's rest becomes when it takes a side task's report. The thread
 * is no longer settled, because work of its own was not done; a snooze is the
 * person's choice of when to look, so the report's turn runs under it. One set
 * during a turn has ended with that turn and goes: kept, the report's own turn
 * would read as the one it waits for and hide the thread again.
 */
export function restAfterReport<T extends ThreadRestLike>(
  thread: T,
): Omit<T, "completedAt" | "settledBy" | "settledFrom" | "snooze"> & Pick<Partial<T>, "snooze"> {
  const {
    completedAt: _completedAt,
    settledBy: _settledBy,
    settledFrom: _settledFrom,
    snooze,
    ...rest
  } = thread;
  return snooze === undefined || snooze.duringTurn === true ? rest : { ...rest, snooze };
}

/**
 * What a thread's rest becomes when a side task's report started a turn that
 * failed: the person's snooze ends, so the failure is not hidden under it. A
 * usage-limit snooze is the limit's own and stays until its reset.
 */
export function restAfterReportFailure<T extends ThreadRestLike>(thread: T): T | Omit<T, "snooze"> {
  if (thread.snooze === undefined || thread.snooze.origin === "usage-limit") return thread;
  const { snooze: _snooze, ...rest } = thread;
  return rest;
}

export type SnoozeThreadDecision =
  | { readonly status: "ok" }
  | {
      readonly status: "refused";
      readonly reason: "archived" | "awaiting-input" | "wake-time-not-in-future";
    };

/**
 * A running thread may be snoozed — the snooze only affects visibility — but
 * one waiting on the person may not, because hiding the request defeats it.
 * A wake time that is not in the future would create a thread that is asleep
 * and awake at once.
 */
export function decideSnoozeThread(input: {
  readonly lifecycle: RestingThreadLifecycle;
  readonly awaitingInput: boolean;
  readonly until: string;
  readonly now: string;
}): SnoozeThreadDecision {
  if (lifecycleIsClosed(input.lifecycle)) return { status: "refused", reason: "archived" };
  if (input.awaitingInput) return { status: "refused", reason: "awaiting-input" };
  const until = parseInstant(input.until);
  const now = parseInstant(input.now);
  if (until === undefined || now === undefined || until <= now) {
    return { status: "refused", reason: "wake-time-not-in-future" };
  }
  return { status: "ok" };
}

/**
 * Whether the host should archive a completed thread now. `afterDays` of
 * `null` means the person turned the timer off. Only an active, completed
 * thread whose completion is at least that old is due; an unparseable
 * completion time is never due, so bad data cannot archive anything.
 */
export function completedThreadArchiveDue(input: {
  readonly lifecycle: RestingThreadLifecycle;
  readonly completedAt: string | undefined;
  readonly afterDays: number | null;
  readonly now: string;
}): boolean {
  if (input.afterDays === null || input.lifecycle !== "active") return false;
  if (input.completedAt === undefined) return false;
  const completedAt = parseInstant(input.completedAt);
  const now = parseInstant(input.now);
  if (completedAt === undefined || now === undefined) return false;
  return completedAt + input.afterDays * MS_PER_DAY <= now;
}

/**
 * Which events settle a thread on their own. Each default is one constant so
 * the product can change it without touching a caller. A store saved before
 * the rules existed keeps the three that always settled; the two pull-request
 * rules that add behavior start off.
 */
export const DEFAULT_SETTLE_WHEN_MARKED_DONE = true;
export const DEFAULT_SETTLE_WHEN_FINISHED_REPORT = true;
export const DEFAULT_SETTLE_WHEN_PULL_REQUEST_MERGES = true;
export const DEFAULT_SETTLE_WHEN_PULL_REQUEST_CLOSES_UNMERGED = false;
export const DEFAULT_KEEP_WITH_OPEN_PULL_REQUEST = false;

export interface EffectiveThreadSettleRules {
  readonly markedDone: boolean;
  readonly finishedReport: boolean;
  readonly merge: boolean;
  readonly closed: boolean;
  /** A hold on the automatic settles that ignore the person's own act. */
  readonly keepOpen: boolean;
}

/**
 * The rules the host applies. The main switch off turns every rule off, so a
 * person who turned automatic settling off before the rules existed keeps
 * settling nothing; a rule the person never set takes its default.
 */
export function effectiveThreadSettleRules(settings: {
  readonly putAwayThreadsWhenDone: boolean;
  readonly threadSettleRules?:
    | {
        readonly whenMarkedDone?: boolean | undefined;
        readonly whenFinishedReport?: boolean | undefined;
        readonly whenPullRequestMerges?: boolean | undefined;
        readonly whenPullRequestClosesUnmerged?: boolean | undefined;
        readonly keepWithOpenPullRequest?: boolean | undefined;
      }
    | undefined;
}): EffectiveThreadSettleRules {
  if (!settings.putAwayThreadsWhenDone) {
    return {
      markedDone: false,
      finishedReport: false,
      merge: false,
      closed: false,
      keepOpen: false,
    };
  }
  const rules = settings.threadSettleRules;
  return {
    markedDone: rules?.whenMarkedDone ?? DEFAULT_SETTLE_WHEN_MARKED_DONE,
    finishedReport: rules?.whenFinishedReport ?? DEFAULT_SETTLE_WHEN_FINISHED_REPORT,
    merge: rules?.whenPullRequestMerges ?? DEFAULT_SETTLE_WHEN_PULL_REQUEST_MERGES,
    closed:
      rules?.whenPullRequestClosesUnmerged ?? DEFAULT_SETTLE_WHEN_PULL_REQUEST_CLOSES_UNMERGED,
    keepOpen: rules?.keepWithOpenPullRequest ?? DEFAULT_KEEP_WITH_OPEN_PULL_REQUEST,
  };
}

/**
 * Days without activity before a new store settles a thread (maintainer
 * decision, 2026-12-13). A store saved before the rule has no such field and
 * stays off; the host records that choice once at start-up for an existing
 * store that never saved settings.
 */
export const DEFAULT_SETTLE_AFTER_INACTIVE_DAYS = 7;

/**
 * The inactivity window the host applies, or null when it settles nothing for
 * being quiet. The main switch off turns it off with the other rules. Settings
 * never saved read as the new-store default; the host records the choice for a
 * store that already holds threads at start-up, so the field is the only
 * thing consulted afterwards.
 */
export function effectiveInactiveSettleDays(
  settings:
    | {
        readonly putAwayThreadsWhenDone: boolean;
        readonly threadSettleRules?:
          | { readonly afterInactiveDays?: number | undefined }
          | undefined;
      }
    | undefined,
): number | null {
  if (settings === undefined) return DEFAULT_SETTLE_AFTER_INACTIVE_DAYS;
  if (!settings.putAwayThreadsWhenDone) return null;
  return settings.threadSettleRules?.afterInactiveDays ?? null;
}

/**
 * Whether the host should settle a quiet thread now. Activity is a turn or a
 * message the caller found, never the record's `updatedAt`: renames, pins,
 * snoozes, pull-request link changes and follow-up dismissals all move that
 * and would hold a thread open indefinitely. The person's own return
 * (`unsettledAt`) restarts the window. A time that cannot be read is never
 * due, so bad data cannot settle anything.
 */
export function inactiveSettleDue(input: {
  readonly lifecycle: RestingThreadLifecycle;
  readonly completedAt: string | undefined;
  readonly snooze: ThreadSnoozeLike | undefined;
  readonly pinned: boolean;
  readonly autoSettle: "never" | undefined;
  readonly lastActivityAt: string | undefined;
  readonly unsettledAt: string | undefined;
  readonly afterDays: number | null;
  readonly now: string;
}): boolean {
  if (input.afterDays === null || input.lifecycle !== "active") return false;
  if (input.completedAt !== undefined || input.snooze !== undefined) return false;
  if (input.pinned || input.autoSettle === "never") return false;
  const activity =
    input.lastActivityAt === undefined ? undefined : parseInstant(input.lastActivityAt);
  if (activity === undefined) return false;
  const returned = input.unsettledAt === undefined ? undefined : parseInstant(input.unsettledAt);
  const now = parseInstant(input.now);
  if (now === undefined) return false;
  return Math.max(activity, returned ?? activity) + input.afterDays * MS_PER_DAY <= now;
}

/** A thread the person can pin to the sidebar; absent and `false` mean the same. */
export interface ThreadPinLike {
  readonly pinned?: boolean | undefined;
}

/**
 * The thread as a settle leaves it. Settling drops the pin, whoever settles;
 * the field goes rather than turning `false`, so a thread that was never
 * pinned and one that lost its pin are the same record.
 */
export function withoutThreadPin<T extends ThreadPinLike>(thread: T): Omit<T, "pinned"> {
  const { pinned: _pinned, ...rest } = thread;
  return rest;
}

/**
 * The thread as a pin command leaves it: pinned, or with the field dropped. A
 * pin has no refusal of its own, so there is nothing to decide here beyond the
 * record; who may send the command is the host's ordinary thread authority.
 */
export function withThreadPin<T extends ThreadPinLike>(
  thread: T,
  pinned: boolean,
): Omit<T, "pinned"> & { readonly pinned?: true } {
  const unpinned = withoutThreadPin(thread);
  return pinned ? { ...unpinned, pinned: true } : unpinned;
}

/**
 * When the thread last moved for real: its update time, unless a pin, a
 * rename or a snooze wrote that. Lists order and age a row by this, so those
 * three leave it where it was. Their record holds only while it names the
 * current update time; any later command stamps a new one and it lapses.
 *
 * A Code or Work thread's turns are journaled beside the thread, so its record
 * stands still through them. The host reports its last turn apart
 * (`lastTurnAt`), and a reader that holds it passes it here: the later of the
 * two is when the thread last moved. The host's stamps are canonical UTC,
 * which orders as text.
 */
export function threadActivityTime<T extends string>(thread: {
  readonly updatedAt: T;
  readonly quietUpdate?: { readonly at: string; readonly activityAt: T } | undefined;
  readonly lastTurnAt?: T | undefined;
}): T {
  const quiet = thread.quietUpdate;
  const own =
    quiet === undefined || quiet.at !== thread.updatedAt ? thread.updatedAt : quiet.activityAt;
  const turn = thread.lastTurnAt;
  return turn !== undefined && turn > own ? turn : own;
}

/**
 * A read's last-turn times by thread id, for {@link threadActivityTime}. A
 * Code read lists them on its activity rows and a Work read on its runtime
 * rows, beside the thread's record; a thread that never ran a turn, and every
 * thread of an older host, has none.
 */
export function lastTurnTimes<T extends string>(
  entries: ReadonlyArray<{
    readonly threadId: string;
    readonly lastTurnAt?: T | undefined;
  }>,
): ReadonlyMap<string, T> {
  const times = new Map<string, T>();
  for (const entry of entries) {
    if (entry.lastTurnAt !== undefined) times.set(String(entry.threadId), entry.lastTurnAt);
  }
  return times;
}

/**
 * What a Settle keeps beside the update time it stamps: `at` is that stamp and
 * `activityAt` the thread's activity time just before it. The Settle itself is
 * activity, so lists read the stamp; this is only what an Undo of that Settle
 * may put back.
 */
export function threadSettledFrom<T extends string>(
  thread: {
    readonly updatedAt: T;
    readonly quietUpdate?: { readonly at: string; readonly activityAt: T } | undefined;
  },
  at: T,
): { readonly at: T; readonly activityAt: T } {
  return { at, activityAt: threadActivityTime(thread) };
}

/**
 * Whether a client's Undo of a Settle may say so in its reopen. Only a host
 * that understands the mark records `settledFrom` with a Settle, and a host
 * that predates it refuses a command that carries a field it does not know, so
 * a client marks the reopen only when the thread it holds carries the record.
 * Without the record the mark could put nothing back anyway: the reopen is
 * then the plain one and counts as activity.
 */
export function reopenMayMarkSettleUndo(thread: {
  readonly settledFrom?: { readonly at: string; readonly activityAt: string } | undefined;
}): boolean {
  return thread.settledFrom !== undefined;
}

/**
 * The activity time a reopen puts back, or `undefined` when the reopen is
 * activity of its own (maintainer decision, 2026-12-21). Only a reopen that
 * says it undoes a Settle restores the time, and only while that Settle is the
 * last thing that changed the thread: it is still settled at the update time
 * the Settle recorded. Every message and turn on a settled thread changes that
 * record (a person's or an agent's turn and an admitted report bring the
 * thread back; a usage-limit resume and Chat's limit recovery stamp it), and
 * so does every other command. What the host records beside a turn without
 * touching the thread (a terminal closing, usage arriving, a session ending, a
 * review read) is not activity and leaves the Undo free. A deliberate
 * Un-settle, a reopen from a client that predates the marker, and an Undo
 * after anything changed the thread all count as activity.
 */
export function settleUndoActivityTime<T extends string>(
  thread: {
    readonly updatedAt: string;
    readonly completedAt?: string | undefined;
    readonly settledFrom?: { readonly at: string; readonly activityAt: T } | undefined;
  },
  input: { readonly undoesSettle: boolean },
): T | undefined {
  const settle = thread.settledFrom;
  if (!input.undoesSettle || settle === undefined) return undefined;
  if (thread.completedAt !== settle.at || thread.updatedAt !== settle.at) return undefined;
  return settle.activityAt;
}

/** What settled a thread, as the settled notice and the phone row say it. */
export type ThreadSettledByLike =
  | "person"
  | "agent"
  | "marked-done"
  | "finished-report"
  | "pull-request-merged"
  | "pull-request-closed"
  | "inactivity";

/**
 * The cause a settled thread names after its age ("Settled 2h ago · its pull
 * request merged"). A person's own Settle names nothing: they know, and an
 * older settle that recorded no cause reads the same.
 */
export function settledCauseText(settledBy: ThreadSettledByLike | undefined): string | undefined {
  switch (settledBy) {
    case undefined:
    case "person":
      return undefined;
    case "agent":
      return "an agent settled it";
    case "marked-done":
      return "you marked it Done";
    case "finished-report":
      return "its agent reported it finished";
    case "pull-request-merged":
      return "its pull request merged";
    case "pull-request-closed":
      return "its pull request closed without merging";
    case "inactivity":
      return "it had no recent activity";
  }
}

export type SnoozePresetId = "hour" | "three-hours" | "evening" | "tomorrow" | "next-week";

export interface SnoozePreset {
  readonly id: SnoozePresetId;
  readonly label: string;
  /** The time column beside the label: "Tomorrow" pairs with "9:00 AM". */
  readonly whenLabel: string;
  /** ISO wake time. */
  readonly until: string;
}

const EVENING_HOUR = 18;
const MORNING_HOUR = 9;

export function snoozeClockOptions(hour12?: boolean): Intl.DateTimeFormatOptions {
  const shortHour =
    hour12 ?? new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12;
  return {
    hour: shortHour ? "numeric" : "2-digit",
    minute: "2-digit",
    ...(hour12 === undefined ? {} : { hour12 }),
  };
}

function atHour(base: Date, hour: number): Date {
  const next = new Date(base);
  next.setHours(hour, 0, 0, 0);
  return next;
}

// Calendar days rather than 24-hour spans: a fixed millisecond offset lands on
// the wrong local day across a daylight-saving change.
function addDays(base: Date, days: number): Date {
  const next = new Date(base);
  next.setDate(next.getDate() + days);
  return next;
}

/**
 * The wake times a snooze menu offers, in the person's local calendar.
 * "This evening" appears only while it is more than an hour away; "Next week"
 * is dropped when it would be the same morning as "Tomorrow".
 */
export function resolveSnoozePresets(now: Date, hour12?: boolean): ReadonlyArray<SnoozePreset> {
  const timeOfDayLabel = new Intl.DateTimeFormat(undefined, snoozeClockOptions(hour12)).format;
  function relativeWakeLabel(wake: Date): string {
    const time = timeOfDayLabel(wake);
    return wake.toDateString() === now.toDateString()
      ? time
      : `${wake.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  }
  const inAnHour = new Date(now.getTime() + MS_PER_HOUR);
  const inThreeHours = new Date(now.getTime() + 3 * MS_PER_HOUR);
  const presets: SnoozePreset[] = [
    {
      id: "hour",
      label: "In 1 hour",
      whenLabel: relativeWakeLabel(inAnHour),
      until: inAnHour.toISOString(),
    },
    {
      id: "three-hours",
      label: "In 3 hours",
      whenLabel: relativeWakeLabel(inThreeHours),
      until: inThreeHours.toISOString(),
    },
  ];
  const evening = atHour(now, EVENING_HOUR);
  if (evening.getTime() - now.getTime() > MS_PER_HOUR) {
    presets.push({
      id: "evening",
      label: "This evening",
      whenLabel: timeOfDayLabel(evening),
      until: evening.toISOString(),
    });
  }
  const tomorrow = atHour(addDays(now, 1), MORNING_HOUR);
  presets.push({
    id: "tomorrow",
    label: "Tomorrow",
    whenLabel: timeOfDayLabel(tomorrow),
    until: tomorrow.toISOString(),
  });
  const daysUntilMonday = (1 - now.getDay() + 7) % 7 || 7;
  const nextWeek = atHour(addDays(now, daysUntilMonday), MORNING_HOUR);
  if (nextWeek.getTime() !== tomorrow.getTime()) {
    presets.push({
      id: "next-week",
      label: "Next week",
      whenLabel: `${nextWeek.toLocaleDateString(undefined, { weekday: "short" })} ${timeOfDayLabel(nextWeek)}`,
      until: nextWeek.toISOString(),
    });
  }
  return presets.sort((a, b) => Date.parse(a.until) - Date.parse(b.until));
}

/**
 * The thread menu adds a choice without a timer. Fold a duplicate evening
 * here only: a deferred request or a native menu resolving an earlier press
 * by id still needs "evening" at 15:00, even seconds into the minute.
 */
export function threadSnoozeChoices(now: Date, hour12?: boolean) {
  const presets = resolveSnoozePresets(now, hour12);
  const minute = (preset: SnoozePreset) => Math.floor(Date.parse(preset.until) / MS_PER_MINUTE);
  return [
    ...presets.filter(
      (preset) =>
        preset.id !== "evening" ||
        !presets.some((other) => other.id !== "evening" && minute(other) === minute(preset)),
    ),
    {
      id: "indefinite",
      label: "Indefinitely",
      whenLabel: undefined,
      until: INDEFINITE_SNOOZE_UNTIL,
    },
  ] as const;
}

/**
 * How long until the thread wakes, in the coarsest unit that still reads as
 * true: "45m", "3h", "2d". Minutes round up so a hidden thread never reads
 * "0m"; hours and days round to the nearest, so a snooze set for an hour
 * reads "1h" rather than "2h" a minute later. A wake time that already
 * passed reads "now".
 */
export function snoozeWakeLabel(until: string, now: string): string {
  const untilMs = parseInstant(until);
  const nowMs = parseInstant(now);
  if (untilMs === undefined || nowMs === undefined) return "now";
  const remaining = untilMs - nowMs;
  if (remaining <= 0) return "now";
  if (remaining < MS_PER_HOUR) return `${Math.max(1, Math.ceil(remaining / MS_PER_MINUTE))}m`;
  const hours = Math.max(1, Math.round(remaining / MS_PER_HOUR));
  if (hours < 24) return `${hours}h`;
  return `${Math.max(1, Math.round(remaining / MS_PER_DAY))}d`;
}

/** Only a fresh, identified request can end the person's check snooze. */
export function codeCheckOutcome(
  wait: { readonly requestId: string; readonly headSha: string },
  observed: {
    readonly requestId: string | undefined;
    readonly headSha: string;
    readonly state: "open" | "closed" | "merged";
    readonly checks?: "pending" | "passed" | "failed" | undefined;
  },
) {
  if (!observed.requestId) return;
  if (wait.requestId !== observed.requestId) return "link-lost";
  if (observed.state !== "open") return "closed";
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(observed.headSha)) return;
  if (wait.headSha !== observed.headSha) return "head-changed";
  return observed.checks === "pending" ? undefined : observed.checks;
}
