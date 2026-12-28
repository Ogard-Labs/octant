import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import {
  decodeCodeProjectPullRequestView,
  decodeProjectId,
  decodeProviderInstance,
  decodeProviderUsageLimitsSnapshot,
  type CodeProjectPullRequestView,
  type TurnDiagnosticsReport,
  type TurnMetricsRecord,
} from "@octant/contracts";
import { decodeActivityView, type ActivityView } from "@octant/contracts/code-home-activity";
import { buildTurnDiagnosticsReport } from "@octant/domain";
import { render, screen } from "@testing-library/react";
import { vi } from "vitest";
import type { ChatThreadNavigationItem } from "../../shell/navigationModel";
import type { BoardEntry } from "../../threadBoard/readThreadBoard";
import type { HomeThreadCounts } from "../homeCounts";
import type { WorkingNowThread } from "../workingNow";
import { HomeSectionsView, type HomeArranging } from "./HomeSectionsView";
import type { HomeReadSources } from "./reads/sources";

export const NOW = Date.parse("2026-12-04T10:00:00.000Z");

export const PROJECT_ID = decodeProjectId("10000000-0000-4000-8000-000000000001");

/** A thread the window lists, last moved `index` minutes ago. */
export function listedThread(
  index: number,
  overrides: Partial<ChatThreadNavigationItem> = {},
  mode: WorkingNowThread["mode"] = "code",
): WorkingNowThread {
  return {
    mode,
    thread: {
      threadId: `thread-${String(index)}`,
      title: `Task ${String(index)}`,
      activity: "idle",
      updatedAt: new Date(NOW - index * 60_000).toISOString(),
      ...overrides,
    },
  };
}

