import { describe, expect, it } from "vitest";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import {
  groupCoordinatorThreads,
  groupThreadsByCheckout,
  groupThreadsByProject,
  isEligibleProjectConversationProject,
  nestFollowUpThreads,
  orderThreadsByRecency,
  projectConversationShortcutId,
  resolveCoordinatorScope,
  splitAcrossProjectsCoordinators,
  threadsInProject,
} from "./projectThreadGrouping";

const threads: ReadonlyArray<ThreadNavigationItem> = [
  { projectId: "project-a", threadId: "thread-a", title: "Planning" },
  { projectId: "project-gone", threadId: "thread-gone", title: "Orphaned" },
  { threadId: "thread-rootless", title: "Loose chat" },
];

describe("groupThreadsByProject", () => {
  it("files a thread whose Project this mode cannot see with the unfiled threads", () => {
    const grouping = groupThreadsByProject(threads, [{ id: "project-a" }]);

    expect(grouping.byProjectId.get("project-a")).toEqual([threads[0]]);
    expect(grouping.unfiled).toEqual([threads[1], threads[2]]);
  });

  it("answers for one Project exactly as it groups for many", () => {
    expect(threadsInProject(threads, "project-a")).toEqual([threads[0]]);
    expect(threadsInProject(threads, "project-gone")).toEqual([threads[1]]);
  });
});

describe("groupThreadsByCheckout", () => {
  const onMain = { checkoutKind: "existing-worktree", label: "main" } as const;
  const onFeature = { checkoutKind: "managed-worktree", label: "feature/lexer" } as const;

  it("splits nothing while every thread runs in one checkout", () => {
    expect(
      groupThreadsByCheckout([
        { threadId: "a", title: "A", checkoutChip: onMain },
        { threadId: "b", title: "B", checkoutChip: onMain },
      ]),
    ).toBeUndefined();
    expect(groupThreadsByCheckout([{ threadId: "a", title: "A" }])).toBeUndefined();
  });

  it("groups threads by checkout once there are two, with primary checkouts first", () => {
    const groups = groupThreadsByCheckout([
      { threadId: "a", title: "A", checkoutChip: onFeature },
      { threadId: "b", title: "B", checkoutChip: onMain },
      { threadId: "c", title: "C", checkoutChip: onFeature },
    ]);

    expect(
      groups?.map((group) => [group.kind, group.branch, group.threads.map((t) => t.threadId)]),
    ).toEqual([
      ["primary", "main", ["b"]],
      ["worktree", "feature/lexer", ["a", "c"]],
    ]);
  });

  it("names no branch for a thread the host reported no checkout for", () => {
    const groups = groupThreadsByCheckout([
      { threadId: "a", title: "A" },
      { threadId: "b", title: "B", checkoutChip: onFeature },
    ]);

    expect(groups?.[0]).toMatchObject({ kind: "primary", threads: [{ threadId: "a" }] });
    expect(groups?.[0]?.branch).toBeUndefined();
  });
});

describe("orderThreadsByRecency", () => {
  it("puts the newest host-reported update first and keeps untimed threads stable", () => {
    const ordered = orderThreadsByRecency([
      { threadId: "older", title: "Older", updatedAt: "2026-08-10T09:00:00.000Z" },
      { threadId: "untimed-b", title: "Beta" },
      { threadId: "newer", title: "Newer", updatedAt: "2026-08-14T09:00:00.000Z" },
      { threadId: "untimed-a", title: "Alpha" },
    ]);

    expect(ordered.map((thread) => thread.threadId)).toEqual([
      "newer",
      "older",
      "untimed-a",
      "untimed-b",
    ]);
  });
});

