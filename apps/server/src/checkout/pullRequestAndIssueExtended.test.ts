import { describe, expect, it, vi } from "vitest";
import { codeProjectAgentsMayUpdateIssues } from "@octant/domain/project-policy";
import {
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  decodeAggregateVersion,
  decodeCodeCheckoutId,
  decodeCodeProjectPullRequestMergeRecorded,
  decodeThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeWindowId,
  LINEAR_ISSUE_CREATE_OPERATION,
  type CodeProjectPullRequestMergeRecorded,
  type ThreadWithCheckout,
  type LinkedIssueRef,
  type WindowId,
  type ProviderModelId,
  type UtcTimestamp,
} from "@octant/contracts";
import { CodeProjectPullRequestService } from "./codeProjectPullRequestService";
import { GhPullRequestActionPort } from "./ghPullRequestActionPort";
import { createPullRequestExtendedPort, githubOwnerAndName } from "./pullRequestExtendedService";
import { createCodeAppManagedTools, CODE_PULL_REQUEST_TOOL_NAME } from "./codeAppManagedTools";
import {
  parseGithubPullRequestUrl,
  type CodePullRequestExtendedPort,
} from "./pullRequestExtendedPort";
import { GhIssueWritePort } from "../github/ghIssueWritePort";
import { executeLinearIssueOperation } from "../plugins/linear/linearIssueBrowse";
import { GithubReadToolService, GITHUB_READ_TOOL_NAME } from "../github/githubReadToolService";
import {
  LinearReadToolService,
  LINEAR_READ_TOOL_NAME,
} from "../plugins/linear/linearReadToolService";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { linkedIssueUpdatePort } from "../trackerIssues/agentIssueUpdates";
import type { ProjectForgeHost } from "../github/projectForgeHost";

const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");

function makeThread(overrides: Partial<ThreadWithCheckout> = {}): ThreadWithCheckout {
  return {
    id: decodeThreadId("20000000-0000-4000-8000-000000000001"),
    projectId: decodeProjectId("30000000-0000-4000-8000-000000000001"),
    checkoutId: decodeCodeCheckoutId("40000000-0000-4000-8000-000000000001"),
    repositoryId: "repo-1" as ThreadWithCheckout["repositoryId"],
    providerInstanceId: decodeProviderInstanceId("50000000-0000-4000-8000-000000000001"),
    modelId: "gpt-5" as ProviderModelId,
    bindingRevisionId:
      "60000000-0000-4000-8000-000000000001" as ThreadWithCheckout["bindingRevisionId"],
    title: "PR & Issue Test",
    lifecycle: "active",
    executionPolicy: "full-access",
    permissionPersistence: "current-session",
    deliveryTarget: {
      proposedBaseRepository: "octant/core",
      proposedBaseBranch: "main",
      branchIntent: "feat/demo",
      remoteName: "origin",
      outcomeKind: "opened-pr",
      confirmedAt: "2026-11-01T00:00:00.000Z" as UtcTimestamp,
    },
    version: decodeAggregateVersion(1),
    createdAt: "2026-11-01T00:00:00.000Z" as UtcTimestamp,
    updatedAt: "2026-11-01T00:00:00.000Z" as UtcTimestamp,
    ...overrides,
  };
}

