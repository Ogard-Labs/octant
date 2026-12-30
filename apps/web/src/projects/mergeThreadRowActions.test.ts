import type { ThreadRoute } from "@octant/contracts/thread-route";
import { describe, expect, it, vi } from "vitest";
import { mergeThreadRowActions, selectThreadFromRow } from "./mergeThreadRowActions";
import { openThreadGroups } from "./threadGroups.test-fixture";

describe("commands in a mixed thread list", () => {
  const thread = { title: "Brief", threadId: "same-id" };
  const byMode = {
    chat: { onArchiveThread: vi.fn() },
    work: { onMoveToProject: vi.fn(), onSetCoordinatorWake: vi.fn() },
    code: { onSetCoordinator: vi.fn(), onOpenPullRequest: vi.fn() },
  };

  it("uses the actual row kind for selection and offers only its own commands", () => {
    const select = vi.fn();
    for (const mode of ["chat", "work", "code"] as const) {
      const row = { ...thread, mode };
      selectThreadFromRow(row, select);
      expect(select).toHaveBeenLastCalledWith(thread.threadId, mode);
      expect(mergeThreadRowActions(row, { byMode })).toBe(byMode[mode]);
    }
    expect(mergeThreadRowActions(thread, { byMode })).toEqual({});
  });

  it("offers groups to a row of every kind, keeps rename on Code and nothing with Tools off", async () => {
    const groups = (await openThreadGroups()).groups();
    const list = { byMode, onStartRenameThread: vi.fn(), groups };
    const grouping = (mode: ThreadRoute) => ({
      thread: { mode, threadId: thread.threadId },
      groups,
    });
    expect(mergeThreadRowActions({ ...thread, mode: "code" }, list)).toEqual({
      ...byMode.code,
      grouping: grouping("code"),
      onStartRenameThread: list.onStartRenameThread,
    });
    for (const mode of ["chat", "work"] as const) {
      expect(mergeThreadRowActions({ ...thread, mode }, list)).toEqual({
        ...byMode[mode],
        grouping: grouping(mode),
      });
    }
    expect(mergeThreadRowActions({ ...thread, mode: "chat", toolsOff: true }, list)).toEqual({});
  });

  it("exposes Activity pin and non-lifecycle actions on real permanent Project conversations and none on read-only shortcuts", () => {
    const full = {
      onPinThread: vi.fn(),
      onPinInPane: vi.fn(),
      onMarkThreadRead: vi.fn(),
      onMarkThreadUnread: vi.fn(),
      onShareThread: vi.fn(),
      onExportThread: vi.fn(),
      onHandOffThread: vi.fn(),
      onArchiveThread: vi.fn(),
      onCompleteThread: vi.fn(),
      onSnoozeThread: vi.fn(),
      onSetCoordinator: vi.fn(),
      onMoveToProject: vi.fn(),
      onStartRenameThread: vi.fn(),
    };
    const shortcutActions = mergeThreadRowActions(
      {
        ...thread,
        mode: "code",
        projectConversation: true,
        projectConversationShortcut: true,
      },
      { byMode: { chat: {}, work: {}, code: full }, onStartRenameThread: full.onStartRenameThread },
    );
    expect(shortcutActions).toEqual({});

    const realConversationActions = mergeThreadRowActions(
      { ...thread, mode: "code", projectConversation: true },
      { byMode: { chat: {}, work: {}, code: full }, onStartRenameThread: full.onStartRenameThread },
    );
    expect(Object.keys(realConversationActions).sort()).toEqual([
      "onExportThread",
      "onHandOffThread",
      "onMarkThreadRead",
      "onMarkThreadUnread",
      "onPinInPane",
      "onPinThread",
      "onShareThread",
    ]);
  });
});
