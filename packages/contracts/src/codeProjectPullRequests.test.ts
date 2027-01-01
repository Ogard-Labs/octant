import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { ForgeAccount, ForgeAccounts } from "./index";
import {
  CheckoutProjectPullRequestLinkedThread,
  decodeCodeProjectPullRequestActionCommand,
  decodeCodeProjectPullRequestActionContext,
  decodeCodeProjectPullRequestActionContextQuery,
  decodeCodeProjectPullRequestActionOutcome,
  decodeCodeProjectPullRequestStackMergeCommand,
  decodeCodeProjectPullRequestStackMergeOutcome,
  decodeCodeProjectPullRequestDetailQuery,
  decodeCodeProjectPullRequestDetailRefreshCommand,
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestMergeCommand,
  decodeCodeProjectPullRequestMergeOutcome,
  decodeCodeProjectPullRequestMergeRecorded,
  decodeCodeProjectPullRequestMergeRecordedV2,
  decodeCodeProjectPullRequestQuery,
  decodeCodeProjectPullRequestRefreshCommand,
  decodeCodeProjectPullRequestView,
  decodeCheckoutProjectPullRequestImplementationThreadCommand,
  decodeCheckoutProjectPullRequestImplementationThreadOutcome,
} from "./codeProjectPullRequests";

const projectId = "10000000-0000-4000-8000-000000000001";
const threadId = "20000000-0000-4000-8000-000000000001";
const generatedAt = "2026-08-22T08:00:00.000Z";

const connectedView = {
  version: 1,
  query: { version: 1 },
  projects: [
    {
      kind: "connected",
      projectId,
      projectName: "Octant",
      repositoryOwner: "octant",
      repositoryName: "octant",
    },
    {
      kind: "unconnected",
      projectId: "10000000-0000-4000-8000-000000000002",
      projectName: "Local notes",
    },
  ],
  rows: [
    {
      projectId,
      projectName: "Octant",
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
      title: "List active pull requests",
      draft: false,
      state: "open",
      mergeability: "mergeable",
      author: "octocat",
      baseBranch: "development",
      headBranch: "feature/manual-refresh",
      updatedAt: "2026-08-22T07:00:00.000Z",
      checks: "passing",
      review: "approved",
      linkedThreads: [{ threadId, title: "Manual refresh" }],
    },
  ],
  repositoriesTruncated: false,
  pullRequestsTruncated: false,
  freshness: {
    status: "fresh",
    lastSuccessfulRefreshAt: generatedAt,
  },
  projectFreshness: [
    {
      projectId,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
    },
    {
      projectId: "10000000-0000-4000-8000-000000000002",
      freshness: { status: "empty" },
    },
  ],
  generatedAt,
};