describe("extended pull-request forge actions", () => {
  it("resolves and reopens a review thread only after verifying PR ownership", async () => {
    const calls: Array<readonly string[]> = [];
    const port = new GhPullRequestActionPort({
      command: {
        run: async (args) => {
          calls.push(args);
          if (
            args.includes(
              "query=query($thread:ID!){node(id:$thread){... on PullRequestReviewThread{pullRequest{number repository{name owner{login}}}}}}",
            )
          ) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                data: {
                  node: {
                    pullRequest: {
                      number: 12,
                      repository: { name: "core", owner: { login: "octant" } },
                    },
                  },
                },
              }),
            };
          }
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: { resolveReviewThread: { thread: { id: "PRRT_1", isResolved: true } } },
            }),
          };
        },
      },
    });

    const resolved = await port.resolveReviewThread(
      {
        host: "github.com",
        owner: "octant",
        name: "core",
        number: 12,
        threadNodeId: "PRRT_1",
        resolved: true,
      },
      new AbortController().signal,
    );
    expect(resolved).toEqual({ status: "done" });
    expect(calls.some((args) => args.some((a) => a.includes("resolveReviewThread")))).toBe(true);

    const wrongPr = await port.resolveReviewThread(
      {
        host: "github.com",
        owner: "octant",
        name: "core",
        number: 99,
        threadNodeId: "PRRT_1",
        resolved: true,
      },
      new AbortController().signal,
    );
    expect(wrongPr).toEqual({ status: "refused", reason: "invalid" });
  });

  it("fast-forward merges only when the head matches and refuses stale heads", async () => {
    const sha = "a".repeat(40);
    const otherSha = "b".repeat(40);
    const payloads: string[] = [];
    const port = new GhPullRequestActionPort({
      command: {
        run: async (args, opts) => {
          if (args[0] === "pr" && args[1] === "view") {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                state: "OPEN",
                headRefName: "feat/demo",
                baseRefName: "main",
                headRefOid: sha,
                mergeable: "MERGEABLE",
              }),
            };
          }
          if (opts?.stdin !== undefined) payloads.push(opts.stdin);
          return { exitCode: 0, stdout: "{}" };
        },
      },
    });

    expect(
      await port.fastForwardMerge(
        { host: "github.com", owner: "octant", name: "core", number: 12, headSha: otherSha },
        new AbortController().signal,
      ),
    ).toEqual({ status: "refused", reason: "stale" });

    expect(
      await port.fastForwardMerge(
        { host: "github.com", owner: "octant", name: "core", number: 12, headSha: sha },
        new AbortController().signal,
      ),
    ).toEqual({ status: "done" });
    expect(payloads).toEqual([JSON.stringify({ sha, force: false })]);
  });

  it("marks pull requests ready or converts them back to draft in both GhPullRequestActionPort and updateExtended", async () => {
    const calls: Array<readonly string[]> = [];
    const actions = new GhPullRequestActionPort({
      command: {
        run: async (args) => {
          calls.push(args);
          return { exitCode: 0, stdout: "" };
        },
      },
    });
    const service = createPullRequestExtendedPort({
      readThread: () => makeThread(),
      resolveRepository: async () => ({ host: "github.com", owner: "octant", name: "core" }),
      refreshBoard: vi.fn(),
      refreshDetail: vi.fn(),
      mergePullRequest: vi.fn(),
      mergeStack: vi.fn(),
      setMergeWhenReady: vi.fn(),
      actions,
      links: { listForThread: () => [], recordLink: vi.fn() } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
    });

    expect(
      await service.updateExtended({
        windowId,
        threadId: makeThread().id,
        number: 42,
        draft: false,
      }),
    ).toMatchObject({
      isError: false,
      result: { status: "updated", number: 42, updated: ["draft"], draft: false },
    });
    expect(
      await service.updateExtended({
        windowId,
        threadId: makeThread().id,
        number: 42,
        draft: true,
        requestReviewers: ["alice"],
      }),
    ).toMatchObject({
      isError: false,
      result: { status: "updated", number: 42, updated: ["draft", "reviewers"], draft: true },
    });
    expect(calls).toEqual([
      ["pr", "ready", "42", "--repo", "github.com/octant/core"],
      ["pr", "ready", "42", "--repo", "github.com/octant/core", "--undo"],
      ["pr", "edit", "42", "--repo", "github.com/octant/core", "--add-reviewer", "alice"],
    ]);
  });

  it("ends the thread's own watch without a final wake when its own call merges or closes the pull request", async () => {
    const thread = makeThread();
    const unwatchPullRequest = vi.fn(async (input: { readonly target?: unknown }) => ({
      status: "unwatched" as const,
      target: input.target as never,
    }));
    const service = createPullRequestExtendedPort({
      readThread: () => thread,
      resolveRepository: async () => ({ host: "github.com", owner: "octant", name: "core" }),
      refreshBoard: vi.fn(async () => ({
        rows: [
          {
            number: 42,
            state: "open",
            repositoryOwner: "octant",
            repositoryName: "core",
            headBranch: "feat/demo",
            baseBranch: "main",
          },
        ],
      })) as never,
      refreshDetail: vi.fn(),
      mergePullRequest: vi.fn(async () => ({
        status: "merged" as const,
        number: 42,
        method: "squash" as const,
        mergedAt: "2026-11-01T10:00:00.000Z",
      })) as never,
      mergeStack: vi.fn(async () => ({ status: "merged" as const, merged: [42] })),
      setMergeWhenReady: vi.fn(async () => ({ status: "applied" })) as never,
      actions: {
        summary: vi.fn(async () => ({ status: "read", headSha: "a".repeat(40) })),
        setState: vi.fn(async () => ({ status: "done" })),
        edit: vi.fn(async () => ({ status: "done" })),
      } as never,
      links: { listForThread: () => [], recordLink: vi.fn() } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      unwatchPullRequest,
    });
    const target = expect.objectContaining({
      repositoryOwner: "octant",
      repositoryName: "core",
      number: 42,
    });

    // A stack merge is not the plain merge the decision names: the watch stays on.
    expect(
      await service.mergeExtended({
        windowId,
        threadId: thread.id,
        number: 42,
        method: "squash",
        headSha: "a".repeat(40),
        stack: true,
      }),
    ).toMatchObject({ isError: false, result: { status: "merged", layers: [42] } });
    // Turning auto-merge on or editing the title merges and closes nothing.
    await service.mergeExtended({
      windowId,
      threadId: thread.id,
      number: 42,
      method: "squash",
      headSha: "a".repeat(40),
      auto: true,
    });
    await service.updateExtended({ windowId, threadId: thread.id, number: 42, title: "Renamed" });
    expect(unwatchPullRequest).not.toHaveBeenCalled();

    expect(
      await service.mergeExtended({
        windowId,
        threadId: thread.id,
        number: 42,
        method: "squash",
        headSha: "a".repeat(40),
      }),
    ).toMatchObject({ isError: false, result: { status: "merged" } });
    expect(unwatchPullRequest).toHaveBeenLastCalledWith({
      threadId: thread.id,
      providerInstanceId: String(thread.providerInstanceId),
      target,
    });

    await service.updateExtended({ windowId, threadId: thread.id, number: 42, state: "closed" });
    expect(unwatchPullRequest).toHaveBeenCalledTimes(2);
    expect(unwatchPullRequest).toHaveBeenLastCalledWith(expect.objectContaining({ target }));
  });

  function standingMergeService(allowance: ReadonlyArray<"project" | "routine">) {
    const thread = makeThread();
    const deps = {
      refreshBoard: vi.fn(async () => ({
        rows: [
          {
            number: 42,
            state: "open",
            repositoryOwner: "octant",
            repositoryName: "core",
            headBranch: "feat/demo",
            baseBranch: "main",
          },
        ],
      })),
      mergePullRequest: vi.fn(async () => ({
        status: "merged" as const,
        number: 42,
        method: "squash" as const,
        mergedAt: "2026-11-01T10:00:00.000Z",
      })),
      mergeStack: vi.fn(async () => ({ status: "merged" as const, merged: [42] })),
      setMergeWhenReady: vi.fn(async () => ({ status: "applied" })),
    };
    const service = createPullRequestExtendedPort({
      readThread: () => thread,
      resolveRepository: async () => ({ host: "github.com", owner: "octant", name: "core" }),
      refreshBoard: deps.refreshBoard as never,
      refreshDetail: vi.fn(),
      mergePullRequest: deps.mergePullRequest as never,
      mergeStack: deps.mergeStack as never,
      setMergeWhenReady: deps.setMergeWhenReady as never,
      actions: {
        summary: vi.fn(async () => ({ status: "read", headSha: "a".repeat(40) })),
      } as never,
      links: { listForThread: () => [], recordLink: vi.fn() } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      standingMergeAllowance: () => allowance,
    });
    const merge = (extra: { readonly auto?: boolean; readonly stack?: boolean }) =>
      service.mergeExtended({
        windowId,
        threadId: thread.id,
        number: 42,
        method: "squash",
        headSha: "a".repeat(40),
        standing: allowance[0] ?? "project",
        ...extra,
      });
    return { thread, deps, service, merge };
  }

  it("a standing merge claim on the extended path is refused by the host when the Project's choice is off", async () => {
    const { deps, merge } = standingMergeService([]);
    for (const extra of [{}, { auto: true }, { stack: true }]) {
      expect(await merge(extra)).toMatchObject({
        isError: true,
        result: { error: "pull-request-merge-unauthorized" },
      });
    }
    expect(deps.mergePullRequest).not.toHaveBeenCalled();
    expect(deps.setMergeWhenReady).not.toHaveBeenCalled();
    expect(deps.mergeStack).not.toHaveBeenCalled();
    expect(deps.refreshBoard).not.toHaveBeenCalled();
  });

  it("an agent's stack merge is refused by the host once the routine no longer allows merging", async () => {
    const thread = makeThread();
    const mergeStack = vi.fn();
    let routineAllows = true;
    const service = createPullRequestExtendedPort({
      readThread: () => thread,
      resolveRepository: async () => ({ host: "github.com", owner: "octant", name: "core" }),
      refreshBoard: vi.fn(async () => ({ rows: [] })) as never,
      refreshDetail: vi.fn(),
      mergePullRequest: vi.fn(),
      mergeStack,
      setMergeWhenReady: vi.fn(),
      actions: undefined,
      links: { listForThread: () => [], recordLink: vi.fn() } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      standingMergeAllowance: () => (routineAllows ? ["routine"] : []),
    });
    // The tool read the routine's choice when the agent called; the person
    // turned it off before the host acted on it.
    routineAllows = false;
    expect(
      await service.mergeExtended({
        windowId,
        threadId: thread.id,
        number: 42,
        method: "squash",
        headSha: "a".repeat(40),
        stack: true,
        standing: "routine",
      }),
    ).toMatchObject({ isError: true, result: { error: "pull-request-merge-unauthorized" } });
    expect(mergeStack).not.toHaveBeenCalled();
  });

  it("journals an agent's extended merge, auto-merge and stack merge as that thread's agent", async () => {
    const { thread, deps, merge } = standingMergeService(["project"]);
    const agent = expect.objectContaining({
      kind: "agent",
      threadId: String(thread.id),
      providerInstanceId: String(thread.providerInstanceId),
    });
    expect(await merge({})).toMatchObject({ isError: false, result: { status: "merged" } });
    expect(deps.mergePullRequest).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ number: 42 }),
      expect.anything(),
      agent,
    );
    expect(await merge({ auto: true })).toMatchObject({ isError: false });
    expect(deps.setMergeWhenReady).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ kind: "enable" }),
      expect.anything(),
      agent,
    );
    expect(await merge({ stack: true })).toMatchObject({ isError: false });
    expect(deps.mergeStack).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ items: [{ number: 42, headSha: "a".repeat(40) }] }),
      expect.anything(),
      agent,
    );
  });

  it("an extended pull-request port refuses a repository path with more than two segments", () => {
    expect(githubOwnerAndName("octant/core")).toEqual({ owner: "octant", name: "core" });
    expect(githubOwnerAndName("group/sub/app")).toBeUndefined();
    expect(githubOwnerAndName("octant")).toBeUndefined();
    expect(githubOwnerAndName("local/core")).toBeUndefined();
  });

  it("parses GitHub pull request URLs and rejects invalid URLs", () => {
    expect(parseGithubPullRequestUrl("https://github.com/octant/core/pull/42/files")).toEqual({
      owner: "octant",
      repository: "core",
      number: 42,
      url: "https://github.com/octant/core/pull/42",
    });
    expect(parseGithubPullRequestUrl("https://github.com/octant/core/issues/42")).toBeUndefined();
    expect(parseGithubPullRequestUrl("not-a-url")).toBeUndefined();
  });

  it("enforces required checks for fast-forward merges, filters list involvement by signed-in viewer, and wires extended watch/unwatch", async () => {
    const sha = "d".repeat(40);
    let viewerResponse: string | undefined = "Alice";
    let checksBucket = "fail";
    let fastForwardCalls = 0;
    const actions = new GhPullRequestActionPort({
      command: {
        run: async (args) => {
          if (args[0] === "api" && args[1] === "graphql") {
            return viewerResponse === undefined
              ? { exitCode: 1, stdout: "", stderr: "not logged in" }
              : {
                  exitCode: 0,
                  stdout: JSON.stringify({ data: { viewer: { login: viewerResponse } } }),
                };
          }
          if (args[0] === "pr" && args[1] === "list") {
            const stateIdx = args.indexOf("--state");
            const requestedState = stateIdx >= 0 ? args[stateIdx + 1] : "open";
            const allPrs = [
              {
                number: 10,
                title: "Alice PR",
                url: "https://github.com/octant/core/pull/10",
                isDraft: false,
                state: "OPEN",
                author: { login: "alice" },
                headRefName: "feat/alice",
                baseRefName: "main",
                headRefOid: sha,
                reviewRequests: [{ login: "bob" }],
                updatedAt: "2026-11-01T00:00:00Z",
              },
              {
                number: 20,
                title: "Closed cleanup PR",
                url: "https://github.com/octant/core/pull/20",
                isDraft: false,
                state: "CLOSED",
                author: { login: "alice" },
                headRefName: "chore/old",
                baseRefName: "main",
                updatedAt: "2026-10-20T00:00:00Z",
              },
              {
                number: 21,
                title: "Merged feature PR",
                url: "https://github.com/octant/core/pull/21",
                isDraft: false,
                state: "MERGED",
                author: { login: "bob" },
                headRefName: "feat/shipped",
                baseRefName: "main",
                updatedAt: "2026-10-25T00:00:00Z",
              },
            ];
            const filtered =
              requestedState === "all"
                ? allPrs
                : requestedState === "merged"
                  ? allPrs.filter((entry) => entry.state === "MERGED")
                  : requestedState === "closed"
                    ? allPrs.filter((entry) => entry.state === "CLOSED" || entry.state === "MERGED")
                    : allPrs.filter((entry) => entry.state === "OPEN");
            return { exitCode: 0, stdout: JSON.stringify(filtered) };
          }
          if (args[0] === "pr" && args[1] === "view") {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                state: "OPEN",
                headRefName: "feat/demo",
                baseRefName: "main",
                headRefOid: sha,
                mergeable: "MERGEABLE",
              }),
            };
          }
          if (args[0] === "pr" && args[1] === "checks") {
            if (checksBucket === "unknown")
              return { exitCode: 1, stdout: "", stderr: "network error" };
            return {
              exitCode: checksBucket === "pass" ? 0 : 1,
              stdout: JSON.stringify([{ name: "CI", bucket: checksBucket }]),
            };
          }
          if (args[0] === "api" && args.includes("PATCH")) {
            fastForwardCalls += 1;
            return { exitCode: 0, stdout: "{}" };
          }
          return { exitCode: 0, stdout: "{}" };
        },
      },
    });
    const thread = makeThread();
    const watchPullRequest = vi.fn(async (input) => ({
      status: "watching" as const,
      target: input.target ?? {
        projectId: thread.projectId,
        repositoryOwner: "octant" as never,
        repositoryName: "core" as never,
        number: 42,
      },
      until: "2026-11-04T00:00:00.000Z",
      alreadyWatching: false,
    }));
    const unwatchPullRequest = vi.fn(async (input) => ({
      status: "unwatched" as const,
      target: input.target ?? {
        projectId: thread.projectId,
        repositoryOwner: "octant" as never,
        repositoryName: "core" as never,
        number: 42,
      },
    }));
    const boardRows = [
      {
        projectId: thread.projectId,
        number: 10,
        title: "Alice PR",
        repositoryOwner: "octant",
        repositoryName: "core",
        draft: false,
        state: "open",
        author: "alice",
        headBranch: "feat/alice",
        baseBranch: "main",
        checks: "passing",
        review: "approved",
        reviewRequestedFrom: ["bob"],
        updatedAt: "2026-11-01T00:00:00Z",
      },
      {
        projectId: thread.projectId,
        number: 11,
        title: "Bob PR for Alice review",
        repositoryOwner: "octant",
        repositoryName: "core",
        draft: false,
        state: "open",
        author: "bob",
        headBranch: "feat/bob",
        baseBranch: "main",
        checks: "passing",
        review: "review-required",
        reviewRequestedFrom: ["alice", "carol"],
        updatedAt: "2026-11-01T00:00:00Z",
      },
      {
        projectId: thread.projectId,
        number: 12,
        title: "Carol PR for Bob review",
        repositoryOwner: "octant",
        repositoryName: "core",
        draft: false,
        state: "open",
        author: "carol",
        headBranch: "feat/carol",
        baseBranch: "main",
        checks: "passing",
        review: "review-required",
        reviewRequestedFrom: ["bob"],
        updatedAt: "2026-11-01T00:00:00Z",
      },
      {
        projectId: decodeProjectId("30000000-0000-4000-8000-000000000099"),
        number: 99,
        title: "Other Project secret PR",
        repositoryOwner: "other-org",
        repositoryName: "secret-repo",
        draft: false,
        state: "open",
        author: "alice",
        headBranch: "feat/secret",
        baseBranch: "main",
        checks: "passing",
        review: "approved",
        reviewRequestedFrom: ["alice"],
        updatedAt: "2026-11-01T00:00:00Z",
      },
    ];
    const recordedMerges: CodeProjectPullRequestMergeRecorded[] = [];
    const authoritativePullRequestService = new CodeProjectPullRequestService({
      projects: {
        bootstrap: async () =>
          ({
            active: [
              {
                id: thread.projectId,
                type: "code",
                name: "Core",
                lifecycle: "active",
                binding: { canonicalRoot: "/repos/core" },
              },
            ],
          }) as never,
      },
      remotes: {
        remotes: async () => [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/core.git",
            pushUrl: "https://github.com/octant/core.git",
          },
        ],
      },
      list: { listActive: async () => ({ status: "ok", rows: [] }) },
      detail: { observeReviewByIdentity: async () => ({ status: "unavailable" }) },
      merge: {
        mergeByIdentity: async () => ({ status: "unavailable", reason: "unavailable" }),
        fastForwardMergeByIdentity: (request, signal) =>
          actions.fastForwardMergeByIdentity(request, signal),
      },
      requiredChecks: (request, signal) => actions.requiredChecks(request, signal),
      recordMerge: (record) => {
        recordedMerges.push(decodeCodeProjectPullRequestMergeRecorded(record));
      },
      threads: { list: async () => [] },
      clock: () => "2026-11-01T00:00:00.000Z",
    });
    const service = createPullRequestExtendedPort({
      readThread: () => thread,
      resolveRepository: async () => ({ host: "github.com", owner: "octant", name: "core" }),
      refreshBoard: async () => ({ rows: boardRows }) as never,
      refreshDetail: vi.fn(),
      mergePullRequest: (wid, command, signal) =>
        authoritativePullRequestService.merge(wid, command, signal, "local-window"),
      mergeStack: vi.fn(),
      setMergeWhenReady: vi.fn(),
      actions,
      links: { listForThread: () => [], recordObservation: vi.fn() } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      watchPullRequest,
      unwatchPullRequest,
    });

    // Fast-forward merge refuses failing or unreadable required checks without patching the ref
    // and records every attempt through the authoritative merge path.
    checksBucket = "fail";
    expect(
      await service.mergeExtended({
        windowId,
        threadId: thread.id,
        number: 42,
        method: "fast-forward",
        headSha: sha,
      }),
    ).toMatchObject({ isError: true, result: { error: "pull-request-merge-checks-not-passing" } });
    checksBucket = "unknown";
    expect(
      await service.mergeExtended({
        windowId,
        threadId: thread.id,
        number: 42,
        method: "fast-forward",
        headSha: sha,
      }),
    ).toMatchObject({ isError: true, result: { error: "pull-request-merge-checks-unknown" } });
    expect(fastForwardCalls).toBe(0);

    // Once required checks pass, fast-forward merge succeeds and appends an authoritative merge record.
    checksBucket = "pass";
    expect(
      await service.mergeExtended({
        windowId,
        threadId: thread.id,
        number: 42,
        method: "fast-forward",
        headSha: sha,
      }),
    ).toMatchObject({ isError: false, result: { status: "merged", method: "fast-forward" } });
    expect(fastForwardCalls).toBe(1);
    expect(recordedMerges).toEqual([
      expect.objectContaining({
        number: 42,
        method: "fast-forward",
        headSha: sha,
        result: { status: "refused", reason: "checks-not-passing" },
      }),
      expect.objectContaining({
        number: 42,
        method: "fast-forward",
        headSha: sha,
        result: { status: "refused", reason: "checks-unknown" },
      }),
      expect.objectContaining({
        number: 42,
        method: "fast-forward",
        headSha: sha,
        result: { status: "merged" },
      }),
    ]);

    // Open listing excludes PRs belonging to other Projects visible to the window.
    const listedOpen = await service.list({ windowId, threadId: thread.id });
    expect(listedOpen).toMatchObject({
      isError: false,
      result: { status: "listed", total: 3 },
    });
    expect(JSON.stringify(listedOpen.result)).not.toContain("Other Project secret PR");

    // Closed, merged, and all state filters query GitHub for settled PRs in this Project's repo.
    expect(await service.list({ windowId, threadId: thread.id, state: "closed" })).toMatchObject({
      isError: false,
      result: { status: "listed", total: 1, pullRequests: [{ number: 20, state: "closed" }] },
    });
    expect(await service.list({ windowId, threadId: thread.id, state: "merged" })).toMatchObject({
      isError: false,
      result: { status: "listed", total: 1, pullRequests: [{ number: 21, state: "merged" }] },
    });
    expect(await service.list({ windowId, threadId: thread.id, state: "all" })).toMatchObject({
      isError: false,
      result: {
        status: "listed",
        total: 3,
        pullRequests: [
          { number: 10, state: "open", checks: "passing", review: "approved" },
          { number: 20, state: "closed" },
          { number: 21, state: "merged" },
        ],
      },
    });

    // Involvement filters strictly against the signed-in viewer ("Alice").
    expect(
      await service.list({ windowId, threadId: thread.id, involvement: "authored" }),
    ).toMatchObject({
      isError: false,
      result: { status: "listed", total: 1, pullRequests: [{ number: 10, author: "alice" }] },
    });
    expect(
      await service.list({ windowId, threadId: thread.id, involvement: "reviewing" }),
    ).toMatchObject({
      isError: false,
      result: { status: "listed", total: 1, pullRequests: [{ number: 11, author: "bob" }] },
    });
    // Fails closed when viewer identity cannot be determined.
    viewerResponse = undefined;
    expect(
      await service.list({ windowId, threadId: thread.id, involvement: "authored" }),
    ).toMatchObject({
      isError: true,
      result: { error: "pull-request-viewer-unavailable" },
    });

    // Extended watch and unwatch forward explicit PR number and until mode.
    expect(
      await service.watchExtended?.({
        windowId,
        threadId: thread.id,
        number: 77,
        until: "checks",
      }),
    ).toMatchObject({
      isError: false,
      result: { status: "watching", number: 77, untilMode: "checks" },
    });
    expect(watchPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        until: "checks",
        target: expect.objectContaining({ number: 77 }),
      }),
    );
    expect(
      await service.unwatchExtended?.({
        windowId,
        threadId: thread.id,
        number: 77,
      }),
    ).toMatchObject({
      isError: false,
      result: { status: "unwatched", number: 77 },
    });
    expect(unwatchPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ target: expect.objectContaining({ number: 77 }) }),
    );
  });

  it("arms the calling thread's follow-up for a numbered PR in its Project repository", async () => {
    const thread = makeThread();
    const resolveObservedRepository = vi.fn(async () => ({
      host: "github.com",
      owner: "octant",
      name: "core",
    }));
    const scheduleMerge = vi.fn(async () => ({
      status: "scheduled" as const,
      wakeup: { id: "wait-1" },
    }));
    const watchPullRequest = vi.fn();
    const service = createPullRequestExtendedPort({
      readThread: () => thread,
      resolveRepository: async () => undefined,
      refreshBoard: vi.fn(),
      refreshDetail: vi.fn(),
      mergePullRequest: vi.fn(),
      mergeStack: vi.fn(),
      setMergeWhenReady: vi.fn(),
      actions: undefined,
      links: { listForThread: () => [], recordObservation: vi.fn() } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      watchPullRequest,
      mergeWatch: { resolveRepository: resolveObservedRepository, schedule: scheduleMerge },
    });
    const result = await service.watchExtended?.({
      windowId,
      threadId: thread.id,
      number: 41,
      until: "merged",
      prompt: "Run the release checks.",
      base: "main",
    });
    expect(result).toMatchObject({
      isError: false,
      result: { status: "watching", wakeupId: "wait-1" },
    });
    expect(scheduleMerge).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "code",
        threadId: thread.id,
        repository: "octant/core",
        number: 41,
        baseBranch: "main",
        prompt: "Run the release checks.",
      }),
    );
    expect(watchPullRequest).not.toHaveBeenCalled();
  });

  it("preserves review-comment startLine ranges and refuses inverted ranges", async () => {
    const thread = makeThread();
    const headSha = "e".repeat(40);
    const review = vi.fn(async () => ({ status: "done" as const }));
    const service = createPullRequestExtendedPort({
      readThread: () => thread,
      resolveRepository: async () => ({ host: "github.com", owner: "octant", name: "core" }),
      refreshBoard: async () => ({ rows: [] }) as never,
      refreshDetail: vi.fn(),
      mergePullRequest: vi.fn(),
      mergeStack: vi.fn(),
      setMergeWhenReady: vi.fn(),
      links: { listForThread: () => [], recordObservation: vi.fn() } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      actions: {
        summary: async () => ({
          status: "read",
          state: "open",
          headSha,
          baseBranch: "main",
          headBranch: "feature/test",
          url: "https://github.com/octant/core/pull/42",
        }),
        review,
      } as never,
    });

    expect(
      await service.review({
        windowId,
        threadId: thread.id,
        number: 42,
        verdict: "comment",
        comments: [{ path: "src/a.ts", startLine: 5, line: 9, side: "old", body: "Check range." }],
      }),
    ).toMatchObject({ isError: false, result: { status: "reviewed", lineComments: 1 } });
    expect(review).toHaveBeenCalledWith(
      expect.objectContaining({
        comments: [{ path: "src/a.ts", startLine: 5, line: 9, side: "LEFT", body: "Check range." }],
      }),
      expect.anything(),
    );

    expect(
      await service.review({
        windowId,
        threadId: thread.id,
        number: 42,
        verdict: "comment",
        comments: [{ path: "src/a.ts", startLine: 12, line: 9, body: "Invalid range." }],
      }),
    ).toMatchObject({ isError: true, result: { error: "invalid-pull-request-input" } });
    expect(review).toHaveBeenCalledTimes(1);
  });

  it("unapprove on a GitHub pull request is refused without a forge call", async () => {
    const thread = makeThread();
    const summary = vi.fn();
    const review = vi.fn();
    const resolveRepository = vi.fn(async () => ({
      host: "github.com",
      owner: "octant",
      name: "core",
    }));
    const service = createPullRequestExtendedPort({
      readThread: () => thread,
      resolveRepository,
      refreshBoard: async () => ({ rows: [] }) as never,
      refreshDetail: vi.fn(),
      mergePullRequest: vi.fn(),
      mergeStack: vi.fn(),
      setMergeWhenReady: vi.fn(),
      links: { listForThread: () => [], recordObservation: vi.fn() } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      actions: { summary, review } as never,
    });

    for (const number of [42, undefined]) {
      expect(
        await service.review({
          windowId,
          threadId: thread.id,
          ...(number === undefined ? {} : { number }),
          verdict: "unapprove",
        }),
      ).toEqual({
        isError: true,
        result: {
          error: "pull-request-unapprove-unavailable",
          message: expect.stringContaining("GitHub has no unapprove"),
        },
      });
    }
    expect(summary).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
    expect(resolveRepository).not.toHaveBeenCalled();
  });

  it("refuses an approval whose head moved since the agent read it, and posts nothing", async () => {
    const thread = makeThread();
    const review = vi.fn(async () => ({ status: "done" as const }));
    const service = createPullRequestExtendedPort({
      readThread: () => thread,
      resolveRepository: async () => ({ host: "github.com", owner: "octant", name: "core" }),
      refreshBoard: async () => ({ rows: [] }) as never,
      refreshDetail: vi.fn(),
      mergePullRequest: vi.fn(),
      mergeStack: vi.fn(),
      setMergeWhenReady: vi.fn(),
      links: { listForThread: () => [], recordObservation: vi.fn() } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      actions: {
        summary: async () => ({
          status: "read",
          state: "open",
          headSha: "b".repeat(40),
          baseBranch: "main",
          headBranch: "feature/test",
          url: "https://github.com/octant/core/pull/42",
        }),
        review,
      } as never,
    });

    expect(
      await service.review({
        windowId,
        threadId: thread.id,
        number: 42,
        verdict: "approve",
        expectedHeadSha: "a".repeat(40),
      }),
    ).toMatchObject({ isError: true, result: { error: "pull-request-stale" } });
    expect(review).not.toHaveBeenCalled();
  });

  it("confines linking and all pull-request operations to the thread's connected repository", async () => {
    const thread = makeThread();
    const sha = "f".repeat(40);
    const seenTargets: Array<string> = [];
    const recordObservation = vi.fn(async () => ({ status: "recorded" as const }));
    const existingLinks: Array<Record<string, unknown>> = [
      {
        projectId: thread.projectId,
        forge: "github",
        repositoryOwner: "other-org",
        repositoryName: "other-repo",
        number: 42,
        headBranch: thread.deliveryTarget.branchIntent,
        url: "https://github.com/other-org/other-repo/pull/42",
      },
    ];
    const actions = {
      summary: vi.fn(async (target: { owner: string; name: string; number: number }) => {
        seenTargets.push(`summary:${target.owner}/${target.name}#${target.number}`);
        return {
          status: "read" as const,
          state: "open" as const,
          headSha: sha,
          baseBranch: "main",
          headBranch: thread.deliveryTarget.branchIntent,
          url: `https://github.com/${target.owner}/${target.name}/pull/${target.number}`,
        };
      }),
      edit: vi.fn(async (target: { owner: string; name: string; number: number }) => {
        seenTargets.push(`edit:${target.owner}/${target.name}#${target.number}`);
        return { status: "done" as const };
      }),
      review: vi.fn(async (target: { owner: string; name: string; number: number }) => {
        seenTargets.push(`review:${target.owner}/${target.name}#${target.number}`);
        return { status: "done" as const };
      }),
      comment: vi.fn(async (target: { owner: string; name: string; number: number }) => {
        seenTargets.push(`comment:${target.owner}/${target.name}#${target.number}`);
        return { status: "done" as const };
      }),
    };
    const service = createPullRequestExtendedPort({
      readThread: () => thread,
      resolveRepository: async () => ({ host: "github.com", owner: "octant", name: "core" }),
      refreshBoard: async () => ({ rows: [] }) as never,
      refreshDetail: vi.fn(),
      mergePullRequest: vi.fn(),
      mergeStack: vi.fn(),
      setMergeWhenReady: vi.fn(),
      links: {
        listForThread: () => existingLinks,
        recordObservation,
      } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      actions: actions as never,
    });

    // 1. Linking a URL from another repository fails closed without querying GitHub or recording it.
    expect(
      await service.link({
        windowId,
        threadId: thread.id,
        urls: ["https://github.com/other-org/other-repo/pull/99"],
      }),
    ).toMatchObject({ isError: true, result: { error: "pull-request-repository-mismatch" } });
    expect(seenTargets).toEqual([]);
    expect(recordObservation).not.toHaveBeenCalled();

    // 2. Omitting number when only a foreign-repo PR is linked fails closed on every mutation.
    expect(
      await service.updateExtended({ windowId, threadId: thread.id, title: "Tamper" }),
    ).toMatchObject({ isError: true, result: { error: "pull-request-repository-mismatch" } });
    expect(
      await service.review({ windowId, threadId: thread.id, verdict: "comment", body: "Hi" }),
    ).toMatchObject({ isError: true, result: { error: "pull-request-repository-mismatch" } });
    expect(
      await service.respondThread({ windowId, threadId: thread.id, body: "Hi" }),
    ).toMatchObject({ isError: true, result: { error: "pull-request-repository-mismatch" } });
    expect(seenTargets).toEqual([]);

    // 3. listLinked never queries GitHub for foreign-repo entries.
    expect(await service.listLinked({ windowId, threadId: thread.id })).toMatchObject({
      isError: false,
      result: {
        status: "listed",
        pullRequests: [{ repository: "other-org/other-repo", number: 42 }],
      },
    });
    expect(seenTargets).toEqual([]);

    // 4. Passing explicit number: 42 always targets the connected repo (octant/core), never the foreign link.
    expect(
      await service.updateExtended({ windowId, threadId: thread.id, number: 42, title: "Bound" }),
    ).toMatchObject({ isError: false, result: { status: "updated", number: 42 } });
    expect(
      await service.review({
        windowId,
        threadId: thread.id,
        number: 42,
        verdict: "comment",
        body: "Ok",
      }),
    ).toMatchObject({ isError: false, result: { status: "reviewed", number: 42 } });
    expect(
      await service.respondThread({ windowId, threadId: thread.id, number: 42, body: "Done" }),
    ).toMatchObject({ isError: false, result: { status: "commented", number: 42 } });
    expect(seenTargets).toEqual([
      "edit:octant/core#42",
      "summary:octant/core#42",
      "review:octant/core#42",
      "comment:octant/core#42",
    ]);

    // 5. Linking a URL belonging to the connected repository succeeds (case-insensitively).
    seenTargets.length = 0;
    expect(
      await service.link({
        windowId,
        threadId: thread.id,
        urls: ["https://github.com/Octant/Core/pull/55"],
      }),
    ).toMatchObject({
      isError: false,
      result: { status: "linked", linked: [{ repository: "octant/core", number: 55 }] },
    });
    expect(seenTargets).toEqual(["summary:octant/core#55"]);
    expect(recordObservation).toHaveBeenCalledWith(
      expect.objectContaining({ repositoryOwner: "octant", repositoryName: "core", number: 55 }),
      expect.anything(),
    );
  });

  it("does not link a github.com pull request in a Project bound to a same-named Enterprise repository", async () => {
    const recordObservation = vi.fn(async () => ({ status: "recorded" as const }));
    const summary = vi.fn(async () => ({ status: "unavailable" as const }));
    const service = createPullRequestExtendedPort({
      readThread: () => makeThread(),
      resolveRepository: async () => ({
        host: "code.example.com",
        owner: "octant",
        name: "core",
      }),
      refreshBoard: vi.fn(),
      refreshDetail: vi.fn(),
      mergePullRequest: vi.fn(),
      mergeStack: vi.fn(),
      setMergeWhenReady: vi.fn(),
      links: { listForThread: () => [], recordObservation } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      actions: { summary } as never,
    });

    expect(
      await service.link({
        windowId,
        threadId: makeThread().id,
        urls: ["https://github.com/octant/core/pull/42"],
      }),
    ).toMatchObject({ isError: true, result: { error: "pull-request-repository-mismatch" } });
    expect(summary).not.toHaveBeenCalled();
    expect(recordObservation).not.toHaveBeenCalled();

    await service.link({
      windowId,
      threadId: makeThread().id,
      urls: ["https://code.example.com/octant/core/pull/42"],
    });
    expect(summary).toHaveBeenCalledWith(
      {
        projectId: makeThread().projectId,
        host: "code.example.com",
        owner: "octant",
        name: "core",
        number: 42,
      },
      expect.any(AbortSignal),
    );
    expect(recordObservation).toHaveBeenCalledWith(
      expect.objectContaining({ host: "code.example.com", repositoryOwner: "octant", number: 42 }),
      expect.any(AbortSignal),
    );
  });

  it("bounds large PR read diff, body, and comment sections within the 64 KiB tool response budget", async () => {
    const thread = makeThread();
    const hugeDiff = `diff --git a/big.ts b/big.ts\n${"+const line = 'x';\n".repeat(12_000)}`;
    const hugeBody = "Detailed context paragraph.\n".repeat(4_000);
    const hugeComments = Array.from({ length: 40 }, (_, index) => ({
      id: `c-${index}`,
      author: "alice",
      body: `Review note ${index}: ${"details ".repeat(500)}`,
      createdAt: "2026-11-01T00:00:00.000Z",
    }));
    const files = Array.from({ length: 20 }, (_, index) => ({
      path: `src/file-${index}.ts`,
      status: "modified",
      additions: 100,
      deletions: 10,
    }));
    const service = createPullRequestExtendedPort({
      readThread: () => thread,
      resolveRepository: async () => ({ host: "github.com", owner: "octant", name: "core" }),
      refreshBoard: async () => ({ rows: [] }) as never,
      refreshDetail: async () =>
        ({
          detail: {
            state: "observed",
            number: 42,
            url: "https://github.com/octant/core/pull/42",
            title: "Large PR",
            pullRequestState: "open",
            author: "alice",
            baseRepository: "octant/core",
            baseBranch: "main",
            headBranch: "feature/large",
            headSha: "a".repeat(40),
            description: hugeBody,
            checks: [{ name: "CI", status: "completed", conclusion: "success" }],
            files,
            commits: [{ sha: "a".repeat(40), message: "big change" }],
            reviews: [{ id: "r-1", author: "bob", state: "COMMENTED", body: "Looks big" }],
            comments: hugeComments,
            diff: hugeDiff,
            diffTruncated: false,
          },
        }) as never,
      mergePullRequest: vi.fn(),
      mergeStack: vi.fn(),
      setMergeWhenReady: vi.fn(),
      links: { listForThread: () => [], recordObservation: vi.fn() } as never,
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      actions: undefined,
    });

    // 1. Reading diff alone fits under 64 KiB, preserves files, and marks diffTruncated: true.
    const diffOnly = await service.read({
      windowId,
      threadId: thread.id,
      number: 42,
      include: ["diff"],
    });
    expect(diffOnly.isError).toBe(false);
    expect(Buffer.byteLength(JSON.stringify(diffOnly.result), "utf8")).toBeLessThanOrEqual(
      MAX_PROVIDER_TOOL_RESULT_BYTES,
    );
    expect(diffOnly.result).toMatchObject({
      status: "read",
      number: 42,
      diffTruncated: true,
      truncated: true,
    });
    expect((diffOnly.result as { files: unknown[] }).files.length).toBeGreaterThan(0);
    expect((diffOnly.result as { diff: string }).diff.length).toBeGreaterThan(10_000);

    // 2. Reading body, comments, checks, and diff together stays under 64 KiB and marks truncated sections.
    const allSections = await service.read({
      windowId,
      threadId: thread.id,
      number: 42,
      include: ["body", "checks", "comments", "diff"],
    });
    expect(allSections.isError).toBe(false);
    expect(Buffer.byteLength(JSON.stringify(allSections.result), "utf8")).toBeLessThanOrEqual(
      MAX_PROVIDER_TOOL_RESULT_BYTES,
    );
    expect(allSections.result).toMatchObject({
      status: "read",
      number: 42,
      bodyTruncated: true,
      commentsTruncated: true,
      diffTruncated: true,
      truncated: true,
    });
    expect((allSections.result as { body: string }).body.length).toBeGreaterThan(0);
    expect((allSections.result as { comments: unknown[] }).comments.length).toBeGreaterThan(0);
    expect((allSections.result as { diff: string }).diff.length).toBeGreaterThan(0);
  });
});

