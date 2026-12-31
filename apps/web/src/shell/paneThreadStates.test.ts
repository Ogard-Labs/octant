import { describe, expect, it } from "vitest";
import type { ThreadNavigationItem } from "./navigationModel";
import { paneThreadStates } from "./paneThreadStates";

const row = (threadId: string, facts: Partial<ThreadNavigationItem> = {}) =>
  ({ threadId, title: threadId, ...facts }) as ThreadNavigationItem;

describe("what the panes say about their threads", () => {
  it("is what the sidebar's rows say", () => {
    const states = paneThreadStates([
      row("at rest"),
      row("works", { activity: "working" }),
      row("asks", { activity: "attention", awaitingKind: "approval" }),
      row("finished", { unread: true }),
      row("failed", { latestTurnFailed: true }),
      row("out of usage", { limited: "limited" as never }),
    ]);
    expect([...states.runningThreadIds]).toEqual(["works"]);
    expect([...states.needsPersonByThreadId]).toEqual([["asks", "approval"]]);
    expect(Object.fromEntries(states.endedThreadStates)).toEqual({
      finished: "unread",
      failed: "failed",
      "out of usage": "limited",
    });
  });

  it("says how a turn ended only once nothing newer goes on", () => {
    const states = paneThreadStates([
      row("works again", { activity: "working", unread: true, latestTurnFailed: true }),
      row("asks now", { activity: "attention", awaitingKind: "user-input", unread: true }),
      // Failed says more than that nobody has read it.
      row("failed unread", { unread: true, latestTurnFailed: true }),
    ]);
    expect(Object.fromEntries(states.endedThreadStates)).toEqual({ "failed unread": "failed" });
  });
});
