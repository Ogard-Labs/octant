import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodeCodeRelativePath,
  decodeCodeCheckoutIdentity,
  decodeCodeCheckoutId,
  decodeWorktreeReceiptId,
  decodeCodeThread,
  decodeWindowId,
} from "@octant/contracts";
import {
  type CodeBranchPreview,
  decodeCodeBranchPreview,
  decodeCodeBranchPreviewQuery,
} from "@octant/contracts/code-branch-preview";
import { assessBranchIntegrationProgress, type BranchIntegrationProgress } from "@octant/domain";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import { boardBranchConflicts } from "./boardBranchConflicts";
import { previewBoardBranches, reviewBoardBranches } from "./boardBranchPreview";
import { supportsMergeTreeStrategy } from "./gitCheckoutFixture.test-support";
import { GitObservationPort } from "./gitObservationPort";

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
    rootIdentity: {
      device: "1",
      inode: String(threads.findIndex((item) => item.id === thread.id) + 1),
    },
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
    steps: ["b", "c", "d"].map((pin, index) => ({
      state: "clean" as const,
      commit: pin.repeat(40),
      tree: String(index + 1).repeat(40),
      dependsOn: [],
    })),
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

const gitExecutable = "/usr/bin/git";

function conflictingBranches(format: string) {
  const { root, confinement, temporaryDirectory } = createFakeSandboxConfinement();
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const git = (branch: string, ...args: string[]) =>
    execFileSync(gitExecutable, ["-C", join(root, branch), ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_OPTIONAL_LOCKS: "0",
      },
    }).trim();
  for (const dir of ["main", "expected"])
    git(".", "init", "-q", "--initial-branch=main", `--object-format=${format}`, dir);
  git("main", "config", "user.name", "Octant Test");
  git("main", "config", "user.email", "test@octant.local");
  const edit = (dir: string, branch: string) => {
    writeFileSync(join(root, dir, "shared"), branch);
    if (branch !== "main") writeFileSync(join(root, dir, branch), branch);
    git(dir, "add", ".");
  };
  // Both sides change "shared" and add a file. The last source edits the
  // formatter's version again. Build the expected trees in an unrelated repo.
  const expected: string[] = [];
  for (const branch of ["main", "parser", "formatter", "examples"]) {
    if (branch !== "main")
      git(
        "main",
        "worktree",
        "add",
        "-q",
        "-b",
        branch,
        join(root, branch),
        branch === "examples" ? "formatter" : "main",
      );
    edit(branch, branch);
    git(branch, "commit", "-qm", branch);
    if (branch !== "main") {
      edit("expected", branch);
      expected.push(git("expected", "write-tree"));
    }
  }
  function restart() {
    const { access, resolve } = fixture();
    return {
      ...access,
      git: new GitObservationPort({
        confinement,
        temporaryDirectory,
        gitExecutable,
      }),
      resolve: async (thread: (typeof threads)[number]) => ({
        ...(await resolve(thread)),
        rootPath: join(root, thread.title),
      }),
    };
  }
  const snapshot = () => ({
    refs: git("main", "show-ref"),
    objects: git("main", "cat-file", "--batch-all-objects", "--batch-check=%(objectname)"),
    worktrees: git("main", "worktree", "list", "--porcelain"),
    checkouts: ["main", "parser", "formatter", "examples"].map((branch) => ({
      index: readFileSync(
        git(branch, "rev-parse", "--path-format=absolute", "--git-path", "index"),
      ),
      status: git(branch, "status", "--porcelain", "--untracked-files=all"),
    })),
    temporary: readdirSync(temporaryDirectory),
  });
  return { restart, snapshot, expected };
}

function progressAt(
  { revision, repositoryId }: Extract<CodeBranchPreview, { kind: "preview" }>,
  oid: string,
  steps: BranchIntegrationProgress["steps"],
): BranchIntegrationProgress {
  const destination = {
    checkoutId: decodeCodeCheckoutId(id(70)),
    receiptId: decodeWorktreeReceiptId(id(71)),
    branch: "integration",
  };
  return {
    revision,
    destination,
    steps,
    clean: true,
    control: "active",
    checkout: decodeCodeCheckoutIdentity({
      id: destination.checkoutId,
      repositoryId,
      kind: "managed-worktree",
      availability: "available",
      head: { kind: "branch", name: destination.branch, oid },
      ownershipReceiptId: destination.receiptId,
      observedAt: now,
    }),
  };
}

