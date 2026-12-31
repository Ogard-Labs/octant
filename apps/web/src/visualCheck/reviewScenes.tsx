import type { GitHistoryClient } from "@octant/client-runtime/git-history-client";
import {
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestView,
} from "@octant/contracts/code-project-pull-requests";
import { decodeCodeProjectPullRequestSwitchesView } from "@octant/contracts/code-project-pull-request-switches";
import { decodeCodeCheckoutId } from "@octant/contracts/checkout-threads";
import { decodeGitHistoryResult } from "@octant/contracts/git-history";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ReactNode } from "react";
import { CodeProjectPullRequests } from "../checkout/CodeProjectPullRequests";
import { githubPullRequestUrl } from "../threadBoard/githubPullRequestUrl";
import {
  PullRequestActionsContext,
  type PullRequestActions,
} from "../checkout/PullRequestActionsMenu";
import { projectPullRequestKey } from "../checkout/projectPullRequestKey";
import { GitHistoryPanel } from "../gitHistory/GitHistoryPanel";
import { LocalCommitsPanel } from "../gitHistory/LocalCommitsPanel";
import { DockProjectPullRequestReviewTool } from "../shell/DockProjectPullRequestReviewTool";
import { drawn } from "./surfaceScenes";

/**
 * The Pull requests page over fixed answers, with no host behind it. The
 * check's clock stands at 2026-08-18, so every date here is a little before it.
 */

function noop(): void {}

const NOW = "2026-08-18T09:00:00.000Z";
const APP = decodeProjectId("00000000-0000-4000-8000-000000000301");
const MAPS = decodeProjectId("00000000-0000-4000-8000-000000000302");
const THREAD = decodeThreadId("b0000000-0000-4000-8000-000000000301");
const CHECKOUT = decodeCodeCheckoutId("20000000-0000-4000-8000-000000000301");

const passed = (names: ReadonlyArray<string>) =>
  names.map((name) => ({ name, state: "success" as const }));

const CHECK_RUNS = [
  {
    name: "Web tests",
    state: "failure" as const,
    detailsUrl: "https://github.com/example/fieldwork/actions/runs/12",
  },
  { name: "Packaged app", state: "pending" as const },
  ...passed(["Typecheck", "Lint", "Server tests", "Contracts"]),
];

const ROW = {
  projectId: APP,
  projectName: "Fieldwork",
  repositoryOwner: "example",
  repositoryName: "fieldwork",
  draft: false,
  state: "open",
  mergeability: "mergeable",
  baseBranch: "main",
  checks: "passing",
  review: "none",
  linkedThreads: [],
} as const;

const ROWS = [
  {
    ...ROW,
    number: 218,
    title: "Keep a filtered list at the page size the person chose",
    author: "ada-berg",
    headBranch: "fix/page-size-when-filtered",
    updatedAt: "2026-08-18T08:48:00.000Z",
    checks: "failing",
    checkRuns: CHECK_RUNS,
    checkCounts: { passed: 4, total: 6 },
    review: "changes-requested",
    additions: 164,
    deletions: 38,
    reviewRequestedFrom: ["henny"],
    linkedThreads: [{ threadId: THREAD, title: "Page size when filtered" }],
  },
  {
    ...ROW,
    projectId: MAPS,
    projectName: "Maps",
    repositoryName: "survey-maps",
    number: 77,
    title:
      "Import a survey with more than ten thousand rows in parts, and say which rows were left out and why, instead of stopping without a message",
    author: "noor-lund",
    headBranch: "feature/import-in-parts",
    updatedAt: "2026-08-18T07:10:00.000Z",
    checkRuns: passed(["Typecheck", "Tests"]),
    checkCounts: { passed: 2, total: 2 },
    review: "pending",
    additions: 2210,
    deletions: 1184,
    reviewRequestedFrom: ["henny"],
  },
  {
    ...ROW,
    number: 221,
    title: "Offer a dark map style",
    author: "henny",
    headBranch: "feature/dark-map",
    updatedAt: "2026-08-17T16:00:00.000Z",
    checkRuns: passed(["Typecheck", "Lint", "Web tests"]),
    checkCounts: { passed: 3, total: 3 },
    review: "approved",
    additions: 42,
    deletions: 7,
  },
  {
    ...ROW,
    number: 219,
    title: "Name the page size setting",
    author: "henny",
    headBranch: "feature/name-page-size",
    updatedAt: "2026-08-16T12:00:00.000Z",
    draft: true,
    checks: "unknown",
    additions: 12,
    deletions: 0,
  },
  {
    ...ROW,
    number: 214,
    title: "Read the map's tiles from the disk first",
    author: "sam-vik",
    headBranch: "feature/tiles-from-disk",
    updatedAt: "2026-08-14T12:00:00.000Z",
    mergeability: "conflicting",
    checks: "pending",
    checkRuns: [{ name: "Web tests", state: "pending" as const }, ...passed(["Typecheck"])],
    checkCounts: { passed: 1, total: 2 },
    additions: 310,
    deletions: 295,
  },
  {
    ...ROW,
    projectId: MAPS,
    projectName: "Maps",
    repositoryName: "survey-maps",
    number: 71,
    title: "Update the dependencies",
    author: "sam-vik",
    headBranch: "chore/dependencies",
    updatedAt: "2026-08-02T12:00:00.000Z",
    checks: "unknown",
  },
];

