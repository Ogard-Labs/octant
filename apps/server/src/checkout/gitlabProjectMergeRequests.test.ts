import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeProjectId,
  decodeThreadId,
  decodeWindowId,
  type CodeProjectPullRequestView,
} from "@octant/contracts";
import { decodeForgeHost } from "@octant/contracts/forge-identity";
import { isRecognisedGithubHost } from "@octant/domain/github-remote-identity";
import { forgeReferencesFromToolCall } from "@octant/provider-sdk/forge-references";
import { ForgeAdapterRegistry } from "../forges/forgeAdapterRegistry";
import { createForgeRouter } from "../forges/forgeRouter";
import { createGitlabForgeHost } from "../forges/gitlabForgeHost";
import type { GitlabRemoteRepository } from "../forges/gitlabSignIn";
import { GlabLogin } from "../forges/glabLogin";
import {
  CodeProjectPullRequestService,
  type CodeProjectPullRequestAuthorizedProject,
} from "./codeProjectPullRequestService";
import type {
  ForgeActivePullRequestListResult,
  ForgeActivePullRequestRow,
  ForgePullRequestReviewResult,
} from "./forgePullRequestPorts";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { PullRequestLinkService, type PullRequestLinkOwner } from "./pullRequestLinkService";
import {
  GitlabProjectMergeRequests,
  type GitlabMergeRequestReads,
} from "./gitlabProjectMergeRequests";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const githubProject = decodeProjectId("10000000-0000-4000-8000-000000000001");
const gitlabProject = decodeProjectId("10000000-0000-4000-8000-000000000002");
const otherGitlabProject = decodeProjectId("10000000-0000-4000-8000-000000000003");
const now = "2026-12-16T12:00:00.000Z";
const signal = new AbortController().signal;

function codeProject(
  id: typeof githubProject,
  name: string,
  root: string,
): CodeProjectPullRequestAuthorizedProject {
  return { id, name, type: "code", lifecycle: "active", binding: { canonicalRoot: root } };
}

interface FixtureRemote {
  readonly name: string;
  readonly fetchUrl: string;
  readonly pushUrl: string;
  readonly credentialed?: boolean;
}

const remote = (url: string): ReadonlyArray<FixtureRemote> => [
  { name: "origin", fetchUrl: url, pushUrl: url },
];

function listedRow(overrides: Partial<ForgeActivePullRequestRow> = {}): ForgeActivePullRequestRow {
  return {
    number: 12,
    title: "Search the index",
    draft: false,
    state: "open",
    mergeability: "conflicting",
    author: "ada",
    baseBranch: "main",
    headBranch: "search",
    updatedAt: "2026-12-16T10:00:00Z",
    url: "https://gitlab.com/acme/platform/app/-/merge_requests/12",
    checks: "failing",
    review: "approved",
    reviewRequestedFrom: ["grace"],
    failingChecks: [{ name: "test" }],
    crossRepository: false,
    ...overrides,
  };
}

const githubRow: ForgeActivePullRequestRow = {
  ...listedRow({
    number: 7,
    url: "https://github.com/octant/octant/pull/7",
    updatedAt: "2026-12-16T09:00:00Z",
    mergeability: "mergeable",
    checks: "passing",
    failingChecks: [],
    reviewRequestedFrom: [],
  }),
};

function observedReview(number: number): ForgePullRequestReviewResult {
  return {
    status: "observed",
    freshness: "stale",
    ambiguous: false,
    staleSections: ["files"],
    pullRequest: {
      number,
      url: `https://gitlab.com/acme/platform/app/-/merge_requests/${number}`,
      title: "Search the index",
      state: "open",
      baseRepository: "acme/platform/app",
      baseBranch: "main",
      headRepository: "acme/platform/app",
      headBranch: "search",
      headSha: "a".repeat(40),
      author: "ada",
      mergeability: "conflicting",
      updatedAt: "2026-12-16T10:00:00Z",
      matchesDeliveryBranch: false,
    },
    description: "Adds search.",
    diff: "",
    diffTruncated: true,
    commits: [{ oid: "c".repeat(40), messageHeadline: "Add search", author: "" }],
    files: [{ path: "src/search.ts", additions: 0, deletions: 0 }],
    checks: [],
    reviews: [],
    comments: [{ author: "grace", body: "Looks right." }],
    reviewDecision: "approved",
  };
}

/** GitLab's answer for each remote URL, as the GitLab host would resolve it. */
function gitlabAnswers(
  answers: Readonly<Record<string, GitlabRemoteRepository | undefined>>,
): GitlabMergeRequestReads["remoteRepository"] {
  return async (url) => answers[url];
}

const resolvedAt = (host: string, path: string): GitlabRemoteRepository => ({
  status: "resolved",
  host: decodeForgeHost(host),
  path,
});

function fixture(
  options: {
    readonly projects?: ReadonlyArray<CodeProjectPullRequestAuthorizedProject>;
    readonly validatedCodeRoot?: (
      projectId: typeof gitlabProject,
      signal: AbortSignal,
    ) => Promise<string | undefined>;
    readonly availability?: "unavailable" | "unverified";
    /** A folder that is there and `undefined` gives no answer. */
    readonly remotes?: Readonly<Record<string, ReadonlyArray<FixtureRemote> | undefined>>;
    readonly remoteRepository?: GitlabMergeRequestReads["remoteRepository"];
    readonly gitlabList?: GitlabMergeRequestReads["listActive"];
    readonly gitlabDetail?: GitlabMergeRequestReads["observeReviewByIdentity"];
    readonly githubList?: (request: {
      readonly host: string;
      readonly owner: string;
      readonly name: string;
    }) => Promise<ForgeActivePullRequestListResult>;
    readonly effective?: () => boolean;
    readonly githubHosts?: ReadonlySet<string>;
    readonly links?: boolean;
    readonly reconcile?: ConstructorParameters<typeof GitlabProjectMergeRequests>[0]["reconcile"];
    readonly threadLinks?: ConstructorParameters<
      typeof GitlabProjectMergeRequests
    >[0]["threadLinks"];
    readonly clock?: () => string;
    readonly mergeOptions?: ConstructorParameters<
      typeof CodeProjectPullRequestService
    >[0]["gitlabMergeOptions"];
  } = {},
) {
  const remotes = options.remotes ?? {
    "/repos/octant": remote("https://github.com/octant/octant.git"),
    "/repos/app": remote("https://gitlab.com/acme/platform/app.git"),
  };
  const remoteRepository = vi.fn(
    options.remoteRepository ??
      gitlabAnswers({
        "https://gitlab.com/acme/platform/app.git": resolvedAt("gitlab.com", "acme/platform/app"),
      }),
  );
  const gitlabList = vi.fn(
    options.gitlabList ??
      (async (): Promise<ForgeActivePullRequestListResult> => ({
        status: "ok",
        rows: [listedRow()],
      })),
  );
  const gitlabDetail = vi.fn(
    options.gitlabDetail ?? (async (request) => observedReview(request.number)),
  );
  const githubList = vi.fn(
    options.githubList ??
      (async (): Promise<ForgeActivePullRequestListResult> => ({
        status: "ok",
        rows: [githubRow],
      })),
  );
  const githubDetail = vi.fn(async (): Promise<ForgePullRequestReviewResult> => ({
    status: "unavailable",
  }));
  const recordDelivery = vi.fn();
  const recordMerge = vi.fn();
  const mergeByIdentity = vi.fn(async () => ({ status: "merged" }) as const);
  const linkCalls: string[] = [];
  // Every link the service would record is a journal write, and every read
  // of one is a GitHub link lookup; GitLab must make neither.
  const touched =
    <T>(name: string, answer: T) =>
    (): T => {
      linkCalls.push(name);
      return answer;
    };
  const pullRequestLinks: PullRequestLinkOwner = {
    recordObservation: async () => {
      linkCalls.push("recordObservation");
      throw new Error("a GitLab read records no pull-request link");
    },
    listActive: touched("listActive", []),
    listForProject: touched("listForProject", []),
    listForThread: touched("listForThread", []),
    findById: touched("findById", undefined),
    resolveCanonical: touched("resolveCanonical", undefined),
    findByForgeId: touched("findByForgeId", undefined),
    findByDisplay: touched("findByDisplay", undefined),
    resolveLink: touched("resolveLink", undefined),
    displayAliasesForLink: touched("displayAliasesForLink", []),
    mergedLinkIdsForLink: touched("mergedLinkIdsForLink", []),
    repositoryAliasesFor: touched("repositoryAliasesFor", []),
    areSameRepository: touched("areSameRepository", false),
    canonicalRepository: touched("canonicalRepository", undefined),
    recordRepositoryAlias: touched("recordRepositoryAlias", undefined),
  };
  const gitlab = new GitlabProjectMergeRequests({
    ...(options.reconcile === undefined ? {} : { reconcile: options.reconcile }),
    ...(options.threadLinks === undefined ? {} : { threadLinks: options.threadLinks }),
    reads: {
      isEffective: options.effective ?? (() => true),
      remoteRepository,
      summary: async ({ number }) => ({
        status: "read",
        headSha: "a".repeat(40),
        state: number === 12 ? "open" : "merged",
        headBranch: "search",
        baseBranch: "main",
        url: "https://gitlab.com/acme/platform/app/-/merge_requests/" + number,
        pullRequestNodeId: String(9000 + number),
      }),
      listActive: gitlabList,
      observeReviewByIdentity: gitlabDetail,
    },
    clock: options.clock ?? (() => now),
  });
  const active = options.projects ?? [
    codeProject(githubProject, "Octant", "/repos/octant"),
    codeProject(gitlabProject, "App", "/repos/app"),
  ];
  const service = new CodeProjectPullRequestService({
    projects: {
      validatedCodeRoot:
        options.validatedCodeRoot ??
        (async (id) => active.find((project) => project.id === id)?.binding?.canonicalRoot),
      bootstrap: async () => ({
        ...(options.availability
          ? { availability: [{ projectId: gitlabProject, status: options.availability }] }
          : {}),
        active,
      }),
    },
    remotes: { remotes: async (root) => (root in remotes ? remotes[root] : []) },
    admittedHosts: () => options.githubHosts ?? new Set(),
    list: { listActive: githubList },
    detail: { observeReviewByIdentity: githubDetail },
    merge: { mergeByIdentity },
    recordDelivery,
    recordMerge,
    ...(options.links === true ? { pullRequestLinks } : {}),
    threads: { list: async () => [] },
    clock: options.clock ?? (() => now),
    gitlab,
    ...(options.mergeOptions === undefined ? {} : { gitlabMergeOptions: options.mergeOptions }),
  });
  return {
    service,
    gitlab,
    remoteRepository,
    gitlabList,
    gitlabDetail,
    githubList,
    githubDetail,
    mergeByIdentity,
    recordMerge,
    journaled: () =>
      recordDelivery.mock.calls.length + recordMerge.mock.calls.length + linkCalls.length,
  };
}