describe("nestFollowUpThreads", () => {
  const onMain = { checkoutKind: "existing-worktree", label: "main" } as const;
  const onFeature = { checkoutKind: "managed-worktree", label: "feature/readme" } as const;
  const parent = { threadId: "parent", title: "Redesign", checkoutChip: onMain };
  const other = { threadId: "other", title: "Docs", checkoutChip: onMain };
  const child = { threadId: "child", title: "Add a README", checkoutChip: onFeature };

  it("puts a started task right under the thread that suggested it, even on its own worktree", () => {
    const nesting = nestFollowUpThreads([parent, other, child], new Map([["child", "parent"]]));
    expect(nesting.topLevel.map((thread) => thread.threadId)).toEqual(["parent", "other"]);
    // Grouped by checkout, the worktree child still follows its parent.
    expect(groupThreadsByCheckout(nesting.topLevel)).toBeUndefined();
    expect(nesting.expand(nesting.topLevel).map((thread) => thread.threadId)).toEqual([
      "parent",
      "child",
      "other",
    ]);
  });

  it("leaves a task in place when its parent is not in the list, and never repeats a row", () => {
    expect(nestFollowUpThreads([other, child], new Map([["child", "parent"]])).topLevel).toEqual([
      other,
      child,
    ]);
    const cycle = nestFollowUpThreads(
      [parent, child],
      new Map([
        ["child", "parent"],
        ["parent", "child"],
      ]),
    );
    expect(cycle.expand(cycle.topLevel).map((thread) => thread.threadId)).toEqual([
      "parent",
      "child",
    ]);
  });
});

