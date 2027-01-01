import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeThreadId } from "@octant/contracts";
import {
  GhPullRequestPort,
  createGhCommandPort,
  type GhCommandPort,
  type GhCommandResult,
} from "./ghPullRequestPort";
import type { ForgeDeliveryTarget } from "./forgePullRequestPorts";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

const request = {
  threadId: decodeThreadId("84000000-0000-4000-8000-000000000001"),
  title: "Delivery notes",
  body: "Verified implementation.",
} as const;
const target = {
  authorization: "confirmed-delivery-target",
  host: "github.com",
  baseRepository: "octant/octant",
  baseBranch: "development",
  head: "octocat:feature/phase-7",
} as const;

const pullRequest = {
  number: 175,
  url: "https://github.com/octant/octant/pull/175",
  state: "OPEN",
  baseRefName: "development",
  headRefName: "feature/phase-7",
  headRepositoryOwner: { login: "octocat" },
};

function fixture(
  results: readonly GhCommandResult[],
  resolvedTarget: ForgeDeliveryTarget | undefined | null = target,
) {
  const queue = [...results];
  const command: GhCommandPort = {
    run: vi.fn(async () => queue.shift() ?? { exitCode: 1, stdout: "" }),
  };
  return {
    command,
    port: new GhPullRequestPort({
      command,
      resolveTarget: vi.fn(async () => resolvedTarget ?? undefined),
      inheritedEnvironment: {
        PATH: "/usr/bin",
        GH_TOKEN: "secret",
        GITHUB_TOKEN: "secret-too",
        GH_ENTERPRISE_TOKEN: "secret-three",
        OCTANT_SIMULATOR_DEVICE_BROKER_TOKEN: "only-for-the-host",
        OCTANT_CREDENTIAL_BROKER_TOKEN: "only-for-the-host",
        OCTANT_DESKTOP_BRIDGE_SECRET: "only-for-the-host",
      },
    }),
  };
}

function listResult(values: readonly unknown[], exitCode = 0): GhCommandResult {
  return { exitCode, stdout: JSON.stringify(values) };
}

function repoIdentityResult(
  nodeId = "R_kgDOOctantBase",
  owner = "octant",
  name = "octant",
): GhCommandResult {
  return {
    exitCode: 0,
    stdout: JSON.stringify({ data: { repository: { id: nodeId, owner: { login: owner }, name } } }),
  };
}

