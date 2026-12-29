import { describe, expect, it } from "vitest";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import {
  DEFAULT_SIDEBAR_COORDINATOR_VISIBILITY,
  readSidebarCoordinatorVisibility,
  reconcileCoordinatorFilterChange,
  writeSidebarCoordinatorVisibility,
} from "../shell/coordinatorFilter";
import {
  filterSidebarCoordinatorThreads,
  sidebarThreadsWithWorkers,
  workerListingFor,
} from "./coordinatorWorkerListing";

function thread(
  overrides: Partial<ThreadNavigationItem> & Pick<ThreadNavigationItem, "threadId" | "title">,
): ThreadNavigationItem {
  return {
    projectId: "proj-a",
    ...overrides,
  };
}

describe("coordinator sidebar visibility and worker listing", () => {
  const projectConversation = thread({
    threadId: "proj-conv-1",
    title: "Project conversation",
    coordinator: true,
    projectConversation: true,
  });
  const namedCoordinator = thread({
    threadId: "coord-1",
    title: "Release coordinator",
    coordinator: true,
  });
  const regularThread = thread({
    threadId: "thread-1",
    title: "Fix typo",
  });
  const workerInProjectA = thread({
    threadId: "worker-a",
    title: "Worker A",
    projectId: "proj-a",
    coordinatorThreadId: "coord-1",
    coordinatorTitle: "Release coordinator",
    activity: "working",
  });
  const workerInProjectB = thread({
    threadId: "worker-b",
    title: "Worker B",
    projectId: "proj-b",
    coordinatorThreadId: "coord-1",
    coordinatorTitle: "Release coordinator",
    activity: "attention",
  });
  const projectConvWorker = thread({
    threadId: "worker-pc",
    title: "Project worker",
    projectId: "proj-a",
    coordinatorThreadId: "proj-conv-1",
    coordinatorTitle: "Project conversation",
    activity: "working",
  });

  const all = [
    projectConversation,
    namedCoordinator,
    regularThread,
    workerInProjectA,
    workerInProjectB,
    projectConvWorker,
  ];

  it("supports all four independent parent visibility combinations and Only coordinators", () => {
    const base = [projectConversation, namedCoordinator, regularThread];

    // 1. Both shown
    expect(
      filterSidebarCoordinatorThreads(base, {
        onlyCoordinators: false,
        showProjectConversations: true,
        showNamedCoordinators: true,
      }).map((t) => t.threadId),
    ).toEqual(["proj-conv-1", "coord-1", "thread-1"]);

    // 2. Hide Project conversations only
    expect(
      filterSidebarCoordinatorThreads(base, {
        onlyCoordinators: false,
        showProjectConversations: false,
        showNamedCoordinators: true,
      }).map((t) => t.threadId),
    ).toEqual(["coord-1", "thread-1"]);

    // 3. Hide Named coordinators only
    expect(
      filterSidebarCoordinatorThreads(base, {
        onlyCoordinators: false,
        showProjectConversations: true,
        showNamedCoordinators: false,
      }).map((t) => t.threadId),
    ).toEqual(["proj-conv-1", "thread-1"]);

    // 4. Regular threads only (both hidden)
    expect(
      filterSidebarCoordinatorThreads(base, {
        onlyCoordinators: false,
        showProjectConversations: false,
        showNamedCoordinators: false,
      }).map((t) => t.threadId),
    ).toEqual(["thread-1"]);

    // Only coordinators respects parent visibility
    expect(
      filterSidebarCoordinatorThreads(base, {
        onlyCoordinators: true,
        showProjectConversations: false,
        showNamedCoordinators: true,
      }).map((t) => t.threadId),
    ).toEqual(["coord-1"]);
  });

  it("keeps worker listing governed by each worker's destination Project and overrides", () => {
    const settings = {
      coordinatorWorkerListing: { sidebar: false, board: true },
      coordinatorWorkerListingByProject: {
        "proj-b": { sidebar: true, board: false },
      },
    };
    expect(workerListingFor(settings, "proj-a")).toEqual({ sidebar: false, board: true });
    expect(workerListingFor(settings, "proj-b")).toEqual({ sidebar: true, board: false });

    const { threads: withWorkers, hiddenProjectWorkers } = sidebarThreadsWithWorkers(
      all,
      settings,
      ["proj-conv-1"],
    );
    // Worker in proj-b stays listed because proj-b overrides sidebar: true;
    // workers in proj-a stay unlisted (even with board-only on!).
    expect(withWorkers.map((t) => t.threadId)).toEqual([
      "proj-conv-1",
      "coord-1",
      "thread-1",
      "worker-b",
    ]);
    expect(hiddenProjectWorkers.get("proj-a")).toEqual({ working: 1, attention: 0 });
    expect(withWorkers.find((t) => t.threadId === "coord-1")?.hiddenWorkers).toEqual({
      working: 1,
      attention: 0,
    });

    // Hiding Named coordinators never opts proj-a into worker rows, while
    // keeping eligible listed worker-b once with its owner context.
    const filtered = filterSidebarCoordinatorThreads(withWorkers, {
      onlyCoordinators: false,
      showProjectConversations: true,
      showNamedCoordinators: false,
    });
    expect(filtered.map((t) => t.threadId)).toEqual(["proj-conv-1", "thread-1", "worker-b"]);
    expect(filtered.find((t) => t.threadId === "worker-b")?.coordinatorTitle).toBe(
      "Release coordinator",
    );
  });

  it("persists independent visibility across reloads and reconciles conflicting Only coordinators", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    };
    expect(readSidebarCoordinatorVisibility(storage)).toEqual(
      DEFAULT_SIDEBAR_COORDINATOR_VISIBILITY,
    );
    writeSidebarCoordinatorVisibility(
      { projectConversations: false, namedCoordinators: false },
      storage,
    );
    expect(readSidebarCoordinatorVisibility(storage)).toEqual({
      projectConversations: false,
      namedCoordinators: false,
    });

    // Enabling Only coordinators while both parents are hidden restores both cleanly.
    const reconciled = reconcileCoordinatorFilterChange(
      {
        onlyCoordinators: false,
        visibility: { projectConversations: false, namedCoordinators: false },
      },
      { kind: "only-coordinators", active: true },
    );
    expect(reconciled).toEqual({
      onlyCoordinators: true,
      visibility: { projectConversations: true, namedCoordinators: true },
    });

    // Reset clears everything cleanly.
    expect(reconcileCoordinatorFilterChange(reconciled, { kind: "reset" })).toEqual({
      onlyCoordinators: false,
      visibility: DEFAULT_SIDEBAR_COORDINATOR_VISIBILITY,
    });
  });
});
