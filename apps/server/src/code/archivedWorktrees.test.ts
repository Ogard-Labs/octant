import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeThreadId } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ARCHIVE_UNDO_WINDOW_MS,
  createArchivedWorktrees,
  measureFolder,
} from "./archivedWorktrees";
import type { ManagedWorktreeReceipt } from "./managedWorktreeReceiptStore";

const threadId = decodeThreadId("76000000-0000-4000-8000-000000000001");
const receiptId = "76000000-0000-4000-8000-000000000002";
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

type CleanupResult = Awaited<ReturnType<Parameters<typeof createArchivedWorktrees>[0]["cleanup"]>>;

function receipt(state: "ready" | "cleanup-pending" | "removed"): ManagedWorktreeReceipt {
  return {
    version: 1,
    receiptId,
    state,
    repositoryId: "76000000-0000-4000-8000-000000000005",
    threadId,
    checkoutId: "76000000-0000-4000-8000-000000000004",
    canonicalRepositoryPath: "/repos/r",
    canonicalWorktreePath: "/repos/.octant-worktrees/r/t",
    branchIntent: "octant/fix-sidebar",
    refIntent: "refs/heads/octant/fix-sidebar",
    expectedHead: "a".repeat(40),
    createdAt: "2026-11-11T00:00:00.000Z",
    updatedAt: "2026-11-11T00:00:00.000Z",
  };
}

function setup(options: {
  readonly lifecycle?: "active" | "archived";
  readonly receiptState?: "ready" | "cleanup-pending" | "removed";
  readonly cleanup?: CleanupResult;
  readonly turnRunning?: boolean;
  readonly workGoing?: boolean;
  readonly cleanupOnArchive?: () => boolean;
}) {
  const thread = {
    id: threadId,
    projectId: "76000000-0000-4000-8000-000000000003",
    checkoutId: "76000000-0000-4000-8000-000000000004",
    title: "Fix the sidebar",
    lifecycle: options.lifecycle ?? "archived",
  };
  const cleanup = vi.fn(
    async (): Promise<CleanupResult> =>
      options.cleanup ?? { status: "removed", receipt: receipt(options.receiptState ?? "ready") },
  );
  const worktrees = createArchivedWorktrees({
    readThreadsWithCheckout: () => [thread] as never,
    readThreadWithCheckout: () => thread as never,
    readCodeCheckout: () => ({ kind: "managed-worktree", ownershipReceiptId: receiptId }) as never,
    loadReceipt: async () => receipt(options.receiptState ?? "ready"),
    cleanup,
    turnInProgress: () => options.turnRunning === true,
    workGoing: () => options.workGoing === true,
    ...(options.cleanupOnArchive === undefined
      ? {}
      : { cleanupOnArchive: options.cleanupOnArchive }),
    measure: async () => ({ bytes: 2_048, complete: true }),
  });
  return { worktrees, cleanup };
}

