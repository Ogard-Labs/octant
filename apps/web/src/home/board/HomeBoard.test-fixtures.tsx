import {
  decodeCodeProjectPullRequestView,
  decodeProjectId,
  type CodeProjectPullRequestView,
} from "@octant/contracts";
import { vi } from "vitest";
import type { ChatThreadNavigationItem } from "../../shell/navigationModel";
import type { WorkingNowThread } from "../workingNow";
import type { HomeBoardSources } from "./reads/sources";

export const NOW = Date.parse("2026-12-04T10:00:00.000Z");

export const PROJECT_ID = decodeProjectId("10000000-0000-4000-8000-000000000001");

/** A thread the window lists, last moved `index` minutes ago. */
export function listedThread(
  index: number,
  overrides: Partial<ChatThreadNavigationItem> = {},
): WorkingNowThread {
  return {
    mode: "code",
    thread: {
      threadId: `thread-${String(index)}`,
      title: `Task ${String(index)}`,
      activity: "idle",
      updatedAt: new Date(NOW - index * 60_000).toISOString(),
      ...overrides,
    },
  };
}

/** An open pull request by `author`, waiting on Ada's review when `reviewer` is she. */
export function pullRequest(
  number: number,
  overrides: Partial<(typeof CodeProjectPullRequestView.Encoded)["rows"][number]> = {},
): (typeof CodeProjectPullRequestView.Encoded)["rows"][number] {
  return {
    projectId: PROJECT_ID,
    projectName: "Octant",
    repositoryOwner: "octant",
    repositoryName: "octant",
    number,
    title: `Pull request ${String(number)}`,
    draft: false,
    state: "open",
    mergeability: "mergeable",
    author: "ada",
    baseBranch: "main",
    headBranch: `feature/${String(number)}`,
    updatedAt: new Date(NOW - number * 60_000).toISOString(),
    checks: "passing",
    review: "none",
    linkedThreads: [],
    ...overrides,
  };
}

/** The Pull requests page's snapshot, checked, with these rows. */
export function pullRequestView(
  rows: ReadonlyArray<(typeof CodeProjectPullRequestView.Encoded)["rows"][number]>,
): CodeProjectPullRequestView {
  return decodeCodeProjectPullRequestView({
    version: 1,
    query: { version: 1 },
    projects: [
      {
        kind: "connected",
        projectId: PROJECT_ID,
        projectName: "Octant",
        repositoryOwner: "octant",
        repositoryName: "octant",
      },
    ],
    rows,
    repositoriesTruncated: false,
    pullRequestsTruncated: false,
    freshness: { status: "fresh", lastSuccessfulRefreshAt: new Date(NOW).toISOString() },
    generatedAt: new Date(NOW).toISOString(),
  });
}

/**
 * Home's sources with every read answerable and empty: the pull-request
 * snapshot answers with no rows, the window lists no threads, and the reads
 * that need a client this window lacks say so.
 */
export function boardSources(overrides: Partial<HomeBoardSources> = {}): HomeBoardSources {
  return {
    mode: "code",
    now: NOW,
    needsYou: undefined,
    workingNow: {
      agentRunClient: undefined,
      runRevision: 0,
      now: NOW,
      onOpenRow: vi.fn(),
      onOpenRunning: vi.fn(),
      threads: [],
      modes: ["code"],
      projectNames: new Map(),
      providers: new Map(),
      boardFacts: new Map(),
    },
    pullRequests: {
      availability: { status: "available" },
      viewerLogin: "ada",
      load: vi.fn(async () => pullRequestView([])),
      onOpenRow: vi.fn(),
      onOpenAll: vi.fn(),
    },
    recentWork: {
      threads: [],
      projectNames: new Map(),
      onOpenCard: vi.fn(),
      onOpenThread: vi.fn(),
      onOpenList: vi.fn(),
    },
    issues: undefined,
    services: { client: undefined, canOpen: () => true, onOpenTarget: vi.fn() },
    computers: {
      hosts: [
        { hostId: "local", name: "This computer", connection: "connected", figuresAllowed: true },
      ],
      launchHostId: "local",
      agentRunClient: undefined,
      runRevision: 0,
      now: NOW,
      readResources: async () => ({ status: "refused" }),
      onOpenRunning: vi.fn(),
      onOpenAll: vi.fn(),
    },
    automations: undefined,
    handovers: { client: undefined, onOpenThread: vi.fn() },
    failingChecks: {
      availability: { status: "available" },
      viewerLogin: "ada",
      currentBranches: [],
      now: NOW,
      onStartFix: vi.fn(),
    },
    ...overrides,
  };
}
