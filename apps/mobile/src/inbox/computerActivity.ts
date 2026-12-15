import type { MobileInboxRow } from "@octant/client-runtime";
import { mobileThreadShelf } from "./threadArrangement";
import { threadRowState } from "./threadRowState";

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