describe("Checkout Project pull-request contracts", () => {
  it("decodes linked threads with and without the checkout the person opened from", () => {
    const decode = Schema.decodeUnknownSync(CheckoutProjectPullRequestLinkedThread);
    const thread = { threadId, title: "Refresh" };
    const openedByPerson = { checkoutId: "30000000-0000-4000-8000-000000000001" };
    expect(decode(thread)).toEqual(thread);
    expect(decode({ ...thread, openedByPerson })).toEqual({ ...thread, openedByPerson });
    expect(() => decode({ ...thread, openedByPerson: { checkoutId: "" } })).toThrow();
  });

  it("accepts a cached query that cannot secretly refresh GitHub", () => {
    expect(decodeCodeProjectPullRequestQuery({ version: 1 })).toEqual({ version: 1 });
    expect(() => decodeCodeProjectPullRequestQuery({ version: 1, refresh: true })).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestQuery({
        version: 1,
        owner: "octant",
        name: "octant",
      }),
    ).toThrow();
    expect(() => decodeCodeProjectPullRequestQuery({ version: 1, windowId: "win" })).toThrow();
  });

  it("accepts an explicit refresh-all or per-Project refresh and refuses renderer-authored repository identity", () => {
    expect(decodeCodeProjectPullRequestRefreshCommand({ kind: "refresh-all" })).toEqual({
      kind: "refresh-all",
    });
    expect(
      decodeCodeProjectPullRequestRefreshCommand({ kind: "refresh-project", projectId }),
    ).toEqual({ kind: "refresh-project", projectId });
    expect(() =>
      decodeCodeProjectPullRequestRefreshCommand({
        kind: "refresh-all",
        owner: "octant",
        name: "octant",
      }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestRefreshCommand({
        kind: "refresh-project",
        projectId,
        credentials: "secret",
      }),
    ).toThrow();
  });

  it("says when a refresh comes from a list a person opened, and only for every Project at once", () => {
    for (const command of [
      { kind: "refresh-all", occasion: "opened" },
      { kind: "refresh-all", forges: ["gitlab"], occasion: "opened" },
    ]) {
      expect(decodeCodeProjectPullRequestRefreshCommand(command)).toEqual(command);
    }
    for (const command of [
      { kind: "refresh-all", occasion: "timer" },
      { kind: "refresh-project", projectId, occasion: "opened" },
    ]) {
      expect(() => decodeCodeProjectPullRequestRefreshCommand(command)).toThrow();
    }
  });

  it("decodes a Project-scoped snapshot with connection, row facts, freshness, and truncation labels", () => {
    expect(decodeCodeProjectPullRequestView(connectedView)).toMatchObject({
      version: 1,
      projects: [{ kind: "connected" }, { kind: "unconnected" }],
      rows: [
        {
          number: 12,
          draft: false,
          state: "open",
          mergeability: "mergeable",
          checks: "passing",
          review: "approved",
          linkedThreads: [{ threadId }],
        },
      ],
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: { status: "fresh" },
      projectFreshness: [
        { projectId, freshness: { status: "fresh" } },
        {
          projectId: "10000000-0000-4000-8000-000000000002",
          freshness: { status: "empty" },
        },
      ],
    });
  });

  it("keeps who was asked to review when the list recorded it, and still reads a row that did not", () => {
    const withRequest = {
      ...connectedView,
      rows: [{ ...connectedView.rows[0], reviewRequestedFrom: ["reviewer"] }],
    };
    expect(decodeCodeProjectPullRequestView(withRequest).rows[0]?.reviewRequestedFrom).toEqual([
      "reviewer",
    ]);
    expect(decodeCodeProjectPullRequestView(connectedView).rows[0]?.reviewRequestedFrom).toBe(
      undefined,
    );
    expect(() =>
      decodeCodeProjectPullRequestView({
        ...connectedView,
        rows: [{ ...connectedView.rows[0], reviewRequestedFrom: ["ada", "Ada"] }],
      }),
    ).toThrow();
  });

  it("keeps failing checks the list recorded, and still reads a row that did not", () => {
    const withFailure = {
      ...connectedView,
      rows: [
        {
          ...connectedView.rows[0],
          failingChecks: [
            {
              name: "web tests",
              completedAt: "2026-08-22T07:40:00.000Z",
            },
          ],
        },
      ],
    };
    expect(decodeCodeProjectPullRequestView(withFailure).rows[0]?.failingChecks).toEqual([
      {
        name: "web tests",
        completedAt: "2026-08-22T07:40:00.000Z",
      },
    ]);
    expect(decodeCodeProjectPullRequestView(connectedView).rows[0]?.failingChecks).toBe(undefined);
    expect(() =>
      decodeCodeProjectPullRequestView({
        ...connectedView,
        rows: [
          {
            ...connectedView.rows[0],
            failingChecks: Array.from({ length: 9 }, () => ({ name: "web tests" })),
          },
        ],
      }),
    ).toThrow();
  });

  it("keeps line counts, check counts and merging the host recorded, and still reads a row that has none", () => {
    const withFacts = {
      ...connectedView,
      rows: [
        {
          ...connectedView.rows[0],
          additions: 2173,
          deletions: 296,
          checkCounts: { passed: 19, total: 26 },
          merging: "queued",
        },
      ],
    };
    expect(decodeCodeProjectPullRequestView(withFacts).rows[0]).toMatchObject({
      additions: 2173,
      deletions: 296,
      checkCounts: { passed: 19, total: 26 },
      merging: "queued",
    });
    const older = decodeCodeProjectPullRequestView(connectedView).rows[0];
    expect(older?.additions).toBe(undefined);
    expect(older?.checkCounts).toBe(undefined);
    expect(older?.merging).toBe(undefined);
    for (const bad of [
      { additions: -1 },
      { deletions: 1.5 },
      { checkCounts: { passed: 3, total: 2 } },
      { checkCounts: { passed: 0, total: 0 } },
      { merging: "merged" },
    ]) {
      expect(() =>
        decodeCodeProjectPullRequestView({
          ...connectedView,
          rows: [{ ...connectedView.rows[0], ...bad }],
        }),
      ).toThrow();
    }
  });

  it("keeps per-check runs with HTTPS details links on project rows and refuses unsafe URLs", () => {
    const withRuns = {
      ...connectedView,
      rows: [
        {
          ...connectedView.rows[0],
          checkRuns: [
            {
              name: "unit tests",
              state: "failure",
              detailsUrl: "https://github.com/octant/octant/actions/runs/1/job/2",
            },
            { name: "lint", state: "success" },
          ],
        },
      ],
    };
    expect(decodeCodeProjectPullRequestView(withRuns).rows[0]?.checkRuns).toEqual([
      {
        name: "unit tests",
        state: "failure",
        detailsUrl: "https://github.com/octant/octant/actions/runs/1/job/2",
      },
      { name: "lint", state: "success" },
    ]);
    expect(decodeCodeProjectPullRequestView(connectedView).rows[0]?.checkRuns).toBeUndefined();
    expect(() =>
      decodeCodeProjectPullRequestView({
        ...connectedView,
        rows: [
          {
            ...connectedView.rows[0],
            checkRuns: [{ name: "unit tests", state: "failure", detailsUrl: "javascript:void(0)" }],
          },
        ],
      }),
    ).toThrow();
  });

  it("labels each Project's background refresh state and refuses duplicate entries", () => {
    expect(
      decodeCodeProjectPullRequestView({
        ...connectedView,
        backgroundRefresh: [
          { projectId, state: "scheduled", nextObservationAt: "2026-08-22T08:02:00.000Z" },
          {
            projectId: "10000000-0000-4000-8000-000000000002",
            state: "unavailable",
          },
        ],
      }),
    ).toMatchObject({
      backgroundRefresh: [
        { projectId, state: "scheduled" },
        { projectId: "10000000-0000-4000-8000-000000000002", state: "unavailable" },
      ],
    });
    expect(() =>
      decodeCodeProjectPullRequestView({
        ...connectedView,
        backgroundRefresh: [
          { projectId, state: "scheduled" },
          { projectId, state: "backing-off" },
        ],
      }),
    ).toThrow();
  });

  it("labels a stale retained snapshot with reason, last success, and retry time", () => {
    expect(
      decodeCodeProjectPullRequestView({
        ...connectedView,
        freshness: {
          status: "stale",
          staleReason: "rate-limited",
          lastSuccessfulRefreshAt: generatedAt,
          retryAfter: "2026-08-22T08:05:00.000Z",
        },
      }),
    ).toMatchObject({
      freshness: {
        status: "stale",
        staleReason: "rate-limited",
        lastSuccessfulRefreshAt: generatedAt,
        retryAfter: "2026-08-22T08:05:00.000Z",
      },
    });
    for (const staleReason of ["timeout", "malformed", "disconnected", "refresh-failed"] as const) {
      expect(
        decodeCodeProjectPullRequestView({
          ...connectedView,
          freshness: { status: "stale", staleReason, lastSuccessfulRefreshAt: generatedAt },
        }),
      ).toMatchObject({ freshness: { status: "stale", staleReason } });
    }
  });
});

