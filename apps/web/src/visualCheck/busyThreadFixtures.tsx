import type { LocalServerClient } from "@octant/client-runtime";
import { createAgentRunClient } from "@octant/client-runtime/agent-run-client";
import {
  decodeLocalServerSnapshot,
  decodeThreadNavigationPullRequestSummaries,
  type ThreadLinkedIssue,
} from "@octant/contracts";
import { decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import type { ReactNode } from "react";
import { SubagentProvidersProvider } from "../agents/subagentProviders";
import { TrackerReferenceProvider } from "../tracker/TrackerReferenceContext";
import type { TrackerReferenceResolvePorts } from "../tracker/trackerReferenceResolve";
import { CODE_PROJECT, providersWithModels, threadPullRequest, VISUAL_NOW } from "./fixtures";
import { SHELL_THREAD_ID } from "./shellFixtures";

// A thread that has worked for weeks: Environment with everything it can hold.

const never = async (): Promise<never> => await new Promise<never>(() => undefined);
const { claude, codex, instances, observedByInstance } = providersWithModels();
const ago = (minutes: number) => new Date(Date.parse(VISUAL_NOW) - minutes * 60_000).toISOString();

const MERGED_TITLES = [
  "Keep a list's place when a row is settled",
  "Say what a branch changed against its base",
  "Fold the reading column by default",
  "Draw the sidebar's rows from one component",
  "Read the changes once when a turn ends",
];

const PULL_REQUESTS = decodeThreadNavigationPullRequestSummaries({
  items: [
    threadPullRequest(412, "Typing costs a few milliseconds, and long threads no longer wait", {
      state: "open",
      checks: "passing",
      checkCounts: { passed: 26, total: 26 },
      checkRuns: [{ name: "test (core)", state: "success" }],
      checkRunsTruncated: true,
      review: "approved",
      mergeability: "mergeable",
      readyToMerge: true,
      additions: 368,
      deletions: 234,
    }),
    threadPullRequest(415, "Group Environment in work order", {
      state: "open",
      checks: "failing",
      checkCounts: { passed: 22, total: 26 },
      checkRuns: [
        { name: "lint", state: "failure" },
        { name: "test (web)", state: "failure" },
      ],
      checkRunsTruncated: true,
      review: "changes-requested",
      additions: 154,
      deletions: 18,
    }),
    ...Array.from({ length: 42 }, (_, index) =>
      threadPullRequest(409 - index * 3, MERGED_TITLES[index % MERGED_TITLES.length] ?? "Merged", {
        state: index === 3 ? "closed" : "merged",
      }),
    ),
  ],
  hiddenCount: 0,
});

const LINKED_ISSUES = [
  {
    issue: { forge: "linear", identifier: "ENG-1260", issueId: "issue-1260" },
    source: "created-from",
    linkedAt: ago(60),
  },
  {
    issue: { forge: "github", owner: "Ogard-Labs", repository: "octant", number: 398 },
    source: "person",
    linkedAt: ago(60),
  },
] as unknown as ReadonlyArray<ThreadLinkedIssue>;

const TRACKERS: TrackerReferenceResolvePorts = {
  linear: {
    available: true,
    getIssue: async (key) => ({
      kind: "resolved",
      title: "Refresh and polish the whole interface: one calm base and one type scale",
      url: `https://linear.app/example/issue/${key}`,
      state: "open",
      issueState: "open",
      stateName: "In Progress",
      priority: "high",
      assignees: ["Ada Lovelace"],
    }),
  },
  github: {
    available: true,
    readIssue: async ({ number }) => ({
      kind: "resolved",
      title: "Side panel forgets its width",
      url: `https://github.com/Ogard-Labs/octant/issues/${String(number)}`,
      state: "open",
      issueState: "open",
      assignees: ["grace", "ada"],
    }),
  },
};

const server = (
  index: number,
  port: number,
  what: Readonly<Record<string, unknown>>,
  attribution = "current-checkout",
) => ({
  listenerId: `lsn_${String(index).padStart(32, "0")}`,
  port,
  url: `http://localhost:${String(port)}/`,
  processName: "node",
  attribution,
  startSource: "octant",
  bindScope: "loopback",
  health: "listening",
  openAvailable: true,
  stop: { status: "available", confirmationRequired: false },
  ...what,
});

const SERVERS = decodeLocalServerSnapshot({
  threadId: SHELL_THREAD_ID,
  projectId: String(CODE_PROJECT.id),
  currentCheckout: [
    server(1, 5173, { framework: "vite" }),
    server(2, 5174, { framework: "vite", health: "unresponsive", openAvailable: false }),
    server(3, 6006, {}),
    server(4, 8787, { processName: "bun" }),
    server(5, 9229, {}),
  ],
  other: [server(6, 3000, { framework: "next", startSource: "vscode" }, "other")],
  observedAt: VISUAL_NOW,
});

const localServers = {
  execute: async () => ({ kind: "local-servers-listed", snapshot: SERVERS }),
} as unknown as LocalServerClient;

const id = (n: number) => `00000000-0000-4000-8000-0000000009${String(n).padStart(2, "0")}`;

function run(
  n: number,
  task: string,
  more: {
    readonly status: string;
    readonly started: number;
    readonly ran?: number;
    readonly codex?: boolean;
  },
) {
  const provider = more.codex === true ? codex.id : claude.id;
  const model = more.codex === true ? "gpt-5" : "claude-sonnet-4";
  return {
    runId: id(n),
    requestId: id(n + 40),
    parentThreadId: SHELL_THREAD_ID,
    role: "implementation",
    task,
    lifecycleStatus: more.status,
    executionKind: "octant-managed",
    usageQuality: "provider-reported",
    route: {
      requestedProviderInstanceId: provider,
      requestedModelId: model,
      executionProviderInstanceId: provider,
      executionModelId: model,
      poolDerived: false,
    },
    resultAcknowledgement: { required: false, acknowledged: false },
    version: 2,
    createdAt: ago(more.started),
    updatedAt: ago(more.ran === undefined ? 0 : more.started - more.ran),
  };
}

const EARLIER_TASKS = [
  "Default sidebar like the reference",
  "Review: settings, pages and forms",
  "Review: threads and messages",
  "Review: packages and servers",
  "Contrast, focus and forced colours",
  "Walk through every narrow window",
];

const RUNS = [
  run(1, "Draw the frosted panes over the landscape", { status: "running", started: 12 }),
  run(2, "Read every page again", { status: "running", started: 4, codex: true }),
  run(3, "Move the release notes", { status: "waiting", started: 64 }),
  ...Array.from({ length: 18 }, (_, index) =>
    run(4 + index, EARLIER_TASKS[index % EARLIER_TASKS.length] ?? "Review", {
      status: index === 2 ? "failed" : index === 4 ? "cancelled" : "completed",
      started: 90 + index * 20,
      ran: 10 + ((index * 11) % 40),
      codex: index % 5 === 3,
    }),
  ),
];

const agentRuns = createAgentRunClient({
  baseUrl: "http://127.0.0.1",
  fetch: async (input) =>
    String(input).includes("/parent-summary")
      ? Response.json({
          parentThreadId: decodeAgentRunParentThreadId(SHELL_THREAD_ID),
          entries: RUNS,
        })
      : await never(),
  windowCapability: "visual-check",
});

const noop = (): void => undefined;

/** What the thread's Environment is handed for it. */
export const BUSY_THREAD = {
  agentRunClient: agentRuns,
  // Its GitHub host is known, so a failing pull request offers Fix.
  project: { ...CODE_PROJECT, repositoryHost: "github.com" },
  linkedIssues: LINKED_ISSUES,
  localServerClient: localServers,
  onCopyLocalServerUrl: noop,
  onOpenAgents: noop,
  onOpenLocalServer: noop,
  onOpenThreadPage: noop,
  onOpenThreadPullRequest: noop,
  onOpenThreadPullRequestOnGithub: noop,
  threadPullRequests: PULL_REQUESTS,
};

/** The trackers and accounts its rows are read with. */
export function BusyThreadSources(props: { readonly children: ReactNode }) {
  return (
    <SubagentProvidersProvider
      instances={instances}
      observedByInstance={observedByInstance}
      showMarks
    >
      <TrackerReferenceProvider ports={TRACKERS}>{props.children}</TrackerReferenceProvider>
    </SubagentProvidersProvider>
  );
}
