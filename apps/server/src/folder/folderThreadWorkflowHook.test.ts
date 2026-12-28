import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { describe, expect, it, vi } from "vitest";
import type {
  FolderThreadBootstrap,
  FolderThreadCommandResult,
  FolderThreadNavigation,
  WindowId,
} from "@octant/contracts";
import { withWorkflowLifecycle } from "./folderThreadWorkflowHook";
import type { FolderThreadRouteService } from "../folderThreadRoutes";

const windowId = "window-1" as unknown as WindowId;

const activeThread = {
  id: "thread-1",
  projectId: "project-1",
  title: "Draft the launch brief",
  lifecycle: "active",
} as const;

const archivedThread = { ...activeThread, lifecycle: "archived" } as const;

function createThreads(
  result: FolderThreadCommandResult,
): FolderThreadRouteService & { readonly executeCalls: Array<unknown> } {
  const executeCalls: Array<unknown> = [];
  return {
    executeCalls,
    bootstrap: async () => ({ threads: [], runtime: [] }) as FolderThreadBootstrap,
    navigation: async () => ({ threads: [], runtime: [] }) as FolderThreadNavigation,
    settings: () => {
      throw new Error("unused");
    },
    execute: async (_windowId, input) => {
      executeCalls.push(input);
      return result;
    },
  };
}

