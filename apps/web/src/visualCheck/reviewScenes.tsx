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
import { decodeCodeReviewFinding } from "@octant/contracts/code-operations";
import { decodeAgentRunResultsResponse, decodeAgentRunReviewResponse } from "@octant/contracts";
import {
  decodeShipReceipt,
  decodeShipResult,
  decodeShipTarget,
} from "@octant/contracts/ship-target";
import { THREAD_WORKSPACE } from "@octant/contracts/thread-protocol";
import type { ReactNode } from "react";
import { CodeReviewPane } from "../checkout/CodeReviewPane";
import { SavedAgentReview } from "../gitHistory/SavedAgentReview";
import { ShipPanel } from "../ship/ShipPanel";
import { CodeProjectPullRequests } from "../checkout/CodeProjectPullRequests";
import { githubPullRequestUrl } from "../threadBoard/githubPullRequestUrl";
import {
  PullRequestActionsContext,
  type PullRequestActions,
} from "../checkout/PullRequestActionsMenu";
import { projectPullRequestKey } from "../checkout/projectPullRequestKey";
import { GitHistoryPanel } from "../gitHistory/GitHistoryPanel";
import { LocalCommitsPanel } from "../gitHistory/LocalCommitsPanel";
import { REVIEW_VIEWS } from "../gitHistory/ReviewWorkspace";
import { parseUnifiedDiff } from "../checkout/unifiedDiff";
import { ReviewPage } from "../review/ReviewPage";
import type { ReviewEntry } from "../review/reviewModel";
import type { ReviewFacts, ReviewSource } from "../review/reviewSource";
import { DockProjectPullRequestReviewTool } from "../shell/DockProjectPullRequestReviewTool";
import { useDockBarControls } from "../shell/dockBarControls";
import { SidePanelPanes } from "../shell/SidePanelPanes";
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

/** A view of Review, with the switch its workspace puts in the pane's bar. */
function ReviewView(props: { readonly view: "local" | "history" }) {
  const Panel = props.view === "local" ? LocalCommitsPanel : GitHistoryPanel;
  useDockBarControls([
    {
      kind: "choice",
      id: "view",
      label: "Review view",
      options: REVIEW_VIEWS,
      value: props.view,
      onChange: noop,
    },
  ]);
  return <Panel checkoutId={CHECKOUT} reader={HISTORY_READER} threadId={THREAD} />;
}

/** In the side panel's own pane, whose width and bar both decide how it is drawn. */
function HistoryScene(props: { readonly local?: boolean }) {
  return (
    <div className="visual-check__tool">
      <SidePanelPanes
        focusedTabId="review"
        onFocusPane={noop}
        onResizeSplit={noop}
        renderPane={(key) => ({
          key,
          label: "Review",
          surface: "review",
          bodyClassName: "right-utility-dock__tool",
          inset: false,
          children: <ReviewView view={props.local === true ? "local" : "history"} />,
        })}
        share={1}
        shownTabIds={["review"]}
      />
    </div>
  );
}

const REVIEW_THREADS: ReadonlyArray<readonly [string, string, ReviewFacts["check"], string]> = [
  ["Keep the chosen page size when the list is filtered", "Fieldwork", "passed", "08:40"],
  ["Say which rows an import left out", "Fieldwork", "failing", "08:12"],
  [
    "Move the map's legend, its scale and the credit line into one bar at the foot of the map",
    "Maps",
    "pending",
    "07:30",
  ],
  ["Update the dependencies", "Maps", "none", "06:05"],
];

const REVIEW_ENTRIES = REVIEW_THREADS.map<ReviewEntry>(([title, projectName, , at], index) => ({
  mode: THREAD_ROUTE.checkout,
  threadId: `review-${String(index + 1)}`,
  title,
  projectName,
  updatedAt: `2026-08-18T${at}:00.000Z`,
}));