const LIST_VIEW = decodeCodeProjectPullRequestView({
  version: 1,
  query: { version: 1 },
  projects: [
    {
      kind: "connected",
      projectId: APP,
      projectName: "Fieldwork",
      repositoryOwner: "example",
      repositoryName: "fieldwork",
    },
    {
      kind: "connected",
      projectId: MAPS,
      projectName: "Maps",
      repositoryOwner: "example",
      repositoryName: "survey-maps",
    },
  ],
  rows: ROWS,
  repositoriesTruncated: false,
  pullRequestsTruncated: false,
  freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-18T08:54:00.000Z" },
  generatedAt: NOW,
});

const DIFF = `diff --git a/src/list/pageSize.ts b/src/list/pageSize.ts
--- a/src/list/pageSize.ts
+++ b/src/list/pageSize.ts
@@ -12,7 +12,10 @@ export interface PageSize {
 import { filterRows } from "./filter";
 import { settings } from "../settings";
 
-export const pageSize = 50;
+/** The person's own choice, whatever the list is filtered by. */
+export function pageSize(filtered: number): number {
+  return Math.min(settings.pageSize, Math.max(1, filtered));
+}
 
 export const pages = (rows: number) => Math.ceil(rows / pageSize);
 export const lastPage = (rows: number) => pages(rows) - 1;
@@ -48,4 +51,4 @@ function page(rows: ReadonlyArray<Row>) {
   const start = index * size;
-  return rows.slice(start, start + 25);
+  return rows.slice(start, start + size);
 }
 
diff --git a/src/list/pageSize.test.ts b/src/list/pageSize.test.ts
new file mode 100644
--- /dev/null
+++ b/src/list/pageSize.test.ts
@@ -0,0 +1,6 @@
+import { pageSize } from "./pageSize";
+
+it("keeps the chosen size in a filtered list", () => {
+  settings.pageSize = 100;
+  expect(pageSize(80)).toBe(80);
+});
`;

const DETAIL = {
  state: "observed",
  freshness: "fresh",
  ambiguous: false,
  staleSections: [],
  number: 218,
  url: "https://github.com/example/fieldwork/pull/218",
  title: "Keep a filtered list at the page size the person chose",
  pullRequestState: "open",
  baseRepository: "example/fieldwork",
  baseBranch: "main",
  headRepository: "example/fieldwork",
  headBranch: "fix/page-size-when-filtered",
  headSha: "a".repeat(40),
  author: "ada-berg",
  mergeability: "mergeable",
  matchesDeliveryBranch: false,
  description: [
    "Filtering a list set it back to 25 rows. It now keeps the size the person chose.",
    "",
    "## What changed",
    "",
    "- `pageSize` reads the setting instead of a fixed number",
    "- the last page is counted from the filtered rows",
    "- [x] Test for a filtered list",
    "- [ ] Try it with ten thousand rows",
    "",
    "| Rows | Before | After |",
    "| --- | --- | --- |",
    "| 80 | 25 | 80 |",
    "| 400 | 25 | 100 |",
  ].join("\n"),
  diff: DIFF,
  diffTruncated: false,
  commits: [
    {
      oid: "a1".repeat(20),
      messageHeadline: "Read the page size from the setting",
      author: "ada-berg",
    },
    {
      oid: "b2".repeat(20),
      messageHeadline: "Test a filtered list of eighty rows",
      author: "ada-berg",
    },
  ],
  files: [
    { path: "src/list/pageSize.ts", additions: 5, deletions: 2 },
    { path: "src/list/pageSize.test.ts", additions: 6, deletions: 0 },
  ],
  checks: CHECK_RUNS,
  checkCounts: { passed: 4, total: 6 },
  reviews: [
    {
      author: "noor-lund",
      state: "changes-requested",
      body: "The last page is wrong when the filter leaves fewer rows than one page.\n\nSee `lastPage`: it returns `-1` for an empty list.",
    },
    { author: "sam-vik", state: "approved", body: "" },
  ],
  comments: [
    {
      author: "ada-berg",
      body: "Good catch. An empty list now has one page, and I will push the test for it.",
    },
    { author: "sam-vik", body: "Works for me with the big survey." },
  ],
} as const;

