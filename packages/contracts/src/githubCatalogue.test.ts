import { describe, expect, it } from "vitest";
import {
  GithubCatalogueReadResponse,
  decodeGithubCatalogueReadRequest,
  decodeGithubCatalogueReadResponse,
  decodeGithubRecentRepositoryCommand,
} from "./githubCatalogue";
import { decodeHostAnswer } from "./hostAnswer";

const repositoryRow = {
  nodeId: "R_kgDOG8x1Aa",
  owner: "octant",
  name: "octant",
  visibility: "private",
  defaultBranch: "development",
  viewerPermission: "admin",
  capabilities: [
    { kind: "issues-read", available: true },
    { kind: "pull-requests-read", available: true },
    { kind: "projects-read", available: false, remediation: "read:project scope required" },
  ],
} as const;

describe("GitHub catalogue contracts", () => {
  it("accepts a bounded repository page with identity, permission, and capability facts", () => {
    const decoded = decodeGithubCatalogueReadResponse({
      kind: "repositories",
      page: {
        rows: [repositoryRow],
        hasNextPage: true,
        endCursor: "eyJwYWdlIjoyfQ",
        sort: "pushed-desc",
        freshness: { status: "fresh" },
      },
    });
    expect(decoded).toMatchObject({
      kind: "repositories",
      page: { rows: [{ nodeId: "R_kgDOG8x1Aa", viewerPermission: "admin" }], hasNextPage: true },
    });
  });

  it("carries an optional UTC pushedAt timestamp on repository rows and refuses malformed dates", () => {
    const pushedAt = "2026-12-05T14:30:00.000Z";
    const decoded = decodeGithubCatalogueReadResponse({
      kind: "repositories",
      page: {
        rows: [{ ...repositoryRow, pushedAt }],
        hasNextPage: false,
        sort: "pushed-desc",
        freshness: { status: "fresh" },
      },
    });
    expect(decoded).toMatchObject({
      kind: "repositories",
      page: { rows: [{ nodeId: "R_kgDOG8x1Aa", pushedAt }] },
    });
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "repositories",
        page: {
          rows: [{ ...repositoryRow, pushedAt: "not-a-timestamp" }],
          hasNextPage: false,
          sort: "pushed-desc",
          freshness: { status: "fresh" },
        },
      }),
    ).toThrow();
  });

  it("labels a served stale page with an explicit reason", () => {
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "repositories",
        page: {
          rows: [],
          hasNextPage: false,
          sort: "pushed-desc",
          freshness: { status: "stale", staleReason: "rate-limited" },
        },
      }),
    ).toMatchObject({ page: { freshness: { status: "stale", staleReason: "rate-limited" } } });
  });

  it("accepts one named repository read with strict identity and a fresh row", () => {
    expect(
      decodeGithubCatalogueReadRequest({ kind: "repository", owner: "octant", name: "octant" }),
    ).toEqual({ kind: "repository", owner: "octant", name: "octant" });
    for (const owner of ["..", "own/er", ""]) {
      expect(() =>
        decodeGithubCatalogueReadRequest({ kind: "repository", owner, name: "repo" }),
      ).toThrow();
    }
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "repository",
        row: repositoryRow,
        freshness: { status: "fresh" },
      }),
    ).toMatchObject({ kind: "repository", row: { nodeId: "R_kgDOG8x1Aa" } });
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "repository",
        row: repositoryRow,
        freshness: { status: "fresh" },
        raw: "{}",
      }),
    ).toThrow();
  });

  it("decodes the assigned-work read and its cross-repository page", () => {
    expect(decodeGithubCatalogueReadRequest({ kind: "assigned-work" })).toEqual({
      kind: "assigned-work",
    });
    expect(() =>
      decodeGithubCatalogueReadRequest({ kind: "assigned-work", login: "someone-else" }),
    ).toThrow();
    const item = {
      category: "review-request",
      owner: "octant",
      name: "octant",
      number: 12,
      title: "Confine Plan git per call",
      author: "octocat",
      updatedAt: "2026-08-28T10:00:00Z",
      url: "https://github.com/octant/octant/pull/12",
    };
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "assigned-work",
        page: { items: [item], freshness: { status: "fresh" } },
      }),
    ).toMatchObject({ kind: "assigned-work", page: { items: [item] } });
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "assigned-work",
        page: { items: [{ ...item, draft: true }], freshness: { status: "fresh" } },
      }),
    ).toMatchObject({ page: { items: [{ draft: true }] } });
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "assigned-work",
        page: { items: [{ ...item, category: "gist" }], freshness: { status: "fresh" } },
      }),
    ).toThrow();
  });

  it("bounds the requested page size between 1 and 100", () => {
    expect(decodeGithubCatalogueReadRequest({ kind: "repositories", pageSize: 100 })).toMatchObject(
      { pageSize: 100 },
    );
    expect(() => decodeGithubCatalogueReadRequest({ kind: "repositories", pageSize: 0 })).toThrow();
    expect(() =>
      decodeGithubCatalogueReadRequest({ kind: "repositories", pageSize: 101 }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadRequest({ kind: "repositories", pageSize: 5.5 }),
    ).toThrow();
  });

  it("accepts only opaque url-safe cursors", () => {
    expect(
      decodeGithubCatalogueReadRequest({
        kind: "repositories",
        pageSize: 30,
        cursor: "eyJwYWdlIjoyLCJvZmZzZXQiOjN9",
      }),
    ).toMatchObject({ cursor: "eyJwYWdlIjoyLCJvZmZzZXQiOjN9" });
    expect(() =>
      decodeGithubCatalogueReadRequest({
        kind: "repositories",
        pageSize: 30,
        cursor: "page=2&owner=../secrets",
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadRequest({
        kind: "repositories",
        pageSize: 30,
        cursor: "x".repeat(601),
      }),
    ).toThrow();
  });

  it("rejects raw endpoint, flag, field, host, and mutation selection at the request boundary", () => {
    expect(() =>
      decodeGithubCatalogueReadRequest({
        kind: "repositories",
        pageSize: 30,
        endpoint: "/user/repos",
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadRequest({
        kind: "repositories",
        pageSize: 30,
        hostname: "ghe.example",
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadRequest({
        kind: "issues",
        owner: "octant",
        name: "octant",
        pageSize: 30,
        fields: ["title"],
      }),
    ).toThrow();
    expect(() => decodeGithubCatalogueReadRequest({ kind: "mutate-issue" })).toThrow();
  });

  it("validates strict owner and repository identities on scoped reads", () => {
    expect(
      decodeGithubCatalogueReadRequest({
        kind: "pull-requests",
        owner: "octant-labs",
        name: "repo.name_1",
        pageSize: 25,
      }),
    ).toMatchObject({ owner: "octant-labs", name: "repo.name_1" });
    for (const owner of ["-leading", "a".repeat(40), "own/er", "own er", ""]) {
      expect(() =>
        decodeGithubCatalogueReadRequest({ kind: "issues", owner, name: "repo", pageSize: 10 }),
      ).toThrow();
    }
    for (const name of ["..", ".", "a".repeat(101), "na/me", ""]) {
      expect(() =>
        decodeGithubCatalogueReadRequest({
          kind: "issues",
          owner: "octant",
          name,
          pageSize: 10,
        }),
      ).toThrow();
    }
  });

  it("bounds issue, pull-request, and project rows and pins their URLs to github.com", () => {
    const decoded = decodeGithubCatalogueReadResponse({
      kind: "issues",
      page: {
        rows: [
          {
            number: 770,
            title: "GitHub onboarding: repository catalogue and normalized reads",
            state: "open",
            author: "octocat",
            updatedAt: "2026-08-11T12:00:00Z",
            url: "https://github.com/octant/octant/issues/770",
          },
        ],
        hasNextPage: false,
        sort: "updated-desc",
        freshness: { status: "fresh" },
      },
    });
    expect(decoded).toMatchObject({ kind: "issues", page: { rows: [{ number: 770 }] } });
    const issuesAt = (url: string) => ({
      kind: "issues",
      page: {
        rows: [
          {
            number: 1,
            title: "t",
            state: "open",
            author: "a",
            updatedAt: "2026-08-11T12:00:00Z",
            url,
          },
        ],
        hasNextPage: false,
        sort: "updated-desc",
        freshness: { status: "fresh" },
      },
    });
    // An Enterprise row links to its own host; the server pins each row to
    // the host it read, which this schema cannot know.
    expect(
      decodeGithubCatalogueReadResponse(
        issuesAt("https://github.acme.example:8443/octant/octant/issues/1"),
      ),
    ).toMatchObject({ kind: "issues", page: { rows: [{ number: 1 }] } });
    for (const url of [
      "http://github.com/octant/octant/issues/1",
      "https://github.com:99999/octant/octant/issues/1",
      "https://1.2.3.4/octant/octant/issues/1",
      "javascript:alert(1)//github.com/",
    ]) {
      expect(() => decodeGithubCatalogueReadResponse(issuesAt(url))).toThrow();
    }
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "issues",
        page: {
          rows: [
            {
              number: 1,
              title: "t",
              state: "open",
              author: "a",
              updatedAt: "2026-08-11T12:00:00Z",
              url: "https://token@github.com/x",
            },
          ],
          hasNextPage: false,
          sort: "updated-desc",
          freshness: { status: "fresh" },
        },
      }),
    ).toThrow();
  });

  it("accepts normalized pull-request and Projects rows", () => {
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "pull-requests",
        page: {
          rows: [
            {
              number: 12,
              title: "feat: add catalogue",
              state: "merged",
              author: "octocat",
              updatedAt: "2026-08-10T09:30:00Z",
              url: "https://github.com/octant/octant/pull/12",
              baseBranch: "development",
              headBranch: "feature/issue-12",
            },
          ],
          hasNextPage: false,
          sort: "updated-desc",
          freshness: { status: "fresh" },
        },
      }),
    ).toMatchObject({ kind: "pull-requests" });
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "projects",
        page: {
          rows: [
            {
              number: 14,
              title: "Delivery",
              closed: false,
              updatedAt: "2026-08-01T00:00:00Z",
              url: "https://github.com/orgs/octant/projects/14",
            },
          ],
          hasNextPage: false,
          sort: "updated-desc",
          freshness: { status: "fresh" },
        },
      }),
    ).toMatchObject({ kind: "projects" });
  });

  it("rejects token-like material anywhere in a served row", () => {
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "repositories",
        page: {
          rows: [{ ...repositoryRow, defaultBranch: "ghp_abcdefghijklmnopqrstuvwx" }],
          hasNextPage: false,
          sort: "pushed-desc",
          freshness: { status: "fresh" },
        },
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "issues",
        page: {
          rows: [
            {
              number: 1,
              title: "Authorization: Bearer abc",
              state: "open",
              author: "a",
              updatedAt: "2026-08-11T12:00:00Z",
              url: "https://github.com/o/r/issues/1",
            },
          ],
          hasNextPage: false,
          sort: "updated-desc",
          freshness: { status: "fresh" },
        },
      }),
    ).toThrow();
  });

  it("carries independent, actionable unavailable states per capability", () => {
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "unavailable",
        capability: "projects-read",
        reason: "scope-limited",
        remediation: "Grant read:project through a confirmed scope refresh.",
      }),
    ).toMatchObject({ capability: "projects-read", reason: "scope-limited" });
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "unavailable",
        capability: "repository-catalogue",
        reason: "rate-limited",
        retryAfterSeconds: 90,
      }),
    ).toMatchObject({ reason: "rate-limited", retryAfterSeconds: 90 });
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "unavailable",
        capability: "issues-read",
        reason: "rate-limited",
        retryAfterSeconds: -1,
      }),
    ).toThrow();
  });

  it("accepts bounded recents and rejects oversize recents payloads", () => {
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "recent-repositories",
        rows: [repositoryRow],
      }),
    ).toMatchObject({ kind: "recent-repositories" });
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "recent-repositories",
        rows: Array.from({ length: 21 }, () => repositoryRow),
      }),
    ).toThrow();
    expect(
      decodeGithubRecentRepositoryCommand({
        kind: "record-recent-repository",
        nodeId: "R_kgDOG8x1Aa",
      }),
    ).toMatchObject({ nodeId: "R_kgDOG8x1Aa" });
    expect(() =>
      decodeGithubRecentRepositoryCommand({
        kind: "record-recent-repository",
        nodeId: "R_kgDOG8x1Aa",
        cloneUrl: "https://github.com/x/y.git",
      }),
    ).toThrow();
  });

  it("bounds a repository page to at most 100 rows", () => {
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "repositories",
        page: {
          rows: Array.from({ length: 101 }, (_, index) => ({
            ...repositoryRow,
            nodeId: `R_${index}`,
          })),
          hasNextPage: false,
          sort: "pushed-desc",
          freshness: { status: "fresh" },
        },
      }),
    ).toThrow();
  });

  it("bounds and validates the repository search text", () => {
    expect(
      decodeGithubCatalogueReadRequest({ kind: "repositories", pageSize: 30, search: "atlas" }),
    ).toMatchObject({ search: "atlas" });
    expect(() =>
      decodeGithubCatalogueReadRequest({
        kind: "repositories",
        pageSize: 30,
        search: "x".repeat(161),
      }),
    ).toThrow();
  });

  it("accepts a recent mixed repository page without title terms", () => {
    const request = { kind: "search", owner: "octant", name: "repo", pageSize: 100, state: "all" };
    expect(decodeGithubCatalogueReadRequest(request)).toEqual(request);
    expect(() => decodeGithubCatalogueReadRequest({ ...request, query: " " })).toThrow();
  });

  it("accepts bounded issue search terms and rejects raw query syntax fields", () => {
    expect(
      decodeGithubCatalogueReadRequest({
        kind: "issues",
        owner: "octant",
        name: "octant",
        pageSize: 10,
        search: "crash #42 author:octocat",
      }),
    ).toMatchObject({ kind: "issues", search: "crash #42 author:octocat" });
    expect(() =>
      decodeGithubCatalogueReadRequest({
        kind: "issues",
        owner: "octant",
        name: "octant",
        pageSize: 10,
        search: "x".repeat(161),
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadRequest({
        kind: "issues",
        owner: "octant",
        name: "octant",
        pageSize: 10,
        q: "repo:octant/octant type:issue",
      }),
    ).toThrow();
  });

  it("accepts a bounded issue detail request and response", () => {
    expect(
      decodeGithubCatalogueReadRequest({
        kind: "issue",
        owner: "octant",
        name: "octant",
        number: 42,
      }),
    ).toMatchObject({ kind: "issue", number: 42 });
    expect(() =>
      decodeGithubCatalogueReadRequest({
        kind: "issue",
        owner: "octant",
        name: "octant",
        number: 0,
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadRequest({
        kind: "issue",
        owner: "octant",
        name: "octant",
        number: 42,
        fields: ["body"],
      }),
    ).toThrow();
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "issue",
        issue: {
          number: 42,
          title: "Crash on save",
          state: "open",
          author: "octocat",
          createdAt: "2026-08-01T12:00:00Z",
          updatedAt: "2026-08-11T12:00:00Z",
          url: "https://github.com/octant/octant/issues/42",
          labels: ["bug"],
          body: "Steps to reproduce",
          bodyTruncated: false,
          comments: [
            {
              author: "hubot",
              createdAt: "2026-08-02T09:00:00Z",
              body: "Still happening",
              truncated: false,
            },
          ],
        },
        freshness: { status: "fresh" },
      }),
    ).toMatchObject({ kind: "issue", issue: { number: 42, bodyTruncated: false } });
  });

  it("bounds GithubIssueDetail labels, comments, and UTF-8 body size", () => {
    const issue = {
      number: 1,
      title: "t",
      state: "open" as const,
      author: "a",
      createdAt: "2026-08-01T12:00:00Z",
      updatedAt: "2026-08-11T12:00:00Z",
      url: "https://github.com/octant/octant/issues/1",
      labels: [] as string[],
      body: "",
      bodyTruncated: false,
      comments: [] as const,
    };
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "issue",
        issue: { ...issue, body: "x".repeat(8 * 1024) },
        freshness: { status: "fresh" },
      }),
    ).toMatchObject({ kind: "issue" });
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "issue",
        issue: { ...issue, body: "x".repeat(8 * 1024 + 1) },
        freshness: { status: "fresh" },
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "issue",
        issue: { ...issue, labels: Array.from({ length: 21 }, (_, index) => `label-${index}`) },
        freshness: { status: "fresh" },
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "issue",
        issue: { ...issue, labels: ["x".repeat(51)] },
        freshness: { status: "fresh" },
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "issue",
        issue: {
          ...issue,
          comments: Array.from({ length: 11 }, () => ({
            author: "a",
            createdAt: "2026-08-02T09:00:00Z",
            body: "c",
            truncated: false,
          })),
        },
        freshness: { status: "fresh" },
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "issue",
        issue: {
          ...issue,
          comments: [
            {
              author: "a",
              createdAt: "2026-08-02T09:00:00Z",
              body: "x".repeat(2 * 1024 + 1),
              truncated: false,
            },
          ],
        },
        freshness: { status: "fresh" },
      }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadResponse({
        kind: "issue",
        issue: { ...issue, body: "Authorization: bearer ghp_abcdefghijklmnopqrstuv" },
        freshness: { status: "fresh" },
      }),
    ).toThrow();
  });

  it("carries why a closed issue was closed, and still reads an answer without it", () => {
    const row = {
      number: 7,
      title: "Crash on launch",
      state: "closed",
      author: "octocat",
      updatedAt: "2026-08-28T09:00:00Z",
      url: "https://github.com/octant/octant/issues/7",
    };
    const page = (extra: Record<string, unknown>) => ({
      kind: "issues",
      page: {
        rows: [{ ...row, ...extra }],
        sort: "updated-desc",
        hasNextPage: false,
        freshness: { status: "fresh" },
      },
    });
    for (const stateReason of ["completed", "not-planned", "duplicate"]) {
      expect(decodeGithubCatalogueReadResponse(page({ stateReason }))).toMatchObject({
        page: { rows: [{ stateReason }] },
      });
    }
    expect(decodeGithubCatalogueReadResponse(page({}))).toMatchObject({
      page: { rows: [{ number: 7, state: "closed" }] },
    });
    expect(() => decodeGithubCatalogueReadResponse(page({ stateReason: "reopened" }))).toThrow();
    // A client drops a field a newer host added rather than losing the list.
    expect(
      decodeHostAnswer(GithubCatalogueReadResponse)(page({ addedByANewerHost: true })),
    ).toMatchObject({ page: { rows: [{ number: 7 }] } });

    const detail = {
      kind: "issue",
      issue: {
        ...row,
        stateReason: "not-planned",
        createdAt: "2026-08-20T09:00:00Z",
        labels: [],
        body: "",
        bodyTruncated: false,
        comments: [],
      },
      freshness: { status: "fresh" },
    };
    expect(decodeGithubCatalogueReadResponse(detail)).toMatchObject({
      issue: { stateReason: "not-planned" },
    });

    const search = {
      kind: "search",
      page: {
        rows: [{ ...row, kind: "issue", stateReason: "duplicate" }],
        sort: "updated-desc",
        hasNextPage: false,
        freshness: { status: "fresh" },
      },
    };
    expect(decodeGithubCatalogueReadResponse(search)).toMatchObject({
      page: { rows: [{ stateReason: "duplicate" }] },
    });
  });

  it("carries when an issue was opened, and still reads a list from a host that predates it", () => {
    const row = {
      number: 12,
      title: "Home shows new issues",
      state: "open",
      author: "octocat",
      updatedAt: "2026-12-03T09:00:00Z",
      url: "https://github.com/octant/octant/issues/12",
    };
    const page = (extra: Record<string, unknown>) => ({
      kind: "issues",
      page: {
        rows: [{ ...row, ...extra }],
        sort: "updated-desc",
        hasNextPage: false,
        freshness: { status: "fresh" },
      },
    });
    expect(
      decodeGithubCatalogueReadResponse(page({ createdAt: "2026-12-01T08:15:00Z" })),
    ).toMatchObject({ page: { rows: [{ createdAt: "2026-12-01T08:15:00Z" }] } });
    expect(() => decodeGithubCatalogueReadResponse(page({ createdAt: "last Tuesday" }))).toThrow();

    const older = decodeHostAnswer(GithubCatalogueReadResponse)(page({}));
    if (older.kind !== "issues") throw new Error("expected an issue page");
    expect(older.page.rows[0]).toMatchObject({ number: 12 });
    expect(older.page.rows[0]).not.toHaveProperty("createdAt");
  });

  it("narrows an issue read by closed reason only when it reads closed issues", () => {
    const base = { kind: "issues", owner: "octant", name: "octant", pageSize: 20 };
    for (const closedReason of ["completed", "not-planned"]) {
      expect(
        decodeGithubCatalogueReadRequest({ ...base, state: "closed", closedReason }),
      ).toMatchObject({ closedReason });
    }
    for (const state of ["open", "all", undefined]) {
      expect(() =>
        decodeGithubCatalogueReadRequest({
          ...base,
          ...(state === undefined ? {} : { state }),
          closedReason: "completed",
        }),
      ).toThrow();
    }
    expect(() =>
      decodeGithubCatalogueReadRequest({ ...base, state: "closed", closedReason: "duplicate" }),
    ).toThrow();
    expect(() =>
      decodeGithubCatalogueReadRequest({
        ...base,
        state: "closed",
        reason: "completed",
      }),
    ).toThrow();
  });

  it("carries who an issue is assigned to, at most ten, and reads one from a host that sends none", () => {
    const read = (facts: object) =>
      decodeGithubCatalogueReadResponse({
        kind: "issue",
        issue: {
          number: 1,
          title: "Crash on save",
          state: "open",
          author: "octocat",
          createdAt: "2026-08-01T12:00:00Z",
          updatedAt: "2026-08-11T12:00:00Z",
          url: "https://github.com/octant/octant/issues/1",
          labels: [],
          body: "",
          bodyTruncated: false,
          comments: [],
          ...facts,
        },
        freshness: { status: "fresh" },
      });
    expect(read({ assignees: ["octocat"] })).toMatchObject({ issue: { assignees: ["octocat"] } });
    expect(read({})).not.toHaveProperty("issue.assignees");
    expect(() => read({ assignees: Array.from({ length: 11 }, () => "octocat") })).toThrow();
  });

  it("accepts a connected gh profile ref on repository catalogue reads and annotates rows", () => {
    expect(
      decodeGithubCatalogueReadRequest({
        kind: "repositories",
        pageSize: 30,
        profile: { host: "ghe.acme.internal", login: "alice_corp" },
      }),
    ).toMatchObject({ profile: { host: "ghe.acme.internal", login: "alice_corp" } });
    expect(
      decodeGithubCatalogueReadResponse({
        kind: "repository",
        row: { ...repositoryRow, host: "ghe.acme.internal", accountLogin: "alice_corp" },
        freshness: { status: "fresh" },
      }),
    ).toMatchObject({ row: { host: "ghe.acme.internal", accountLogin: "alice_corp" } });
  });
});