const REVIEW_SOURCE: ReviewSource = {
  loadFacts: async () =>
    new Map(
      REVIEW_THREADS.map(([, , check, at], index) => [
        `${THREAD_ROUTE.checkout}:review-${String(index + 1)}`,
        {
          check,
          branch: "fix/page-size",
          base: "main",
          commits: 2,
          changes: { files: 2, insertions: 11, deletions: 2 },
          finishedAt: `2026-08-18T${at}:00.000Z`,
        } as ReviewFacts,
      ]),
    ),
  loadReply: async () => ({
    text: "The list now keeps the page size you chose when a filter is on.\n\n- `pageSize` reads the setting instead of falling back to 25 rows.\n- A new test filters a list of eighty rows and checks that they stay on one page.\n\nThe web tests pass. I did not touch the exported file.",
    outcome: "completed",
  }),
  loadOctantCheck: async () => ({ verdict: "passed" }),
  loadDiff: async () => ({ status: "ready", files: parseUnifiedDiff(DIFF), truncated: false }),
};

function ReviewPageScene(props: { readonly entries: ReadonlyArray<ReviewEntry> }) {
  return (
    <ReviewPage
      changeRevision={0}
      entries={props.entries}
      now={Date.parse(NOW)}
      onClose={noop}
      onComplete={async () => ({ status: "ok" })}
      onMarkSeen={noop}
      onOpen={noop}
      onSendBack={async () => ({ status: "ok" })}
      onSnooze={async () => ({ status: "ok" })}
      source={REVIEW_SOURCE}
    />
  );
}

/** A client call no scene makes. */
function unanswered(): never {
  throw new Error("This scene asks its host for nothing.");
}

const FINDINGS = (
  [
    ["error", "open", "A filter with no match reads the list twice.", 14, "agent"],
    ["warning", "open", "Name the default page size once, beside the setting.", 3, "local-user"],
    ["note", "resolved", "The test's list can be shorter.", 22, "local-user"],
  ] as const
).map(([severity, state, summary, line, author], index) =>
  decodeCodeReviewFinding({
    id: `31000000-0000-4000-8000-00000000030${String(index)}`,
    threadId: String(THREAD),
    checkoutId: String(CHECKOUT),
    fileId: "32000000-0000-4000-8000-000000000301",
    path: "src/list/pageSize.ts",
    fileDigest: "d".repeat(64),
    location: { kind: "line", line },
    severity,
    author:
      author === "agent"
        ? {
            kind: "agent",
            providerInstanceId: "37000000-0000-4000-8000-000000000301",
            sessionId: "33000000-0000-4000-8000-000000000301",
          }
        : { kind: "local-user", actorId: "local-user" },
    provenance: { kind: "manual" },
    summary,
    state,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  }),
);

function FindingsScene() {
  return (
    <div className="visual-check__tool">
      <CodeReviewPane
        client={{ executeOperation: unanswered }}
        createFindingId={unanswered}
        createOperationId={unanswered}
        executionPolicy="full-access"
        findings={FINDINGS}
        onPrepareCorrection={async () => undefined}
        scope={{ checkoutId: CHECKOUT, threadId: THREAD }}
      />
    </div>
  );
}

const SHIP_DESTINATION = {
  kind: "git-branch",
  remoteName: "origin",
  branch: "published",
  artifactDirectory: "dist",
};
const SHIP_TARGET_ID = "34000000-0000-4000-8000-000000000301";
const SHIP_REVISION = "4f9c1d2e".repeat(5);
const SHIP_DIGEST = `sha256:${"7a31c0be".repeat(8)}`;

