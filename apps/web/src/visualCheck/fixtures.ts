import { THREAD_ROUTE, THREAD_WORKSPACE, THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { AutomationClient } from "@octant/client-runtime";
import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import type { UsageDashboardClient } from "@octant/client-runtime";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { PullRequestReviewClient } from "@octant/client-runtime";
import type { CheckoutAttachmentReader } from "../checkout/CheckoutAttachmentGallery";
import {
  decodeAgentRunCenterSummary,
  decodeCheckoutAttachmentReference,
  decodeThreadId,
  decodeLocalUsageHistoryResponse,
  decodeProjectId,
  decodeProjectMemoryView,
  decodeProviderInstance,
  decodeProviderObservedState,
  decodeProviderUsageLimitsSnapshot,
  decodeThreadNavigationPullRequestSummaries,
  decodeThreadTouchedIssues,
  decodeUtcTimestamp,
  decodeWorkspaceTab,
  decodeWorkspaceTabId,
  type AgentRunCenterSummary,
  type AutomationDetailResponse,
  type AutomationWebhookDeliveryResult,
  type ClaudeAccountAccent,
  type CheckoutAttachmentReference,
  type CheckoutEnvironmentObservation,
  type DiscoverySnapshot,
  type LocalUsageHistoryResponse,
  type ProjectSummary,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderObservedState,
  type ThreadBoardPullRequestSummaries,
  type ThreadLinkedIssue,
  type UsageDashboardResponse,
  type WorkspaceTab,
} from "@octant/contracts";
import type { ArtifactLibraryListing } from "@octant/contracts/artifact-library";
import type {
  AutomationThreadDefinition,
  AutomationEventSourceCheckpoint,
  AutomationRunLifecycle,
} from "@octant/contracts/automation";
import { buildModelPickerGroups } from "@octant/domain";
import {
  AUTOMATION_UI_TEST_IDS,
  automationDefinitionFixture,
  automationRunFixture,
  automationSummaryFixture,
  automationFolderDraftFixture,
} from "@octant/domain/automation-fixtures";
import type { AgentHierarchyInputEntry } from "../agents/buildAgentHierarchyModel";
import { buildChildRunStatusSummary } from "../agents/buildChildRunStatusSummary";
import type { ChildRunStatusController } from "../agents/useChildRunStatus";
import type { AutomationEditorCatalog } from "@octant/domain/automation-center-model";
import { summarizeFirstRunReadiness } from "../onboarding/firstRunReadinessModel";
import type { TrackerReferenceResolvePorts } from "../tracker/trackerReferenceResolve";
import type { LoadWebhookDeliveries } from "../automation/AutomationWebhookDeliveries";

/**
 * Fixture data for the visual check's scenes. Every value is fixed, and the
 * clock the page runs on is fixed too (see `visualCheck.chromium.test.ts`), so
 * the same code draws the same picture. Shapes follow the fixtures the
 * component tests of each surface already use.
 */

/** The instant every scene treats as now. */
export const VISUAL_NOW = "2026-08-18T09:00:00.000Z";

const never = (): Promise<never> => new Promise<never>(() => undefined);

const CODE_PROJECT_ID = decodeProjectId("00000000-0000-4000-8000-000000000901");
const STOREFRONT_ID = decodeProjectId("00000000-0000-4000-8000-000000000902");

// --- Agents table ----------------------------------------------------------

function agentRun(
  index: number,
  fields: {
    readonly task: string;
    readonly parent: string;
    readonly lifecycleStatus: AgentRunCenterSummary["lifecycleStatus"];
    readonly model: string;
    readonly createdAt: string;
    readonly updatedAt: string;
  },
): AgentRunCenterSummary {
  const hex = String(index).repeat(8);
  return decodeAgentRunCenterSummary({
    runId: `${hex}-1111-4111-8111-111111111111`,
    requestId: `${hex}-2222-4222-8222-222222222222`,
    parentThreadId: `${hex}-3333-4333-8333-333333333333`,
    parentThreadTitle: fields.parent,
    mode: THREAD_ROUTE.text,
    role: "research",
    task: fields.task,
    lifecycleStatus: fields.lifecycleStatus,
    executionKind: "octant-managed",
    authority: {
      filesystem: false,
      shell: false,
      git: false,
      network: true,
      tools: true,
      subagents: false,
      executionPolicy: "plan",
      permissionPersistence: "current-session",
    },
    workspaceKind: THREAD_WORKSPACE.text,
    usageQuality: "provider-reported",
    route: {
      requestedProviderInstanceId: "44444444-4444-4444-8444-444444444444",
      requestedModelId: fields.model,
      executionProviderInstanceId: "44444444-4444-4444-8444-444444444444",
      executionModelId: fields.model,
      poolDerived: false,
    },
    resultAcknowledgement: { required: false, acknowledged: false },
    version: 2,
    createdAt: fields.createdAt,
    updatedAt: fields.updatedAt,
  });
}

const AGENT_RUNS: ReadonlyArray<AgentRunCenterSummary> = [
  agentRun(1, {
    task: "Summarize the design",
    parent: "Design chat",
    lifecycleStatus: "running",
    model: "gpt-4o",
    createdAt: "2026-08-18T08:40:00.000Z",
    updatedAt: "2026-08-18T08:58:00.000Z",
  }),
  agentRun(2, {
    task: "Compare the two pricing pages",
    parent: "Pricing review",
    lifecycleStatus: "completed",
    model: "gpt-4o",
    createdAt: "2026-08-18T07:10:00.000Z",
    updatedAt: "2026-08-18T07:31:00.000Z",
  }),
  agentRun(3, {
    task: "List the open accessibility issues",
    parent: "Release checklist",
    lifecycleStatus: "completed",
    model: "gpt-4o-mini",
    createdAt: "2026-08-17T15:00:00.000Z",
    updatedAt: "2026-08-17T15:12:00.000Z",
  }),
  agentRun(4, {
    task: "Check the migration plan against the schema",
    parent: "Schema work",
    lifecycleStatus: "failed",
    model: "gpt-4o",
    createdAt: "2026-08-17T09:00:00.000Z",
    updatedAt: "2026-08-17T09:05:00.000Z",
  }),
  agentRun(5, {
    task: "Draft release notes from the merged work",
    parent: "Release notes",
    lifecycleStatus: "cancelled",
    model: "gpt-4o-mini",
    createdAt: "2026-08-16T12:00:00.000Z",
    updatedAt: "2026-08-16T12:02:00.000Z",
  }),
];

export function agentRunClient(): AgentRunClient {
  return {
    center: async () => ({ items: AGENT_RUNS }),
    conversation: never,
    parentSummary: never,
    snapshotCanvas: never,
    acknowledge: never,
    cancel: never,
    steer: never,
    retry: never,
    resume: never,
    usageResume: never,
  } as AgentRunClient;
}

// --- Automations table -----------------------------------------------------

const AUTOMATION_IDS = [
  "aa000000-0000-4000-8000-000000000001",
  "aa000000-0000-4000-8000-000000000002",
  "aa000000-0000-4000-8000-000000000003",
  "aa000000-0000-4000-8000-000000000004",
  "aa000000-0000-4000-8000-000000000005",
] as const;

/** A weekly routine's last runs, oldest first, the last of them at `lastAt`. */
function weeklyRuns(
  lastAt: string,
  lifecycles: ReadonlyArray<AutomationRunLifecycle>,
): ReadonlyArray<{ readonly lifecycle: AutomationRunLifecycle; readonly at: string }> {
  const week = 7 * 24 * 60 * 60_000;
  return lifecycles.map((lifecycle, index) => ({
    lifecycle,
    at: new Date(Date.parse(lastAt) - (lifecycles.length - 1 - index) * week).toISOString(),
  }));
}

/** Answers the Automations page; it opens the webhook automation unless a scene names another. */
export function automationClient(
  detail: Omit<AutomationDetailResponse, "kind"> = {
    automation: webhookRoutine(),
    eventSource: WEBHOOK_ROUTINE_SOURCE,
    eventSourceNotRun: 3,
    runs: [automationRunFixture(webhookRoutine(), { lifecycle: "completed" })],
  },
): AutomationClient {
  const items = [
    automationSummaryFixture({
      id: AUTOMATION_IDS[0],
      displayName: "Weekly summary",
      nextDueAt: "2026-08-24T09:00:00.000Z",
      recentRuns: weeklyRuns("2026-08-17T09:00:00.000Z", [
        "completed",
        "completed",
        "failed",
        "completed",
        "completed",
        "completed",
        "completed",
      ]),
    } as never),
    automationSummaryFixture({
      id: AUTOMATION_IDS[1],
      displayName: "Nightly build check",
      mode: THREAD_ROUTE.checkout,
      projectId: AUTOMATION_UI_TEST_IDS.otherProject,
      lifecycle: "paused",
      nextDueAt: null,
      latestRunLifecycle: "failed",
      recentRuns: weeklyRuns("2026-08-10T09:00:00.000Z", ["completed", "failed", "failed"]),
    } as never),
    automationSummaryFixture({
      id: AUTOMATION_IDS[2],
      displayName: "Friday digest",
      trigger: { kind: "weekly-local", weekdays: [5], localTime: "16:30", timeZone: "UTC" },
      nextDueAt: "2026-08-21T16:30:00.000Z",
      recentRuns: weeklyRuns("2026-08-14T16:30:00.000Z", ["completed", "skipped", "completed"]),
    } as never),
    automationSummaryFixture({
      id: AUTOMATION_IDS[3],
      displayName: "Dependency audit",
      mode: THREAD_ROUTE.checkout,
      projectId: AUTOMATION_UI_TEST_IDS.otherProject,
      trigger: { kind: "weekly-local", weekdays: [2], localTime: "07:00", timeZone: "UTC" },
      nextDueAt: "2026-08-25T07:00:00.000Z",
      latestRunLifecycle: "running",
      recentRuns: weeklyRuns("2026-08-18T07:00:00.000Z", ["completed", "completed", "running"]),
    } as never),
    automationSummaryFixture({
      id: AUTOMATION_IDS[4],
      displayName: "Check for the reply",
      trigger: { kind: "once", scheduledAt: "2026-08-19T09:00:00.000Z" },
      nextDueAt: "2026-08-19T09:00:00.000Z",
      latestRunLifecycle: undefined,
      recentRuns: [],
    } as never),
  ];
  return {
    list: async () => ({ kind: "automation-list" as const, items }),
    get: async () => ({ kind: "automation-detail" as const, ...detail }),
    webhookDeliveries: loadWebhookRoutineDeliveries,
    history: never,
    execute: never,
  } as unknown as AutomationClient;
}

/** A webhook routine with two conditions, a fold and a replay key, as its detail shows it. */
export function webhookRoutine(): AutomationThreadDefinition {
  return {
    ...automationDefinitionFixture(),
    displayName: "Review opened pull requests",
    nextDueAt: null,
    trigger: {
      kind: "integration-event",
      integrationId: "octant.webhooks",
      sourceId: "endpoint",
      sourceLabel: "Webhook: Repository events",
      sourceIdentity: "c".repeat(64),
      filters: {
        endpoint: "Cb1xQ3vT9kLmN2pR4sUw8y",
        "when-1": "headers.x-github-event is pull_request",
        "when-2": "body.action is opened, reopened",
        "fold-seconds": "120",
        "replay-key": "{{body.id}}",
      },
      pollMinutes: 5,
      automaticStartLimit: 8,
    },
  } as AutomationThreadDefinition;
}

/** A file automation that holds two files until the person has looked at them. */
export function heldFileRoutine(): Omit<AutomationDetailResponse, "kind"> {
  const automation = automationDefinitionFixture({
    displayName: "Read new invoices",
    nextDueAt: null,
    trigger: {
      kind: "file-arrival",
      directory: "Inbox",
      includeExtensions: ["pdf"],
      excludeDirectories: [],
      settleSeconds: 5,
      automaticStartLimit: 8,
    },
  });
  return {
    automation,
    fileSource: {
      phase: "held",
      reason: "input-changed-while-running",
      observationRevision: 4,
      remainingStarts: 7,
      coverageGap: false,
      heldFiles: ["invoice-0817.pdf", "invoice-0818.pdf"],
      heldDigest: "b".repeat(64),
      sourceIdentity: "a".repeat(64),
      reviewDigest: "b".repeat(64),
      activityWindowRuns: 0,
      activityWindowLimit: 64,
    },
    runs: [automationRunFixture(automation, { lifecycle: "completed" })],
  };
}

function accepted(at: string, deliveryId: string, result: AutomationWebhookDeliveryResult) {
  return { at: Date.parse(at), outcome: "accepted", deliveryId, result };
}

/** The spoke's log for {@link webhookRoutine}, and the one delivery a person opens. */
export const loadWebhookRoutineDeliveries: LoadWebhookDeliveries = async (
  automationId,
  deliveryId,
) =>
  deliveryId === undefined
    ? {
        kind: "automation-webhook-deliveries",
        automationId,
        deliveries: [
          accepted("2026-08-17T09:04:00.000Z", "d-71", "started"),
          accepted("2026-08-17T09:03:00.000Z", "d-70", "folded"),
          accepted("2026-08-17T08:59:00.000Z", "d-69", "conditions"),
          { at: Date.parse("2026-08-17T08:58:00.000Z"), outcome: "duplicate" },
          accepted("2026-08-17T08:51:00.000Z", "d-67", "repeated"),
          { at: Date.parse("2026-08-17T08:40:00.000Z"), outcome: "bad-signature" },
        ],
      }
    : {
        kind: "automation-webhook-delivery",
        automationId,
        deliveryId,
        request: {
          method: "POST",
          contentType: "application/json",
          headers: {
            "content-type": "application/json",
            "user-agent": "GitHub-Hookshot/7f2c1a",
            "x-github-event": "pull_request",
          },
          query: {},
          body: JSON.stringify(
            { action: "opened", number: 71, pull_request: { title: "Add a theme", draft: false } },
            null,
            2,
          ),
          bodyCut: false,
        },
        // Only the delivery that started a run has the prompt it received.
        ...(deliveryId === "d-71"
          ? {
              prompt:
                'Review the pull request and leave a summary.\n\n<external-content source="routine-integration-event">\n{"source":"Webhook: Repository events","event":{"label":"GitHub pull_request delivery"}}\n</external-content>',
              promptCut: false,
            }
          : {}),
      };

export const WEBHOOK_ROUTINE_SOURCE: AutomationEventSourceCheckpoint = {
  sourceIdentity: "c".repeat(64),
  observationRevision: 12,
  automaticStarts: 2,
  baselineReady: true,
  seen: [],
  pending: [],
  observedAt: "2026-08-17T09:05:00.000Z" as AutomationEventSourceCheckpoint["observedAt"],
  phase: "watching",
  coverageGap: false,
};

export function automationCatalog(): AutomationEditorCatalog {
  const draft = automationFolderDraftFixture();
  return {
    hosts: [{ hostId: "local", label: "This Mac" }],
    projects: [
      {
        projectId: draft.projectId,
        name: "Docs Project",
        mode: THREAD_ROUTE.folder,
        projectVersion: draft.projectVersion,
        binding: draft.binding,
      },
    ],
    executionProfiles: [{ label: "Work default", receipt: draft.executionProfile }],
    authorityProfiles: [{ label: "Ask first Work", receipt: draft.authorityProfile }],
    actorId: AUTOMATION_UI_TEST_IDS.actor,
  };
}

// --- Artifacts table -------------------------------------------------------

export const ARTIFACT_LISTING = {
  kind: "artifact-library-listing",
  entries: [
    {
      canvasId: "10000000-0000-4000-8000-00000000000a",
      projectId: STOREFRONT_ID,
      projectName: "Storefront",
      mode: THREAD_ROUTE.folder,
      kind: "chart",
      title: "Launch plan",
      versionCount: 3,
      currentVersionId: "30000000-0000-4000-8000-000000000001",
      currentSequence: 3,
      updatedAt: "2026-08-18T06:00:00.000Z",
      shared: true,
      tags: ["Launch"],
    },
    {
      canvasId: "10000000-0000-4000-8000-00000000000b",
      projectId: CODE_PROJECT_ID,
      projectName: "Octant",
      mode: THREAD_ROUTE.checkout,
      kind: "diagram",
      title: "Schema map",
      versionCount: 1,
      currentVersionId: "30000000-0000-4000-8000-000000000002",
      currentSequence: 1,
      updatedAt: "2026-08-15T09:00:00.000Z",
      shared: false,
    },
    {
      canvasId: "10000000-0000-4000-8000-00000000000c",
      projectId: STOREFRONT_ID,
      projectName: "Storefront",
      mode: THREAD_ROUTE.folder,
      kind: "document",
      title: "Q3 report",
      versionCount: 5,
      currentVersionId: "30000000-0000-4000-8000-000000000003",
      currentSequence: 5,
      updatedAt: "2026-08-17T14:30:00.000Z",
      shared: true,
      tags: ["Finance", "Launch"],
    },
    {
      canvasId: "10000000-0000-4000-8000-00000000000d",
      projectId: CODE_PROJECT_ID,
      projectName: "Octant",
      mode: THREAD_ROUTE.checkout,
      kind: "chart",
      title: "Build times by week",
      versionCount: 2,
      currentVersionId: "30000000-0000-4000-8000-000000000004",
      currentSequence: 2,
      updatedAt: "2026-08-12T10:00:00.000Z",
      shared: false,
    },
    {
      canvasId: "10000000-0000-4000-8000-00000000000e",
      projectId: STOREFRONT_ID,
      projectName: "Storefront",
      mode: THREAD_ROUTE.folder,
      kind: "diagram",
      title: "Checkout flow",
      versionCount: 1,
      currentVersionId: "30000000-0000-4000-8000-000000000005",
      currentSequence: 1,
      updatedAt: "2026-07-30T08:00:00.000Z",
      shared: false,
    },
  ],
  projects: [
    {
      projectId: CODE_PROJECT_ID,
      name: "Octant",
      mode: THREAD_ROUTE.checkout,
      artifactCount: 2,
    },
    {
      projectId: STOREFRONT_ID,
      name: "Storefront",
      mode: THREAD_ROUTE.folder,
      artifactCount: 3,
    },
  ],
  tags: [
    { name: "Finance", artifactCount: 1 },
    { name: "Launch", artifactCount: 2 },
  ],
  matchCount: 5,
  truncated: false,
  generatedAt: VISUAL_NOW,
} as unknown as ArtifactLibraryListing;

// --- Code side panel -------------------------------------------------------

const CHECKOUT_THREAD_ID = decodeThreadId("00000000-0000-4000-8000-000000000701");

export const CODE_TAB: Extract<
  WorkspaceTab,
  { readonly kind: "thread"; readonly mode: typeof THREAD_ROUTE.checkout }
> = decodeWorkspaceTab({
  kind: "thread",
  id: decodeWorkspaceTabId("30000000-0000-4000-8000-00000000000a"),
  threadId: CHECKOUT_THREAD_ID,
  mode: THREAD_ROUTE.checkout,
  title: "Issue 204",
}) as Extract<
  WorkspaceTab,
  { readonly kind: "thread"; readonly mode: typeof THREAD_ROUTE.checkout }
>;

export const CODE_PROJECT = {
  id: CODE_PROJECT_ID,
  type: THREAD_ROUTE.checkout,
  name: "Octant",
  lifecycle: "active",
  pinned: true,
  rank: "0/1",
  version: 1,
  createdAt: "2026-07-16T08:00:00.000Z",
  updatedAt: "2026-07-16T08:00:00.000Z",
  binding: { canonicalRoot: "/Users/example/Dev/Repos/octant" },
  codeAccessPersistence: "current-session",
} as unknown as ProjectSummary;

function otherProject(
  id: ProjectSummary["id"],
  name: string,
  canonicalRoot: string,
  type: typeof THREAD_ROUTE.checkout | typeof THREAD_ROUTE.folder = THREAD_ROUTE.checkout,
): ProjectSummary {
  return {
    ...CODE_PROJECT,
    id,
    type,
    name,
    pinned: false,
    rank: "1/2",
    binding: { canonicalRoot },
  } as unknown as ProjectSummary;
}

export const STOREFRONT = otherProject(
  STOREFRONT_ID,
  "Storefront",
  "/Users/example/Dev/Repos/storefront",
);
export const OCTANT_SITE = otherProject(
  decodeProjectId("00000000-0000-4000-8000-000000000903"),
  "octant-site",
  "/Users/example/Dev/Repos/octant-site",
);
export const NOTES = otherProject(
  decodeProjectId("00000000-0000-4000-8000-000000000904"),
  "Notes",
  "/Users/example/Documents/Notes",
  THREAD_ROUTE.folder,
);
export const FIELD_NOTES = otherProject(
  decodeProjectId("00000000-0000-4000-8000-000000000905"),
  "Field notes",
  "/Users/example/Documents/field-notes",
  THREAD_ROUTE.folder,
);
export const RELEASE_NOTES = otherProject(
  decodeProjectId("00000000-0000-4000-8000-000000000906"),
  "Release notes",
  "/Users/example/Documents/Release notes",
  THREAD_ROUTE.folder,
);

/**
 * Every Project a picture marks. They get their colours together, as a
 * window's Projects do, so one Project has one colour in every scene and no
 * two share one.
 */
export const SCENE_PROJECTS: ReadonlyArray<ProjectSummary> = [
  CODE_PROJECT,
  STOREFRONT,
  OCTANT_SITE,
  NOTES,
  FIELD_NOTES,
  RELEASE_NOTES,
];

const CODE_OBSERVATION = {
  status: "ready",
  projectId: CODE_PROJECT_ID,
  projectName: "Octant",
  repositoryRoot: "/Users/example/Dev/Repos/octant",
  worktreeRoot: "/Users/example/Dev/Repos/octant/.worktrees/issue-204",
  branch: { kind: "named", name: "feature/issue-204" },
  changes: "dirty",
  changedFileCount: 4,
  changedFiles: [
    {
      path: "apps/web/src/composer/ThreadComposer.tsx",
      change: "modified",
      insertions: 24,
      deletions: 9,
    },
    {
      path: "apps/web/src/composer/ThreadComposer.test.tsx",
      change: "modified",
      insertions: 31,
      deletions: 0,
    },
    { path: "apps/web/src/composer/useSend.ts", change: "added", insertions: 6, deletions: 0 },
    {
      path: "apps/web/src/composer/composer.css",
      change: "modified",
      insertions: 0,
      deletions: 3,
    },
  ],
  insertions: 61,
  deletions: 12,
  branchChanges: { baseRef: "origin/main", changedFileCount: 14, insertions: 368, deletions: 234 },
  commitsAhead: 2,
  workingDirectory: ".",
  threadVersion: 1,
  observedAt: "2026-08-18T08:55:00.000Z",
} as unknown as CheckoutEnvironmentObservation;

export function threadPullRequest(
  number: number,
  title: string,
  facts: Readonly<Record<string, unknown>>,
) {
  return {
    identity: {
      projectId: CODE_PROJECT_ID,
      repositoryOwner: "Ogard-Labs",
      repositoryName: "octant",
      number,
    },
    title,
    checks: "unknown",
    review: "none",
    mergeability: "unknown",
    freshness: "fresh",
    readyToMerge: false,
    ...facts,
  };
}

/** One pull request in each state a thread's list tells apart, for Environment. */
export const CHECKOUT_THREAD_PULL_REQUESTS: ThreadBoardPullRequestSummaries =
  decodeThreadNavigationPullRequestSummaries({
    items: [
      threadPullRequest(42, "Group Environment in work order and open pull requests beside it", {
        state: "open",
        checks: "passing",
        review: "approved",
        mergeability: "mergeable",
        readyToMerge: true,
        additions: 154,
        deletions: 18,
      }),
      threadPullRequest(45, "Say what a branch changed against its base", {
        state: "open",
        checks: "pending",
        checkCounts: { passed: 53, total: 54 },
        checkRuns: [
          { name: "test (core)", state: "pending" },
          { name: "lint", state: "success" },
        ],
        checkRunsTruncated: true,
        additions: 368,
        deletions: 234,
      }),
      threadPullRequest(44, "Keep a list's place when a row is settled", {
        state: "open",
        merging: "queued",
        checks: "passing",
        review: "approved",
        additions: 21,
        deletions: 6,
      }),
      threadPullRequest(46, "Try the side panel on the left", { state: "draft" }),
      threadPullRequest(39, "Draw the sidebar's rows from one component", {
        state: "merged",
        additions: 412,
        deletions: 530,
      }),
      threadPullRequest(37, "Fold the Environment card by default", { state: "closed" }),
    ],
    hiddenCount: 0,
  });

const LINKED_AT = "2026-08-18T08:00:00.000Z";

/** The issues this thread works on; the tracker says their titles and states. */
export const CODE_LINKED_ISSUES: ReadonlyArray<ThreadLinkedIssue> = [
  {
    issue: { forge: "linear", identifier: "ENG-204", issueId: "issue-204" },
    source: "created-from",
    linkedAt: LINKED_AT,
  },
  {
    issue: { forge: "github", owner: "Ogard-Labs", repository: "octant", number: 38 },
    source: "person",
    linkedAt: LINKED_AT,
  },
] as unknown as ReadonlyArray<ThreadLinkedIssue>;

/** An issue the thread's tool calls wrote to without being linked to it. */
export const CODE_TOUCHED_ISSUES = decodeThreadTouchedIssues({
  items: [
    {
      forge: "github",
      owner: "Ogard-Labs",
      repository: "octant",
      number: 31,
      title: "Side panel forgets its width",
      state: "not planned",
      observedAt: LINKED_AT,
    },
  ],
  hiddenCount: 0,
});

/** What the connected trackers answer for {@link CODE_LINKED_ISSUES}. */
export const CODE_TRACKER_PORTS: TrackerReferenceResolvePorts = {
  github: {
    available: true,
    readIssue: async () => ({
      kind: "resolved",
      title: "Environment hides committed work",
      url: "https://github.com/Ogard-Labs/octant/issues/38",
      state: "closed",
      issueState: "completed",
    }),
  },
  linear: {
    available: true,
    getIssue: async () => ({
      kind: "resolved",
      title: "Refresh and polish the whole interface: one calm base and one type scale",
      url: "https://linear.app/ogard/issue/ENG-204",
      state: "open",
      issueState: "open",
      stateName: "In Progress",
    }),
  },
};

/** What the checkout Project remembers: one decision the person wrote. */
const CODE_PROJECT_MEMORY = decodeProjectMemoryView({
  projectId: CODE_PROJECT_ID,
  active: [
    {
      id: "00000000-0000-4000-8000-000000000911",
      projectId: CODE_PROJECT_ID,
      kind: "decision",
      content: "Keep composer focus after a message is sent.",
      provenance: { kind: "user-authored" },
      author: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000919" },
      status: "active",
      version: 1,
      createdAt: "2026-08-17T09:00:00.000Z",
      updatedAt: "2026-08-17T09:00:00.000Z",
    },
  ],
  history: [],
});

export function codeProjectClient(): ProjectClient {
  return {
    bootstrap: never,
    search: never,
    executeProject: never,
    memory: async () => CODE_PROJECT_MEMORY,
    environment: async () => CODE_OBSERVATION,
    environmentForThread: async () => CODE_OBSERVATION,
    executeMemory: never,
    listMemoryProposals: async () => [],
    decideMemoryProposal: never,
    listDesignSystems: never,
    readDesignSystem: never,
    saveDesignSystem: never,
  } as ProjectClient;
}

/** One picture a thread was given, for the Environment panel's Sources row. */
export const CODE_SOURCES: ReadonlyArray<CheckoutAttachmentReference> = [
  decodeCheckoutAttachmentReference({
    attachmentId: "00000000-0000-4000-8000-000000000a01",
    displayName: "settings-wireframe.png",
    mediaType: "image/png",
    byteLength: 70,
    digest: "a".repeat(64),
  }),
];

const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

export function codeSourceClient(): CheckoutAttachmentReader {
  return {
    attachment: async () => ({
      bytes: Uint8Array.from(atob(ONE_PIXEL_PNG), (character) => character.charCodeAt(0)),
      mediaType: "image/png",
    }),
  };
}

/** A reviewer client whose answers never arrive: the row is drawn closed. */
export function pullRequestReviewClient(): PullRequestReviewClient {
  return {
    queryProject: never,
    updateProject: never,
    queryThread: never,
    updateThread: never,
    queryPullRequest: never,
    updatePullRequest: never,
    transport: { baseUrl: "http://127.0.0.1", fetch: never, windowCapability: "visual-check" },
  };
}

export function threadUsageClient(): UsageDashboardClient {
  const response = {
    summary: {
      totals: {
        totalInputTokens: 48200,
        totalOutputTokens: 9100,
        totalRequests: 14,
        exactCount: 13,
        estimatedCount: 1,
        reconciledCount: 0,
        staleCount: 0,
        unavailableCount: 0,
      },
      requestsWithUnavailableUsage: 0,
      coverage: [],
      excludedRecordCount: 0,
    },
    activity: [],
    activityTruncated: false,
    breakdown: [],
    detail: [],
    detailTruncated: false,
    hosts: [],
    dimensionSources: [],
    timeZone: "UTC",
    queryAt: VISUAL_NOW,
  } as unknown as UsageDashboardResponse;
  return { load: async () => response } as unknown as UsageDashboardClient;
}

/** Routines made from this thread, for the side panel's Routines group. */
export function threadRoutinesClient(): AutomationClient {
  const origin = "00000000-0000-4000-8000-000000000701";
  const items = [
    automationSummaryFixture({
      id: AUTOMATION_IDS[0],
      displayName: "Friday digest",
      originThreadId: origin,
    } as never),
    automationSummaryFixture({
      id: AUTOMATION_IDS[4],
      displayName: "Check for the reply",
      originThreadId: origin,
      targetPolicy: "same-thread",
      trigger: { kind: "once", scheduledAt: "2026-08-19T09:00:00.000Z" },
      nextDueAt: "2026-08-19T09:00:00.000Z",
    } as never),
  ];
  return {
    list: async () => ({ kind: "automation-list" as const, items }),
    get: never,
    history: never,
    execute: never,
  } as unknown as AutomationClient;
}

// --- Rail ------------------------------------------------------------------

function claudeAccount(id: string, displayName: string, accent?: ClaudeAccountAccent) {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind: "claude",
    configuration: {
      kind: "claude-agent-sdk",
      binaryPath: "/opt/homebrew/bin/claude",
      authentication: "subscription",
      ...(accent === undefined ? {} : { accent }),
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: VISUAL_NOW,
    updatedAt: VISUAL_NOW,
  });
}