function detailView(changes: Record<string, unknown> = {}) {
  return decodeCodeProjectPullRequestDetailView({
    version: 1,
    query: {
      projectId: APP,
      repositoryOwner: "example",
      repositoryName: "fieldwork",
      number: 218,
    },
    detail: { ...DETAIL, ...changes },
    freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-18T08:54:00.000Z" },
    linkedThreads: [{ threadId: THREAD, title: "Page size when filtered" }],
    generatedAt: NOW,
  });
}

const SWITCHES = decodeCodeProjectPullRequestSwitchesView({
  version: 1,
  target: { projectId: APP, repositoryOwner: "example", repositoryName: "fieldwork", number: 218 },
  mergeWhenReady: { status: "off" },
  autoFix: { status: "off" },
  autoFixAttempts: 3,
  generatedAt: NOW,
});

const ACTIONS: PullRequestActions = {
  activeMode: THREAD_ROUTE.checkout,
  openInSidePanel: noop,
  openAsTab: noop,
  openInBrowser: noop,
  openInSystemBrowser: noop,
  copyLink: noop,
  addressOf: (identity) => githubPullRequestUrl(identity, "github.com"),
  unlinkFromThread: async () => ({ status: "ok" }),
};

/** The page, with the pull request a scene opens in the reader beside the list. */
function PullRequestsPageScene(props: { readonly opened?: Record<string, unknown> }) {
  const view = detailView(props.opened);
  return (
    <PullRequestActionsContext.Provider value={ACTIONS}>
      <div className="visual-check__pane">
        <CodeProjectPullRequests
          load={async () => LIST_VIEW}
          refresh={async () => LIST_VIEW}
          renderDetail={(row) => (
            <DockProjectPullRequestReviewTool
              act={async () => ({ status: "done" })}
              layout="page"
              load={async () => view}
              loadActionContext={async () => ({
                status: "read",
                labels: ["bug"],
                repositoryLabels: ["bug", "lists"],
                reviewThreads: [
                  {
                    id: "thread-1",
                    resolved: false,
                    outdated: false,
                    path: "src/list/pageSize.ts",
                    author: "noor-lund",
                    excerpt: "This returns -1 for an empty list.",
                  },
                  {
                    id: "thread-2",
                    resolved: false,
                    outdated: true,
                    path: "src/list/filter.ts",
                    author: "sam-vik",
                    excerpt: "Could this be read once?",
                  },
                ],
              })}
              loadSwitches={async () => SWITCHES}
              onMerge={async () => ({ status: "queued", number: 218 })}
              onOpenLinkedThread={noop}
              onOpenReviewThread={noop}
              query={view.query}
              refresh={async () => view}
              setAutoFix={async () => ({ status: "applied", view: SWITCHES })}
              setMergeWhenReady={async () => ({ status: "applied", view: SWITCHES })}
              updatedAt={row.updatedAt}
            />
          )}
          storage={{ getItem: () => null, setItem: noop }}
          viewerLogin="henny"
          {...(props.opened === undefined
            ? {}
            : {
                selectedRowKey: projectPullRequestKey({
                  projectId: APP,
                  repositoryOwner: "example",
                  repositoryName: "fieldwork",
                  number: 218,
                }),
              })}
        />
      </div>
    </PullRequestActionsContext.Provider>
  );
}

const oid = (n: number) => n.toString(16).padStart(2, "0").repeat(20);