it("pairs forge logins with their hosts without admitting credentials or settings", () => {
  const accounts = [
    { forge: "github", host: "github.com", login: "alice_corp" },
    { forge: "gitlab", host: "code.example:8443", login: "alice.dev" },
  ];
  const decode = Schema.decodeUnknownSync(ForgeAccounts, { onExcessProperty: "error" });
  expect(decode(accounts)).toEqual(accounts);
  expect(decode([])).toEqual([]);
  for (const change of [
    { forge: "unknown" },
    { host: "https://code.example" },
    { login: "glpat-abcdefghijklmnopqrst" },
    { login: "ghp_abcdefghijklmnopqrst" },
    { login: "" },
    { token: "secret" },
    { scopes: ["api"] },
  ]) {
    const row = { ...accounts[1], ...change };
    expect(() => decode([row])).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(ForgeAccount, { onExcessProperty: "error" })(row),
    ).toThrow();
  }
  expect(() => decode(Array(97).fill(accounts[0]))).toThrow();
});

describe("GitLab repositories in the Pull requests views", () => {
  const gitlabConnection = {
    kind: "connected",
    projectId,
    projectName: "Platform",
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app.web",
    host: "code.acme.io",
  } as const;
  const gitlabRow = {
    ...connectedView.rows[0],
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app.web",
  };
  const detailQuery = {
    projectId,
    repositoryOwner: "acme/platform",
    repositoryName: "app.web",
    number: 12,
  };

  it("a GitHub row still refuses a dotted or nested owner", () => {
    for (const repositoryOwner of ["acme.io", "acme/platform"]) {
      expect(() =>
        decodeCodeProjectPullRequestView({
          ...connectedView,
          rows: [{ ...connectedView.rows[0], repositoryOwner }],
        }),
      ).toThrow();
      expect(() =>
        decodeCodeProjectPullRequestView({
          ...connectedView,
          projects: [{ ...connectedView.projects[0], repositoryOwner }],
        }),
      ).toThrow();
      expect(() =>
        decodeCodeProjectPullRequestDetailQuery({ ...detailQuery, repositoryOwner }),
      ).toThrow();
    }
  });

  it("a GitLab row admits a nested namespace", () => {
    const view = decodeCodeProjectPullRequestView({
      ...connectedView,
      query: { version: 1, forges: ["gitlab"] },
      projects: [gitlabConnection],
      rows: [gitlabRow],
    });
    expect(view.projects[0]).toEqual(gitlabConnection);
    expect(view.rows[0]).toMatchObject({
      forge: "gitlab",
      repositoryOwner: "acme/platform",
      repositoryName: "app.web",
    });
    expect(view.query).toEqual({ version: 1, forges: ["gitlab"] });
    const gitlabDetailQuery = { ...detailQuery, forge: "gitlab" } as const;
    expect(decodeCodeProjectPullRequestDetailQuery(gitlabDetailQuery)).toEqual(gitlabDetailQuery);
    expect(decodeCodeProjectPullRequestDetailRefreshCommand(gitlabDetailQuery)).toEqual(
      gitlabDetailQuery,
    );
  });

  it("a GitLab repository must still be a valid path on a valid address", () => {
    for (const bad of [
      { repositoryOwner: "acme/../platform" },
      { repositoryOwner: "" },
      { repositoryName: "a/b" },
      { repositoryName: ".." },
      { host: "203.0.113.4" },
      { host: undefined },
      { forge: "bitbucket" },
    ]) {
      expect(() =>
        decodeCodeProjectPullRequestView({
          ...connectedView,
          projects: [{ ...gitlabConnection, ...bad }],
          rows: [],
        }),
      ).toThrow();
    }
    expect(() =>
      decodeCodeProjectPullRequestView({
        ...connectedView,
        rows: [{ ...gitlabRow, repositoryOwner: "acme/../platform" }],
      }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestDetailQuery({
        ...detailQuery,
        forge: "gitlab",
        repositoryOwner: "acme//platform",
      }),
    ).toThrow();
  });

  it("an older client's list query and refresh command decode as before", () => {
    expect(decodeCodeProjectPullRequestQuery({ version: 1 })).toEqual({ version: 1 });
    expect(decodeCodeProjectPullRequestRefreshCommand({ kind: "refresh-all" })).toEqual({
      kind: "refresh-all",
    });
    expect(decodeCodeProjectPullRequestQuery({ version: 1, threadId, forges: ["gitlab"] })).toEqual(
      { version: 1, threadId, forges: ["gitlab"] },
    );
    for (const forges of [["gitlab", "gitlab"], ["github"], "gitlab"]) {
      expect(() => decodeCodeProjectPullRequestQuery({ version: 1, forges })).toThrow();
    }
  });

  it("a refresh command without forges still decodes", () => {
    expect(decodeCodeProjectPullRequestRefreshCommand({ kind: "refresh-all" })).toEqual({
      kind: "refresh-all",
    });
    expect(
      decodeCodeProjectPullRequestRefreshCommand({ kind: "refresh-project", projectId }),
    ).toEqual({ kind: "refresh-project", projectId });
    expect(
      decodeCodeProjectPullRequestRefreshCommand({ kind: "refresh-all", forges: ["gitlab"] }),
    ).toEqual({ kind: "refresh-all", forges: ["gitlab"] });
    expect(
      decodeCodeProjectPullRequestRefreshCommand({
        kind: "refresh-project",
        projectId,
        forges: ["gitlab"],
      }),
    ).toEqual({ kind: "refresh-project", projectId, forges: ["gitlab"] });
    expect(() =>
      decodeCodeProjectPullRequestRefreshCommand({ kind: "refresh-all", forges: ["github"] }),
    ).toThrow();
  });

  it("a GitHub view decodes byte for byte as before", () => {
    expect(JSON.stringify(decodeCodeProjectPullRequestView(connectedView))).toBe(
      JSON.stringify(connectedView),
    );
  });

  it("an unconnected Project can say GitLab is signed out on its address", () => {
    const signedOut = {
      kind: "unconnected",
      projectId: "10000000-0000-4000-8000-000000000002",
      projectName: "Platform",
      signedOut: { forge: "gitlab", host: "code.acme.io" },
    } as const;
    expect(
      decodeCodeProjectPullRequestView({
        ...connectedView,
        projects: [connectedView.projects[0], signedOut],
      }).projects[1],
    ).toEqual(signedOut);
    for (const bad of [
      { forge: "github", host: "code.acme.io" },
      { forge: "gitlab", host: "https://code.acme.io" },
      { forge: "gitlab" },
    ]) {
      expect(() =>
        decodeCodeProjectPullRequestView({
          ...connectedView,
          projects: [connectedView.projects[0], { ...signedOut, signedOut: bad }],
        }),
      ).toThrow();
    }
  });

  it("an observed detail may carry its review decision", () => {
    const detail = {
      state: "observed",
      freshness: "fresh",
      ambiguous: false,
      staleSections: [],
      number: 12,
      url: "https://code.acme.io/acme/platform/app.web/-/merge_requests/12",
      title: "Read merge requests",
      pullRequestState: "open",
      baseRepository: "acme/platform/app.web",
      baseBranch: "main",
      headRepository: "acme/platform/app.web",
      headBranch: "feature/reads",
      headSha: "a".repeat(40),
      author: "ada",
      matchesDeliveryBranch: false,
      description: "",
      diff: "",
      diffTruncated: false,
      commits: [],
      files: [],
      checks: [],
      reviews: [],
      comments: [],
    } as const;
    const view = {
      version: 1,
      query: { ...detailQuery, forge: "gitlab" },
      detail: { ...detail, reviewDecision: "changes-requested" },
      freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
      linkedThreads: [],
      generatedAt,
    };
    expect(decodeCodeProjectPullRequestDetailView(view).detail).toMatchObject({
      reviewDecision: "changes-requested",
    });
    expect(() =>
      decodeCodeProjectPullRequestDetailView({
        ...view,
        detail: { ...detail, reviewDecision: "unknown" },
      }),
    ).toThrow();
  });
});

describe("Checkout Project pull-request detail contracts", () => {
  const detailQuery = {
    projectId,
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 12,
  };
  const observedDetail = {
    state: "observed",
    freshness: "fresh",
    ambiguous: false,
    staleSections: [],
    number: 12,
    url: "https://github.com/octant/octant/pull/12",
    title: "List active pull requests",
    pullRequestState: "open",
    baseRepository: "octant/octant",
    baseBranch: "development",
    headRepository: "octant",
    headBranch: "feature/manual-refresh",
    headSha: "a".repeat(40),
    author: "octocat",
    matchesDeliveryBranch: false,
    description: "Verified implementation.",
    diff: "diff --git a/x b/x\n",
    diffTruncated: false,
    commits: [{ oid: "a".repeat(40), messageHeadline: "feat: refresh", author: "octocat" }],
    files: [{ path: "apps/server/src/x.ts", additions: 5, deletions: 1 }],
    checks: [{ name: "web tests", state: "success" }],
    reviews: [{ author: "reviewer", state: "approved", body: "LGTM" }],
    comments: [{ author: "octocat", body: "Ready." }],
  } as const;

  it("accepts a cached detail query that cannot secretly refresh GitHub", () => {
    expect(decodeCodeProjectPullRequestDetailQuery(detailQuery)).toEqual(detailQuery);
    expect(() =>
      decodeCodeProjectPullRequestDetailQuery({ ...detailQuery, refresh: true }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestDetailQuery({ ...detailQuery, windowId: "win" }),
    ).toThrow();
  });

  it("accepts an explicit detail refresh and refuses renderer-authored repository identity", () => {
    expect(decodeCodeProjectPullRequestDetailRefreshCommand(detailQuery)).toEqual(detailQuery);
    expect(() =>
      decodeCodeProjectPullRequestDetailRefreshCommand({
        ...detailQuery,
        owner: "octant",
        credentials: "secret",
      }),
    ).toThrow();
  });

  it("models explicit merge methods and approval outcomes without accepting forged identity", () => {
    const command = { ...detailQuery, method: "squash" as const, headSha: "a".repeat(40) };
    expect(decodeCodeProjectPullRequestMergeCommand(command)).toEqual(command);
    expect(() =>
      decodeCodeProjectPullRequestMergeCommand({ ...command, credentials: "secret" }),
    ).toThrow();
    expect(
      decodeCodeProjectPullRequestMergeOutcome({
        status: "merged",
        number: 12,
        method: "squash",
        mergedAt: generatedAt,
      }),
    ).toMatchObject({ status: "merged", method: "squash" });
    expect(
      decodeCodeProjectPullRequestMergeOutcome({ status: "refused", reason: "not-mergeable" }),
    ).toEqual({ status: "refused", reason: "not-mergeable" });
  });

  it("records a merge attempt with its approved head and refuses a record that carries a credential", () => {
    const record = {
      projectId: detailQuery.projectId,
      repositoryOwner: detailQuery.repositoryOwner,
      repositoryName: detailQuery.repositoryName,
      number: detailQuery.number,
      method: "squash" as const,
      headSha: "a".repeat(40),
      result: { status: "refused" as const, reason: "stale" as const },
    };
    expect(decodeCodeProjectPullRequestMergeRecorded(record)).toEqual(record);
    expect(() =>
      decodeCodeProjectPullRequestMergeRecorded({ ...record, token: "ghp_secret" }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestMergeRecorded({
        ...record,
        result: { status: "merged", token: "ghp_secret" },
      }),
    ).toThrow();
  });

  it("decodes an observed detail with inline description and diff plus linked threads", () => {
    expect(
      decodeCodeProjectPullRequestDetailView({
        version: 1,
        query: detailQuery,
        detail: observedDetail,
        freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
        linkedThreads: [{ threadId, title: "Manual refresh" }],
        generatedAt,
      }),
    ).toMatchObject({
      detail: { state: "observed", matchesDeliveryBranch: false, diffTruncated: false },
      linkedThreads: [{ threadId }],
    });
  });

  it("refuses credential-bearing pull-request URLs and labels empty or unavailable detail", () => {
    expect(
      decodeCodeProjectPullRequestDetailView({
        version: 1,
        query: detailQuery,
        detail: { state: "empty" },
        freshness: { status: "empty" },
        linkedThreads: [],
        generatedAt,
      }),
    ).toMatchObject({ detail: { state: "empty" } });
    expect(
      decodeCodeProjectPullRequestDetailView({
        version: 1,
        query: detailQuery,
        detail: { state: "unavailable" },
        freshness: {
          status: "stale",
          staleReason: "refresh-failed",
          lastSuccessfulRefreshAt: generatedAt,
        },
        linkedThreads: [],
        generatedAt,
      }),
    ).toMatchObject({ detail: { state: "unavailable" } });
    expect(() =>
      decodeCodeProjectPullRequestDetailView({
        version: 1,
        query: detailQuery,
        detail: {
          ...observedDetail,
          url: "https://secret:token@github.com/octant/octant/pull/12",
        },
        freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
        linkedThreads: [],
        generatedAt,
      }),
    ).toThrow();
  });
});

describe("pull-request action contracts", () => {
  const target = {
    projectId,
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 12,
  };

  it("accepts the five actions and nothing else", () => {
    for (const command of [
      { kind: "labels", ...target, add: ["bug"], remove: [] },
      { kind: "comment", ...target, body: "Thanks." },
      { kind: "reply", ...target, reviewThreadId: "PRRT_kwDO1", body: "Fixed." },
      { kind: "close", ...target },
      { kind: "reopen", ...target },
    ]) {
      expect(decodeCodeProjectPullRequestActionCommand(command)).toMatchObject({
        kind: command.kind,
      });
    }
    for (const command of [
      { kind: "approve", ...target },
      { kind: "request-changes", ...target, body: "No." },
      { kind: "close", ...target, deleteBranch: true },
      { kind: "labels", ...target, add: [], remove: [] },
      { kind: "labels", ...target, add: ["a,b"], remove: [] },
      { kind: "labels", ...target, add: Array.from({ length: 21 }, (_, i) => `l${i}`), remove: [] },
      { kind: "comment", ...target, body: "" },
      { kind: "reply", ...target, reviewThreadId: "has spaces", body: "x" },
    ]) {
      expect(() => decodeCodeProjectPullRequestActionCommand(command)).toThrow();
    }
  });

  it("an action command without forge decodes as GitHub and refuses a nested owner", () => {
    expect(decodeCodeProjectPullRequestActionCommand({ kind: "close", ...target })).toEqual({
      kind: "close",
      ...target,
    });
    for (const repositoryOwner of ["acme/platform", "acme.io"]) {
      expect(() =>
        decodeCodeProjectPullRequestActionCommand({ kind: "close", ...target, repositoryOwner }),
      ).toThrow();
      expect(() =>
        decodeCodeProjectPullRequestActionContextQuery({ ...target, repositoryOwner }),
      ).toThrow();
    }
    expect(decodeCodeProjectPullRequestActionContextQuery(target)).toEqual(target);
  });

  it("an action command and its context query may name a GitLab repository by its nested path", () => {
    const gitlabTarget = {
      ...target,
      forge: "gitlab",
      repositoryOwner: "acme/platform",
      repositoryName: "app.web",
    } as const;
    for (const command of [
      { kind: "comment", ...gitlabTarget, body: "Thanks." },
      { kind: "reply", ...gitlabTarget, reviewThreadId: "a".repeat(40), body: "Fixed." },
      {
        kind: "review-comment",
        ...gitlabTarget,
        headSha: "a".repeat(40),
        comments: [{ path: "src/app.ts", side: "RIGHT", line: 3, body: "Clarify." }],
      },
      { kind: "close", ...gitlabTarget },
    ]) {
      expect(decodeCodeProjectPullRequestActionCommand(command)).toEqual(command);
    }
    expect(decodeCodeProjectPullRequestActionContextQuery(gitlabTarget)).toEqual(gitlabTarget);
    for (const bad of [
      { repositoryOwner: "acme/../platform" },
      { repositoryOwner: "acme//platform" },
      { repositoryName: "a/b" },
      { forge: "github" },
      { forge: "bitbucket" },
    ]) {
      expect(() =>
        decodeCodeProjectPullRequestActionCommand({ kind: "close", ...gitlabTarget, ...bad }),
      ).toThrow();
      expect(() =>
        decodeCodeProjectPullRequestActionContextQuery({ ...gitlabTarget, ...bad }),
      ).toThrow();
    }
  });

  it("a work-thread command still names only a GitHub repository", () => {
    expect(() =>
      decodeCheckoutProjectPullRequestImplementationThreadCommand({
        ...target,
        forge: "gitlab",
        repositoryOwner: "acme/platform",
      }),
    ).toThrow();
  });

  it("answers done, a named refusal, or unavailable", () => {
    for (const outcome of [
      { status: "done" },
      { status: "refused", reason: "label-not-found" },
      { status: "refused", reason: "merged" },
      { status: "unavailable", reason: "unauthenticated" },
    ]) {
      expect(decodeCodeProjectPullRequestActionOutcome(outcome)).toEqual(outcome);
    }
    expect(() =>
      decodeCodeProjectPullRequestActionOutcome({ status: "refused", reason: "because" }),
    ).toThrow();
  });

  it("takes a stack of one to ten confirmed heads, and a merge command may carry its confirmation", () => {
    const item = (number: number) => ({ number, headSha: "a".repeat(40) });
    const stack = {
      projectId,
      repositoryOwner: "octant",
      repositoryName: "octant",
      method: "squash",
      confirmed: true,
      items: [item(1), item(2)],
    };
    expect(decodeCodeProjectPullRequestStackMergeCommand(stack).items).toHaveLength(2);
    for (const bad of [
      { ...stack, items: [] },
      { ...stack, items: Array.from({ length: 11 }, (_, i) => item(i + 1)) },
      { ...stack, confirmed: false },
      { ...stack, confirmed: undefined },
    ]) {
      expect(() => decodeCodeProjectPullRequestStackMergeCommand(bad)).toThrow();
    }
    expect(
      decodeCodeProjectPullRequestMergeCommand({
        ...target,
        method: "merge",
        headSha: "a".repeat(40),
        confirmed: true,
      }),
    ).toMatchObject({ confirmed: true });
    expect(() =>
      decodeCodeProjectPullRequestMergeCommand({
        ...target,
        method: "merge",
        headSha: "a".repeat(40),
        confirmed: false,
      }),
    ).toThrow();
  });

  it("answers a stack merge as merged, refused whole, or stopped with what landed", () => {
    for (const outcome of [
      { status: "merged", merged: [1, 2] },
      { status: "refused", reason: "not-a-chain" },
      { status: "refused", reason: "base-changed" },
      {
        status: "stopped",
        merged: [1],
        stoppedAt: 2,
        outcome: { status: "refused", reason: "checks-not-passing" },
      },
      {
        status: "stopped",
        merged: [1],
        stoppedAt: 2,
        retargetedTo: "main",
        outcome: { status: "not-landed" },
      },
    ]) {
      expect(decodeCodeProjectPullRequestStackMergeOutcome(outcome)).toEqual(outcome);
    }
  });

  it("validates inline review line comments, reviewer requests, optimistic edits, reactions, and work-thread commands", () => {
    const headSha = "a".repeat(40);
    const bodySha = "b".repeat(64);
    const lineComment = { path: "src/app.ts", side: "RIGHT" as const, line: 12, body: "Clarify." };

    for (const valid of [
      { kind: "review-comment", ...target, headSha, comments: [lineComment] },
      { kind: "approve", ...target, headSha, comments: [lineComment] },
      { kind: "request-changes", ...target, headSha, comments: [lineComment] },
      { kind: "request-reviewers", ...target, add: ["octocat"], remove: [] },
      { kind: "edit", ...target, title: "Updated title" },
      { kind: "edit", ...target, body: "- [x] Done", expectedBodySha256: bodySha },
      { kind: "edit", ...target, body: "", expectedUpdatedAt: generatedAt },
      { kind: "react", ...target, subjectId: "PR_kwDO12", content: "THUMBS_UP" },
      { kind: "react", ...target, subjectId: "IC_kwDO12", content: "ROCKET", remove: true },
    ]) {
      expect(decodeCodeProjectPullRequestActionCommand(valid)).toEqual(valid);
    }

    for (const invalid of [
      { kind: "review-comment", ...target, headSha, comments: [] },
      {
        kind: "review-comment",
        ...target,
        headSha,
        comments: [{ path: "../escape.ts", side: "RIGHT", line: 1, body: "x" }],
      },
      {
        kind: "review-comment",
        ...target,
        headSha,
        comments: [{ path: "/abs.ts", side: "RIGHT", line: 1, body: "x" }],
      },
      {
        kind: "review-comment",
        ...target,
        headSha,
        comments: [{ path: "src/a.ts", side: "BOTH", line: 1, body: "x" }],
      },
      {
        kind: "review-comment",
        ...target,
        headSha,
        comments: [{ path: "src/a.ts", side: "LEFT", line: 0, body: "x" }],
      },
      { kind: "request-changes", ...target, headSha },
      { kind: "request-reviewers", ...target, add: [], remove: [] },
      { kind: "request-reviewers", ...target, add: ["-bad"], remove: [] },
      { kind: "edit", ...target },
      // Body edits must include optimistic concurrency token.
      { kind: "edit", ...target, body: "clobber" },
      { kind: "edit", ...target, body: "bad hash", expectedBodySha256: "not-hex" },
      { kind: "react", ...target, subjectId: "PR_1", content: "INVALID" },
      { kind: "react", ...target, subjectId: "bad id!", content: "HEART" },
    ]) {
      expect(() => decodeCodeProjectPullRequestActionCommand(invalid)).toThrow();
    }

    expect(
      decodeCodeProjectPullRequestActionContext({
        status: "read",
        labels: ["mobile"],
        repositoryLabels: ["mobile"],
        reviewThreads: [],
        requestedReviewers: ["reviewer"],
        candidateReviewers: ["reviewer", "teammate"],
      }),
    ).toMatchObject({
      requestedReviewers: ["reviewer"],
      candidateReviewers: ["reviewer", "teammate"],
    });

    expect(decodeCheckoutProjectPullRequestImplementationThreadCommand(target)).toEqual(target);
    expect(
      decodeCheckoutProjectPullRequestImplementationThreadOutcome({
        status: "created",
        threadId: "60000000-0000-4000-8000-000000000001",
        projectId,
        title: "PR #12: Feature",
        branch: "pr/12/feature",
        crossRepository: true,
      }),
    ).toMatchObject({ status: "created", crossRepository: true });
  });
});

describe("GitLab merges in the pull-request contracts", () => {
  const github = {
    projectId,
    repositoryOwner: "octant",
    repositoryName: "octant",
  } as const;
  const gitlab = {
    projectId,
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app.web",
  } as const;
  const headSha = "a".repeat(40);

  it("a merge command without forge decodes as GitHub and refuses a nested owner", () => {
    const command = { ...github, number: 12, method: "squash", headSha } as const;
    expect(decodeCodeProjectPullRequestMergeCommand(command)).toEqual(command);
    const stack = {
      ...github,
      method: "merge",
      confirmed: true,
      items: [{ number: 12, headSha }],
    } as const;
    expect(decodeCodeProjectPullRequestStackMergeCommand(stack)).toEqual(stack);
    for (const repositoryOwner of ["acme/platform", "acme.io"]) {
      expect(() =>
        decodeCodeProjectPullRequestMergeCommand({ ...command, repositoryOwner }),
      ).toThrow();
      expect(() =>
        decodeCodeProjectPullRequestStackMergeCommand({ ...stack, repositoryOwner }),
      ).toThrow();
    }
  });

  it("a merge or stack merge command may name a GitLab merge request by its nested path", () => {
    const command = {
      ...gitlab,
      number: 12,
      method: "rebase",
      headSha,
      baseBranch: "main",
    } as const;
    expect(decodeCodeProjectPullRequestMergeCommand(command)).toEqual(command);
    const stack = {
      ...gitlab,
      method: "squash",
      confirmed: true,
      items: [
        { number: 12, headSha },
        { number: 13, headSha: "b".repeat(40) },
      ],
    } as const;
    expect(decodeCodeProjectPullRequestStackMergeCommand(stack)).toEqual(stack);
    for (const bad of [
      { repositoryOwner: "acme/../platform" },
      { repositoryName: "a/b" },
      { forge: "github" },
      { forge: "bitbucket" },
    ]) {
      expect(() => decodeCodeProjectPullRequestMergeCommand({ ...command, ...bad })).toThrow();
      expect(() => decodeCodeProjectPullRequestStackMergeCommand({ ...stack, ...bad })).toThrow();
    }
  });

  it("a merge a merge train holds answers queued with its number", () => {
    expect(decodeCodeProjectPullRequestMergeOutcome({ status: "queued", number: 12 })).toEqual({
      status: "queued",
      number: 12,
    });
    expect(() =>
      decodeCodeProjectPullRequestMergeOutcome({ status: "queued", number: 12, position: 3 }),
    ).toThrow();
  });

  it("the first version of the merge record refuses the fields only GitLab writes", () => {
    const record = {
      ...github,
      number: 12,
      method: "squash",
      headSha,
      result: { status: "merged" },
    } as const;
    expect(decodeCodeProjectPullRequestMergeRecorded(record)).toEqual(record);
    for (const extra of [
      { allowedBy: "person" },
      { rebasedHeadSha: "b".repeat(40) },
      { caller: "agent" },
      { result: { status: "queued" } },
    ]) {
      expect(() => decodeCodeProjectPullRequestMergeRecorded({ ...record, ...extra })).toThrow();
    }
  });

  it("the second version of the merge record says who allowed a GitLab merge and the head Octant rebased", () => {
    const record = {
      projectId,
      repository: { forge: "gitlab", host: "code.acme.io", path: "acme/platform/app.web" },
      number: 12,
      method: "merge",
      headSha,
      caller: "agent",
      allowedBy: "agents-may-merge",
      rebasedHeadSha: "b".repeat(40),
      result: { status: "refused", reason: "stale" },
    } as const;
    expect(decodeCodeProjectPullRequestMergeRecordedV2(record)).toEqual(record);
    expect(
      decodeCodeProjectPullRequestMergeRecordedV2({
        ...record,
        caller: undefined,
        allowedBy: "person",
        rebasedHeadSha: undefined,
        result: { status: "queued" },
      }),
    ).toMatchObject({ allowedBy: "person", result: { status: "queued" } });
    // A `@2` record written before these fields existed still decodes.
    const { caller: _caller, allowedBy: _allowedBy, rebasedHeadSha: _rebased, ...plain } = record;
    expect(decodeCodeProjectPullRequestMergeRecordedV2(plain)).toEqual(plain);
    for (const bad of [
      { allowedBy: "full-access" },
      { caller: "routine" },
      { rebasedHeadSha: "" },
      { result: { status: "queued", position: 1 } },
    ]) {
      expect(() => decodeCodeProjectPullRequestMergeRecordedV2({ ...record, ...bad })).toThrow();
    }
  });

  it("a GitLab detail may carry the merge methods its project allows and what the viewer may do", () => {
    const view = {
      version: 1,
      query: { ...gitlab, number: 12 },
      detail: {
        state: "observed",
        freshness: "fresh",
        ambiguous: false,
        staleSections: [],
        number: 12,
        url: "https://code.acme.io/acme/platform/app.web/-/merge_requests/12",
        title: "Merge trains",
        pullRequestState: "open",
        baseRepository: "acme/platform/app.web",
        baseBranch: "main",
        headRepository: "acme/platform/app.web",
        headBranch: "feature/trains",
        headSha,
        author: "ada",
        matchesDeliveryBranch: false,
        description: "",
        diff: "",
        diffTruncated: false,
        commits: [],
        files: [],
        checks: [],
        reviews: [],
        comments: [],
        mergeOptions: {
          methods: ["squash", "merge"],
          viewerMayMerge: false,
          viewerMayCancelAutoMerge: true,
          autoMerge: true,
          train: true,
        },
      },
      freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
      linkedThreads: [],
      generatedAt,
    } as const;
    expect(decodeCodeProjectPullRequestDetailView(view).detail).toMatchObject({
      mergeOptions: { methods: ["squash", "merge"], viewerMayMerge: false, train: true },
    });
    const rebase = { methods: ["squash"], train: false, rebaseNeeded: true };
    expect(
      decodeCodeProjectPullRequestDetailView({
        ...view,
        detail: { ...view.detail, mergeability: "unknown", mergeOptions: rebase },
      }).detail,
    ).toMatchObject({ mergeability: "unknown", mergeOptions: rebase });
    for (const mergeOptions of [
      { methods: ["merge"], rebaseNeeded: "true" },
      { methods: [] },
      { methods: ["squash", "squash"] },
      { methods: ["fast-forward"] },
      { methods: ["merge"], pushToHead: true },
    ]) {
      expect(() =>
        decodeCodeProjectPullRequestDetailView({
          ...view,
          detail: { ...view.detail, mergeOptions },
        }),
      ).toThrow();
    }
  });
});