describe("archived worktrees", () => {
  it("lists an archived thread's worktree with its branch and size", async () => {
    const { worktrees } = setup({});
    await expect(worktrees.list()).resolves.toEqual([
      {
        threadId,
        projectId: "76000000-0000-4000-8000-000000000003",
        title: "Fix the sidebar",
        branch: "octant/fix-sidebar",
        path: "/repos/.octant-worktrees/r/t",
        sizeBytes: 2_048,
        sizeComplete: true,
      },
    ]);
  });

  it("leaves out an active thread's worktree and one already removed", async () => {
    await expect(setup({ lifecycle: "active" }).worktrees.list()).resolves.toEqual([]);
    await expect(setup({ receiptState: "removed" }).worktrees.list()).resolves.toEqual([]);
  });

  it("removes on a person's request as a confirmed cleanup that keeps changes safe", async () => {
    const { worktrees, cleanup } = setup({});
    await expect(worktrees.remove(threadId)).resolves.toEqual({
      kind: "archived-worktree-removed",
      threadId,
    });
    expect(cleanup).toHaveBeenCalledWith(
      { receiptId, confirmedByLocalUser: true },
      expect.any(AbortSignal),
      expect.any(Function),
    );
  });

  it("asks again whether the thread is idle once the cleanup has the receipt, so a start during the wait is seen", async () => {
    let going = false;
    const thread = {
      id: threadId,
      projectId: "76000000-0000-4000-8000-000000000003",
      checkoutId: "76000000-0000-4000-8000-000000000004",
      title: "Fix the sidebar",
      lifecycle: "archived",
    };
    const asked: Array<() => boolean> = [];
    const worktrees = createArchivedWorktrees({
      readThreadsWithCheckout: () => [thread] as never,
      readThreadWithCheckout: () => thread as never,
      readCodeCheckout: () =>
        ({ kind: "managed-worktree", ownershipReceiptId: receiptId }) as never,
      loadReceipt: async () => receipt("ready"),
      cleanup: async (_input, _signal, stillIdle) => {
        if (stillIdle !== undefined) asked.push(stillIdle);
        return { status: "removed", receipt: receipt("ready") };
      },
      turnInProgress: () => false,
      workGoing: () => going,
      measure: async () => ({ bytes: 1, complete: true }),
    });
    await worktrees.reclaimOnArchive(threadId);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.()).toBe(true);
    // Work began while the cleanup waited for the receipt.
    going = true;
    expect(asked[0]?.()).toBe(false);
  });

  it("refuses to remove a worktree with uncommitted changes, or one whose thread is active", async () => {
    await expect(
      setup({ cleanup: { status: "refused", reason: "dirty" } }).worktrees.remove(threadId),
    ).resolves.toMatchObject({ kind: "archived-worktree-refused", reason: "dirty" });
    const active = setup({ lifecycle: "active" });
    await expect(active.worktrees.remove(threadId)).resolves.toMatchObject({
      reason: "not-archived",
    });
    expect(active.cleanup).not.toHaveBeenCalled();
  });

  it("waits out Archive's Undo, and leaves the worktree as it was when the thread is restored in that time", async () => {
    vi.useFakeTimers();
    try {
      const thread = {
        id: threadId,
        projectId: "76000000-0000-4000-8000-000000000003",
        checkoutId: "76000000-0000-4000-8000-000000000004",
        title: "Fix the sidebar",
        lifecycle: "archived" as "archived" | "active",
      };
      const cleanup = vi.fn(async (): Promise<CleanupResult> => ({
        status: "removed",
        receipt: receipt("ready"),
      }));
      const worktrees = createArchivedWorktrees({
        readThreadsWithCheckout: () => [thread] as never,
        readThreadWithCheckout: () => thread as never,
        readCodeCheckout: () =>
          ({ kind: "managed-worktree", ownershipReceiptId: receiptId }) as never,
        loadReceipt: async () => receipt("ready"),
        cleanup,
        turnInProgress: () => false,
        measure: async () => ({ bytes: 1, complete: true }),
      });
      worktrees.reclaimAfterUndoWindow(threadId);
      await vi.advanceTimersByTimeAsync(ARCHIVE_UNDO_WINDOW_MS - 1);
      expect(cleanup).not.toHaveBeenCalled();
      // The Undo's Restore lands before the wait ends.
      thread.lifecycle = "active";
      await vi.advanceTimersByTimeAsync(1);
      expect(cleanup).not.toHaveBeenCalled();

      // Archived again: the wait starts over, and then the removal goes ahead.
      thread.lifecycle = "archived";
      worktrees.reclaimAfterUndoWindow(threadId);
      await vi.advanceTimersByTimeAsync(ARCHIVE_UNDO_WINDOW_MS);
      expect(cleanup).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes nothing once the host stops during the wait", async () => {
    vi.useFakeTimers();
    try {
      const { worktrees, cleanup } = setup({});
      worktrees.reclaimAfterUndoWindow(threadId);
      worktrees.close();
      await vi.advanceTimersByTimeAsync(ARCHIVE_UNDO_WINDOW_MS * 2);
      expect(cleanup).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks again whether the thread is still archived once the cleanup has the receipt", async () => {
    const thread = {
      id: threadId,
      projectId: "76000000-0000-4000-8000-000000000003",
      checkoutId: "76000000-0000-4000-8000-000000000004",
      title: "Fix the sidebar",
      lifecycle: "archived" as "archived" | "active",
    };
    const asked: Array<() => boolean> = [];
    const worktrees = createArchivedWorktrees({
      readThreadsWithCheckout: () => [thread] as never,
      readThreadWithCheckout: () => thread as never,
      readCodeCheckout: () =>
        ({ kind: "managed-worktree", ownershipReceiptId: receiptId }) as never,
      loadReceipt: async () => receipt("ready"),
      cleanup: async (_input, _signal, stillIdle) => {
        if (stillIdle !== undefined) asked.push(stillIdle);
        return { status: "removed", receipt: receipt("ready") };
      },
      turnInProgress: () => false,
      measure: async () => ({ bytes: 1, complete: true }),
    });
    await worktrees.reclaimOnArchive(threadId);
    expect(asked[0]?.()).toBe(true);
    // Restored while the cleanup waited for the receipt.
    thread.lifecycle = "active";
    expect(asked[0]?.()).toBe(false);
  });

  it("asks for a delivered-only cleanup when a thread is archived", async () => {
    const { worktrees, cleanup } = setup({});
    await worktrees.reclaimOnArchive(threadId);
    expect(cleanup).toHaveBeenCalledWith(
      { receiptId, confirmedByLocalUser: false, onArchive: true },
      expect.any(AbortSignal),
      expect.any(Function),
    );
  });

  it("leaves an archived thread's worktree alone when a person turned archive cleanup off, and removes it again when they turn it on", async () => {
    let on = false;
    const { worktrees, cleanup } = setup({ cleanupOnArchive: () => on });
    await worktrees.reclaimOnArchive(threadId);
    expect(cleanup).not.toHaveBeenCalled();
    // It stays listed, so a person can still remove it by hand.
    await expect(worktrees.list()).resolves.toHaveLength(1);
    on = true;
    await worktrees.reclaimOnArchive(threadId);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("keeps the worktree of a thread archived while its turn still runs", async () => {
    // Archiving does not stop a running turn, and its commands still read and
    // write the folder; removing it then would pull the files out from under it.
    const running = setup({ turnRunning: true });
    await running.worktrees.reclaimOnArchive(threadId);
    await expect(running.worktrees.remove(threadId)).resolves.toMatchObject({
      kind: "archived-worktree-refused",
      reason: "turn-running",
    });
    expect(running.cleanup).not.toHaveBeenCalled();
  });

  it("keeps the worktree of a thread archived while the host still tracks other work for it", async () => {
    const going = setup({ workGoing: true });
    await going.worktrees.reclaimOnArchive(threadId);
    expect(going.cleanup).not.toHaveBeenCalled();
    // It stays listed, so a person who knows nothing runs can still remove it.
    await expect(going.worktrees.list()).resolves.toHaveLength(1);
  });

  it("measures a folder without following links and reports a missing one as absent", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-archived-worktree-"));
    directories.push(root);
    await mkdir(join(root, "nested"));
    await writeFile(join(root, "a.txt"), "12345");
    await writeFile(join(root, "nested", "b.txt"), "123");
    await expect(measureFolder(root)).resolves.toEqual({ bytes: 8, complete: true });
    await expect(measureFolder(join(root, "missing"))).resolves.toBeUndefined();
  });

  it("forwards the project ignoredFiles policy to worktree set cleanup on archive", async () => {
    const thread = {
      id: threadId,
      projectId: "76000000-0000-4000-8000-000000000003",
      checkoutId: "76000000-0000-4000-8000-000000000004",
      title: "Multi repo archive",
      lifecycle: "archived",
    };
    const cleanupSet = vi.fn(async () => ({
      status: "removed" as const,
      set: {
        version: 1 as const,
        kind: "worktree-set" as const,
        setId: "set-1",
        state: "removed" as const,
        threadId,
        projectId: thread.projectId,
        projectMainRoot: "/repos/r",
        layoutRoot: "/repos/.octant-worktrees/sets/set-1",
        branchIntent: "octant/multi",
        memberReceiptIds: ["m-1"],
        createdAt: "2026-11-11T00:00:00.000Z",
        updatedAt: "2026-11-11T00:00:00.000Z",
      },
      members: [],
    }));
    const worktrees = createArchivedWorktrees({
      readThreadsWithCheckout: () => [thread] as never,
      readThreadWithCheckout: () => thread as never,
      readCodeCheckout: () => undefined,
      loadReceipt: async () => undefined,
      loadSetForThread: async () => ({
        set: {
          version: 1,
          kind: "worktree-set",
          setId: "set-1",
          state: "ready",
          threadId,
          projectId: thread.projectId,
          projectMainRoot: "/repos/r",
          layoutRoot: "/repos/.octant-worktrees/sets/set-1",
          branchIntent: "octant/multi",
          memberReceiptIds: ["m-1"],
          createdAt: "2026-11-11T00:00:00.000Z",
          updatedAt: "2026-11-11T00:00:00.000Z",
        },
        members: [],
      }),
      cleanup: vi.fn(async () => ({ status: "refused" as const, reason: "unowned" as const })),
      cleanupSet,
      ignoredFiles: () => "remove",
      turnInProgress: () => false,
      measure: async () => ({ bytes: 1, complete: true }),
    });
    await worktrees.reclaimOnArchive(threadId);
    expect(cleanupSet).toHaveBeenCalledWith(
      {
        setId: "set-1",
        memberReceiptIds: ["m-1"],
        confirmedByLocalUser: false,
        onArchive: true,
        ignoredFiles: "remove",
      },
      expect.any(AbortSignal),
      expect.any(Function),
    );
  });
});
