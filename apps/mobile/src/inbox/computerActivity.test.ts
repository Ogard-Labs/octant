import { describe, expect, it } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import {
  activityPullRequests,
  computerActivity,
  startReview,
  reviewStep,
} from "./computerActivity";

const now = new Date("2026-12-15T10:00:00Z");
const row = (hostId: string, threadId: string, extra: Partial<MobileInboxRow>): MobileInboxRow => ({
  hostId,
  threadId,
  mode: "code",
  status: "active",
  title: threadId,
  freshness: "2026-12-15T09:00:00Z",
  ...extra,
});
const hosts = new Set(["studio", "mini"]);
const rows = [
  row("studio", "same", { mode: "chat", live: "needs-input", unread: true }),
  row("mini", "same", { mode: "work", live: "working", unread: true }),
  row("studio", "fix", { latestTurnFailed: true, unread: true }),
  row("mini", "done", { unread: true }),
  row("studio", "other", {}),
  row("offline", "cache", { live: "working" }),
  row("mini", "away", {
    unread: true,
    snooze: { at: "2026-12-15T09:05:00Z", until: "2026-12-16T10:00:00Z" },
  }),
  row("studio", "settled", { completedAt: "2026-12-15T09:59:00Z" }),
  row("studio", "archived", { status: "archived" }),
];
describe("activity across computers", () => {
  it("counts each active thread once under its displayed state and keeps saved or sleeping rows out", () => {
    const all = computerActivity(rows, hosts, undefined, now);
    expect(all.counts).toEqual({ asking: 1, failed: 1, working: 1, finished: 1 });
    expect(all.byHost.get("studio")).toMatchObject({ asking: 1, failed: 1, working: 0 });
    expect(all.byHost.has("offline")).toBe(false);
    expect(all.groups.flatMap((group) => group.rows.map((r) => r.threadId))).toEqual([
      "same",
      "fix",
      "same",
      "done",
      "other",
    ]);
  });

  it("keeps distinct repositories apart and hides unrelated or hidden pull requests", () => {
    const linked = (hostId: string, threadId: string, repositoryName: string) =>
      row(hostId, threadId, {
        pullRequests: {
          count: 1,
          number: 2,
          state: "open",
          repositoryName,
          repositoryOwner: "team",
          projectId: "project",
        },
      });
    const first = linked("studio", "1", "tools");
    const other = linked("studio", "3", "docs");
    const activity = computerActivity(
      [
        first,
        linked("studio", "2", "tools"),
        other,
        linked("mini", "4", "tools"),
        linked("offline", "5", "tools"),
      ],
      hosts,
      undefined,
      now,
    );
    const result = activityPullRequests(activity.groups, new Map([["mini", ["pullRequest"]]]));
    expect(result.map((entry) => entry.row)).toEqual([first, other]);
    expect(result[0]?.target).toMatchObject({ repositoryName: "tools", number: 2 });
  });

  it("scopes the totals and matching threads together and never widens a disconnected selection", () => {
    const mini = computerActivity(rows, hosts, "mini", now);
    expect(mini.counts).toEqual({ asking: 0, failed: 0, working: 1, finished: 1 });
    expect(mini.groups.find((g) => g.id === "working")?.rows).toEqual([rows[1]]);
    expect(mini.byHost.get("studio")?.asking).toBe(1);
    expect(computerActivity(rows, hosts, "offline", now).groups).toEqual([]);
  });
});

it("moves past answers on another device and never offers offline, unrelated or freshly added threads in an open review", () => {
  const asking = (hostId: string, id: string) => row(hostId, id, { live: "needs-input" });
  const first = asking("studio", "same");
  const other = asking("mini", "same");
  const last = asking("studio", "end");
  const queue = startReview([first, asking("studio", "gone"), other, last]);
  const live = [first, other, last, asking("studio", "new")];
  expect(reviewStep(queue, live, hosts, now)).toMatchObject({
    state: "Waiting",
    next: { row: other, queue: { position: 2 } },
  });
  expect(
    reviewStep(queue, [{ ...first, live: "working" }, ...live.slice(1)], new Set(["studio"]), now),
  ).toMatchObject({ state: "Resolved", next: { row: last } });
  expect(reviewStep(queue, live, new Set(["mini"]), now).state).toBe("Unavailable");
  expect(reviewStep({ ...queue, position: 3 }, live, hosts, now).next).toBeUndefined();
});