describe("Project conversations, multi-Project scope, and cross-Project worker folding", () => {
  it("treats only active Code and Work Projects as eligible for permanent Project conversations", () => {
    expect(isEligibleProjectConversationProject({ type: "code", lifecycle: "active" })).toBe(true);
    expect(isEligibleProjectConversationProject({ type: "work", lifecycle: "active" })).toBe(true);
    expect(isEligibleProjectConversationProject({ type: "chat", lifecycle: "active" })).toBe(false);
    expect(isEligibleProjectConversationProject({ type: "code", lifecycle: "archived" })).toBe(
      false,
    );
    expect(isEligibleProjectConversationProject({ type: "work", lifecycle: "archived" })).toBe(
      false,
    );
  });

  it("keeps single-Project coordinators with multiple folders in their Project and moves multi-Project ones to Across Projects without leaking unauthorized Projects", () => {
    const authorized = new Map([
      ["proj-a", "Alpha"],
      ["proj-b", "Beta"],
      ["proj-c", "Gamma"],
    ]);

    const singleProjectMultiFolder = resolveCoordinatorScope(
      {
        coordinator: true,
        projectId: "proj-a",
        coordinatorScopeProjectIds: ["proj-a"],
        coordinatorScopeFolders: ["docs", "web"],
      },
      authorized,
    );
    expect(singleProjectMultiFolder.spansProjects).toBe(false);
    expect(singleProjectMultiFolder.compactLabel).toBeUndefined();

    const twoProjects = resolveCoordinatorScope(
      {
        coordinator: true,
        projectId: "proj-a",
        coordinatorScopeProjectIds: ["proj-a", "proj-b"],
      },
      authorized,
    );
    expect(twoProjects.spansProjects).toBe(true);
    expect(twoProjects.compactLabel).toBe("Alpha, Beta");

    const threeProjectsWithFolder = resolveCoordinatorScope(
      {
        coordinator: true,
        projectId: "proj-a",
        coordinatorScopeProjectIds: ["proj-a", "proj-b", "proj-c"],
        coordinatorScopeFolders: ["shared-specs"],
      },
      authorized,
    );
    expect(threeProjectsWithFolder.spansProjects).toBe(true);
    expect(threeProjectsWithFolder.compactLabel).toBe("Alpha, Beta +1 more · +1 folder");

    // Unauthorized or revoked Project IDs are dropped cleanly.
    const revokedSecondProject = resolveCoordinatorScope(
      {
        coordinator: true,
        projectId: "proj-a",
        coordinatorScopeProjectIds: ["proj-a", "proj-revoked"],
      },
      authorized,
    );
    expect(revokedSecondProject.spansProjects).toBe(false);
    expect(revokedSecondProject.projectIds).toEqual(["proj-a"]);

    // Permanent Project conversations stay dedicated to their own Project.
    const permanent = resolveCoordinatorScope(
      {
        coordinator: true,
        projectConversation: true,
        projectId: "proj-a",
        coordinatorScopeProjectIds: ["proj-a", "proj-b"],
      },
      authorized,
    );
    expect(permanent.spansProjects).toBe(false);
  });

  it("splits multi-Project coordinators and their workers into Across Projects once", () => {
    const authorized = new Map([
      ["proj-a", "Alpha"],
      ["proj-b", "Beta"],
    ]);
    const list: ReadonlyArray<ThreadNavigationItem> = [
      {
        threadId: "coord-across",
        title: "Cross-repo release",
        projectId: "proj-a",
        coordinator: true,
        coordinatorScopeProjectIds: ["proj-a", "proj-b"],
      },
      {
        threadId: "worker-in-b",
        title: "Update Beta schema",
        projectId: "proj-b",
        coordinatorThreadId: "coord-across",
      },
      {
        threadId: "coord-single",
        title: "Alpha triage",
        projectId: "proj-a",
        coordinator: true,
        coordinatorScopeFolders: ["apps/web", "packages/domain"],
      },
      {
        threadId: "ordinary-b",
        title: "Fix Beta docs",
        projectId: "proj-b",
      },
    ];
    const split = splitAcrossProjectsCoordinators(list, authorized);
    expect(split.acrossProjects).toHaveLength(1);
    expect(split.acrossProjects[0]?.coordinator.threadId).toBe("coord-across");
    expect(split.acrossProjects[0]?.workers.map((w) => w.threadId)).toEqual(["worker-in-b"]);
    expect(split.projectThreads.map((t) => t.threadId)).toEqual(["coord-single", "ordinary-b"]);
  });

  it("orders Project conversation first, then named coordinators, then ordinary threads, and never lets a shortcut own workers", () => {
    const shortcut: ThreadNavigationItem = {
      threadId: projectConversationShortcutId("proj-a"),
      title: "Project conversation",
      projectId: "proj-a",
      coordinator: true,
      projectConversation: true,
      projectConversationShortcut: true,
    };
    const named: ThreadNavigationItem = {
      threadId: "coord-1",
      title: "Release coordinator",
      projectId: "proj-a",
      coordinator: true,
    };
    const strayWorker: ThreadNavigationItem = {
      threadId: "worker-1",
      title: "Stray worker",
      projectId: "proj-a",
      coordinatorThreadId: shortcut.threadId,
    };
    const ordinary: ThreadNavigationItem = {
      threadId: "thread-1",
      title: "Ordinary bugfix",
      projectId: "proj-a",
    };
    const grouped = groupCoordinatorThreads([ordinary, named, shortcut, strayWorker]);
    expect(grouped.coordinators.map((g) => g.coordinator.threadId)).toEqual([
      shortcut.threadId,
      "coord-1",
    ]);
    expect(grouped.coordinators[0]?.workers).toEqual([]);
    expect(grouped.others.map((t) => t.threadId)).toEqual(["thread-1", "worker-1"]);
  });

  it("folds cross-Project workers under their visible owner in Projects while keeping destination Project intact and falling back when owner is hidden", () => {
    const projConvA: ThreadNavigationItem = {
      threadId: "proj-conv-a",
      title: "Project conversation",
      projectId: "proj-a",
      coordinator: true,
      projectConversation: true,
    };
    const crossWorker: ThreadNavigationItem = {
      threadId: "worker-b",
      title: "Sync Beta",
      projectId: "proj-b",
      coordinatorThreadId: "proj-conv-a",
      coordinatorTitle: "Project conversation",
    };
    const projects = [{ id: "proj-a" }, { id: "proj-b" }];

    const folded = groupThreadsByProject([projConvA, crossWorker], projects, {
      foldWorkersUnderOwner: true,
    });
    expect(folded.byProjectId.get("proj-a")?.map((t) => t.threadId)).toEqual([
      "proj-conv-a",
      "worker-b",
    ]);
    expect(folded.byProjectId.get("proj-a")?.[1]?.projectId).toBe("proj-b");
    expect(folded.byProjectId.get("proj-b")).toBeUndefined();

    // When owner is hidden, worker appears once under its destination Project.
    const ownerHidden = groupThreadsByProject([crossWorker], projects, {
      foldWorkersUnderOwner: true,
    });
    expect(ownerHidden.byProjectId.get("proj-a")).toBeUndefined();
    expect(ownerHidden.byProjectId.get("proj-b")?.map((t) => t.threadId)).toEqual(["worker-b"]);
  });

  it("fails closed in resolveCoordinatorScope when the authorized Project catalog is empty", () => {
    const scope = resolveCoordinatorScope(
      {
        coordinator: true,
        projectId: "proj-a",
        coordinatorScopeProjectIds: ["proj-a", "proj-b"],
        coordinatorScopeFolders: ["docs"],
      },
      new Map(),
    );
    expect(scope.projectIds).toEqual([]);
    expect(scope.projectNames).toEqual([]);
    expect(scope.spansProjects).toBe(false);
    expect(scope.compactLabel).toBeUndefined();
  });

  it("prevents raw threadId collisions between Code and Work owners across combined grouping helpers", () => {
    const authorized = new Map([
      ["proj-code", "CodeApp"],
      ["proj-work", "WorkDocs"],
    ]);
    const workOwner: ThreadNavigationItem = {
      mode: "work",
      threadId: "shared-owner",
      title: "Work coordinator",
      projectId: "proj-work",
      coordinator: true,
    };
    const codeWorkerCollidingId: ThreadNavigationItem = {
      mode: "code",
      threadId: "shared-owner",
      title: "Code worker with colliding ID",
      projectId: "proj-code",
      coordinatorThreadId: "shared-owner",
    };
    const codeAcrossCoordinator: ThreadNavigationItem = {
      mode: "code",
      threadId: "shared-owner",
      title: "Code release coordinator",
      projectId: "proj-code",
      coordinator: true,
      coordinatorScopeProjectIds: ["proj-code", "proj-work"],
    };
    const workCrossModeWorker: ThreadNavigationItem = {
      mode: "work",
      threadId: "work-child-1",
      title: "Update release checklist",
      projectId: "proj-work",
      coordinatorThreadId: "shared-owner",
      coordinatorMode: "code",
    };

    // 1. groupThreadsByProject never folds a Code worker under a Work owner sharing the same raw threadId.
    const groupedByProject = groupThreadsByProject(
      [workOwner, codeWorkerCollidingId],
      [{ id: "proj-code" }, { id: "proj-work" }],
      { foldWorkersUnderOwner: true },
    );
    expect(groupedByProject.byProjectId.get("proj-code")).toEqual([codeWorkerCollidingId]);
    expect(groupedByProject.byProjectId.get("proj-work")).toEqual([workOwner]);

    // 2. groupCoordinatorThreads keeps same-raw-ID threads separated by mode.
    const groupedInProject = groupCoordinatorThreads([workOwner, codeWorkerCollidingId]);
    expect(groupedInProject.coordinators).toEqual([{ coordinator: workOwner, workers: [] }]);
    expect(groupedInProject.others).toEqual([codeWorkerCollidingId]);

    // 3. splitAcrossProjectsCoordinators never drops a Work coordinator sharing a raw ID with a Code Across Projects coordinator,
    // and only folds workers whose mode-qualified owner matches the Across Projects coordinator.
    const split = splitAcrossProjectsCoordinators(
      [codeAcrossCoordinator, workOwner, workCrossModeWorker],
      authorized,
    );
    expect(split.acrossProjects).toHaveLength(1);
    expect(split.acrossProjects[0]?.coordinator).toBe(codeAcrossCoordinator);
    expect(split.acrossProjects[0]?.workers).toEqual([workCrossModeWorker]);
    expect(split.projectThreads).toEqual([workOwner]);
  });
});
