import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import {
  decodeCodeProjectPullRequestView,
  type CodePullRequestReactionContent,
  type CodePullRequestReactionGroup,
} from "@octant/contracts";
import type { SampleClock } from "./sampleClock";

/** The sample repositories' owner, and the person's own login, as invented names. */
const SAMPLE_OWNER = "acme";
const SAMPLE_LOGIN = "alex";
const GITLAB_PROJECT = {
  projectId: "20000000-0000-4000-8000-000000000004",
  projectName: "Mobile kit",
  repositoryOwner: "acme/design",
  repositoryName: "mobile-kit",
  forge: "gitlab",
} as const;
const SITE_PROJECT_ID = "20000000-0000-4000-8000-000000000003";
/** A thread on the computer that this phone's lists do not hold. */
const UNLISTED_THREAD_ID = "60000000-0000-4000-8000-0000000000ff";

/** Deterministic 64-hex digest for mock optimistic-concurrency body checks. */
function mockBodySha256(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  const part = `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
  return part.repeat(4);
}

function toggleMockReaction(
  groups: ReadonlyArray<CodePullRequestReactionGroup>,
  content: CodePullRequestReactionContent,
  remove: boolean,
): CodePullRequestReactionGroup[] {
  const next = groups.map((group) => ({ ...group }));
  const index = next.findIndex((group) => group.content === content);
  if (remove) {
    if (index === -1) return next;
    const current = next[index];
    if (current === undefined) return next;
    const count = Math.max(0, current.count - 1);
    if (count === 0) {
      next.splice(index, 1);
    } else {
      next[index] = { ...current, count, viewerHasReacted: false };
    }
    return next;
  }
  if (index === -1) {
    next.push({ content, count: 1, viewerHasReacted: true });
    return next;
  }
  const current = next[index];
  if (current === undefined || current.viewerHasReacted) return next;
  next[index] = { ...current, count: current.count + 1, viewerHasReacted: true };
  return next;
}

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

const WORKER_DIFF = [
  "diff --git a/src/sync/worker.ts b/src/sync/worker.ts",
  "--- a/src/sync/worker.ts",
  "+++ b/src/sync/worker.ts",
  "@@ -11,3 +11,3 @@",
  " export async function sync(queue: Queue) {",
  "-  return queue.readOne();",
  "+  return queue.readBatch(20);",
  " }",
  "diff --git a/src/sync/worker.test.ts b/src/sync/worker.test.ts",
  "--- a/src/sync/worker.test.ts",
  "+++ b/src/sync/worker.test.ts",
  "@@ -5,2 +5,3 @@",
  "   await sync(queue);",
  "+  expect(queue.readBatch).toHaveBeenCalledOnce();",
  " });",
].join("\n");

interface MockPullRequestIds {
  readonly studioHostId: string;
  readonly travelHostId: string;
  readonly checkoutProjectId: string;
  readonly checkoutThreadId: string;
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
  readonly forge?: "gitlab";
  readonly number: number;
  readonly projectId: string;
  readonly projectName: string;
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  title: string;
  readonly baseBranch: string;
  readonly headBranch: string;
  readonly author: string;
  state: string;
  review: string;
  linkedThreads: ReadonlyArray<{ readonly threadId: string; readonly title: string }>;
  autoFixThread?: string | undefined;
  babysit?:
    | { readonly threadId: string; readonly status: string; readonly checks?: "all" | "required" }
    | undefined;
  /** Merge when ready, apart from `merging`, which also says it sits in the queue. */
  autoMerge?: boolean;
  labels: string[];
  requestedReviewers: string[];
  pullRequestNodeId: string;
  reactions: CodePullRequestReactionGroup[];
  comments: Array<{
    readonly id?: string;
    readonly author: string;
    readonly body: string;
    readonly createdAt?: string;
    reactions?: CodePullRequestReactionGroup[];
  }>;
  reviews: Array<{
    readonly id?: string;
    readonly author: string;
    readonly state:
      | "approved"
      | "changes-requested"
      | "commented"
      | "dismissed"
      | "pending"
      | "unknown";
    readonly body: string;
    reactions?: CodePullRequestReactionGroup[];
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
    requestedReviewers: [] as string[],
    pullRequestNodeId: "PR_kwDO_mock",
    reactions: [] as CodePullRequestReactionGroup[],
    comments: [] as Array<{
      readonly id?: string;
      readonly author: string;
      readonly body: string;
      reactions?: CodePullRequestReactionGroup[];
    }>,
    reviews: [] as Array<{
      readonly id?: string;
      readonly author: string;
      readonly state:
        | "approved"
        | "changes-requested"
        | "commented"
        | "dismissed"
        | "pending"
        | "unknown";
      readonly body: string;
      reactions?: CodePullRequestReactionGroup[];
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
      projectId: ids.checkoutProjectId,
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
        linkedThreads: [{ threadId: ids.checkoutThreadId, title: "Polish the mobile review loop" }],
        labels: ["mobile"],
        requestedReviewers: ["reviewer"],
        pullRequestNodeId: "PR_kwDO812",
        reactions: [{ content: "THUMBS_UP", count: 2, viewerHasReacted: false }],
        description: [
          "Improves the mobile pull request review flow.",
          "",
          "- [x] Group by repository and status",
          "- [ ] Verify on physical device",
        ].join("\n"),
        reviews: [
          {
            id: "PRR_kwDO812_1",
            author: "reviewer",
            state: "approved",
            body: "Looks clean.",
            reactions: [{ content: "HEART", count: 1, viewerHasReacted: false }],
          },
        ],
        comments: [
          {
            id: "IC_kwDO812_1",
            author: "reviewer",
            body: "Ready once tests settle.",
            reactions: [{ content: "ROCKET", count: 1, viewerHasReacted: true }],
          },
        ],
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
        requestedReviewers: [SAMPLE_LOGIN],
        pullRequestNodeId: "PR_kwDO815",
        babysit: { threadId: ids.resumeThreadId, status: "repair-check", checks: "required" },
        linkedThreads: [{ threadId: ids.resumeThreadId, title: "Speed up the sync worker" }],
        description: "Reduces worker queue latency.\n\n- [x] Batch reads\n- [ ] Fix macOS flake",
        headSha: "b".repeat(40),
      },
      {
        ...base(GITLAB_PROJECT),
        ...GITLAB_PROJECT,
        number: 12,
        title: "Keep the review filters visible",
        author: "rory",
        headBranch: "feature/review-filters",
        createdAt: clock.ago(240),
        updatedAt: clock.ago(15),
        checks: "passing",
        checkCounts: { passed: 3, total: 3 },
        review: "pending",
        reviewRequestedFrom: ["alex-mobile"],
        description: "Keep the selected filters in view when the list refreshes.",
        headSha: "f".repeat(40),
        linkedThreads: [{ threadId: UNLISTED_THREAD_ID, title: "Review filters" }],
        reviewThreads: [
          {
            id: "discussion_12",
            resolved: false,
            outdated: false,
            path: "apps/mobile/src/pulls/PullRequestsScreen.tsx",
            author: "rory",
            excerpt: "Should these stay visible on a tablet too?",
          },
        ],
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
    autoFixThread: _autoFixThread,
    labels: _labels,
    requestedReviewers: _requestedReviewers,
    pullRequestNodeId: _pullRequestNodeId,
    reactions: _reactions,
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
 * ready, Auto-fix, Babysit and the signed-in forge accounts.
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
            projectId: ids.checkoutProjectId,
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

  const view = (gitlab: boolean) =>
    decodeCodeProjectPullRequestView({
      version: 1,
      query: { version: 1, ...(gitlab ? { forges: ["gitlab"] } : {}) },
      projects: gitlab
        ? [...projects, { kind: "connected", ...GITLAB_PROJECT, host: "gitlab.com" }]
        : projects,
      rows: rows
        .filter((row) => row.state === "open" && (row.forge === undefined || gitlab))
        .map(stripDemoFields),
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: clock.stamp() },
      generatedAt: clock.stamp(),
    });

  const named = (body: unknown) => {
    const wanted =
      typeof body === "object" && body !== null && "number" in body ? body.number : undefined;
    const forge =
      typeof body === "object" && body !== null && "forge" in body ? body.forge : undefined;
    return rows.find((row) => row.number === wanted && row.forge === forge);
  };

  const detailResponse = (row: MockRow, query: unknown, refresh: boolean) => ({
    version: 1,
    query,
    detail: {
      state: "observed",
      freshness: "fresh",
      ambiguous: false,
      staleSections: [],
      number: row.number,
      ...(row.forge === "gitlab"
        ? {
            mergeOptions: refresh
              ? {
                  methods: ["merge"],
                  viewerMayMerge: true,
                  viewerMayCancelAutoMerge: true,
                  autoMerge: row.autoMerge ?? false,
                  train: false,
                }
              : undefined,
            reviewDecision: row.review,
          }
        : {}),
      url:
        row.forge === "gitlab"
          ? `https://gitlab.com/${row.repositoryOwner}/${row.repositoryName}/-/merge_requests/${row.number}`
          : `https://github.com/${SAMPLE_OWNER}/${String(row.repositoryName)}/pull/${row.number}`,
      title: row.title,
      pullRequestState: row.state === "open" && row.draft === true ? "draft" : row.state,
      baseRepository: `${row.repositoryOwner}/${String(row.repositoryName)}`,
      baseBranch: row.baseBranch,
      headRepository: `${row.repositoryOwner}/${String(row.repositoryName)}`,
      headBranch: row.headBranch,
      headSha: row.headSha,
      author: row.author,
      mergeability: row.mergeability,
      matchesDeliveryBranch: false,
      description: row.description,
      bodySha256: mockBodySha256(row.description),
      updatedAt: row.updatedAt,
      pullRequestNodeId: row.pullRequestNodeId,
      reactions: row.reactions,
      diff: row.number === 815 ? WORKER_DIFF : SAMPLE_DIFF,
      diffTruncated: false,
      commits: [
        {
          oid: row.headSha,
          messageHeadline: row.title,
          author: row.author,
        },
      ],
      files:
        row.number === 815
          ? [
              { path: "src/sync/worker.ts", additions: 1, deletions: 1 },
              { path: "src/sync/worker.test.ts", additions: 1, deletions: 0 },
            ]
          : [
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
    if (request.method === "GET" && request.path === "/api/code/forge-accounts") {
      return json([
        { forge: "github", host: "github.com", login: SAMPLE_LOGIN },
        ...(hostId === ids.studioHostId
          ? [{ forge: "gitlab", host: "gitlab.com", login: "alex-mobile" }]
          : []),
      ]);
    }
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
        return json(
          view(
            hostId === ids.studioHostId &&
              typeof body === "object" &&
              body !== null &&
              "forges" in body &&
              Array.isArray(body.forges) &&
              body.forges.includes("gitlab"),
          ),
        );
      case "/api/code/project-pull-requests/detail":
      case "/api/code/project-pull-requests/detail/refresh": {
        const row = named(body);
        if (row === undefined) return new Response("", { status: 404 });
        return json(detailResponse(row, body, request.path.endsWith("/refresh")));
      }
      case "/api/code/pull-request-guides/query": {
        const target =
          typeof body === "object" && body !== null && "target" in body ? body.target : undefined;
        const row = named(target);
        if (row === undefined) return new Response("", { status: 404 });
        if (row.number === 812) {
          const requestedHead =
            typeof body === "object" &&
            body !== null &&
            "headSha" in body &&
            typeof body.headSha === "string"
              ? body.headSha
              : undefined;
          return json({
            guide: {
              guideId: "80000000-0000-4000-8000-000000000812",
              headSha: "a".repeat(40),
              providerInstanceId: "30000000-0000-4000-8000-000000000001",
              modelId: "mock-guide-model",
              recordedAt: clock.stamp(),
              stops: [
                {
                  id: "stop-grouping",
                  title: "Repository grouping and stale retention",
                  why: "Changes default grouping to repository and keeps stale rows visible offline.",
                  needsDecision: true,
                  anchors: [
                    {
                      path: "apps/mobile/src/pulls/PullRequestsScreen.tsx",
                      startLine: 2,
                      endLine: 4,
                    },
                  ],
                },
              ],
            },
            stale: requestedHead !== undefined && requestedHead !== "a".repeat(40),
            running: false,
            modelPicked: true,
          });
        }
        return json({
          stale: false,
          running: false,
          modelPicked: true,
        });
      }
      case "/api/code/project-pull-requests/action-context": {
        const row = named(body);
        if (row === undefined) return new Response("", { status: 404 });
        return json({
          status: "read",
          labels: row.labels,
          repositoryLabels,
          reviewThreads: row.reviewThreads,
          requestedReviewers: row.requestedReviewers,
          candidateReviewers: ["reviewer", "teammate", "alex"].filter(
            (login) => login.toLowerCase() !== row.author.toLowerCase(),
          ),
        });
      }
      case THREAD_PROTOCOL.pullRequestThread: {
        const row = named(body);
        if (row === undefined) return new Response("", { status: 404 });
        if (row.state === "merged") return json({ status: "refused", reason: "merged" });
        if (row.state !== "open") return json({ status: "refused", reason: "not-open" });
        const threadId = `60000000-0000-4000-8000-${String(row.number).padStart(12, "0")}`;
        const title = `PR #${row.number}: ${row.title}`;
        if (!row.linkedThreads.some((entry) => entry.threadId === threadId)) {
          row.linkedThreads = [...row.linkedThreads, { threadId, title }];
        }
        return json({
          status: "created",
          threadId,
          projectId: row.projectId,
          title,
          branch: row.headBranch,
          crossRepository: row.crossRepository === true,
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
              row.comments = [
                ...row.comments,
                {
                  id: `IC_mock_${row.comments.length + 1}`,
                  author: SAMPLE_LOGIN,
                  body: action.body,
                  reactions: [],
                },
              ];
            }
            return json({ status: "done" });
          case "reply":
            if (typeof action.body === "string") {
              row.comments = [
                ...row.comments,
                {
                  id: `IC_mock_${row.comments.length + 1}`,
                  author: SAMPLE_LOGIN,
                  body: action.body,
                  reactions: [],
                },
              ];
            }
            return json({ status: "done" });
          case "review-comment":
            if (action.headSha !== row.headSha) return json({ status: "refused", reason: "stale" });
            row.reviews = [
              ...row.reviews,
              {
                id: `PRR_mock_${row.reviews.length + 1}`,
                author: SAMPLE_LOGIN,
                state: "commented",
                body: typeof action.body === "string" ? action.body : "",
                reactions: [],
              },
            ];
            return json({ status: "done" });
          case "approve":
            if (action.headSha !== row.headSha) return json({ status: "refused", reason: "stale" });
            row.review = "approved";
            row.reviews = [
              ...row.reviews,
              {
                id: `PRR_mock_${row.reviews.length + 1}`,
                author: SAMPLE_LOGIN,
                state: "approved",
                body: typeof action.body === "string" ? action.body : "",
                reactions: [],
              },
            ];
            return json({ status: "done" });
          case "request-changes":
            if (action.headSha !== row.headSha) return json({ status: "refused", reason: "stale" });
            row.review = "changes-requested";
            row.reviews = [
              ...row.reviews,
              {
                id: `PRR_mock_${row.reviews.length + 1}`,
                author: SAMPLE_LOGIN,
                state: "changes-requested",
                body: typeof action.body === "string" ? action.body : "",
                reactions: [],
              },
            ];
            return json({ status: "done" });
          case "request-reviewers": {
            const add = Array.isArray(action.add)
              ? action.add.filter((v): v is string => typeof v === "string")
              : [];
            const remove = new Set(
              Array.isArray(action.remove)
                ? action.remove.filter((v): v is string => typeof v === "string")
                : [],
            );
            row.requestedReviewers = [
              ...new Set([...row.requestedReviewers.filter((r) => !remove.has(r)), ...add]),
            ];
            return json({ status: "done" });
          }
          case "edit": {
            if (
              typeof action.expectedBodySha256 === "string" &&
              action.expectedBodySha256 !== mockBodySha256(row.description)
            ) {
              return json({ status: "refused", reason: "stale" });
            }
            if (typeof action.title === "string" && action.title.trim().length > 0) {
              row.title = action.title.trim();
            }
            if (typeof action.body === "string") {
              row.description = action.body;
            }
            return json({ status: "done" });
          }
          case "react": {
            const subjectId = typeof action.subjectId === "string" ? action.subjectId : "";
            const content = action.content as CodePullRequestReactionContent;
            const remove = action.remove === true;
            if (subjectId === row.pullRequestNodeId) {
              row.reactions = toggleMockReaction(row.reactions, content, remove);
              return json({ status: "done" });
            }
            const review = row.reviews.find((entry) => entry.id === subjectId);
            if (review !== undefined) {
              review.reactions = toggleMockReaction(review.reactions ?? [], content, remove);
              return json({ status: "done" });
            }
            const comment = row.comments.find((entry) => entry.id === subjectId);
            if (comment !== undefined) {
              comment.reactions = toggleMockReaction(comment.reactions ?? [], content, remove);
              return json({ status: "done" });
            }
            return json({ status: "refused", reason: "invalid" });
          }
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
        if (
          row.forge === "gitlab" &&
          !(
            typeof body === "object" &&
            body !== null &&
            "confirmed" in body &&
            body.confirmed === true &&
            "method" in body &&
            body.method === "merge" &&
            headSha === row.headSha
          )
        )
          return json({ status: "refused", reason: "not-confirmed" });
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
          method: row.forge === "gitlab" ? "merge" : "squash",
          mergedAt: clock.stamp(),
        });
      }
      case "/api/code/project-pull-requests/merge-stack": {
        if (typeof body !== "object" || body === null) return new Response("", { status: 400 });
        const items =
          "items" in body && Array.isArray(body.items)
            ? (body.items as ReadonlyArray<{ readonly number: number; readonly headSha: string }>)
            : [];
        const merged: number[] = [];
        for (const item of items) {
          const row = named({ ...body, number: item.number });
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
          if ("babysit" in command) row.babysit = { threadId, status: "checking", checks };
          else row.autoFixThread = threadId;
        } else {
          row.babysit = undefined;
          row.autoFixThread = undefined;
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
      forge: row.forge,
      projectId: row.projectId,
      repositoryOwner: row.repositoryOwner,
      repositoryName: row.repositoryName,
      number: row.number,
    },
    mergeWhenReady:
      (row.autoMerge ?? row.merging === "auto-merge")
        ? {
            status: "on",
            method: row.forge === "gitlab" ? "merge" : "squash",
            enabledAt: at,
            waitingOn: [],
          }
        : { status: "off" },
    autoFix: row.autoFixThread
      ? { status: "on", threadId: row.autoFixThread, enabledAt: at }
      : row.babysit === undefined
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