/** One account in each standing a ring draws: 60% left, 12% left and spent. */
const RAIL_STANDINGS = [
  {
    account: claudeAccount("10000000-0000-4000-8000-000000000001", "Claude Max"),
    status: "allowed",
    utilization: 0.4,
  },
  {
    account: claudeAccount("10000000-0000-4000-8000-000000000002", "Claude Team"),
    status: "warning",
    utilization: 0.88,
  },
  {
    account: claudeAccount("10000000-0000-4000-8000-000000000003", "Claude Lab"),
    status: "exhausted",
    utilization: 1,
  },
] as const;

export const RAIL_ACCOUNTS = RAIL_STANDINGS.map((standing) => standing.account);

/**
 * A Claude account and a Codex one, the Codex one nearer its limit: the rail's
 * foot in each way plan usage can show, the ring in Codex's hue.
 */
const RAIL_USAGE_STANDINGS = [
  {
    account: claudeAccount("30000000-0000-4000-8000-000000000001", "Claude Max"),
    status: "allowed",
    utilization: 0.4,
  },
  {
    account: decodeProviderInstance({
      id: "30000000-0000-4000-8000-000000000002",
      displayName: "Codex",
      driverKind: "codex",
      configuration: { kind: "codex-cli", binaryPath: "/opt/homebrew/bin/codex" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: VISUAL_NOW,
      updatedAt: VISUAL_NOW,
    }),
    status: "allowed",
    utilization: 0.7,
  },
] as const;

export const RAIL_USAGE_ACCOUNTS = RAIL_USAGE_STANDINGS.map((standing) => standing.account);

export function planUsageClient(
  standings: ReadonlyArray<{
    readonly account: ProviderInstance;
    readonly status: "allowed" | "warning" | "exhausted";
    readonly utilization: number;
  }> = RAIL_STANDINGS,
): ProviderUsageLimitsClient {
  const snapshot = decodeProviderUsageLimitsSnapshot({
    version: 1,
    refreshedAt: VISUAL_NOW,
    entries: standings.map(({ account, status, utilization }) => ({
      providerInstanceId: account.id,
      status: "available",
      source: "provider-runtime",
      observedAt: VISUAL_NOW,
      limits: {
        providerInstanceId: account.id,
        scope: "account",
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
        concurrency: { status: "unavailable" },
        retry: { status: "inactive" },
        quota: "available",
        source: "observed-evidence",
        confidence: "high",
        updatedAt: VISUAL_NOW,
        rateLimitWindows: [
          { window: "five_hour", status, utilization, observedAt: VISUAL_NOW },
          { window: "seven_day", status: "allowed", utilization: 0.2, observedAt: VISUAL_NOW },
        ],
      },
    })),
  });
  return { list: async () => snapshot } as unknown as ProviderUsageLimitsClient;
}

/** The plan readings of the rail-usage scene's two accounts. */
export function railUsageClient(): ProviderUsageLimitsClient {
  return planUsageClient(RAIL_USAGE_STANDINGS);
}

/**
 * Three Claude accounts in the model menu, each in a colour of its own: one
 * with room, one near its limit and one at it, so a ring of each kind stands
 * round a logo with the account's bar under it.
 */
const PICKER_USAGE_STANDINGS = [
  {
    account: claudeAccount("40000000-0000-4000-8000-000000000001", "Claude Max", "rust"),
    status: "allowed",
    utilization: 0.38,
  },
  {
    account: claudeAccount("40000000-0000-4000-8000-000000000002", "Claude Team", "teal"),
    status: "warning",
    utilization: 0.88,
  },
  {
    account: claudeAccount("40000000-0000-4000-8000-000000000003", "Claude Lab", "violet"),
    status: "exhausted",
    utilization: 1,
  },
] as const;

export const PICKER_USAGE_ACCOUNTS = PICKER_USAGE_STANDINGS.map((standing) => standing.account);

/** The plan readings of the model menu's three Claude accounts. */
export function pickerUsageClient(): ProviderUsageLimitsClient {
  return planUsageClient(PICKER_USAGE_STANDINGS);
}

/**
 * Plan windows with reset times, so Usage draws its headline, pace markers and
 * forecasts: two accounts of one service pooled (one spending slower than even,
 * one faster) and a third provider on its own row.
 */
export const USAGE_LIMIT_ACCOUNTS = [
  claudeAccount("20000000-0000-4000-8000-000000000001", "Claude Max"),
  claudeAccount("20000000-0000-4000-8000-000000000002", "Claude Team"),
  decodeProviderInstance({
    id: "20000000-0000-4000-8000-000000000003",
    displayName: "Codex",
    driverKind: "codex",
    configuration: { kind: "codex-cli", binaryPath: "/opt/homebrew/bin/codex" },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: VISUAL_NOW,
    updatedAt: VISUAL_NOW,
  }),
];

export function usageLimitsClient(observedAt: string = VISUAL_NOW): ProviderUsageLimitsClient {
  const after = (hours: number) =>
    new Date(Date.parse(observedAt) + hours * 3_600_000).toISOString();
  /** Used share and hours to reset, for the five-hour and the seven-day window. */
  const standings = [
    [0.34, 2.5, 0.2, 70],
    [0.82, 3, 0.55, 124],
    [0.12, 4, 0.7, 25],
  ] as const;
  const snapshot = decodeProviderUsageLimitsSnapshot({
    version: 1,
    refreshedAt: observedAt,
    entries: USAGE_LIMIT_ACCOUNTS.map((account, index) => {
      const [short, shortReset, week, weekReset] = standings[index] ?? standings[0];
      const window = (name: string, utilization: number, hours: number) => ({
        window: name,
        status: "allowed",
        utilization,
        resetsAt: after(hours),
        observedAt,
      });
      return {
        providerInstanceId: account.id,
        status: "available",
        source: "provider-runtime",
        observedAt,
        limits: {
          providerInstanceId: account.id,
          scope: "account",
          requests: { status: "unavailable" },
          tokens: { status: "unavailable" },
          concurrency: { status: "unavailable" },
          retry: { status: "inactive" },
          quota: "available",
          source: "observed-evidence",
          confidence: "high",
          updatedAt: observedAt,
          rateLimitWindows: [
            window("five_hour", short, shortReset),
            window("seven_day", week, weekReset),
          ],
        },
      };
    }),
  });
  return { list: async () => snapshot } as unknown as ProviderUsageLimitsClient;
}

/** A list longer than the sidebar is tall, over running and settled threads. */
export const SIDEBAR_THREADS = [
  ...Array.from({ length: 16 }, (_, index) => ({
    projectId: String(CODE_PROJECT.id),
    threadId: `sidebar-idle-${String(index)}`,
    title: `Tidy the release notes, part ${String(index + 1)}`,
    updatedAt: new Date(Date.parse(VISUAL_NOW) - (index + 2) * 3_600_000).toISOString(),
  })),
  {
    // A thread carrying every counted mark, with a long issue key and its
    // provider, so the check shows the row's whole third line at the
    // sidebar's widths.
    projectId: String(CODE_PROJECT.id),
    threadId: "sidebar-counted",
    title: "Move the phone app to the new SDK",
    updatedAt: "2026-08-18T08:40:00.000Z",
    provider: { displayName: "Codex", driverKind: "codex" },
    pullRequests: {
      items: [1205, 1204, 1203].map((number, index) => ({
        identity: {
          projectId: CODE_PROJECT.id,
          repositoryOwner: "octant",
          repositoryName: "octant",
          number,
        },
        title: `Phone app layer ${String(3 - index)}`,
        state: "open" as const,
        checks: "passing" as const,
        review: "approved" as const,
        mergeability: "mergeable" as const,
        freshness: "fresh" as const,
        readyToMerge: false,
        stack: { position: 3 - index, size: 3, ...(index === 2 ? {} : { parent: number - 1 }) },
      })),
      hiddenCount: 0,
    },
    touchedIssues: {
      items: [
        { forge: "linear" as const, identifier: "PLATFORM-12345", observedAt: VISUAL_NOW },
        { forge: "linear" as const, identifier: "PLATFORM-12346", observedAt: VISUAL_NOW },
      ],
      hiddenCount: 0,
    },
    linkedIssues: [
      {
        issue: { forge: "linear" as const, identifier: "PLATFORM-12345", issueId: "visual-issue" },
        source: "created-from" as const,
        linkedAt: decodeUtcTimestamp(VISUAL_NOW),
      },
    ],
  },
  {
    projectId: String(CODE_PROJECT.id),
    threadId: "sidebar-working",
    title: "Fix the export of wide tables",
    activity: "working" as const,
    // A working thread carries when its turn started, as the host reports it,
    // so the row says how long the turn has run.
    turnStartedAt: "2026-08-18T08:51:00.000Z",
    updatedAt: "2026-08-18T08:55:00.000Z",
    provider: { displayName: "Claude", driverKind: "claude" },
  },
  {
    projectId: String(CODE_PROJECT.id),
    threadId: "sidebar-settled-1",
    title: "Add a shortcut for the board",
    shelf: "completed" as const,
    updatedAt: "2026-08-18T07:00:00.000Z",
  },
  {
    projectId: String(CODE_PROJECT.id),
    threadId: "sidebar-settled-2",
    title: "Check the retry limits",
    shelf: "completed" as const,
    updatedAt: "2026-08-17T07:00:00.000Z",
  },
];

// --- Settings usage --------------------------------------------------------

export const USAGE_LEDGER = {
  records: [
    {
      reconciliationId: "rec-1",
      subject: { aggregateType: "thread.text", aggregateId: "thread-1" },
      providerInstanceId: "provider-1",
      modelId: "gpt-4o",
      requestShape: THREAD_PROTOCOL.textTurn,
      quality: "exact",
      inputTokens: 1200,
      outputTokens: 450,
      plannedInputTokens: 1150,
      varianceTokens: 50,
      attribution: [{ category: "conversation", plannedTokens: 1150, quality: "exact" }],
      observedAt: "2026-08-17T12:00:00.000Z",
    },
  ],
  totals: {
    totalInputTokens: 48200,
    totalOutputTokens: 9100,
    totalRequests: 14,
    exactCount: 13,
    estimatedCount: 1,
    reconciledCount: 0,
    staleCount: 0,
    unavailableCount: 0,
  },
  byProvider: [],
  byCategory: [],
  byDay: [
    ["2026-08-14", 8200, 1500, 3],
    ["2026-08-15", 12400, 2300, 4],
    ["2026-08-17", 27600, 5300, 7],
  ].map(([day, input, output, requests]) => ({
    bucketStart: `${String(day)}T00:00:00.000Z`,
    inputTokens: input,
    outputTokens: output,
    requestCount: requests,
    exactCount: requests,
    estimatedCount: 0,
    reconciledCount: 0,
    staleCount: 0,
    unavailableCount: 0,
  })),
  byWeek: [],
  cumulative: [],
  topConsumers: [],
  hasMore: false,
  queryAt: VISUAL_NOW,
  latencyStats: { measurements: [] },
};

// --- Provider usage history ------------------------------------------------

/** The same history on a plan: every request is counted and none has a price. */
export function unpricedUsageHistoryFixture(): LocalUsageHistoryResponse {
  const priced = localUsageHistoryFixture();
  const without = <Row extends { readonly cost: LocalUsageHistoryResponse["cost"] }>(row: Row) => ({
    ...row,
    cost: {
      pricedRecordCount: 0,
      unpricedRecordCount: row.cost.pricedRecordCount + row.cost.unpricedRecordCount,
    },
  });
  const { uncachedInputTokens: _withheld, ...totals } = priced.totals;
  return decodeLocalUsageHistoryResponse({
    ...without(priced),
    totals: {
      ...totals,
      componentCoverage: {
        ...totals.componentCoverage,
        uncachedInput: { measured: 30, total: totals.requestCount },
      },
    },
    providers: priced.providers.map(without),
    models: priced.models.map(without),
    days: priced.days.map(without),
    dailyTotals: priced.dailyTotals.map(without),
    coverage: priced.coverage.map((source) => ({ ...source, status: "partial" })),
  });
}

/**
 * Fixed local provider history: two providers over six days, so the chart
 * stacks bars. Claude Code's last day was counted and has no price, so that
 * day's cost is only partly known.
 */
export function localUsageHistoryFixture(): LocalUsageHistoryResponse {
  const totalsFor = (tokens: number, sessions: number) => ({
    inputTokens: Math.round(tokens * 0.8),
    outputTokens: Math.round(tokens * 0.2),
    totalTokens: tokens,
    requestCount: sessions * 4,
    sessionCount: sessions,
    cacheReadInputTokens: Math.round(tokens * 0.4),
    uncachedInputTokens: Math.round(tokens * 0.4),
    componentCoverage: {
      uncachedInput: { measured: sessions * 4, total: sessions * 4 },
      cacheRead: { measured: sessions * 4, total: sessions * 4 },
      cacheWrite: { measured: 0, total: sessions * 4 },
      reasoning: { measured: 0, total: sessions * 4 },
    },
  });
  const costFor = (usd: number, unpricedTokens = 0) => ({
    apiEstimateUsd: usd,
    pricedRecordCount: 4,
    unpricedRecordCount: unpricedTokens === 0 ? 0 : 8,
  });
  const lastDay = "2026-08-17";
  const days = ["2026-08-12", "2026-08-13", "2026-08-14", "2026-08-15", "2026-08-16", lastDay];
  const codex = [120_000, 340_000, 90_000, 410_000, 100_000, 120_000];
  const claude = [80_000, 150_000, 260_000, 120_000, 300_000];
  const claudeUnpriced = 140_000;
  const dayRows = (providerKey: string, tokens: ReadonlyArray<number>) =>
    tokens.map((value, index) => ({
      day: days[index],
      providerKey,
      totals: totalsFor(value, 2),
      cost: costFor(value / 100_000),
    }));
  const sum = (tokens: ReadonlyArray<number>) => tokens.reduce((total, value) => total + value, 0);
  const provider = (
    key: string,
    label: string,
    tokens: ReadonlyArray<number>,
    unpricedTokens = 0,
  ) => ({
    key,
    label,
    providerKey: key,
    totals: totalsFor(sum(tokens) + unpricedTokens, 10),
    cost: costFor(sum(tokens) / 100_000, unpricedTokens),
  });
  const model = (
    providerKey: string,
    label: string,
    tokens: ReadonlyArray<number>,
    unpricedTokens = 0,
  ) => ({
    ...provider(providerKey, label, tokens, unpricedTokens),
    key: `${providerKey}/${label}`,
  });
  return decodeLocalUsageHistoryResponse({
    source: "local-provider-history",
    from: "2026-08-12T00:00:00.000Z",
    to: VISUAL_NOW,
    timeZone: "UTC",
    queryAt: VISUAL_NOW,
    totals: totalsFor(sum(codex) + sum(claude) + claudeUnpriced, 20),
    cost: costFor((sum(codex) + sum(claude)) / 100_000, claudeUnpriced),
    providers: [
      provider("codex", "Codex", codex),
      provider("claude-code", "Claude Code", claude, claudeUnpriced),
    ],
    models: [
      model("codex", "gpt-5.6-sol", codex.slice(0, 3)),
      model("claude-code", "claude-opus-5-5", claude, claudeUnpriced),
      model("codex", "gpt-5.6-luna", codex.slice(3)),
    ],
    days: [
      ...dayRows("codex", codex),
      ...dayRows("claude-code", claude),
      {
        day: lastDay,
        providerKey: "claude-code",
        totals: totalsFor(claudeUnpriced, 2),
        cost: { pricedRecordCount: 0, unpricedRecordCount: 8 },
      },
    ],
    dailyTotals: days.map((day, index) => {
      const unpricedTokens = day === lastDay ? claudeUnpriced : 0;
      const pricedTokens = (codex[index] ?? 0) + (claude[index] ?? 0);
      return {
        day,
        providerKey: "all",
        totals: totalsFor(pricedTokens + unpricedTokens, 4),
        cost: costFor(pricedTokens / 100_000, unpricedTokens),
      };
    }),
    coverage: [
      {
        sourceKind: "codex",
        sourceInstallationId: "local-1",
        status: "ready",
        scannedFileCount: 10,
        acceptedRecordCount: 40,
        omittedRecordCount: 0,
        truncated: false,
        hasMore: false,
        detail: "Local Codex sessions on this Mac.",
      },
    ],
  });
}

// --- Subagent progress -----------------------------------------------------

const SUBAGENT_RUN_PREFIX = "0b9d3f40-5a52-4a1e-8c11-00000000000";

export function subagentEntry(
  index: number,
  fields: {
    readonly role: string;
    readonly task: string;
    readonly lifecycleStatus: "running" | "waiting" | "completed";
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly latestStep?: NonNullable<AgentHierarchyInputEntry["latestStep"]>;
  },
): AgentHierarchyInputEntry {
  return {
    runId: `${SUBAGENT_RUN_PREFIX}${index}`,
    executionKind: "octant-managed",
    usageQuality: "provider-reported",
    resultAcknowledgement: { required: false, acknowledged: false },
    version: 2,
    ...fields,
  };
}

/** The first turn started at 08:50; every run below began after it. */
export const SUBAGENT_TURN_STARTED_AT = "2026-08-18T08:50:00.000Z";

/** One working (3m 30s so far at the fixed clock) and one finished (48s) child. */
export const SUBAGENT_ROW_ENTRIES: ReadonlyArray<AgentHierarchyInputEntry> = [
  subagentEntry(1, {
    role: "research",
    task: "Map where the composer reads its subagents",
    lifecycleStatus: "running",
    createdAt: "2026-08-18T08:56:30.000Z",
    updatedAt: "2026-08-18T08:59:50.000Z",
    latestStep: { toolName: "Grep", summary: "ThreadSubagentsContext in apps/web/src" },
  }),
  subagentEntry(2, {
    role: "review",
    task: "Check the retry button against the design",
    lifecycleStatus: "completed",
    createdAt: "2026-08-18T08:52:00.000Z",
    updatedAt: "2026-08-18T08:52:48.000Z",
  }),
];

/** A finished child whose generation-1 delivery shows as a quiet line, worked 1m 12s. */
export const SUBAGENT_RESULT_ENTRY: AgentHierarchyInputEntry = subagentEntry(3, {
  role: "research",
  task: "List the call sites of the retry policy",
  lifecycleStatus: "completed",
  createdAt: "2026-08-18T08:53:00.000Z",
  updatedAt: "2026-08-18T08:54:12.000Z",
});

export const SUBAGENT_RESULT_DELIVERY = [
  "A subagent you delegated has finished.",
  "",
  "Subagent: research (6e1c0f3a-1111-4a7b-9c11-aaaaaaaaaaaa/haiku)",
  `Run: ${SUBAGENT_RUN_PREFIX}3 (generation 1)`,
  "Task: List the call sites of the retry policy",
  "",
  "Result:",
  "Four call sites, all in the server's agent run package.",
].join("\n");

/** Three working children, the first with a title long enough to be cut at 760. */
export const SUBAGENT_TRAY_ENTRIES: ReadonlyArray<AgentHierarchyInputEntry> = [
  subagentEntry(4, {
    role: "research",
    task: "Trace how the folded composer card decides which working subagents to name in its head, and report every place that reads the parent summary",
    lifecycleStatus: "running",
    createdAt: "2026-08-18T08:50:30.000Z",
    updatedAt: "2026-08-18T08:59:00.000Z",
  }),
  subagentEntry(5, {
    role: "implementation",
    task: "Add the run-time slot",
    lifecycleStatus: "running",
    createdAt: "2026-08-18T08:54:00.000Z",
    updatedAt: "2026-08-18T08:59:00.000Z",
  }),
  subagentEntry(6, {
    role: "review",
    task: "Review the diff",
    lifecycleStatus: "running",
    createdAt: "2026-08-18T08:57:00.000Z",
    updatedAt: "2026-08-18T08:59:00.000Z",
  }),
  subagentEntry(7, {
    role: "review",
    task: "Check the release notes",
    lifecycleStatus: "waiting",
    createdAt: "2026-08-18T08:58:00.000Z",
    updatedAt: "2026-08-18T08:59:00.000Z",
  }),
];

/** A host read that has answered with these children and nothing else. */
export function subagentsRead(
  entries: ReadonlyArray<AgentHierarchyInputEntry>,
): ChildRunStatusController {
  return {
    status: "ready",
    entries,
    observations: [],
    observationsTruncated: false,
    summary: buildChildRunStatusSummary(entries),
    reconnecting: false,
    busy: false,
    errorMessage: undefined,
    stopAll: async () => false,
    cancelRun: async () => false,
    acknowledge: async () => undefined,
    refresh: () => undefined,
  };
}

const FIRST_RUN_PROVIDERS = [
  // Registry order as a host that recorded them in scan order might hold it:
  // the one that works is not first.
  { driverKind: "opencode", displayName: "OpenCode", enabled: false, installed: true },
  { driverKind: "pi", displayName: "Pi", enabled: false, installed: false },
  { driverKind: "claude", displayName: "Claude Code", enabled: true, installed: true },
  { driverKind: "codex", displayName: "Codex", enabled: true, installed: true },
  { driverKind: "gemini-cli", displayName: "Gemini CLI", enabled: false, installed: false },
  { driverKind: "kimi-code", displayName: "Kimi Code", enabled: false, installed: false },
  { driverKind: "qwen-code", displayName: "Qwen Code", enabled: false, installed: false },
  { driverKind: "devin", displayName: "Devin", enabled: false, installed: false },
  { driverKind: "cline", displayName: "Cline", enabled: false, installed: false },
].map((provider, index) => ({
  ...provider,
  id: `00000000-0000-4000-8000-0000000005${String(index).padStart(2, "0")}`,
  binaryPath: `/opt/octant-example/bin/${provider.driverKind}`,
}));

/**
 * One account works, one needs sign-in and one installed runtime is off.
 */
export const FIRST_RUN_SETUP = {
  instances: FIRST_RUN_PROVIDERS.map(
    (provider) =>
      ({
        id: provider.id,
        displayName: provider.displayName,
        driverKind: provider.driverKind,
        enabled: provider.enabled,
        configuration: { binaryPath: provider.binaryPath },
      }) as unknown as ProviderInstance,
  ),
  observedByInstance: new Map(
    FIRST_RUN_PROVIDERS.filter((provider) => provider.enabled).map((provider) => [
      provider.id as ProviderInstanceId,
      {
        instanceId: provider.id,
        readiness: provider.driverKind === "codex" ? "unauthenticated" : "ready",
        processState: "running",
        models: [{ id: "model", displayName: "Model" }],
        capabilities: {},
        observedAt: "2026-08-18T09:00:00.000Z",
      } as unknown as ProviderObservedState,
    ]),
  ),
  discoverySnapshot: undefined,
  busy: false,
  credentialManagementAvailable: true,
  probingIds: new Set<ProviderInstanceId>(),
  onCreate: async () => false,
  onCreateClaude: async () => false,
  onCreateAcpAgent: async () => false,
  onProbe: async () => false,
  onBeginProviderAuthentication: async () => undefined,
  onCompleteProviderAuthentication: async () => "failed" as const,
  onUpdateProviderCli: async () => false,
};

const FIRST_RUN_DISCOVERY = {
  scanning: false,
  snapshot: {
    status: "completed",
    candidates: FIRST_RUN_PROVIDERS.filter((provider) => provider.installed),
    searchedDirectories: FIRST_RUN_PROVIDERS.map((provider) => ({
      driverKind: provider.driverKind,
      directories: ["/opt/octant-example/bin"],
    })),
  } as unknown as DiscoverySnapshot,
};

export const FIRST_RUN_READINESS = summarizeFirstRunReadiness({
  providerStatus: "ready",
  instances: FIRST_RUN_SETUP.instances,
  observedByInstance: FIRST_RUN_SETUP.observedByInstance,
  discovery: FIRST_RUN_DISCOVERY,
});

/** The same computer with every provider off: nothing can answer yet. */
export const FIRST_RUN_SETUP_WITHOUT_PROVIDER = {
  ...FIRST_RUN_SETUP,
  instances: FIRST_RUN_SETUP.instances.map((instance) => ({ ...instance, enabled: false })),
  observedByInstance: new Map<ProviderInstanceId, ProviderObservedState>(),
};

export const FIRST_RUN_READINESS_WITHOUT_PROVIDER = summarizeFirstRunReadiness({
  providerStatus: "ready",
  instances: FIRST_RUN_SETUP_WITHOUT_PROVIDER.instances,
  observedByInstance: FIRST_RUN_SETUP_WITHOUT_PROVIDER.observedByInstance,
  discovery: FIRST_RUN_DISCOVERY,
});

/** A new computer: the scan ran and found nothing, and no account is set up. */
export const FIRST_RUN_SETUP_NEW_COMPUTER = {
  ...FIRST_RUN_SETUP_WITHOUT_PROVIDER,
  instances: [],
  discoverySnapshot: { ...FIRST_RUN_DISCOVERY.snapshot, candidates: [] },
};

export const FIRST_RUN_READINESS_NEW_COMPUTER = summarizeFirstRunReadiness({
  providerStatus: "ready",
  instances: [],
  observedByInstance: new Map(),
  discovery: { scanning: false, snapshot: FIRST_RUN_SETUP_NEW_COMPUTER.discoverySnapshot },
});

// --- Model picker ----------------------------------------------------------

const PICKER_CAPABILITIES = {
  streaming: "supported",
  resume: "unavailable",
  interruption: "supported",
  approvals: "supported",
  userQuestions: "supported",
  reasoning: "unavailable",
  usage: "supported",
  toolActivity: "supported",
  fileChanges: "unavailable",
  diffs: "unavailable",
  taskProgress: "supported",
  nativeChildAgents: "unavailable",
  harnessAutoReview: "unsupported",
  nativeAttachments: "unavailable",
  nativeWebResearch: "unavailable",
  appManagedTools: "supported",
  citations: "unavailable",
} as const;

function pickerModel(id: string, displayName: string) {
  return {
    id,
    displayName,
    source: "discovered",
    verification: "verified",
    reasoning: "unavailable",
    inputModalities: ["text"],
    options: [],
  };
}

const PICKER_MODEL_NAMES = [
  "Claude Opus 4",
  "Claude Sonnet 4",
  "Claude Haiku 4",
  "Claude Opus 3.7",
  "Claude Sonnet 3.7",
  "Claude Sonnet 3.5",
  "Claude Haiku 3.5",
] as const;

/**
 * One account listing `count` models (at most seven), each with reasoning
 * levels, beside a second provider: the picker's list as short as three models
 * and as long as seven. With `claudes`, each of those accounts lists them.
 */
export function modelPickerCatalog(
  count: number,
  claudes: ReadonlyArray<ProviderInstance> = [
    claudeAccount("30000000-0000-4000-8000-000000000001", "Claude Code"),
  ],
) {
  const codex = USAGE_LIMIT_ACCOUNTS[2];
  const effort = {
    kind: "selection",
    id: "effort",
    displayName: "Effort",
    values: ["low", "medium", "high", "xhigh", "max", "ultra"],
  };
  const observed = (instance: ProviderInstance, models: ReadonlyArray<object>) =>
    [
      instance.id,
      decodeProviderObservedState({
        instanceId: instance.id,
        readiness: "ready",
        processState: "running",
        models,
        capabilities: PICKER_CAPABILITIES,
        observedAt: VISUAL_NOW,
        lastSuccessfulProbeAt: VISUAL_NOW,
      }),
    ] as const;
  const claudeModels = PICKER_MODEL_NAMES.slice(0, count).map((name) => ({
    ...pickerModel(name.toLowerCase().replaceAll(" ", "-"), name),
    options: [effort],
  }));
  const codexModels = [pickerModel("gpt-5", "GPT-5"), pickerModel("gpt-5-mini", "GPT-5 mini")];
  return buildModelPickerGroups({
    instances: codex === undefined ? claudes : [...claudes, codex],
    observedByInstance: new Map([
      ...claudes.map((claude) => observed(claude, claudeModels)),
      ...(codex === undefined ? [] : [observed(codex, codexModels)]),
    ]),
    mode: THREAD_ROUTE.checkout,
  });
}

/** Two ready providers and the models each one named. */
export function providersWithModels() {
  const claude = claudeAccount("30000000-0000-4000-8000-000000000001", "Claude Code");
  const codex = USAGE_LIMIT_ACCOUNTS[2] ?? claude;
  const observed = (instance: ProviderInstance, models: ReadonlyArray<object>) =>
    [
      instance.id,
      decodeProviderObservedState({
        instanceId: instance.id,
        readiness: "ready",
        processState: "running",
        models,
        capabilities: PICKER_CAPABILITIES,
        observedAt: VISUAL_NOW,
        lastSuccessfulProbeAt: VISUAL_NOW,
      }),
    ] as const;
  return {
    claude,
    codex,
    instances: [claude, codex],
    observedByInstance: new Map([
      observed(claude, [
        pickerModel("claude-opus-4", "Claude Opus 4"),
        pickerModel("claude-sonnet-4", "Claude Sonnet 4"),
        pickerModel("claude-haiku-4", "Claude Haiku 4"),
      ]),
      observed(codex, [pickerModel("gpt-5", "GPT-5"), pickerModel("gpt-5-mini", "GPT-5 mini")]),
    ]),
  };
}

/** Those providers as the composer's model picker lists them. */
export function modelPickerGroups() {
  const { instances, observedByInstance } = providersWithModels();
  return buildModelPickerGroups({ instances, observedByInstance, mode: THREAD_ROUTE.checkout });
}