describe("extended octant_pull_request tool operations", () => {
  /** `strict` left out leaves the option absent, which reads as Strict. */
  function setup(
    executionPolicy: ThreadWithCheckout["executionPolicy"] = "full-access",
    turnWindowId: WindowId = windowId,
    strict?: boolean,
    standingMerge?: () => "project" | "routine" | undefined,
    linkedIssues?: () => ReadonlyArray<LinkedIssueRef>,
  ) {
    const t = makeThread({ executionPolicy });
    const extended: CodePullRequestExtendedPort = {
      read: vi.fn(async () => ({ result: { status: "read", number: 42 }, isError: false })),
      list: vi.fn(async () => ({
        result: { status: "listed", total: 1, pullRequests: [] },
        isError: false,
      })),
      review: vi.fn(async () => ({
        result: { status: "reviewed", number: 42, verdict: "approve" },
        isError: false,
      })),
      respondThread: vi.fn(async () => ({
        result: { status: "resolved", number: 42 },
        isError: false,
      })),
      updateExtended: vi.fn(async () => ({
        result: { status: "updated", number: 42, updated: ["reviewers"] },
        isError: false,
      })),
      mergeExtended: vi.fn(async () => ({
        result: { status: "auto-merge-enabled", number: 42 },
        isError: false,
      })),
      watchExtended: vi.fn(async () => ({
        result: { status: "watching", wakeupId: "wait-1" },
        isError: false,
      })),
      link: vi.fn(async () => ({ result: { status: "linked", linked: [] }, isError: false })),
      unlink: vi.fn(async () => ({
        result: { status: "unlinked", wasLinked: true, unlinked: [] },
        isError: false,
      })),
      listLinked: vi.fn(async () => ({
        result: { status: "listed", pullRequests: [] },
        isError: false,
      })),
      writeGuides: vi.fn(async () => ({
        result: { status: "started", results: [] },
        isError: false,
      })),
    };
    const askExtended = vi.fn(
      async (_summary: string, _signal?: AbortSignal): Promise<"approved" | "denied"> => "approved",
    );
    const tools = createCodeAppManagedTools({
      windowId: turnWindowId,
      thread: t,
      readThread: () => t,
      uuid: () => "70000000-0000-4000-8000-000000000001",
      executeOperation: vi.fn(),
      terminal: { read: async () => ({}) as never },
      pullRequestApproval: { request: vi.fn() },
      pullRequestExtended: extended,
      pullRequestExtendedApproval: { request: askExtended },
      ...(linkedIssues === undefined ? {} : { linkedIssues }),
      ...(strict === undefined ? {} : { strict: () => strict }),
      ...(standingMerge === undefined ? {} : { standingMerge }),
    });
    const run = (input: Record<string, unknown>) =>
      tools.execute({ name: CODE_PULL_REQUEST_TOOL_NAME, inputJson: JSON.stringify(input) });
    return { run, extended, askExtended };
  }

  it("shows and sends closing lines with reviewer changes but leaves numbered bodies alone", async () => {
    const { run, extended, askExtended } = setup(
      "approval-gated",
      windowId,
      true,
      undefined,
      () => [{ forge: "github", owner: "octant", repository: "core", number: 12 }],
    );
    await run({ operation: "update", body: "Updated.", requestReviewers: ["alice"] });
    const body = "Updated.\n\nFixes #12";
    expect(askExtended).toHaveBeenCalledWith(expect.stringContaining(body), undefined);
    expect(extended.updateExtended).toHaveBeenCalledWith(
      expect.objectContaining({ body }),
      undefined,
    );
    await run({ operation: "update", number: 42, body: "Updated." });
    expect(extended.updateExtended).toHaveBeenLastCalledWith(
      expect.objectContaining({ number: 42, body: "Updated." }),
      undefined,
    );
  });

  it("admits read, list, and list-linked in Plan mode while refusing mutations", async () => {
    const { run, extended } = setup("plan");
    expect(
      await run({ operation: "read", number: 42, include: ["checks", "threads"] }),
    ).toMatchObject({
      isError: false,
      result: { status: "read", number: 42 },
    });
    expect(await run({ operation: "list", state: "open", involvement: "reviewing" })).toMatchObject(
      {
        isError: false,
      },
    );
    expect(await run({ operation: "list-linked" })).toMatchObject({ isError: false });
    expect(await run({ operation: "link", numbers: [42] })).toMatchObject({
      isError: true,
      result: { error: "plan-mode-read-only" },
    });
    expect(extended.link).not.toHaveBeenCalled();
  });

  it("passes the confirmed merge condition and continuation from the agent tool", async () => {
    const input = {
      operation: "watch",
      until: "merged",
      number: 42,
      base: "main",
      prompt: "Continue the assessment.",
    };
    const { run, extended, askExtended } = setup("approval-gated");
    expect(await run({ ...input, until: "checks" })).toMatchObject({ isError: true });
    expect(extended.watchExtended).not.toHaveBeenCalled();
    expect(await run(input)).toMatchObject({ isError: false, result: { wakeupId: "wait-1" } });
    expect(askExtended).toHaveBeenCalledWith(
      expect.stringContaining("Continue the assessment."),
      undefined,
    );
    expect(extended.watchExtended).toHaveBeenCalledWith(
      expect.objectContaining({
        until: "merged",
        number: 42,
        base: "main",
        prompt: "Continue the assessment.",
      }),
      undefined,
    );
  });

  it("hands the host the stored choice an agent's extended merge claims, and sends nothing the person declined", async () => {
    const sha = "c".repeat(40);
    const standing = setup("full-access", windowId, undefined, () => "routine");
    expect(
      await standing.run({ operation: "merge", method: "squash", headSha: sha, stack: true }),
    ).toMatchObject({ isError: false });
    expect(standing.askExtended).not.toHaveBeenCalled();
    expect(standing.extended.mergeExtended).toHaveBeenCalledWith(
      expect.objectContaining({ stack: true, standing: "routine" }),
      undefined,
    );

    const asked = setup("full-access", windowId, undefined, () => undefined);
    asked.askExtended.mockResolvedValueOnce("denied");
    expect(
      await asked.run({ operation: "merge", method: "squash", headSha: sha, auto: true }),
    ).toMatchObject({ isError: true });
    expect(asked.extended.mergeExtended).not.toHaveBeenCalled();
    expect(
      await asked.run({ operation: "merge", method: "squash", headSha: sha, auto: true }),
    ).toMatchObject({ isError: false });
    expect(asked.extended.mergeExtended).toHaveBeenCalledWith(
      expect.not.objectContaining({ standing: expect.anything() }),
      undefined,
    );
  });

  it("supports review, thread resolution, reviewer updates, auto/stack/ff merge, link/unlink, and batch guides", async () => {
    const { run, extended, askExtended } = setup("approval-gated");
    const sha = "c".repeat(40);

    // Approve without expectedHeadSha is rejected at parse time
    expect(await run({ operation: "review", verdict: "approve" })).toMatchObject({
      isError: true,
      result: { error: "invalid-pull-request-input" },
    });

    expect(
      await run({ operation: "review", number: 42, verdict: "approve", expectedHeadSha: sha }),
    ).toMatchObject({ isError: false });
    expect(askExtended).toHaveBeenCalledTimes(1);

    expect(
      await run({
        operation: "comment",
        reviewThreadId: "PRRT_1",
        resolved: true,
        body: "Fixed in latest commit.",
      }),
    ).toMatchObject({ isError: false });
    expect(extended.respondThread).toHaveBeenCalled();

    expect(
      await run({ operation: "update", requestReviewers: ["alice", "octant/core-reviewers"] }),
    ).toMatchObject({ isError: false });
    expect(extended.updateExtended).toHaveBeenCalled();

    expect(
      await run({ operation: "merge", method: "squash", headSha: sha, auto: true }),
    ).toMatchObject({ isError: false });
    expect(extended.mergeExtended).toHaveBeenCalled();

    expect(
      await run({ operation: "link", urls: ["https://github.com/octant/core/pull/42"] }),
    ).toMatchObject({
      isError: false,
    });
    expect(await run({ operation: "unlink", states: ["merged", "closed"] })).toMatchObject({
      isError: false,
    });
    expect(await run({ operation: "guide-write", numbers: [42, 43] })).toMatchObject({
      isError: false,
    });
  });

  it("shows full PR update, comment, and review payloads in approvals and refuses oversized writes", async () => {
    const { run, extended, askExtended } = setup("approval-gated");
    const sha = "d".repeat(40);

    expect(
      await run({
        operation: "update",
        number: 42,
        title: "Refine webhook approval prompt",
        body: "Show every changed field before publishing.",
        addLabels: ["security", "review"],
        removeLabels: ["draft"],
        requestReviewers: ["alice"],
      }),
    ).toMatchObject({ isError: false });
    const updatePrompt = String(askExtended.mock.calls.at(-1)?.[0] ?? "");
    expect(updatePrompt).toContain("PR #42");
    expect(updatePrompt).toContain("Title: Refine webhook approval prompt");
    expect(updatePrompt).toContain("Show every changed field before publishing.");
    expect(updatePrompt).toContain("Add labels: security, review");
    expect(updatePrompt).toContain("Remove labels: draft");
    expect(updatePrompt).toContain("Request reviewers: alice");

    expect(
      await run({
        operation: "review",
        number: 42,
        verdict: "comment",
        expectedHeadSha: sha,
        body: "Summary review note",
        comments: [{ path: "src/app.ts", line: 12, body: "Check null guard here" }],
      }),
    ).toMatchObject({ isError: false });
    const reviewPrompt = String(askExtended.mock.calls.at(-1)?.[0] ?? "");
    expect(reviewPrompt).toContain("Summary review note");
    expect(reviewPrompt).toContain("src/app.ts:12");
    expect(reviewPrompt).toContain("Check null guard here");

    const callsBeforeOversized = askExtended.mock.calls.length;
    const hugeBody = "z".repeat(2_200);
    expect(
      await run({
        operation: "update",
        number: 42,
        body: hugeBody,
      }),
    ).toMatchObject({
      isError: true,
      result: { error: "pull-request-approval-too-large" },
    });
    expect(
      await run({
        operation: "comment",
        number: 42,
        body: hugeBody,
      }),
    ).toMatchObject({
      isError: true,
      result: { error: "pull-request-approval-too-large" },
    });
    expect(
      await run({
        operation: "review",
        number: 42,
        verdict: "comment",
        body: hugeBody,
      }),
    ).toMatchObject({
      isError: true,
      result: { error: "pull-request-approval-too-large" },
    });
    // Oversized writes are refused before prompting or calling GitHub.
    expect(askExtended).toHaveBeenCalledTimes(callsBeforeOversized);
    expect(extended.updateExtended).toHaveBeenCalledTimes(1);
    expect(extended.respondThread).not.toHaveBeenCalled();
    expect(extended.review).toHaveBeenCalledTimes(1);
  });
  it("posts an agent's approving review with no card at Ask first and at Full access when Strict is off, with or without a number", async () => {
    const sha = "e".repeat(40);
    for (const level of ["approval-gated", "full-access"] as const) {
      const { run, extended, askExtended } = setup(level, windowId, false);
      expect(
        await run({
          operation: "review",
          number: 42,
          verdict: "approve",
          expectedHeadSha: sha,
          body: "Ship it.",
        }),
      ).toMatchObject({ isError: false });
      expect(extended.review).toHaveBeenLastCalledWith(
        expect.objectContaining({ number: 42, verdict: "approve", expectedHeadSha: sha }),
        undefined,
      );
      expect(
        await run({ operation: "review", verdict: "approve", expectedHeadSha: sha }),
      ).toMatchObject({ isError: false });
      expect(askExtended, level).not.toHaveBeenCalled();
      expect(extended.review).toHaveBeenCalledTimes(2);
    }
  });

  it("posts an approving review with no card at Full access under Strict", async () => {
    const { run, extended, askExtended } = setup("full-access", windowId, true);
    const sha = "e".repeat(40);
    expect(
      await run({ operation: "review", number: 42, verdict: "approve", expectedHeadSha: sha }),
    ).toMatchObject({ isError: false });
    expect(
      await run({ operation: "review", verdict: "approve", expectedHeadSha: sha }),
    ).toMatchObject({ isError: false });
    expect(askExtended).not.toHaveBeenCalled();
    expect(extended.review).toHaveBeenCalledTimes(2);
  });

  it("refuses an approving review that names no pull request number under Strict below Full access, before asking and without reaching GitHub", async () => {
    const { run, extended, askExtended } = setup("approval-gated");
    expect(
      await run({ operation: "review", verdict: "approve", expectedHeadSha: "e".repeat(40) }),
    ).toMatchObject({ isError: true, result: { error: "invalid-pull-request-input" } });
    expect(askExtended).not.toHaveBeenCalled();
    expect(extended.review).not.toHaveBeenCalled();
  });

  it("posts an approving review with no card in a turn Octant started on its own when Strict is off", async () => {
    for (const level of ["approval-gated", "full-access"] as const) {
      const { run, extended, askExtended } = setup(level, ROUTINE_HOST_SCOPE_ID, false);
      expect(
        await run({
          operation: "review",
          number: 42,
          verdict: "approve",
          expectedHeadSha: "e".repeat(40),
        }),
      ).toMatchObject({ isError: false });
      expect(askExtended, level).not.toHaveBeenCalled();
      expect(extended.review).toHaveBeenCalledTimes(1);
    }
  });

  it("asks before each approval under Strict below Full access, again for a second one, and sends nothing to GitHub when the person declines", async () => {
    const { run, extended, askExtended } = setup("approval-gated", windowId, true);
    const sha = "e".repeat(40);
    const approve = {
      operation: "review",
      number: 42,
      verdict: "approve",
      expectedHeadSha: sha,
      body: "Ship it.",
    };
    expect(await run(approve)).toMatchObject({ isError: false });
    expect(await run(approve)).toMatchObject({ isError: false });
    expect(askExtended).toHaveBeenCalledTimes(2);
    expect(extended.review).toHaveBeenCalledTimes(2);
    const asked = askExtended.mock.calls[0] ?? [];
    expect(asked).toHaveLength(2);
    expect(String(asked[0]).split("\n")[0]).toBe(
      `Submit approve review on PR #42 at head ${sha.slice(0, 12)}?`,
    );
    expect(String(asked[0])).toContain("Ship it.");

    askExtended.mockResolvedValueOnce("denied");
    expect(await run(approve)).toMatchObject({
      isError: true,
      result: { error: "pull-request-approval-denied" },
    });
    expect(askExtended).toHaveBeenCalledTimes(3);
    expect(extended.review).toHaveBeenCalledTimes(2);
  });

  it("posts comment and request-changes reviews with no card at Ask first when Strict is off, and asks for them under Strict", async () => {
    const review = (run: ReturnType<typeof setup>["run"], verdict: string) =>
      run({ operation: "review", number: 42, verdict, body: "Please rename this." });
    const off = setup("approval-gated", windowId, false);
    const strict = setup("approval-gated", windowId, true);
    for (const verdict of ["comment", "request-changes"]) {
      expect(await review(off.run, verdict)).toMatchObject({ isError: false });
      expect(await review(strict.run, verdict)).toMatchObject({ isError: false });
    }
    expect(off.askExtended).not.toHaveBeenCalled();
    expect(off.extended.review).toHaveBeenCalledTimes(2);
    expect(strict.askExtended).toHaveBeenCalledTimes(2);
    expect(strict.extended.review).toHaveBeenCalledTimes(2);
  });

  it("updates, closes and reopens its pull request with no card at Ask first when Strict is off", async () => {
    for (const level of ["approval-gated", "auto-accept-edits"] as const) {
      const { run, extended, askExtended } = setup(level, windowId, false);
      for (const change of [
        { title: "Clearer title", addLabels: ["ready"] },
        { state: "closed" },
        { state: "open" },
        { draft: false },
      ]) {
        expect(await run({ operation: "update", number: 42, ...change })).toMatchObject({
          isError: false,
        });
      }
      expect(askExtended, level).not.toHaveBeenCalled();
      expect(extended.updateExtended).toHaveBeenCalledTimes(4);
      expect(extended.updateExtended).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ number: 42, state: "closed" }),
        undefined,
      );
    }
  });

  it("sets a resume prompt on a watch with no card at Auto when Strict is off", async () => {
    const { run, extended, askExtended } = setup("auto-accept-edits", windowId, false);
    expect(
      await run({ operation: "watch", until: "merged", number: 42, prompt: "Deploy it." }),
    ).toMatchObject({ isError: false, result: { wakeupId: "wait-1" } });
    expect(askExtended).not.toHaveBeenCalled();
    expect(extended.watchExtended).toHaveBeenCalledWith(
      expect.objectContaining({ number: 42, prompt: "Deploy it." }),
      undefined,
    );
  });

  it("asks before an update, a close and a watch's resume prompt under Strict below Full access, and sends nothing when the person declines", async () => {
    for (const strict of [true, undefined]) {
      const { run, extended, askExtended } = setup("approval-gated", windowId, strict);
      askExtended.mockResolvedValue("denied");
      for (const input of [
        { operation: "update", number: 42, title: "Clearer title" },
        { operation: "update", number: 42, state: "closed" },
        { operation: "watch", until: "merged", number: 42, prompt: "Deploy it." },
      ]) {
        expect(await run(input)).toMatchObject({
          isError: true,
          result: { error: "pull-request-approval-denied" },
        });
      }
      expect(askExtended).toHaveBeenCalledTimes(3);
      expect(extended.updateExtended).not.toHaveBeenCalled();
      expect(extended.watchExtended).not.toHaveBeenCalled();
    }
  });

  it("refuses an update and a watch's resume prompt in Plan whatever Strict says", async () => {
    const { run, extended, askExtended } = setup("plan", windowId, false);
    for (const input of [
      { operation: "update", number: 42, state: "closed" },
      { operation: "watch", until: "merged", number: 42, prompt: "Deploy it." },
    ]) {
      expect(await run(input)).toMatchObject({
        isError: true,
        result: { error: "plan-mode-read-only" },
      });
    }
    expect(askExtended).not.toHaveBeenCalled();
    expect(extended.updateExtended).not.toHaveBeenCalled();
    expect(extended.watchExtended).not.toHaveBeenCalled();
  });
});

