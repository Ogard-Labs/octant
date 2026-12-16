import type { MobileInboxRow } from "@octant/client-runtime";
import { threadRowState } from "./threadRowState";
import { mobileThreadShelf } from "./threadArrangement";

export type InboxWorkSectionId = "attention" | "working" | "review" | "recent";

function sectionFor(row: MobileInboxRow, now: Date): InboxWorkSectionId {
  switch (threadRowState(row, now, false).kind) {
    case "asking":
    case "input":
    case "changes-requested":
      return "attention";
    case "working":
      return "working";
    case "in-review":
    case "approved":
      return "review";
    default:
      return "recent";
  }
}

export function needsInboxAttention(row: MobileInboxRow, now: Date) {
  return (
    row.status !== "archived" &&
    mobileThreadShelf(row, now) === "active" &&
    sectionFor(row, now) === "attention"
  );
}

export interface InboxStatusCounts {
  readonly all: number;
  readonly working: number;
  readonly needsAttention: number;
  readonly toReview: number;
}

/** A Chat counts only while it waits on the person, as Home has always counted it. */
function counted(row: MobileInboxRow): boolean {
  return row.mode !== "chat" || row.waitingAsk !== undefined || row.live === "needs-input";
}

/** The threads one of Home's counts counts, so its number and its list agree. */
export function inboxCountedRows(
  rows: ReadonlyArray<MobileInboxRow>,
  section: "attention" | "working" | "review",
  now: Date = new Date(),
): ReadonlyArray<MobileInboxRow> {
  if (section === "review") return rowsToReview(rows, now);
  if (section === "attention") return rows.filter((row) => needsInboxAttention(row, now));
  return rows.filter((row) => counted(row) && sectionFor(row, now) === section);
}

/**
 * The desktop's To review: finished turns not opened since, on no shelf. A Work
 * thread reports no position yet, so it never counts.
 */
export function rowsToReview(
  rows: ReadonlyArray<MobileInboxRow>,
  now: Date,
): ReadonlyArray<MobileInboxRow> {
  return rows.filter(
    (row) =>
      row.unread === true && row.live !== "working" && mobileThreadShelf(row, now) === "active",
  );
}

export function inboxStatusCounts(
  rows: ReadonlyArray<MobileInboxRow>,
  now: Date = new Date(),
): InboxStatusCounts {
  return {
    all: rows.filter(counted).length,
    working: inboxCountedRows(rows, "working", now).length,
    needsAttention: inboxCountedRows(rows, "attention", now).length,
    toReview: inboxCountedRows(rows, "review", now).length,
  };
}

const SECTION_ORDER: Readonly<Record<InboxWorkSectionId, number>> = {
  attention: 0,
  working: 1,
  review: 2,
  recent: 3,
};

/**
 * The Work and Code threads the home lists under its status pills: what needs
 * the person first, then what is running, then what waits in review, then the
 * rest, each group keeping the hosts' own order, cut to `limit`.
 */
export function inboxPriorityRows(
  rows: ReadonlyArray<MobileInboxRow>,
  limit: number,
): ReadonlyArray<MobileInboxRow> {
  const now = new Date();
  return rows
    .filter((row) => row.mode !== "chat" || row.waitingAsk !== undefined)
    .map((row, index) => ({
      row,
      index,
      rank: SECTION_ORDER[sectionFor(row, now)],
    }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.row);
}
