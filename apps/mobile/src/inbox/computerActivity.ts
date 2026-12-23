import type { MobileThreadDetail } from "@octant/contracts";
import type { MobileInboxRow } from "@octant/client-runtime";
import { mobileThreadShelf } from "./threadArrangement";
import { threadRowState } from "./threadRowState";
import type { RecapItem } from "./useAwayRecap";

export const activityStates = ["asking", "failed", "working", "finished"] as const;
export type ActivityState = (typeof activityStates)[number];

export const activityLabels = {
  asking: "Needs you",
  failed: "Failed",
  working: "Working",
  finished: "Finished",
  recent: "Other threads",
} as const;

const emptyCounts = () => ({ asking: 0, failed: 0, working: 0, finished: 0 });

/** Use the state the row actually displays. An unread failure counts once, as failed. */
function activityState(row: MobileInboxRow, now: Date): ActivityState | "recent" {
  const kind = threadRowState(row, now, false).kind;
  switch (kind) {
    case "asking":
    case "input":
    case "changes-requested":
      return "asking";
    case "failed":
    case "working":
    case "finished":
      return kind;
    case "woke":
      // The row says its snooze ended; what its turn left is still unread.
      return row.unread === true ? "finished" : "recent";
    default:
      return "recent";
  }
}

export function computerActivity(
  rows: ReadonlyArray<MobileInboxRow>,
  current: ReadonlySet<string>,
  selected: string | undefined,
  now: Date,
) {
  const byHost = new Map([...current].map((hostId) => [hostId, emptyCounts()]));
  const counts = emptyCounts();
  const buckets: Record<keyof typeof activityLabels, MobileInboxRow[]> = {
    asking: [],
    failed: [],
    working: [],
    finished: [],
    recent: [],
  };
  for (const row of rows) {
    const computer = byHost.get(row.hostId);
    if (!computer || row.status === "archived" || mobileThreadShelf(row, now) !== "active")
      continue;
    const state = activityState(row, now);
    if (state !== "recent") computer[state] += 1;
    if (selected !== undefined && selected !== row.hostId) continue;
    if (state !== "recent") counts[state] += 1;
    buckets[state].push(row);
  }
  const groups = [...activityStates, "recent" as const].flatMap((id) => {
    const members = buckets[id];
    if (!members.length) return [];
    return [
      {
        id,
        label: activityLabels[id],
        rows: members.sort((a, b) => b.freshness.localeCompare(a.freshness)),
        folded: false,
        foldable: false,
      },
    ];
  });
  return { counts, groups, byHost };
}

export type ActivityGroups = ReturnType<typeof computerActivity>["groups"];
export type BriefingPeriod = "visit" | "today" | "week";

/** The visit uses journal positions. Calendar views know only the latest update
 * of each active thread, never how many turns it ran during that period. */
export function activityBriefing(
  groups: ActivityGroups,
  recap: ReadonlyArray<RecapItem>,
  period: BriefingPeriod,
  now: Date,
) {
  const results: Record<"asking" | "finished" | "failed", MobileInboxRow[]> = {
    asking: [],
    finished: [],
    failed: [],
  };
  const returned = new Map(recap.map(({ row, kind }) => [reviewKey(row), kind]));
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (period === "week") start.setDate(start.getDate() - 6);
  for (const { id, rows } of groups) {
    for (const row of rows) {
      const kind = returned.get(reviewKey(row));
      if (period === "visit") {
        if (kind) results[kind === "decision" ? "asking" : kind].push(row);
      } else {
        const updated = Date.parse(row.freshness);
        if (!(updated >= start.getTime() && updated <= now.getTime())) continue;
        if (id === "asking" || id === "failed" || id === "finished") results[id].push(row);
        else if (kind === "finished") results.finished.push(row);
      }
    }
  }
  return results;
}

/** Without full repository identity, link back to the thread rather than guessing by number. */
export function activityPullRequests(
  groups: ActivityGroups,
  hidden: ReadonlyMap<string, ReadonlyArray<MobileThreadDetail>>,
) {
  const seen = new Set<string>();
  return groups.flatMap((group) =>
    group.rows.flatMap((row) => {
      const pull = row.pullRequests;
      if (
        row.mode !== "code" ||
        !pull ||
        (pull.state !== "open" && pull.state !== "draft") ||
        hidden.get(row.hostId)?.includes("pullRequest")
      )
        return [];
      const { projectId, repositoryOwner, repositoryName, number } = pull;
      const target =
        projectId && repositoryOwner && repositoryName
          ? { projectId, repositoryOwner, repositoryName, number }
          : undefined;
      const key = JSON.stringify([row.hostId, target ?? row.threadId]);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ key, row, pull, target }];
    }),
  );
}

export type ActivityPull = ReturnType<typeof activityPullRequests>[number];

export interface DecisionReview {
  readonly items: ReadonlyArray<Pick<MobileInboxRow, "hostId" | "mode" | "threadId">>;
  readonly position: number;
  readonly collectionId?: string | undefined;
}

export function startReview(
  rows: ReadonlyArray<MobileInboxRow>,
  collectionId?: string,
): DecisionReview {
  return {
    position: 0,
    collectionId,
    items: rows.map(({ hostId, mode, threadId }) => ({ hostId, mode, threadId })),
  };
}

/** Keep the original thread order, but use each thread's current requests. */
export function reviewStep(
  queue: DecisionReview,
  rows: ReadonlyArray<MobileInboxRow>,
  current: ReadonlySet<string>,
  now: Date,
) {
  const byId = new Map(rows.map((row) => [reviewKey(row), row]));
  const item = queue.items[queue.position];
  const active = item && current.has(item.hostId) ? byId.get(reviewKey(item)) : undefined;
  const waiting = (row: MobileInboxRow) =>
    row.status !== "archived" &&
    mobileThreadShelf(row, now) === "active" &&
    activityState(row, now) === "asking";
  const state = !active ? "Unavailable" : waiting(active) ? "Waiting" : "Resolved";
  for (let position = queue.position + 1; position < queue.items.length; position++) {
    const candidate = queue.items[position];
    if (!candidate || !current.has(candidate.hostId)) continue;
    const row = byId.get(reviewKey(candidate));
    if (row && waiting(row)) return { state, next: { row, queue: { ...queue, position } } };
  }
  return { state, next: undefined };
}

function reviewKey(row: DecisionReview["items"][number]) {
  return JSON.stringify([row.hostId, row.mode, row.threadId]);
}