const COMMITS = [
  ["Merge the page size fix", [2, 3], "ada-berg", "2026-08-18T08:40:00Z"],
  ["Offer a dark map style", [4], "henny", "2026-08-18T07:20:00Z"],
  ["Test a filtered list of eighty rows", [5], "ada-berg", "2026-08-17T15:02:00Z"],
  ["Draw the map's legend in the theme's own inks", [6], "henny", "2026-08-17T11:10:00Z"],
  ["Read the page size from the setting", [6], "ada-berg", "2026-08-17T09:31:00Z"],
  [
    "Import a survey in parts, and say which rows were left out and why, instead of stopping without a message",
    [7, 8],
    "noor-lund",
    "2026-08-16T13:45:00Z",
  ],
  ["Name the page size setting", [9], "henny", "2026-08-15T10:00:00Z"],
  ["Count the rows that were left out", [9], "noor-lund", "2026-08-15T08:12:00Z"],
  ["Release 1.4", [10], "sam-vik", "2026-08-12T08:00:00Z"],
  ["Update the dependencies", [11], "sam-vik", "2026-08-11T16:30:00Z"],
  ["Start the survey importer", [], "sam-vik", "2026-08-10T09:00:00Z"],
] as const;

const HISTORY_COMMITS = COMMITS.map(([subject, parents, author, authoredAt], index) => ({
  oid: oid(index + 1),
  parents: parents.map(oid),
  subject,
  author,
  authoredAt,
}));

const HISTORY_READER: GitHistoryClient = {
  read: async (query) =>
    decodeGitHistoryResult(
      query.kind === "commit"
        ? {
            status: "commit",
            threadId: THREAD,
            checkoutId: CHECKOUT,
            commit: HISTORY_COMMITS.find((commit) => commit.oid === query.oid),
            message: `${HISTORY_COMMITS.find((commit) => commit.oid === query.oid)?.subject ?? ""}\n\nThe list set itself back to 25 rows when it was filtered.\nIt keeps the size the person chose now.`,
            parent: HISTORY_COMMITS.find((commit) => commit.oid === query.oid)?.parents[0] ?? null,
            diff: DIFF,
            truncated: false,
            files: 2,
            insertions: 11,
            deletions: 2,
          }
        : {
            status: "history",
            threadId: THREAD,
            checkoutId: CHECKOUT,
            commits: query.kind === "history" ? HISTORY_COMMITS : HISTORY_COMMITS.slice(2, 5),
            ...(query.kind === "history" ? {} : { comparedWith: "origin/main" }),
            refs: [
              { name: "refs/heads/main", oid: oid(1), kind: "branch" },
              { name: "refs/remotes/origin/main", oid: oid(4), kind: "remote" },
              { name: "refs/heads/feature/dark-map", oid: oid(2), kind: "branch" },
              { name: "refs/tags/v1.4", oid: oid(9), kind: "tag" },
            ],
            head: oid(1),
            branch: "main",
            shallow: false,
            refsTruncated: false,
            nextCursor: null,
          },
    ),
};

function HistoryScene(props: { readonly local?: boolean }) {
  const Panel = props.local === true ? LocalCommitsPanel : GitHistoryPanel;
  return (
    <section
      aria-label={props.local === true ? "Local commits" : "History"}
      className="visual-check__tool"
    >
      <Panel checkoutId={CHECKOUT} reader={HISTORY_READER} threadId={THREAD} />
    </section>
  );
}

export const REVIEW_RENDERERS: ReadonlyArray<{
  readonly id: string;
  readonly render: () => ReactNode;
  readonly settled?: () => Promise<void>;
}> = [
  {
    id: "pull-requests-page",
    render: () => <PullRequestsPageScene />,
    settled: drawn(".work-list__row:not(.work-list__row--skeleton)"),
  },
  {
    id: "pull-request-page",
    render: () => <PullRequestsPageScene opened={{}} />,
    settled: drawn(".pr-detail__prose table"),
  },
  {
    id: "pull-request-draft",
    render: () => (
      <PullRequestsPageScene
        opened={{
          pullRequestState: "draft",
          checks: [],
          checkCounts: undefined,
          reviews: [],
          comments: [],
          description: "",
        }}
      />
    ),
    settled: drawn(".pr-detail__title"),
  },
  {
    id: "pull-request-merged",
    render: () => (
      <PullRequestsPageScene
        opened={{ pullRequestState: "merged", checks: passed(["Typecheck", "Web tests"]) }}
      />
    ),
    settled: drawn(".pr-detail__prose table"),
  },
  { id: "review-history", render: () => <HistoryScene />, settled: drawn(".git-history__commit") },
  {
    id: "review-local-commits",
    render: () => <HistoryScene local />,
    settled: drawn(".git-history__diffs summary"),
  },
];
