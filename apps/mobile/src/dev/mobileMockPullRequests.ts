import { decodeCodeProjectPullRequestView } from "@octant/contracts";
import type { SampleClock } from "./sampleClock";

/** The sample repositories' owner, and the person's own login, as invented names. */
const SAMPLE_OWNER = "acme";
const SAMPLE_LOGIN = "alex";
const SITE_PROJECT_ID = "20000000-0000-4000-8000-000000000003";
/** A thread on the computer that this phone's lists do not hold. */
const UNLISTED_THREAD_ID = "60000000-0000-4000-8000-0000000000ff";

const SAMPLE_DIFF = [
  "diff --git a/apps/mobile/src/pulls/PullRequestsScreen.tsx b/apps/mobile/src/pulls/PullRequestsScreen.tsx",
  "--- a/apps/mobile/src/pulls/PullRequestsScreen.tsx",
  "+++ b/apps/mobile/src/pulls/PullRequestsScreen.tsx",
  "@@ -1,4 +1,5 @@",
  " import { useState } from 'react';",
  "-const groupBy = 'status';",
  "+const groupBy = 'repository';",
  "+const staleKept = true;",
  " export function PullRequestsScreen() {}",
].join("\n");

interface MockPullRequestIds {
  readonly studioHostId: string;
  readonly travelHostId: string;
  readonly codeProjectId: string;
  readonly codeThreadId: string;
  readonly resumeThreadId: string;
  /** The review thread's delivery branch, which its pull request is opened from. */
  readonly reviewBranch: string;
}

interface MockReviewThread {
  readonly id: string;
  resolved: boolean;
  readonly outdated: boolean;
  readonly path: string;
  readonly author: string;
  readonly excerpt: string;
}

type MockRow = Record<string, unknown> & {
  readonly number: number;
  readonly projectId: string;
  readonly projectName: string;
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  readonly title: string;
  readonly baseBranch: string;
  readonly headBranch: string;
  readonly author: string;
  state: string;
  review: string;
  readonly linkedThreads: ReadonlyArray<{ readonly threadId: string; readonly title: string }>;
  babysit?:
    | { readonly threadId: string; readonly status: string; readonly checks?: "all" | "required" }
    | undefined;
  /** Merge when ready, apart from `merging`, which also says it sits in the queue. */
  autoMerge?: boolean;
  labels: string[];
  comments: Array<{ readonly author: string; readonly body: string; readonly createdAt?: string }>;
  reviews: Array<{
    readonly author: string;
    readonly state:
      | "approved"
      | "changes-requested"
      | "commented"
      | "dismissed"
      | "pending"
      | "unknown";
    readonly body: string;
  }>;
  reviewThreads: MockReviewThread[];
  description: string;
  headSha: string;
};

function base(input: {
  readonly projectId: string;
  readonly projectName: string;
  readonly repositoryName: string;
}) {
  return {
    projectId: input.projectId,
    projectName: input.projectName,
    repositoryOwner: SAMPLE_OWNER,
    repositoryName: input.repositoryName,
    author: SAMPLE_LOGIN,
    baseBranch: "main",
    draft: false,
    state: "open",
    mergeability: "mergeable",
    review: "none",
    linkedThreads: [],
    labels: [] as string[],
    comments: [] as Array<{ readonly author: string; readonly body: string }>,
    reviews: [] as Array<{
      readonly author: string;
      readonly state:
        | "approved"
        | "changes-requested"
        | "commented"
        | "dismissed"
        | "pending"
        | "unknown";
      readonly body: string;
    }>,
    reviewThreads: [] as MockReviewThread[],
    description: "",
    headSha: "a".repeat(40),
  };
}

/**
 * Sample pull requests across two computers, one in each state the phone's
 * list sorts by: a failing one a babysit is fixing, one ready to merge, a draft,
 * one in the merge queue, and one with conflicts and requested changes.
 */
