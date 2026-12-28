import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeBindingRevisionId,
  decodeCodeCheckoutIdentity,
  decodeThreadWithCheckout,
  decodeProjectId,
  decodeUtcTimestamp,
  decodeWindowId,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
} from "@octant/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import { CodeBranchesToPushService } from "./codeBranchesToPushService";
import { GitObservationPort } from "./gitObservationPort";

const directories: string[] = [];
const NOW = decodeUtcTimestamp("2026-12-06T12:00:00.000Z");
const WINDOW_ID = decodeWindowId("10000000-0000-4000-8000-000000000001");
const OTHER_WINDOW_ID = decodeWindowId("10000000-0000-4000-8000-000000000002");
const PROJECT_A = decodeProjectId("20000000-0000-4000-8000-000000000001");
const PROJECT_B = decodeProjectId("20000000-0000-4000-8000-000000000002");
const REV_A = decodeBindingRevisionId("30000000-0000-4000-8000-000000000001");
const REV_B = decodeBindingRevisionId("30000000-0000-4000-8000-000000000002");
const REPO_ID = `repo_${"a".repeat(64)}`;

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "octant-branches-to-push-"));
  directories.push(dir);
  return dir;
}

function git(cwd: string, ...args: readonly string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
}

function initRepoWithRemote(
  root: string,
  name: string,
): { readonly repo: string; readonly remote: string } {
  const repo = join(root, name);
  const remote = join(root, `${name}-remote.git`);
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "--initial-branch=main");
  git(repo, "config", "user.name", "Octant Test");
  git(repo, "config", "user.email", "test@octant.local");
  writeFileSync(join(repo, "README.md"), "hello\n");
  git(repo, "add", "--", "README.md");
  git(repo, "commit", "-m", "initial");
  execFileSync("git", ["init", "--bare", remote]);
  git(repo, "remote", "add", "origin", remote);
  git(repo, "push", "--set-upstream", "origin", "main");
  return { repo, remote };
}