/** A card of the host's board, as the window's one board read lists it. */
export function boardEntry(card: BoardEntry["card"]): BoardEntry {
  return {
    threadId: `${"binding" in card ? "work" : "code"}:${String(card.threadId)}`,
    projectId: card.projectId,
    status: card.status,
    statusReason: card.statusReason,
    lastMeaningfulActivityAt: card.lastMeaningfulActivityAt,
    executing: card.executing,
    card,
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
 * snapshot answers with no rows, the window lists no threads, the host's board
 * has no cards, and the reads that need a client this window lacks say so.
 */
export function homeSources(overrides: Partial<HomeReadSources> = {}): HomeReadSources {
  return {
    mode: "code",
    now: NOW,
    noThreadsYet: true,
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
    board: { status: "ready", entries: [], reread: vi.fn(), onOpenEntry: vi.fn() },
    finished: {
      threads: [],
      projectNames: new Map(),
      onOpenThread: vi.fn(),
      onReview: vi.fn(),
      onOpenAll: vi.fn(),
    },
    recentWork: {
      threads: [],
      projectNames: new Map(),
      onOpenThread: vi.fn(),
      listedInSidebar: false,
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
    failingChecks: {
      availability: { status: "available" },
      currentBranches: [],
      now: NOW,
      onStartFix: vi.fn(),
    },
    repositories: {
      availability: { status: "unavailable", sentence: "GitHub is off." },
      client: undefined,
      localRepositoryKeys: new Set(),
      onClone: vi.fn(),
    },
    branchesToPush: {
      availability: {
        status: "unavailable",
        sentence: "Branches with work to push are only checked on this computer.",
      },
      read: undefined,
      onPush: vi.fn(),
    },
    pinnedThreads: {
      threads: [],
      projectNames: new Map(),
      onOpenThread: vi.fn(),
    },
    turns: undefined,
    activity: undefined,
    onOpenUsage: vi.fn(),
    ...overrides,
  };
}

export const ACTIVITY_SNAPSHOT = "20000000-0000-4000-8000-000000000001";

/** One activity figure's answer: two pull requests merged this week, one the week before. */
export function activityView(overrides: Record<string, unknown> = {}): ActivityView {
  const merged: Record<string, unknown> = {
    status: "ready",
    source: "github",
    count: 2,
    comparisonCount: 1,
    checkedAt: "2026-11-04T09:00:00.000Z",
    snapshotId: ACTIVITY_SNAPSHOT,
    records: [
      {
        kind: "prs-merged",
        occurredAt: "2026-11-04T08:00:00.000Z",
        id: "octant/octant#41",
        label: "Ship the panel",
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 41,
        mergedBy: "henrik",
      },
    ],
    nextOffset: 25,
    ...overrides,
  };
  for (const key of Object.keys(merged)) {
    if (merged[key] === undefined) delete merged[key];
  }
  return decodeActivityView(merged);
}

interface PlanAccount {
  readonly name: string;
  readonly resetsAt?: string;
  /** The provider calls the account's windows used up. */
  readonly spent?: boolean;
  /** How much of each window is used, 0 to 1. */
  readonly windows: Readonly<Record<string, number>>;
}

/** The host's plan readings for these accounts, and the accounts as the window knows them. */
export function planUsage(accounts: ReadonlyArray<PlanAccount>) {
  const observedAt = new Date(NOW).toISOString();
  const rows = accounts.map((account, index) => ({
    ...account,
    id: `10000000-0000-4000-8000-00000000000${String(9 - index)}`,
  }));
  const snapshot = decodeProviderUsageLimitsSnapshot({
    version: 1,
    refreshedAt: observedAt,
    entries: rows.map((row) => ({
      providerInstanceId: row.id,
      status: "available",
      source: "provider-runtime",
      observedAt,
      limits: {
        providerInstanceId: row.id,
        scope: "account",
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
        concurrency: { status: "unavailable" },
        retry: { status: "inactive" },
        quota: "available",
        source: "observed-evidence",
        confidence: "high",
        updatedAt: observedAt,
        rateLimitWindows: Object.entries(row.windows).map(([window, utilization]) => ({
          window,
          ...(row.resetsAt === undefined ? {} : { resetsAt: row.resetsAt }),
          status: row.spent === true ? "exhausted" : "allowed",
          utilization,
          observedAt,
        })),
      },
    })),
  });
  const list = vi.fn(async () => snapshot);
  return {
    list,
    client: { list } as unknown as ProviderUsageLimitsClient,
    instances: rows.map((row) =>
      decodeProviderInstance({
        id: row.id,
        displayName: row.name,
        driverKind: "claude",
        configuration: {
          kind: "claude-agent-sdk",
          binaryPath: "/opt/homebrew/bin/claude",
          authentication: "subscription",
        },
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: observedAt,
        updatedAt: observedAt,
      }),
    ),
  };
}

/** The local moment `hour` o'clock today, at `minute` past. */
export function todayAt(hour: number, minute = 0): Date {
  const at = new Date();
  at.setHours(hour, minute, 0, 0);
  return at;
}

/** The host's report of turns that ended at these local moments today, grouped by UTC hour. */
export function turnsReport(
  turns: ReadonlyArray<{ readonly at: Date; readonly stopReason: "end-of-turn" | "failed" }>,
): TurnDiagnosticsReport {
  const records = turns.map(
    ({ at, stopReason }) =>
      ({
        threadId: "66000000-0000-4000-8000-0000000000c1",
        mode: "code",
        providerInstanceId: "66000000-0000-4000-8000-000000000001",
        modelId: "model-fast",
        stopReason,
        metrics: { precision: "unavailable", wallMs: 1_000 },
        startedAt: new Date(at.getTime() - 1_000).toISOString(),
        endedAt: at.toISOString(),
      }) as TurnMetricsRecord,
  );
  return buildTurnDiagnosticsReport(records, {
    generatedAt: new Date().toISOString(),
    bucket: "hour",
    timeZone: "UTC",
  });
}

/** What arranging Home does with its sections, for a test that only looks at them. */
export function arranging(overrides: Partial<HomeArranging> = {}): HomeArranging {
  return { onMove: vi.fn(), onHide: vi.fn(), addRef: { current: null }, ...overrides };
}

/**
 * Home with one section, for a read's own tests. Home draws a section only
 * while it has something in it; with `arranged` it stands in every state and
 * says why it is empty, as Customize shows it. A rerender can hand new sources
 * or count a Refresh.
 */
export function renderSection(
  id: string,
  sources: HomeReadSources,
  options: { readonly arranged?: boolean; readonly counts?: HomeThreadCounts } = {},
) {
  const page = (next: HomeReadSources, generation: number) => (
    <HomeSectionsView
      arranging={options.arranged === true ? arranging() : undefined}
      counts={options.counts ?? { needYou: 0, working: 0, finished: 0 }}
      generation={generation}
      onRefresh={vi.fn()}
      sections={[{ id, column: "main" }]}
      sources={next}
    />
  );
  const rendered = render(page(sources, 0));
  return {
    ...rendered,
    rerenderSection: (next: HomeReadSources, generation = 0) =>
      rendered.rerender(page(next, generation)),
  };
}

/** A section, found by the name its heading says, once its read has something for it. */
export function findSection(name: string): Promise<HTMLElement> {
  return screen.findByRole("region", { name });
}