function seedRows(hostId: string, ids: MockPullRequestIds, clock: SampleClock): MockRow[] {
  if (hostId === ids.studioHostId) {
    const octant = base({
      projectId: ids.codeProjectId,
      projectName: "Octant",
      repositoryName: "octant",
    });
    return [
      {
        ...octant,
        number: 812,
        title: "Polish the native mobile review loop",
        headBranch: ids.reviewBranch,
        createdAt: clock.ago(1_350),
        updatedAt: clock.ago(10),
        checks: "passing",
        checkCounts: { passed: 6, total: 6 },
        review: "approved",
        additions: 336,
        deletions: 14,
        linkedThreads: [{ threadId: ids.codeThreadId, title: "Polish the mobile review loop" }],
        labels: ["mobile"],
        description: [
          "Improves the mobile pull request review flow.",
          "",
          "- [x] Group by repository and status",
          "- [ ] Verify on physical device",
        ].join("\n"),
        reviews: [{ author: "reviewer", state: "approved", body: "Looks clean." }],
        comments: [{ author: "reviewer", body: "Ready once tests settle." }],
        reviewThreads: [
          {
            id: "PRRT_812_1",
            resolved: false,
            outdated: false,
            path: "apps/mobile/src/pulls/PullRequestsScreen.tsx",
            author: "reviewer",
            excerpt: "Keep stale rows visible when offline.",
          },
        ],
      },
      {
        ...octant,
        number: 815,
        title: "Speed up the sync worker",
        author: "teammate",
        headBranch: "feature/sync-worker",
        createdAt: clock.ago(150),
        updatedAt: clock.ago(25),
        checks: "failing",
        checkCounts: { passed: 4, total: 6 },
        failingChecks: [{ name: "integration (macOS)" }, { name: "typecheck" }],
        review: "pending",
        reviewRequestedFrom: [SAMPLE_LOGIN],
        babysit: { threadId: ids.resumeThreadId, status: "repair-check", checks: "required" },
        linkedThreads: [{ threadId: ids.resumeThreadId, title: "Speed up the sync worker" }],
        description: "Reduces worker queue latency.\n\n- [x] Batch reads\n- [ ] Fix macOS flake",
        headSha: "b".repeat(40),
      },
      {
        ...octant,
        number: 809,
        title: "Update the app's build tools",
        headBranch: "chore/build-tools",
        createdAt: clock.ago(2_850),
        updatedAt: clock.ago(1_010),
        draft: true,
        checks: "pending",
        checkCounts: { passed: 2, total: 6 },
        headSha: "c".repeat(40),
      },
    ];
  }
  if (hostId === ids.travelHostId) {
    const site = base({
      projectId: SITE_PROJECT_ID,
      projectName: "Octant site",
      repositoryName: "octant-site",
    });
    return [
      {
        ...site,
        number: 44,
        title: "Rewrite the pairing guide",
        headBranch: "docs/pairing-guide",
        createdAt: clock.ago(1_170),
        updatedAt: clock.ago(40),
        checks: "passing",
        checkCounts: { passed: 3, total: 3 },
        review: "approved",
        merging: "queued",
        headSha: "d".repeat(40),
      },
      {
        ...site,
        number: 47,
        title: "Fix the dark theme's code colours",
        headBranch: "fix/dark-code-colours",
        createdAt: clock.ago(1_470),
        updatedAt: clock.ago(135),
        checks: "passing",
        mergeability: "conflicting",
        review: "changes-requested",
        // Auto-merge turned on in GitHub itself: Octant holds no switch for it.
        merging: "auto-merge",
        autoMerge: false,
        linkedThreads: [{ threadId: UNLISTED_THREAD_ID, title: "Code colours in dark mode" }],
        headSha: "e".repeat(40),
      },
    ];
  }
  return [];
}

function stripDemoFields(row: MockRow): Record<string, unknown> {
  const {
    autoMerge: _autoMerge,
    labels: _labels,
    comments: _comments,
    reviews: _reviews,
    reviewThreads: _reviewThreads,
    description: _description,
    headSha: _headSha,
    ...listed
  } = row;
  return listed;
}

/**
 * One computer's pull-request routes: the list, its refresh, cached and
 * refreshed detail, action context and actions, merge, stack merge, Merge when
 * ready, Babysit, and GitHub login read.
 */