describe("GhPullRequestPort", () => {
  it("returns one exact existing PR without creating or exposing ambient tokens", async () => {
    const { command, port } = fixture([
      listResult([{ ...pullRequest, id: "PR_kwDO175" }]),
      repoIdentityResult(),
    ]);

    await expect(port.ensure(request, new AbortController().signal)).resolves.toEqual({
      status: "existing",
      pullRequest: {
        number: 175,
        url: pullRequest.url,
        state: "open",
        baseRepository: target.baseRepository,
        baseBranch: target.baseBranch,
        headOwner: "octocat",
        headBranch: "feature/phase-7",
        pullRequestNodeId: "PR_kwDO175",
        baseRepositoryNodeId: "R_kgDOOctantBase",
      },
    });

    expect(command.run).toHaveBeenCalledTimes(2);
    expect(command.run).toHaveBeenNthCalledWith(
      1,
      [
        "pr",
        "list",
        "--repo",
        `github.com/${target.baseRepository}`,
        "--head",
        "feature/phase-7",
        "--state",
        "open",
        "--limit",
        "2",
        "--json",
        "id,number,url,state,baseRefName,headRefName,headRepositoryOwner",
      ],
      expect.objectContaining({
        environment: expect.objectContaining({
          PATH: "/usr/bin",
          GIT_TERMINAL_PROMPT: "0",
          GH_PROMPT_DISABLED: "1",
        }),
        stdin: undefined,
      }),
      expect.any(AbortSignal),
    );
    const environment = vi.mocked(command.run).mock.calls[0]![1].environment;
    expect(environment).not.toHaveProperty("GH_TOKEN");
    expect(environment).not.toHaveProperty("GITHUB_TOKEN");
    expect(environment).not.toHaveProperty("GH_ENTERPRISE_TOKEN");
    // `gh` runs extensions and credential helpers; the desktop's broker
    // coordinates would let any of them act outside approval and evidence.
    expect(environment).not.toHaveProperty("OCTANT_SIMULATOR_DEVICE_BROKER_TOKEN");
    expect(environment).not.toHaveProperty("OCTANT_CREDENTIAL_BROKER_TOKEN");
    expect(environment).not.toHaveProperty("OCTANT_DESKTOP_BRIDGE_SECRET");
  });

  it("opens a draft stacked on another branch that has an open pull request", async () => {
    const stacked = { ...pullRequest, baseRefName: "feature/phase-6" };
    const { command, port } = fixture([
      listResult([]),
      listResult([{ number: 174, headRefName: "feature/phase-6" }]),
      { exitCode: 0, stdout: `${pullRequest.url}\n` },
      listResult([stacked]),
    ]);

    await expect(
      port.ensure(
        { ...request, draft: true, baseBranch: "feature/phase-6" },
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({
      status: "created",
      draft: true,
      pullRequest: { number: 175, baseBranch: "feature/phase-6", headBranch: "feature/phase-7" },
    });
    expect(vi.mocked(command.run).mock.calls[2]![0]).toEqual([
      "pr",
      "create",
      "--repo",
      `github.com/${target.baseRepository}`,
      "--base",
      "feature/phase-6",
      "--head",
      target.head,
      "--title",
      request.title,
      "--body-file",
      "-",
      "--draft",
    ]);
  });

  it("opens from a named local branch under the thread's head owner instead of the thread's branch", async () => {
    const named = { ...pullRequest, number: 176, headRefName: "feature/phase-8" };
    const { command, port } = fixture([
      listResult([]),
      { exitCode: 0, stdout: `${pullRequest.url}\n` },
      listResult([named]),
    ]);

    await expect(
      port.ensure({ ...request, headBranch: "feature/phase-8" }, new AbortController().signal),
    ).resolves.toMatchObject({
      status: "created",
      pullRequest: { number: 176, headBranch: "feature/phase-8" },
    });
    expect(vi.mocked(command.run).mock.calls[1]![0]).toEqual([
      "pr",
      "create",
      "--repo",
      `github.com/${target.baseRepository}`,
      "--base",
      target.baseBranch,
      "--head",
      "octocat:feature/phase-8",
      "--title",
      request.title,
      "--body-file",
      "-",
    ]);
  });

  it("refuses to stack on a branch with no open pull request and creates nothing", async () => {
    const { command, port } = fixture([listResult([]), listResult([])]);

    await expect(
      port.ensure({ ...request, baseBranch: "feature/abandoned" }, new AbortController().signal),
    ).resolves.toEqual({ status: "unavailable", code: "invalid-base" });
    expect(command.run).toHaveBeenCalledTimes(2);
    expect(vi.mocked(command.run).mock.calls.map(([arguments_]) => arguments_[1])).toEqual([
      "list",
      "list",
    ]);
  });

  it("refuses to stack the thread's branch on itself", async () => {
    const { command, port } = fixture([listResult([])]);

    await expect(
      port.ensure({ ...request, baseBranch: "feature/phase-7" }, new AbortController().signal),
    ).resolves.toEqual({ status: "unavailable", code: "invalid-base" });
    expect(command.run).toHaveBeenCalledOnce();
  });

  it("edits and marks ready the open pull request found by the thread's own head", async () => {
    const { command, port } = fixture([
      listResult([pullRequest]),
      repoIdentityResult(),
      { exitCode: 0, stdout: "" },
      { exitCode: 0, stdout: "" },
    ]);

    await expect(
      port.update(
        { threadId: request.threadId, title: "Ready now", body: "Final notes.", draft: false },
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({ status: "updated", draft: false, pullRequest: { number: 175 } });
    const calls = vi.mocked(command.run).mock.calls;
    expect(calls[2]![0]).toEqual([
      "pr",
      "edit",
      "175",
      "--repo",
      `github.com/${target.baseRepository}`,
      "--title",
      "Ready now",
      "--body-file",
      "-",
    ]);
    expect(calls[2]![1].stdin).toBe("Final notes.");
    expect(calls[3]![0]).toEqual([
      "pr",
      "ready",
      "175",
      "--repo",
      `github.com/${target.baseRepository}`,
    ]);
  });

  it("turns the open pull request back into a draft", async () => {
    const { command, port } = fixture([
      listResult([pullRequest]),
      repoIdentityResult(),
      { exitCode: 0, stdout: "" },
    ]);

    await expect(
      port.update({ threadId: request.threadId, draft: true }, new AbortController().signal),
    ).resolves.toMatchObject({ status: "updated", draft: true });
    expect(vi.mocked(command.run).mock.calls[2]![0]).toEqual([
      "pr",
      "ready",
      "175",
      "--repo",
      `github.com/${target.baseRepository}`,
      "--undo",
    ]);
  });

  it("changes nothing when the thread's branch has no open pull request", async () => {
    const { command, port } = fixture([listResult([])]);

    await expect(
      port.update({ threadId: request.threadId, draft: false }, new AbortController().signal),
    ).resolves.toEqual({ status: "none" });
    expect(command.run).toHaveBeenCalledOnce();
  });

  it("reports an edit GitHub refused as unavailable", async () => {
    const { port } = fixture([
      listResult([pullRequest]),
      repoIdentityResult(),
      { exitCode: 1, stdout: "" },
    ]);

    await expect(
      port.update({ threadId: request.threadId, title: "New" }, new AbortController().signal),
    ).resolves.toEqual({ status: "unavailable", code: "pr-update-unavailable" });
  });

  it("creates once and then re-observes the exact PR for retry-safe identity", async () => {
    const { command, port } = fixture([
      listResult([]),
      { exitCode: 0, stdout: `${pullRequest.url}\n` },
      listResult([pullRequest]),
      repoIdentityResult(),
      listResult([pullRequest]),
      repoIdentityResult(),
    ]);
    const signal = new AbortController().signal;

    await expect(port.ensure(request, signal)).resolves.toMatchObject({
      status: "created",
      pullRequest: { number: 175, url: pullRequest.url },
    });
    await expect(port.ensure(request, signal)).resolves.toMatchObject({
      status: "existing",
      pullRequest: { number: 175 },
    });

    expect(command.run).toHaveBeenNthCalledWith(
      2,
      [
        "pr",
        "create",
        "--repo",
        `github.com/${target.baseRepository}`,
        "--base",
        target.baseBranch,
        "--head",
        target.head,
        "--title",
        request.title,
        "--body-file",
        "-",
      ],
      expect.objectContaining({ stdin: request.body }),
      signal,
    );
    expect(
      vi
        .mocked(command.run)
        .mock.calls.filter(([arguments_]) => arguments_[0] === "pr" && arguments_[1] === "create"),
    ).toHaveLength(1);
  });

  it("re-observes after an uncertain create failure instead of duplicating the PR", async () => {
    const { port } = fixture([
      listResult([]),
      { exitCode: 1, stdout: "private failure" },
      listResult([pullRequest]),
    ]);

    await expect(port.ensure(request, new AbortController().signal)).resolves.toMatchObject({
      status: "existing",
      pullRequest: { number: 175 },
    });
  });

  it.each([
    ["blank title", { ...request, title: " " }],
    ["NUL title", { ...request, title: "unsafe\0title" }],
  ])("rejects %s before invoking gh", async (_label, invalid) => {
    const { command, port } = fixture([]);

    await expect(port.ensure(invalid, new AbortController().signal)).resolves.toEqual({
      status: "unavailable",
      code: "invalid-target",
    });
    expect(command.run).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", null],
    ["invalid repository", { ...target, baseRepository: "not-a-repository" }],
    ["unsafe base", { ...target, baseBranch: "--force" }],
    ["implicit head owner", { ...target, head: "feature/phase-7" }],
    ["unsafe head", { ...target, head: "owner:feature..oops" }],
  ])("rejects a %s authoritative delivery target before invoking gh", async (_label, invalid) => {
    const { command, port } = fixture([], invalid as never);

    await expect(port.ensure(request, new AbortController().signal)).resolves.toEqual({
      status: "unavailable",
      code: "invalid-target",
    });
    expect(command.run).not.toHaveBeenCalled();
  });

  it("fails closed when the gh command port rejects", async () => {
    const command: GhCommandPort = {
      run: vi.fn(async () => {
        throw new Error("private spawn failure");
      }),
    };
    const port = new GhPullRequestPort({
      command,
      resolveTarget: vi.fn(async () => target),
    });

    await expect(port.ensure(request, new AbortController().signal)).resolves.toEqual({
      status: "unavailable",
      code: "pr-observation-unavailable",
    });
  });

  it("terminates a hung gh process at the configured deadline", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-gh-timeout-"));
    temporaryDirectories.push(directory);
    const executable = join(directory, "gh");
    writeFileSync(executable, "#!/bin/sh\nsleep 60\n", { mode: 0o700 });
    chmodSync(executable, 0o700);
    const port = new GhPullRequestPort({
      command: createGhCommandPort({ ghPath: executable, timeoutMs: 20 }),
      resolveTarget: async () => target,
    });

    await expect(port.ensure(request, new AbortController().signal)).resolves.toEqual({
      status: "unavailable",
      code: "pr-observation-unavailable",
    });
  });

  it.each([
    ["ambiguous", listResult([pullRequest, { ...pullRequest, number: 176 }])],
    ["malformed", { exitCode: 0, stdout: "not-json" }],
    ["unavailable", { exitCode: 1, stdout: "private failure" }],
  ])("fails closed for %s PR observation", async (_label, observed) => {
    const { port } = fixture([observed]);

    await expect(port.ensure(request, new AbortController().signal)).resolves.toEqual({
      status: "unavailable",
      code: "pr-observation-unavailable",
    });
  });
});

const reviewRequest = { threadId: request.threadId, maxDiffBytes: 1_048_576 } as const;
const headSha = "a".repeat(40);
const detailJson = JSON.stringify({
  number: 175,
  title: "Delivery notes",
  state: "OPEN",
  isDraft: false,
  body: "Verified implementation.",
  author: { login: "octocat" },
  baseRefName: "development",
  headRefName: "feature/phase-7",
  headRefOid: headSha,
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  url: pullRequest.url,
  commits: [{ oid: headSha, messageHeadline: "feat: phase 7", authors: [{ login: "octocat" }] }],
  files: [{ path: "apps/web/src/checkout/x.ts", additions: 5, deletions: 1 }],
  statusCheckRollup: [
    { __typename: "CheckRun", name: "web tests", status: "COMPLETED", conclusion: "SUCCESS" },
    { __typename: "StatusContext", context: "ci/build", state: "PENDING" },
  ],
  reviews: [{ author: { login: "reviewer" }, state: "APPROVED", body: "LGTM" }],
  comments: [{ author: { login: "octocat" }, body: "Ready." }],
});
const diffText = "diff --git a/x b/x\n@@ -1 +1 @@\n-old\n+new\n";

describe("GhPullRequestPort.observeReview", () => {
  it("observes every read-only section of the linked PR without mutating GitHub", async () => {
    const { command, port } = fixture([
      listResult([{ ...pullRequest, id: "PR_kwDO175" }]),
      repoIdentityResult(),
      { exitCode: 0, stdout: detailJson },
      { exitCode: 0, stdout: diffText },
    ]);

    await expect(port.observeReview(reviewRequest, new AbortController().signal)).resolves.toEqual({
      status: "observed",
      freshness: "fresh",
      ambiguous: false,
      staleSections: [],
      pullRequest: {
        number: 175,
        url: pullRequest.url,
        title: "Delivery notes",
        state: "open",
        baseRepository: target.baseRepository,
        baseBranch: target.baseBranch,
        headRepository: "octocat",
        headBranch: "feature/phase-7",
        headSha,
        author: "octocat",
        mergeability: "mergeable",
        matchesDeliveryBranch: true,
        checkCounts: { passed: 1, total: 2 },
        pullRequestNodeId: "PR_kwDO175",
        baseRepositoryNodeId: "R_kgDOOctantBase",
      },
      description: "Verified implementation.",
      diff: diffText,
      diffTruncated: false,
      commits: [{ oid: headSha, messageHeadline: "feat: phase 7", author: "octocat" }],
      files: [{ path: "apps/web/src/checkout/x.ts", additions: 5, deletions: 1 }],
      checks: [
        { name: "web tests", state: "success" },
        { name: "ci/build", state: "pending" },
      ],
      reviews: [{ author: "reviewer", state: "approved", body: "LGTM" }],
      comments: [{ author: "octocat", body: "Ready." }],
    });

    const subcommands = vi
      .mocked(command.run)
      .mock.calls.map(([arguments_]) => `${arguments_[0]} ${arguments_[1]}`);
    expect(subcommands).toEqual(["pr list", "api graphql", "pr view", "pr diff"]);
  });

  it("preserves HTTPS detailsUrl and targetUrl on observed checks while dropping unsafe URLs", async () => {
    const withUrls = JSON.stringify({
      ...JSON.parse(detailJson),
      statusCheckRollup: [
        {
          __typename: "CheckRun",
          name: "web tests",
          status: "COMPLETED",
          conclusion: "SUCCESS",
          detailsUrl: "https://github.com/octant/octant/actions/runs/175/job/1",
        },
        {
          __typename: "StatusContext",
          context: "ci/build",
          state: "PENDING",
          targetUrl: "https://ci.example.com/builds/175",
        },
        {
          __typename: "CheckRun",
          name: "bad-url",
          status: "COMPLETED",
          conclusion: "FAILURE",
          detailsUrl: "javascript:alert(1)",
        },
      ],
    });
    const { port } = fixture([
      listResult([{ ...pullRequest, id: "PR_kwDO175" }]),
      repoIdentityResult(),
      { exitCode: 0, stdout: withUrls },
      { exitCode: 0, stdout: diffText },
    ]);

    const result = await port.observeReview(reviewRequest, new AbortController().signal);
    expect(result.status).toBe("observed");
    if (result.status !== "observed") return;
    expect(result.checks).toEqual([
      {
        name: "web tests",
        state: "success",
        detailsUrl: "https://github.com/octant/octant/actions/runs/175/job/1",
      },
      {
        name: "ci/build",
        state: "pending",
        detailsUrl: "https://ci.example.com/builds/175",
      },
      { name: "bad-url", state: "failure" },
    ]);
  });

  it("marks checksTruncated and preserves full checkCounts when a detail rollup exceeds 500 checks", async () => {
    const sixHundredPending = Array.from({ length: 600 }, (_, index) => ({
      __typename: "CheckRun",
      name: `run-${String(index).padStart(3, "0")}`,
      status: "IN_PROGRESS",
      conclusion: null,
    }));
    const largeDetail = JSON.stringify({
      ...JSON.parse(detailJson),
      statusCheckRollup: sixHundredPending,
    });
    const { port } = fixture([
      listResult([{ ...pullRequest, id: "PR_kwDO175" }]),
      repoIdentityResult(),
      { exitCode: 0, stdout: largeDetail },
      { exitCode: 0, stdout: diffText },
    ]);

    const result = await port.observeReview(reviewRequest, new AbortController().signal);
    expect(result.status).toBe("observed");
    if (result.status !== "observed") return;
    expect(result.checks).toHaveLength(500);
    expect(result.checksTruncated).toBe(true);
    expect(result.pullRequest.checkCounts).toEqual({ passed: 0, total: 600 });
  });

  it("labels detail sections stale and stays ambiguous when gh pr view fails", async () => {
    const { port } = fixture([
      listResult([pullRequest]),
      repoIdentityResult(),
      { exitCode: 1, stdout: "private failure" },
      { exitCode: 0, stdout: diffText },
    ]);

    const result = await port.observeReview(reviewRequest, new AbortController().signal);
    expect(result).toMatchObject({
      status: "observed",
      freshness: "stale",
      ambiguous: true,
      description: "",
      diff: diffText,
      pullRequest: { number: 175, title: "", state: "open" },
    });
    expect(result.status === "observed" ? [...result.staleSections].sort() : []).toEqual([
      "checks",
      "comments",
      "commits",
      "description",
      "files",
      "reviews",
    ]);
  });

  it("labels only the diff stale when gh pr diff fails", async () => {
    const { port } = fixture([
      listResult([pullRequest]),
      repoIdentityResult(),
      { exitCode: 0, stdout: detailJson },
      { exitCode: 1, stdout: "" },
    ]);

    await expect(
      port.observeReview(reviewRequest, new AbortController().signal),
    ).resolves.toMatchObject({
      status: "observed",
      freshness: "stale",
      ambiguous: true,
      staleSections: ["diff"],
      diff: "",
      description: "Verified implementation.",
    });
  });

  it("truncates the diff to the exact byte budget", async () => {
    const { port } = fixture([
      listResult([pullRequest]),
      repoIdentityResult(),
      { exitCode: 0, stdout: detailJson },
      { exitCode: 0, stdout: "0123456789" },
    ]);

    await expect(
      port.observeReview({ ...reviewRequest, maxDiffBytes: 4 }, new AbortController().signal),
    ).resolves.toMatchObject({ status: "observed", diff: "0123", diffTruncated: true });
  });

  it("returns none when no PR is linked and unavailable when observation fails", async () => {
    const none = fixture([listResult([])]);
    await expect(
      none.port.observeReview(reviewRequest, new AbortController().signal),
    ).resolves.toEqual({ status: "none" });
    expect(none.command.run).toHaveBeenCalledOnce();

    const broken = fixture([{ exitCode: 1, stdout: "private failure" }]);
    await expect(
      broken.port.observeReview(reviewRequest, new AbortController().signal),
    ).resolves.toEqual({ status: "unavailable" });
  });
});

describe("GhPullRequestPort.observeReviewByIdentity", () => {
  const identityRequest = {
    host: "github.com",
    owner: "octant",
    name: "octant",
    number: 175,
    maxDiffBytes: 1_048_576,
  } as const;

  it("observes every read-only section by repository identity without resolving a thread", async () => {
    const { command, port } = fixture([
      { exitCode: 0, stdout: JSON.stringify({ ...JSON.parse(detailJson), id: "PR_kwDO175" }) },
      { exitCode: 0, stdout: diffText },
      repoIdentityResult(),
    ]);

    await expect(
      port.observeReviewByIdentity(identityRequest, new AbortController().signal),
    ).resolves.toEqual({
      status: "observed",
      freshness: "fresh",
      ambiguous: false,
      staleSections: [],
      pullRequest: {
        number: 175,
        url: pullRequest.url,
        title: "Delivery notes",
        state: "open",
        baseRepository: target.baseRepository,
        baseBranch: target.baseBranch,
        headRepository: "",
        headBranch: "feature/phase-7",
        headSha,
        author: "octocat",
        mergeability: "mergeable",
        matchesDeliveryBranch: false,
        checkCounts: { passed: 1, total: 2 },
        pullRequestNodeId: "PR_kwDO175",
        baseRepositoryNodeId: "R_kgDOOctantBase",
      },
      description: "Verified implementation.",
      diff: diffText,
      diffTruncated: false,
      commits: [{ oid: headSha, messageHeadline: "feat: phase 7", author: "octocat" }],
      files: [{ path: "apps/web/src/checkout/x.ts", additions: 5, deletions: 1 }],
      checks: [
        { name: "web tests", state: "success" },
        { name: "ci/build", state: "pending" },
      ],
      reviews: [{ author: "reviewer", state: "approved", body: "LGTM" }],
      comments: [{ author: "octocat", body: "Ready." }],
    });

    const subcommands = vi
      .mocked(command.run)
      .mock.calls.map(([arguments_]) => `${arguments_[0]} ${arguments_[1]}`);
    expect(subcommands).toEqual(["pr view", "pr diff", "api graphql"]);
  });

  it("reads line counts and auto-merge of one pull request by identity, and records them only for an open one", async () => {
    const open = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify({
          ...JSON.parse(detailJson),
          additions: 40,
          deletions: 8,
          autoMergeRequest: { enabledAt: "2026-08-22T07:00:00Z" },
        }),
      },
      { exitCode: 0, stdout: diffText },
    ]);
    const merged = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify({
          ...JSON.parse(detailJson),
          state: "MERGED",
          additions: 40,
          deletions: 8,
          autoMergeRequest: { enabledAt: "2026-08-22T07:00:00Z" },
        }),
      },
      { exitCode: 0, stdout: diffText },
    ]);
    const signal = new AbortController().signal;
    expect(await open.port.observeReviewByIdentity(identityRequest, signal)).toMatchObject({
      pullRequest: { additions: 40, deletions: 8, merging: "auto-merge" },
    });
    const settled = await merged.port.observeReviewByIdentity(identityRequest, signal);
    expect(settled).toMatchObject({ pullRequest: { additions: 40, deletions: 8 } });
    if (settled.status === "observed") expect("merging" in settled.pullRequest).toBe(false);
    expect(vi.mocked(open.command.run).mock.calls[0]?.[0]?.at(-1)).toContain(
      "additions,deletions,autoMergeRequest",
    );
  });

  it("reads the issues a pull request closes in its own repository from the exported array", async () => {
    // `gh pr view --json closingIssuesReferences` answers a plain array of
    // {number,url,repository} items, not a GraphQL `nodes` connection.
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify({
          ...JSON.parse(detailJson),
          closingIssuesReferences: [
            {
              number: 41,
              url: "https://github.com/octant/octant/issues/41",
              repository: { name: "octant", owner: { login: "octant" } },
            },
            {
              number: 42,
              url: "https://github.com/octant/octant/issues/42",
              repository: { name: "octant", owner: { login: "octant" } },
            },
            {
              number: 43,
              url: "https://github.com/elsewhere/tracker/issues/43",
              repository: { name: "tracker", owner: { login: "elsewhere" } },
            },
            { number: 0 },
          ],
        }),
      },
      { exitCode: 0, stdout: diffText },
    ]);

    const result = await port.observeReviewByIdentity(
      identityRequest,
      new AbortController().signal,
    );
    expect(result).toMatchObject({ pullRequest: { closingIssueNumbers: [41, 42] } });
  });

  it("returns unavailable when both gh pr view and gh pr diff fail", async () => {
    const { port } = fixture([
      { exitCode: 1, stdout: "private failure" },
      { exitCode: 1, stdout: "" },
    ]);

    await expect(
      port.observeReviewByIdentity(identityRequest, new AbortController().signal),
    ).resolves.toEqual({ status: "unavailable" });
  });

  it("carries reaction summaries and node IDs from the GraphQL extras query for PR body, reviews, and comments", async () => {
    const { port } = fixture([
      { exitCode: 0, stdout: JSON.stringify({ ...JSON.parse(detailJson), id: "PR_kwDO175" }) },
      { exitCode: 0, stdout: diffText },
      {
        exitCode: 0,
        stdout: JSON.stringify({
          data: {
            repository: {
              id: "R_kgDOOctantBase",
              name: "octant",
              owner: { login: "octant" },
              pullRequest: {
                id: "PR_kwDO175",
                reactionGroups: [
                  { content: "THUMBS_UP", viewerHasReacted: true, reactors: { totalCount: 3 } },
                  { content: "EYES", viewerHasReacted: false, reactors: { totalCount: 0 } },
                ],
                reviews: {
                  nodes: [
                    {
                      id: "PRR_1",
                      reactionGroups: [
                        { content: "HEART", viewerHasReacted: false, reactors: { totalCount: 1 } },
                      ],
                    },
                  ],
                },
                comments: {
                  nodes: [
                    {
                      id: "IC_1",
                      reactionGroups: [
                        { content: "ROCKET", viewerHasReacted: true, reactors: { totalCount: 2 } },
                      ],
                    },
                  ],
                },
              },
            },
          },
        }),
      },
    ]);

    const result = await port.observeReviewByIdentity(
      identityRequest,
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "observed",
      reactions: [{ content: "THUMBS_UP", count: 3, viewerHasReacted: true }],
      reviews: [
        {
          id: "PRR_1",
          author: "reviewer",
          reactions: [{ content: "HEART", count: 1, viewerHasReacted: false }],
        },
      ],
      comments: [
        {
          id: "IC_1",
          author: "octocat",
          reactions: [{ content: "ROCKET", count: 2, viewerHasReacted: true }],
        },
      ],
    });
  });
});

