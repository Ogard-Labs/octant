import { describe, expect, it } from "vitest";
import type { ChatThreadNavigationItem } from "./navigationModel";
import { countRunningThreads } from "./runningThreadCount";

const row = (overrides: Partial<ChatThreadNavigationItem>): ChatThreadNavigationItem => ({
  threadId: overrides.threadId ?? "thread",
  title: "Thread",
  ...overrides,
});

describe("the count of threads working now", () => {
  it("counts the threads whose turn is running, read or not", () => {
    expect(
      countRunningThreads([
        row({ threadId: "a", activity: "working" }),
        row({ threadId: "b", activity: "working", unread: true }),
        row({ threadId: "c", unread: true }),
        row({ threadId: "d" }),
      ]),
    ).toBe(2);
  });

  it("leaves a snoozed or settled thread out even while it reports work", () => {
    expect(
      countRunningThreads([
        row({ threadId: "a", shelf: "snoozed", unread: true, activity: "working" }),
        row({ threadId: "b", shelf: "completed", activity: "working" }),
      ]),
    ).toBe(0);
  });
});
