import type { MobileInboxRow } from "@octant/client-runtime";
import { needsInboxAttention, rowsToReview } from "./inboxWorkPresentation";
import { activeThreadState } from "./threadRowState";
import { t } from "../language/translate";

export type MobileInboxFilter = "all" | "urgent" | "decide" | "stuck" | "finished" | "failed";

/** The desktop Inbox's filters and words, over what the host says waits. */
export const MOBILE_INBOX_FILTERS: ReadonlyArray<{
  readonly id: MobileInboxFilter;
  readonly label: string;
  readonly empty: string;
}> = [
  {
    id: "all",
    label: t("All"),
    empty: t("Threads that need an answer, an approval or a look show up here."),
  },
  { id: "urgent", label: t("Urgent"), empty: t("Nothing urgent.") },
  { id: "decide", label: t("Decide"), empty: t("No decisions waiting.") },
  { id: "stuck", label: t("Stuck"), empty: t("Nothing stuck.") },
  { id: "finished", label: t("Finished"), empty: t("No finished turns waiting.") },
  { id: "failed", label: t("Failed"), empty: t("No failed turns.") },
];

/** Stuck is every wait that is not a decision, as on the desktop. */
function matches(
  row: MobileInboxRow,
  filter: Exclude<MobileInboxFilter, "finished" | "failed">,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "urgent":
      return row.waitingAsk?.urgent === true;
    case "decide":
      return row.waitingAsk?.decision === true;
    case "stuck":
      return row.waitingAsk?.decision !== true;
  }
}

export function rowsForInboxFilter(
  rows: ReadonlyArray<MobileInboxRow>,
  filter: MobileInboxFilter,
  now: Date = new Date(),
): ReadonlyArray<MobileInboxRow> {
  // A finished turn waits on nothing, so it lists here alone and not under All.
  if (filter === "finished") return rowsToReview(rows, now);
  // A failed turn is the host's fact, kept until a later turn replaces it. A
  // row that reads something above Failed (Working, Limited, a wait) lists there.
  if (filter === "failed") return rows.filter((row) => activeThreadState(row, now) === "failed");
  return rows.filter(
    (row) => needsInboxAttention(activeThreadState(row, now)) && matches(row, filter),
  );
}

export function inboxFilterCounts(
  rows: ReadonlyArray<MobileInboxRow>,
  now: Date = new Date(),
): Readonly<Record<MobileInboxFilter, number>> {
  // Resolve a row only once for the entire strip of filter counts.
  const counts = { all: 0, urgent: 0, decide: 0, stuck: 0, finished: 0, failed: 0 };
  for (const row of rows) {
    const state = activeThreadState(row, now);
    if (state === "finished" || state === "failed") counts[state] += 1;
    else if (needsInboxAttention(state)) {
      counts.all += 1;
      if (matches(row, "urgent")) counts.urgent += 1;
      if (matches(row, "decide")) counts.decide += 1;
      else counts.stuck += 1;
    }
  }
  return counts;
}

/**
 * The filters worth a word: those that hold something, and the chosen one. None
 * at all where each would only show the same threads again: with one approval
 * waiting, All, Urgent, Decide, Stuck, Finished and Failed stood over one row.
 */
export function offeredInboxFilters(
  counts: Readonly<Record<MobileInboxFilter, number>>,
  chosen: MobileInboxFilter,
): ReadonlyArray<MobileInboxFilter> {
  const offered = MOBILE_INBOX_FILTERS.map((option) => option.id).filter(
    (id) => id === "all" || id === chosen || counts[id] > 0,
  );
  // Finished and Failed threads are not among All's, so their word always leads somewhere.
  const leadsElsewhere = offered.some(
    (id) => id === "finished" || id === "failed" || counts[id] !== counts.all,
  );
  return chosen === "all" && !leadsElsewhere ? [] : offered;
}

const WAITING_RANK = { approval: 0, question: 1, failed: 2, finished: 3 } as const;

function waitingRank(row: MobileInboxRow, now: Date): number | undefined {
  switch (activeThreadState(row, now)) {
    case "input":
      return WAITING_RANK.question;
    case "asking":
      return row.waitingAsk !== undefined || row.live === "needs-input"
        ? WAITING_RANK.approval
        : undefined;
    case "failed":
      return WAITING_RANK.failed;
    case "finished":
      return WAITING_RANK.finished;
    default:
      return undefined;
  }
}

type ThreadPlace = Pick<MobileInboxRow, "hostId" | "mode" | "threadId">;

const isPlace = (row: MobileInboxRow, place: ThreadPlace) =>
  String(row.hostId) === String(place.hostId) &&
  row.mode === place.mode &&
  String(row.threadId) === String(place.threadId);

/**
 * The thread after `current` among those waiting on the person, in the
 * desktop's order: approvals, then questions, then failed turns, then finished
 * turns not yet opened, each in list order, wrapping at the end (maintainer
 * decision, 2026-12-13: a failed turn is visited after questions). Reads only the rows already held; a computer the phone cannot reach
 * is skipped, since opening its thread could not load.
 */
export function nextThreadNeedingYou(
  rows: ReadonlyArray<MobileInboxRow>,
  current: ThreadPlace | undefined,
  options: {
    readonly now?: Date;
    readonly reachable?: (hostId: string) => boolean;
    /** A thread already in sight with this one, never the next to go to. */
    readonly except?: ThreadPlace | undefined;
  } = {},
): MobileInboxRow | undefined {
  const now = options.now ?? new Date();
  const { except } = options;
  const ranked = rows.flatMap((row) => {
    if (except !== undefined && isPlace(row, except)) return [];
    const rank = waitingRank(row, now);
    return rank === undefined || options.reachable?.(row.hostId) === false ? [] : [{ row, rank }];
  });
  // `ranked` is already a copy; the newer non-mutating sort is missing on Hermes.
  const waiting = ranked.sort((left, right) => left.rank - right.rank).map((entry) => entry.row);
  if (waiting.length === 0) return undefined;
  const at = current === undefined ? -1 : waiting.findIndex((row) => isPlace(row, current));
  const next = waiting[(at + 1) % waiting.length];
  // The open thread alone is waiting: there is no other one to go to.
  return next !== undefined && at !== -1 && waiting.length === 1 ? undefined : next;
}