describe("GhPullRequestPort.mergeByIdentity", () => {
  const mergeRequest = {
    host: "github.com",
    owner: "octant",
    name: "octant",
    number: 175,
    method: "squash" as const,
    headSha,
  };

  it("re-reads the PR and pins the merge to the observed head SHA", async () => {
    const { command, port } = fixture([
      { exitCode: 0, stdout: detailJson },
      { exitCode: 0, stdout: "" },
    ]);

    await expect(port.mergeByIdentity(mergeRequest, new AbortController().signal)).resolves.toEqual(
      { status: "merged" },
    );
    expect(command.run).toHaveBeenNthCalledWith(
      2,
      [
        "pr",
        "merge",
        "175",
        "--repo",
        "github.com/octant/octant",
        "--squash",
        "--match-head-commit",
        headSha,
      ],
      expect.objectContaining({ stdin: undefined }),
      expect.any(AbortSignal),
    );
  });

  it("refuses a merge when the fresh observation is not mergeable", async () => {
    const notMergeable = JSON.stringify({
      ...JSON.parse(detailJson),
      mergeable: "CONFLICTING",
    });
    const { command, port } = fixture([{ exitCode: 0, stdout: notMergeable }]);

    await expect(port.mergeByIdentity(mergeRequest, new AbortController().signal)).resolves.toEqual(
      { status: "refused", reason: "not-mergeable" },
    );
    expect(command.run).toHaveBeenCalledOnce();
  });

  it("refuses a merge when the reviewed head is no longer the observed head", async () => {
    const moved = JSON.stringify({
      ...JSON.parse(detailJson),
      headRefOid: "b".repeat(40),
    });
    const { command, port } = fixture([{ exitCode: 0, stdout: moved }]);

    await expect(port.mergeByIdentity(mergeRequest, new AbortController().signal)).resolves.toEqual(
      { status: "refused", reason: "stale" },
    );
    // The re-read refused before any merge command was issued.
    expect(command.run).toHaveBeenCalledOnce();
  });

  it("refuses a merge whose unchanged head was pointed at a branch the person did not confirm", async () => {
    const { command, port } = fixture([{ exitCode: 0, stdout: detailJson }]);

    await expect(
      port.mergeByIdentity(
        { ...mergeRequest, expectedBaseBranch: "another-branch" },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "stale" });
    expect(command.run).toHaveBeenCalledOnce();
  });

  it("turns a changed head reported by GitHub into a stale refusal", async () => {
    const { port } = fixture([
      { exitCode: 0, stdout: detailJson },
      { exitCode: 1, stdout: "", stderr: "head commit is not at the expected revision" },
    ]);

    await expect(port.mergeByIdentity(mergeRequest, new AbortController().signal)).resolves.toEqual(
      { status: "refused", reason: "stale" },
    );
  });
});

