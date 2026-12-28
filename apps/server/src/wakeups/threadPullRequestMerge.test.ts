import { describe, expect, it, vi } from "vitest";
import {
  decodeProject,
  decodeThreadWithFolderGrant,
  decodeThreadWithCheckout,
} from "@octant/contracts";
import { createThreadPullRequestMergeObserver } from "./threadPullRequestMerge";
import type { IntegrationPullRequestMergeSource } from "@octant/plugin-host/ports/integration";
import {
  createIntegrationHostPort,
  integrationSourceSlot,
} from "../integration/integrationHostPort";

const now = "2026-12-05T12:00:00.000Z";
const thread = decodeThreadWithFolderGrant({
  id: "20000000-0000-4000-8000-000000000001",
  projectId: "20000000-0000-4000-8000-000000000002",
  bindingRevisionId: "20000000-0000-4000-8000-000000000003",
  title: "Assessment",
  lifecycle: "active",
  providerInstanceId: "20000000-0000-4000-8000-000000000004",
  modelId: "test",
  version: 1,
  createdAt: now,
  updatedAt: now,
});
const binding = { canonicalRoot: "/project" };
const project = decodeProject({
  id: thread.projectId,
  type: "work",
  name: "Release",
  lifecycle: "active",
  pinned: false,
  rank: "0/1",
  version: 1,
  createdAt: now,
  updatedAt: now,
  binding,
  bindingHistory: [
    {
      revisionId: thread.bindingRevisionId,
      revision: 1,
      currentBinding: binding,
      actor: { kind: "local-user", actorId: thread.id },
      changedAt: now,
    },
  ],
});

