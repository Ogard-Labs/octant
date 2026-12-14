import type { MobileInboxRow } from "@octant/client-runtime";
import { rowsToReview } from "./inboxWorkPresentation";
import { sectionForAgentRow } from "./agentsListPresentation";
import { mobileThreadShelf } from "./threadArrangement";
import { threadRowState } from "./threadRowState";

export type MobileInboxFilter = "all" | "urgent" | "decide" | "stuck" | "finished" | "failed";

/** The desktop Inbox's filters and words, over what the host says waits. */
export const MOBILE_INBOX_FILTERS: ReadonlyArray<{
  readonly id: MobileInboxFilter;
  readonly label: string;
  readonly empty: string;
}> = [
  {
    id: "all",
    label: "All",
    empty: "Threads that need an answer, an approval or a look show up here.",
  },
  { id: "urgent", label: "Urgent", empty: "Nothing urgent." },
  { id: "decide", label: "Decide", empty: "No decisions waiting." },
  { id: "stuck", label: "Stuck", empty: "Nothing stuck." },
  { id: "finished", label: "Finished", empty: "No finished turns waiting." },
  { id: "failed", label: "Failed", empty: "No failed turns." },
];

function waits(row: MobileInboxRow, now: Date): boolean {
  return mobileThreadShelf(row, now) === "active" && sectionForAgentRow(row) === "attention";
}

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
  if (filter === "failed")
    return rows.filter(
      (row) =>
        mobileThreadShelf(row, now) === "active" && threadRowState(row, now).kind === "failed",
    );
  return rows.filter((row) => waits(row, now) && matches(row, filter));
}

export function inboxFilterCounts(
  rows: ReadonlyArray<MobileInboxRow>,
  now: Date = new Date(),
): Readonly<Record<MobileInboxFilter, number>> {
  const count = (filter: MobileInboxFilter) => rowsForInboxFilter(rows, filter, now).length;
  return {
    all: count("all"),
    urgent: count("urgent"),
    decide: count("decide"),
    stuck: count("stuck"),
    finished: count("finished"),
    failed: count("failed"),
  };
}

const WAITING_RANK = { approval: 0, question: 1, failed: 2, finished: 3 } as const;

function waitingRank(row: MobileInboxRow, now: Date): number | undefined {
  if (mobileThreadShelf(row, now) !== "active") return undefined;
  if (row.waitingAsk?.question === true) return WAITING_RANK.question;
  if (row.waitingAsk !== undefined || row.live === "needs-input") return WAITING_RANK.approval;
  // The host's own fact, still shown: a row that reads something above Failed is not here.
  if (threadRowState(row, now).kind === "failed") return WAITING_RANK.failed;
  // A running thread is not finished, as in the desktop's To review.
  if (row.unread === true && row.live !== "working") return WAITING_RANK.finished;
  return undefined;
}

/**
 * The thread after `current` among those waiting on the person, in the
 * desktop's order: approvals, then questions, then failed turns, then finished
 * turns not yet opened, each in list order, wrapping at the end (maintainer
 * decision, 2026-12-13: a failed turn is visited after questions). Reads only the rows already held; a computer the phone cannot reach
 * is skipped, since opening its thread could not load.
 */
export function nextThreadNeedingYou(
  rows: ReadonlyArray<MobileInboxRow>,
  current: Pick<MobileInboxRow, "hostId" | "mode" | "threadId"> | undefined,
  options: { readonly now?: Date; readonly reachable?: (hostId: string) => boolean } = {},
): MobileInboxRow | undefined {
  const now = options.now ?? new Date();
  const ranked = rows.flatMap((row) => {
    const rank = waitingRank(row, now);
    return rank === undefined || options.reachable?.(row.hostId) === false ? [] : [{ row, rank }];
  });
  // `ranked` is already a copy; the newer non-mutating sort is missing on Hermes.
  const waiting = ranked.sort((left, right) => left.rank - right.rank).map((entry) => entry.row);
  if (waiting.length === 0) return undefined;
  const at =
    current === undefined
      ? -1
      : waiting.findIndex(
          (row) =>
            String(row.hostId) === String(current.hostId) &&
            row.mode === current.mode &&
            String(row.threadId) === String(current.threadId),
        );
  const next = waiting[(at + 1) % waiting.length];
  // The open thread alone is waiting: there is no other one to go to.
  return next !== undefined && at !== -1 && waiting.length === 1 ? undefined : next;
}
