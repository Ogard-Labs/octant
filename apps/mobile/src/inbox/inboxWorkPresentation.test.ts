import { describe, expect, it } from "vitest";
import {
  inboxCountedRows,
  inboxPriorityRows,
  inboxStatusCounts,
  overviewThreads,
} from "./inboxWorkPresentation";
import { rowsForInboxFilter } from "./inboxFilters";
import type { MobileInboxRow } from "@octant/client-runtime";

const row = (
  mode: MobileInboxRow["mode"],
  status: string,
  threadId: string,
  live?: MobileInboxRow["live"],
): MobileInboxRow => ({
  hostId: "11111111-1111-4111-8111-111111111111",
  mode,
  threadId,
  title: `${mode} ${status}`,
  status,
  freshness: "2026-08-10T09:30:00.000Z",
  ...(live === undefined ? {} : { live }),
});

const now = new Date("2026-08-10T10:00:00.000Z");

describe("Inbox work presentation", () => {
  it("reads a thread's section from the host's facts, never from its lifecycle text", () => {
    expect(
      inboxStatusCounts(
        [
          row("code", "failed", "failed"),
          row("code", "waiting for approval", "waiting"),
          row("code", "interrupted", "interrupted"),
          row("code", "active", "working", "working"),
          row("code", "active", "asking", "needs-input"),
        ],
        now,
      ),
    ).toMatchObject({ working: 1, needsAttention: 2 });
  });

  it("lists what needs the person first on the home, leaving Chat threads to the full list", () => {
    const ids = inboxPriorityRows(
      [
        row("code", "archived", "code-recent"),
        row("work", "active", "work-working", "working"),
        row("chat", "active", "chat-attention", "needs-input"),
        row("code", "active", "code-attention", "needs-input"),
        row("work", "archived", "work-recent"),
      ],
      3,
      now,
    ).map((entry) => entry.threadId);
    expect(ids).toEqual(["code-attention", "work-working", "code-recent"]);
  });

  it("lists beside the sidebar only what needs the person, and says when there is more", () => {
    const rows = [
      row("work", "active", "working", "working"),
      row("code", "active", "first", "needs-input"),
      row("code", "archived", "recent"),
      row("work", "active", "second", "needs-input"),
    ];
    const beside = (limit: number) => {
      const shown = overviewThreads(rows, { besideSidebar: true, limit, now });
      return { ids: shown.rows.map((entry) => entry.threadId), more: shown.more };
    };
    expect(beside(5)).toEqual({ ids: ["first", "second"], more: false });
    expect(beside(1)).toEqual({ ids: ["first"], more: true });
    expect(
      overviewThreads(rows, { besideSidebar: false, limit: 5, now }).rows.map(
        (entry) => entry.threadId,
      ),
    ).toEqual(["first", "second", "working", "recent"]);
  });

  it("counts only Work and Code work for the Inbox dashboard", () => {
    expect(
      inboxStatusCounts(
        [
          row("chat", "active", "chat"),
          row("work", "active", "work-working", "working"),
          row("code", "active", "code-attention", "needs-input"),
          row("code", "archived", "code-recent"),
        ],
        now,
      ),
    ).toEqual({ all: 3, working: 1, needsAttention: 1, toReview: 0 });
  });

  it("counts a finished turn to review wherever it runs, and a pull request's review never", () => {
    const counts = (fields: Partial<MobileInboxRow>) =>
      inboxStatusCounts([{ ...row("chat", "active", "thread"), ...fields }], now).toReview;
    expect(counts({ unread: true })).toBe(1);
    expect(counts({ mode: "code", unread: true })).toBe(1);
    expect(counts({ mode: "code", reviewState: "approved" })).toBe(0);
    expect(counts({ unread: true, live: "working" })).toBe(0);
    expect(counts({ unread: true, completedAt: "2026-08-10T09:45:00.000Z" })).toBe(0);
  });

  it("shows the same active waits on the badge, Overview and Inbox, including waits without a question", () => {
    const rows: ReadonlyArray<MobileInboxRow> = [
      { ...row("code", "waiting", "review"), reviewState: "pending" },
      { ...row("code", "waiting", "done"), completedAt: now.toISOString() },
      {
        ...row("work", "interrupted", "later"),
        snooze: { at: now.toISOString(), until: "2026-08-11T10:00:00Z" },
      },
      row("work", "active", "input", "needs-input"),
      { ...row("chat", "active", "approval"), waitingAsk: { label: "Approval" } },
      { ...row("work", "archived", "old"), waitingAsk: { label: "Approval" } },
      { ...row("code", "waiting", "failed"), latestTurnFailed: true },
    ];
    const inbox = rowsForInboxFilter(rows, "all", now);
    expect(inbox.map((item) => item.threadId)).toEqual(["input", "approval"]);
    expect(inboxCountedRows(rows, "attention", now)).toEqual(inbox);
    expect(inboxStatusCounts(rows, now).needsAttention).toBe(inbox.length);
  });

  it("counts exactly the threads each of Home's counts lists", () => {
    const rows = [
      row("code", "active", "working", "working"),
      row("work", "active", "waiting", "needs-input"),
      row("chat", "active", "quiet chat", "working"),
      { ...row("code", "active", "finished"), unread: true },
    ];
    const counts = inboxStatusCounts(rows, now);
    expect(inboxCountedRows(rows, "working", now).map((item) => item.threadId)).toEqual([
      "working",
    ]);
    expect(counts.working).toBe(inboxCountedRows(rows, "working", now).length);
    expect(counts.needsAttention).toBe(inboxCountedRows(rows, "attention", now).length);
    expect(counts.toReview).toBe(inboxCountedRows(rows, "review", now).length);
  });
});