describe("extended issue creation and linking for GitHub and Linear", () => {
  it("creates a GitHub issue via GhIssueWritePort and parses the created number and url", async () => {
    const port = new GhIssueWritePort({
      command: {
        run: async (args) => {
          if (args[0] === "api") {
            return { exitCode: 0, stdout: JSON.stringify({ push: true }) };
          }
          return { exitCode: 0, stdout: "https://github.com/octant/core/issues/88\n" };
        },
      },
    });
    expect(
      await port.create({
        owner: "octant",
        repository: "core",
        title: "Track browser upgrade",
        body: "Details",
        labels: ["enhancement"],
      }),
    ).toEqual({
      status: "created",
      number: 88,
      url: "https://github.com/octant/core/issues/88",
    });
  });

  it("creates a Linear issue through LINEAR_ISSUE_CREATE_OPERATION when write scope is present", async () => {
    const result = await executeLinearIssueOperation(
      {
        requestCredential: async (scope: string) =>
          scope === "oauth"
            ? { kind: "granted", reference: "cred-1", scopes: ["read", "write"] }
            : { kind: "unavailable", reason: "none" },
        fetch: async () =>
          Response.json(
            {
              data: {
                issueCreate: {
                  success: true,
                  issue: {
                    id: "lin-100",
                    identifier: "ENG-100",
                    title: "Add issue tool",
                    url: "https://linear.app/octant/issue/ENG-100",
                  },
                },
              },
            },
            { status: 200 },
          ),
      } as never,
      LINEAR_ISSUE_CREATE_OPERATION,
      { teamId: "team-1", title: "Add issue tool", description: "Body" },
    );
    expect(result).toEqual({
      kind: "ok",
      value: {
        id: "lin-100",
        identifier: "ENG-100",
        title: "Add issue tool",
        url: "https://linear.app/octant/issue/ENG-100",
      },
    });
  });

  it("supports create, link, unlink, and Plan-safe linked listing on octant_github and octant_linear", async () => {
    const linked: Array<
      | {
          readonly forge: "github";
          readonly owner: string;
          readonly repository: string;
          readonly number: number;
        }
      | { readonly forge: "linear"; readonly issueId: string; readonly identifier: string }
    > = [];
    const issueUpdates = linkedIssueUpdatePort({
      linked: () => linked,
      projectAllowsUpdates: () => false,
      readOutsideContent: () => false,
      ask: async () => "approved",
      allowUnlinked: true,
      writes: {
        agentSetState: async () => ({ status: "applied" }),
        agentComment: async () => ({ status: "applied" }),
        agentCreateGithub: async (input) => ({
          status: "created",
          issue: { forge: "github", owner: input.owner, repository: input.repository, number: 55 },
          url: `https://github.com/${input.owner}/${input.repository}/issues/55`,
          title: input.title,
        }),
        agentCreateLinear: async (_threadId, input) => ({
          status: "created",
          issue: { forge: "linear", issueId: "lin-55", identifier: "ENG-55" },
          url: "https://linear.app/octant/issue/ENG-55",
          title: input.title,
        }),
      },
      links: {
        link: (issue) => {
          linked.push(issue);
          return { status: "linked" };
        },
        unlink: (issue) => {
          const idx = linked.findIndex((entry) => JSON.stringify(entry) === JSON.stringify(issue));
          if (idx < 0) return { status: "refused", reason: "not-linked" };
          linked.splice(idx, 1);
          return { status: "unlinked" };
        },
      },
    });

    const t = makeThread({ executionPolicy: "full-access" });
    const ghService = new GithubReadToolService({
      catalogue: { read: vi.fn() },
      snapshot: async () =>
        ({
          state: "ready",
          account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
          capabilities: [
            { kind: "repository-catalogue", available: true },
            { kind: "issues-read", available: true },
            { kind: "pull-requests-read", available: true },
            { kind: "projects-read", available: true },
          ],
        }) as never,
      ingestion: {
        record: () => ({
          kind: "recorded",
          taint: { externalContentIngested: true, ingestedSources: [] },
        }),
      },
    });
    const ghTools = ghService.createToolSet({
      windowId,
      thread: t,
      readThread: () => t,
      issueUpdates,
    });
    expect(
      await ghTools.execute({
        name: GITHUB_READ_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create", title: "Bug report", body: "Details" }),
      }),
    ).toMatchObject({ isError: false, result: { operation: "create", number: 55, linked: true } });
    expect(
      await ghTools.execute({
        name: GITHUB_READ_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "linked" }),
      }),
    ).toMatchObject({ isError: false, result: { operation: "linked", issues: [{ number: 55 }] } });
    expect(
      await ghTools.execute({
        name: GITHUB_READ_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "unlink", number: 55 }),
      }),
    ).toMatchObject({ isError: false, result: { operation: "unlink", status: "unlinked" } });

    const linearService = new LinearReadToolService({
      reader: {
        snapshot: async () =>
          ({
            state: "ready",
            capabilities: [
              { operationId: "list-issues", available: true },
              { operationId: "get-issue", available: true },
            ],
          }) as never,
        executeOperation: vi.fn(),
      },
      ingestion: {
        record: () => ({
          kind: "recorded",
          taint: { externalContentIngested: true, ingestedSources: [] },
        }),
      },
    });
    const linearTools = linearService.createToolSet({
      windowId,
      thread: t,
      readThread: () => t,
      issueUpdates,
      readProjectLinearTarget: () => ({ teamId: "team-1", teamKey: "ENG", teamName: "Eng" }),
    });
    expect(
      await linearTools.execute({
        name: LINEAR_READ_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "create",
          title: "Linear task",
          description: "Desc",
        }),
      }),
    ).toMatchObject({
      isError: false,
      result: { operation: "create", identifier: "ENG-55", linked: true },
    });
    expect(
      await linearTools.execute({
        name: LINEAR_READ_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "linked" }),
      }),
    ).toMatchObject({
      isError: false,
      result: { operation: "linked", issues: [{ identifier: "ENG-55" }] },
    });
  });

  it("gates issue link and unlink on below-Full-access approval when the Project update switch is off", async () => {
    const linked: Array<{
      readonly forge: "github";
      readonly owner: string;
      readonly repository: string;
      readonly number: number;
    }> = [];
    let answer: "approved" | "denied" = "denied";
    const ask = vi.fn(async () => answer);
    const linkStore = vi.fn((issue: (typeof linked)[number]) => {
      linked.push(issue);
      return { status: "linked" as const };
    });
    const unlinkStore = vi.fn((issue: (typeof linked)[number]) => {
      const idx = linked.findIndex((entry) => entry.number === issue.number);
      if (idx < 0) return { status: "refused" as const, reason: "not-linked" };
      linked.splice(idx, 1);
      return { status: "unlinked" as const };
    });
    const updates = linkedIssueUpdatePort({
      linked: () => linked,
      projectAllowsUpdates: () => false,
      readOutsideContent: () => false,
      ask,
      allowUnlinked: true,
      writes: {
        agentSetState: async () => ({ status: "applied" }),
        agentComment: async () => ({ status: "applied" }),
      },
      links: {
        link: (issue) => (issue.forge === "github" ? linkStore(issue) : { status: "linked" }),
        unlink: (issue) => (issue.forge === "github" ? unlinkStore(issue) : { status: "unlinked" }),
      },
    });
    const issue = {
      forge: "github" as const,
      owner: "octocat",
      repository: "octant",
      number: 99,
    };
    const gatedThread = makeThread({ executionPolicy: "approval-gated" });

    // Denied link asks and refuses without modifying the link store.
    expect(
      await updates.link?.({ turnThread: gatedThread, current: gatedThread, issue }),
    ).toMatchObject({ isError: true, result: { error: "issue-link-denied" } });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(linkStore).not.toHaveBeenCalled();

    // Approved link succeeds and stores the issue.
    answer = "approved";
    expect(
      await updates.link?.({ turnThread: gatedThread, current: gatedThread, issue }),
    ).toMatchObject({ isError: false, result: { operation: "link", status: "linked" } });
    expect(linked).toHaveLength(1);

    // Denied unlink asks and refuses without removing the link.
    answer = "denied";
    expect(
      await updates.unlink?.({ turnThread: gatedThread, current: gatedThread, issue }),
    ).toMatchObject({ isError: true, result: { error: "issue-unlink-denied" } });
    expect(unlinkStore).not.toHaveBeenCalled();
    expect(linked).toHaveLength(1);

    // Approved unlink removes the link.
    answer = "approved";
    expect(
      await updates.unlink?.({ turnThread: gatedThread, current: gatedThread, issue }),
    ).toMatchObject({ isError: false, result: { operation: "unlink", status: "unlinked" } });
    expect(linked).toHaveLength(0);
  });

  it("places every GitHub issue write, create, link and unlink on the Project's Enterprise host, and refuses them all while it is signed out", async () => {
    let projectHost: ProjectForgeHost = { status: "host", host: "github.acme.example" };
    const agentSetState = vi.fn(async (_threadId: string, _issue: LinkedIssueRef) => ({
      status: "applied" as const,
    }));
    const agentComment = vi.fn(async () => ({ status: "applied" as const }));
    const agentCreateGithub = vi.fn(
      async (input: { host?: string; owner: string; repository: string; title: string }) => ({
        status: "created" as const,
        issue: {
          forge: "github" as const,
          ...(input.host === undefined ? {} : { host: input.host }),
          owner: input.owner,
          repository: input.repository,
          number: 7,
        },
        url: `https://${input.host ?? "github.com"}/${input.owner}/${input.repository}/issues/7`,
        title: input.title,
      }),
    );
    const linkStore = vi.fn((_issue: LinkedIssueRef) => ({ status: "linked" as const }));
    const unlinkStore = vi.fn((_issue: LinkedIssueRef) => ({ status: "unlinked" as const }));
    const updates = linkedIssueUpdatePort({
      linked: () => [],
      repositoryHost: async () => projectHost,
      projectAllowsUpdates: () => true,
      readOutsideContent: () => false,
      readStrict: () => false,
      ask: async () => "approved",
      allowUnlinked: true,
      writes: { agentSetState, agentComment, agentCreateGithub },
      links: { link: linkStore, unlink: unlinkStore },
    });
    // The agent names github.com; the server places the issue on the Project's host.
    const issue: LinkedIssueRef = {
      forge: "github",
      host: "github.com",
      owner: "acme",
      repository: "site",
      number: 7,
    };
    const thread = makeThread({ executionPolicy: "full-access" });
    const call = { turnThread: thread, current: thread };

    await updates.update({ ...call, issue, action: { kind: "set-state", state: "closed" } });
    await updates.create?.({
      ...call,
      issue: { forge: "github", owner: "acme", repository: "site", title: "Tracked" },
    });
    await updates.link?.({ ...call, issue });
    await updates.unlink?.({ ...call, issue });
    const onEnterprise = expect.objectContaining({ host: "github.acme.example" });
    expect(agentSetState.mock.calls[0]?.[1]).toEqual(onEnterprise);
    expect(agentCreateGithub.mock.calls[0]?.[0]).toEqual(onEnterprise);
    // A created issue is linked to the thread too, on the same host.
    expect(linkStore.mock.calls.map(([linked]) => linked)).toEqual([onEnterprise, onEnterprise]);
    expect(unlinkStore).toHaveBeenCalledWith(onEnterprise);

    projectHost = { status: "signed-out", host: "github.acme.example" };
    const refused = {
      isError: true,
      result: {
        error: "unauthorized",
        message: expect.stringContaining("gh auth login --hostname github.acme.example"),
      },
    };
    expect(
      await updates.update({ ...call, issue, action: { kind: "comment", body: "Done." } }),
    ).toMatchObject(refused);
    expect(
      await updates.create?.({
        ...call,
        issue: { forge: "github", owner: "acme", repository: "site", title: "Tracked" },
      }),
    ).toMatchObject(refused);
    expect(await updates.link?.({ ...call, issue })).toMatchObject(refused);
    expect(await updates.unlink?.({ ...call, issue })).toMatchObject(refused);
    expect(agentComment).not.toHaveBeenCalled();
    expect(agentCreateGithub).toHaveBeenCalledTimes(1);
    expect(linkStore).toHaveBeenCalledTimes(2);
    expect(unlinkStore).toHaveBeenCalledTimes(1);
  });

  it("shows the complete GitHub and Linear issue creation payload in approval and refuses oversized payloads", async () => {
    const ask = vi.fn(async (_summary: string) => "approved" as const);
    const agentCreateGithub = vi.fn(
      async (input: { owner: string; repository: string; title: string }) => ({
        status: "created" as const,
        issue: {
          forge: "github" as const,
          owner: input.owner,
          repository: input.repository,
          number: 77,
        },
        url: `https://github.com/${input.owner}/${input.repository}/issues/77`,
        title: input.title,
      }),
    );
    const agentCreateLinear = vi.fn(async (_threadId: string, input: { title: string }) => ({
      status: "created" as const,
      issue: { forge: "linear" as const, issueId: "lin-77", identifier: "ENG-77" },
      url: "https://linear.app/octant/issue/ENG-77",
      title: input.title,
    }));
    const updates = linkedIssueUpdatePort({
      linked: () => [],
      projectAllowsUpdates: () => false,
      readOutsideContent: () => false,
      ask,
      allowUnlinked: true,
      writes: {
        agentSetState: async () => ({ status: "applied" }),
        agentComment: async () => ({ status: "applied" }),
        agentCreateGithub,
        agentCreateLinear,
      },
    });
    const gatedThread = makeThread({ executionPolicy: "approval-gated" });

    expect(
      await updates.create?.({
        turnThread: gatedThread,
        current: gatedThread,
        issue: {
          forge: "github",
          owner: "octocat",
          repository: "octant",
          title: "Include complete payload in approval",
          body: "Full GitHub issue description text.",
          labels: ["security", "bug"],
          assignees: ["alice", "bob"],
        },
      }),
    ).toMatchObject({ isError: false, result: { operation: "create", number: 77 } });
    const ghPrompt = String(ask.mock.calls[0]?.[0] ?? "");
    expect(ghPrompt).toContain("octocat/octant");
    expect(ghPrompt).toContain("Title: Include complete payload in approval");
    expect(ghPrompt).toContain("Labels: security, bug");
    expect(ghPrompt).toContain("Assignees: alice, bob");
    expect(ghPrompt).toContain("Full GitHub issue description text.");

    expect(
      await updates.create?.({
        turnThread: gatedThread,
        current: gatedThread,
        issue: {
          forge: "linear",
          teamId: "team-1",
          projectId: "proj-9",
          title: "Track Linear payload approval",
          description: "Full Linear description text.",
        },
      }),
    ).toMatchObject({ isError: false, result: { operation: "create", identifier: "ENG-77" } });
    const linearPrompt = String(ask.mock.calls[1]?.[0] ?? "");
    expect(linearPrompt).toContain("Linear team team-1 (project proj-9)");
    expect(linearPrompt).toContain("Title: Track Linear payload approval");
    expect(linearPrompt).toContain("Full Linear description text.");

    const hugeDescription = "d".repeat(2_200);
    expect(
      await updates.create?.({
        turnThread: gatedThread,
        current: gatedThread,
        issue: {
          forge: "github",
          owner: "octocat",
          repository: "octant",
          title: "Too long for approval",
          body: hugeDescription,
        },
      }),
    ).toMatchObject({ isError: true, result: { error: "issue-too-long-to-approve" } });
    expect(
      await updates.create?.({
        turnThread: gatedThread,
        current: gatedThread,
        issue: {
          forge: "linear",
          teamId: "team-1",
          title: "Too long for approval",
          description: hugeDescription,
        },
      }),
    ).toMatchObject({ isError: true, result: { error: "issue-too-long-to-approve" } });
    // Oversized payloads are refused before asking or writing to the tracker.
    expect(ask).toHaveBeenCalledTimes(2);
    expect(agentCreateGithub).toHaveBeenCalledTimes(1);
    expect(agentCreateLinear).toHaveBeenCalledTimes(1);
  });

  it("writes to a linked issue, an unlinked one and a new one with no card outside Strict when the Project never set its switch, asks once it is turned off, and under Strict still asks for the unlinked and the new one", async () => {
    const linked: LinkedIssueRef = { forge: "linear", identifier: "ENG-1", issueId: "lin-1" };
    const other: LinkedIssueRef = { forge: "linear", identifier: "ENG-2", issueId: "lin-2" };
    const project: { agentsMayUpdateIssues?: boolean } = {};
    let strict = false;
    const ask = vi.fn(async (_summary: string) => "denied" as const);
    const agentComment = vi.fn(async () => ({ status: "applied" as const }));
    const agentCreateLinear = vi.fn(async (_threadId: string, input: { title: string }) => ({
      status: "created" as const,
      issue: { forge: "linear" as const, issueId: "lin-9", identifier: "ENG-9" },
      url: "https://linear.app/octant/issue/ENG-9",
      title: input.title,
    }));
    const updates = linkedIssueUpdatePort({
      linked: () => [linked],
      projectAllowsUpdates: () => codeProjectAgentsMayUpdateIssues({ type: "code", ...project }),
      readOutsideContent: () => false,
      readStrict: () => strict,
      ask,
      allowUnlinked: true,
      writes: {
        agentSetState: async () => ({ status: "applied" }),
        agentComment,
        agentCreateLinear,
      },
    });
    const gatedThread = makeThread({ executionPolicy: "approval-gated" });
    const writeAll = async () => [
      await updates.update({
        turnThread: gatedThread,
        current: gatedThread,
        issue: linked,
        action: { kind: "comment", body: "Fixed on the branch." },
      }),
      await updates.update({
        turnThread: gatedThread,
        current: gatedThread,
        issue: other,
        action: { kind: "comment", body: "Related." },
      }),
      await updates.create?.({
        turnThread: gatedThread,
        current: gatedThread,
        issue: { forge: "linear", teamId: "team-1", title: "Follow the new rule" },
      }),
    ];
    for (const result of await writeAll()) expect(result).toMatchObject({ isError: false });
    expect(ask).not.toHaveBeenCalled();
    expect(agentComment).toHaveBeenCalledTimes(2);
    expect(agentCreateLinear).toHaveBeenCalledTimes(1);

    project.agentsMayUpdateIssues = false;
    for (const result of await writeAll()) expect(result).toMatchObject({ isError: true });
    expect(ask).toHaveBeenCalledTimes(3);
    expect(agentComment).toHaveBeenCalledTimes(2);
    expect(agentCreateLinear).toHaveBeenCalledTimes(1);

    // Under Strict the switch still stands in for the linked issue's ask, but
    // an unlinked issue and a new one ask below Full access as they always have.
    delete project.agentsMayUpdateIssues;
    strict = true;
    const [linkedResult, otherResult, created] = await writeAll();
    expect(linkedResult).toMatchObject({ isError: false });
    expect(otherResult).toMatchObject({ isError: true });
    expect(created).toMatchObject({ isError: true });
    expect(ask).toHaveBeenCalledTimes(5);
    expect(agentComment).toHaveBeenCalledTimes(3);
    expect(agentCreateLinear).toHaveBeenCalledTimes(1);
  });
});