export function createMockPullRequests(
  hostId: string,
  ids: MockPullRequestIds,
  clock: SampleClock,
) {
  const rows = seedRows(hostId, ids, clock);
  const repositoryLabels = ["mobile", "bug", "docs"];
  const projects =
    hostId === ids.studioHostId
      ? [
          {
            kind: "connected" as const,
            projectId: ids.codeProjectId,
            projectName: "Octant",
            repositoryOwner: SAMPLE_OWNER,
            repositoryName: "octant",
          },
        ]
      : hostId === ids.travelHostId
        ? [
            {
              kind: "connected" as const,
              projectId: SITE_PROJECT_ID,
              projectName: "Octant site",
              repositoryOwner: SAMPLE_OWNER,
              repositoryName: "octant-site",
            },
          ]
        : [];

  const view = () =>
    decodeCodeProjectPullRequestView({
      version: 1,
      query: { version: 1 },
      projects,
      rows: rows.filter((row) => row.state === "open").map(stripDemoFields),
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: clock.stamp() },
      generatedAt: clock.stamp(),
    });

  const named = (body: unknown) => {
    const wanted =
      typeof body === "object" && body !== null && "number" in body ? body.number : undefined;
    return rows.find((row) => row.number === wanted);
  };

  const detailResponse = (row: MockRow, query: unknown) => ({
    version: 1,
    query,
    detail: {
      state: "observed",
      freshness: "fresh",
      ambiguous: false,
      staleSections: [],
      number: row.number,
      url: `https://github.com/${SAMPLE_OWNER}/${String(row.repositoryName)}/pull/${row.number}`,
      title: row.title,
      pullRequestState: row.state === "open" && row.draft === true ? "draft" : row.state,
      baseRepository: `${SAMPLE_OWNER}/${String(row.repositoryName)}`,
      baseBranch: row.baseBranch,
      headRepository: `${SAMPLE_OWNER}/${String(row.repositoryName)}`,
      headBranch: row.headBranch,
      headSha: row.headSha,
      author: row.author,
      mergeability: row.mergeability,
      matchesDeliveryBranch: false,
      description: row.description,
      diff: SAMPLE_DIFF,
      diffTruncated: false,
      commits: [
        {
          oid: row.headSha,
          messageHeadline: row.title,
          author: row.author,
        },
      ],
      files: [
        {
          path: "apps/mobile/src/pulls/PullRequestsScreen.tsx",
          additions: typeof row.additions === "number" ? row.additions : 2,
          deletions: typeof row.deletions === "number" ? row.deletions : 1,
        },
      ],
      checks: Array.isArray(row.failingChecks)
        ? (row.failingChecks as ReadonlyArray<{ readonly name: string }>).map((check) => ({
            name: check.name,
            state: "failure",
          }))
        : [{ name: "CI", state: row.checks === "passing" ? "success" : "pending" }],
      reviews: row.reviews,
      comments: row.comments,
    },
    freshness: { status: "fresh" },
    linkedThreads: row.linkedThreads,
    generatedAt: clock.stamp(),
  });

  return (request: {
    readonly method: string;
    readonly path: string;
    readonly body?: string | Uint8Array;
  }): Response | undefined => {
    const json = (value: unknown) =>
      new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
    if (request.method === "GET" && request.path === "/api/github/authentication") {
      return json({
        state: "ready",
        account: { login: SAMPLE_LOGIN, gitProtocol: "https", scopes: ["repo"] },
        capabilities: [{ kind: "pull-requests-read", available: true }],
      });
    }
    if (request.method !== "POST") return undefined;
    const body: unknown =
      typeof request.body === "string" && request.body.length > 0
        ? JSON.parse(request.body)
        : undefined;
    switch (request.path) {
      case "/api/code/project-pull-requests":
      case "/api/code/project-pull-requests/refresh":
        return json(view());
      case "/api/code/project-pull-requests/detail":
      case "/api/code/project-pull-requests/detail/refresh": {
        const row = named(body);
        if (row === undefined) return new Response("", { status: 404 });
        return json(detailResponse(row, body));
      }
      case "/api/code/project-pull-requests/action-context": {
        const row = named(body);
        if (row === undefined) return new Response("", { status: 404 });
        return json({
          status: "read",
          labels: row.labels,
          repositoryLabels,
          reviewThreads: row.reviewThreads,
        });
      }
      case "/api/code/project-pull-requests/actions": {
        const row = named(body);
        if (row === undefined || typeof body !== "object" || body === null || !("kind" in body)) {
          return new Response("", { status: 404 });
        }
        const action = body as Record<string, unknown>;
        switch (action.kind) {
          case "comment":
            if (typeof action.body === "string") {
              row.comments = [...row.comments, { author: SAMPLE_LOGIN, body: action.body }];
            }
            return json({ status: "done" });
          case "reply":
            if (typeof action.body === "string") {
              row.comments = [...row.comments, { author: SAMPLE_LOGIN, body: action.body }];
            }
            return json({ status: "done" });
          case "approve":
            if (action.headSha !== row.headSha) return json({ status: "refused", reason: "stale" });
            row.review = "approved";
            row.reviews = [
              ...row.reviews,
              {
                author: SAMPLE_LOGIN,
                state: "approved",
                body: typeof action.body === "string" ? action.body : "",
              },
            ];
            return json({ status: "done" });
          case "request-changes":
            if (action.headSha !== row.headSha) return json({ status: "refused", reason: "stale" });
            row.review = "changes-requested";
            row.reviews = [
              ...row.reviews,
              {
                author: SAMPLE_LOGIN,
                state: "changes-requested",
                body: typeof action.body === "string" ? action.body : "",
              },
            ];
            return json({ status: "done" });
          case "close":
            row.state = "closed";
            return json({ status: "done" });
          case "reopen":
            row.state = "open";
            return json({ status: "done" });
          case "labels": {
            const add = Array.isArray(action.add)
              ? action.add.filter((v): v is string => typeof v === "string")
              : [];
            const remove = new Set(
              Array.isArray(action.remove)
                ? action.remove.filter((v): v is string => typeof v === "string")
                : [],
            );
            row.labels = [...new Set([...row.labels.filter((l) => !remove.has(l)), ...add])];
            return json({ status: "done" });
          }
          default:
            return json({ status: "refused", reason: "invalid" });
        }
      }
      case "/api/code/project-pull-requests/merge": {
        const row = named(body);
        if (row === undefined) return new Response("", { status: 404 });
        const headSha =
          typeof body === "object" && body !== null && "headSha" in body ? body.headSha : undefined;
        if (headSha !== undefined && headSha !== row.headSha) {
          return json({ status: "refused", reason: "stale" });
        }
        if (row.checks !== "passing" || row.mergeability !== "mergeable") {
          return json({ status: "refused", reason: "checks-not-passing" });
        }
        row.state = "merged";
        return json({
          status: "merged",
          number: row.number,
          method: "squash",
          mergedAt: clock.stamp(),
        });
      }
      case "/api/code/project-pull-requests/merge-stack": {
        const items =
          typeof body === "object" && body !== null && "items" in body && Array.isArray(body.items)
            ? (body.items as ReadonlyArray<{ readonly number: number; readonly headSha: string }>)
            : [];
        const merged: number[] = [];
        for (const item of items) {
          const row = rows.find((entry) => entry.number === item.number);
          if (row === undefined) return json({ status: "refused", reason: "unreadable" });
          if (row.headSha !== item.headSha) return json({ status: "refused", reason: "stale" });
          row.state = "merged";
          merged.push(row.number);
        }
        return json({ status: "merged", merged });
      }
      case "/api/code/project-pull-requests/merge-when-ready": {
        const command =
          typeof body === "object" && body !== null && "target" in body ? body : undefined;
        const row = named(command?.target);
        if (command === undefined || row === undefined) return new Response("", { status: 404 });
        row.autoMerge = "kind" in command && command.kind === "enable";
        return json({ status: "applied", view: switches(row, clock.stamp()) });
      }
      case "/api/code/project-pull-requests/switches": {
        const row = named(body);
        if (row === undefined) return new Response("", { status: 404 });
        return json(switches(row, clock.stamp()));
      }
      case "/api/code/project-pull-requests/auto-fix": {
        const command =
          typeof body === "object" && body !== null && "target" in body ? body : undefined;
        const row = named(command?.target);
        if (command === undefined || row === undefined) return new Response("", { status: 404 });
        if ("kind" in command && command.kind === "enable") {
          const threadId = "threadId" in command ? String(command.threadId) : "";
          if (!row.linkedThreads.some((thread) => String(thread.threadId) === threadId)) {
            return json({ status: "refused", reason: "thread-not-linked" });
          }
          const checks =
            "babysit" in command &&
            typeof command.babysit === "object" &&
            command.babysit !== null &&
            "checks" in command.babysit &&
            command.babysit.checks === "all"
              ? "all"
              : "required";
          row.babysit = { threadId, status: "checking", checks };
        } else {
          row.babysit = undefined;
        }
        return json({ status: "applied", view: switches(row, clock.stamp()) });
      }
      default:
        return undefined;
    }
  };
}

/** Babysit and Merge when ready as the computer reports them for one row. */
function switches(row: MockRow, at: string) {
  return {
    version: 1,
    target: {
      projectId: row.projectId,
      repositoryOwner: row.repositoryOwner,
      repositoryName: row.repositoryName,
      number: row.number,
    },
    mergeWhenReady:
      (row.autoMerge ?? row.merging === "auto-merge")
        ? { status: "on", method: "squash", enabledAt: at, waitingOn: [] }
        : { status: "off" },
    autoFix:
      row.babysit === undefined
        ? { status: "off" }
        : {
            status: "on",
            threadId: row.babysit.threadId,
            enabledAt: at,
            babysit: { checks: row.babysit.checks ?? "required" },
          },
    generatedAt: at,
  };
}
