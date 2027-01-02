import { describe, expect, it, vi } from "vitest";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { sidebarSelectionOffers } from "./sidebarSelection";
import type { ThreadRowActions } from "./ThreadRowMenu";
import { openThreadGroups } from "./threadGroups.test-fixture";

function entry(
  thread: Partial<ThreadNavigationItem>,
  actions: ThreadRowActions,
): { thread: ThreadNavigationItem; actions: ThreadRowActions } {
  return {
    thread: {
      threadId: "t",
      title: "T",
      updatedAt: "2026-08-14T10:00:00.000Z",
      ...thread,
    } as ThreadNavigationItem,
    actions,
  };
}

describe("the actions offered on a selection of threads", () => {
  it("offers only what every selected thread allows", () => {
    const settle = { onCompleteThread: vi.fn(), onReopenThread: vi.fn() };
    const offers = sidebarSelectionOffers([
      entry({}, settle),
      entry({}, { ...settle, onPinThread: vi.fn() }),
    ]);
    expect(offers).toMatchObject({ settle: true, reopen: false, pin: false });
    const mixed = sidebarSelectionOffers([
      entry({}, settle),
      entry({ completedAt: "2026-08-14T09:00:00.000Z" }, settle),
    ]);
    expect(mixed).toMatchObject({ settle: false, reopen: false });
  });

  it("offers Coordinate when every thread can go under one, and Hand back when each is under one", () => {
    const actions = { onCoordinateThreads: vi.fn(), onHandBackThreads: vi.fn() };
    const plain = entry({ coordinatable: true }, actions);
    const directed = entry({ directorThreadId: "lead" }, actions);
    expect(sidebarSelectionOffers([plain, plain])).toMatchObject({
      coordinate: true,
      handBack: false,
    });
    expect(sidebarSelectionOffers([directed, directed])).toMatchObject({
      coordinate: false,
      handBack: true,
    });
    expect(sidebarSelectionOffers([plain, directed])).toMatchObject({
      coordinate: false,
      handBack: false,
    });
    expect(sidebarSelectionOffers([entry({ coordinatable: true }, {})])).toMatchObject({
      coordinate: false,
    });
  });

  it("can snooze returned rows together with active rows, and only wakes rows still snoozed", () => {
    const actions = { onSnoozeThread: vi.fn(), onWakeThread: vi.fn() };
    const snooze = { at: "2026-08-14T10:00:00.000Z", until: "2026-08-15T10:00:00.000Z" };
    const returned = entry({ snooze: { ...snooze, duringTurn: true }, woke: true }, actions);
    const parked = entry({ snooze, shelf: "snoozed" }, actions);
    expect(sidebarSelectionOffers([returned, entry({}, actions)])).toMatchObject({
      snooze: true,
      wake: false,
    });
    expect(sidebarSelectionOffers([returned, parked])).toMatchObject({
      snooze: false,
      wake: false,
    });
    expect(sidebarSelectionOffers([parked])).toMatchObject({ snooze: false, wake: true });
  });

  it("offers Move to group only when a group can hold every row", async () => {
    const groups = (await openThreadGroups()).groups();
    const build = { thread: { mode: "code", threadId: "build" }, groups } as const;
    const plan = { thread: { mode: "work", threadId: "plan" }, groups } as const;
    expect(
      sidebarSelectionOffers([entry({}, { grouping: build }), entry({}, { grouping: plan })])
        .grouping,
    ).toEqual([build, plan]);
    expect(sidebarSelectionOffers([entry({}, { grouping: build }), entry({}, {})]).grouping).toBe(
      undefined,
    );
  });
});