describe("GhPullRequestPort active list", () => {
  const activeRow = {
    number: 12,
    title: "List active pull requests",
    isDraft: false,
    author: { login: "octocat" },
    updatedAt: "2026-08-22T07:00:00Z",
    url: "https://github.com/octant/octant/pull/12",
    baseRefName: "development",
    headRefName: "feature/manual-refresh",
    statusCheckRollup: [{ name: "ci", conclusion: "SUCCESS", status: "COMPLETED" }],
    reviewDecision: "APPROVED",
    state: "OPEN",
    mergeable: "MERGEABLE",
  };

  it("lists bounded active pull requests with mergeability without mutating GitHub", async () => {
    const { command, port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([activeRow, { ...activeRow, number: 13, isDraft: true }]),
      },
    ]);

    await expect(
      port.listActive(
        { host: "github.com", owner: "octant", name: "octant", limit: 100 },
        new AbortController().signal,
      ),
    ).resolves.toEqual({
      status: "ok",
      rows: [
        {
          number: 12,
          title: "List active pull requests",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "octocat",
          baseBranch: "development",
          headBranch: "feature/manual-refresh",
          updatedAt: "2026-08-22T07:00:00Z",
          url: activeRow.url,
          checks: "passing",
          review: "approved",
          reviewRequestedFrom: [],
          failingChecks: [],
          crossRepository: false,
          checkCounts: { passed: 1, total: 1 },
          checkRuns: [{ name: "ci", state: "success" }],
        },
        {
          number: 13,
          title: "List active pull requests",
          draft: true,
          state: "open",
          mergeability: "mergeable",
          author: "octocat",
          baseBranch: "development",
          headBranch: "feature/manual-refresh",
          updatedAt: "2026-08-22T07:00:00Z",
          url: activeRow.url,
          checks: "passing",
          review: "approved",
          reviewRequestedFrom: [],
          failingChecks: [],
          crossRepository: false,
          checkCounts: { passed: 1, total: 1 },
          checkRuns: [{ name: "ci", state: "success" }],
        },
      ],
    });
    expect(vi.mocked(command.run).mock.calls[0]?.[0]).toEqual([
      "pr",
      "list",
      "--repo",
      "github.com/octant/octant",
      "--state",
      "open",
      "--limit",
      "100",
      "--json",
      "id,number,title,isDraft,state,mergeable,author,createdAt,updatedAt,url,baseRefName,headRefName,headRefOid,isCrossRepository,statusCheckRollup,reviewDecision,reviewRequests,additions,deletions,autoMergeRequest",
    ]);
    expect(vi.mocked(command.run).mock.calls.some(([args]) => args.includes("merge"))).toBe(false);
  });

  it("keeps when each listed pull request was opened, and leaves an unreadable time unrecorded", async () => {
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          { ...activeRow, createdAt: "2026-08-01T09:30:00Z" },
          { ...activeRow, number: 13, createdAt: "yesterday" },
        ]),
      },
    ]);

    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    const rows = result.status === "ok" ? result.rows : [];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.createdAt).toBe("2026-08-01T09:30:00Z");
    expect(rows[1]).not.toHaveProperty("createdAt");
  });

  it("reads line counts, passed-of-counted checks and auto-merge from the list", async () => {
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          {
            ...activeRow,
            additions: 2173,
            deletions: 296,
            autoMergeRequest: { enabledAt: "2026-08-22T07:00:00Z" },
            statusCheckRollup: [
              { name: "a", conclusion: "SUCCESS", status: "COMPLETED" },
              { name: "b", conclusion: "SKIPPED", status: "COMPLETED" },
              { name: "c", conclusion: "FAILURE", status: "COMPLETED" },
              { name: "d", status: "IN_PROGRESS", conclusion: "" },
              { context: "legacy", state: "SUCCESS" },
            ],
          },
        ]),
      },
    ]);
    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "ok",
      rows: [
        {
          checks: "failing",
          additions: 2173,
          deletions: 296,
          // The skipped check is neither passed nor held back, so it is not counted.
          checkCounts: { passed: 2, total: 4 },
          merging: "auto-merge",
        },
      ],
    });
  });

  it("counts every check as passed when the rollup reads passing", async () => {
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          {
            ...activeRow,
            statusCheckRollup: [
              { name: "a", conclusion: "SUCCESS", status: "COMPLETED" },
              { name: "b", conclusion: "NEUTRAL", status: "COMPLETED" },
              { name: "c", conclusion: "SUCCESS", status: "COMPLETED" },
            ],
          },
        ]),
      },
    ]);
    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      rows: [{ checks: "passing", checkCounts: { passed: 2, total: 2 } }],
    });
  });

  it("records none of the three facts when the payload carries none of them", async () => {
    const { port } = fixture([
      { exitCode: 0, stdout: JSON.stringify([{ ...activeRow, statusCheckRollup: [] }]) },
    ]);
    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    if (result.status !== "ok") throw new Error("expected an ok list");
    const row = result.rows[0] ?? {};
    for (const key of ["additions", "deletions", "checkCounts", "checkRuns", "merging"]) {
      expect(key in row).toBe(false);
    }
  });

  it("extracts HTTPS check details links, drops unsafe URLs, and orders failing and running runs first", async () => {
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          {
            ...activeRow,
            statusCheckRollup: [
              {
                name: "build",
                conclusion: "SUCCESS",
                status: "COMPLETED",
                detailsUrl: "https://github.com/octant/octant/actions/runs/10/job/1",
              },
              {
                name: "snapshot-test",
                status: "IN_PROGRESS",
                conclusion: "",
                detailsUrl: "https://github.com/octant/octant/actions/runs/10/job/2",
              },
              {
                context: "legacy/status",
                state: "FAILURE",
                targetUrl: "https://ci.example.com/builds/99",
              },
              {
                name: "unsafe-link",
                conclusion: "FAILURE",
                status: "COMPLETED",
                detailsUrl: "javascript:alert(1)",
              },
              {
                name: "skipped-check",
                conclusion: "SKIPPED",
                status: "COMPLETED",
                detailsUrl: "http://insecure.example.com/1",
              },
            ],
          },
        ]),
      },
    ]);
    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    if (result.status !== "ok") throw new Error("expected an ok list");
    expect(result.rows[0]?.checkRuns).toEqual([
      {
        name: "legacy/status",
        state: "failure",
        detailsUrl: "https://ci.example.com/builds/99",
      },
      { name: "unsafe-link", state: "failure" },
      {
        name: "snapshot-test",
        state: "pending",
        detailsUrl: "https://github.com/octant/octant/actions/runs/10/job/2",
      },
      { name: "skipped-check", state: "neutral" },
      {
        name: "build",
        state: "success",
        detailsUrl: "https://github.com/octant/octant/actions/runs/10/job/1",
      },
    ]);
  });

  it("retains failing and running checks that appear after more than 500 passing runs", async () => {
    const passing = Array.from({ length: 505 }, (_, index) => ({
      name: `pass-${String(index).padStart(3, "0")}`,
      conclusion: "SUCCESS",
      status: "COMPLETED",
    }));
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          {
            ...activeRow,
            statusCheckRollup: [
              ...passing,
              {
                name: "late-failure",
                conclusion: "FAILURE",
                status: "COMPLETED",
                detailsUrl: "https://github.com/octant/octant/actions/runs/99/job/1",
              },
              {
                name: "late-running",
                conclusion: null,
                status: "IN_PROGRESS",
              },
            ],
          },
        ]),
      },
    ]);
    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    if (result.status !== "ok") throw new Error("expected an ok list");
    const row = result.rows[0];
    expect(row?.checks).toBe("failing");
    expect(row?.checkCounts).toEqual({ passed: 505, total: 507 });
    expect(row?.checkRuns).toHaveLength(100);
    expect(row?.checkRunsTruncated).toBe(true);
    expect(row?.checkRuns?.slice(0, 2)).toEqual([
      {
        name: "late-failure",
        state: "failure",
        detailsUrl: "https://github.com/octant/octant/actions/runs/99/job/1",
      },
      { name: "late-running", state: "pending" },
    ]);
  });

  it("marks checkRunsTruncated when skipped checks fill the cap ahead of passing checks", async () => {
    const skipped = Array.from({ length: 100 }, (_, index) => ({
      name: `skip-${String(index).padStart(3, "0")}`,
      conclusion: "SKIPPED",
      status: "COMPLETED",
    }));
    const passing = Array.from({ length: 20 }, (_, index) => ({
      name: `pass-${String(index).padStart(2, "0")}`,
      conclusion: "SUCCESS",
      status: "COMPLETED",
    }));
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          {
            ...activeRow,
            statusCheckRollup: [...skipped, ...passing],
          },
        ]),
      },
    ]);
    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    if (result.status !== "ok") throw new Error("expected an ok list");
    const row = result.rows[0];
    expect(row?.checkCounts).toEqual({ passed: 20, total: 20 });
    expect(row?.checkRuns).toHaveLength(100);
    expect(row?.checkRunsTruncated).toBe(true);
  });

  it("marks a pull request in the merge queue as queued, ahead of auto-merge, with one read-only query", async () => {
    const { command, port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          { ...activeRow, autoMergeRequest: { enabledAt: "2026-08-22T07:00:00Z" } },
          { ...activeRow, number: 13 },
        ]),
      },
      {
        exitCode: 0,
        stdout: JSON.stringify({
          data: {
            repository: {
              pullRequests: {
                nodes: [
                  { number: 12, isInMergeQueue: true },
                  { number: 13, isInMergeQueue: false },
                ],
              },
            },
          },
        }),
      },
    ]);
    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "ok",
      rows: [{ number: 12, merging: "queued" }, { number: 13 }],
    });
    if (result.status === "ok") expect("merging" in (result.rows[1] ?? {})).toBe(false);
    const calls = vi.mocked(command.run).mock.calls.map(([args]) => args);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.slice(0, 2)).toEqual(["api", "graphql"]);
    expect(calls[1]?.some((argument) => argument.startsWith("query=query"))).toBe(true);
    expect(calls[1]?.some((argument) => /mutation/i.test(argument))).toBe(false);
  });

  it("keeps the list when the merge-queue read fails", async () => {
    const { port } = fixture([
      { exitCode: 0, stdout: JSON.stringify([activeRow]) },
      { exitCode: 1, stdout: "", stderr: "HTTP 502" },
    ]);
    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    expect(result).toMatchObject({ status: "ok", rows: [{ number: 12 }] });
    if (result.status === "ok") expect("merging" in (result.rows[0] ?? {})).toBe(false);
  });

  it.each([
    ["no data", { data: null }],
    ["a list that is not a list", { data: { repository: { pullRequests: { nodes: "none" } } } }],
    [
      "a number that is not a number",
      {
        data: { repository: { pullRequests: { nodes: [{ number: "12", isInMergeQueue: true }] } } },
      },
    ],
    ["text that is not JSON", "<html>"],
  ])(
    "keeps the list and marks nothing queued when the merge-queue read answers with %s",
    async (_, answer) => {
      const { port } = fixture([
        { exitCode: 0, stdout: JSON.stringify([activeRow]) },
        { exitCode: 0, stdout: typeof answer === "string" ? answer : JSON.stringify(answer) },
      ]);
      const result = await port.listActive(
        { host: "github.com", owner: "octant", name: "octant", limit: 100 },
        new AbortController().signal,
      );
      expect(result).toMatchObject({ status: "ok", rows: [{ number: 12 }] });
      if (result.status === "ok") expect("merging" in (result.rows[0] ?? {})).toBe(false);
    },
  );

  it("marks a pull request whose head branch lives in a fork", async () => {
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          { ...activeRow, headRefName: "main", isCrossRepository: true },
          { ...activeRow, number: 13, isCrossRepository: false },
        ]),
      },
    ]);

    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "ok",
      rows: [
        { number: 12, headBranch: "main", crossRepository: true },
        { number: 13, crossRepository: false },
      ],
    });
  });

  it("keeps the logins asked to review and ignores a team request", async () => {
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          {
            ...activeRow,
            reviewRequests: [
              { login: "reviewer" },
              { login: "Reviewer" },
              { name: "engineering", slug: "engineering" },
              { login: "not a login" },
            ],
          },
        ]),
      },
    ]);

    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "ok",
      rows: [{ reviewRequestedFrom: ["reviewer"] }],
    });
  });

  it("keeps failing checks from the list rollup and does not ask for logs", async () => {
    const { command, port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          {
            ...activeRow,
            statusCheckRollup: [
              {
                __typename: "CheckRun",
                name: "web tests",
                status: "COMPLETED",
                conclusion: "FAILURE",
                completedAt: "2026-08-22T07:40:00Z",
                detailsUrl: "https://github.com/octant/octant/actions/runs/1/job/2",
              },
              {
                name: "lint",
                conclusion: "SUCCESS",
                status: "COMPLETED",
                completedAt: "2026-08-22T07:30:00Z",
              },
              {
                name: "still running",
                conclusion: "FAILURE",
                status: "COMPLETED",
                completedAt: "0001-01-01T00:00:00Z",
              },
            ],
          },
        ]),
      },
    ]);

    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "ok",
      rows: [
        {
          checks: "failing",
          failingChecks: [
            {
              name: "web tests",
              completedAt: "2026-08-22T07:40:00Z",
            },
            { name: "still running" },
          ],
        },
      ],
    });
    // The list, then the one merge-queue read; neither asks for run logs.
    for (const [arguments_] of vi.mocked(command.run).mock.calls) {
      expect(arguments_).not.toContain("run");
    }
  });

  it("normalizes the active list state and mergeability", async () => {
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          { ...activeRow, state: "OPEN", mergeable: "UNKNOWN" },
          { ...activeRow, number: 13, state: "OPEN", isDraft: true, mergeable: "CONFLICTING" },
        ]),
      },
    ]);

    const result = await port.listActive(
      { host: "github.com", owner: "octant", name: "octant", limit: 100 },
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "ok",
      rows: [
        { state: "open", mergeability: "unknown" },
        { state: "open", mergeability: "conflicting" },
      ],
    });
  });

  it("classifies rate-limit, timeout, malformed output, and disconnect without inventing rows", async () => {
    const rate = fixture([
      { exitCode: 1, stdout: "", stderr: "HTTP 403: API rate limit exceeded; retry after 30" },
    ]);
    await expect(
      rate.port.listActive(
        { host: "github.com", owner: "octant", name: "octant", limit: 10 },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: "rate-limited", retryAfterSeconds: 30 });

    const timeout = fixture([{ exitCode: 1, stdout: "", timedOut: true }]);
    await expect(
      timeout.port.listActive(
        { host: "github.com", owner: "octant", name: "octant", limit: 10 },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: "timeout" });

    const malformed = fixture([{ exitCode: 0, stdout: "{not-json" }]);
    await expect(
      malformed.port.listActive(
        { host: "github.com", owner: "octant", name: "octant", limit: 10 },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: "malformed" });

    const disconnected = fixture([
      { exitCode: 1, stdout: "", stderr: "dial tcp: lookup github.com: no such host" },
    ]);
    await expect(
      disconnected.port.listActive(
        { host: "github.com", owner: "octant", name: "octant", limit: 10 },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: "disconnected" });
  });

  it("knows gh is signed out from its refused login, and from having no login at all", async () => {
    for (const result of [
      { exitCode: 1, stdout: "", stderr: "HTTP 401: Bad credentials" },
      {
        exitCode: 4,
        stdout: "",
        stderr: "To get started with GitHub CLI, please run:  gh auth login",
      },
    ]) {
      await expect(
        fixture([result]).port.listActive(
          { host: "github.com", owner: "octant", name: "octant", limit: 10 },
          new AbortController().signal,
        ),
      ).resolves.toEqual({ status: "unauthorized" });
    }
  });
});

