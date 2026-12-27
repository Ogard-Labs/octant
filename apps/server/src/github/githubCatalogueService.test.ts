import { describe, expect, it, vi } from "vitest";
import type { GithubAuthenticationSnapshot } from "@octant/contracts";
import { GithubCatalogueService } from "./githubCatalogueService";
import { CacheStatsProjection } from "../cacheStatsProjection";
import { CACHE_BACKOFF_FIRST_DELAY_MS } from "@octant/domain/cache-backoff-policy";

const signal = () => new AbortController().signal;

const readySnapshot: GithubAuthenticationSnapshot = {
  state: "ready",
  account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
  capabilities: [
    { kind: "repository-catalogue", available: true },
    { kind: "issues-read", available: true },
    { kind: "pull-requests-read", available: true },
    { kind: "projects-read", available: true },
  ],
};

const observationRow = {
  nodeId: "R_kgDOG8x1Aa",
  owner: "octant",
  name: "octant",
  visibility: "private" as const,
  defaultBranch: "development",
  viewerPermission: "admin" as const,
};

const issueDetail = {
  number: 7,
  title: "Issue",
  state: "open" as const,
  author: "octocat",
  createdAt: "2026-08-01T09:00:00Z",
  updatedAt: "2026-08-11T10:00:00Z",
  url: "https://github.com/octant/octant/issues/7",
  labels: ["bug"],
  body: "Steps to reproduce",
  bodyTruncated: false,
  commentsOmitted: 0,
  comments: [
    {
      author: "hubot",
      createdAt: "2026-08-02T09:00:00Z",
      body: "Still happening",
      truncated: false,
    },
  ],
};

function fakePort(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    listRepositories: vi.fn(async () => ({
      kind: "ok" as const,
      value: { rows: [observationRow], hasNextPage: false },
    })),
    listIssues: vi.fn(async () => ({
      kind: "ok" as const,
      value: {
        rows: [
          {
            number: 7,
            title: "Issue",
            state: "open" as const,
            author: "octocat",
            updatedAt: "2026-08-11T10:00:00Z",
            url: "https://github.com/octant/octant/issues/7",
          },
        ],
        hasNextPage: false,
      },
    })),
    readIssue: vi.fn(async () => ({
      kind: "ok" as const,
      value: issueDetail,
    })),
    readItem: vi.fn(async () => {
      throw new Error("Unexpected item lookup");
    }),
    searchIssuesAndPullRequests: vi.fn(async () => {
      throw new Error("Unexpected issue search");
    }),
    readRepository: vi.fn(async () => ({
      kind: "ok" as const,
      value: observationRow,
    })),
    listPullRequests: vi.fn(async () => ({
      kind: "ok" as const,
      value: { rows: [], hasNextPage: false },
    })),
    listProjects: vi.fn(async () => ({
      kind: "ok" as const,
      value: { rows: [], hasNextPage: false },
    })),
    listAssignedWork: vi.fn(async () => ({
      kind: "ok" as const,
      value: [
        {
          category: "review-request" as const,
          owner: "octant",
          name: "octant",
          number: 12,
          title: "Confine Plan git per call",
          author: "octocat",
          updatedAt: "2026-08-28T10:00:00Z",
          url: "https://github.com/octant/octant/pull/12",
        },
      ],
    })),
    ...overrides,
  };
}

function service(
  options: {
    port?: ReturnType<typeof fakePort>;
    snapshot?: GithubAuthenticationSnapshot | (() => GithubAuthenticationSnapshot);
    now?: () => number;
    cacheStats?: CacheStatsProjection;
    isEffective?: () => boolean;
  } = {},
) {
  const port = options.port ?? fakePort();
  const snapshot = options.snapshot ?? readySnapshot;
  return {
    port,
    service: new GithubCatalogueService({
      port: port as never,
      snapshot: async () => (typeof snapshot === "function" ? snapshot() : snapshot),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.cacheStats === undefined ? {} : { cacheStats: options.cacheStats }),
      ...(options.isEffective === undefined ? {} : { isEffective: options.isEffective }),
    }),
  };
}

