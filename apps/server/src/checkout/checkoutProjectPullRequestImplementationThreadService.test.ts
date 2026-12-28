import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  decodeBindingRevisionId,
  decodeThreadId,
  decodeEventActor,
  decodeProject,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeWindowId,
  type CreateManagedCheckoutThreadCommand,
} from "@octant/contracts";
import {
  choosePullRequestWorktreeBranch,
  CheckoutProjectPullRequestImplementationThreadService,
  createNodePullRequestImplementationThreadGitPort,
} from "./checkoutProjectPullRequestImplementationThreadService";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
const bindingRevisionId = decodeBindingRevisionId("10000000-0000-4000-8000-000000000002");
const providerInstanceId = decodeProviderInstanceId("20000000-0000-4000-8000-000000000001");
const modelId = decodeProviderModelId("claude-sonnet-4-6");
const threadUuid = "60000000-0000-4000-8000-000000000042";
const now = "2026-10-31T12:00:00.000Z";
const fetchedOid = "a".repeat(40);

const codeProject = decodeProject({
  id: projectId,
  type: "code",
  name: "Octant",
  lifecycle: "active",
  pinned: false,
  rank: "0/1",
  version: 1,
  createdAt: now,
  updatedAt: now,
  binding: { canonicalRoot: "/tmp/octant-repo" },
  codeAccessPersistence: "current-session",
  bindingHistory: [
    {
      revisionId: bindingRevisionId,
      revision: 1,
      currentBinding: { canonicalRoot: "/tmp/octant-repo" },
      actor: { kind: "local-user", actorId: windowId },
      changedAt: now,
    },
  ],
});

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

