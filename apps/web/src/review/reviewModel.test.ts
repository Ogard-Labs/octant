import { describe, expect, it } from "vitest";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import { isWaitingForReview } from "../shell/runningNow";
import { buildReviewEntries, orderReviewEntries, reviewEntryKey } from "./reviewModel";

const thread = (overrides: Partial<ChatThreadNavigationItem>): ChatThreadNavigationItem => ({
  threadId: overrides.threadId ?? "thread",
  title: overrides.title ?? "Thread",
  ...overrides,
});

describe("review entries", () => {
  const rows = [
    thread({ threadId: "finished", unread: true, projectId: "p1" }),
    thread({ threadId: "running", unread: true, activity: "working" }),
    thread({ threadId: "failed", unread: true, latestTurnFailed: true }),
    thread({ threadId: "limited", unread: true, limited: {} }),
    thread({ threadId: "read" }),
    thread({ threadId: "snoozed", unread: true, shelf: "snoozed" }),
    thread({ threadId: "done", unread: true, shelf: "completed" }),
    thread({ threadId: "asks", unread: true, activity: "attention" }),
  ];

  it("lists exactly the threads waiting for review", () => {
    const entries = buildReviewEntries({
      threads: rows.map((row) => ({ mode: "code" as const, thread: row })),
      projectNames: new Map([["p1", "Octant"]]),
      unfiledLabel: "No Project",
    });

    expect(entries.map((entry) => entry.threadId)).toEqual([
      "finished",
      "failed",
      "limited",
      "asks",
    ]);
    expect(entries.length).toBe(rows.filter(isWaitingForReview).length);
    expect(entries[0]).toMatchObject({ mode: "code", projectName: "Octant" });
    expect(entries[1]).toMatchObject({ projectName: "No Project" });
  });

  it("keeps each thread's own kind so Chat threads stay Chat", () => {
    const entries = buildReviewEntries({
      threads: [
        { mode: "chat", thread: thread({ threadId: "c", unread: true }) },
        { mode: "work", thread: thread({ threadId: "w", unread: true }) },
      ],
      projectNames: new Map(),
      unfiledLabel: "No Project",
    });

    expect(entries.map(reviewEntryKey)).toEqual(["chat:c", "work:w"]);
  });
});

describe("review order", () => {
  const entry = (threadId: string, updatedAt?: string) => ({
    mode: "code" as const,
    threadId,
    title: threadId,
    projectName: "Octant",
    ...(updatedAt === undefined ? {} : { updatedAt }),
  });

  it("puts the thread that finished longest ago first and prefers the host's finish time", () => {
    const ordered = orderReviewEntries(
      [
        entry("recent", "2026-10-06T10:00:00Z"),
        // Its record last changed long ago, but its turn only just ended.
        entry("old-record-new-turn", "2026-10-01T10:00:00Z"),
        entry("oldest", "2026-10-05T10:00:00Z"),
        entry("undated"),
      ],
      new Map([["code:old-record-new-turn", "2026-10-06T11:00:00Z"]]),
    );

    expect(ordered.map((item) => item.threadId)).toEqual([
      "oldest",
      "recent",
      "old-record-new-turn",
      "undated",
    ]);
  });
});