const SHIP_CLIENT = {
  targets: async () => [
    decodeShipTarget({
      id: SHIP_TARGET_ID,
      extensionId: "octant.git",
      displayName: "Public site",
      destination: SHIP_DESTINATION,
      enabled: true,
      credentialReference: "credential/site",
      version: 2,
      updatedAt: NOW,
    }),
  ],
  receipts: async () => [
    decodeShipReceipt({
      receiptId: "35000000-0000-4000-8000-000000000301",
      targetId: SHIP_TARGET_ID,
      destination: SHIP_DESTINATION,
      revision: SHIP_REVISION,
      artifactDigest: SHIP_DIGEST,
      outcome: "published",
      approvalId: "approval-1",
      observedAt: NOW,
    }),
  ],
  observeBuild: unanswered,
  execute: async () =>
    decodeShipResult({
      kind: "ship-plan",
      plan: {
        targetId: SHIP_TARGET_ID,
        targetName: "Public site",
        destination: SHIP_DESTINATION,
        revision: SHIP_REVISION,
        artifactDigest: SHIP_DIGEST,
        producedByRunId: "run-1",
      },
    }),
};

const AGENT_RUN = "36000000-0000-4000-8000-000000000301";
const SAVED_REVIEW = {
  capturedAt: NOW,
  baseTree: "1".repeat(40),
  resultTree: "2".repeat(40),
  changedPaths: ["src/list/pageSize.ts"],
  truncated: false,
};
const [AGENT_PACKET] = decodeAgentRunResultsResponse({
  runId: AGENT_RUN,
  truncated: false,
  packets: [
    {
      runId: AGENT_RUN,
      parentThreadId: String(THREAD),
      generation: 2,
      providerInstanceId: "37000000-0000-4000-8000-000000000301",
      modelId: "claude-sonnet-4",
      executionKind: "octant-managed",
      workspace: {
        kind: THREAD_WORKSPACE.checkout,
        mode: THREAD_ROUTE.checkout,
        projectId: String(APP),
        checkoutRoot: "/work/fieldwork",
        worktreeRoot: "/work/fieldwork-agent",
        verified: true,
      },
      lifecycleStatus: "completed",
      occurredAt: NOW,
      reportedSummary: { status: "unavailable", truncated: false },
      files: { reviewStatus: "available", status: "unavailable", items: [] },
      checks: { status: "unavailable", items: [] },
      review: SAVED_REVIEW,
      blockers: { status: "unavailable", items: [] },
    },
  ],
}).packets;

function SavedReviewScene() {
  if (AGENT_PACKET === undefined) return null;
  return (
    <div className="visual-check__tool">
      <SavedAgentReview
        client={{
          review: async () =>
            decodeAgentRunReviewResponse({
              runId: AGENT_RUN,
              parentThreadId: String(THREAD),
              generation: 2,
              status: "available",
              snapshot: { ...SAVED_REVIEW, diff: DIFF },
            }),
        }}
        onBack={noop}
        parentThreadId={String(THREAD)}
        request={{ packet: AGENT_PACKET }}
      />
    </div>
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
  {
    id: "review-page",
    render: () => <ReviewPageScene entries={REVIEW_ENTRIES} />,
    settled: drawn(".review-file"),
  },
  {
    id: "review-page-empty",
    render: () => <ReviewPageScene entries={[]} />,
    settled: drawn(".surface-page-empty"),
  },
  { id: "review-history", render: () => <HistoryScene />, settled: drawn(".git-history__commit") },
  {
    id: "review-history-commit",
    render: () => <HistoryScene />,
    settled: drawn(".git-history__commit"),
  },
  {
    id: "review-local-commits",
    render: () => <HistoryScene local />,
    settled: drawn(".git-history__local summary"),
  },
  {
    id: "review-findings",
    render: () => <FindingsScene />,
    settled: drawn(".code-review-pane__findings li"),
  },
  {
    id: "review-delivery",
    render: () => (
      <div className="visual-check__tool">
        <ShipPanel client={SHIP_CLIENT} threadId={String(THREAD)} />
      </div>
    ),
    settled: drawn(".ship-panel__target"),
  },
  {
    id: "review-saved-agent",
    render: () => <SavedReviewScene />,
    settled: drawn(".unified-diff"),
  },
];