describe("withWorkflowLifecycle", () => {
  it("starts a workflow after a successful thread-created result", async () => {
    const threads = createThreads({
      kind: "thread-created",
      thread: activeThread,
    } as unknown as FolderThreadCommandResult);
    const recordThreadLifecycle = vi.fn();
    const wrapped = withWorkflowLifecycle({
      threads,
      workflows: { recordThreadLifecycle },
    });
    const result = await wrapped.execute(windowId, { kind: THREAD_COMMAND.folder.create });
    expect(result).toEqual({ kind: "thread-created", thread: activeThread });
    expect(recordThreadLifecycle).toHaveBeenCalledWith({
      projectId: activeThread.projectId,
      relatedThreadId: activeThread.id,
      label: activeThread.title,
      lifecycle: "active",
    });
  });

  it("completes the workflow after a successful archive result", async () => {
    const threads = createThreads({
      kind: "thread-updated",
      thread: archivedThread,
    } as unknown as FolderThreadCommandResult);
    const recordThreadLifecycle = vi.fn();
    const wrapped = withWorkflowLifecycle({
      threads,
      workflows: { recordThreadLifecycle },
    });
    await wrapped.execute(windowId, { kind: THREAD_COMMAND.folder.changeLifecycle });
    expect(recordThreadLifecycle).toHaveBeenCalledWith({
      projectId: archivedThread.projectId,
      relatedThreadId: archivedThread.id,
      label: archivedThread.title,
      lifecycle: "archived",
    });
  });

  it("does not record a lifecycle fact for a failure result", async () => {
    const threads = createThreads({
      kind: "invalid",
      message: "nope",
    } as unknown as FolderThreadCommandResult);
    const recordThreadLifecycle = vi.fn();
    const wrapped = withWorkflowLifecycle({
      threads,
      workflows: { recordThreadLifecycle },
    });
    await wrapped.execute(windowId, { kind: THREAD_COMMAND.folder.create });
    expect(recordThreadLifecycle).not.toHaveBeenCalled();
  });

  it("does not start a replacement workflow for metadata-only thread updates", async () => {
    const threads = createThreads({
      kind: "thread-updated",
      thread: activeThread,
    } as unknown as FolderThreadCommandResult);
    const recordThreadLifecycle = vi.fn();
    const wrapped = withWorkflowLifecycle({
      threads,
      workflows: { recordThreadLifecycle },
    });

    await wrapped.execute(windowId, { kind: THREAD_COMMAND.folder.rename });

    expect(recordThreadLifecycle).not.toHaveBeenCalled();
  });

  it("records a reopened thread as active, so a thread marked Done gets a fresh workflow", async () => {
    const threads = createThreads({
      kind: "thread-updated",
      thread: activeThread,
    } as unknown as FolderThreadCommandResult);
    const recordThreadLifecycle = vi.fn();
    const wrapped = withWorkflowLifecycle({
      threads,
      workflows: { recordThreadLifecycle },
    });

    await wrapped.execute(windowId, { kind: THREAD_COMMAND.folder.reopen });

    expect(recordThreadLifecycle).toHaveBeenCalledWith({
      projectId: activeThread.projectId,
      relatedThreadId: activeThread.id,
      label: activeThread.title,
      lifecycle: "active",
    });
  });

  it("propagates the underlying execute rejection without recording a lifecycle fact", async () => {
    const recordThreadLifecycle = vi.fn();
    const threads: FolderThreadRouteService = {
      bootstrap: async () => ({ threads: [], runtime: [] }) as FolderThreadBootstrap,
      navigation: async () => ({ threads: [], runtime: [] }) as FolderThreadNavigation,
      settings: () => {
        throw new Error("unused");
      },
      execute: async () => {
        throw new Error("thread service unavailable");
      },
    };
    const wrapped = withWorkflowLifecycle({
      threads,
      workflows: { recordThreadLifecycle },
    });
    await expect(wrapped.execute(windowId, { kind: THREAD_COMMAND.folder.create })).rejects.toThrow(
      "thread service unavailable",
    );
    expect(recordThreadLifecycle).not.toHaveBeenCalled();
  });

  it("never lets a workflow-tracking failure surface from execute", async () => {
    const threads = createThreads({
      kind: "thread-created",
      thread: activeThread,
    } as unknown as FolderThreadCommandResult);
    const recordThreadLifecycle = vi.fn(() => {
      throw new Error("workflow store unavailable");
    });
    const wrapped = withWorkflowLifecycle({
      threads,
      workflows: { recordThreadLifecycle },
    });
    const result = await wrapped.execute(windowId, { kind: THREAD_COMMAND.folder.create });
    expect(result).toEqual({ kind: "thread-created", thread: activeThread });
  });

  it("delegates bootstrap unchanged", async () => {
    const threads = createThreads({
      kind: "invalid",
      message: "n/a",
    } as unknown as FolderThreadCommandResult);
    const wrapped = withWorkflowLifecycle({
      threads,
      workflows: { recordThreadLifecycle: vi.fn() },
    });
    await expect(wrapped.bootstrap(windowId)).resolves.toEqual({ threads: [], runtime: [] });
  });

  it("delegates projection-only navigation unchanged", async () => {
    const threads = createThreads({
      kind: "invalid",
      message: "n/a",
    } as unknown as FolderThreadCommandResult);
    const wrapped = withWorkflowLifecycle({
      threads,
      workflows: { recordThreadLifecycle: vi.fn() },
    });
    await expect(wrapped.navigation(windowId)).resolves.toEqual({ threads: [], runtime: [] });
  });

  it("preserves the class receiver when forwarding optional listActiveThreads and runningThreads", async () => {
    class InstanceFolderThreads implements FolderThreadRouteService {
      readonly #seen: Array<WindowId> = [];

      async bootstrap(): Promise<FolderThreadBootstrap> {
        return { threads: [], runtime: [] } as FolderThreadBootstrap;
      }

      async navigation(): Promise<FolderThreadNavigation> {
        return { threads: [], runtime: [] } as FolderThreadNavigation;
      }

      settings(): never {
        throw new Error("unused");
      }

      listActiveThreads(id: WindowId) {
        this.#seen.push(id);
        return [];
      }

      async runningThreads(id: WindowId) {
        this.#seen.push(id);
        return [];
      }

      async execute(): Promise<FolderThreadCommandResult> {
        return { kind: "invalid", message: "n/a" } as unknown as FolderThreadCommandResult;
      }

      seenCount(): number {
        return this.#seen.length;
      }
    }

    const instance = new InstanceFolderThreads();
    const wrapped = withWorkflowLifecycle({
      threads: instance,
      workflows: { recordThreadLifecycle: vi.fn() },
    });

    expect(wrapped.listActiveThreads?.(windowId)).toEqual([]);
    await expect(wrapped.runningThreads?.(windowId)).resolves.toEqual([]);
    expect(instance.seenCount()).toBe(2);
  });
});
