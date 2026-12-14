import type { MobileInboxRow } from "@octant/client-runtime";
import { lifecycleNeedsPerson } from "./inboxWorkPresentation";

export type AgentSection = "attention" | "working" | "review" | "read";

export function sectionForAgentRow(row: MobileInboxRow): AgentSection {
  if (row.waitingAsk !== undefined) return "attention";
  if (row.reviewState === "changes-requested") return "attention";
  if (row.reviewState === "pending" || row.reviewState === "approved") return "review";
  const lower = row.status.toLowerCase();
  // The host's lifecycle values, matched whole: status text is never searched
  // for words like "fail" (Failed comes only from the host's own fact).
  if (lifecycleNeedsPerson(row.status)) return "attention";
  if (lower.includes("review") || lower.includes("merge") || lower.includes("check")) {
    return "review";
  }
  if (
    lower.includes("run") ||
    lower.includes("progress") ||
    lower.includes("active") ||
    lower.includes("working")
  ) {
    return "working";
  }
  return "read";
}

/**
 * The host's search hits to list beside the in-place title filter. A title
 * match for a thread the filtered list already shows is that same row; any
 * other title match stays, since the host matches words in any order and the
 * list only the whole query.
 */
export function searchHitsBesideList<
  Hit extends {
    readonly hostId: string;
    readonly mode: string;
    readonly threadId: string;
    readonly field?: string;
  },
>(
  hits: ReadonlyArray<Hit>,
  shownRows: ReadonlyArray<Pick<MobileInboxRow, "hostId" | "mode" | "threadId">>,
): ReadonlyArray<Hit> {
  const shown = new Set(shownRows.map((row) => `${row.hostId}:${row.mode}:${row.threadId}`));
  return hits.filter(
    (hit) => hit.field !== "title" || !shown.has(`${hit.hostId}:${hit.mode}:${hit.threadId}`),
  );
}

/**
 * Whether a typed query lists the row: every word must match its title,
 * branch, `#` and pull request number, Project name or computer label. The
 * host's message search runs beside this, so a thread matched only in its
 * transcript still shows as a hit.
 */
export function threadMatchesQuery(
  row: MobileInboxRow,
  query: string,
  names: {
    readonly projectName: (row: MobileInboxRow) => string | undefined;
    readonly computerLabel: (hostId: string) => string;
  },
): boolean {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) return true;
  const fields = [
    row.title,
    row.branch,
    row.pullRequests === undefined ? undefined : `#${row.pullRequests.number}`,
    names.projectName(row),
    names.computerLabel(row.hostId),
  ].map((field) => field?.toLowerCase() ?? "");
  return words.every((word) => fields.some((field) => field.includes(word)));
}