const withGitlab = { version: 1, forges: ["gitlab"] } as const;
const refreshAllWithGitlab = { kind: "refresh-all", forges: ["gitlab"] } as const;
const gitlabTarget = {
  projectId: gitlabProject,
  forge: "gitlab",
  repositoryOwner: "acme/platform",
  repositoryName: "app",
  number: 12,
} as const;

describe("GitLab merge requests on the Pull requests views", () => {
  it("links a glab create only after a matching GitLab read and shows it on the thread, row and detail", async () => {
    const connection = openSqlite(":memory:");
    try {
      const clock = () => now;
      applyMigrations(connection, MIGRATIONS, clock);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock,
      });
      const registry = new PullRequestLinkService({ journal, uuid: randomUUID, clock });
      const threadId = decodeThreadId("20000000-0000-4000-8000-000000000001");
      const other = decodeThreadId("20000000-0000-4000-8000-000000000002");
      const reference = forgeReferencesFromToolCall({
        toolName: "Bash",
        command: "glab mr create --fill",
        output: "https://gitlab.com/acme/platform/app/-/merge_requests/12",
        exitCode: 0,
      })?.[0];
      if (reference?.forge !== "gitlab" || reference.action !== "created") {
        throw new Error("Expected a GitLab create reference");
      }
      const remotes = { "/repos/app": remote("https://gitlab.com/acme/platform/app.git") };
      const validatedCodeRoot = vi.fn(async (): Promise<string | undefined> => "/repos/app");
      const { service } = fixture({
        validatedCodeRoot,
        remotes,
        remoteRepository: gitlabAnswers({
          "https://gitlab.com/acme/platform/app.git": resolvedAt("gitlab.com", "acme/platform/app"),
          "https://other.example/acme/platform/app.git": resolvedAt(
            "other.example",
            "acme/platform/app",
          ),
        }),
        threadLinks: {
          registry,
          readThread: (id) => ({ id, projectId: gitlabProject, title: "Add search" }),
          created: (projectId) =>
            String(projectId) !== String(gitlabProject)
              ? []
              : [
                  { ...reference, threadId },
                  { ...reference, threadId: other, host: "gitlab.com.example.org" },
                  { ...reference, threadId: other, path: "another/platform/app" },
                  { ...reference, threadId: other, number: 13 },
                ],
        },
      });
      await service.query(windowId, withGitlab);
      expect(registry.listActive()).toEqual([]);
      const view = await service.refresh(windowId, refreshAllWithGitlab, signal);
      const linkedThreads = [{ threadId, title: "Add search" }];
      expect(view.rows[0]?.linkedThreads).toEqual(linkedThreads);
      // Unlink and coordinator done-when both use this Project check even after linking.
      await expect(service.projectForge(gitlabProject)).resolves.toBe("gitlab");
      expect(registry.listForThread(other)).toEqual([]);
      expect((await service.query(windowId, { ...withGitlab, threadId })).rows).toMatchObject([
        { number: 12, linkedThreads },
      ]);
      expect((await service.query(windowId, { ...withGitlab, threadId: other })).rows).toEqual([]);
      expect((await service.refreshDetail(windowId, gitlabTarget, signal)).linkedThreads).toEqual(
        linkedThreads,
      );
      expect((await service.queryDetail(windowId, gitlabTarget)).linkedThreads).toEqual(
        linkedThreads,
      );
      await service.refreshDetail(windowId, { ...gitlabTarget, number: 13 }, signal);
      expect(registry.listForThread(other)).toMatchObject([{ number: 13, forge: "gitlab" }]);
      expect(await service.linkedSwitchTargets(windowId, threadId)).toEqual([gitlabTarget]);
      expect(await service.authorizeGitlabSwitch(windowId, gitlabTarget, signal)).toMatchObject({
        status: "authorized",
        host: "gitlab.com",
        canonicalTarget: gitlabTarget,
        linkedThreadIds: [threadId],
        pullRequestNodeId: "9012",
      });
      expect(registry.listForThread(threadId)).toMatchObject([{ changeRequestForgeId: "9012" }]);
      // The bootstrap and remote stay identical when the path is replaced by
      // a link to a different checkout of this repository.
      for (const liveRoot of [undefined, "/repos/replacement"]) {
        validatedCodeRoot.mockResolvedValueOnce(liveRoot);
        expect(await service.authorizeGitlabSwitch(windowId, gitlabTarget, signal)).toEqual({
          status: "not-authorized",
        });
        expect(validatedCodeRoot).toHaveBeenLastCalledWith(gitlabProject, signal);
      }
      registry.recordGitlabLink({
        projectId: gitlabProject,
        threadId,
        host: "gitlab.com",
        path: "acme/platform/app",
        number: 11,
        forgeId: "9011",
        headBranch: "first",
        baseBranch: "main",
        url: "https://gitlab.com/acme/platform/app/-/merge_requests/11",
      });
      expect(await service.linkedSwitchTargets(windowId, threadId)).toEqual([gitlabTarget]);
      registry.recordGitlabLink({
        projectId: gitlabProject,
        threadId,
        host: "private.acme.io",
        path: "acme/platform/app",
        number: 42,
        forgeId: "9042",
        headBranch: "next",
        baseBranch: "main",
        url: "https://private.acme.io/acme/platform/app/-/merge_requests/42",
      });
      remotes["/repos/app"] = remote("https://private.acme.io/acme/platform/app.git");
      expect(
        await service.authorizeGitlabSwitch(windowId, { ...gitlabTarget, number: 42 }, signal),
      ).toEqual({ status: "disconnected" });
      remotes["/repos/app"] = remote("https://other.example/acme/platform/app.git");
      expect(await service.authorizeGitlabSwitch(windowId, gitlabTarget, signal)).toEqual({
        status: "not-authorized",
      });
    } finally {
      connection.close();
    }
  });

  it("a GitLab merge request lists with its pipeline state, review decision and mergeability", async () => {
    const { service, gitlabList, githubList, gitlabDetail, githubDetail } = fixture();

    const view = await service.refresh(windowId, refreshAllWithGitlab, signal);

    expect(view.query).toEqual({ version: 1, forges: ["gitlab"] });
    expect(view.projects).toContainEqual({
      kind: "connected",
      projectId: gitlabProject,
      projectName: "App",
      forge: "gitlab",
      repositoryOwner: "acme/platform",
      repositoryName: "app",
      host: "gitlab.com",
    });
    expect(view.rows.map((row) => [row.forge, row.number])).toEqual([
      ["gitlab", 12],
      [undefined, 7],
    ]);
    expect(view.rows[0]).toMatchObject({
      projectId: gitlabProject,
      forge: "gitlab",
      repositoryOwner: "acme/platform",
      repositoryName: "app",
      checks: "failing",
      review: "approved",
      mergeability: "conflicting",
      failingChecks: [{ name: "test" }],
      reviewRequestedFrom: ["grace"],
      linkedThreads: [],
    });
    expect(view.projectFreshness).toContainEqual({
      projectId: gitlabProject,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: now },
    });
    expect(gitlabList).toHaveBeenCalledWith(
      // One more than the list shows, so a longer list says it was cut.
      { host: "gitlab.com", owner: "acme/platform", name: "app", limit: 101 },
      signal,
    );
    expect(githubList).toHaveBeenCalledOnce();
    expect(githubList.mock.calls[0]?.[0]).toMatchObject({ owner: "octant", name: "octant" });

    // A query serves what the refresh read, without reading GitLab again.
    const queried = await service.query(windowId, withGitlab);
    expect(queried.rows.map((row) => row.number)).toEqual([12, 7]);
    expect(gitlabList).toHaveBeenCalledOnce();

    const detail = await service.refreshDetail(windowId, gitlabTarget, signal);
    expect(detail.query).toEqual(gitlabTarget);
    expect(detail.detail).toMatchObject({
      state: "observed",
      number: 12,
      reviewDecision: "approved",
      staleSections: ["files"],
      comments: [{ author: "grace", body: "Looks right." }],
    });
    expect(detail.freshness).toEqual({ status: "fresh", lastSuccessfulRefreshAt: now });
    expect(gitlabDetail).toHaveBeenCalledWith(
      {
        host: "gitlab.com",
        owner: "acme/platform",
        name: "app",
        number: 12,
        maxDiffBytes: 1024 * 1024,
      },
      signal,
    );
    expect(githubDetail).not.toHaveBeenCalled();
    await expect(service.queryDetail(windowId, gitlabTarget)).resolves.toMatchObject({
      detail: { state: "observed", number: 12 },
    });
  });

  it("an older client's list and refresh-all get the view without GitLab Projects", async () => {
    const { service, gitlabList, remoteRepository } = fixture();
    await service.refresh(windowId, refreshAllWithGitlab, signal);
    remoteRepository.mockClear();
    gitlabList.mockClear();

    for (const view of [
      await service.query(windowId, { version: 1 }),
      await service.refresh(windowId, { kind: "refresh-all" }, signal),
    ]) {
      expect(view.query).toEqual({ version: 1 });
      expect(view.projects).toContainEqual({
        kind: "unconnected",
        projectId: gitlabProject,
        projectName: "App",
      });
      expect(view.rows.map((row) => row.number)).toEqual([7]);
      expect(view.rows.some((row) => row.forge !== undefined)).toBe(false);
    }
    expect(gitlabList).not.toHaveBeenCalled();
    expect(remoteRepository).not.toHaveBeenCalled();
  });

  it("asking for GitLab while the GitLab plugin is off gives today's view and echoes no forges", async () => {
    const { service, gitlabList, remoteRepository } = fixture({ effective: () => false });

    const refreshed = await service.refresh(windowId, refreshAllWithGitlab, signal);
    const queried = await service.query(windowId, withGitlab);

    for (const view of [refreshed, queried]) {
      expect(view.query).toEqual({ version: 1 });
      expect(view.rows.map((row) => row.number)).toEqual([7]);
    }
    await expect(service.refreshDetail(windowId, gitlabTarget, signal)).resolves.toMatchObject({
      detail: { state: "empty" },
    });
    expect(gitlabList).not.toHaveBeenCalled();
    expect(remoteRepository).not.toHaveBeenCalled();
  });

  it("a GitHub sign-out leaves GitLab merge requests listed", async () => {
    for (const signOut of ["global", "github.com"] as const) {
      const { service, gitlabDetail } = fixture();
      await service.refresh(windowId, refreshAllWithGitlab, signal);

      if (signOut === "global") service.revokeGithub();
      else await service.revokeGithubDotCom();

      const view = await service.query(windowId, withGitlab);
      expect(
        view.rows.map((row) => row.number),
        signOut,
      ).toEqual([12]);
      expect(view.freshness.staleReason, signOut).toBe("disconnected");
      expect(view.projectFreshness, signOut).toContainEqual({
        projectId: gitlabProject,
        freshness: { status: "fresh", lastSuccessfulRefreshAt: now },
      });
      const detail = await service.refreshDetail(windowId, gitlabTarget, signal);
      expect(detail.detail.state, signOut).toBe("observed");
      expect(gitlabDetail, signOut).toHaveBeenCalledOnce();
    }
  });

  it("a github.com sign-out with a GitLab Project beside it revokes GitHub as before", async () => {
    const { service } = fixture();
    await service.refresh(windowId, refreshAllWithGitlab, signal);
    const revokeGithub = vi.spyOn(service, "revokeGithub");

    await service.revokeGithubDotCom();

    expect(revokeGithub).toHaveBeenCalledOnce();
    expect(service.connectionRevoked()).toBe(true);
  });

  it("a GitLab project that refuses its merge requests leaves other Projects' pull requests fresh", async () => {
    for (const failure of [
      { status: "unauthorized" },
      { status: "timeout" },
      { status: "rate-limited", retryAfterSeconds: 60 },
    ] as const) {
      const { service, gitlabList } = fixture({
        projects: [
          codeProject(githubProject, "Octant", "/repos/octant"),
          codeProject(gitlabProject, "App", "/repos/app"),
          codeProject(otherGitlabProject, "Tools", "/repos/tools"),
        ],
        remotes: {
          "/repos/octant": remote("https://github.com/octant/octant.git"),
          "/repos/app": remote("https://gitlab.com/acme/platform/app.git"),
          "/repos/tools": remote("git@gitlab.com:acme/tools.git"),
        },
        remoteRepository: gitlabAnswers({
          "https://gitlab.com/acme/platform/app.git": resolvedAt("gitlab.com", "acme/platform/app"),
          "git@gitlab.com:acme/tools.git": resolvedAt("gitlab.com", "acme/tools"),
        }),
        gitlabList: async (request) =>
          request.name === "app"
            ? failure
            : {
                status: "ok",
                rows: [
                  listedRow({
                    number: 3,
                    url: "https://gitlab.com/acme/tools/-/merge_requests/3",
                  }),
                ],
              },
      });

      const view = await service.refresh(windowId, refreshAllWithGitlab, signal);

      expect(gitlabList, failure.status).toHaveBeenCalledTimes(2);
      expect(view.freshness, failure.status).toEqual({
        status: "fresh",
        lastSuccessfulRefreshAt: now,
      });
      expect(view.rows.map((row) => row.number).sort(), failure.status).toEqual([3, 7]);
      const freshnessOf = (projectId: typeof gitlabProject) =>
        view.projectFreshness?.find((entry) => String(entry.projectId) === String(projectId))
          ?.freshness;
      expect(freshnessOf(gitlabProject), failure.status).toMatchObject({
        status: "stale",
        staleReason:
          failure.status === "unauthorized"
            ? "disconnected"
            : failure.status === "timeout"
              ? "timeout"
              : "rate-limited",
      });
      expect(freshnessOf(otherGitlabProject), failure.status).toEqual({
        status: "fresh",
        lastSuccessfulRefreshAt: now,
      });
      expect(freshnessOf(githubProject)?.status, failure.status).toBe("fresh");
      expect(service.connectionRevoked("gitlab.com"), failure.status).toBe(false);
    }
  });

  it("only a successful GitLab refresh checks for dropped auto-merges on the resolved Project", async () => {
    const reconcile = vi.fn(async () => {});
    const { service, gitlabList } = fixture({ reconcile });
    gitlabList.mockResolvedValueOnce({ status: "ok", rows: [] });
    await service.refresh(windowId, refreshAllWithGitlab, signal);
    expect(reconcile).toHaveBeenCalledWith(
      [
        {
          repository: { host: "gitlab.com", path: "acme/platform/app" },
          projectId: gitlabProject,
        },
      ],
      signal,
    );
    await service.query(windowId, withGitlab);
    gitlabList.mockResolvedValueOnce({ status: "disconnected" });
    await service.refresh(windowId, refreshAllWithGitlab, signal);
    await service.refresh(
      windowId,
      { kind: "refresh-project", projectId: githubProject, forges: ["gitlab"] },
      signal,
    );
    expect(reconcile).toHaveBeenCalledOnce();
  });

  it("a GitLab read with no creating thread or enabled switch journals nothing", async () => {
    const { service, journaled } = fixture({
      projects: [codeProject(gitlabProject, "App", "/repos/app")],
      links: true,
    });

    await service.refresh(windowId, refreshAllWithGitlab, signal);
    await service.refresh(
      windowId,
      { kind: "refresh-project", projectId: gitlabProject, forges: ["gitlab"] },
      signal,
    );
    await service.query(windowId, withGitlab);
    await service.refreshDetail(windowId, gitlabTarget, signal);
    await service.queryDetail(windowId, gitlabTarget);

    expect(journaled()).toBe(0);
  });

  it("refreshing a GitLab Project reads GitLab alone", async () => {
    const { service, gitlabList, githubList } = fixture();

    const view = await service.refresh(
      windowId,
      { kind: "refresh-project", projectId: gitlabProject, forges: ["gitlab"] },
      signal,
    );

    expect(gitlabList).toHaveBeenCalledOnce();
    expect(githubList).not.toHaveBeenCalled();
    expect(view.query).toEqual(withGitlab);
    expect(view.rows.map((row) => row.number)).toEqual([12]);
  });

  it("opening the list asks GitLab only for a Project whose last read is half a minute old, and waits out a failure", async () => {
    let seconds = 0;
    const { service, gitlabList } = fixture({
      clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
    });
    const openAt = async (at: number) => {
      seconds = at;
      gitlabList.mockClear();
      const view = await service.refresh(
        windowId,
        { ...refreshAllWithGitlab, occasion: "opened" },
        signal,
      );
      expect(view.rows.map((row) => row.number)).toEqual([12, 7]);
      return gitlabList.mock.calls.length;
    };
    expect(await openAt(0)).toBe(1);
    expect(await openAt(29)).toBe(0);
    gitlabList.mockResolvedValueOnce({ status: "timeout" });
    expect(await openAt(30)).toBe(1);
    expect(await openAt(59)).toBe(0);
    expect(await openAt(60)).toBe(1);
  });

  const opened = { ...refreshAllWithGitlab, occasion: "opened" } as const;

  it.each([
    { learnt: "by a list drawn in between", drawn: true },
    { learnt: "only now", drawn: false },
  ])(
    "asks at once for a Project pointed at another GitLab project, learnt $learnt",
    async ({ drawn }) => {
      let seconds = 0;
      const remotes: Record<string, ReadonlyArray<FixtureRemote>> = {
        "/repos/octant": remote("https://github.com/octant/octant.git"),
        "/repos/app": remote("https://gitlab.com/acme/platform/app.git"),
      };
      const { service, gitlabList } = fixture({
        clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
        remotes,
        remoteRepository: async (url) =>
          resolvedAt("gitlab.com", url.includes("moved") ? "acme/moved" : "acme/platform/app"),
        gitlabList: async ({ name }) =>
          name === "moved"
            ? { status: "ok", rows: [listedRow()] }
            : { status: "rate-limited", retryAfterSeconds: 600 },
      });
      for (const at of [0, 70]) {
        seconds = at;
        await service.refresh(windowId, opened, signal);
      }
      expect(gitlabList).toHaveBeenCalledOnce();

      remotes["/repos/app"] = remote("https://gitlab.com/acme/moved.git");
      seconds = 140;
      if (drawn) await service.query(windowId, withGitlab);
      const view = await service.refresh(windowId, opened, signal);
      expect(gitlabList).toHaveBeenCalledTimes(2);
      expect(view.rows.map((row) => row.number)).toEqual([12, 7]);
    },
  );

  it("two lists opened at the same moment ask GitLab once, and one opened during a Refresh asks nothing more", async () => {
    const { service, gitlabList } = fixture();
    const views = await Promise.all([
      service.refresh(windowId, opened, signal),
      service.refresh(windowId, opened, signal),
    ]);
    expect(gitlabList).toHaveBeenCalledTimes(1);
    expect(views.map(({ rows }) => rows.length)).toEqual([2, 2]);

    await Promise.all([
      service.refresh(windowId, refreshAllWithGitlab, signal),
      service.refresh(windowId, opened, signal),
    ]);
    expect(gitlabList).toHaveBeenCalledTimes(2);
  });

  it("reads a Project at once when it gets a repository or its GitLab sign-in, however often the list was opened before", async () => {
    let seconds = 0;
    let signedIn = false;
    const remotes: Record<string, ReadonlyArray<FixtureRemote>> = {
      "/repos/octant": [],
      "/repos/app": remote("https://gitlab.com/acme/platform/app.git"),
    };
    const { service, githubList, gitlabList } = fixture({
      clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
      remotes,
      remoteRepository: async () =>
        signedIn
          ? resolvedAt("gitlab.com", "acme/platform/app")
          : { status: "signed-out", host: decodeForgeHost("gitlab.com") },
    });
    for (const at of [0, 30, 90, 210, 450, 930]) {
      seconds = at;
      expect((await service.refresh(windowId, opened, signal)).rows, String(at)).toEqual([]);
    }
    expect([githubList, gitlabList].map(({ mock }) => mock.calls.length)).toEqual([0, 0]);

    remotes["/repos/octant"] = remote("https://github.com/octant/octant.git");
    signedIn = true;
    seconds = 1_000;
    const view = await service.refresh(windowId, opened, signal);
    expect(view.rows.map((row) => row.number)).toEqual([12, 7]);
  });

  it("reads GitLab at once when its login is back, however lately the list was read", async () => {
    let seconds = 0;
    let signedIn = true;
    const { service, gitlabList } = fixture({
      clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
      gitlabList: async () =>
        signedIn
          ? { status: "ok", rows: [listedRow()] }
          : { status: "unauthorized", signedOut: true },
    });
    await service.refresh(windowId, opened, signal);
    signedIn = false;
    seconds = 5;
    const signedOut = await service.refresh(windowId, refreshAllWithGitlab, signal);
    expect(signedOut.rows.map((row) => row.number)).toEqual([7]);
    signedIn = true;
    seconds = 10;
    const view = await service.refresh(windowId, opened, signal);
    expect(gitlabList).toHaveBeenCalledTimes(3);
    expect(view.rows.map((row) => row.number)).toEqual([12, 7]);
  });

  it.each([
    { host: "gitlab.com", found: "a list" },
    { host: "gitlab.com", found: "a merge request's own page" },
    { host: "code.acme.io", found: "a list" },
    { host: "code.acme.io", found: "a lookup" },
  ])(
    "shows nothing read with a login on $host once $found finds it gone, nor to the next login",
    async ({ host, found }) => {
      let seconds = 0;
      let login: "first" | "none" | "next" = "first";
      const { service, gitlabList } = fixture({
        clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
        projects: [codeProject(gitlabProject, "App", "/repos/app")],
        remotes: { "/repos/app": remote(`https://${host}/acme/platform/app.git`) },
        remoteRepository: async () =>
          login === "none" && found === "a lookup"
            ? undefined
            : resolvedAt(host, "acme/platform/app"),
        // The next login may not read the Project, so nothing of its own takes the place.
        gitlabList: async () =>
          login === "first"
            ? { status: "ok", rows: [listedRow()] }
            : { status: "unauthorized", ...(login === "none" ? { signedOut: true } : {}) },
        gitlabDetail: async ({ number }) =>
          login === "first"
            ? observedReview(number)
            : login === "none"
              ? { status: "unauthorized", signedOut: true }
              : { status: "unavailable" },
      });
      const shown = async () => ({
        rows: (await service.query(windowId, withGitlab)).rows.map((row) => row.number),
        page: (await service.queryDetail(windowId, gitlabTarget)).detail.state === "observed",
      });
      await service.refresh(windowId, opened, signal);
      await service.refreshDetail(windowId, gitlabTarget, signal);
      expect(await shown()).toEqual({ rows: [12], page: true });

      login = "none";
      seconds = 40;
      if (found === "a merge request's own page") {
        await service.refreshDetail(windowId, gitlabTarget, signal);
      } else await service.refresh(windowId, refreshAllWithGitlab, signal);
      expect(await shown()).toEqual({ rows: [], page: false });

      login = "next";
      seconds = 80;
      gitlabList.mockClear();
      await service.refresh(windowId, opened, signal);
      expect(gitlabList).toHaveBeenCalledOnce();
      expect(await shown()).toEqual({ rows: [], page: false });
    },
  );

  it("shows a merge request's own page on while GitLab refuses or gives no answer", async () => {
    for (const refusal of [{ status: "unauthorized" }, { status: "timeout" }] as const) {
      const { service, gitlabList, gitlabDetail } = fixture();
      await service.refresh(windowId, opened, signal);
      await service.refreshDetail(windowId, gitlabTarget, signal);
      gitlabList.mockResolvedValue(refusal);
      gitlabDetail.mockResolvedValue({ status: "unavailable" });
      await service.refresh(windowId, refreshAllWithGitlab, signal);
      await service.refreshDetail(windowId, gitlabTarget, signal);
      const { rows } = await service.query(windowId, withGitlab);
      expect(
        rows.map((row) => row.number),
        refusal.status,
      ).toEqual([12, 7]);
      const { detail } = await service.queryDetail(windowId, gitlabTarget);
      expect(detail.state, refusal.status).toBe("observed");
    }
  });

  it("a GitLab read that began before its login was gone brings nothing back", async () => {
    const gone = { status: "unauthorized", signedOut: true } as const;
    for (const late of ["the list", "the page"] as const) {
      const list = Promise.withResolvers<ForgeActivePullRequestListResult>();
      const page = Promise.withResolvers<ForgePullRequestReviewResult>();
      const { service, gitlabList, gitlabDetail } = fixture({
        projects: [codeProject(gitlabProject, "App", "/repos/app")],
        gitlabList: () => list.promise,
        gitlabDetail: () => page.promise,
      });
      const listed = service.refresh(windowId, refreshAllWithGitlab, signal);
      const read = service.refreshDetail(windowId, gitlabTarget, signal);
      await vi.waitFor(() => expect(gitlabList).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(gitlabDetail).toHaveBeenCalledOnce());
      if (late === "the list") {
        page.resolve(gone);
        await read;
        list.resolve({ status: "ok", rows: [listedRow()] });
      } else {
        list.resolve(gone);
        await listed;
        page.resolve(observedReview(12));
      }
      expect((await listed).rows, late).toEqual([]);
      expect((await read).detail.state, late).not.toBe("observed");
      expect((await service.query(windowId, withGitlab)).rows, late).toEqual([]);
      const { detail } = await service.queryDetail(windowId, gitlabTarget);
      expect(detail.state, late).not.toBe("observed");
    }
  });

  it.each([
    "archived",
    "without a repository",
    "on GitHub",
    "signed out of GitLab",
    "signed out of GitLab, as a merge request's own page found",
    "signed out of GitLab, as an action found",
  ])(
    "asks GitLab at once again for a Project that was %s, however often it had failed before",
    async (left) => {
      let seconds = 0;
      let away = false;
      const projects = [
        codeProject(githubProject, "Octant", "/repos/octant"),
        codeProject(gitlabProject, "App", "/repos/app"),
      ];
      const remotes: Record<string, ReadonlyArray<FixtureRemote>> = {
        "/repos/octant": remote("https://github.com/octant/octant.git"),
        "/repos/app": remote("https://code.acme.io/acme/platform/app.git"),
      };
      const { service, gitlabList } = fixture({
        clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
        projects,
        remotes,
        remoteRepository: async () =>
          away && left.endsWith("as an action found")
            ? undefined
            : resolvedAt("code.acme.io", "acme/platform/app"),
        gitlabList: async () =>
          away ? { status: "unauthorized", signedOut: true } : { status: "timeout" },
        gitlabDetail: async () => ({ status: "unauthorized", signedOut: true }),
      });
      for (const at of [0, 30, 90, 210, 280]) {
        seconds = at;
        await service.refresh(windowId, opened, signal);
      }
      expect(gitlabList).toHaveBeenCalledTimes(4);

      const { [1]: project } = projects;
      away = true;
      if (left === "archived") projects.pop();
      if (left === "without a repository") remotes["/repos/app"] = [];
      if (left === "on GitHub") remotes["/repos/app"] = remote("https://github.com/acme/app.git");
      seconds = 341;
      if (left.endsWith("own page found")) {
        await service.refreshDetail(windowId, gitlabTarget, signal);
      } else if (left.endsWith("as an action found")) {
        await service.gitlabRepository(windowId, gitlabProject, "fresh", signal);
      } else await service.refresh(windowId, refreshAllWithGitlab, signal);
      away = false;
      if (left === "archived") projects.push(project!);
      remotes["/repos/app"] = remote("https://code.acme.io/acme/platform/app.git");
      seconds = 402;
      gitlabList.mockClear();
      await service.refresh(windowId, opened, signal);
      expect(gitlabList).toHaveBeenCalledOnce();
      // Should it fail once more, that is the first time again.
      seconds = 433;
      await service.refresh(windowId, opened, signal);
      expect(gitlabList).toHaveBeenCalledTimes(2);
    },
  );

  it("holds a GitLab Project back no longer once its own Refresh has worked", async () => {
    let seconds = 0;
    const { service, gitlabList } = fixture({
      clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
      gitlabList: async () => ({ status: "timeout" }),
    });
    for (const at of [0, 30, 90, 210]) {
      seconds = at;
      await service.refresh(windowId, opened, signal);
    }
    gitlabList.mockResolvedValue({ status: "ok", rows: [listedRow()] });
    seconds = 215;
    const own = { kind: "refresh-project", projectId: gitlabProject, forges: ["gitlab"] } as const;
    await service.refresh(windowId, own, signal);
    seconds = 245;
    gitlabList.mockClear();
    await service.refresh(windowId, opened, signal);
    expect(gitlabList).toHaveBeenCalledOnce();
  });

  it.each([
    { why: "left the list", reads: 2 },
    { why: "was on GitHub meanwhile", reads: 2 },
    { why: "was on another GitLab host meanwhile", reads: 3 },
    { why: "was on another GitLab host meanwhile, which gave no answer", reads: 2 },
  ])(
    "keeps nothing of a GitLab Project that $why, where no read would find it signed out",
    async ({ why, reads }) => {
      let seconds = 0;
      const projects = [
        codeProject(githubProject, "Octant", "/repos/octant"),
        codeProject(gitlabProject, "App", "/repos/app"),
      ];
      const remotes: Record<string, ReadonlyArray<FixtureRemote>> = {
        "/repos/octant": remote("https://github.com/octant/octant.git"),
        "/repos/app": remote("https://gitlab.com/acme/platform/app.git"),
      };
      const { service, gitlabList } = fixture({
        clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
        projects,
        remotes,
        remoteRepository: async (url) => {
          const { host, pathname } = new URL(url);
          return host === "code.acme.io" && why.endsWith("gave no answer")
            ? { status: "unanswered" }
            : resolvedAt(host, pathname.slice(1, -".git".length));
        },
        githubList: async ({ name }) => ({
          status: "ok",
          rows: name === "octant" ? [githubRow] : [],
        }),
      });
      await service.refresh(windowId, opened, signal);
      await service.refreshDetail(windowId, gitlabTarget, signal);
      const archived = why === "left the list" ? projects.splice(1) : [];
      if (why.startsWith("was on GitHub")) {
        remotes["/repos/app"] = remote("https://github.com/acme/app.git");
      }
      if (why.startsWith("was on another")) {
        remotes["/repos/app"] = remote("https://code.acme.io/acme/platform/app.git");
      }
      seconds = 70;
      await service.refresh(windowId, opened, signal);
      projects.push(...archived);
      remotes["/repos/app"] = remote("https://gitlab.com/acme/platform/app.git");
      seconds = 140;
      const { rows } = await service.query(windowId, withGitlab);
      expect(rows.map((row) => row.number)).toEqual([7]);
      const { detail } = await service.queryDetail(windowId, gitlabTarget);
      expect(detail.state).toBe("empty");
      await service.refresh(windowId, opened, signal);
      expect(gitlabList).toHaveBeenCalledTimes(reads);
    },
  );

  it.each(["when it is asked", "between the two looks at it"])(
    "keeps the merge requests of a GitLab Project whose folder gives no answer %s",
    async (when) => {
      let seconds = 0;
      let answers = Infinity;
      const { service, gitlabList } = fixture({
        clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
        projects: [codeProject(gitlabProject, "App", "/repos/app")],
        remotes: {
          get "/repos/app"() {
            if (answers === 0) return undefined;
            answers -= 1;
            // An answer is remembered for a minute, so the next look asks the folder again.
            if (answers === 0) seconds += 61;
            return remote("https://gitlab.com/acme/platform/app.git");
          },
        },
      });
      await service.refresh(windowId, opened, signal);
      seconds = 70;
      answers = when === "when it is asked" ? 0 : 1;
      const meanwhile = await service.refresh(windowId, opened, signal);
      expect(meanwhile.rows).toEqual([]);
      expect(gitlabList).toHaveBeenCalledOnce();
      answers = Infinity;
      const { rows } = await service.query(windowId, withGitlab);
      expect(rows.map((row) => row.number)).toEqual([12]);
    },
  );

  it("keeps a Project's merge requests when the window closes while the page of one waits for glab", async () => {
    const leaving = new AbortController();
    const { service } = fixture({
      gitlabDetail: async ({ number }, reading) => {
        if (reading !== leaving.signal) return observedReview(number);
        // The run of glab is stopped with the window, and gives no login.
        leaving.abort();
        return { status: "unauthorized", signedOut: true };
      },
    });
    await service.refresh(windowId, opened, signal);
    await service.refreshDetail(windowId, gitlabTarget, signal);
    await service.refreshDetail(windowId, gitlabTarget, leaving.signal);
    const { rows } = await service.query(windowId, withGitlab);
    expect(rows.map((row) => row.number)).toEqual([12, 7]);
    const { detail, freshness } = await service.queryDetail(windowId, gitlabTarget);
    expect([detail.state, freshness.status]).toEqual(["observed", "fresh"]);
  });

  it.each(["a merge request's page", "a list"])(
    "takes nothing read since the person signed in with %s that began before and found no login",
    async (first) => {
      const gone = { status: "unauthorized", signedOut: true } as const;
      const before = Promise.withResolvers<typeof gone>();
      const { service, gitlabList, gitlabDetail } = fixture({
        projects: [codeProject(gitlabProject, "App", "/repos/app")],
      });
      const list = () => service.refresh(windowId, refreshAllWithGitlab, signal);
      const page = () => service.refreshDetail(windowId, gitlabTarget, signal);
      const [asked, begun, since] =
        first === "a list"
          ? [gitlabList.mockReturnValueOnce(before.promise), list, page]
          : [gitlabDetail.mockReturnValueOnce(before.promise), page, list];
      const late = begun();
      await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce());
      await since();
      before.resolve(gone);
      await late;
      if (first === "a list") {
        const { detail } = await service.queryDetail(windowId, gitlabTarget);
        expect(detail.state).toBe("observed");
      } else {
        const { rows } = await service.query(windowId, withGitlab);
        expect(rows.map((row) => row.number)).toEqual([12]);
      }
    },
  );

  it("finds a Project on GitLab once glab answers, though its first lookup got no answer", async () => {
    const lists = { opened, refreshed: refreshAllWithGitlab };
    for (const then of ["drawn", "opened", "refreshed", "pressed"] as const) {
      let seconds = 0;
      let answers = false;
      const { service, remoteRepository } = fixture({
        clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
        remoteRepository: async () =>
          answers ? resolvedAt("gitlab.com", "acme/platform/app") : { status: "unanswered" },
      });
      const connected = async (at: number, list: typeof then = "drawn") => {
        seconds = at;
        if (list === "pressed") {
          return (
            (await service.gitlabRepository(windowId, gitlabProject, "fresh", signal)) !== undefined
          );
        }
        const { projects } =
          list === "drawn"
            ? await service.query(windowId, withGitlab)
            : await service.refresh(windowId, lists[list], signal);
        return projects.some(
          (project) => project.kind === "connected" && project.projectId === gitlabProject,
        );
      };
      expect(await connected(0)).toBe(false);
      expect(await connected(31)).toBe(false);
      answers = true;
      // A list that is only drawn asks a glab that never answers less and less often. One
      // that is read, or an action a person presses, asks it at once.
      if (then === "drawn") expect(await connected(90)).toBe(false);
      expect(remoteRepository).toHaveBeenCalledTimes(2);
      expect(await connected(then === "drawn" ? 91 : 32, then), then).toBe(true);
      // Once its address is known, no list that is only drawn waits for glab again.
      expect(await connected(10_000)).toBe(true);
      expect(remoteRepository).toHaveBeenCalledTimes(3);
    }
  });

  it("keeps what one lookup found when another that began before it gets no answer", async () => {
    const first = Promise.withResolvers<GitlabRemoteRepository>();
    const { service, remoteRepository } = fixture({
      remoteRepository: async () =>
        remoteRepository.mock.calls.length === 1
          ? first.promise
          : resolvedAt("gitlab.com", "acme/platform/app"),
    });
    const drawn = service.query(windowId, withGitlab);
    await vi.waitFor(() => expect(remoteRepository).toHaveBeenCalledOnce());
    await service.refresh(windowId, opened, signal);
    first.resolve({ status: "unanswered" });
    for (const { projects } of [await drawn, await service.query(windowId, withGitlab)]) {
      expect(projects).toContainEqual(
        expect.objectContaining({ kind: "connected", projectId: gitlabProject }),
      );
    }
  });

  it("does not read a Project by the GitLab project its remotes named before while glab gives no answer", async () => {
    let seconds = 0;
    const remotes: Record<string, ReadonlyArray<FixtureRemote>> = {
      "/repos/octant": [],
      "/repos/app": remote("https://gitlab.com/acme/platform/app.git"),
    };
    const { service, gitlabList } = fixture({
      clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
      remotes,
      remoteRepository: async (url) =>
        url.includes("gitlab.com")
          ? resolvedAt("gitlab.com", "acme/platform/app")
          : { status: "unanswered" },
    });
    expect((await service.refresh(windowId, opened, signal)).rows).toHaveLength(1);
    remotes["/repos/app"] = remote("https://code.acme.example/platform/app.git");
    seconds = 70;
    const view = await service.refresh(windowId, opened, signal);
    expect(view.rows).toEqual([]);
    expect(view.projects).toContainEqual(
      expect.objectContaining({ kind: "unconnected", projectId: gitlabProject }),
    );
    expect(gitlabList).toHaveBeenCalledTimes(1);
  });

  it("a GitLab read its window gave up on marks nothing, and the next list opened asks at once", async () => {
    const leaving = new AbortController();
    const { service, gitlabList } = fixture({
      gitlabList: async (_request, reading) => {
        if (reading !== leaving.signal) return { status: "ok", rows: [listedRow()] };
        await new Promise<void>((resolve) =>
          reading.addEventListener("abort", () => resolve(), { once: true }),
        );
        return { status: "disconnected" };
      },
    });
    const left = service.refresh(windowId, opened, leaving.signal);
    await vi.waitFor(() => expect(gitlabList).toHaveBeenCalledOnce());
    leaving.abort();
    await left;
    const view = await service.refresh(windowId, opened, signal);
    expect(view.rows.map((row) => row.number)).toEqual([12, 7]);
    expect(view.projectFreshness?.map(({ freshness }) => freshness.status)).toEqual([
      "fresh",
      "fresh",
    ]);
  });

  it("looks a Project up again at once when the window of its first lookup closed", async () => {
    const leaving = new AbortController();
    const { service } = fixture({
      remoteRepository: async () => {
        if (leaving.signal.aborted) return resolvedAt("gitlab.com", "acme/platform/app");
        leaving.abort();
        return undefined;
      },
    });
    await service.refresh(windowId, opened, leaving.signal);
    const { projects } = await service.query(windowId, withGitlab);
    expect(projects).toContainEqual(
      expect.objectContaining({ kind: "connected", projectId: gitlabProject }),
    );
  });

  it.each([
    { lookup: "its window gave up on", leaves: true },
    { lookup: "glab did not answer", leaves: false },
  ])("a lookup $lookup takes no GitLab Project out of anyone's list", async ({ leaves }) => {
    let seconds = 0;
    let answers = true;
    const leaving = new AbortController();
    const lookup = vi.fn();
    const { service, gitlabList } = fixture({
      clock: () => new Date(Date.parse(now) + seconds * 1_000).toISOString(),
      remoteRepository: async (_url, reading) => {
        if (answers) return resolvedAt("gitlab.com", "acme/platform/app");
        lookup();
        if (!leaves) return { status: "unanswered" };
        await new Promise<void>((resolve) =>
          reading.addEventListener("abort", () => resolve(), { once: true }),
        );
        return undefined;
      },
      gitlabList: async () =>
        answers ? { status: "ok", rows: [listedRow()] } : { status: "timeout" },
    });
    await service.refresh(windowId, opened, signal);
    answers = false;
    seconds = 40;
    const reading = service.refresh(windowId, opened, leaves ? leaving.signal : signal);
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled());
    leaving.abort();
    const seen = [await reading, await service.query(windowId, withGitlab)];
    for (const view of leaves ? seen.slice(1) : seen) {
      expect(view.rows.map((row) => row.number)).toEqual([12, 7]);
      expect(view.projects).toContainEqual(
        expect.objectContaining({ kind: "connected", projectId: gitlabProject }),
      );
    }
    // Nothing a person presses is allowed on what is only remembered.
    if (!leaves) {
      expect(
        await service.gitlabRepository(windowId, gitlabProject, "fresh", signal),
      ).toBeUndefined();
    }

    answers = true;
    seconds = 80;
    gitlabList.mockClear();
    await service.refresh(windowId, opened, signal);
    expect(gitlabList).toHaveBeenCalledOnce();
  });

  it("a list read that began before a merge request was found merged does not bring it back", async () => {
    const lists: Array<(result: ForgeActivePullRequestListResult) => void> = [];
    const { service, gitlabList } = fixture({
      projects: [codeProject(gitlabProject, "App", "/repos/app")],
      gitlabList: () => new Promise((resolve) => lists.push(resolve)),
      gitlabDetail: async ({ number }) => {
        const review = observedReview(number);
        return review.status === "observed"
          ? { ...review, pullRequest: { ...review.pullRequest, state: "merged" } }
          : review;
      },
    });
    const rows = [listedRow(), listedRow({ number: 7, url: githubRow.url })];
    const reading = service.refresh(windowId, refreshAllWithGitlab, signal);
    await vi.waitFor(() => expect(gitlabList).toHaveBeenCalledTimes(1));
    await service.refreshDetail(windowId, gitlabTarget, signal);
    lists[0]?.({ status: "ok", rows });
    expect((await reading).rows.map((row) => row.number)).toEqual([7]);

    // A read that began after it has the newer word: the merge request was opened again.
    const again = service.refresh(windowId, refreshAllWithGitlab, signal);
    await vi.waitFor(() => expect(gitlabList).toHaveBeenCalledTimes(2));
    lists[1]?.({ status: "ok", rows });
    expect((await again).rows.map((row) => row.number).sort()).toEqual([12, 7]);
  });

  it("a merge request its own read finds merged leaves the list of every Project on its repository", async () => {
    const { service } = fixture({
      projects: [
        codeProject(githubProject, "Octant", "/repos/octant"),
        codeProject(gitlabProject, "App", "/repos/app"),
        codeProject(otherGitlabProject, "App again", "/repos/app"),
      ],
      gitlabDetail: async ({ number }) => {
        const review = observedReview(number);
        return review.status === "observed"
          ? { ...review, pullRequest: { ...review.pullRequest, state: "merged" } }
          : review;
      },
    });
    const listed = async () =>
      (await service.query(windowId, withGitlab)).rows.map((row) => row.number);
    await service.refresh(windowId, refreshAllWithGitlab, signal);
    expect(await listed()).toEqual([12, 12, 7]);

    await service.refreshDetail(windowId, gitlabTarget, signal);

    expect(await listed()).toEqual([7]);
  });

  it("an aliased or forge-less identity does not authorize against a GitLab Project", async () => {
    const { service, gitlabDetail, githubDetail } = fixture();
    await service.refresh(windowId, refreshAllWithGitlab, signal);

    for (const target of [
      { ...gitlabTarget, repositoryOwner: "acme", repositoryName: "app" },
      { ...gitlabTarget, repositoryOwner: "acme/other", repositoryName: "app" },
      { ...gitlabTarget, projectId: githubProject },
      {
        projectId: gitlabProject,
        repositoryOwner: "acme",
        repositoryName: "app",
        number: 12,
      },
    ]) {
      const detail = await service.refreshDetail(windowId, target, signal);
      expect(detail.detail, JSON.stringify(target)).toEqual({ state: "empty" });
    }
    expect(gitlabDetail).not.toHaveBeenCalled();
    // The forge-less identity is GitHub's, and GitHub never connected this Project.
    expect(githubDetail).not.toHaveBeenCalled();
  });

  it("a detail refresh names the Project's resolved path even when the caller's casing differs", async () => {
    const { service, gitlabDetail } = fixture();

    await service.refreshDetail(
      windowId,
      { ...gitlabTarget, repositoryOwner: "ACME/Platform", repositoryName: "APP" },
      signal,
    );

    expect(gitlabDetail.mock.calls[0]?.[0]).toMatchObject({
      host: "gitlab.com",
      owner: "acme/platform",
      name: "app",
    });
  });

  it("a refreshed GitLab detail says how the person may merge it, and a cached read asks GitLab nothing", async () => {
    const mergeOptions = vi.fn(async () => ({
      methods: ["squash" as const],
      viewerMayMerge: false,
      train: true,
    }));
    const { service } = fixture({ mergeOptions });

    const refreshed = await service.refreshDetail(windowId, gitlabTarget, signal);
    expect(refreshed.detail).toMatchObject({
      state: "observed",
      mergeOptions: { methods: ["squash"], viewerMayMerge: false, train: true },
    });
    expect(mergeOptions).toHaveBeenCalledWith(windowId, gitlabTarget, "a".repeat(40), signal);

    const cached = await service.queryDetail(windowId, gitlabTarget);
    expect(cached.detail).toMatchObject({ state: "observed" });
    expect(cached.detail).not.toHaveProperty("mergeOptions");
    expect(mergeOptions).toHaveBeenCalledTimes(1);
  });

  it("a GitLab write names the Project's resolved project, and a GitHub Project has none", async () => {
    const { service } = fixture();
    await expect(
      service.gitlabRepository(windowId, gitlabProject, "fresh", signal),
    ).resolves.toEqual({ host: "gitlab.com", path: "acme/platform/app" });
    await expect(
      service.gitlabRepository(windowId, githubProject, "fresh", signal),
    ).resolves.toBeUndefined();
  });

  it("keeps the watch disconnected when checkout validation times out", async () => {
    const deadline = new AbortController();
    const { service } = fixture({
      validatedCodeRoot: async () => {
        deadline.abort();
        return undefined;
      },
    });
    expect(await service.authorizeGitlabSwitch(windowId, gitlabTarget, deadline.signal)).toEqual({
      status: "disconnected",
    });
  });

  it("refuses a previously resolved remote after credentials appear in the same sanitized URL", async () => {
    const url = "https://gitlab.com/acme/platform/app.git";
    const remotes = { "/repos/app": remote(url) };
    const { service } = fixture({ remotes });
    const resolve = () => service.gitlabRepository(windowId, gitlabProject, "fresh", signal);
    expect(await resolve()).toBeDefined();
    remotes["/repos/app"] = remote(url).map((row) => ({ ...row, credentialed: true }));
    expect(await resolve()).toBeUndefined();
  });

  it.each(["unavailable", "unverified"] as const)(
    "refuses a fresh repository read for a checkout marked %s",
    async (availability) => {
      const { service } = fixture({ availability });
      expect(
        await service.gitlabRepository(windowId, gitlabProject, "fresh", signal),
      ).toBeUndefined();
    },
  );

  it("a navigation snapshot does not wait on glab", async () => {
    const { service, remoteRepository } = fixture({
      remoteRepository: () => new Promise(() => undefined),
    });

    await expect(service.navigationSnapshot(windowId)).resolves.toMatchObject({ rows: [] });
    expect(remoteRepository).not.toHaveBeenCalled();
  });

  it("a GitLab Project names no host to GitHub's issue, reviewer, activity and sign-in lookups", async () => {
    const { service, githubList } = fixture();
    await service.refresh(windowId, refreshAllWithGitlab, signal);

    await expect(service.listConnectedRepositories(windowId)).resolves.toEqual([
      {
        projectId: githubProject,
        repositoryOwner: "octant",
        repositoryName: "octant",
        host: "github.com",
      },
    ]);
    expect(service.knownRepositoryHost(gitlabProject)).toBeUndefined();
    await expect(service.resolveRepositoryHost(gitlabProject)).resolves.toBeUndefined();
    await expect(service.resolveRepository(gitlabProject)).resolves.toBeUndefined();
    await expect(service.forgeHost(gitlabProject)).resolves.toEqual({ status: "signed-out" });
    expect(githubList.mock.calls.every(([request]) => request.host === "github.com")).toBe(true);
  });

  it("a merge or action on a GitLab merge request reaches no forge and journals no GitLab host", async () => {
    const { service, mergeByIdentity, recordMerge, gitlabDetail } = fixture();
    await service.refresh(windowId, refreshAllWithGitlab, signal);
    const target = {
      projectId: gitlabProject,
      repositoryOwner: "acme",
      repositoryName: "app",
      number: 12,
    } as const;

    await expect(service.authorizePullRequest(windowId, target)).resolves.toEqual({
      status: "not-authorized",
    });
    const outcome = await service.merge(
      windowId,
      { ...target, method: "squash", headSha: "9".repeat(40) },
      signal,
    );

    expect(outcome.status).toBe("refused");
    expect(mergeByIdentity).not.toHaveBeenCalled();
    expect(gitlabDetail).not.toHaveBeenCalled();
    for (const [record] of recordMerge.mock.calls) {
      expect(JSON.stringify(record)).not.toContain("gitlab");
    }
  });

  it("an SSH remote on a host GitLab does not claim stays unconnected", async () => {
    const { service, gitlabList } = fixture({
      remotes: { "/repos/app": remote("git@bitbucket.org:team/app.git") },
      remoteRepository: async () => undefined,
    });

    const view = await service.refresh(windowId, refreshAllWithGitlab, signal);

    expect(view.projects).toContainEqual({
      kind: "unconnected",
      projectId: gitlabProject,
      projectName: "App",
    });
    expect(gitlabList).not.toHaveBeenCalled();
  });

  it("a self-managed HTTPS Project with no glab login reads signed out, and a look-alike stays unconnected", async () => {
    const { service, gitlabList } = fixture({
      projects: [
        codeProject(gitlabProject, "App", "/repos/app"),
        codeProject(otherGitlabProject, "Mimic", "/repos/mimic"),
      ],
      remotes: {
        "/repos/app": remote("https://gitlab.acme.example/platform/app.git"),
        "/repos/mimic": remote("https://gitlab.com.evil.com/platform/app.git"),
      },
      remoteRepository: gitlabAnswers({
        "https://gitlab.acme.example/platform/app.git": {
          status: "signed-out",
          host: decodeForgeHost("gitlab.acme.example"),
        },
      }),
    });

    const view = await service.refresh(windowId, refreshAllWithGitlab, signal);

    expect(view.projects).toEqual([
      {
        kind: "unconnected",
        projectId: gitlabProject,
        projectName: "App",
        signedOut: { forge: "gitlab", host: "gitlab.acme.example" },
      },
      { kind: "unconnected", projectId: otherGitlabProject, projectName: "Mimic" },
    ]);
    expect(gitlabList).not.toHaveBeenCalled();
  });

  it("a Project whose remotes name two GitLab projects, or carry credentials, stays unconnected", async () => {
    const origin = {
      name: "origin",
      fetchUrl: "https://gitlab.com/acme/platform/app.git",
      pushUrl: "https://gitlab.com/acme/platform/app.git",
    };
    const cases: ReadonlyArray<ReadonlyArray<FixtureRemote>> = [
      [origin, { name: "upstream", fetchUrl: "git@gitlab.com:acme/other.git", pushUrl: "" }],
      [{ ...origin, credentialed: true }],
    ];
    for (const remotes of cases) {
      const { service, gitlabList } = fixture({
        projects: [codeProject(gitlabProject, "App", "/repos/app")],
        remotes: { "/repos/app": remotes },
        remoteRepository: gitlabAnswers({
          "https://gitlab.com/acme/platform/app.git": resolvedAt("gitlab.com", "acme/platform/app"),
          "git@gitlab.com:acme/other.git": resolvedAt("gitlab.com", "acme/other"),
          "": undefined,
        }),
      });
      const view = await service.refresh(windowId, refreshAllWithGitlab, signal);
      expect(view.projects[0]?.kind).toBe("unconnected");
      expect(gitlabList).not.toHaveBeenCalled();
    }
  });

  it("the row cap spans both forges and says when it cut", async () => {
    const gitlabRows = Array.from({ length: 80 }, (_, index) =>
      listedRow({
        number: index + 1,
        url: `https://gitlab.com/acme/platform/app/-/merge_requests/${index + 1}`,
        updatedAt: `2026-12-16T10:${String(index % 60).padStart(2, "0")}:00Z`,
      }),
    );
    const githubRows = Array.from({ length: 40 }, (_, index) => ({
      ...githubRow,
      number: index + 1,
      url: `https://github.com/octant/octant/pull/${index + 1}`,
    }));
    const { service } = fixture({
      gitlabList: async () => ({ status: "ok", rows: gitlabRows }),
      githubList: async () => ({ status: "ok", rows: githubRows }),
    });

    const view = await service.refresh(windowId, refreshAllWithGitlab, signal);

    expect(view.rows).toHaveLength(100);
    expect(view.pullRequestsTruncated).toBe(true);
    expect(view.rows.filter((row) => row.forge === "gitlab")).toHaveLength(80);
  });

  it("resolves a self-managed Project for an agent watch before anyone opens the board", async () => {
    const url = "https://code.acme.io/acme/platform/app.git";
    const { service } = fixture({
      remotes: { "/repos/app": remote(url) },
      remoteRepository: gitlabAnswers({ [url]: resolvedAt("code.acme.io", "acme/platform/app") }),
    });
    expect(await service.projectForge(gitlabProject, true)).toBe("gitlab");
  });

  it("names a Project's forge for the refusals without waiting on glab", async () => {
    const { service, remoteRepository } = fixture({
      projects: [
        codeProject(githubProject, "Octant", "/repos/octant"),
        codeProject(gitlabProject, "App", "/repos/app"),
        codeProject(otherGitlabProject, "Mimic", "/repos/mimic"),
      ],
      remotes: {
        "/repos/octant": remote("https://github.com/octant/octant.git"),
        "/repos/app": remote("https://gitlab.com/acme/platform/app.git"),
        "/repos/mimic": remote("https://gitlab.com.evil.com/platform/app.git"),
      },
    });

    await expect(service.projectForge(gitlabProject)).resolves.toBe("gitlab");
    await expect(service.projectForge(githubProject)).resolves.toBeUndefined();
    await expect(service.projectForge(otherGitlabProject)).resolves.toBeUndefined();
    expect(remoteRepository).not.toHaveBeenCalled();
  });
});

