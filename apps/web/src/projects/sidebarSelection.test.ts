import { describe, expect, it, vi } from "vitest";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import { sidebarSelectionOffers } from "./sidebarSelection";
import type { ThreadRowActions } from "./ThreadRowMenu";

function entry(
  thread: Partial<ChatThreadNavigationItem>,
  actions: ThreadRowActions,
): { thread: ChatThreadNavigationItem; actions: ThreadRowActions } {
  return {
    thread: {
      threadId: "t",
      title: "T",
      updatedAt: "2026-08-14T10:00:00.000Z",
      ...thread,
    } as ChatThreadNavigationItem,
    actions,
  };
}

describe("the actions offered on a selection of threads", () => {
  const folderMove = {
    folders: [{ id: "f1", name: "Reviews" }],
    folderIdForThread: () => undefined,
    onAssignFolder: vi.fn(),
    onRemoveFromFolder: vi.fn(),
  };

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

  it("offers Move to folder only when every row has folders on", () => {
    expect(
      sidebarSelectionOffers([entry({}, { folderMove }), entry({}, { folderMove })]).folders,
    ).toEqual([{ id: "f1", name: "Reviews" }]);
    expect(sidebarSelectionOffers([entry({}, { folderMove }), entry({}, {})]).folders).toBe(
      undefined,
    );
  });
});
