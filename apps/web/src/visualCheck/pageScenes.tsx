import type { GithubClient } from "@octant/client-runtime/github-client";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCodeCheckoutId } from "@octant/contracts/checkout-threads";
import { decodeCodeOperationResult } from "@octant/contracts/code-operations";
import { decodeGithubCatalogueReadResponse } from "@octant/contracts/github-catalogue";
import {
  decodeLinearIssueDetail,
  decodeLinearIssueFilterOptions,
  decodeLinearIssueListPage,
} from "@octant/contracts/linear-issues";
import type { ReactNode } from "react";
import { CodeGitPane } from "../checkout/CodeGitPane";
import { GitHubIssueBrowser } from "../github/GitHubIssueBrowser";
import { LinearIssueBrowser } from "../linear/LinearIssueBrowser";
import { drawn } from "./surfaceScenes";

/**
 * The two issue pages and the Git pane, each from the real component over
 * fixed answers with no host behind it. The check's clock stands at
 * 2026-08-18, so every date here is a little before it.
 */

function noop(): void {}

/** The issue the scene opens: a row in the list and the detail beside it. */
const LINEAR_OPENED = {
  id: "11111111-1111-4111-8111-111111111101",
  identifier: "FLD-412",
  title: "Keep the sidebar scroll position when switching Projects",
  state: { name: "In Progress", type: "started" },
  assignee: "Ada Berg",
  teamKey: "FLD",
  url: "https://linear.app/example/issue/FLD-412",
};

const LINEAR_ROWS = [
  // Only a row says when the issue was opened; the detail's schema refuses it.
  { ...LINEAR_OPENED, createdAt: "2026-08-14T08:00:00.000Z" },
  {
    id: "11111111-1111-4111-8111-111111111102",
    identifier: "FLD-409",
    title:
      "The composer loses focus after a send when the draft holds an attachment and the thread is split beside a tool",
    state: { name: "Todo", type: "unstarted" },
    assignee: "Noor Lund",
    teamKey: "FLD",
    url: "https://linear.app/example/issue/FLD-409",
    createdAt: "2026-08-12T10:30:00.000Z",
  },
  {
    id: "11111111-1111-4111-8111-111111111103",
    identifier: "FLD-398",
    title: "Show the branch a worktree was made from",
    state: { name: "In Review", type: "started" },
    teamKey: "FLD",
    url: "https://linear.app/example/issue/FLD-398",
    createdAt: "2026-08-07T09:15:00.000Z",
  },
  {
    id: "11111111-1111-4111-8111-111111111104",
    identifier: "FLD-377",
    title: "Export a thread as Markdown",
    state: { name: "Done", type: "completed" },
    assignee: "Ada Berg",
    teamKey: "FLD",
    url: "https://linear.app/example/issue/FLD-377",
    createdAt: "2026-07-29T13:00:00.000Z",
  },
  {
    id: "11111111-1111-4111-8111-111111111105",
    identifier: "FLD-361",
    title: "Group the usage chart by week",
    state: { name: "Canceled", type: "canceled" },
    teamKey: "FLD",
    url: "https://linear.app/example/issue/FLD-361",
    createdAt: "2026-07-21T07:45:00.000Z",
  },
  {
    id: "11111111-1111-4111-8111-111111111106",
    identifier: "FLD-350",
    title: "Decide where saved drafts live",
    state: { name: "Backlog", type: "backlog" },
    assignee: "Noor Lund",
    teamKey: "FLD",
    url: "https://linear.app/example/issue/FLD-350",
    createdAt: "2026-07-15T12:00:00.000Z",
  },
];

const LINEAR_PAGE = decodeLinearIssueListPage({ rows: LINEAR_ROWS, hasNextPage: false });

const LINEAR_DETAIL = decodeLinearIssueDetail({
  ...LINEAR_OPENED,
  description: `Switching between Projects throws the list back to its top.

## What happens

1. Scroll the thread list down in Atlas.
2. Switch to Maple, then back.
3. The list is at the top again.

## What should happen

The list opens where it was left, in each Project.

| Project | Kept today | Wanted |
| ------- | ---------- | ------ |
| Maple   | No         | Yes    |
| Atlas   | No         | Yes    |

The offset is read in \`restoreOffset\` before the rows have their final height.`,
  descriptionTruncated: false,
  comments: [
    {
      author: "Noor Lund",
      createdAt: "2026-08-15T09:20:00.000Z",
      body: "The list is keyed by Project, so React throws its scroller away. Keeping **one scroller per Project** would be enough.",
      truncated: false,
    },
    {
      author: "Ada Berg",
      createdAt: "2026-08-16T14:05:00.000Z",
      body: "Agreed. I will add a test that scrolls, switches and switches back.",
      truncated: false,
    },
  ],
});