describe("GitLab merge requests when GitLab or the Project changes", () => {
  const freshnessOf = (view: CodeProjectPullRequestView, projectId: typeof gitlabProject) =>
    view.projectFreshness?.find((entry) => String(entry.projectId) === String(projectId))
      ?.freshness;

  it("a Retry-After too far off to name a time leaves the refresh standing, with the Project rate-limited", async () => {
    for (const retryAfterSeconds of [300_000_000_000, 9_000_000_000_000]) {
      const { service } = fixture({
        gitlabList: async () => ({ status: "rate-limited", retryAfterSeconds }),
      });

      const view = await service.refresh(windowId, refreshAllWithGitlab, signal);

      expect(freshnessOf(view, gitlabProject)).toEqual({
        status: "stale",
        staleReason: "rate-limited",
      });
      expect(view.rows.map((row) => row.number)).toEqual([7]);
    }
  });

  it("a GitLab Project with more open merge requests than the list holds says its list was cut", async () => {
    const rows = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        listedRow({
          number: index + 1,
          url: `https://gitlab.com/acme/platform/app/-/merge_requests/${index + 1}`,
        }),
      );
    for (const [listed, cut] of [
      [101, true],
      [100, false],
    ] as const) {
      const { service } = fixture({
        projects: [codeProject(gitlabProject, "App", "/repos/app")],
        // As the router does, the list holds at most the rows asked for.
        gitlabList: async (request) => ({
          status: "ok",
          rows: rows(listed).slice(0, request.limit),
        }),
      });

      const view = await service.refresh(windowId, refreshAllWithGitlab, signal);

      expect(view.rows, String(listed)).toHaveLength(100);
      expect(view.pullRequestsTruncated, String(listed)).toBe(cut);
      await expect(service.query(windowId, withGitlab)).resolves.toMatchObject({
        pullRequestsTruncated: cut,
      });
    }
  });

  it("a gitlab.com Project with no glab login shows the sign-in line, and a forbidden read stays a refusal", async () => {
    const signedOut = fixture({
      gitlabList: async () => ({ status: "unauthorized", signedOut: true }),
    });
    const view = await signedOut.service.refresh(windowId, refreshAllWithGitlab, signal);
    expect(view.projects).toContainEqual({
      kind: "unconnected",
      projectId: gitlabProject,
      projectName: "App",
      signedOut: { forge: "gitlab", host: "gitlab.com" },
    });
    expect(view.rows.filter((row) => row.forge === "gitlab")).toEqual([]);
    await expect(signedOut.service.query(windowId, withGitlab)).resolves.toMatchObject({
      projects: expect.arrayContaining([
        expect.objectContaining({ signedOut: { forge: "gitlab", host: "gitlab.com" } }),
      ]),
    });

    const forbidden = fixture({ gitlabList: async () => ({ status: "unauthorized" }) });
    const refused = await forbidden.service.refresh(windowId, refreshAllWithGitlab, signal);
    expect(refused.projects).toContainEqual(
      expect.objectContaining({ kind: "connected", projectId: gitlabProject, forge: "gitlab" }),
    );
    expect(freshnessOf(refused, gitlabProject)).toMatchObject({
      status: "stale",
      staleReason: "disconnected",
    });

    // A host GitLab's name does not vouch for is never offered a sign-in line.
    const unrecognised = fixture({
      remotes: { "/repos/app": remote("https://code.acme.io/platform/app.git") },
      projects: [codeProject(gitlabProject, "App", "/repos/app")],
      remoteRepository: gitlabAnswers({
        "https://code.acme.io/platform/app.git": resolvedAt("code.acme.io", "platform/app"),
      }),
      gitlabList: async () => ({ status: "unauthorized", signedOut: true }),
    });
    const elsewhere = await unrecognised.service.refresh(windowId, refreshAllWithGitlab, signal);
    expect(elsewhere.projects[0]).toMatchObject({ kind: "connected", host: "code.acme.io" });
    expect(freshnessOf(elsewhere, gitlabProject)).toMatchObject({ staleReason: "disconnected" });
  });

  it("a Project whose remotes move off GitLab is no longer refused as GitLab's", async () => {
    let clockMs = Date.parse(now);
    const remotes: Record<string, ReturnType<typeof remote>> = {
      "/repos/app": remote("https://code.acme.io/platform/app.git"),
    };
    const { service } = fixture({
      projects: [codeProject(gitlabProject, "App", "/repos/app")],
      remotes,
      remoteRepository: gitlabAnswers({
        "https://code.acme.io/platform/app.git": resolvedAt("code.acme.io", "platform/app"),
      }),
      clock: () => new Date(clockMs).toISOString(),
    });
    await service.refresh(windowId, refreshAllWithGitlab, signal);
    // Only the resolution vouches for code.acme.io; its name does not.
    await expect(service.projectForge(gitlabProject)).resolves.toBe("gitlab");

    for (const moved of ["https://github.com/acme/app.git", "https://bitbucket.org/acme/app.git"]) {
      remotes["/repos/app"] = remote(moved);
      // Past the time a Project's remotes are trusted without reading them again.
      clockMs += 61_000;
      await expect(service.projectForge(gitlabProject), moved).resolves.toBeUndefined();
    }
  });

  it("a slower GitLab read that started first does not replace a later one", async () => {
    const lists: Array<(result: ForgeActivePullRequestListResult) => void> = [];
    const details: Array<(result: ForgePullRequestReviewResult) => void> = [];
    const { service, gitlabList, gitlabDetail } = fixture({
      projects: [codeProject(gitlabProject, "App", "/repos/app")],
      gitlabList: () => new Promise((resolve) => lists.push(resolve)),
      gitlabDetail: () => new Promise((resolve) => details.push(resolve)),
    });
    const refreshProject = {
      kind: "refresh-project",
      projectId: gitlabProject,
      forges: ["gitlab"],
    } as const;

    const earlier = service.refresh(windowId, refreshProject, signal);
    await vi.waitFor(() => expect(gitlabList).toHaveBeenCalledTimes(1));
    const later = service.refresh(windowId, refreshProject, signal);
    await vi.waitFor(() => expect(gitlabList).toHaveBeenCalledTimes(2));
    lists[1]?.({ status: "ok", rows: [listedRow({ number: 13, title: "Newer" })] });
    await later;
    lists[0]?.({ status: "ok", rows: [listedRow({ number: 12, title: "Older" })] });
    await earlier;
    const listedView = await service.query(windowId, withGitlab);
    expect(listedView.rows.map((row) => row.number)).toEqual([13]);

    const target = { ...gitlabTarget, number: 13 };
    const earlierDetail = service.refreshDetail(windowId, target, signal);
    await vi.waitFor(() => expect(gitlabDetail).toHaveBeenCalledTimes(1));
    const laterDetail = service.refreshDetail(windowId, target, signal);
    await vi.waitFor(() => expect(gitlabDetail).toHaveBeenCalledTimes(2));
    const newer = observedReview(13);
    details[1]?.(newer.status === "observed" ? { ...newer, description: "Newer." } : newer);
    await laterDetail;
    details[0]?.(newer.status === "observed" ? { ...newer, description: "Older." } : newer);
    await expect(earlierDetail).resolves.toMatchObject({ detail: { description: "Newer." } });
    await expect(service.queryDetail(windowId, target)).resolves.toMatchObject({
      detail: { description: "Newer." },
    });
  });
});