describe("CheckoutProjectPullRequestImplementationThreadService", () => {
  it("picks a fork-safe branch name for cross-repository pull requests and avoids local collisions", () => {
    expect(
      choosePullRequestWorktreeBranch({
        number: 42,
        headBranch: "main",
        crossRepository: true,
        takenBranches: ["main"],
        shortId: "abcd1234",
      }),
    ).toBe("pr/42/main");

    expect(
      choosePullRequestWorktreeBranch({
        number: 42,
        headBranch: "feature/x",
        crossRepository: false,
        takenBranches: ["main"],
        shortId: "abcd1234",
      }),
    ).toBe("feature/x");

    expect(
      choosePullRequestWorktreeBranch({
        number: 42,
        headBranch: "feature/x",
        crossRepository: false,
        takenBranches: ["main", "feature/x"],
        shortId: "abcd1234",
      }),
    ).toBe("pr/42/feature-x");
  });

  it("prepares a dedicated PR-branch worktree thread for a fork PR without reusing primary branches and links the PR", async () => {
    const createdCommands: CreateManagedCheckoutThreadCommand[] = [];
    const recordObservation = vi.fn(async () => ({
      status: "created" as const,
      link: {} as never,
    }));
    const service = new CheckoutProjectPullRequestImplementationThreadService({
      authority: {
        authorizePullRequest: async () => ({
          status: "authorized",
          host: "github.com",
          linkedThreadIds: [],
        }),
      },
      summary: async () => ({
        status: "read",
        pullRequestNodeId: "PR_kwDO42",
        title: "Fix fork edge case",
        url: "https://github.com/octant/octant/pull/42",
        state: "open",
        headBranch: "main",
        baseBranch: "main",
        headSha: fetchedOid,
        headOwner: "contributor",
        crossRepository: true,
        mergeability: "mergeable",
      }),
      readProject: () => codeProject,
      remotes: {
        remotes: async () => [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/octant.git",
            pushUrl: "https://github.com/octant/octant.git",
          },
        ],
      },
      git: {
        fetchPullRequestHead: vi.fn(async () => ({ status: "fetched" as const, oid: fetchedOid })),
        listBranchNames: vi.fn(async () => ["main"]),
      },
      resolveDefaults: async () => ({
        providerInstanceId,
        modelId,
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
      }),
      createManagedThread: vi.fn(async (_windowId, command) => {
        createdCommands.push(command);
        return { status: "created" as const, threadId: command.threadId };
      }),
      pullRequestLinks: { recordObservation },
      uuid: () => threadUuid,
      clock: () => now,
    });

    const actor = decodeEventActor({
      kind: "remote-device",
      actorId: "00000000-0000-4000-8000-000000000917",
      deviceId: "00000000-0000-4000-8000-000000000917",
    });

    const outcome = await service.start(
      windowId,
      { projectId, repositoryOwner: "octant", repositoryName: "octant", number: 42 },
      new AbortController().signal,
      "local-window",
      actor,
    );

    expect(outcome).toEqual({
      status: "created",
      threadId: decodeThreadId(threadUuid),
      projectId,
      title: "PR #42: Fix fork edge case",
      branch: "pr/42/main",
      crossRepository: true,
    });
    expect(createdCommands).toHaveLength(1);
    expect(createdCommands[0]).toMatchObject({
      kind: THREAD_COMMAND.checkout.createManaged,
      sourceRevision: fetchedOid,
      startFromOrigin: false,
      deliveryTarget: {
        branchIntent: "pr/42/main",
        remoteName: "origin",
        proposedBaseRepository: "octant/octant",
        proposedBaseBranch: "main",
      },
    });
    expect(recordObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 42,
        pullRequestNodeId: "PR_kwDO42",
        threadIds: [decodeThreadId(threadUuid)],
        actor,
      }),
      expect.any(AbortSignal),
    );
  });

  it("refuses restricted callers and closed or merged pull requests before fetching Git", async () => {
    const fetchPullRequestHead = vi.fn();
    const service = new CheckoutProjectPullRequestImplementationThreadService({
      authority: {
        authorizePullRequest: async () => ({
          status: "authorized",
          host: "github.com",
          linkedThreadIds: [],
        }),
      },
      summary: async () => ({
        status: "read",
        state: "merged",
        headBranch: "feat/done",
        baseBranch: "main",
        headSha: fetchedOid,
      }),
      readProject: () => codeProject,
      remotes: { remotes: async () => [] },
      git: { fetchPullRequestHead, listBranchNames: async () => [] },
      resolveDefaults: async () => undefined,
      createManagedThread: vi.fn(),
      pullRequestLinks: { recordObservation: vi.fn() },
      uuid: () => threadUuid,
      clock: () => now,
    });

    await expect(
      service.start(
        windowId,
        { projectId, repositoryOwner: "octant", repositoryName: "octant", number: 42 },
        new AbortController().signal,
        "remote-device",
      ),
    ).resolves.toEqual({ status: "refused", reason: "not-authorized" });

    await expect(
      service.start(
        windowId,
        { projectId, repositoryOwner: "octant", repositoryName: "octant", number: 42 },
        new AbortController().signal,
        "local-window",
      ),
    ).resolves.toMatchObject({ status: "refused", reason: "merged" });

    expect(fetchPullRequestHead).not.toHaveBeenCalled();
  });

  it("fetches refs/pull/<number>/head in a real Git repo without mutating the primary checkout or leaving temporary refs", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-pr-worktree-fetch-"));
    const bare = join(root, "origin.git");
    const primary = join(root, "primary");
    const fork = join(root, "fork");
    try {
      execFileSync("git", ["init", "--bare", bare]);
      execFileSync("git", ["clone", bare, primary]);
      writeFileSync(join(primary, "README.md"), "base\n");
      git(primary, ["add", "README.md"]);
      git(primary, ["commit", "-m", "initial"]);
      git(primary, ["branch", "-M", "main"]);
      git(primary, ["push", "-u", "origin", "main"]);
      const baseHead = git(primary, ["rev-parse", "HEAD"]);

      // Make dirty uncommitted work in primary checkout to prove it stays untouched.
      writeFileSync(join(primary, "README.md"), "dirty primary work\n");

      // Create a fork commit and publish it on the origin remote as refs/pull/42/head.
      execFileSync("git", ["clone", bare, fork]);
      writeFileSync(join(fork, "fork.txt"), "from fork\n");
      git(fork, ["add", "fork.txt"]);
      git(fork, ["commit", "-m", "fork change"]);
      const forkHead = git(fork, ["rev-parse", "HEAD"]);
      git(fork, ["push", "origin", "HEAD:refs/pull/42/head"]);

      const port = createNodePullRequestImplementationThreadGitPort();
      const fetched = await port.fetchPullRequestHead(
        { repositoryRoot: primary, remoteName: "origin", number: 42, shortId: "abcd1234" },
        new AbortController().signal,
      );

      expect(fetched).toEqual({ status: "fetched", oid: forkHead });
      // Primary checkout HEAD, local branches, and dirty working tree are completely unchanged.
      expect(git(primary, ["rev-parse", "HEAD"])).toBe(baseHead);
      expect(readFileSync(join(primary, "README.md"), "utf8")).toBe("dirty primary work\n");
      expect(git(primary, ["for-each-ref", "--format=%(refname)", "refs/octant/"])).toBe("");
      expect(await port.listBranchNames(primary, new AbortController().signal)).toEqual(["main"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