describe("Board branch preview", () => {
  it.skipIf(!supportsMergeTreeStrategy(gitExecutable)).each(["sha1", "sha256"])(
    "rebuilds a reviewed %s resolution and its dependent tree after a restart without changing Git",
    async (format) => {
      const { restart, snapshot, expected } = conflictingBranches(format);
      const before = snapshot();
      const [parser, formatter, examples] = query.sources;
      const [firstTree, resolvedTree, finalTree] = expected;
      if (!parser || !formatter || !examples || !firstTree || !resolvedTree || !finalTree)
        throw new Error("Missing source or expected tree");
      const parent = "1".repeat(firstTree.length);
      const repair = { threadId: formatter.threadId, parent, attempt: 2, favor: "theirs" } as const;
      expect(await previewBoardBranches(query, restart())).toMatchObject({
        kind: "refused",
        step: 2,
      });
      expect(
        await reviewBoardBranches(query, restart(), { ...repair, favor: "ours" }),
      ).toMatchObject({
        kind: "refused",
        step: 3,
      });
      const reviewed = await reviewBoardBranches(query, restart(), repair);
      if (reviewed.kind !== "checked") throw new Error(reviewed.message);
      const { revision } = reviewed.preview;
      expect([...reviewed.trees]).toEqual([
        [parser.threadId, { kind: "simulated", tree: firstTree, previousTree: undefined }],
        [
          formatter.threadId,
          { kind: "resolution", tree: resolvedTree, revision, parent, attempt: 2 },
        ],
        [examples.threadId, { kind: "simulated", tree: finalTree, previousTree: resolvedTree }],
      ]);
      expect(reviewed.preview.sources[2]?.dependsOn).toEqual([2]);
      let head = reviewed.preview.base.commit;
      const steps = reviewed.preview.sources.map((source, index) => {
        const tree = expected[index];
        if (!tree) throw new Error("Missing expected tree");
        const commit = String(index + 1).repeat(firstTree.length);
        const parents = [head, source.commit];
        head = commit;
        const attempt = index === 1 ? 2 : 1;
        return {
          kind: "merged" as const,
          threadId: source.threadId,
          commit,
          parents,
          tree,
          attempt,
          check: { attempt, commit, revision, result: "passed" as const },
        };
      });
      const [first, resolved, last] = steps;
      if (!first || !resolved || !last) throw new Error("Missing observations");
      for (let replay = 0; replay < 2; replay++) {
        const fresh = await reviewBoardBranches(
          { ...query, expectedRevision: revision },
          restart(),
          repair,
        );
        expect(fresh).toEqual(reviewed);
        const assess = (evidence: BranchIntegrationProgress["steps"], oid = last.commit) =>
          assessBranchIntegrationProgress(fresh, progressAt(reviewed.preview, oid, evidence));
        expect(assess([], reviewed.preview.base.commit)).toEqual({
          kind: "refused",
          reason: "selection",
        });
        expect(assess([first], parent)).toEqual({ kind: "remaining", step: 2, head: parent });
        expect(
          assess(
            [first, { ...resolved, check: { ...resolved.check, result: "interrupted" } }],
            resolved.commit,
          ),
        ).toMatchObject({ kind: "held", reason: "interrupted", step: 2 });
        expect(assess([first, { ...resolved, tree: firstTree }, last])).toMatchObject({
          kind: "refused",
          step: 2,
        });
        expect(assess([first, resolved, { ...last, tree: resolvedTree }])).toMatchObject({
          kind: "refused",
          step: 3,
        });
        expect(assess(steps)).toEqual({ kind: "verified", head: last.commit });
      }
      expect(snapshot()).toEqual(before);
    },
  );

  it("requires the same conflict choice, parent, attempt and complete replay on recheck", async () => {
    const { access, previewBranchOrder } = fixture();
    const [first, second] = query.sources;
    if (!first || !second) throw new Error("Missing source");
    const choice = {
      threadId: second.threadId,
      parent: "e".repeat(40),
      attempt: 2,
      favor: "ours",
    } as const;
    const { steps } = await previewBranchOrder();
    const resolved = { kind: "resolved", resolution: { step: 2, favor: "ours" }, steps } as const;
    const simulate = vi.fn<typeof access.git.previewBranchOrder>(async () => resolved);
    const host = { ...access, git: { ...access.git, previewBranchOrder: simulate } };
    const review = await reviewBoardBranches(query, host, choice);
    if (review.kind !== "checked") throw new Error(review.message);
    const recheck = { ...query, expectedRevision: review.preview.revision };
    for (const changed of [
      undefined,
      { ...choice, threadId: first.threadId },
      { ...choice, parent: "9".repeat(40) },
      { ...choice, attempt: 3 },
      { ...choice, favor: "theirs" as const },
    ])
      expect(await reviewBoardBranches(recheck, host, changed)).toMatchObject({ kind: "refused" });
    for (const invalid of [
      { attempt: 0 },
      { parent: "" },
      { parent: "0".repeat(40) },
      { parent: "b".repeat(64) },
    ])
      expect(await reviewBoardBranches(query, host, { ...choice, ...invalid })).toMatchObject({
        kind: "refused",
      });
    expect(simulate).toHaveBeenCalledOnce();
    for (const index of [0, 1, 2]) {
      simulate.mockResolvedValueOnce({
        ...resolved,
        steps: steps.map((step, i) => (i === index ? { ...step, tree: "9".repeat(40) } : step)),
      });
      expect(await reviewBoardBranches(recheck, host, choice)).toMatchObject({ kind: "refused" });
    }
    for (const resolution of [
      { step: 3, favor: "ours" },
      { step: 2, favor: "theirs" },
    ] as const) {
      simulate.mockResolvedValueOnce({ ...resolved, resolution });
      expect(await reviewBoardBranches(query, host, choice)).toMatchObject({ kind: "refused" });
    }
    expect(await reviewBoardBranches(query, access, choice)).toMatchObject({ kind: "refused" });
    expect(await previewBoardBranches(query, host)).toMatchObject({ kind: "refused" });
  });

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
  it("invalidates the reviewed selection if a worktree is replaced between requests", async () => {
    const { access, resolve, previewBranchOrder } = fixture();
    const managed = (receipt: number) => ({
      ...access,
      checkout: (thread: (typeof threads)[number]) =>
        decodeCodeCheckoutIdentity({
          ...access.checkout(thread),
          kind: "managed-worktree",
          ownershipReceiptId: id(receipt + 10 * threads.indexOf(thread)),
        }),
    });
    const result = await previewBoardBranches(query, managed(50));
    if (result.kind !== "preview") throw new Error(result.message);
    const recheck = { ...query, expectedRevision: result.revision };
    for (const replacement of [
      access,
      managed(51),
      {
        ...managed(50),
        git: {
          ...access.git,
          observeIntegrationSource: async (
            ...args: Parameters<typeof access.git.observeIntegrationSource>
          ) => {
            const result = await access.git.observeIntegrationSource(...args);
            return result && { ...result, commonDirectory: "/other/.git" };
          },
        },
      },
      {
        ...managed(50),
        resolve: async (thread: (typeof threads)[number]) => ({
          ...(await resolve(thread)),
          rootPath: `/moved/${thread.title}`,
        }),
      },
      ...[{ device: "2" }, { inode: "99" }].map((change) => ({
        ...managed(50),
        resolve: async (thread: (typeof threads)[number]) => {
          const original = await resolve(thread);
          return thread.title === "formatter"
            ? { ...original, rootIdentity: { ...original.rootIdentity, ...change } }
            : original;
        },
      })),
    ]) {
      expect(await previewBoardBranches(recheck, replacement)).toMatchObject({
        kind: "refused",
        message: expect.stringContaining("reviewed selection"),
      });
    }
    expect(previewBranchOrder).toHaveBeenCalledOnce();
  });

  it("rejects separate paths to the same physical worktree before reading Git", async () => {
    const { access, resolve, observeIntegrationSource } = fixture();
    const result = await previewBoardBranches(query, {
      ...access,
      resolve: async (thread) => ({
        ...(await resolve(thread)),
        rootIdentity: { device: "1", inode: "42" },
      }),
    });
    expect(result).toMatchObject({ kind: "refused", step: 2 });
    expect(observeIntegrationSource).not.toHaveBeenCalled();
  });

  it("binds Recheck to the ordered results even when the source pins stay the same", async () => {
    const { access, previewBranchOrder } = fixture();
    const reviewed = await previewBoardBranches(query, access);
    if (reviewed.kind !== "preview") throw new Error(reviewed.message);
    const { steps } = await previewBranchOrder();
    const [first, second, third] = steps;
    if (!first || !second || !third) throw new Error("Missing fixture step");
    const reordered = steps.map(({ tree, dependsOn, commit, state }) => ({
      dependsOn,
      tree,
      commit,
      state,
    }));
    previewBranchOrder.mockResolvedValueOnce({ kind: "checked", steps: reordered });
    expect(
      await previewBoardBranches({ ...query, expectedRevision: reviewed.revision }, access),
    ).toEqual(reviewed);
    for (const replacement of [
      { ...second, tree: "e".repeat(40) },
      { ...second, dependsOn: [1] },
      { state: "included" as const, commit: second.commit, dependsOn: [] },
    ]) {
      const git = {
        ...access.git,
        previewBranchOrder: async () => ({
          kind: "checked" as const,
          steps: [first, replacement, third],
        }),
      };
      const fresh = await previewBoardBranches(query, { ...access, git });
      expect(fresh.kind).toBe("preview");
      expect(fresh).not.toHaveProperty("revision", reviewed.revision);
      expect(
        await previewBoardBranches(
          { ...query, expectedRevision: reviewed.revision },
          { ...access, git },
        ),
      ).toMatchObject({ kind: "refused" });
    }
  });

  it("never returns a partial, misordered or contradictory simulation as a clean preview", async () => {
    const { access, previewBranchOrder } = fixture();
    const { steps } = await previewBranchOrder();
    const [first, second, third] = steps;
    if (!first || !second || !third) throw new Error("Missing fixture step");
    const partial = steps.slice();
    delete partial[1];
    for (const invalid of [
      partial,
      [first, third, second],
      [first, { ...second, tree: "" }, third],
      [first, { ...second, tree: "0".repeat(40) }, third],
      [first, { ...second, dependsOn: [4] }, third],
      [first, { ...second, dependsOn: [3] }, third],
    ]) {
      const git = {
        ...access.git,
        previewBranchOrder: async () => ({ kind: "checked" as const, steps: invalid }),
      };
      expect(await previewBoardBranches(query, { ...access, git })).toMatchObject({
        kind: "refused",
        step: 2,
      });
    }
  });

  it("does not name a conflict outside the reviewed order", async () => {
    const { access } = fixture();
    const git = {
      ...access.git,
      previewBranchOrder: async () => ({ kind: "conflict" as const, step: 4 }),
    };
    const result = await previewBoardBranches(query, { ...access, git });
    expect(result.kind).toBe("refused");
    expect(result).not.toHaveProperty("step");
  });

  it("rechecks the listed thread's eligibility and binding after simulating the order", async () => {
    for (const change of [
      { markedDoneAt: now },
      { checkoutId: id(99) },
      { version: 2 },
      { executionPolicy: "plan" },
    ]) {
      const { access, previewBranchOrder } = fixture();
      const listed = async () =>
        previewBranchOrder.mock.calls.length === 0
          ? threads
          : threads.map((thread, index) =>
              index === 1 ? decodeCodeThread({ ...thread, ...change }) : thread,
            );
      expect(await previewBoardBranches(query, { ...access, listed })).toMatchObject({
        kind: "refused",
        step: 2,
      });
    }
  });

  it("requires a current worktree identity and a known common Git directory", async () => {
    const { access, resolve, observeIntegrationSource, previewBranchOrder } = fixture();
    expect(
      await previewBoardBranches(query, {
        ...access,
        resolve: async (thread) => {
          const { rootPath, rootIdentity } = await resolve(thread);
          return { rootPath, rootIdentity };
        },
      }),
    ).toMatchObject({ kind: "refused", step: 1 });
    expect(observeIntegrationSource).not.toHaveBeenCalled();
    const git = {
      ...access.git,
      observeIntegrationSource: async (path: string, base: string, branch: string) => ({
        ...(await observeIntegrationSource(path, base, branch)),
        commonDirectory: "",
      }),
    };
    expect(await previewBoardBranches(query, { ...access, git })).toMatchObject({
      kind: "refused",
      step: 1,
    });
    expect(previewBranchOrder).not.toHaveBeenCalled();
  });

  it("rebuilds the next step from a restarted host only after it rechecks all reviewed inputs", async () => {
    const reviewed = await previewBoardBranches(query, fixture().access);
    if (reviewed.kind !== "preview") throw new Error(reviewed.message);
    const first = reviewed.sources[0];
    if (!first) throw new Error("Missing fixture source");
    const commit = "e".repeat(40);
    const tree = "1".repeat(40);
    const progress = progressAt(reviewed, commit, [
      {
        kind: "merged",
        threadId: first.threadId,
        commit,
        parents: [reviewed.base.commit, first.commit],
        tree,
        attempt: 1,
        check: { attempt: 1, commit, revision: reviewed.revision, result: "passed" },
      },
    ]);
    const recheck = { ...query, expectedRevision: reviewed.revision };
    const recover = async (access: Parameters<typeof previewBoardBranches>[1]) =>
      assessBranchIntegrationProgress(
        await reviewBoardBranches(recheck, access),
        structuredClone(progress),
      );
    expect(await recover(fixture().access)).toEqual({ kind: "remaining", step: 2, head: commit });
    const changed = "9".repeat(40);
    expect(
      assessBranchIntegrationProgress(await reviewBoardBranches(recheck, fixture().access), {
        ...progress,
        steps: progress.steps.map((step) => ({ ...step, tree: changed, reviewedTree: changed })),
      }),
    ).toEqual({ kind: "refused", reason: "evidence", step: 1 });
    const { access, observeIntegrationSource } = fixture();
    const moved = {
      ...access,
      git: {
        ...access.git,
        observeIntegrationSource: async (root: string, branch: string, name: string) => {
          const read = await observeIntegrationSource(root, branch, name);
          return name === "examples"
            ? {
                ...read,
                commit: "2".repeat(40),
                worktree: {
                  ...read.worktree,
                  head: { ...read.worktree.head, oid: "2".repeat(40) },
                },
              }
            : read;
        },
      },
    };
    for (const lost of [moved, { ...access, current: () => false }]) {
      expect(await recover(lost)).toEqual({ kind: "refused", reason: "selection" });
    }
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

describe("Board branch conflicts", () => {
  const selection = { projectId: query.projectId, sources: query.sources };
  const shared = "src/shared.ts";
  function scanFixture() {
    const { access, current, observeIntegrationSource, resolve } = fixture();
    const branchChangePaths = vi.fn(async (path: string) =>
      path.endsWith("examples")
        ? ["other"]
        : [shared, "compatible", "../escape", "C:/private", "control\nname"],
    );
    const previewBranchOrder = vi.fn(async () => ({
      kind: "conflict" as const,
      step: 2,
      paths: [shared, "private/unrelated", shared, "../escape", "C:/private", "control\nname"],
    }));
    const scope = {
      ...access,
      resolve: async (thread: (typeof threads)[number]) => ({
        ...(await resolve(thread)),
        rootIdentity: { device: "1", inode: String(threads.indexOf(thread)) },
      }),
      git: { observeIntegrationSource, branchChangePaths, previewBranchOrder },
    };
    return {
      scope,
      current,
      resolve,
      previewBranchOrder,
      branchChangePaths,
      observeIntegrationSource,
    };
  }

  it("checks only overlapping pairs, reports confirmed shared paths once and rechecks both pins", async () => {
    const { scope, previewBranchOrder, observeIntegrationSource } = scanFixture();
    expect(await boardBranchConflicts(selection, scope)).toEqual([
      {
        baseBranch: "main",
        threads: query.sources.slice(0, 2).map((row) => row.threadId),
        paths: [shared],
      },
    ]);
    expect(previewBranchOrder).toHaveBeenCalledExactlyOnceWith(
      "/workspace/parser",
      base,
      ["b".repeat(40), "c".repeat(40)],
      scope.signal,
      "pair",
    );
    expect(observeIntegrationSource).toHaveBeenCalledTimes(5);
  });

  it("skips pairs without a recheckable root or a known Git directory", async () => {
    const { scope, observeIntegrationSource, previewBranchOrder, branchChangePaths } =
      scanFixture();
    expect(
      await boardBranchConflicts(selection, {
        ...scope,
        resolve: async (thread) => {
          const { rootPath, rootIdentity } = await scope.resolve(thread);
          return { rootPath, rootIdentity };
        },
      }),
    ).toEqual([]);
    expect(observeIntegrationSource).not.toHaveBeenCalled();
    const git = {
      ...scope.git,
      observeIntegrationSource: async (root: string, base: string, branch: string) => ({
        ...(await observeIntegrationSource(root, base, branch)),
        commonDirectory: "",
      }),
    };
    expect(await boardBranchConflicts(selection, { ...scope, git })).toEqual([]);
    expect(branchChangePaths).not.toHaveBeenCalled();
    expect(previewBranchOrder).not.toHaveBeenCalled();
  });

  it("drops a warning when a listed source changes under the same thread ID", async () => {
    for (const change of [
      { markedDoneAt: now },
      { checkoutId: id(99) },
      { version: 2 },
      { deliveryTarget: { ...threads[1]?.deliveryTarget, proposedBaseBranch: "release" } },
    ]) {
      const { scope, previewBranchOrder } = scanFixture();
      const listed = async () =>
        previewBranchOrder.mock.calls.length === 0
          ? threads
          : threads.map((thread, index) =>
              index === 1 ? decodeCodeThread({ ...thread, ...change }) : thread,
            );
      expect(await boardBranchConflicts(selection, { ...scope, listed })).toEqual([]);
      expect(previewBranchOrder).toHaveBeenCalledOnce();
    }
  });

  it("skips duplicate physical roots and caps a fully overlapping pass at three pairs", async () => {
    const { scope, previewBranchOrder, branchChangePaths } = scanFixture();
    branchChangePaths.mockResolvedValue([shared]);
    expect(
      await boardBranchConflicts(selection, {
        ...scope,
        resolve: async (thread) => ({
          ...(await scope.resolve(thread)),
          rootIdentity: { device: "1", inode: "1" },
        }),
      }),
    ).toEqual([]);
    expect(previewBranchOrder).not.toHaveBeenCalled();
    const extra = decodeCodeThread({
      ...threads[0],
      title: "extra",
      id: id(70),
      checkoutId: id(71),
    });
    const sources = [
      ...selection.sources,
      { threadId: extra.id, checkoutId: extra.checkoutId, branch: extra.title },
    ];
    const warnings = await boardBranchConflicts(
      { ...selection, sources },
      {
        ...scope,
        listed: async () => [...threads, extra],
      },
    );
    expect(previewBranchOrder).toHaveBeenCalledTimes(3);
    expect(warnings).toHaveLength(3);
  });

  it("never probes closed, missing or mixed scopes, or sources with different delivery bases", async () => {
    const { scope, resolve } = scanFixture();
    for (const changes of [
      { canAccessProject: () => false },
      { currentThread: () => false },
      { listed: async () => threads.slice(0, 1) },
      ...[
        { repositoryId: `repo_${"d".repeat(64)}` },
        { deliveryTarget: { ...threads[1]?.deliveryTarget, proposedBaseBranch: "release" } },
        { markedDoneAt: now },
      ].map((change) => ({
        listed: async () =>
          threads
            .slice(0, 2)
            .map((thread, index) =>
              index === 0 ? thread : decodeCodeThread({ ...thread, ...change }),
            ),
      })),
    ]) {
      expect(await boardBranchConflicts(selection, { ...scope, ...changes })).toEqual([]);
    }
    expect(resolve).not.toHaveBeenCalled();
  });

  it("drops dirty, moved and revoked evidence, including changes after the simulation", async () => {
    for (const state of [
      "dirty",
      "dirtied",
      "moved",
      "base",
      "revoked",
      "busy",
      "root",
      "directory",
    ]) {
      const { scope, current, observeIntegrationSource, previewBranchOrder } = scanFixture();
      const simulated = () => previewBranchOrder.mock.calls.length !== 0;
      const read = async (path: string, name: string, branch: string) => {
        const observed = await observeIntegrationSource(path, name, branch);
        if (branch !== "formatter") return observed;
        if (state === "dirty" || (state === "dirtied" && simulated())) {
          return {
            ...observed,
            worktree: {
              ...observed.worktree,
              status: [{ path: decodeCodeRelativePath("untracked"), index: "?", worktree: "?" }],
            },
          };
        }
        if (state === "directory") return { ...observed, commonDirectory: "/other/.git" };
        if (!simulated()) return observed;
        if (state === "base") return { ...observed, base: "e".repeat(40) };
        if (state === "moved") {
          const commit = "e".repeat(40);
          return {
            ...observed,
            commit,
            worktree: { ...observed.worktree, head: { ...observed.worktree.head, oid: commit } },
          };
        }
        if (state === "revoked") current.mockReturnValue(false);
        return observed;
      };
      expect(
        await boardBranchConflicts(selection, {
          ...scope,
          listed: async () => (state === "busy" && simulated() ? threads.slice(1) : threads),
          resolve: async (thread) => ({
            ...(await scope.resolve(thread)),
            current: () => state !== "root" || !simulated(),
          }),
          git: { ...scope.git, observeIntegrationSource: read },
        }),
        state,
      ).toEqual([]);
      expect(previewBranchOrder).toHaveBeenCalledTimes(
        ["dirty", "directory"].includes(state) ? 0 : 1,
      );
    }
  });
});