function makeThread(overrides: {
  readonly id: string;
  readonly projectId: typeof PROJECT_A;
  readonly checkoutId: string;
  readonly title: string;
  readonly lifecycle?: ThreadWithCheckout["lifecycle"];
}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id: overrides.id,
    projectId: overrides.projectId,
    bindingRevisionId: REV_A,
    repositoryId: REPO_ID,
    checkoutId: overrides.checkoutId,
    title: overrides.title,
    lifecycle: overrides.lifecycle ?? "active",
    providerInstanceId: "40000000-0000-4000-8000-000000000001",
    modelId: "model-fast",
    executionPolicy: "full-access",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "main",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: NOW,
    },
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("CodeBranchesToPushService", () => {
  it("lists unpushed tracked branches across authorized Projects and active thread worktrees without duplicates", async () => {
    const root = tempDir();
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const gitPort = new GitObservationPort({
      confinement: fake.confinement,
      temporaryDirectory: fake.temporaryDirectory,
      gitExecutable: "/usr/bin/git",
    });

    // Project A: main checkout has 1 unpushed commit AND an active linked worktree has 2 unpushed commits.
    const { repo: repoA } = initRepoWithRemote(root, "project-a");
    writeFileSync(join(repoA, "README.md"), "main change\n");
    git(repoA, "commit", "-am", "ahead on main");
    const worktreeA = join(root, "wt-a");
    git(repoA, "worktree", "add", "-b", "feature/widgets", worktreeA);
    git(worktreeA, "push", "--set-upstream", "origin", "feature/widgets");
    writeFileSync(join(worktreeA, "a.txt"), "one\n");
    git(worktreeA, "add", "--", "a.txt");
    git(worktreeA, "commit", "-m", "worktree commit 1");
    writeFileSync(join(worktreeA, "a.txt"), "two\n");
    git(worktreeA, "commit", "-am", "worktree commit 2");

    // Project B: main checkout is ahead by 1 commit, owned by an active thread, only authorized for WINDOW_ID.
    const { repo: repoB } = initRepoWithRemote(root, "project-b");
    writeFileSync(join(repoB, "README.md"), "project b change\n");
    git(repoB, "commit", "-am", "project b commit");

    const wtCheckoutId = "50000000-0000-4000-8000-000000000001";
    const mainBCheckoutId = "50000000-0000-4000-8000-000000000002";
    const wtThreadId = "60000000-0000-4000-8000-000000000001";
    const mainBThreadId = "60000000-0000-4000-8000-000000000002";

    const checkouts = new Map<string, CodeCheckoutIdentity>([
      [
        wtCheckoutId,
        decodeCodeCheckoutIdentity({
          id: wtCheckoutId,
          repositoryId: REPO_ID,
          kind: "managed-worktree",
          availability: "available",
          head: { kind: "branch", name: "feature/widgets", oid: "a".repeat(40) },
          ownershipReceiptId: "70000000-0000-4000-8000-000000000001",
          observedAt: NOW,
        }),
      ],
      [
        mainBCheckoutId,
        decodeCodeCheckoutIdentity({
          id: mainBCheckoutId,
          repositoryId: REPO_ID,
          kind: "existing-worktree",
          availability: "available",
          head: { kind: "branch", name: "main", oid: "b".repeat(40) },
          observedAt: NOW,
        }),
      ],
    ]);

    const threads: ReadonlyArray<ThreadWithCheckout> = [
      makeThread({
        id: wtThreadId,
        projectId: PROJECT_A,
        checkoutId: wtCheckoutId,
        title: "Build Home widgets",
      }),
      makeThread({
        id: mainBThreadId,
        projectId: PROJECT_B,
        checkoutId: mainBCheckoutId,
        title: "Update docs",
      }),
    ];

    const service = new CodeBranchesToPushService({
      listProjects: async (windowId) => [
        {
          id: PROJECT_A,
          name: "Octant",
          type: "code",
          lifecycle: "active",
          binding: { canonicalRoot: repoA },
          bindingRevisionId: REV_A,
        },
        ...(String(windowId) === String(WINDOW_ID)
          ? [
              {
                id: PROJECT_B,
                name: "Docs",
                type: "code" as const,
                lifecycle: "active" as const,
                binding: { canonicalRoot: repoB },
                bindingRevisionId: REV_B,
              },
            ]
          : []),
      ],
      canAccessProject: async (windowId, projectId) =>
        String(projectId) === String(PROJECT_A) || String(windowId) === String(WINDOW_ID),
      listThreads: () => threads,
      readCheckout: (id) => checkouts.get(String(id)),
      resolveCheckoutRoot: async (_windowId, _thread, checkout) =>
        String(checkout.id) === wtCheckoutId ? worktreeA : repoB,
      observeBranchAhead: (checkoutRoot, signal) =>
        gitPort.observeBranchAhead(checkoutRoot, signal),
      clock: () => NOW,
    });

    const fullOutcome = await service.read(WINDOW_ID, new AbortController().signal);
    expect(fullOutcome.status).toBe("ready");
    if (fullOutcome.status !== "ready") throw new Error("expected ready outcome");
    const full = fullOutcome.view;
    expect(full.observedAt).toBe(NOW);
    expect(full.branches).toEqual([
      {
        checkoutId: wtCheckoutId,
        projectId: PROJECT_A,
        projectName: "Octant",
        branch: "feature/widgets",
        upstream: "origin/feature/widgets",
        commitsAhead: 2,
        threadId: wtThreadId,
        threadTitle: "Build Home widgets",
        observedAt: NOW,
      },
      {
        checkoutId: mainBCheckoutId,
        projectId: PROJECT_B,
        projectName: "Docs",
        branch: "main",
        upstream: "origin/main",
        commitsAhead: 1,
        threadId: mainBThreadId,
        threadTitle: "Update docs",
        observedAt: NOW,
      },
      expect.objectContaining({
        projectId: PROJECT_A,
        projectName: "Octant",
        branch: "main",
        upstream: "origin/main",
        commitsAhead: 1,
        observedAt: NOW,
      }),
    ]);
    // Main checkout of Project A has no owning active thread.
    expect(full.branches[2]?.threadId).toBeUndefined();
    expect(full.branches[2]?.threadTitle).toBeUndefined();

    // Another window without access to Project B never sees Project B's branches.
    const restrictedOutcome = await service.read(OTHER_WINDOW_ID, new AbortController().signal);
    expect(restrictedOutcome.status).toBe("ready");
    if (restrictedOutcome.status !== "ready") throw new Error("expected ready outcome");
    expect(restrictedOutcome.view.branches.map((row) => String(row.projectId))).toEqual([
      String(PROJECT_A),
      String(PROJECT_A),
    ]);
  });

  it("returns failed when Git inspection is unavailable or times out instead of reporting an empty list", async () => {
    const unavailableService = new CodeBranchesToPushService({
      listProjects: async () => [
        {
          id: PROJECT_A,
          name: "Octant",
          type: "code",
          lifecycle: "active",
          binding: { canonicalRoot: "/repos/octant" },
          bindingRevisionId: REV_A,
        },
      ],
      canAccessProject: async () => true,
      listThreads: () => [],
      readCheckout: () => undefined,
      resolveCheckoutRoot: async () => undefined,
      canonicalizePath: async (path) => path,
      observeBranchAhead: async () => ({ status: "unavailable" }),
      clock: () => NOW,
    });
    expect(await unavailableService.read(WINDOW_ID)).toEqual({
      status: "failed",
      reason: "unavailable",
      message: expect.any(String),
    });

    const timeoutService = new CodeBranchesToPushService({
      listProjects: async () => [
        {
          id: PROJECT_A,
          name: "Octant",
          type: "code",
          lifecycle: "active",
          binding: { canonicalRoot: "/repos/octant" },
          bindingRevisionId: REV_A,
        },
      ],
      canAccessProject: async () => true,
      listThreads: () => [],
      readCheckout: () => undefined,
      resolveCheckoutRoot: async () => undefined,
      canonicalizePath: async (path) => path,
      observeBranchAhead: async (_root, signal) =>
        await new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve({ status: "unavailable" }), {
            once: true,
          });
        }),
      clock: () => NOW,
      timeoutMs: 15,
    });
    expect(await timeoutService.read(WINDOW_ID)).toEqual({
      status: "failed",
      reason: "timeout",
      message: expect.any(String),
    });

    // When one checkout has work to push and another is unavailable, keep the
    // observed branch while marking the view incomplete.
    const partialService = new CodeBranchesToPushService({
      listProjects: async () => [
        {
          id: PROJECT_A,
          name: "Octant",
          type: "code",
          lifecycle: "active",
          binding: { canonicalRoot: "/repos/octant" },
          bindingRevisionId: REV_A,
        },
        {
          id: PROJECT_B,
          name: "Docs",
          type: "code",
          lifecycle: "active",
          binding: { canonicalRoot: "/repos/docs" },
          bindingRevisionId: REV_B,
        },
      ],
      canAccessProject: async () => true,
      listThreads: () => [],
      readCheckout: () => undefined,
      resolveCheckoutRoot: async () => undefined,
      canonicalizePath: async (path) => path,
      observeBranchAhead: async (root) =>
        root === "/repos/octant"
          ? { status: "ahead", branch: "main", upstream: "origin/main", commitsAhead: 3 }
          : { status: "unavailable" },
      clock: () => NOW,
    });
    const partial = await partialService.read(WINDOW_ID);
    expect(partial.status).toBe("ready");
    if (partial.status !== "ready") throw new Error("expected partial ready outcome");
    expect(partial.view.branches).toHaveLength(1);
    expect(partial.view.incomplete).toBe(true);
    expect(partial.view.failedCount).toBe(1);
  });
});