describe("GitLab merge requests through glab and the forge router", () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "octant-gitlab-merge-requests-"));
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  /**
   * A glab whose login is on `instanceUrl`, read on the given clock. A file named
   * `hang` keeps it from reading that login.
   */
  function fakeGlab(nowMs: () => number, instanceUrl = "https://code.acme.io"): GlabLogin {
    const path = join(folder, "glab");
    writeFileSync(
      path,
      [
        "#!/bin/sh",
        `echo "$@" >> "${folder}/runs"`,
        'if [ "$1" = "--version" ]; then echo "glab 1.140.0 (4f7fcdcd0)"; exit 0; fi',
        'if [ "$1" = "config" ]; then exit 0; fi',
        `if [ -f "${folder}/hang" ]; then exec sleep 600; fi`,
        `echo '{"type":"success","instance_url":"${instanceUrl}","token":{"type":"pat","token":"glpat-${"Zq9Xw8Vt".repeat(4)}"}}'`,
      ].join("\n"),
    );
    chmodSync(path, 0o755);
    return new GlabLogin({
      resolveExecutable: () => path,
      workFolder: folder,
      inherited: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: folder },
      platform: "darwin",
      deadlineMs: 1_000,
      now: nowMs,
    });
  }

  /** The views over the real GitLab host and router; only glab and GitLab are stood in for. */
  function throughRouter(options: {
    readonly login: GlabLogin;
    readonly fetch: (request: Request) => Promise<Response>;
    readonly projects: ReadonlyArray<CodeProjectPullRequestAuthorizedProject>;
    readonly remotes: Readonly<Record<string, ReadonlyArray<FixtureRemote>>>;
    readonly clock?: () => string;
  }): CodeProjectPullRequestService {
    const registry = new ForgeAdapterRegistry();
    const host = createGitlabForgeHost({
      registry,
      isEffective: () => true,
      otherForgeClaims: isRecognisedGithubHost,
      projectRemotes: async () => [],
      dataDirectory: folder,
      environment: {},
      platform: "darwin",
      login: options.login,
      fetch: options.fetch,
    });
    const router = createForgeRouter({
      github: { claims: isRecognisedGithubHost },
      adapters: () => registry.entries(),
      ...host.router,
      fetch: options.fetch,
    });
    const clock = options.clock ?? (() => now);
    return new CodeProjectPullRequestService({
      projects: { bootstrap: async () => ({ active: options.projects }) },
      remotes: { remotes: async (root) => options.remotes[root] ?? [] },
      list: { listActive: async () => ({ status: "ok", rows: [] }) },
      detail: { observeReviewByIdentity: async () => ({ status: "unavailable" }) },
      threads: { list: async () => [] },
      clock,
      gitlab: new GitlabProjectMergeRequests({
        reads: {
          isEffective: () => true,
          remoteRepository: host.remoteRepository,
          summary: router.forgeWrites.summary,
          listActive: router.pullRequests.listActive,
          observeReviewByIdentity: router.pullRequests.observeReviewByIdentity,
        },
        clock,
      }),
    });
  }

  const credentialReads = () =>
    existsSync(join(folder, "runs"))
      ? readFileSync(join(folder, "runs"), "utf8")
          .trim()
          .split("\n")
          .filter((line) => line.startsWith("auth credential-helper"))
      : [];

  it("a glab that runs out of time keeps a Project's merge requests, and sends nobody to sign in", async () => {
    let seconds = 0;
    const nowMs = () => Date.parse(now) + seconds * 1_000;
    const service = throughRouter({
      login: fakeGlab(nowMs, "https://gitlab.com"),
      fetch: async (request) => {
        const url = new URL(request.url);
        if (url.pathname === "/api/v4/version") return Response.json({ version: "19.6.0-ee" });
        if (!url.pathname.endsWith("/merge_requests")) return new Response(null, { status: 404 });
        return Response.json([
          {
            id: 9001,
            iid: 12,
            web_url: "https://gitlab.com/acme/tools/-/merge_requests/12",
            title: "Search the index",
            description: "Adds search.",
            state: "opened",
            draft: false,
            author: { username: "ada" },
            target_branch: "main",
            source_branch: "search",
            sha: "4f7fcdcd0",
            source_project_id: 7,
            target_project_id: 7,
            updated_at: "2026-12-16T10:00:00Z",
          },
        ]);
      },
      projects: [codeProject(gitlabProject, "Tools", "/repos/tools")],
      remotes: { "/repos/tools": remote("https://gitlab.com/acme/tools.git") },
      clock: () => new Date(nowMs()).toISOString(),
    });
    const read = await service.refresh(windowId, refreshAllWithGitlab, signal);
    expect(read.rows.map((row) => row.number)).toEqual([12]);

    writeFileSync(join(folder, "hang"), "");
    seconds = 31;
    const view = await service.refresh(windowId, refreshAllWithGitlab, signal);
    expect(view.rows.map((row) => row.number)).toEqual([12]);
    expect(view.projects).toMatchObject([{ kind: "connected", projectId: gitlabProject }]);
    expect(view.projectFreshness).toMatchObject([
      { projectId: gitlabProject, freshness: { status: "stale", staleReason: "timeout" } },
    ]);
  });

  it("a nested-group project's merge request opens on its own host", async () => {
    let glabNowMs = Date.parse(now);
    const mergeRequest = {
      id: 9001,
      iid: 12,
      web_url: "https://code.acme.io/a/b/c/-/merge_requests/12",
      title: "Search the index",
      description: "Adds search.",
      state: "opened",
      draft: false,
      author: { username: "ada" },
      target_branch: "main",
      source_branch: "search",
      sha: "4f7fcdcd0",
      source_project_id: 7,
      target_project_id: 7,
      updated_at: "2026-12-16T10:00:00Z",
    };
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v4/version") return Response.json({ version: "19.6.0-ee" });
      if (
        url.host === "code.acme.io" &&
        url.pathname === "/api/v4/projects/a%2Fb%2Fc/merge_requests/12"
      ) {
        return Response.json(mergeRequest);
      }
      return new Response(null, { status: 404 });
    });
    const service = throughRouter({
      login: fakeGlab(() => glabNowMs),
      fetch,
      projects: [
        codeProject(gitlabProject, "C", "/repos/c"),
        codeProject(otherGitlabProject, "C elsewhere", "/repos/c-elsewhere"),
      ],
      remotes: {
        "/repos/c": remote("https://code.acme.io/a/b/c.git"),
        "/repos/c-elsewhere": remote("https://gitlab.com/a/b/c.git"),
      },
    });

    const view = await service.query(windowId, withGitlab);
    expect(view.projects).toEqual([
      {
        kind: "connected",
        projectId: gitlabProject,
        projectName: "C",
        forge: "gitlab",
        repositoryOwner: "a/b",
        repositoryName: "c",
        host: "code.acme.io",
      },
      {
        kind: "connected",
        projectId: otherGitlabProject,
        projectName: "C elsewhere",
        forge: "gitlab",
        repositoryOwner: "a/b",
        repositoryName: "c",
        host: "gitlab.com",
      },
    ]);
    expect(credentialReads()).toHaveLength(1);

    // glab's 30-second login cache expires before the merge request is opened.
    glabNowMs += 31_000;
    const target = {
      projectId: gitlabProject,
      forge: "gitlab",
      repositoryOwner: "a/b",
      repositoryName: "c",
      number: 12,
    } as const;
    const detail = await service.refreshDetail(windowId, target, signal);

    expect(detail.detail).toMatchObject({
      state: "observed",
      number: 12,
      url: "https://code.acme.io/a/b/c/-/merge_requests/12",
      baseRepository: "a/b/c",
    });
    const projectCalls = fetch.mock.calls
      .map(([request]) => new URL(request.url))
      .filter((url) => url.pathname.startsWith("/api/v4/projects/"));
    expect(projectCalls.length).toBeGreaterThan(0);
    expect(projectCalls.every((url) => url.host === "code.acme.io")).toBe(true);
    expect(
      projectCalls.every(
        (url) =>
          url.pathname === "/api/v4/projects/a%2Fb%2Fc" ||
          url.pathname.startsWith("/api/v4/projects/a%2Fb%2Fc/"),
      ),
    ).toBe(true);
    expect(credentialReads().length).toBeGreaterThan(1);

    // The same path on gitlab.com is another repository: opening it there
    // never reaches code.acme.io, and glab's login there does not vouch for it.
    const before = fetch.mock.calls.length;
    const elsewhere = await service.refreshDetail(
      windowId,
      { ...target, projectId: otherGitlabProject },
      signal,
    );
    expect(
      fetch.mock.calls
        .slice(before)
        .some(([request]) => new URL(request.url).host === "code.acme.io"),
    ).toBe(false);
    expect(elsewhere.detail.state).not.toBe("observed");
  });
});
