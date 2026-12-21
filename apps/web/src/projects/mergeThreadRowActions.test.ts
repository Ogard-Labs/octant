import { describe, expect, it, vi } from "vitest";
import { mergeThreadRowActions, selectThreadFromRow } from "./mergeThreadRowActions";

describe("commands in a mixed thread list", () => {
  const thread = { title: "Brief", threadId: "same-id" };
  const byMode = {
    chat: { onArchiveThread: vi.fn() },
    work: { onMoveToProject: vi.fn(), onSetCoordinatorWake: vi.fn() },
    code: { onSetCoordinator: vi.fn(), onMarkThreadDone: vi.fn(), onOpenPullRequest: vi.fn() },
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

  it("scopes folder choices, keeps rename on Code and offers no mutations with Tools off", () => {
    const folderMove = {
      folders: [],
      folderIdForThread: vi.fn(),
      onAssignFolder: vi.fn(),
      onRemoveFromFolder: vi.fn(),
    };
    const list = { byMode, onStartRenameThread: vi.fn(), folderMove, folderMode: "work" } as const;
    expect(mergeThreadRowActions({ ...thread, mode: "code" }, list)).toEqual({
      ...byMode.code,
      onStartRenameThread: list.onStartRenameThread,
    });
    expect(mergeThreadRowActions({ ...thread, mode: "work" }, list)).toEqual({
      ...byMode.work,
      folderMove,
    });
    expect(mergeThreadRowActions({ ...thread, mode: "chat" }, list).folderMove).toBe(folderMove);
    expect(
      mergeThreadRowActions({ ...thread, mode: "chat" }, { ...list, folderMode: "code" }),
    ).toBe(byMode.chat);
    expect(mergeThreadRowActions({ ...thread, mode: "chat", toolsOff: true }, list)).toEqual({});
  });
});