const LINEAR_FILTERS = decodeLinearIssueFilterOptions({
  teams: [{ id: "22222222-2222-4222-8222-222222222201", label: "Fieldwork (FLD)" }],
  states: [
    { id: "33333333-3333-4333-8333-333333333301", label: "In Progress" },
    { id: "33333333-3333-4333-8333-333333333302", label: "Todo" },
    { id: "33333333-3333-4333-8333-333333333303", label: "Done" },
  ],
  assignees: [
    { id: "unassigned", label: "Unassigned" },
    { id: "44444444-4444-4444-8444-444444444401", label: "Ada Berg" },
  ],
  projects: [{ id: "55555555-5555-4555-8555-555555555501", label: "Lists" }],
});

function LinearIssuesScene() {
  return (
    <div className="visual-check__pane">
      <LinearIssueBrowser
        getIssue={async () => LINEAR_DETAIL}
        listIssueFilters={async () => LINEAR_FILTERS}
        listIssues={async () => LINEAR_PAGE}
        onStartThread={noop}
      />
    </div>
  );
}

const ISSUE_REPOSITORY = {
  nodeId: "R_kgDOExample01",
  owner: "example",
  name: "fieldwork",
  visibility: "private",
  defaultBranch: "main",
  viewerPermission: "admin",
  capabilities: [],
};

const ISSUE_ROWS = [
  {
    number: 204,
    title: "Page size is ignored when the list is filtered",
    state: "open",
    author: "ada-berg",
    createdAt: "2026-08-15T08:00:00.000Z",
    updatedAt: "2026-08-17T16:40:00.000Z",
    url: "https://github.com/example/fieldwork/issues/204",
  },
  {
    number: 198,
    title:
      "Importing a survey with more than ten thousand rows stops without a message and leaves a half-written file behind",
    state: "open",
    author: "noor-lund",
    createdAt: "2026-08-10T11:20:00.000Z",
    updatedAt: "2026-08-16T09:05:00.000Z",
    url: "https://github.com/example/fieldwork/issues/198",
  },
  {
    number: 187,
    title: "Name the page size setting",
    state: "closed",
    stateReason: "completed",
    author: "ada-berg",
    createdAt: "2026-08-02T10:00:00.000Z",
    updatedAt: "2026-08-12T12:30:00.000Z",
    url: "https://github.com/example/fieldwork/issues/187",
  },
  {
    number: 171,
    title: "Offer a dark map style",
    state: "closed",
    stateReason: "not-planned",
    author: "sam-vik",
    createdAt: "2026-07-20T15:10:00.000Z",
    updatedAt: "2026-08-01T08:15:00.000Z",
    url: "https://github.com/example/fieldwork/issues/171",
  },
];

const ISSUE_DETAIL = {
  ...ISSUE_ROWS[0],
  labels: ["bug", "lists"],
  body: `Filtering a list resets it to 25 rows, whatever the page size says.

### Steps

- Set the page size to 100.
- Filter the list by any word.
- The list shows 25 rows again.

The size is read from \`defaults.pageSize\` instead of the person's own setting:

\`\`\`ts
const size = filtered ? defaults.pageSize : settings.pageSize;
\`\`\``,
  bodyTruncated: false,
  comments: [
    {
      author: "noor-lund",
      createdAt: "2026-08-16T10:00:00.000Z",
      body: "Seen on the survey list too. The filter builds a new query and drops the size.",
      truncated: false,
    },
  ],
};

/** GitHub's answers for the Issues page: one recent repository, its issues, and the one opened. */
function issuesClient(): GithubClient {
  const unused = async (): Promise<never> => {
    throw new Error("The Issues scene does not sign in.");
  };
  const recents = decodeGithubCatalogueReadResponse({
    kind: "recent-repositories",
    rows: [ISSUE_REPOSITORY],
  });
  return {
    authenticationSnapshot: unused,
    executeAuthenticationCommand: unused,
    recordRecentRepository: async () => recents,
    readCatalogue: async (request) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "issue")
        return decodeGithubCatalogueReadResponse({
          kind: "issue",
          issue: ISSUE_DETAIL,
          freshness: { status: "fresh" },
        });
      if (request.kind === "issues")
        return decodeGithubCatalogueReadResponse({
          kind: "issues",
          page: {
            rows: ISSUE_ROWS,
            sort: "updated-desc",
            hasNextPage: false,
            freshness: { status: "fresh" },
          },
        });
      return decodeGithubCatalogueReadResponse({
        kind: "repositories",
        page: {
          rows: [ISSUE_REPOSITORY],
          sort: "pushed-desc",
          hasNextPage: false,
          freshness: { status: "fresh" },
        },
      });
    },
  };
}

function IssuesScene() {
  return (
    <div className="visual-check__pane">
      <GitHubIssueBrowser
        client={issuesClient()}
        onStartThread={noop}
        projectRepository={{ owner: ISSUE_REPOSITORY.owner, name: ISSUE_REPOSITORY.name }}
        storage={{ getItem: () => null, setItem: noop }}
      />
    </div>
  );
}

const GIT_IDS = {
  checkout: "20000000-0000-4000-8000-000000000001",
  content: "30000000-0000-4000-8000-000000000001",
  git: "60000000-0000-4000-8000-000000000001",
  operation: "70000000-0000-4000-8000-000000000001",
  thread: "b0000000-0000-4000-8000-000000000001",
} as const;