describe("GhPullRequestPort issue closure", () => {
  it("confirms the closer when the Project's casing differs from GitHub's canonical casing", async () => {
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify({
          data: {
            repository: {
              issue: {
                title: "The real bug",
                timelineItems: {
                  pageInfo: { hasPreviousPage: false },
                  nodes: [
                    {
                      createdAt: "2026-08-22T09:00:00Z",
                      closer: {
                        number: 12,
                        repository: {
                          owner: { login: "octant" },
                          name: "octant",
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        }),
      },
    ]);

    const closure = await port.observeIssueClosure(
      { host: "github.com", owner: "Octant", name: "OCTANT", issueNumber: 34, closerNumber: 12 },
      new AbortController().signal,
    );

    expect(closure).toEqual({ closedAt: "2026-08-22T09:00:00Z", title: "The real bug" });
  });

  it("sends owner and name as string variables when they look like literals", async () => {
    const { port, command } = fixture([]);

    await port.observeIssueClosure(
      { host: "github.com", owner: "true", name: "2048", issueNumber: 34, closerNumber: 12 },
      new AbortController().signal,
    );

    expect(vi.mocked(command.run).mock.calls[0]?.[0].slice(-8)).toEqual([
      "-f",
      "owner=true",
      "-f",
      "name=2048",
      "-F",
      "number=34",
      "--hostname",
      "github.com",
    ]);
  });
});

describe("GhPullRequestPort forge node IDs", () => {
  it("records the PR node ID and base repository node ID for a fork PR while keeping headOwner as display", async () => {
    const forkTarget = {
      host: "github.com",
      authorization: "confirmed-delivery-target",
      baseRepository: "upstream-org/core",
      baseBranch: "main",
      head: "contributor-fork:feature/fork-change",
    } as const;
    const forkPr = {
      id: "PR_kwDOFork99",
      number: 99,
      url: "https://github.com/upstream-org/core/pull/99",
      state: "OPEN",
      baseRefName: "main",
      headRefName: "feature/fork-change",
      headRepositoryOwner: { login: "contributor-fork" },
    };
    const { command, port } = fixture(
      [listResult([forkPr]), repoIdentityResult("R_kgDOUpstreamBase", "upstream-org", "core")],
      forkTarget,
    );

    await expect(port.ensure(request, new AbortController().signal)).resolves.toEqual({
      status: "existing",
      pullRequest: {
        number: 99,
        url: forkPr.url,
        state: "open",
        baseRepository: "upstream-org/core",
        baseBranch: "main",
        headOwner: "contributor-fork",
        headBranch: "feature/fork-change",
        pullRequestNodeId: "PR_kwDOFork99",
        baseRepositoryNodeId: "R_kgDOUpstreamBase",
      },
    });
    const graphqlArgs = vi.mocked(command.run).mock.calls[1]?.[0] ?? [];
    expect(graphqlArgs).toContain("owner=upstream-org");
    expect(graphqlArgs).toContain("name=core");
  });

  it("falls back cleanly without failing when PR or base repository node IDs are unavailable", async () => {
    const { port } = fixture([
      listResult([pullRequest]),
      { exitCode: 1, stdout: "", stderr: "API rate limit exceeded" },
    ]);

    const result = await port.ensure(request, new AbortController().signal);
    expect(result).toEqual({
      status: "existing",
      pullRequest: {
        number: 175,
        url: pullRequest.url,
        state: "open",
        baseRepository: target.baseRepository,
        baseBranch: target.baseBranch,
        headOwner: "octocat",
        headBranch: "feature/phase-7",
      },
    });
  });

  it("exposes PR node ID, base repository node ID, and renamed canonical repository from listActive", async () => {
    const { port } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify([
          {
            id: "PR_kwDORename12",
            number: 12,
            title: "Renamed repo PR",
            isDraft: false,
            author: { login: "octocat" },
            updatedAt: "2026-08-22T07:00:00Z",
            url: "https://github.com/new-org/new-repo/pull/12",
            baseRefName: "development",
            headRefName: "feature/rename",
            statusCheckRollup: [{ name: "ci", conclusion: "SUCCESS", status: "COMPLETED" }],
            reviewDecision: "APPROVED",
            state: "OPEN",
            mergeable: "MERGEABLE",
          },
        ]),
      },
      {
        exitCode: 0,
        stdout: JSON.stringify({
          data: {
            repository: {
              id: "R_kgDORenamedBase",
              owner: { login: "new-org" },
              name: "new-repo",
              pullRequests: {
                nodes: [{ number: 12, id: "PR_kwDORename12", isInMergeQueue: false }],
              },
            },
          },
        }),
      },
    ]);

    const listed = await port.listActive(
      { host: "github.com", owner: "old-org", name: "old-repo", limit: 100 },
      new AbortController().signal,
    );
    expect(listed).toMatchObject({
      status: "ok",
      rows: [
        {
          number: 12,
          pullRequestNodeId: "PR_kwDORename12",
          baseRepositoryNodeId: "R_kgDORenamedBase",
          baseRepository: "new-org/new-repo",
        },
      ],
    });
  });

  it("preserves the requested baseRepository for delivery-target matching while exposing canonicalBaseRepository after a rename", async () => {
    const renamedPr = {
      ...pullRequest,
      id: "PR_kwDORename175",
      url: "https://github.com/renamed-org/renamed-repo/pull/175",
    };
    const { port } = fixture([
      listResult([renamedPr]),
      repoIdentityResult("R_kgDORenamedBase", "renamed-org", "renamed-repo"),
    ]);

    const result = await port.ensure(request, new AbortController().signal);
    expect(result).toEqual({
      status: "existing",
      pullRequest: {
        number: 175,
        url: renamedPr.url,
        state: "open",
        baseRepository: target.baseRepository,
        canonicalBaseRepository: "renamed-org/renamed-repo",
        baseBranch: target.baseBranch,
        headOwner: "octocat",
        headBranch: "feature/phase-7",
        pullRequestNodeId: "PR_kwDORename175",
        baseRepositoryNodeId: "R_kgDORenamedBase",
      },
    });
  });

  it("reads the signed-in viewer login via GraphQL and fails closed on errors or empty output", async () => {
    const ok = fixture([
      { exitCode: 0, stdout: JSON.stringify({ data: { viewer: { login: " henrik " } } }) },
    ]);
    expect(await ok.port.observeViewerLogin("github.com", new AbortController().signal)).toBe(
      "henrik",
    );
    expect(ok.command.run).toHaveBeenCalledWith(
      ["api", "graphql", "-f", "query=query{viewer{login}}", "--hostname", "github.com"],
      expect.any(Object),
      expect.any(AbortSignal),
    );

    const failed = fixture([{ exitCode: 1, stdout: "", stderr: "not logged in" }]);
    expect(
      await failed.port.observeViewerLogin("github.com", new AbortController().signal),
    ).toBeUndefined();

    const timedOut = fixture([
      { exitCode: 0, stdout: '{"data":{"viewer":{"login":"henrik"}}}', timedOut: true },
    ]);
    expect(
      await timedOut.port.observeViewerLogin("github.com", new AbortController().signal),
    ).toBeUndefined();

    const invalidJson = fixture([{ exitCode: 0, stdout: "not-json" }]);
    expect(
      await invalidJson.port.observeViewerLogin("github.com", new AbortController().signal),
    ).toBeUndefined();

    const blank = fixture([
      { exitCode: 0, stdout: JSON.stringify({ data: { viewer: { login: "   " } } }) },
    ]);
    expect(
      await blank.port.observeViewerLogin("github.com", new AbortController().signal),
    ).toBeUndefined();
  });
});

describe("GhPullRequestPort on an Enterprise host", () => {
  it("names the repository's host on every gh command and drops every ambient GitHub token, GH_HOST and GH_REPO from gh's environment", async () => {
    const queue: GhCommandResult[] = [
      listResult([
        {
          ...pullRequest,
          url: "https://code.example.com:8443/octant/octant/pull/175",
          id: "PR_kwDO175",
        },
      ]),
      repoIdentityResult(),
    ];
    const command: GhCommandPort = {
      run: vi.fn(async () => queue.shift() ?? { exitCode: 1, stdout: "" }),
    };
    const port = new GhPullRequestPort({
      command,
      resolveTarget: vi.fn(async () => ({ ...target, host: "code.example.com:8443" })),
      inheritedEnvironment: {
        PATH: "/usr/bin",
        GH_TOKEN: "secret",
        GITHUB_TOKEN: "secret-too",
        GH_ENTERPRISE_TOKEN: "secret-three",
        GITHUB_ENTERPRISE_TOKEN: "secret-four",
        GH_HOST: "github.com",
        GH_REPO: "someone/else",
      },
    });

    await expect(port.ensure(request, new AbortController().signal)).resolves.toMatchObject({
      status: "existing",
    });

    const calls = vi.mocked(command.run).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    for (const [arguments_, options] of calls) {
      const repoFlag = arguments_.indexOf("--repo");
      const hostnameFlag = arguments_.indexOf("--hostname");
      expect(
        repoFlag >= 0
          ? arguments_[repoFlag + 1]
          : hostnameFlag >= 0
            ? arguments_[hostnameFlag + 1]
            : undefined,
      ).toMatch(/^code\.example\.com:8443(\/octant\/octant)?$/);
      for (const name of [
        "GH_TOKEN",
        "GITHUB_TOKEN",
        "GH_ENTERPRISE_TOKEN",
        "GITHUB_ENTERPRISE_TOKEN",
        "GH_HOST",
        "GH_REPO",
      ]) {
        expect(options.environment).not.toHaveProperty(name);
      }
    }
  });
});
