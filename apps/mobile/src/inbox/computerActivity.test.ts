import { describe, expect, it } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import {
  activityBriefing,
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
  it("compares the visit against current visible identities, even if the finished thread was read", () => {
    const done = row("studio", "same", {});
    const ask = row("studio", "same", { mode: "work", live: "needs-input" });
    const other = row("mini", "same", { latestTurnFailed: true });
    const { groups } = computerActivity([done, ask, other], hosts, "studio", now);
    const briefing = activityBriefing(
      groups,
      [
        { kind: "finished", row: { ...done, title: "Old name" } },
        { kind: "decision", row: ask },
        { kind: "failed", row: other },
      ],
      "visit",
      now,
    );
    expect(briefing).toEqual({ asking: [ask], finished: [done], failed: [] });
  });

  it("uses local dates and each active thread's latest state for daily and weekly summaries", () => {
    const clock = new Date(2026, 11, 16, 11);
    const at = (day: number) => new Date(2026, 11, day).toISOString();
    const ask = row("studio", "ask", { freshness: at(16), live: "needs-input", unread: true });
    const failed = row("mini", "fail", { freshness: at(10), latestTurnFailed: true, unread: true });
    const done = row("studio", "done", { freshness: at(15), unread: true });
    const { groups } = computerActivity(
      [
        ask,
        failed,
        done,
        row("mini", "old", { freshness: at(9), unread: true }),
        row("mini", "future", { freshness: at(17), unread: true }),
        row("mini", "unknown", { freshness: "", unread: true }),
        row("mini", "running", { freshness: at(16), live: "working", unread: true }),
      ],
      hosts,
      undefined,
      clock,
    );
    expect(activityBriefing(groups, [], "today", clock)).toEqual({
      asking: [ask],
      finished: [],
      failed: [],
    });
    expect(activityBriefing(groups, [], "week", clock)).toEqual({
      asking: [ask],
      finished: [done],
      failed: [failed],
    });
  });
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

it("does not substitute a new decision in the same thread on this or the next step", () => {
  const asking = (id: string, requestId: string) =>
    row("studio", id, { live: "needs-input", waitingAsk: { label: "Question", requestId } });
  const queue = startReview([asking("same", "a"), asking("second", "b")]);
  expect(reviewStep(queue, [asking("same", "a")], hosts, now).pending).toBe(true);
  expect(reviewStep(queue, [asking("same", "c"), asking("second", "d")], hosts, now)).toMatchObject(
    { state: "Request changed", pending: false, next: undefined },
  );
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
