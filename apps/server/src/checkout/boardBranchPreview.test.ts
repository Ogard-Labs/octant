import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodeCodeRelativePath,
  decodeCodeCheckoutIdentity,
  decodeCodeCheckoutId,
  decodeWorktreeReceiptId,
  decodeThreadWithCheckout,
  decodeWindowId,
} from "@octant/contracts";
import {
  type CodeBranchPreview,
  decodeCodeBranchPreview,
  decodeCodeBranchPreviewQuery,
} from "@octant/contracts/code-branch-preview";
import {
  assessBranchIntegrationProgress,
  type BranchIntegrationProgress,
  type BranchIntegrationRecheck,
} from "@octant/domain";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import { boardBranchConflicts } from "./boardBranchConflicts";
import { previewBoardBranches, reviewBoardBranches } from "./boardBranchPreview";
import { supportsMergeTreeStrategy } from "./gitCheckoutFixture.test-support";
import { GitObservationPort } from "./gitObservationPort";

const id = (number: number) => `10000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const now = "2026-07-20T22:00:00.000Z";
function branchQuery(...branches: string[]) {
  return decodeCodeBranchPreviewQuery({
    projectId: id(1),
    baseBranch: "main",
    acceptanceCriteria: "Parse, format and run examples.",
    sources: branches.map((branch, index) => ({
      branch,
      threadId: id(10 + index),
      checkoutId: id(20 + index),
    })),
  });
}
const query = branchQuery("parser", "formatter", "examples");
const sixBranches = branchQuery("parser", "formatter", "api", "docs", "style", "examples");
const branchThread = (source: (typeof query.sources)[number]) =>
  decodeThreadWithCheckout({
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
  });
const threads = query.sources.map(branchThread);
const base = "a".repeat(40);
function fixture(selected = threads, receipts: Readonly<Record<string, number>> = {}) {
  const current = vi.fn(() => true);
  const resolve = vi.fn(async (thread: (typeof threads)[number]) => ({
    rootPath: `/workspace/${thread.title}`,
    rootIdentity: {
      device: "1",
      inode: String(selected.findIndex((item) => item.id === thread.id) + 1),
    },
    current,
  }));
  const pin = (index: number) => ("bcdef9"[index] ?? "d").repeat(40);
  const observeIntegrationSource = vi.fn(async (_root: string, _base: string, branch: string) => {
    const commit = pin(selected.findIndex((thread) => thread.title === branch));
    return {
      commonDirectory: "/workspace/.git",
      base,
      commit,
      worktree: { head: { kind: "branch" as const, name: branch, oid: commit }, status: [] },
    };
  });
  const previewBranchOrder = vi.fn(async () => ({
    kind: "checked" as const,
    steps: selected.map((_, index) => ({
      state: "clean" as const,
      commit: pin(index),
      tree: String(index + 1).repeat(40),
      dependsOn: [],
    })),
  }));
  const access: Parameters<typeof previewBoardBranches>[1] = {
    windowId: decodeWindowId(id(90)),
    signal: new AbortController().signal,
    current,
    canAccessProject: () => true,
    listed: async () => selected,
    currentThread: () => true,
    checkout: (thread) => {
      const receipt = receipts[thread.title];
      return decodeCodeCheckoutIdentity({
        id: thread.checkoutId,
        repositoryId: thread.repositoryId,
        ...(receipt === undefined
          ? { kind: "existing-worktree" }
          : { kind: "managed-worktree", ownershipReceiptId: id(receipt) }),
        availability: "available",
        head: { kind: "branch", name: thread.title, oid: "f".repeat(40) },
        observedAt: now,
      });
    },
    resolve,
    git: { observeIntegrationSource, previewBranchOrder },
  };
  return { access, resolve, current, observeIntegrationSource, previewBranchOrder };
}

const gitExecutable = "/usr/bin/git";
const managedReceipts = { parser: 51, style: 55 };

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
  const edit = (dir: string, branch: string, shared: boolean) => {
    if (shared) writeFileSync(join(root, dir, "shared"), branch);
    if (branch !== "main") writeFileSync(join(root, dir, branch), branch);
    git(dir, "add", ".");
  };
  edit("main", "main", true);
  git("main", "commit", "-qm", "main");
  // Build the expected trees independently in an unrelated repository.
  function source(branch: string, from: string, shared = false) {
    git("main", "worktree", "add", "-q", "-b", branch, join(root, branch), from);
    edit(branch, branch, shared);
    git(branch, "commit", "-qm", branch);
    edit("expected", branch, shared);
    return git("expected", "write-tree");
  }
  const parser = source("parser", "main", true);
  const formatter = source("formatter", "main", true);
  const api = source("api", "parser");
  // Selecting docs before style brings in both at step four. Only examples
  // edits the formatter's version of shared again, after that included step.
  source("style", "formatter");
  const docs = source("docs", "style");
  const examples = source("examples", "docs", true);
  function restart() {
    const { access, resolve } = fixture(sixBranches.sources.map(branchThread), managedReceipts);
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
    checkouts: ["main", ...sixBranches.sources.map(({ branch }) => branch)].map((branch) => ({
      index: readFileSync(
        git(branch, "rev-parse", "--path-format=absolute", "--git-path", "index"),
      ),
      status: git(branch, "status", "--porcelain", "--untracked-files=all"),
    })),
    temporary: readdirSync(temporaryDirectory),
  });
  return { restart, snapshot, expected: { parser, formatter, api, docs, examples } };
}

const integration = {
  checkoutId: decodeCodeCheckoutId(id(70)),
  receiptId: decodeWorktreeReceiptId(id(71)),
  branch: "integration",
};

// Retain the original selection and destination separately from any recovered progress.
function hostDestination({
  revision,
  projectId,
  bindingRevisionId,
  repositoryId,
}: Extract<CodeBranchPreview, { kind: "preview" }>) {
  return { ...integration, revision, projectId, bindingRevisionId, repositoryId };
}

function progressAt(
  { revision, repositoryId }: Extract<CodeBranchPreview, { kind: "preview" }>,
  oid: string,
  steps: BranchIntegrationProgress["steps"],
  receiptId = integration.receiptId,
): BranchIntegrationProgress {
  const destination = { ...integration, receiptId };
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

// Only the review reads Git. Destination commits and checks are in-memory observations.
function observedSteps(
  preview: Extract<CodeBranchPreview, { kind: "preview" }>,
  expected: ReturnType<typeof conflictingBranches>["expected"],
) {
  const sourceAt = (step: number) => {
    const source = preview.sources[step - 1];
    if (!source) throw new Error(`Missing source ${step}`);
    return source;
  };
  const merged = (step: number, parent: string, tree: string, attempt = 1) => {
    const source = sourceAt(step);
    const commit = String(step).repeat(tree.length);
    return {
      kind: "merged" as const,
      threadId: source.threadId,
      commit,
      parents: [parent, source.commit] as const,
      tree,
      attempt,
      check: { attempt, commit, revision: preview.revision, result: "passed" as const },
    };
  };
  const parser = merged(1, preview.base.commit, expected.parser);
  const formatter = merged(2, parser.commit, expected.formatter, 2);
  const api = merged(3, formatter.commit, expected.api);
  const docs = merged(4, api.commit, expected.docs);
  const style = { kind: "included", threadId: sourceAt(5).threadId } as const;
  const examples = merged(6, docs.commit, expected.examples);
  return [parser, formatter, api, docs, style, examples] as const;
}

function expectRecovery(
  fresh: Extract<BranchIntegrationRecheck, { kind: "checked" }>,
  steps: ReturnType<typeof observedSteps>,
  expected: ReturnType<typeof hostDestination>,
) {
  const { preview } = fresh;
  const [first, resolved, api, docs, style, last] = steps;
  const assess = (evidence: BranchIntegrationProgress["steps"], oid: string) =>
    assessBranchIntegrationProgress(
      fresh,
      progressAt(preview, oid, structuredClone(evidence)),
      expected,
    );
  expect(assess([], preview.base.commit)).toEqual({ kind: "refused", reason: "selection" });
  let head = preview.base.commit;
  for (const [index, step] of steps.entries()) {
    const prefix = steps.slice(0, index);
    if (step.kind === "merged") {
      head = step.commit;
      const interrupted = { ...step, check: { ...step.check, result: "interrupted" as const } };
      expect(assess([...prefix, interrupted], head)).toEqual({
        kind: "held",
        reason: "interrupted",
        step: index + 1,
        head,
      });
      const refused = { kind: "refused", reason: "evidence", step: index + 1 };
      if (index + 1 < steps.length) {
        expect(assess([...prefix, interrupted, ...steps.slice(index + 1)], last.commit)).toEqual(
          refused,
        );
      }
      for (const change of [
        { attempt: step.attempt + 1 },
        { commit: step.parents[0] },
        { revision: "0".repeat(64) },
      ]) {
        expect(assess([...prefix, { ...step, check: { ...step.check, ...change } }], head)).toEqual(
          refused,
        );
      }
    }
    expect(assess([...prefix, step], head)).toEqual(
      index + 1 === steps.length
        ? { kind: "verified", head }
        : { kind: "remaining", step: index + 2, head },
    );
  }
  const late = { ...resolved, attempt: 1, check: { ...resolved.check, attempt: 1 } };
  const prefix = [first, resolved, api, docs];
  for (const result of ["interrupted", "passed"] as const) {
    const stale = { ...style, check: { ...docs.check, result } };
    const refused = { kind: "refused", reason: "evidence", step: 5 };
    expect(assess([...prefix, stale], docs.commit)).toEqual(refused);
    expect(assess([...prefix, stale, last], last.commit)).toEqual(refused);
  }
  for (const stale of [
    late,
    { ...resolved, check: late.check },
    { ...resolved, tree: first.tree },
  ]) {
    expect(assess([first, stale], resolved.commit)).toEqual({
      kind: "refused",
      reason: "evidence",
      step: 2,
    });
  }
  for (const stale of [
    { ...last, tree: resolved.tree },
    { ...last, parents: [api.commit, last.parents[1]] },
  ]) {
    expect(assess([first, resolved, api, docs, style, stale], last.commit)).toEqual({
      kind: "refused",
      reason: "evidence",
      step: 6,
    });
  }
}

describe("Board branch preview", () => {
  it.skipIf(!supportsMergeTreeStrategy(gitExecutable)).each(["sha1", "sha256"])(
    "rebuilds six %s branches twice after a reviewed conflict without changing Git",
    async (format) => {
      const { restart, snapshot, expected } = conflictingBranches(format);
      const before = snapshot();
      const formatter = sixBranches.sources[1];
      if (!formatter) throw new Error("Missing formatter");
      const parent = "1".repeat(expected.parser.length);
      const repair = { threadId: formatter.threadId, parent, attempt: 2, favor: "theirs" } as const;
      expect(await previewBoardBranches(sixBranches, restart())).toMatchObject({
        kind: "refused",
        step: 2,
      });
      expect(
        await reviewBoardBranches(sixBranches, restart(), { ...repair, favor: "ours" }),
      ).toMatchObject({
        kind: "refused",
        step: 6,
      });
      const reviewed = await reviewBoardBranches(sixBranches, restart(), repair);
      if (reviewed.kind !== "checked") throw new Error(reviewed.message);
      const { preview } = reviewed;
      const { revision } = preview;
      expect(decodeCodeBranchPreview(preview)).toEqual(preview);
      expect(
        preview.sources.map(({ branch, state, dependsOn }) => [branch, state, dependsOn]),
      ).toEqual([
        ["parser", "clean", []],
        ["formatter", "clean", []],
        ["api", "clean", [1]],
        ["docs", "clean", [2, 5]],
        ["style", "included", [2]],
        ["examples", "clean", [2, 4, 5]],
      ]);
      const steps = observedSteps(preview, expected);
      const [first, resolved, api, docs, , last] = steps;
      expect([...reviewed.trees]).toEqual([
        [first.threadId, { kind: "simulated", tree: first.tree, previousTree: undefined }],
        [
          resolved.threadId,
          { kind: "resolution", tree: resolved.tree, revision, parent, attempt: 2 },
        ],
        [api.threadId, { kind: "simulated", tree: api.tree, previousTree: resolved.tree }],
        [docs.threadId, { kind: "simulated", tree: docs.tree, previousTree: api.tree }],
        [last.threadId, { kind: "simulated", tree: last.tree, previousTree: docs.tree }],
      ]);
      const recheck = { ...sixBranches, expectedRevision: revision };
      const destination = hostDestination(preview);
      for (let replay = 0; replay < 2; replay++) {
        const fresh = await reviewBoardBranches(recheck, restart(), repair);
        expect(fresh).toEqual(reviewed);
        if (fresh.kind !== "checked") throw new Error(fresh.message);
        expectRecovery(fresh, steps, destination);
        const replaced = progressAt(preview, last.commit, steps, decodeWorktreeReceiptId(id(72)));
        expect(assessBranchIntegrationProgress(fresh, replaced, destination)).toEqual({
          kind: "refused",
          reason: "destination",
        });
        // A merged source and an included ancestor both retain their own receipts.
        for (const receipt of Object.values(managedReceipts)) {
          const receiptId = decodeWorktreeReceiptId(id(receipt));
          const facts = progressAt(preview, last.commit, steps, receiptId);
          expect(
            assessBranchIntegrationProgress(fresh, facts, { ...destination, receiptId }),
          ).toEqual({
            kind: "refused",
            reason: "destination",
          });
        }
      }

      // Revoke Project access as the last source returns from the second Git pass.
      const host = restart();
      const reads = vi.spyOn(host.git, "observeIntegrationSource");
      const readsBeforeRevocation = 2 * sixBranches.sources.length;
      const revoked = await reviewBoardBranches(
        recheck,
        { ...host, canAccessProject: () => reads.mock.calls.length < readsBeforeRevocation },
        repair,
      );
      expect(reads).toHaveBeenCalledTimes(readsBeforeRevocation);
      expect(revoked).toMatchObject({
        kind: "refused",
        message: expect.stringContaining("no longer available"),
      });
      expect(
        assessBranchIntegrationProgress(
          revoked,
          progressAt(preview, last.commit, steps),
          destination,
        ),
      ).toEqual({
        kind: "refused",
        reason: "selection",
      });
      expect(snapshot()).toEqual(before);
    },
  );

  async function resolvedReview() {
    const { access, previewBranchOrder, observeIntegrationSource } = fixture(
      sixBranches.sources.map(branchThread),
    );
    const [first, second] = sixBranches.sources;
    if (!first || !second) throw new Error("Missing source");
    const choice = {
      threadId: second.threadId,
      parent: "7".repeat(40),
      attempt: 2,
      favor: "ours",
    } as const;
    const { steps } = await previewBranchOrder();
    const resolved = { kind: "resolved", resolution: { step: 2, favor: "ours" }, steps } as const;
    const simulate = vi.fn<typeof access.git.previewBranchOrder>(async () => resolved);
    const host = { ...access, git: { ...access.git, previewBranchOrder: simulate } };
    const review = await reviewBoardBranches(sixBranches, host, choice);
    if (review.kind !== "checked") throw new Error(review.message);
    const recheck = { ...sixBranches, expectedRevision: review.preview.revision };
    return { access, choice, first, host, recheck, resolved, simulate, observeIntegrationSource };
  }

  it.each(["caller", "Project", "last thread", "request"])(
    "discards a late resolution and stops reading sources after losing the %s during simulation",
    async (lost) => {
      const { host, choice, recheck, resolved, simulate, observeIntegrationSource } =
        await resolvedReview();
      const controller = new AbortController();
      const last = sixBranches.sources.at(-1);
      let revoked = false;
      observeIntegrationSource.mockClear();
      simulate.mockImplementationOnce(async () => {
        revoked = true;
        if (lost === "request") controller.abort();
        return resolved;
      });
      const result = await reviewBoardBranches(
        recheck,
        {
          ...host,
          signal: controller.signal,
          current: () => !revoked || lost !== "caller",
          canAccessProject: () => !revoked || lost !== "Project",
          currentThread: (thread) =>
            !revoked || lost !== "last thread" || thread.id !== last?.threadId,
        },
        choice,
      );
      expect(revoked).toBe(true);
      expect(result).toMatchObject({
        kind: "refused",
        message: expect.stringContaining("no longer available"),
      });
      expect(observeIntegrationSource).toHaveBeenCalledTimes(6);
    },
  );

  it("requires the same conflict choice, parent, attempt and complete replay on recheck", async () => {
    const { access, first, host, choice, recheck, resolved, simulate } = await resolvedReview();
    const { steps } = resolved;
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
      expect(await reviewBoardBranches(sixBranches, host, { ...choice, ...invalid })).toMatchObject(
        {
          kind: "refused",
        },
      );
    expect(simulate).toHaveBeenCalledOnce();
    for (const index of steps.keys()) {
      simulate.mockResolvedValueOnce({
        ...resolved,
        steps: steps.map((step, i) => (i === index ? { ...step, tree: "9".repeat(40) } : step)),
      });
      expect(await reviewBoardBranches(recheck, host, choice)).toMatchObject({ kind: "refused" });
    }
    simulate.mockResolvedValueOnce({
      ...resolved,
      steps: steps.map((step, index) => (index === 5 ? { ...step, dependsOn: [2, 4] } : step)),
    });
    expect(await reviewBoardBranches(recheck, host, choice)).toMatchObject({
      kind: "refused",
      message: expect.stringContaining("simulated branch order changed"),
    });
    for (const resolution of [
      { step: 3, favor: "ours" },
      { step: 2, favor: "theirs" },
    ] as const) {
      simulate.mockResolvedValueOnce({ ...resolved, resolution });
      expect(await reviewBoardBranches(sixBranches, host, choice)).toMatchObject({
        kind: "refused",
      });
    }
    expect(await reviewBoardBranches(sixBranches, access, choice)).toMatchObject({
      kind: "refused",
    });
    expect(await previewBoardBranches(sixBranches, host)).toMatchObject({ kind: "refused" });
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
  it("refuses separate sources claiming the same managed receipt before probing roots", async () => {
    const { access, resolve, observeIntegrationSource } = fixture(threads, {
      parser: 51,
      examples: 51,
    });
    expect(await previewBoardBranches(query, access)).toMatchObject({ kind: "refused", step: 3 });
    expect(resolve).not.toHaveBeenCalled();
    expect(observeIntegrationSource).not.toHaveBeenCalled();
  });

  it("rechecks a managed source alongside two existing worktrees after restart", async () => {
    const restart = () => fixture(threads, { formatter: 51 }).access;
    const preview = decodeCodeBranchPreview(await previewBoardBranches(query, restart()));
    if (preview.kind !== "preview") throw new Error(preview.message);
    const destination = hostDestination(preview);
    const fresh = await reviewBoardBranches(
      { ...query, expectedRevision: preview.revision },
      restart(),
    );
    const head = preview.base.commit;
    expect(
      assessBranchIntegrationProgress(fresh, progressAt(preview, head, []), destination),
    ).toEqual({
      kind: "remaining",
      step: 1,
      head,
    });
    const receiptId = decodeWorktreeReceiptId(id(51));
    const reused = progressAt(preview, head, [], receiptId);
    expect(assessBranchIntegrationProgress(fresh, reused, { ...destination, receiptId })).toEqual({
      kind: "refused",
      reason: "destination",
    });
  });

  it("rejects a destination retained for a different order even when progress matches the new order", async () => {
    const preview = await previewBoardBranches(query, fixture().access);
    if (preview.kind !== "preview") throw new Error(preview.message);
    const original = hostDestination(preview);
    const { access, previewBranchOrder } = fixture();
    const plan = await previewBranchOrder();
    previewBranchOrder.mockResolvedValueOnce({ ...plan, steps: plan.steps.toReversed() });
    const fresh = await reviewBoardBranches(
      { ...query, sources: query.sources.toReversed() },
      access,
    );
    if (fresh.kind !== "checked") throw new Error(fresh.message);
    const head = fresh.preview.base.commit;
    const facts = progressAt(fresh.preview, head, []);
    expect(assessBranchIntegrationProgress(fresh, facts, original)).toEqual({
      kind: "refused",
      reason: "destination",
    });
    expect(assessBranchIntegrationProgress(fresh, facts, hostDestination(fresh.preview))).toEqual({
      kind: "remaining",
      step: 1,
      head,
    });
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

  it("refuses a stale result tree on an included ancestor even when the review digest would match", async () => {
    const { steps } = await fixture().previewBranchOrder();
    const [first, second, third] = steps;
    if (!first || !second || !third) throw new Error("Missing fixture step");
    const ancestor = { state: "included" as const, commit: second.commit, dependsOn: [] };
    const restart = (included: typeof ancestor) => {
      const { access } = fixture();
      const previewBranchOrder = async () => ({
        kind: "checked" as const,
        steps: [{ ...first, dependsOn: [2] }, included, third],
      });
      return { ...access, git: { ...access.git, previewBranchOrder } };
    };
    const preview = await previewBoardBranches(query, restart(ancestor));
    if (preview.kind !== "preview") throw new Error(preview.message);
    const recheck = { ...query, expectedRevision: preview.revision };
    const stale = { ...ancestor, tree: second.tree };
    expect(await reviewBoardBranches(recheck, restart(stale))).toMatchObject({
      kind: "refused",
      step: 2,
    });
    expect(await previewBoardBranches(recheck, restart(ancestor))).toEqual(preview);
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
              index === 1 ? decodeThreadWithCheckout({ ...thread, ...change }) : thread,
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
    const destination = hostDestination(reviewed);
    const recover = async (access: Parameters<typeof previewBoardBranches>[1]) =>
      assessBranchIntegrationProgress(
        await reviewBoardBranches(recheck, access),
        structuredClone(progress),
        destination,
      );
    expect(await recover(fixture().access)).toEqual({ kind: "remaining", step: 2, head: commit });
    const changed = "9".repeat(40);
    expect(
      assessBranchIntegrationProgress(
        await reviewBoardBranches(recheck, fixture().access),
        {
          ...progress,
          steps: progress.steps.map((step) => ({ ...step, tree: changed, reviewedTree: changed })),
        },
        destination,
      ),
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
          index === 1 ? decodeThreadWithCheckout({ ...thread, ...changes }) : thread,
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
              index === 1 ? decodeThreadWithCheckout({ ...thread, ...change }) : thread,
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
    const extra = decodeThreadWithCheckout({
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
              index === 0 ? thread : decodeThreadWithCheckout({ ...thread, ...change }),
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
