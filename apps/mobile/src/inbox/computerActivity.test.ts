import { describe, expect, it } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import { computerActivity } from "./computerActivity";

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

  it("scopes the totals and matching threads together and never widens a disconnected selection", () => {
    const mini = computerActivity(rows, hosts, "mini", now);
    expect(mini.counts).toEqual({ asking: 0, failed: 0, working: 1, finished: 1 });
    expect(mini.groups.find((g) => g.id === "working")?.rows).toEqual([rows[1]]);
    expect(mini.byHost.get("studio")?.asking).toBe(1);
    expect(computerActivity(rows, hosts, "offline", now).groups).toEqual([]);
  });
});
