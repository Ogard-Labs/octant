import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { MobileInboxRow } from "@octant/client-runtime";
import { activeThreadState, type ThreadRowKind } from "./threadRowState";

export type InboxWorkSectionId = "attention" | "working" | "review" | "recent";

export function needsInboxAttention(state: ThreadRowKind | undefined): boolean {
  return state === "asking" || state === "input" || state === "changes-requested";
}

function sectionFor(row: MobileInboxRow, now: Date): InboxWorkSectionId {
  const state = activeThreadState(row, now);
  if (needsInboxAttention(state)) return "attention";
  switch (state) {
    case "working":
      return "working";
    case "in-review":
    case "approved":
      return "review";
    default:
      return "recent";
  }
}

export interface InboxStatusCounts {
  readonly all: number;
  readonly working: number;
  readonly needsAttention: number;
  readonly toReview: number;
}

/** A Chat counts only while it waits on the person, as Home has always counted it. */
function counted(row: MobileInboxRow): boolean {
  return (
    row.mode !== THREAD_ROUTE.text || row.waitingAsk !== undefined || row.live === "needs-input"
  );
}

/** The threads one of Home's counts counts, so its number and its list agree. */
export function inboxCountedRows(
  rows: ReadonlyArray<MobileInboxRow>,
  section: "attention" | "working" | "review",
  now: Date,
): ReadonlyArray<MobileInboxRow> {
  if (section === "review") return rowsToReview(rows, now);
  if (section === "attention") return rows.filter((row) => sectionFor(row, now) === section);
  return rows.filter((row) => counted(row) && sectionFor(row, now) === section);
}

/** An unread dot alone never makes an active thread Finished. */
export function rowsToReview(
  rows: ReadonlyArray<MobileInboxRow>,
  now: Date,
): ReadonlyArray<MobileInboxRow> {
  return rows.filter((row) => activeThreadState(row, now) === "finished");
}

export function inboxStatusCounts(
  rows: ReadonlyArray<MobileInboxRow>,
  now: Date,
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
 * The folder and checkout threads the home lists under its status pills: what needs
 * the person first, then what is running, then what waits in review, then the
 * rest, each group keeping the hosts' own order, cut to `limit`.
 */
export function inboxPriorityRows(
  rows: ReadonlyArray<MobileInboxRow>,
  limit: number,
  now: Date,
): ReadonlyArray<MobileInboxRow> {
  return rows
    .filter((row) => row.mode !== THREAD_ROUTE.text || row.waitingAsk !== undefined)
    .map((row, index) => ({
      row,
      index,
      rank: SECTION_ORDER[sectionFor(row, now)],
    }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.row);
}

/**
 * The threads the Overview lists under its counts. On a phone it is a page of
 * its own, so it goes on past what needs the person. Beside the sidebar, which
 * lists every thread already, it shows only the ones that need the person.
 */
export function overviewThreads(
  rows: ReadonlyArray<MobileInboxRow>,
  input: { readonly besideSidebar: boolean; readonly limit: number; readonly now: Date },
): { readonly rows: ReadonlyArray<MobileInboxRow>; readonly more: boolean } {
  const { besideSidebar, limit, now } = input;
  if (!besideSidebar) return { rows: inboxPriorityRows(rows, limit, now), more: true };
  const waiting = inboxCountedRows(rows, "attention", now);
  return { rows: waiting.slice(0, limit), more: waiting.length > limit };
}