describe("GithubCatalogueService", () => {
  it("keeps recent repositories when a read is cancelled during the account check", async () => {
    const abandoned = new AbortController();
    const catalogue = new GithubCatalogueService({
      port: fakePort() as never,
      // A cancelled `gh auth status` reads as no account at all.
      snapshot: async (given) => {
        if (given !== abandoned.signal) return readySnapshot;
        abandoned.abort();
        return { state: "unavailable", capabilities: [] };
      },
    });
    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    await catalogue.recordRecentRepository(
      { kind: "record-recent-repository", nodeId: observationRow.nodeId } as never,
      signal(),
    );

    await catalogue.read({ kind: "recent-repositories" }, abandoned.signal);

    await expect(catalogue.read({ kind: "recent-repositories" }, signal())).resolves.toMatchObject({
      rows: [{ nodeId: observationRow.nodeId }],
    });
  });

  it("passes the closed reason to GitHub and never serves one reason's page for another", async () => {
    const { service: catalogue, port } = service();
    const base = {
      kind: "issues",
      owner: "octant",
      name: "octant",
      pageSize: 10,
      state: "closed",
    } as const;
    await catalogue.read({ ...base, closedReason: "completed" }, signal());
    await catalogue.read({ ...base, closedReason: "not-planned" }, signal());
    expect(port.listIssues.mock.calls.map((call) => (call as unknown[])[0])).toMatchObject([
      { closedReason: "completed" },
      { closedReason: "not-planned" },
    ]);
  });

  it("serves a fresh repository page with per-operation capability state on every row", async () => {
    const { service: catalogue } = service({
      port: fakePort({
        listRepositories: vi.fn(async () => ({
          kind: "ok" as const,
          value: {
            rows: [{ ...observationRow, pushedAt: "2026-12-05T14:30:00.000Z" }],
            hasNextPage: false,
          },
        })),
      }),
    });
    const response = await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    expect(response).toMatchObject({
      kind: "repositories",
      page: {
        sort: "pushed-desc",
        freshness: { status: "fresh" },
        rows: [
          {
            nodeId: "R_kgDOG8x1Aa",
            pushedAt: "2026-12-05T14:30:00.000Z",
            viewerPermission: "admin",
            capabilities: [
              { kind: "issues-read", available: true },
              { kind: "pull-requests-read", available: true },
              { kind: "projects-read", available: true },
            ],
          },
        ],
      },
    });
  });

  it("gates each read independently on honest capability state", async () => {
    const scopeLimited: GithubAuthenticationSnapshot = {
      state: "scope-limited",
      account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
      capabilities: [
        { kind: "repository-catalogue", available: true },
        { kind: "issues-read", available: true },
        { kind: "pull-requests-read", available: true },
        { kind: "projects-read", available: false, remediation: "read:project scope required" },
      ],
    };
    const { service: catalogue, port } = service({ snapshot: scopeLimited });
    expect(
      await catalogue.read(
        { kind: "projects", owner: "octant", name: "octant", pageSize: 10 },
        signal(),
      ),
    ).toEqual({
      kind: "unavailable",
      capability: "projects-read",
      reason: "scope-limited",
      remediation: "read:project scope required",
    });
    expect(port.listProjects).not.toHaveBeenCalled();
    expect(
      await catalogue.read(
        { kind: "issues", owner: "octant", name: "octant", pageSize: 10 },
        signal(),
      ),
    ).toMatchObject({ kind: "issues" });
  });

  it("maps authentication failure states onto actionable unavailable responses", async () => {
    const { service: catalogue, port } = service({
      snapshot: { state: "unauthorized", capabilities: [] },
    });
    expect(await catalogue.read({ kind: "repositories", pageSize: 10 }, signal())).toEqual({
      kind: "unavailable",
      capability: "repository-catalogue",
      reason: "unauthorized",
    });
    expect(port.listRepositories).not.toHaveBeenCalled();
  });

  it("serves the viewer's assigned work as one fresh cross-repository page", async () => {
    const { service: catalogue } = service();
    expect(await catalogue.read({ kind: "assigned-work" }, signal())).toMatchObject({
      kind: "assigned-work",
      page: {
        freshness: { status: "fresh" },
        items: [{ category: "review-request", owner: "octant", name: "octant", number: 12 }],
      },
    });
  });

  it("refuses assigned work when the issues read capability is gone", async () => {
    const issuesGone: GithubAuthenticationSnapshot = {
      ...readySnapshot,
      capabilities: [
        { kind: "repository-catalogue", available: true },
        { kind: "issues-read", available: false },
        { kind: "pull-requests-read", available: true },
        { kind: "projects-read", available: true },
      ],
    };
    const { service: catalogue, port } = service({ snapshot: issuesGone });
    expect(await catalogue.read({ kind: "assigned-work" }, signal())).toMatchObject({
      kind: "unavailable",
      capability: "issues-read",
    });
    expect(port.listAssignedWork).not.toHaveBeenCalled();
  });

  it("does not treat a read its caller abandoned as a failing GitHub", async () => {
    const port = fakePort();
    const abandoned = new AbortController();
    port.listRepositories.mockImplementationOnce(async () => {
      abandoned.abort();
      return { kind: "unavailable" as const } as never;
    });
    const cacheStats = new CacheStatsProjection({ now: () => 1_000 });
    const { service: catalogue } = service({ port, cacheStats });

    await catalogue.read({ kind: "repositories", pageSize: 30 }, abandoned.signal);

    expect(cacheStats.holdsUnattendedRefresh("github-catalogue")).toBe(false);
    await expect(
      catalogue.read({ kind: "repositories", pageSize: 30 }, signal()),
    ).resolves.toMatchObject({ kind: "repositories" });
  });

  it("reads one repository's issues again once the person changed one of them", async () => {
    const { service: catalogue, port } = service({ now: () => 0 });
    const page = (name: string) =>
      catalogue.read({ kind: "issues", owner: "octant", name, pageSize: 30 }, signal());
    const issue = () =>
      catalogue.read({ kind: "issue", owner: "octant", name: "octant", number: 7 }, signal());
    const readAll = async () => {
      await page("octant");
      await page("site");
      await issue();
      await catalogue.read({ kind: "assigned-work" }, signal());
    };
    await readAll();
    await readAll();
    expect(port.listIssues).toHaveBeenCalledTimes(2);
    expect(port.readIssue).toHaveBeenCalledOnce();
    expect(port.listAssignedWork).toHaveBeenCalledOnce();
    // GitHub's names ignore case, so another spelling is the same repository.
    catalogue.forgetIssues({ owner: "Octant", name: "OCTANT" });
    await readAll();
    expect(port.listIssues).toHaveBeenCalledTimes(3);
    expect(port.readIssue).toHaveBeenCalledTimes(2);
    expect(port.listAssignedWork).toHaveBeenCalledTimes(2);
  });

  it("serves a cached page while fresh instead of refetching", async () => {
    let clock = 0;
    const { service: catalogue, port } = service({ now: () => clock });
    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    clock += 1_000;
    const second = await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    expect(port.listRepositories).toHaveBeenCalledTimes(1);
    expect(second).toMatchObject({
      kind: "repositories",
      page: { freshness: { status: "fresh" } },
    });
  });

  it("refresh bypasses the cache and a refresh failure labels the stale page", async () => {
    let clock = 0;
    let fail = false;
    const port = fakePort({
      listRepositories: vi.fn(async () =>
        fail
          ? { kind: "rate-limited" as const }
          : { kind: "ok" as const, value: { rows: [observationRow], hasNextPage: false } },
      ),
    });
    const { service: catalogue } = service({ port, now: () => clock });
    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    fail = true;
    clock += 1_000;
    const stale = await catalogue.read(
      { kind: "repositories", pageSize: 30, refresh: true },
      signal(),
    );
    expect(port.listRepositories).toHaveBeenCalledTimes(2);
    expect(stale).toMatchObject({
      kind: "repositories",
      page: { freshness: { status: "stale", staleReason: "refresh-failed" } },
    });
  });

  it("labels rate-limited stale pages and surfaces retry facts when nothing is cached", async () => {
    const port = fakePort({
      listRepositories: vi.fn(async () => ({
        kind: "rate-limited" as const,
        retryAfterSeconds: 30,
      })),
    });
    const { service: catalogue } = service({ port });
    expect(await catalogue.read({ kind: "repositories", pageSize: 30 }, signal())).toEqual({
      kind: "unavailable",
      capability: "repository-catalogue",
      reason: "rate-limited",
      retryAfterSeconds: 30,
    });
  });

  it("never serves cached private data after the authenticated account changes", async () => {
    let clock = 0;
    let login = "octocat";
    const { service: catalogue, port } = service({
      now: () => clock,
      snapshot: () => ({
        ...readySnapshot,
        account: { login, gitProtocol: "https", scopes: ["repo"] },
      }),
    });
    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    await catalogue.recordRecentRepository(
      { kind: "record-recent-repository", nodeId: "R_kgDOG8x1Aa" },
      signal(),
    );
    login = "someone-else";
    clock += 1_000;
    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    expect(port.listRepositories).toHaveBeenCalledTimes(2);
    expect(await catalogue.read({ kind: "recent-repositories" }, signal())).toEqual({
      kind: "recent-repositories",
      rows: [],
    });
  });

  it("records recents only for repositories the server itself observed", async () => {
    const { service: catalogue } = service();
    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    expect(
      await catalogue.recordRecentRepository(
        { kind: "record-recent-repository", nodeId: "R_kgDOG8x1Aa" },
        signal(),
      ),
    ).toMatchObject({ kind: "recent-repositories", rows: [{ nodeId: "R_kgDOG8x1Aa" }] });
    expect(
      await catalogue.recordRecentRepository(
        { kind: "record-recent-repository", nodeId: "R_invented" },
        signal(),
      ),
    ).toMatchObject({ kind: "unavailable", capability: "repository-catalogue" });
  });

  it("bounds the recents list to the most recent twenty selections", async () => {
    const rows = Array.from({ length: 25 }, (_, index) => ({
      ...observationRow,
      nodeId: `R_${index}`,
      name: `repo-${index}`,
    }));
    const port = fakePort({
      listRepositories: vi.fn(async () => ({
        kind: "ok" as const,
        value: { rows, hasNextPage: false },
      })),
    });
    const { service: catalogue } = service({ port });
    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    for (const row of rows) {
      await catalogue.recordRecentRepository(
        { kind: "record-recent-repository", nodeId: row.nodeId },
        signal(),
      );
    }
    const recents = await catalogue.read({ kind: "recent-repositories" }, signal());
    if (recents.kind !== "recent-repositories") throw new Error("expected recents");
    expect(recents.rows).toHaveLength(20);
    expect(recents.rows[0]).toMatchObject({ nodeId: "R_24" });
  });

  it("propagates invalid cursors instead of retrying", async () => {
    const port = fakePort({
      listIssues: vi.fn(async () => ({ kind: "invalid-cursor" as const })),
    });
    const { service: catalogue } = service({ port });
    expect(
      await catalogue.read(
        {
          kind: "issues",
          owner: "octant",
          name: "octant",
          pageSize: 10,
          cursor: "Zm9yZ2Vk",
        },
        signal(),
      ),
    ).toEqual({ kind: "unavailable", capability: "issues-read", reason: "invalid-cursor" });
  });

  it("stops re-asking a failing GitHub on every read until the pacing delay passes", async () => {
    const clock = { ms: 1_000 };
    const now = () => clock.ms;
    const port = fakePort({
      listRepositories: vi.fn(async () => ({ kind: "rate-limited" as const })),
    });
    const cacheStats = new CacheStatsProjection({
      now,
      clock: () => new Date(clock.ms).toISOString(),
    });
    const { service: catalogue } = service({ port, now, cacheStats });

    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    expect(port.listRepositories).toHaveBeenCalledTimes(1);

    // An expired entry would normally be refetched; while the streak paces the
    // cache, GitHub is left alone instead.
    clock.ms += 1;
    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    expect(port.listRepositories).toHaveBeenCalledTimes(1);

    clock.ms += CACHE_BACKOFF_FIRST_DELAY_MS;
    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    expect(port.listRepositories).toHaveBeenCalledTimes(2);
    expect(cacheStats.read()).toEqual([
      expect.objectContaining({ key: "github-catalogue", failureStreak: 2 }),
    ]);
  });

  it("still reads GitHub for a refresh the user asked for while pacing failures", async () => {
    const clock = { ms: 1_000 };
    const now = () => clock.ms;
    const port = fakePort({
      listRepositories: vi.fn(async () => ({ kind: "unavailable" as const })),
    });
    const cacheStats = new CacheStatsProjection({
      now,
      clock: () => new Date(clock.ms).toISOString(),
    });
    const { service: catalogue } = service({ port, now, cacheStats });

    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    await catalogue.read({ kind: "repositories", pageSize: 30, refresh: true }, signal());

    expect(port.listRepositories).toHaveBeenCalledTimes(2);
  });

  it("does not hold the next account's unattended reads after a rate-limited previous account", async () => {
    const clock = { ms: 1_000 };
    const now = () => clock.ms;
    let login = "octocat";
    let failing = true;
    const port = fakePort({
      listRepositories: vi.fn(async () =>
        failing
          ? { kind: "rate-limited" as const }
          : {
              kind: "ok" as const,
              value: { rows: [observationRow], hasNextPage: false },
            },
      ),
    });
    const cacheStats = new CacheStatsProjection({
      now,
      clock: () => new Date(clock.ms).toISOString(),
    });
    const { service: catalogue } = service({
      port,
      now,
      cacheStats,
      snapshot: () => ({
        ...readySnapshot,
        account: { login, gitProtocol: "https", scopes: ["repo"] },
      }),
    });

    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    expect(port.listRepositories).toHaveBeenCalledTimes(1);
    expect(cacheStats.holdsUnattendedRefresh("github-catalogue")).toBe(true);

    failing = false;
    login = "someone-else";
    clock.ms += 1;

    const response = await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    expect(port.listRepositories).toHaveBeenCalledTimes(2);
    expect(response).toMatchObject({
      kind: "repositories",
      page: { freshness: { status: "fresh" } },
    });
    expect(cacheStats.holdsUnattendedRefresh("github-catalogue")).toBe(false);
  });

  it("clears the failure streak once GitHub answers again", async () => {
    const clock = { ms: 1_000 };
    const now = () => clock.ms;
    let failing = true;
    const port = fakePort({
      listRepositories: vi.fn(async () =>
        failing
          ? { kind: "unavailable" as const }
          : {
              kind: "ok" as const,
              value: { rows: [observationRow], hasNextPage: false },
            },
      ),
    });
    const cacheStats = new CacheStatsProjection({
      now,
      clock: () => new Date(clock.ms).toISOString(),
    });
    const { service: catalogue } = service({ port, now, cacheStats });

    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    failing = false;
    await catalogue.read({ kind: "repositories", pageSize: 30, refresh: true }, signal());

    expect(cacheStats.read()).toEqual([
      expect.objectContaining({
        failureStreak: 0,
        lastRefreshAt: new Date(clock.ms).toISOString(),
      }),
    ]);
    expect(cacheStats.holdsUnattendedRefresh("github-catalogue")).toBe(false);
  });

  it("fails closed when a port row violates the renderer contract", async () => {
    const port = fakePort({
      listRepositories: vi.fn(async () => ({
        kind: "ok" as const,
        value: {
          rows: [{ ...observationRow, defaultBranch: "ghp_abcdefghijklmnopqrstuv" }],
          hasNextPage: false,
        },
      })),
    });
    const { service: catalogue } = service({ port });
    expect(await catalogue.read({ kind: "repositories", pageSize: 30 }, signal())).toMatchObject({
      kind: "unavailable",
      capability: "repository-catalogue",
      reason: "unavailable",
    });
  });

  it("forwards bounded issue search to the catalogue port", async () => {
    const { service: catalogue, port } = service();
    await catalogue.read(
      {
        kind: "issues",
        owner: "octant",
        name: "octant",
        pageSize: 10,
        search: "crash #7 author:octocat",
      },
      signal(),
    );
    expect(port.listIssues).toHaveBeenCalledWith(
      {
        owner: "octant",
        name: "octant",
        pageSize: 10,
        state: "open",
        search: "crash #7 author:octocat",
      },
      expect.any(AbortSignal),
    );
  });

  it("uses the Project login for issue reads while keeping the clone picker’s token policy", async () => {
    const port = fakePort();
    const ref = { host: "github.com", login: "work" };
    const resolveProfile = vi.fn(
      async () => ({ status: "refused", reason: "external-token" }) as const,
    );
    const resolveProjectProfile = vi.fn(
      async () => ({ status: "ready", target: { ...ref, active: true } }) as const,
    );
    const catalogue = new GithubCatalogueService({
      port,
      snapshot: async () => readySnapshot,
      resolveProfile,
      resolveProjectProfile,
    });
    const readSignal = signal();
    const repo = { owner: "octant", name: "octant" };
    expect(
      await catalogue.read({ kind: "issue", ...repo, number: 7 }, readSignal, {
        host: ref.host,
        projectProfile: ref,
      }),
    ).toMatchObject({ kind: "issue" });
    expect(resolveProjectProfile).toHaveBeenCalledWith(ref, readSignal);
    expect(port.readIssue).toHaveBeenCalledWith(
      { ...repo, number: 7, profile: { ...ref, active: false } },
      readSignal,
    );
    expect(resolveProfile).not.toHaveBeenCalled();
    expect(
      await catalogue.read({ kind: "repository", ...repo, profile: ref }, readSignal),
    ).toMatchObject({ kind: "unavailable", reason: "external-token" });
    expect(port.readRepository).not.toHaveBeenCalled();
  });

  it("serves a fresh issue detail gated on issues-read", async () => {
    const { service: catalogue, port } = service();
    const response = await catalogue.read(
      { kind: "issue", owner: "octant", name: "octant", number: 7 },
      signal(),
    );
    expect(response).toMatchObject({
      kind: "issue",
      issue: { number: 7, bodyTruncated: false },
      freshness: { status: "fresh" },
    });
    expect(port.readIssue).toHaveBeenCalledWith(
      { owner: "octant", name: "octant", number: 7 },
      expect.any(AbortSignal),
    );
  });

  it("denies issue reads when issues-read is unavailable without calling GitHub", async () => {
    const snapshot: GithubAuthenticationSnapshot = {
      state: "scope-limited",
      account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
      capabilities: [
        { kind: "repository-catalogue", available: true },
        { kind: "issues-read", available: false, remediation: "issues-read-required" },
        { kind: "pull-requests-read", available: true },
        { kind: "projects-read", available: true },
      ],
    };
    const { service: catalogue, port } = service({ snapshot });
    expect(
      await catalogue.read({ kind: "issue", owner: "octant", name: "octant", number: 7 }, signal()),
    ).toEqual({
      kind: "unavailable",
      capability: "issues-read",
      reason: "scope-limited",
      remediation: "issues-read-required",
    });
    expect(
      await catalogue.read(
        { kind: "issues", owner: "octant", name: "octant", pageSize: 10 },
        signal(),
      ),
    ).toEqual({
      kind: "unavailable",
      capability: "issues-read",
      reason: "scope-limited",
      remediation: "issues-read-required",
    });
    expect(port.readIssue).not.toHaveBeenCalled();
    expect(port.listIssues).not.toHaveBeenCalled();
  });

  it("surfaces rate-limited issue reads with retryAfterSeconds when nothing is cached", async () => {
    const port = fakePort({
      readIssue: vi.fn(async () => ({
        kind: "rate-limited" as const,
        retryAfterSeconds: 45,
      })),
    });
    const { service: catalogue } = service({ port });
    expect(
      await catalogue.read({ kind: "issue", owner: "octant", name: "octant", number: 7 }, signal()),
    ).toEqual({
      kind: "unavailable",
      capability: "issues-read",
      reason: "rate-limited",
      retryAfterSeconds: 45,
    });
  });

  it("labels a cached issue detail stale after a later rate-limited fetch", async () => {
    let clock = 0;
    let fail = false;
    const port = fakePort({
      readIssue: vi.fn(async () =>
        fail ? { kind: "rate-limited" as const } : { kind: "ok" as const, value: issueDetail },
      ),
    });
    const { service: catalogue } = service({ port, now: () => clock });
    await catalogue.read({ kind: "issue", owner: "octant", name: "octant", number: 7 }, signal());
    fail = true;
    clock += 60_000;
    expect(
      await catalogue.read({ kind: "issue", owner: "octant", name: "octant", number: 7 }, signal()),
    ).toMatchObject({
      kind: "issue",
      freshness: { status: "stale", staleReason: "rate-limited" },
    });
  });

  it("fails closed when an issue body still contains token-like material", async () => {
    const port = fakePort({
      readIssue: vi.fn(async () => ({
        kind: "ok" as const,
        value: {
          ...issueDetail,
          body: "leak ghp_abcdefghijklmnopqrstuv",
        },
      })),
    });
    const { service: catalogue } = service({ port });
    expect(
      await catalogue.read({ kind: "issue", owner: "octant", name: "octant", number: 7 }, signal()),
    ).toMatchObject({
      kind: "unavailable",
      capability: "issues-read",
      reason: "unavailable",
    });
  });

  it("resolves one named or pasted repository freshly and remembers it for recents", async () => {
    const { service: catalogue, port } = service();
    const response = await catalogue.read(
      { kind: "repository", owner: "octant", name: "octant" },
      signal(),
    );
    expect(response).toMatchObject({
      kind: "repository",
      row: {
        nodeId: "R_kgDOG8x1Aa",
        viewerPermission: "admin",
      },
      freshness: { status: "fresh" },
    });
    if (response.kind !== "repository") throw new Error("expected repository");
    expect(response.row.capabilities).toContainEqual({ kind: "issues-read", available: true });
    expect(port.readRepository).toHaveBeenCalledWith(
      { owner: "octant", name: "octant" },
      expect.any(AbortSignal),
    );
    expect(
      await catalogue.recordRecentRepository(
        { kind: "record-recent-repository", nodeId: "R_kgDOG8x1Aa" },
        signal(),
      ),
    ).toMatchObject({ kind: "recent-repositories", rows: [{ nodeId: "R_kgDOG8x1Aa" }] });
  });

  it("denies a single-repository read without repository-catalogue capability", async () => {
    const snapshot: GithubAuthenticationSnapshot = {
      state: "scope-limited",
      account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
      capabilities: [
        {
          kind: "repository-catalogue",
          available: false,
          remediation: "repository-catalogue-required",
        },
        { kind: "issues-read", available: true },
        { kind: "pull-requests-read", available: true },
        { kind: "projects-read", available: true },
      ],
    };
    const { service: catalogue, port } = service({ snapshot });
    expect(
      await catalogue.read({ kind: "repository", owner: "octant", name: "octant" }, signal()),
    ).toEqual({
      kind: "unavailable",
      capability: "repository-catalogue",
      reason: "scope-limited",
      remediation: "repository-catalogue-required",
    });
    expect(port.readRepository).not.toHaveBeenCalled();
  });

  it("labels a cached single-repository read stale after a later rate-limited fetch", async () => {
    let clock = 0;
    let fail = false;
    const port = fakePort({
      readRepository: vi.fn(async () =>
        fail ? { kind: "rate-limited" as const } : { kind: "ok" as const, value: observationRow },
      ),
    });
    const { service: catalogue } = service({ port, now: () => clock });
    await catalogue.read({ kind: "repository", owner: "octant", name: "octant" }, signal());
    fail = true;
    clock += 60_000;
    expect(
      await catalogue.read({ kind: "repository", owner: "octant", name: "octant" }, signal()),
    ).toMatchObject({
      kind: "repository",
      freshness: { status: "stale", staleReason: "rate-limited" },
    });
  });

  it("refuses catalogue reads and recent updates while GitHub is switched off and restores stored recents when switched back on", async () => {
    let effective = true;
    const { service: catalogue, port } = service({ isEffective: () => effective });
    await catalogue.read({ kind: "repositories", pageSize: 30 }, signal());
    await catalogue.recordRecentRepository(
      { kind: "record-recent-repository", nodeId: "R_kgDOG8x1Aa" },
      signal(),
    );
    expect(port.listRepositories).toHaveBeenCalledTimes(1);

    effective = false;
    expect(await catalogue.read({ kind: "repositories", pageSize: 30 }, signal())).toEqual({
      kind: "unavailable",
      capability: "repository-catalogue",
      reason: "unavailable",
    });
    expect(
      await catalogue.recordRecentRepository(
        { kind: "record-recent-repository", nodeId: "R_kgDOG8x1Aa" },
        signal(),
      ),
    ).toEqual({
      kind: "unavailable",
      capability: "repository-catalogue",
      reason: "unavailable",
    });
    expect(port.listRepositories).toHaveBeenCalledTimes(1);

    effective = true;
    expect(await catalogue.read({ kind: "recent-repositories" }, signal())).toMatchObject({
      kind: "recent-repositories",
      rows: [{ nodeId: "R_kgDOG8x1Aa" }],
    });
  });

  it("refuses to fetch when GitHub is switched off while awaiting authentication or profile resolution", async () => {
    let effective = true;
    const { service: catalogue, port } = service({
      snapshot: () => {
        effective = false;
        return readySnapshot;
      },
      isEffective: () => effective,
    });

    expect(await catalogue.read({ kind: "repositories", pageSize: 30 }, signal())).toEqual({
      kind: "unavailable",
      capability: "repository-catalogue",
      reason: "unavailable",
    });
    expect(port.listRepositories).not.toHaveBeenCalled();

    effective = true;
    const profileCatalogue = new GithubCatalogueService({
      port: port as never,
      snapshot: async () => readySnapshot,
      resolveProfile: async () => {
        effective = false;
        return {
          status: "ready",
          target: {
            host: "github.example.com",
            login: "octocat",
            active: true,
            gitProtocol: "https",
          },
        };
      },
      isEffective: () => effective,
    });
    expect(
      await profileCatalogue.read(
        {
          kind: "repositories",
          pageSize: 30,
          profile: { host: "github.example.com", login: "octocat" },
        },
        signal(),
      ),
    ).toEqual({
      kind: "unavailable",
      capability: "repository-catalogue",
      reason: "unavailable",
    });
    expect(port.listRepositories).not.toHaveBeenCalled();
  });

  it("drops and does not cache a fetched catalogue page when GitHub is switched off during the fetch", async () => {
    let effective = true;
    const port = fakePort({
      listRepositories: vi.fn(async () => {
        if (effective) {
          effective = false;
        }
        return { kind: "ok" as const, value: { rows: [observationRow], hasNextPage: false } };
      }),
    });
    const { service: catalogue } = service({ port, isEffective: () => effective });

    expect(await catalogue.read({ kind: "repositories", pageSize: 30 }, signal())).toEqual({
      kind: "unavailable",
      capability: "repository-catalogue",
      reason: "unavailable",
    });
    expect(port.listRepositories).toHaveBeenCalledTimes(1);

    // Turning GitHub back on must neither remember rows from the disabled-era
    // fetch nor serve its response from cache.
    effective = true;
    expect(
      await catalogue.recordRecentRepository(
        { kind: "record-recent-repository", nodeId: "R_kgDOG8x1Aa" },
        signal(),
      ),
    ).toMatchObject({
      kind: "unavailable",
      capability: "repository-catalogue",
      remediation: "unknown-repository-selection",
    });
    port.listRepositories.mockImplementationOnce(async () => ({
      kind: "ok" as const,
      value: { rows: [observationRow], hasNextPage: false },
    }));
    expect(await catalogue.read({ kind: "repositories", pageSize: 30 }, signal())).toMatchObject({
      kind: "repositories",
      page: { freshness: { status: "fresh" }, rows: [{ nodeId: "R_kgDOG8x1Aa" }] },
    });
    expect(port.listRepositories).toHaveBeenCalledTimes(2);
  });
});