describe("reading a named pull request for a scheduled continuation", () => {
  it("wakes a checkout thread in its original checkout and drops the binding after a worktree move", async () => {
    const codeProject = decodeProject({
      ...project,
      type: "code",
      codeAccessPersistence: "current-session",
    });
    let code = decodeThreadWithCheckout({
      id: thread.id,
      projectId: thread.projectId,
      bindingRevisionId: thread.bindingRevisionId,
      repositoryId: `repo_${"a".repeat(64)}`,
      checkoutId: "20000000-0000-4000-8000-000000000005",
      title: "Assessment",
      lifecycle: "active",
      providerInstanceId: thread.providerInstanceId,
      modelId: "test",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "feature/audit",
        remoteName: "origin",
        proposedBaseRepository: "octant/one",
        proposedBaseBranch: "main",
        outcomeKind: "opened-pr",
        confirmedAt: now,
      },
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const source: IntegrationPullRequestMergeSource = {
      read: async () => ({ status: "open", pullRequestId: "PR_A", baseBranch: "main" }),
    };
    const abort = new AbortController();
    const checkoutRoot = vi.fn<() => Promise<string | undefined>>(async () => "/worktree");
    const observer = createThreadPullRequestMergeObserver({
      enabled: () => true,
      folderIdentity: () => "1:123",
      checkoutRoot,
      readCode: () => code,
      readProject: () => codeProject,
      readWork: () => undefined,
      remotes: async (root) =>
        root !== "/worktree"
          ? []
          : [
              {
                name: "origin",
                fetchUrl: "git@github.com:octant/one.git",
                pushUrl: "git@github.com:octant/one.git",
              },
            ],
      source: () => source,
      signal: () => abort.signal,
    });
    expect(await observer.resolveRepository("code", thread.id)).toEqual({
      host: "github.com",
      owner: "octant",
      name: "one",
    });
    const read = await observer.readPullRequest("code", thread.id, "octant/one", 12);
    expect(read).toMatchObject({ status: "open", pullRequestId: "PR_A" });
    if (read.status !== "open") throw new Error("Expected an open pull request.");
    checkoutRoot.mockImplementationOnce(async () => {
      abort.abort();
      return undefined;
    });
    expect(await observer.readPullRequest("code", thread.id, "octant/one", 12)).toMatchObject({
      status: "unavailable",
    });
    code = decodeThreadWithCheckout({
      ...code,
      checkoutId: "20000000-0000-4000-8000-000000000006",
    });
    expect(observer.bindingCurrent("code", thread.id, read.bindingKey)).toBe(false);
    code = { ...code, executionPolicy: "plan" };
    expect(await observer.readPullRequest("code", thread.id, "octant/one", 12)).toMatchObject({
      status: "refused",
    });
  });

  it("wakes a thread when its Enterprise pull request merges, reading it on the repository's host", async () => {
    let codeProject = decodeProject({
      ...project,
      type: "code",
      codeAccessPersistence: "current-session",
    });
    const code = decodeThreadWithCheckout({
      id: thread.id,
      projectId: thread.projectId,
      bindingRevisionId: thread.bindingRevisionId,
      repositoryId: `repo_${"a".repeat(64)}`,
      checkoutId: "20000000-0000-4000-8000-000000000005",
      title: "Audit",
      lifecycle: "active",
      providerInstanceId: thread.providerInstanceId,
      modelId: "test",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "feature/audit",
        remoteName: "origin",
        proposedBaseRepository: "octant/one",
        proposedBaseBranch: "main",
        outcomeKind: "opened-pr",
        confirmedAt: now,
      },
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const read = vi.fn<IntegrationPullRequestMergeSource["read"]>(async () => ({
      status: "merged",
      pullRequestId: "PR_E",
      baseBranch: "main",
      mergeCommit: "b".repeat(40),
    }));
    const source: IntegrationPullRequestMergeSource = { read };
    const observer = createThreadPullRequestMergeObserver({
      enabled: (_mode, _forge, projectId) => projectId === codeProject.id,
      folderIdentity: () => "1:123",
      checkoutRoot: async () => "/worktree",
      readCode: () => code,
      readProject: () => codeProject,
      readWork: () => undefined,
      remotes: async () => [
        {
          name: "origin",
          fetchUrl: "git@code.example.com:octant/one.git",
          pushUrl: "git@code.example.com:octant/one.git",
        },
      ],
      admittedHosts: () => new Set(["code.example.com"]),
      source: () => source,
      signal: () => new AbortController().signal,
    });

    expect(await observer.readPullRequest("code", thread.id, "octant/one", 12)).toMatchObject({
      status: "merged",
      pullRequestId: "PR_E",
    });
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "code.example.com",
        projectId: codeProject.id,
        owner: "octant",
        name: "one",
        number: 12,
      }),
    );
    read.mockImplementationOnce(async () => {
      codeProject = decodeProject({
        ...codeProject,
        githubProfile: { host: "code.example.com", login: "other" },
      });
      return { status: "open", pullRequestId: "PR_OLD", baseBranch: "main" };
    });
    expect(await observer.readPullRequest("code", thread.id, "octant/one", 12)).toMatchObject({
      status: "refused",
    });
    expect(await observer.readPullRequest("code", thread.id, "octant/one", 12)).toMatchObject({
      status: "merged",
    });
  });

  it("reads the requesting Project’s repository and discards a response if access changed during the read", async () => {
    let enabled = true;
    let folderIdentity = "1:123";
    const readPullRequestMerge = vi.fn(async () => ({
      status: "merged" as const,
      baseBranch: "main",
      pullRequestId: "PR_A",
      mergeCommit: "a".repeat(40),
    }));
    const slot = integrationSourceSlot<IntegrationPullRequestMergeSource>(() => enabled);
    const host = createIntegrationHostPort({ registerPullRequestMergeSource: slot.register });
    const registered = host.registerPullRequestMergeSource?.({ read: readPullRequestMerge });
    if (registered?.kind !== "registered") throw new Error("Expected a registered merge source.");
    const observer = createThreadPullRequestMergeObserver({
      enabled: () => true,
      folderIdentity: () => folderIdentity,
      checkoutRoot: async () => undefined,
      readWork: () => thread,
      readProject: () => project,
      readCode: () => undefined,
      remotes: async () => [
        {
          name: "origin",
          fetchUrl: "https://github.com/Octant/One.git",
          pushUrl: "https://github.com/Octant/One.git",
        },
      ],
      source: slot.current,
      signal: () => new AbortController().signal,
    });
    expect(await observer.readPullRequest("work", thread.id, "another/one", 12)).toMatchObject({
      status: "refused",
    });
    expect(readPullRequestMerge).not.toHaveBeenCalled();
    const read = await observer.readPullRequest("work", thread.id, "octant/one", 12);
    expect(read).toMatchObject({ status: "merged", pullRequestId: "PR_A" });
    if (read.status !== "merged")
      throw new Error("Expected an observation for the bound repository.");
    expect(observer.bindingCurrent("work", thread.id, read.bindingKey)).toBe(true);
    expect(readPullRequestMerge).toHaveBeenCalledWith({
      owner: "Octant",
      name: "One",
      number: 12,
      signal: expect.any(AbortSignal),
    });
    readPullRequestMerge.mockResolvedValueOnce({
      status: "merged",
      baseBranch: "main",
      pullRequestId: "PR_A",
      mergeCommit: "invalid",
    });
    expect(await observer.readPullRequest("work", thread.id, "octant/one", 12)).toMatchObject({
      status: "unavailable",
    });
    folderIdentity = "1:456";
    expect(observer.bindingCurrent("work", thread.id, read.bindingKey)).toBe(false);
    readPullRequestMerge.mockImplementationOnce(async () => {
      enabled = false;
      return {
        status: "merged",
        baseBranch: "main",
        pullRequestId: "PR_A",
        mergeCommit: "a".repeat(40),
      };
    });
    expect(await observer.readPullRequest("work", thread.id, "octant/one", 12)).toMatchObject({
      status: "refused",
    });
    expect(observer.bindingCurrent("work", thread.id, read.bindingKey)).toBe(false);
  });
});