/** One of each state the pane names: included, partly included, changed, new, renamed, deleted and in conflict. */
const GIT_STATUS = [
  { path: "src/list/pageSize.ts", index: "M", worktree: " " },
  { path: "src/list/filter.ts", index: "M", worktree: "M" },
  { path: "src/settings/SettingsPage.tsx", index: " ", worktree: "M" },
  { path: "test/list/pageSize.test.ts", index: "?", worktree: "?" },
  {
    path: "docs/lists.md",
    originalPath: "docs/list-notes.md",
    index: "R",
    worktree: " ",
  },
  { path: "src/list/legacyPaging.ts", index: " ", worktree: "D" },
  { path: "package.json", index: "U", worktree: "U" },
];

/** The lines behind the rows' counts; Git gives none for the untracked and the conflicted file. */
const GIT_DIFF = `diff --git a/src/list/pageSize.ts b/src/list/pageSize.ts
--- a/src/list/pageSize.ts
+++ b/src/list/pageSize.ts
@@ -1,2 +1,5 @@
 import { filterRows } from "./filter";
-export const pageSize = 50;
+const DEFAULT_PAGE_SIZE = 50;
+export function pageSize(filtered: number): number {
+  return Math.min(DEFAULT_PAGE_SIZE, Math.max(1, filtered));
+}
diff --git a/src/list/filter.ts b/src/list/filter.ts
--- a/src/list/filter.ts
+++ b/src/list/filter.ts
@@ -8,2 +8,3 @@
 export function filterRows(rows: ReadonlyArray<Row>, term: string) {
+  if (term === "") return rows;
   return rows.filter((row) => row.title.includes(term));
diff --git a/src/settings/SettingsPage.tsx b/src/settings/SettingsPage.tsx
--- a/src/settings/SettingsPage.tsx
+++ b/src/settings/SettingsPage.tsx
@@ -21,2 +21,2 @@
-      <PageSizeField value={pageSize} />
+      <PageSizeField value={pageSize(rows.length)} />
     </SettingsSection>
diff --git a/docs/list-notes.md b/docs/lists.md
similarity index 90%
rename from docs/list-notes.md
rename to docs/lists.md
--- a/docs/list-notes.md
+++ b/docs/lists.md
@@ -1,2 +1,3 @@
 # Lists
+A filtered list shows as many rows as it holds.
 A list shows fifty rows at a time.
diff --git a/src/list/legacyPaging.ts b/src/list/legacyPaging.ts
deleted file mode 100644
--- a/src/list/legacyPaging.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-export const legacyPageSize = 25;
-export const legacyPaging = true;
`;

function gitObservation() {
  const observed = decodeCodeOperationResult({
    kind: "git-observed",
    operationId: GIT_IDS.operation,
    gitOperationId: GIT_IDS.git,
    head: { kind: "branch", name: "fix/page-size-when-filtered", oid: "a".repeat(40) },
    stateToken: "b".repeat(64),
    status: GIT_STATUS,
    changedPaths: GIT_STATUS.map((entry) => entry.path),
    diff: { contentId: GIT_IDS.content, digest: "c".repeat(64), byteLength: 128 },
    remotes: [
      {
        name: "origin",
        fetch: { kind: "network", url: "https://github.com/example/fieldwork.git" },
        push: { kind: "network", url: "https://github.com/example/fieldwork.git" },
      },
    ],
    upstream: { remote: "origin", mergeRef: "refs/heads/fix/page-size-when-filtered" },
    worktrees: [],
  });
  if (observed.kind !== "git-observed") throw new Error("The Git scene decoded another result.");
  return observed;
}

function GitPaneScene() {
  const observed = gitObservation();
  return (
    <section aria-label="Git" className="visual-check__tool">
      <CodeGitPane
        // Nothing is pressed in the picture, so nothing is ever sent.
        client={{
          executeOperation: () => new Promise(noop),
          operationContent: async () => new TextEncoder().encode(GIT_DIFF),
        }}
        createGitOperationId={() => observed.gitOperationId}
        createOperationId={() => observed.operationId}
        executionPolicy="approval-gated"
        observation={observed}
        onRefresh={noop}
        scope={{
          checkoutId: decodeCodeCheckoutId(GIT_IDS.checkout),
          threadId: decodeThreadId(GIT_IDS.thread),
        }}
      />
    </section>
  );
}

interface PageRenderer {
  readonly id: string;
  readonly render: () => ReactNode;
  readonly settled?: () => Promise<void>;
}

export const PAGE_RENDERERS: ReadonlyArray<PageRenderer> = [
  { id: "linear-issues", render: () => <LinearIssuesScene />, settled: drawn(".work-list__row") },
  { id: "issues-page", render: () => <IssuesScene />, settled: drawn(".work-list__row") },
  { id: "git-pane", render: () => <GitPaneScene /> },
];
