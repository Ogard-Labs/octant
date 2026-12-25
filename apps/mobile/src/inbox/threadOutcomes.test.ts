import type { MobileInboxRow } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import { buildMobileLiveStatusPayload } from "../notifications/liveStatusSync";
import { computerActivity } from "./computerActivity";
import { inboxFilterCounts, nextThreadNeedingYou, rowsForInboxFilter } from "./inboxFilters";
import { inboxStatusCounts } from "./inboxWorkPresentation";
import { isUnread, seedRead } from "./readCursors";
import { arrangeMobileThreads } from "./threadArrangement";
import { settleableRows } from "./threadRowActions";
import { threadRowState } from "./threadRowState";

const now = new Date("2026-12-25T08:00:00Z");
const hostId = "studio";
const row = (threadId: string, fields: Partial<MobileInboxRow> = {}): MobileInboxRow => {
  const next = {
    hostId,
    threadId,
    mode: "code",
    title: threadId,
    status: "active",
    freshness: now.toISOString(),
    lastSequence: 20,
    ...fields,
  } satisfies MobileInboxRow;
  const cursors = seedRead({}, [{ ...next, lastSequence: 19 }]);
  return { ...next, unread: isUnread(cursors, next) };
};

const live = (rows: ReadonlyArray<MobileInboxRow>, at: Date) =>
  buildMobileLiveStatusPayload({
    hostId,
    computerName: hostId,
    rows,
    projectName: () => undefined,
    threadTitles: false,
    sequence: 1,
    nowMs: at.getTime(),
  }).payload;

const list = (rows: ReadonlyArray<MobileInboxRow>, at: Date) =>
  arrangeMobileThreads({ rows, arrangement: "status", projectName: () => undefined, now: at });

describe("an unread turn across phone surfaces", () => {
  it("lists the actual outcome once and visits an approval and a failure before a result", () => {
    const result = row("result");
    const failed = row("failed", { latestTurnFailed: true });
    const approval = row("approval", { waitingAsk: { label: "Approve" } });
    const limited = row("limited", { limited: {} });
    const rows = [limited, result, failed, approval];
    expect(rows.every((item) => item.unread)).toBe(true);
    expect(inboxFilterCounts(rows, now)).toMatchObject({ all: 1, failed: 1, finished: 1 });
    expect(rowsForInboxFilter(rows, "finished", now)).toEqual([result]);
    expect(inboxStatusCounts(rows, now)).toMatchObject({ needsAttention: 1, toReview: 1 });
    const groups = list(rows, now);
    expect(groups.find((group) => group.label === "Finished")?.rows).toEqual([result]);
    expect(groups.find((group) => group.label === "Needs you")?.rows).toEqual([approval]);
    expect(computerActivity(rows, new Set([hostId]), undefined, now).counts).toEqual({
      asking: 1,
      failed: 1,
      working: 0,
      finished: 1,
    });
    expect(live(rows, now).counts).toEqual({ needsYou: 1, failed: 1, working: 0, done: 1 });
    expect(nextThreadNeedingYou(rows, approval, { now })).toBe(failed);
    expect(nextThreadNeedingYou(rows, failed, { now })).toBe(result);
    expect(nextThreadNeedingYou(rows, result, { now })).toBe(approval);
    expect(settleableRows(rows, () => ({ accessLevel: "full" }), now)).toEqual([result]);
  });

  it.each(["chat", "work", "code"] as const)(
    "ends the %s countdown without completing or bulk settling the stopped turn",
    (mode) => {
      const reset = new Date(now.getTime() + 60000);
      const stopped = row("thread", { mode, limited: { resetsAt: reset.toISOString() } });
      const quiet = row("idle", { mode, lastSequence: 19 });
      const failed = row("failed", { mode, latestTurnFailed: true });
      expect(threadRowState(stopped, now).kind).toBe("limited");
      expect(threadRowState(stopped, reset).kind).toBe("idle");
      for (const at of [now, reset]) {
        const rows = [stopped, quiet, failed];
        expect(inboxFilterCounts(rows, at).finished).toBe(0);
        expect(live(rows, at).counts.done).toBe(0);
        expect(nextThreadNeedingYou(rows, failed, { now: at })).toBeUndefined();
        const idle = list(rows, at).find((group) => group.label === "Idle");
        expect(settleableRows(idle?.rows ?? [], () => ({ accessLevel: "full" }), at)).toEqual([
          quiet,
        ]);
      }
      const retried = row("thread", { mode, lastSequence: 21 });
      expect(rowsForInboxFilter([retried], "finished", reset)).toEqual([retried]);
      expect(live([retried], reset).counts.done).toBe(1);
    },
  );

  it("keeps unfinished, sleeping and woken states out of Finished", () => {
    const snooze = { at: "2026-12-25T07:00:00Z", until: "2026-12-25T09:00:00Z" };
    const rows = [
      row("sleeping", { snooze }),
      row("woke", { snooze: { ...snooze, until: now.toISOString() } }),
      row("interrupted", { status: "interrupted", reviewState: "pending" }),
      row("blocked", { status: "waiting", reviewState: "approved" }),
      row("changes", { reviewState: "changes-requested" }),
      row("working", { live: "working" }),
      row("settled", { completedAt: now.toISOString() }),
    ];
    expect(rowsForInboxFilter(rows, "finished", now)).toEqual([]);
    expect(live(rows, now).counts.done).toBe(0);
    expect(computerActivity(rows, new Set([hostId]), undefined, now).counts.finished).toBe(0);
    expect(settleableRows(rows, () => ({ accessLevel: "full" }), now)).toEqual([]);
  });
});
