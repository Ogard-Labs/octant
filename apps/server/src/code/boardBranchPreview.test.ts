import {
  decodeCodeRelativePath,
  decodeCodeCheckoutIdentity,
  decodeCodeThread,
  decodeWindowId,
} from "@octant/contracts";
import {
  decodeCodeBranchPreview,
  decodeCodeBranchPreviewQuery,
} from "@octant/contracts/code-branch-preview";
import { describe, expect, it, vi } from "vitest";
import { previewBoardBranches } from "./boardBranchPreview";

const id = (number: number) => `10000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const now = "2026-07-20T22:00:00.000Z";
const query = decodeCodeBranchPreviewQuery({
  projectId: id(1),
  baseBranch: "main",
  acceptanceCriteria: "Parse, format and run examples.",
  sources: ["parser", "formatter", "examples"].map((branch, index) => ({
    branch,
    threadId: id(10 + index),
    checkoutId: id(20 + index),
  })),
});
const threads = query.sources.map((source) =>
  decodeCodeThread({
    id: source.threadId,
    projectId: query.projectId,
    bindingRevisionId: id(2),
    repositoryId: `repo_${"b".repeat(64)}`,
    checkoutId: source.checkoutId,
    title: source.branch,
    lifecycle: "active",
    providerInstanceId: id(3),
    modelId: "model",
    executionPolicy: "full-access",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: source.branch,
      remoteName: "origin",
      proposedBaseRepository: "owner/repository",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  }),
);
const base = "a".repeat(40);
function fixture() {
  const current = vi.fn(() => true);
  const resolve = vi.fn(async (thread: (typeof threads)[number]) => ({
    rootPath: `/workspace/${thread.title}`,
    current,
  }));
  const observeIntegrationSource = vi.fn(async (_root: string, _base: string, branch: string) => {
    const commit = (branch === "parser" ? "b" : branch === "formatter" ? "c" : "d").repeat(40);
    return {
      commonDirectory: "/workspace/.git",
      base,
      commit,
      worktree: { head: { kind: "branch" as const, name: branch, oid: commit }, status: [] },
    };
  });
  const previewBranchOrder = vi.fn(async () => ({
    kind: "checked" as const,
    steps: threads.map(() => ({ state: "clean" as const, dependsOn: [] })),
  }));
  const access: Parameters<typeof previewBoardBranches>[1] = {
    windowId: decodeWindowId(id(90)),
    signal: new AbortController().signal,
    current,
    canAccessProject: () => true,
    listed: async () => threads,
    currentThread: () => true,
    checkout: (thread) =>
      decodeCodeCheckoutIdentity({
        id: thread.checkoutId,
        repositoryId: thread.repositoryId,
        kind: "existing-worktree",
        availability: "available",
        head: { kind: "branch", name: thread.title, oid: "f".repeat(40) },
        observedAt: now,
      }),
    resolve,
    git: { observeIntegrationSource, previewBranchOrder },
  };
  return { access, resolve, current, observeIntegrationSource, previewBranchOrder };
}

describe("Board branch preview", () => {
  it("pins fresh local commits in the chosen order and rechecks all sources after the simulation", async () => {
    const { access, observeIntegrationSource, previewBranchOrder } = fixture();
    const result = decodeCodeBranchPreview(await previewBoardBranches(query, access));
    expect(result).toMatchObject({
      kind: "preview",
      base: { branch: "main", commit: base },
      sources: query.sources.map((source, index) => ({
        ...source,
        commit: ["b", "c", "d"][index]?.repeat(40),
      })),
    });
    expect(previewBranchOrder).toHaveBeenCalledWith(
      "/workspace/parser",
      base,
      ["b", "c", "d"].map((c) => c.repeat(40)),
      access.signal,
    );
    expect(observeIntegrationSource).toHaveBeenCalledTimes(6);
    if (result.kind !== "preview") throw new Error(result.message);
    const recheck = { ...query, expectedRevision: result.revision };
    expect(await previewBoardBranches(recheck, access)).toEqual(result);
    for (const changes of [
      { acceptanceCriteria: "New checks" },
      { sources: query.sources.toReversed() },
    ]) {
      expect(await previewBoardBranches({ ...recheck, ...changes }, access)).toMatchObject({
        kind: "refused",
      });
    }
    expect(
      await previewBoardBranches(recheck, { ...access, windowId: decodeWindowId(id(91)) }),
    ).toMatchObject({ kind: "refused" });
    expect(previewBranchOrder).toHaveBeenCalledTimes(2);
  });
  it("refuses missing, closed, mixed or duplicate choices before resolving any root", async () => {
    const { access, resolve } = fixture();
    for (const changes of [
      { lifecycle: "archived" as const },
      { markedDoneAt: now },
      { completedAt: now },
      { projectId: id(4) },
      { repositoryId: `repo_${"d".repeat(64)}` },
    ]) {
      const listed = async () =>
        threads.map((thread, index) =>
          index === 1 ? decodeCodeThread({ ...thread, ...changes }) : thread,
        );
      expect(await previewBoardBranches(query, { ...access, listed })).toMatchObject({
        kind: "refused",
        step: 2,
      });
    }
    expect(
      await previewBoardBranches(query, { ...access, listed: async () => threads.slice(0, 1) }),
    ).toMatchObject({ kind: "refused", step: 2 });
    expect(
      await previewBoardBranches(
        { ...query, sources: [...query.sources, ...query.sources] },
        access,
      ),
    ).toMatchObject({ kind: "refused", step: 4 });
    expect(await previewBoardBranches(query, { ...access, current: () => false })).toMatchObject({
      kind: "refused",
    });
    expect(await previewBoardBranches({ ...query, baseBranch: "parser" }, access)).toMatchObject({
      kind: "refused",
      step: 1,
    });
    expect(resolve).not.toHaveBeenCalled();
  });
  it("explains how to open an out-of-scope Project without inspecting its branches", async () => {
    const { access, resolve } = fixture();
    const listed = vi.fn(access.listed);
    expect(
      await previewBoardBranches(query, { ...access, listed, canAccessProject: () => false }),
    ).toMatchObject({
      kind: "refused",
      message: expect.stringContaining("Open this Project in a pane"),
    });
    expect(listed).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });
  it("discards a conflict if a commit moves or the source stops being eligible during simulation", async () => {
    for (const move of [true, false]) {
      const { access, observeIntegrationSource } = fixture();
      let simulated = false;
      const git = {
        previewBranchOrder: async () => {
          simulated = true;
          return { kind: "conflict" as const, step: 3 };
        },
        observeIntegrationSource: async (root: string, baseName: string, branch: string) => {
          const read = await observeIntegrationSource(root, baseName, branch);
          return simulated && move ? { ...read, commit: "1".repeat(40) } : read;
        },
      };
      const listed = async () => (simulated && !move ? threads.slice(1) : threads);
      expect(await previewBoardBranches(query, { ...access, listed, git })).toMatchObject({
        kind: "refused",
        message: expect.stringMatching(move ? /commit|moved/ : /no longer available/),
      });
      expect(observeIntegrationSource).toHaveBeenCalledTimes(6);
    }
  });
  it("refuses a lost binding, missing refs, changed Git directory or dirty source without checking merges", async () => {
    const { access, observeIntegrationSource, previewBranchOrder } = fixture();
    for (const changes of [
      { base: undefined },
      { commit: undefined },
      { commonDirectory: "/another/.git" },
    ]) {
      const git = {
        ...access.git,
        observeIntegrationSource: async (root: string, baseName: string, branch: string) => {
          const read = await observeIntegrationSource(root, baseName, branch);
          return branch === "formatter" ? { ...read, ...changes } : read;
        },
      };
      expect(await previewBoardBranches(query, { ...access, git })).toMatchObject({
        kind: "refused",
      });
    }
    const git = {
      ...access.git,
      observeIntegrationSource: async (root: string, baseName: string, branch: string) => {
        const read = await observeIntegrationSource(root, baseName, branch);
        return {
          ...read,
          worktree: {
            ...read.worktree,
            status: [{ index: "?", worktree: "?", path: decodeCodeRelativePath("new.txt") }],
          },
        };
      },
    };
    expect(await previewBoardBranches(query, { ...access, git })).toMatchObject({
      kind: "refused",
      step: 1,
      message: expect.stringContaining("uncommitted"),
    });
    expect(
      await previewBoardBranches(query, { ...access, currentThread: () => false }),
    ).toMatchObject({ kind: "refused" });
    expect(previewBranchOrder).not.toHaveBeenCalled();
  });
  it("rejects a moved source or base, loss of access, conflict or unknown result during preview", async () => {
    const { access, observeIntegrationSource, previewBranchOrder, current } = fixture();
    for (const changes of [{ commit: "1".repeat(40) }, { base: "2".repeat(40) }]) {
      let checked = false;
      const git = {
        previewBranchOrder: async () => {
          checked = true;
          return previewBranchOrder();
        },
        observeIntegrationSource: async (root: string, baseName: string, branch: string) => {
          const read = await observeIntegrationSource(root, baseName, branch);
          return checked ? { ...read, ...changes } : read;
        },
      };
      expect(await previewBoardBranches(query, { ...access, git })).toMatchObject({
        kind: "refused",
        message: expect.stringMatching(/commit|moved/),
      });
    }
    for (const result of [undefined, { kind: "conflict" as const, step: 3 }]) {
      const git = { ...access.git, previewBranchOrder: async () => result };
      expect(await previewBoardBranches(query, { ...access, git })).toMatchObject({
        kind: "refused",
        ...(result ? { step: 3 } : {}),
      });
    }
    const git = {
      ...access.git,
      previewBranchOrder: async () => {
        current.mockReturnValue(false);
        return previewBranchOrder();
      },
    };
    expect(await previewBoardBranches(query, { ...access, git })).toMatchObject({
      kind: "refused",
    });
  });
});
