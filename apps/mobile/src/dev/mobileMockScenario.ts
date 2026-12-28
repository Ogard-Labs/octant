import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  THREAD_ROUTE,
  THREAD_COMMAND_PATH,
  readThreadCommandKind,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { getDefaultToken } from "@octant/theme/tokens";
import {
  decodeAggregateVersion,
  decodeShellSettingsReplacement,
  decodeUtcTimestamp,
  SHELL_SETTINGS_PATH,
  type ShellSettingsReading,
} from "@octant/contracts";
import { parseUnifiedDiff } from "@octant/domain";
import { REPLY_DETAIL_LEVELS } from "@octant/domain/reply-detail-policy";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { decodeTodoCommand, decodeTodoListView } from "@octant/contracts/todos";
import {
  applyTodoEvent,
  decideTodoCommand,
  todosInOrder,
  type TodoRecord,
} from "@octant/domain/todo-policy";
import {
  FOLLOW_UP_BLOCK_LANGUAGE,
  decodeFolderlessThreadBootstrap,
  decodeThreadWithoutFolder,
  decodeThreadWithCheckout,
  decodeFolderlessThreadView,
  decodeCheckoutThreadBootstrap,
  decodeCodeBoardView,
  decodeCodeCheckoutIdentity,
  decodeThreadWithFolderGrant,
  decodeFolderThreadBootstrap,
  decodeProjectBootstrap,
  decodeProviderInstance,
  decodeProviderModelId,
  decodeProviderRegistrySnapshot,
  type ThreadWithoutFolder,
  type FolderlessThreadView,
  type ThreadWithCheckout,
  type ThreadWithFolderGrant,
  type Thread,
  type ProviderInstanceId,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { MobileHostRegistration } from "../hosts/HostRegistry";

import {
  MOCK_WORKING_TREE_DIFF,
  mockCheckoutEnvironment,
  mockGitHistory,
  mockLocalServers,
  mockUsageQuery,
} from "./mobileMockThreadPanes";
import { createMockIssues } from "./mobileMockIssues";
import { createMockAutomations } from "./mobileMockAutomations";
import { createMockProjects } from "./mobileMockProjects";
import { createMockCodeCommit } from "./mobileMockCodeCommit";
import { createMockPullRequests } from "./mobileMockPullRequests";
import { createMockMessageQueue } from "./mobileMockSteering";
import { createMockUsageHistory } from "./mobileMockUsageHistory";
import { createMockThreadMoves } from "./mobileMockMove";
import { createMockThreadSharing } from "./mobileMockThreadSharing";
import { createMockGoals } from "./mobileMockGoals";
import { createMockSideChats } from "./mobileMockSideChats";
import { mockArtifactLibrary } from "./mobileMockArtifacts";
import { createMockThreadFolders } from "./mobileMockThreadFolders";
import { sampleClock, type SampleClock } from "./sampleClock";
import {
  resolveMobileMockScenario,
  type MobileMockScenario,
  type MobileMockScenarioId,
} from "./mobileMockScenarioId";

export { resolveMobileMockScenario };
export type { MobileMockScenario, MobileMockScenarioId };

/** A 24-pixel drawing of a dark screen, standing in for an attachment's picture. */
const MOCK_ATTACHMENT_PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAIAAABvFaqvAAAAOUlEQVR42mMwsXKjCmIYNYiwQRLSilRBg9mguAX/CaKRbtDgi7WKhj5SEY0NGlJhNEAGDeNihEIEAAbsd+ik2rVKAAAAAElFTkSuQmCC";

const PROVIDER_ID = "10000000-0000-4000-8000-000000000001" as ProviderInstanceId;
const MODEL_ID = "balanced";
/** The sample account's models, so the model picker has a choice to show. */
const SAMPLE_MODELS = [
  { id: MODEL_ID, displayName: "Balanced" },
  { id: "fast", displayName: "Fast" },
  { id: "thorough", displayName: "Thorough" },
] as const;
const PROJECT_ID = "20000000-0000-4000-8000-000000000001";
const CHECKOUT_PROJECT_ID = "20000000-0000-4000-8000-000000000002";
const BINDING_ID = "30000000-0000-4000-8000-000000000001";
const STUDIO_HOST_ID = "11111111-1111-4111-8111-111111111111";
const MACBOOK_HOST_ID = "22222222-2222-4222-8222-222222222222";
const DEVBOX_HOST_ID = "33333333-3333-4333-8333-333333333333";
const FOLDERLESS_THREAD_ID = "40000000-0000-4000-8000-000000000001";
const FOLDERLESS_WAITING_ID = "40000000-0000-4000-8000-000000000002";
const FOLDER_THREAD_ID = "50000000-0000-4000-8000-000000000001";
const CHECKOUT_THREAD_ID = "60000000-0000-4000-8000-000000000001";
const CHECKOUT_RESUME_THREAD_ID = "60000000-0000-4000-8000-000000000002";
const FOLDERLESS_EARLIER_ID = "40000000-0000-4000-8000-000000000003";
const FOLDER_WEEK_ID = "50000000-0000-4000-8000-000000000002";
/**
 * How many earlier turns the review checkout thread holds before its newest one:
 * more than the phone's first page, so a message search hit in an old turn
 * opens an earlier page with Jump to latest.
 */
const CHECKOUT_EARLIER_TURNS = 24;
/** The old checkout turn the preview's search finds ("keychain"). */
const CHECKOUT_SEARCHABLE_TURN = 3;
const CHECKOUT_ID = "70000000-0000-4000-8000-000000000001";
const REPOSITORY_ID = `repo_${"a".repeat(64)}`;
const SAMPLE_REPOSITORY = "acme/octant";
const REVIEW_BRANCH = "feature/mobile-review-loop";
const SYNC_BRANCH = "feature/sync-worker";
/**
 * The pull request each seeded checkout thread delivers, as the Pull requests list
 * has it, so Home, Threads and Pull requests agree on its number and state.
 */
const SAMPLE_DELIVERIES: Readonly<
  Record<
    string,
    {
      readonly number: number;
      readonly branch: string;
      readonly checks: "passing" | "failing";
      readonly review: "approved" | "pending";
    }
  >
> = {
  [CHECKOUT_THREAD_ID]: {
    number: 812,
    branch: REVIEW_BRANCH,
    checks: "passing",
    review: "approved",
  },
  [CHECKOUT_RESUME_THREAD_ID]: {
    number: 815,
    branch: SYNC_BRANCH,
    checks: "failing",
    review: "pending",
  },
};

/** Where the sample stream was cut, repeated to the end of the reply. */
const STREAMED_PIECE_LENGTHS = [4, 9, 23, 41, 7, 30] as const;

/**
 * A Code reply as a computer keeps it: one piece of text per stretch the
 * provider streamed, cut wherever the stream was, so in the middle of a line,
 * a word or a fence. A surface puts them back together with nothing between.
 */
function streamedPieces(reply: string): ReadonlyArray<string> {
  const pieces: string[] = [];
  let from = 0;
  for (let step = 0; from < reply.length; step += 1) {
    const size = STREAMED_PIECE_LENGTHS[step % STREAMED_PIECE_LENGTHS.length] ?? reply.length;
    pieces.push(reply.slice(from, from + size));
    from += size;
  }
  return pieces;
}

/** What the sample computer answers in place of an agent, in the words a person reads. */
function sampleReply(prompt: string): string {
  return `This is a sample reply to "${prompt}". Connect your own computer and its agent answers here.`;
}

const folderlessSettings = (updatedAt: string) =>
  ({
    defaultProviderInstanceId: PROVIDER_ID,
    defaultModelId: MODEL_ID,
    defaultResearchEnabled: false,
    defaultResearchRouting: "automatic",
    defaultPersonalityInstructions: "Be direct and practical.",
    version: 1,
    updatedAt,
  }) as const;

const checkoutSettings = (updatedAt: string) =>
  ({
    defaultExecutionPolicy: "approval-gated",
    defaultPermissionPersistence: "current-session",
    version: 1,
    updatedAt,
  }) as const;

const capabilities = {
  streaming: "supported",
  resume: "supported",
  interruption: "supported",
  approvals: "supported",
  userQuestions: "supported",
  reasoning: "supported",
  usage: "supported",
  toolActivity: "supported",
  fileChanges: "supported",
  diffs: "supported",
  taskProgress: "supported",
  nativeChildAgents: "unavailable",
  harnessAutoReview: "unsupported",
  nativeAttachments: "supported",
  nativeWebResearch: "unsupported",
  appManagedTools: "supported",
  citations: "supported",
} as const;

/**
 * The mock host's answer to a row action (snooze, wake, put away, reopen, pin):
 * it changes the thread as the real host's journal would and returns the
 * updated thread, so the phone's shelves can be seen working in the preview.
 */
function applyMockRest<T extends { readonly id: unknown; readonly version: number }>(
  commands: (typeof THREAD_COMMAND)[keyof typeof THREAD_COMMAND],
  threads: T[],
  command: {
    readonly kind?: string;
    readonly threadId?: string;
    readonly until?: string;
    readonly pinned?: boolean;
    readonly autoSettle?: "default" | "never";
    readonly lifecycle?: "active" | "archived";
  },
  decode: (value: unknown) => T,
  at: string,
): T | undefined {
  // The Never choice is a standing choice, not a rest: only it changes.
  if (command.kind === commands.setAutoSettle && command.threadId !== undefined) {
    const index = threads.findIndex((thread) => String(thread.id) === command.threadId);
    const current = threads[index];
    if (current === undefined) return undefined;
    const { autoSettle: _lifted, ...withoutChoice } = current as T & {
      readonly autoSettle?: unknown;
    };
    const next = decode({
      ...withoutChoice,
      ...(command.autoSettle === "never" ? { autoSettle: "never" } : {}),
      version: current.version + 1,
    });
    threads[index] = next;
    return next;
  }
  if (command.kind === commands.changeLifecycle && command.lifecycle !== undefined) {
    const index = threads.findIndex((thread) => String(thread.id) === command.threadId);
    const current = threads[index];
    if (current === undefined) return undefined;
    const next = decode({ ...current, lifecycle: command.lifecycle, version: current.version + 1 });
    threads[index] = next;
    return next;
  }
  const verb = (["snooze", "wake", "complete", "reopen", "pin"] as const).find(
    (action) => commands[action] === command.kind,
  );
  if (verb === undefined || command.threadId === undefined) return undefined;
  const index = threads.findIndex((thread) => String(thread.id) === command.threadId);
  const current = threads[index];
  if (current === undefined) return undefined;
  const {
    snooze: _snooze,
    completedAt: _completedAt,
    ...rest
  } = current as T & {
    readonly snooze?: unknown;
    readonly completedAt?: unknown;
  };
  const kept = current as T & { readonly snooze?: unknown; readonly completedAt?: unknown };
  const next = decode({
    ...(verb === "snooze" || verb === "complete" || verb === "pin" ? kept : rest),
    ...(verb === "wake" && kept.completedAt !== undefined ? { completedAt: kept.completedAt } : {}),
    ...(verb === "reopen" && kept.snooze !== undefined ? { snooze: kept.snooze } : {}),
    ...(verb === "snooze" && command.until !== undefined
      ? { snooze: { until: command.until, at } }
      : {}),
    ...(verb === "complete" ? { completedAt: at, pinned: false } : {}),
    ...(verb === "pin" ? { pinned: command.pinned === true } : {}),
    version: current.version + 1,
  });
  threads[index] = next;
  return next;
}

function createFolderlessThread(input: {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly earlier: string;
}): ThreadWithoutFolder {
  return decodeThreadWithoutFolder({
    id: input.id,
    title: input.title,
    lifecycle: "active",
    providerInstanceId: PROVIDER_ID,
    modelId: MODEL_ID,
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be direct and practical.",
    version: 3,
    createdAt: input.updatedAt < input.earlier ? input.updatedAt : input.earlier,
    updatedAt: input.updatedAt,
  });
}

function createFolderlessView(
  thread: ThreadWithoutFolder,
  rich: boolean,
  clock: SampleClock,
): FolderlessThreadView {
  if (!rich) {
    return decodeFolderlessThreadView({
      thread,
      turns: [],
      lastSequence: 0,
      contents: [],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 1,
      followUpVersion: 1,
    });
  }

  const encoder = new TextEncoder();
  const prompt = {
    contentId: "81000000-0000-4000-8000-000000000001",
    role: "user" as const,
    body: "Look over the phone app before the beta and tell me what still needs work.",
    digest: "1".repeat(64),
  };
  const reply = {
    contentId: "81000000-0000-4000-8000-000000000002",
    role: "assistant" as const,
    body: "The app is close. Two things are left before the beta: the review screen's colours in dark mode, and the thread list at the largest text size.",
    digest: "2".repeat(64),
  };
  const reference = (content: {
    readonly contentId: string;
    readonly digest: string;
    readonly body: string;
  }) => ({
    contentId: content.contentId,
    digest: content.digest,
    byteLength: encoder.encode(content.body).byteLength,
  });
  // The conversation is one finished turn, as the computer journals it, so a
  // message sent here lists after it: the phone orders a turn's messages
  // before any it cannot place in a turn.
  const turnId = "8b000000-0000-4000-8000-000000000001";
  return decodeFolderlessThreadView({
    thread,
    turns: [
      {
        id: turnId,
        threadId: thread.id,
        sequence: 1,
        userMessageRef: reference(prompt),
        attachmentIds: [],
        attempts: [
          {
            id: "8b000000-0000-4000-8000-000000000002",
            turnId,
            threadId: thread.id,
            providerInstanceId: thread.providerInstanceId,
            providerSessionId: "8b000000-0000-4000-8000-000000000003",
            modelId: thread.modelId,
            contextManifestId: "8b000000-0000-4000-8000-000000000004",
            outcome: "completed",
            responseRefs: [reference(reply)],
            citationIds: [],
            createdAt: clock.earlier,
            updatedAt: clock.ago(20),
          },
        ],
        createdAt: clock.earlier,
      },
    ],
    lastSequence: 8,
    contents: [
      { ...prompt, byteLength: reference(prompt).byteLength },
      {
        ...reply,
        byteLength: reference(reply).byteLength,
        parts: [
          {
            kind: "reasoning",
            text: "Reading the open pull requests and the last test run before suggesting what to fix first.",
          },
          {
            kind: "tool",
            name: "read_file",
            status: "done",
            summary: "src/pulls/PullRequestsScreen.tsx",
          },
          { kind: "tool", name: "search", status: "done", summary: "9 matches for dark mode" },
          { kind: "tool", name: "run_tests", status: "done", summary: "214 tests passed" },
          {
            kind: "markdown",
            text: "## Before the beta\n\n- Fix the review screen's colours in dark mode\n- Check the thread list at the largest text size\n- Everything else passed its tests",
          },
        ],
      },
    ],
    attachments: [
      {
        id: "82000000-0000-4000-8000-000000000001",
        threadId: thread.id,
        displayName: "review-screen-dark.png",
        mediaType: "image/png",
        byteLength: 128_000,
        digest: "3".repeat(64),
        status: "finalized",
        createdAt: clock.earlier,
      },
    ],
    citations: [],
    workItems: [
      {
        id: "83000000-0000-4000-8000-000000000001",
        threadId: thread.id,
        title: "Fix the review screen's colours in dark mode",
        detail: "Added and removed lines are hard to tell apart on the dark background.",
        status: "in-progress",
        position: 0,
        origin: "agent",
        version: 2,
        createdAt: clock.earlier,
        updatedAt: clock.ago(20),
      },
      {
        id: "83000000-0000-4000-8000-000000000002",
        threadId: thread.id,
        title: "Check the thread list at the largest text size",
        status: "pending",
        position: 1,
        origin: "user",
        version: 1,
        createdAt: clock.ago(20),
        updatedAt: clock.ago(20),
      },
    ],
    workListVersion: 3,
    followUpVersion: 2,
    followUp: {
      threadId: thread.id,
      state: "open",
      origin: "manual",
      reason: "Confirm the beta checklist before Friday.",
      triggerSequence: 8,
      acknowledgedThroughSequence: 0,
      createdAt: clock.ago(20),
    },
  });
}

function createFolderThread(
  clock: SampleClock,
  input: {
    readonly id?: string | undefined;
    readonly projectId?: string | undefined;
    readonly title?: string | undefined;
    readonly providerInstanceId?: string | undefined;
    readonly modelId?: string | undefined;
    readonly updatedAt?: string | undefined;
  } = {},
): ThreadWithFolderGrant {
  const updatedAt = input.updatedAt ?? clock.now;
  return decodeThreadWithFolderGrant({
    id: input.id ?? FOLDER_THREAD_ID,
    projectId: input.projectId ?? PROJECT_ID,
    title: input.title ?? "Travel launch checklist",
    lifecycle: "active",
    providerInstanceId: input.providerInstanceId ?? PROVIDER_ID,
    modelId: input.modelId ?? MODEL_ID,
    bindingRevisionId: BINDING_ID,
    version: 2,
    createdAt: updatedAt < clock.earlier ? updatedAt : clock.earlier,
    updatedAt,
  });
}

function createCheckoutThread(
  clock: SampleClock,
  lifecycle: "active" | "waiting" = "active",
  input: {
    readonly id?: string;
    readonly title?: string;
    readonly updatedAt?: string;
    readonly executionPolicy?: ThreadWithCheckout["executionPolicy"];
  } = {},
): ThreadWithCheckout {
  const updatedAt = input.updatedAt ?? clock.now;
  const id = input.id ?? CHECKOUT_THREAD_ID;
  return {
    id,
    projectId: CHECKOUT_PROJECT_ID,
    bindingRevisionId: BINDING_ID,
    repositoryId: REPOSITORY_ID,
    checkoutId: CHECKOUT_ID,
    title: input.title ?? "Polish the mobile review loop",
    lifecycle,
    providerInstanceId: PROVIDER_ID,
    modelId: MODEL_ID,
    executionPolicy: input.executionPolicy ?? "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: SAMPLE_DELIVERIES[id]?.branch ?? REVIEW_BRANCH,
      remoteName: "origin",
      proposedBaseRepository: SAMPLE_REPOSITORY,
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: clock.earlier,
    },
    version: 4,
    createdAt: updatedAt < clock.earlier ? updatedAt : clock.earlier,
    updatedAt,
  } as ThreadWithCheckout;
}

/** The screens the review thread's earlier turns tidied, one turn each for spacing and large text. */
const SAMPLE_SCREENS = [
  "thread list",
  "Inbox",
  "Home screen",
  "Settings page",
  "Pull requests list",
  "review screen",
  "composer",
  "model picker",
  "Usage page",
  "search results",
  "To-dos list",
  "Add computer page",
] as const;

/** An earlier turn of the review thread: a pass over one screen. */
function sampleCodeStep(step: number): { readonly prompt: string; readonly reply: string } {
  const screen = SAMPLE_SCREENS[(step - 1) % SAMPLE_SCREENS.length] ?? "thread list";
  return step <= SAMPLE_SCREENS.length
    ? {
        prompt: `Tidy the spacing on the ${screen}.`,
        reply: `The ${screen} now lines up on the 8-point grid.`,
      }
    : {
        prompt: `Check the ${screen} at the largest text size.`,
        reply: `The ${screen} fits at the largest text size; nothing is cut off.`,
      };
}

function mockUuid(prefix: number, sequence: number): string {
  return `${prefix.toString(16).padStart(2, "0")}${sequence.toString(16).padStart(6, "0")}-0000-4000-8000-000000000001`;
}

function mockDigest(sequence: number): string {
  return (sequence % 256).toString(16).padStart(2, "0").repeat(32);
}

function appendMockFolderlessTurn(
  view: FolderlessThreadView,
  prompt: string,
  mutationSequence: number,
  at: string,
): FolderlessThreadView {
  const turnSequence = view.lastSequence + 1;
  const turnId = mockUuid(0x86, mutationSequence);
  const userMessage = {
    contentId: mockUuid(0x85, mutationSequence),
    role: "user" as const,
    body: prompt,
    digest: mockDigest(mutationSequence),
    byteLength: new TextEncoder().encode(prompt).byteLength,
  };
  const assistantBody = sampleReply(prompt);
  const assistantMessage = {
    contentId: mockUuid(0x8a, mutationSequence),
    role: "assistant" as const,
    body: assistantBody,
    digest: mockDigest(mutationSequence + 1),
    byteLength: new TextEncoder().encode(assistantBody).byteLength,
  };
  const turn = {
    id: turnId,
    threadId: view.thread.id,
    sequence: turnSequence,
    userMessageRef: {
      contentId: userMessage.contentId,
      digest: userMessage.digest,
      byteLength: userMessage.byteLength,
    },
    attachmentIds: [],
    attempts: [
      {
        id: mockUuid(0x87, mutationSequence),
        turnId,
        threadId: view.thread.id,
        providerInstanceId: view.thread.providerInstanceId,
        providerSessionId: mockUuid(0x88, mutationSequence),
        modelId: view.thread.modelId,
        contextManifestId: mockUuid(0x89, mutationSequence),
        outcome: "completed" as const,
        responseRefs: [
          {
            contentId: assistantMessage.contentId,
            digest: assistantMessage.digest,
            byteLength: assistantMessage.byteLength,
          },
        ],
        citationIds: [],
        createdAt: at,
        updatedAt: at,
      },
    ],
    createdAt: at,
  };
  return decodeFolderlessThreadView({
    ...view,
    thread: { ...view.thread, version: view.thread.version + 1, updatedAt: at },
    turns: [...view.turns, turn],
    lastSequence: turnSequence,
    contents: [...view.contents, userMessage, assistantMessage],
  });
}

function createCodeBoardView(threads: ReadonlyArray<ThreadWithCheckout>, at: string) {
  return decodeCodeBoardView({
    version: 1,
    query: { version: 1, statuses: ["ready", "in-progress", "waiting", "done"] },
    cards: threads.map((thread) => {
      const delivery = SAMPLE_DELIVERIES[String(thread.id)];
      return {
        threadId: thread.id,
        projectId: thread.projectId,
        checkoutId: thread.checkoutId,
        checkoutKind: "existing-worktree",
        title: thread.title,
        status: thread.lifecycle === "waiting" ? "waiting" : "in-progress",
        statusReason: thread.lifecycle === "waiting" ? "awaiting-input" : "executing",
        outcomeKind: thread.deliveryTarget.outcomeKind,
        deliverySatisfaction: "pending",
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        executing: thread.lifecycle === "active",
        worktree: {
          kind: "available",
          checkoutId: thread.checkoutId,
          path: "/Users/alex/Projects/octant",
          head: {
            kind: "branch",
            name: thread.deliveryTarget.branchIntent,
            oid: "a".repeat(40),
          },
        },
        changedFiles: {
          kind: "observed",
          freshness: "fresh",
          changedPathCount: 1,
          stagedCount: 1,
          committedAhead: 0,
          workingTreeClean: false,
          insertions: 42,
          deletions: 12,
        },
        linkedPullRequest:
          delivery === undefined
            ? { kind: "none", freshness: "fresh" }
            : {
                kind: "linked",
                freshness: "fresh",
                number: delivery.number,
                url: `https://github.com/${SAMPLE_REPOSITORY}/pull/${String(delivery.number)}`,
                baseRepository: SAMPLE_REPOSITORY,
                baseBranch: "main",
                headBranch: delivery.branch,
                state: "open",
                matchesDeliveryBranch: true,
              },
        pullRequestSummaries: { items: [], hiddenCount: 0 },
        checks: { freshness: "fresh", state: delivery?.checks ?? "pending" },
        reviewState: { freshness: "fresh", state: delivery?.review ?? "none" },
        childAgents: {
          active: 1,
          completed: 2,
          failed: 0,
          unacknowledgedResults: 1,
          latestSummary: "Checked the Review pane's diff colours against the dark theme.",
          latestActivityAt: thread.updatedAt,
        },
        planProgress: { kind: "none" },
        recovery: { kind: "ok" },
        githubFreshness: "fresh",
        followUp: false,
        lastMeaningfulActivityAt: thread.updatedAt,
      };
    }),
    generatedAt: at,
  });
}

function providerSnapshot(clock: SampleClock) {
  return decodeProviderRegistrySnapshot({
    instances: [
      decodeProviderInstance({
        id: PROVIDER_ID,
        displayName: "Personal account",
        driverKind: "codex",
        configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: clock.earlier,
        updatedAt: clock.now,
      }),
    ],
    defaults: { permissionPersistence: "current-session", version: 1 },
    observedStates: [
      {
        instanceId: PROVIDER_ID,
        readiness: "ready",
        processState: "running",
        models: SAMPLE_MODELS.map((model) => ({
          id: decodeProviderModelId(model.id),
          displayName: model.displayName,
          source: "discovered",
          verification: "verified",
          reasoning: "supported",
          inputModalities: ["text", "image"],
          options: [],
        })),
        capabilities,
        observedAt: clock.now,
      },
    ],
  });
}

function projectBootstrap(clock: SampleClock) {
  return decodeProjectBootstrap({
    active: [
      {
        id: PROJECT_ID,
        name: "Octant Mobile",
        type: THREAD_ROUTE.folder,
        lifecycle: "active",
        pinned: true,
        rank: "0/1",
        binding: { canonicalRoot: "/Users/alex/Projects/octant-mobile" },
        bindingRevisionId: BINDING_ID,
        version: 2,
        createdAt: clock.earlier,
        updatedAt: clock.now,
      },
      {
        id: CHECKOUT_PROJECT_ID,
        name: "Octant",
        type: THREAD_ROUTE.checkout,
        lifecycle: "active",
        pinned: true,
        rank: "1/1",
        binding: { canonicalRoot: "/Users/alex/Projects/octant" },
        connectedRepository: { host: "github.com", owner: "acme", repository: "octant" },
        bindingRevisionId: BINDING_ID,
        codeAccessPersistence: "current-session",
        version: 2,
        createdAt: clock.earlier,
        updatedAt: clock.now,
      },
    ],
    archived: [],
    availability: [
      { projectId: PROJECT_ID, status: "available", observedAt: clock.now },
      { projectId: CHECKOUT_PROJECT_ID, status: "available", observedAt: clock.now },
    ],
    memory: [],
  });
}

function pullRequestReview(operationId: string) {
  return {
    kind: "pull-request-review",
    operationId,
    state: "observed",
    freshness: "fresh",
    ambiguous: false,
    staleSections: [],
    number: 812,
    url: `https://github.com/${SAMPLE_REPOSITORY}/pull/812`,
    title: "Polish the native mobile review loop",
    pullRequestState: "open",
    baseRepository: SAMPLE_REPOSITORY,
    baseBranch: "main",
    headRepository: SAMPLE_REPOSITORY,
    headBranch: REVIEW_BRANCH,
    author: "alex",
    matchesDeliveryBranch: true,
    description: {
      contentId: "84000000-0000-4000-8000-000000000001",
      digest: "4".repeat(64),
      byteLength: 180,
    },
    diff: {
      contentId: "84000000-0000-4000-8000-000000000002",
      digest: "5".repeat(64),
      byteLength: 2_400,
    },
    commits: [
      {
        oid: "a".repeat(40),
        messageHeadline: "feat(mobile): review a pull request from the phone",
        author: "alex",
      },
    ],
    files: [
      { path: "apps/mobile/src/App.tsx", additions: 42, deletions: 12 },
      { path: "apps/mobile/src/review/PullRequestReviewPanel.tsx", additions: 280, deletions: 0 },
      { path: "apps/mobile/app.config.ts", additions: 14, deletions: 2 },
    ],
    checks: [
      { name: "mobile tests", state: "success" },
      { name: "typecheck", state: "success" },
      { name: "device smoke", state: "pending" },
    ],
    reviews: [{ author: "reviewer", state: "approved", body: "Ready for device QA." }],
    comments: [{ author: "alex", body: "Checked it on a phone in dark mode." }],
  } as const;
}

const MOCK_TODO_HOST_ID = "00000000-0000-4000-8000-0000000007ff";

/** React Native's Response constructor has no static JSON factory. */
/**
 * The checkout thread's subagents: two the thread's agent started that finished,
 * one still at work, one that failed, and one the provider started itself.
 * Times are measured from the clock, so a running one's time counts up.
 */
function subagentSummary(threadId: string) {
  if (threadId !== CHECKOUT_THREAD_ID)
    return { parentThreadId: threadId, entries: [], observations: [] };
  const ago = (seconds: number) => new Date(Date.now() - seconds * 1_000).toISOString();
  const run = (
    index: number,
    task: string,
    lifecycleStatus: string,
    started: number,
    ended: number,
    reply?: string,
  ) => ({
    runId: `71000000-0000-4000-8000-00000000000${index}`,
    requestId: `72000000-0000-4000-8000-00000000000${index}`,
    parentThreadId: threadId,
    role: "implementation",
    task,
    lifecycleStatus,
    executionKind: "provider-session",
    usageQuality: "exact",
    route: {
      requestedProviderInstanceId: PROVIDER_ID,
      requestedModelId: MODEL_ID,
      executionProviderInstanceId: PROVIDER_ID,
      executionModelId: MODEL_ID,
      poolDerived: false,
    },
    normalizedReasoning: "medium",
    resultAcknowledgement: { required: false, acknowledged: true },
    ...(reply === undefined
      ? {}
      : { result: { reference: `result-${index}`, text: reply, truncated: false } }),
    version: 3,
    createdAt: ago(started),
    updatedAt: ago(ended),
  });
  return {
    parentThreadId: threadId,
    entries: [
      run(
        1,
        "Map the review sheet's diff rows",
        "completed",
        1_260,
        738,
        "The diff rows are drawn by UnifiedDiff. Each row knows its side and line, so colours can follow the file.",
      ),
      run(
        2,
        "Write tests for the terminal's wide characters",
        "completed",
        1_100,
        696,
        "Five tests added. A wide character redrawn in place now keeps both halves.",
      ),
      run(3, "Check the iPad layout at every width", "running", 214, 2),
      run(
        4,
        "Run the release build",
        "failed",
        900,
        840,
        "The build stopped: one build plugin needs an update.",
      ),
    ],
    observations: [
      {
        kind: "observed",
        observationId: "mock-observed-1",
        parentThreadId: threadId,
        mode: THREAD_ROUTE.checkout,
        control: "stop",
        providerInstanceId: PROVIDER_ID,
        sessionId: "73000000-0000-4000-8000-000000000001",
        childAgentId: "explorer-1",
        modelId: MODEL_ID,
        task: "Find every caller of the old terminal helper",
        lifecycleStatus: "running",
        latestSummary: "Reading src/surfaces/ProjectToolSheets.tsx",
        firstObservedAt: ago(48),
        updatedAt: ago(1),
        historyStatus: "partial",
        history: [],
      },
    ],
  };
}

/** A sample Work request as the computer lists it among everything waiting on the person. */
function samplePendingRequest(
  request: {
    readonly requestId: string;
    readonly projectId: string;
    readonly threadId: string;
    readonly requestedAt: string;
    readonly version: number;
    readonly detail: {
      readonly kind: string;
      readonly description?: string;
      readonly prompt?: string;
      readonly levelChange?: unknown;
      readonly questionnaire?: unknown;
    };
  },
  threads: ReadonlyArray<ThreadWithFolderGrant>,
) {
  const shared = {
    mode: THREAD_ROUTE.folder,
    projectId: request.projectId,
    threadId: request.threadId,
    threadTitle:
      threads.find((thread) => String(thread.id) === request.threadId)?.title ?? "Thread",
    requestedAt: request.requestedAt,
    answer: { requestId: request.requestId, expectedVersion: request.version },
  };
  return request.detail.kind === "approval"
    ? {
        ...shared,
        kind: "approval",
        text: request.detail.description,
        approves: request.detail.levelChange === undefined ? "tool-call" : "level-change",
      }
    : {
        ...shared,
        kind: "question",
        text: request.detail.prompt,
        options: [],
        ...(request.detail.questionnaire === undefined
          ? {}
          : { questionnaire: request.detail.questionnaire }),
      };
}

/** The sample account's plan usage: a five-hour window part used and a weekly one nearly spent. */
function sampleUsageLimits(clock: SampleClock) {
  const window = (name: string, utilization: number, resetsInMinutes: number) => ({
    window: name,
    status: utilization >= 0.8 ? "warning" : "allowed",
    utilization,
    resetsAt: clock.ago(-resetsInMinutes),
    observedAt: clock.now,
  });
  return {
    version: 1,
    refreshedAt: clock.now,
    entries: [
      {
        providerInstanceId: PROVIDER_ID,
        source: "provider-runtime",
        observedAt: clock.now,
        status: "available",
        limits: {
          providerInstanceId: PROVIDER_ID,
          scope: "account",
          requests: { status: "unavailable" },
          tokens: { status: "unavailable" },
          concurrency: { status: "unavailable" },
          retry: { status: "inactive" },
          quota: "available",
          source: "runtime-reported",
          confidence: "high",
          updatedAt: clock.now,
          rateLimitWindows: [
            window("five_hour", 0.42, 3 * 60 + 10),
            window("seven_day", 0.83, 2 * 24 * 60 + 5 * 60),
          ],
        },
      },
    ],
  };
}

function mockJsonResponse(value: unknown, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  return new Response(JSON.stringify(value), { ...init, headers });
}

/** A bounded clip around the first match, as the host's message search returns. */
function mockSnippet(body: string, needle: string): string {
  const at = body.toLowerCase().indexOf(needle);
  return body.slice(at < 40 ? 0 : at - 40, at + 100);
}

/** Sample feeds have no frames; keep only their owning view's abortable wait. */
function waitForAbort(signal: AbortSignal | undefined): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const abort = () => reject(new DOMException("Sample event wait ended.", "AbortError"));
    if (signal === undefined || signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

function createMockTransport(input: {
  readonly hostId: string;
  readonly folderlessThreads: ReadonlyArray<ThreadWithoutFolder>;
  readonly folderlessThreadViews: ReadonlyArray<FolderlessThreadView>;
  readonly folderThreads: ReadonlyArray<ThreadWithFolderGrant>;
  readonly checkoutThreads: ReadonlyArray<ThreadWithCheckout>;
  /** When the usage limit the waiting checkout thread stopped at resets. */
  readonly usageResetsAt?: string;
  readonly clock: SampleClock;
}): MobileRemoteTransport {
  const { clock } = input;
  const folderlessThreads = [...input.folderlessThreads];
  const usageHistory = createMockUsageHistory(clock.stamp);
  const projects = createMockProjects(clock.stamp);
  // A sample to-do list, decided by the list host's own rules, so the phone's
  // To-dos screen shows and changes something without a computer.
  const todos = new Map<string, TodoRecord>(
    [
      { title: "Book the venue for the launch", tags: ["errand"] },
      { title: "Draft the release notes", tags: [] },
    ].map((seed, index) => {
      const id = `00000000-0000-4000-8000-0000000007${String(index).padStart(2, "0")}`;
      const [todo] = decodeTodoListView({
        kind: "todo-list",
        hostId: MOCK_TODO_HOST_ID,
        todos: [
          {
            id,
            title: seed.title,
            notes: "",
            projects: [],
            tags: seed.tags,
            state: "open",
            threads: [],
            rank: index,
            version: 1,
            createdAt: clock.earlier,
            updatedAt: clock.earlier,
          },
        ],
      }).todos;
      if (todo === undefined) throw new Error("The sample to-do did not decode.");
      return [id, { textVersion: 1, todo }] as const;
    }),
  );
  const deletedTodos = new Set<string>();
  const todoView = () =>
    decodeTodoListView({
      kind: "todo-list",
      hostId: MOCK_TODO_HOST_ID,
      todos: todosInOrder([...todos.values()].map((record) => record.todo)),
    });
  const folderlessThreadViews = new Map(
    input.folderlessThreadViews.map((view) => [String(view.thread.id), view]),
  );
  const folderThreads = [...input.folderThreads];
  const checkoutThreads = [...input.checkoutThreads];
  let mockFolderlessMutationSequence = 0;
  // Folder turns the phone started in this session, keyed by thread. The mock
  // answers the first read as running and every later read as completed, so a
  // reopened thread shows a finished reply the way the host would.
  const folderTurns = new Map<string, Array<Record<string, unknown>>>();
  const checkoutTurns = new Map<string, Array<Record<string, unknown>>>();
  // The checklist thread's agent has finished planning and asks to leave
  // Plan, so the thread screen shows the Plan block.
  const workRequests = folderThreads.some((thread) => String(thread.id) === FOLDER_THREAD_ID)
    ? [
        {
          requestId: "84000000-0000-4000-8000-000000000101",
          projectId: PROJECT_ID,
          threadId: FOLDER_THREAD_ID,
          providerInstanceId: PROVIDER_ID,
          providerSessionId: "84000000-0000-4000-8000-000000000102",
          providerRequestId: "mock-exit-plan",
          detail: {
            kind: "approval",
            action: "exit-plan",
            description: "The launch checklist plan is ready for review.",
            levelChange: {
              to: "ask-first",
              plan: [
                "1. Confirm the venue deposit with the finance thread.",
                "2. Draft the visa letters from the attendee list.",
                "3. Assemble the press kit: logo files, one-pager, speaker bios.",
                "4. Share the checklist with the team and set reminders.",
              ].join("\n"),
            },
          },
          status: "pending",
          requestedAt: clock.ago(3),
          version: 1,
        },
        // Then a tool call and a questionnaire wait behind it, so every Work
        // card the phone draws is on one screen.
        {
          requestId: "84000000-0000-4000-8000-000000000103",
          projectId: PROJECT_ID,
          threadId: FOLDER_THREAD_ID,
          providerInstanceId: PROVIDER_ID,
          providerSessionId: "84000000-0000-4000-8000-000000000102",
          providerRequestId: "mock-run-command",
          detail: {
            kind: "approval",
            action: "Run command",
            description: "Run the build script in the press kit folder",
          },
          status: "pending",
          requestedAt: clock.ago(2),
          version: 1,
        },
        {
          requestId: "84000000-0000-4000-8000-000000000104",
          projectId: PROJECT_ID,
          threadId: FOLDER_THREAD_ID,
          providerInstanceId: PROVIDER_ID,
          providerSessionId: "84000000-0000-4000-8000-000000000102",
          providerRequestId: "mock-ask-user",
          detail: {
            kind: "user-input",
            prompt: "Two choices before I send the visa letters",
            options: [],
            questionnaire: {
              questions: [
                {
                  id: "signer",
                  prompt: "Who signs the letters?",
                  selection: "single",
                  options: [
                    { id: "ceo", label: "The CEO", recommended: true },
                    { id: "ops", label: "Head of operations" },
                  ],
                },
                {
                  id: "format",
                  prompt: "Which formats should I send?",
                  selection: "multiple",
                  options: [
                    { id: "pdf", label: "PDF" },
                    { id: "docx", label: "Word" },
                  ],
                },
              ],
            },
          },
          status: "pending",
          requestedAt: clock.ago(1),
          version: 1,
        },
      ]
    : [];
  // The phone's own Project terminal: one shell at a time, which echoes
  // what it is sent the way a prompt would.
  let terminalOutput = "";
  let terminalLine = "";
  let terminalId: string | undefined;
  const codeEvidence = new Map<
    string,
    {
      readonly contentId: string;
      readonly digest: string;
      readonly byteLength: number;
      readonly text: string;
    }
  >();
  const codeGit = createMockCodeCommit({
    repositoryId: REPOSITORY_ID,
    branchOf: (threadId) => SAMPLE_DELIVERIES[threadId]?.branch ?? REVIEW_BRANCH,
    titleOf: (threadId) =>
      checkoutThreads.find((thread) => String(thread.id) === threadId)?.title ?? "Thread",
    changes: [
      ...parseUnifiedDiff(MOCK_WORKING_TREE_DIFF).map(({ path }) => ({
        path,
        index: " ",
        worktree: "M",
      })),
      { path: "docs/notes/mobile-panes.md", index: "?", worktree: "?" },
    ],
  });
  const codeCheckout = {
    id: CHECKOUT_ID,
    repositoryId: REPOSITORY_ID,
    kind: "existing-worktree",
    availability: "available",
    head: { kind: "branch", name: REVIEW_BRANCH, oid: "a".repeat(40) },
    observedAt: clock.now,
  } as const;
  // The checklist thread has one finished turn, so message search finds Work
  // text in the preview as it finds Chat and Code text.
  if (folderThreads.some((thread) => String(thread.id) === FOLDER_THREAD_ID)) {
    const prompt = "List what the travel launch still needs.";
    const response = [
      "Visa letters, the venue deposit, and the press kit are still open.",
      "",
      "| Item | Owner | Due |",
      "| --- | --- | --- |",
      "| Visa letters | Ada | **Friday** |",
      "| Venue deposit | Grace | 14 August |",
      "| Press kit | Lin | *not set* |",
      "",
      "1. Send the visa letters first.",
      "2. The deposit needs `finance@` to approve it.",
      "   - The quote is in [the venue's offer](https://example.com/offer).",
      "",
      "> The press kit can wait for the venue.",
    ].join("\n");
    folderTurns.set(FOLDER_THREAD_ID, [
      {
        requestId: "84000000-0000-4000-8000-000000000001",
        threadId: FOLDER_THREAD_ID,
        turnId: "84000000-0000-4000-8000-000000000002",
        projectId: PROJECT_ID,
        authority: {
          hostId: input.hostId,
          projectId: PROJECT_ID,
          bindingRevisionId: BINDING_ID,
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          providerInstanceId: PROVIDER_ID,
          modelId: MODEL_ID,
        },
        status: "completed",
        prompt,
        response,
        transcript: [
          { role: "user", text: prompt },
          { role: "assistant", text: response },
        ],
        toolSteps: [
          {
            toolCallId: "read",
            toolName: "Read",
            state: "completed",
            summary: "launch/checklist.md",
          },
          { toolCallId: "search", toolName: "Search", state: "completed", summary: "3 open items" },
        ],
        reasoningMs: 12_400,
        wroteFiles: { paths: ["launch/checklist.md", "launch/owners.md"], truncated: false },
        capabilities: {
          workspace: "project-backed",
          confinement: "project-root-confined",
          shell: "denied",
          git: "denied",
          worktree: "denied",
          pullRequest: "denied",
          code: "denied",
        },
        version: 2,
        acceptedAt: clock.earlier,
        updatedAt: clock.ago(40),
      },
      // The turn the list says is running: its plan, its calls and its helpers.
      {
        requestId: "84000000-0000-4000-8000-000000000003",
        threadId: FOLDER_THREAD_ID,
        turnId: "84000000-0000-4000-8000-000000000004",
        projectId: PROJECT_ID,
        authority: {
          hostId: input.hostId,
          projectId: PROJECT_ID,
          bindingRevisionId: BINDING_ID,
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          providerInstanceId: PROVIDER_ID,
          modelId: MODEL_ID,
        },
        status: "running",
        prompt: "Draft the visa letters and chase the deposit.",
        transcript: [{ role: "user", text: "Draft the visa letters and chase the deposit." }],
        toolSteps: [
          {
            toolCallId: "draft",
            toolName: "Write",
            state: "completed",
            summary: "launch/visa-letters.md",
          },
          {
            toolCallId: "mail",
            toolName: "Search",
            state: "completed",
            summary: "The venue's last message",
          },
        ],
        tasks: [
          { taskId: "1", state: "completed", summary: "Draft the visa letters" },
          {
            taskId: "2",
            state: "waiting",
            summary: "Approve the venue deposit",
          },
          { taskId: "3", state: "pending", summary: "Update the checklist" },
        ],
        childObservations: {
          children: ["Compare visa rules", "Find the deposit terms"].map((task, index) => ({
            providerInstanceId: PROVIDER_ID,
            sessionId: "82000000-0000-4000-8000-000000000002",
            childAgentId: `helper-${String(index + 1)}`,
            task,
            lifecycleStatus: "running" as const,
            latestSummary: "Reading",
            firstObservedAt: clock.ago(4),
            updatedAt: clock.now,
            historyStatus: "partial" as const,
            history: [],
          })),
          truncated: false,
        },
        capabilities: {
          workspace: "project-backed",
          confinement: "project-root-confined",
          shell: "denied",
          git: "denied",
          worktree: "denied",
          pullRequest: "denied",
          code: "denied",
        },
        version: 1,
        acceptedAt: new Date(Date.now() - 240_000).toISOString(),
        updatedAt: new Date(Date.now() - 4_000).toISOString(),
      },
    ]);
  }
  // The review thread's newest turn reports its context window, so the Context
  // & usage pane has a figure. Earlier turns come before it, more than the
  // phone's first page, and one of them holds the word the preview's message
  // search finds, so that hit opens an earlier page with Jump to latest.
  if (checkoutThreads.some((thread) => String(thread.id) === CHECKOUT_THREAD_ID)) {
    const prompt = "Bring the desktop's side panes to the phone, read-only.";
    // A fenced block, so the sample shows a reply's code in its syntax colours.
    const reply = [
      "Added Environment, Review, Context & usage and Agents as one sheet.",
      "",
      "```tsx",
      "// The sheet opens on the first pane the thread's mode offers.",
      "const [pane, setPane] = useState<MobileThreadPaneId>(",
      '  panes[0]?.id ?? "context",',
      ");",
      "```",
      "",
      // Every reply ends with the block the computer reads its suggestions from.
      `\`\`\`${FOLLOW_UP_BLOCK_LANGUAGE}`,
      '{"next":"Now add tests for the sheet.","suggestions":[]}',
      "```",
    ].join("\n");
    const promptId = "83000000-0000-4000-8000-000000000001";
    const encoder = new TextEncoder();
    codeEvidence.set(promptId, {
      contentId: promptId,
      digest: "6".repeat(64),
      byteLength: encoder.encode(prompt).byteLength,
      text: prompt,
    });
    const replyPieces = streamedPieces(reply).map((text, index) => {
      const piece = {
        contentId: mockUuid(0x9a, index + 1),
        digest: mockDigest(700 + index),
        byteLength: encoder.encode(text).byteLength,
      };
      codeEvidence.set(piece.contentId, { ...piece, text });
      return piece;
    });
    const earlierTurns = Array.from({ length: CHECKOUT_EARLIER_TURNS }, (_, index) => {
      const step = index + 1;
      const earlierPrompt =
        step === CHECKOUT_SEARCHABLE_TURN
          ? "Move the session keys behind the keychain migration before the device pass."
          : sampleCodeStep(step).prompt;
      const earlierReply =
        step === CHECKOUT_SEARCHABLE_TURN
          ? "Session keys now read through the keychain migration; nothing stays in plain storage."
          : sampleCodeStep(step).reply;
      const earlierPromptId = mockUuid(0x85, step * 2);
      const earlierReplyId = mockUuid(0x85, step * 2 + 1);
      for (const [contentId, text, sequence] of [
        [earlierPromptId, earlierPrompt, step * 2],
        [earlierReplyId, earlierReply, step * 2 + 1],
      ] as const) {
        codeEvidence.set(contentId, {
          contentId,
          digest: mockDigest(sequence),
          byteLength: encoder.encode(text).byteLength,
          text,
        });
      }
      return {
        operationId: mockUuid(0x86, step),
        providerInstanceId: PROVIDER_ID,
        modelId: MODEL_ID,
        sessionId: "82000000-0000-4000-8000-000000000002",
        prompt: {
          contentId: earlierPromptId,
          digest: mockDigest(step * 2),
          byteLength: encoder.encode(earlierPrompt).byteLength,
        },
        assistant: [
          {
            contentId: earlierReplyId,
            digest: mockDigest(step * 2 + 1),
            byteLength: encoder.encode(earlierReply).byteLength,
          },
        ],
        status: "completed",
        startedAt: clock.ago(24 * 60 + (CHECKOUT_EARLIER_TURNS - step) * 30),
        updatedAt: clock.ago(24 * 60 + (CHECKOUT_EARLIER_TURNS - step) * 30 - 5),
      };
    });
    checkoutTurns.set(CHECKOUT_THREAD_ID, [
      ...earlierTurns,
      {
        operationId: "82000000-0000-4000-8000-000000000001",
        providerInstanceId: PROVIDER_ID,
        modelId: MODEL_ID,
        sessionId: "82000000-0000-4000-8000-000000000002",
        prompt: {
          contentId: promptId,
          digest: "6".repeat(64),
          byteLength: encoder.encode(prompt).byteLength,
        },
        assistant: replyPieces,
        usage: {
          inputTokens: 41_000,
          outputTokens: 1_800,
          cacheReadInputTokens: 37_000,
          contextWindow: 200_000,
          contextTokens: 42_800,
        },
        status: "completed",
        startedAt: clock.earlier,
        updatedAt: clock.ago(30),
      },
    ]);
  }
  // The sync thread's provider stopped at a usage limit and is waiting, so the
  // thread offers Resume when it resets above its composer.
  if (checkoutThreads.some((thread) => String(thread.id) === CHECKOUT_RESUME_THREAD_ID)) {
    const prompt = "Profile the sync worker and cut its cold start in half.";
    const reply = "The first pass found two blocking reads; I stopped at the usage limit.";
    const promptId = "87000000-0000-4000-8000-000000000001";
    const replyId = "87000000-0000-4000-8000-000000000002";
    const encoder = new TextEncoder();
    for (const [contentId, text, sequence] of [
      [promptId, prompt, 900],
      [replyId, reply, 901],
    ] as const) {
      codeEvidence.set(contentId, {
        contentId,
        digest: mockDigest(sequence),
        byteLength: encoder.encode(text).byteLength,
        text,
      });
    }
    checkoutTurns.set(CHECKOUT_RESUME_THREAD_ID, [
      {
        operationId: "87000000-0000-4000-8000-000000000003",
        providerInstanceId: PROVIDER_ID,
        modelId: MODEL_ID,
        sessionId: "87000000-0000-4000-8000-000000000004",
        prompt: {
          contentId: promptId,
          digest: mockDigest(900),
          byteLength: encoder.encode(prompt).byteLength,
        },
        assistant: [
          {
            contentId: replyId,
            digest: mockDigest(901),
            byteLength: encoder.encode(reply).byteLength,
          },
        ],
        status: "waiting",
        failure: {
          category: "unavailable",
          message: "The provider's usage limit was reached.",
          usageLimit: { kind: "temporary", resetsAt: input.usageResetsAt ?? clock.now },
        },
        startedAt: clock.ago(31 * 60),
        updatedAt: clock.ago(30 * 60),
      },
    ]);
  }
  const pullRequests = createMockPullRequests(
    input.hostId,
    {
      studioHostId: STUDIO_HOST_ID,
      travelHostId: MACBOOK_HOST_ID,
      checkoutProjectId: CHECKOUT_PROJECT_ID,
      checkoutThreadId: CHECKOUT_THREAD_ID,
      resumeThreadId: CHECKOUT_RESUME_THREAD_ID,
      reviewBranch: REVIEW_BRANCH,
    },
    clock,
  );

  const messageQueue = createMockMessageQueue({
    mode: THREAD_ROUTE.folder,
    threadId: FOLDER_THREAD_ID,
    clock,
    onSteered: (message) => {
      const turns = folderTurns.get(FOLDER_THREAD_ID) ?? [];
      const running = turns.findLast((turn) => turn.status === "running");
      if (running === undefined) return;
      const steered = Array.isArray(running.steeredMessages) ? running.steeredMessages : [];
      running.steeredMessages = [...steered, { ...message, steeredAt: clock.stamp() }];
    },
  });
  const issues = createMockIssues(clock);
  const automations = createMockAutomations(
    input.hostId,
    {
      studioHostId: STUDIO_HOST_ID,
      travelHostId: MACBOOK_HOST_ID,
      providerInstanceId: PROVIDER_ID,
      modelId: MODEL_ID,
      projects: projectBootstrap(clock).active,
      codeCheckout: decodeCodeCheckoutIdentity(codeCheckout),
      folderThreadId: FOLDER_THREAD_ID,
      checkoutThreadId: CHECKOUT_THREAD_ID,
    },
    clock,
  );
  const answerMove = createMockThreadMoves({
    computers: [
      { memberId: MACBOOK_HOST_ID, name: "Travel MacBook" },
      { memberId: DEVBOX_HOST_ID, name: "Devbox" },
    ],
    reachable: MACBOOK_HOST_ID,
    checkoutThreadIds: new Set(input.checkoutThreads.map((thread) => String(thread.id))),
    folderThreadIds: new Set(input.folderThreads.map((thread) => String(thread.id))),
    provider: { id: PROVIDER_ID, name: "Studio provider", model: "Balanced" },
    project: { projectId: CHECKOUT_PROJECT_ID, bindingRevisionId: BINDING_ID },
  });
  const answerSharing = createMockThreadSharing({
    clock,
    provider: { id: PROVIDER_ID, model: MODEL_ID },
  });
  const goals = createMockGoals(
    { folderThreadId: FOLDER_THREAD_ID, checkoutThreadId: CHECKOUT_THREAD_ID },
    clock,
  );
  const sideChats = createMockSideChats({
    source(threadId) {
      const held = (mode: ThreadRoute, threads: ReadonlyArray<Thread>) => {
        const thread = threads.find((entry) => String(entry.id) === threadId);
        return thread === undefined
          ? undefined
          : { mode, title: thread.title, version: thread.version };
      };
      return (
        held(THREAD_ROUTE.text, folderlessThreads) ??
        held(THREAD_ROUTE.folder, folderThreads) ??
        held(THREAD_ROUTE.checkout, checkoutThreads)
      );
    },
    createConversation(id, title) {
      const thread = createFolderlessThread({
        id,
        title,
        updatedAt: clock.stamp(),
        earlier: clock.earlier,
      });
      folderlessThreadViews.set(id, createFolderlessView(thread, false, clock));
    },
    conversation: (threadId) => folderlessThreadViews.get(threadId),
    stamp: clock.stamp,
  });

  let shellSettings: ShellSettingsReading = {
    settings: { ...defaultShellSettings(), ...mockReplyDetail(), threadFoldersEnabled: true },
    version: decodeAggregateVersion(1),
  };
  let library: ReturnType<typeof mockArtifactLibrary> | undefined;
  const answerFolders = createMockThreadFolders({
    clock,
    on: () => shellSettings.settings.threadFoldersEnabled,
    filed: { folder: FOLDER_THREAD_ID, checkout: CHECKOUT_THREAD_ID },
  });

  return {
    hostId: input.hostId,
    async authenticatedFetch(request) {
      if (request.method === "POST" && request.path === "/api/artifacts/library") {
        library ??= mockArtifactLibrary(clock.now);
        return mockJsonResponse(library.list(String(request.body)));
      }
      if (
        request.method === "GET" &&
        (request.path.startsWith("/api/canvas/get?") ||
          request.path.startsWith("/api/canvas/history?"))
      ) {
        library ??= mockArtifactLibrary(clock.now);
        const result = library.read(request.path);
        if (result !== undefined) return mockJsonResponse(result);
      }
      const queued = messageQueue(request);
      if (queued !== undefined) return queued;
      if (request.method === "GET" && request.path === "/api/theme/bootstrap") {
        const preset = input.hostId === STUDIO_HOST_ID ? "moss" : "ember";
        return mockJsonResponse({
          version: 1,
          settings: {
            ...DEFAULT_THEME_SETTINGS,
            lightPresetId: preset,
            darkPresetId: preset,
            semanticOverrides: (["light", "dark"] as const).map((mode) => ({
              role: "accent",
              mode,
              color: getDefaultToken("palette-orange", mode),
            })),
          },
        });
      }
      // The real transport puts the query after the path as given, so one
      // without its "?" reaches no route; the sample computer refuses it too.
      if (request.query !== undefined && request.query !== "" && !request.query.startsWith("?"))
        return new Response(null, { status: 404 });
      const movedOrShared = answerMove(request) ?? answerSharing(request);
      if (movedOrShared !== undefined) return mockJsonResponse(movedOrShared);
      if (request.method === "GET" && request.path === "/api/thread-next-messages") {
        const query = new URLSearchParams(request.query);
        const mode = query.get("mode");
        const threadId = query.get("threadId");
        const beta =
          mode === THREAD_ROUTE.text &&
          threadId === FOLDERLESS_THREAD_ID &&
          folderlessThreadViews.get(threadId)?.turns.length === 1;
        return mockJsonResponse({
          mode,
          threadId,
          prediction: beta
            ? {
                turnId: "8b000000-0000-4000-8000-000000000001",
                messages: [
                  "Fix the dark mode colours and check the thread list at the largest text size.",
                  "Show me the review screen before we change it.",
                ],
              }
            : null,
        });
      }
      const pullRequestAnswer = pullRequests(request);
      if (pullRequestAnswer !== undefined) return pullRequestAnswer;
      const issueAnswer = issues(request);
      if (issueAnswer !== undefined) return issueAnswer;
      const automationAnswer = automations(request);
      if (automationAnswer !== undefined) return automationAnswer;
      if (request.method === "GET" && request.path === "/api/agent-runs/parent-summary") {
        return mockJsonResponse(
          subagentSummary(new URLSearchParams(request.query ?? "").get("parentThreadId") ?? ""),
        );
      }
      if (request.method === "GET" && request.path === "/api/todos") {
        return mockJsonResponse(todoView());
      }
      if (request.method === "POST" && request.path === "/api/todos/commands") {
        const command = decodeTodoCommand(JSON.parse(String(request.body)));
        const decision = decideTodoCommand({ todos, deleted: deletedTodos }, command);
        if (decision.kind === "refused") {
          return mockJsonResponse(
            { kind: "todo-refused", reason: decision.reason, message: decision.message },
            { status: 409 },
          );
        }
        if (decision.kind === "append") {
          for (const { todoId, event } of decision.appends) {
            const id = String(todoId);
            const record = todos.get(id);
            const next = applyTodoEvent(record, event, {
              version: (record?.todo.version ?? 0) + 1,
              occurredAt: decodeUtcTimestamp(clock.stamp()),
            });
            if (next === undefined) {
              todos.delete(id);
              deletedTodos.add(id);
            } else todos.set(id, next);
          }
        }
        return mockJsonResponse(todoView());
      }
      if (request.method === "GET" && request.path === "/api/chat/bootstrap") {
        return mockJsonResponse(
          decodeFolderlessThreadBootstrap({
            settings: folderlessSettings(clock.now),
            threads: folderlessThreads,
          }),
        );
      }
      if (request.method === "GET" && request.path === "/api/work/threads/bootstrap") {
        // The seeded folder thread has a turn running, so Status shows a Working row.
        return mockJsonResponse(
          decodeFolderThreadBootstrap({
            threads: folderThreads,
            runtime: folderThreads
              .filter((thread) => String(thread.id) === FOLDER_THREAD_ID)
              .map((thread) => ({ threadId: thread.id, executing: true })),
          }),
        );
      }
      if (request.method === "GET" && request.path.startsWith("/api/work/turns/transcript/")) {
        const threadId = decodeURIComponent(
          request.path.slice("/api/work/turns/transcript/".length),
        );
        const turns = (folderTurns.get(threadId) ?? []).map((turn) =>
          turn.status === "accepted"
            ? {
                ...turn,
                status: "completed",
                response: sampleReply(String(turn.prompt)),
                transcript: [
                  { role: "user", text: turn.prompt },
                  { role: "assistant", text: sampleReply(String(turn.prompt)) },
                ],
                version: 2,
                updatedAt: clock.stamp(),
              }
            : turn,
        );
        folderTurns.set(threadId, turns);
        return mockJsonResponse({ threadId, turns, liveCursor: turns.length });
      }
      // What waits on the person, as the computer lists it for the Inbox and
      // Home's Needs you: the checklist thread's approvals and question.
      if (request.method === "GET" && request.path === "/api/pending-requests") {
        const only = new URLSearchParams(request.query ?? "").get("threadId");
        return mockJsonResponse({
          requests: workRequests
            .filter((entry) => only === null || entry.threadId === only)
            .map((entry) => samplePendingRequest(entry, folderThreads)),
          asks: [],
          truncated: false,
        });
      }
      if (
        (request.method === "GET" && request.path === "/api/provider-usage-limits") ||
        (request.method === "POST" && request.path === "/api/provider-usage-limits/refresh")
      ) {
        return mockJsonResponse(sampleUsageLimits(clock));
      }
      if (request.method === "POST" && request.path === "/api/usage/local-history") {
        return mockJsonResponse(usageHistory(String(request.body)));
      }
      if (request.method === "GET" && request.path === "/api/work/requests") {
        const threadId = new URLSearchParams(request.query ?? "").get("threadId");
        return mockJsonResponse({
          requests: workRequests.filter((entry) => entry.threadId === threadId),
        });
      }
      if (request.method === "POST" && request.path === "/api/work/requests/commands") {
        const command = JSON.parse(String(request.body ?? "{}")) as {
          readonly kind?: string;
          readonly requestId?: string;
          readonly resolution?: { readonly kind: "approval" | "user-input" };
        };
        const index = workRequests.findIndex((entry) => entry.requestId === command.requestId);
        const pending = workRequests[index];
        if (pending !== undefined && command.kind === "cancel-work-request") {
          workRequests.splice(index, 1);
          return mockJsonResponse({
            kind: "work-request-cancelled",
            request: {
              ...pending,
              status: "cancelled",
              settledAt: clock.stamp(),
              version: pending.version + 1,
            },
          });
        }
        if (pending === undefined || command.resolution === undefined) {
          return new Response("Mock route not found", { status: 404 });
        }
        const resolved = {
          ...pending,
          status: "resolved",
          resolution: command.resolution,
          settledAt: clock.stamp(),
          version: pending.version + 1,
        };
        workRequests.splice(index, 1);
        return mockJsonResponse({ kind: "work-request-resolved", request: resolved });
      }
      // The phone acts as the host's own person, so it is offered the
      // device's own tools.
      if (request.method === "GET" && request.path === "/api/remote/auth/device") {
        return mockJsonResponse({
          deviceId: "85000000-0000-4000-8000-000000000001",
          deviceLabel: "Phone",
          origin: "https://phone.octant.invalid",
          credentialGeneration: 1,
          createdAt: clock.earlier,
          expiresAt: clock.ago(-365 * 24 * 60),
          lastSeenAt: clock.now,
          state: "active",
          actsAsHostPerson: true,
        });
      }
      if (request.method === "POST" && request.path === "/api/code/project-terminals") {
        const command = JSON.parse(String(request.body ?? "{}")) as {
          readonly kind: string;
          readonly projectId: string;
          readonly terminalId: string;
          readonly data?: string;
          readonly afterCharacters?: number;
        };
        // One shell is already running at the computer, so the sheet shows
        // its list; picking it up reads that shell's recent output.
        const shellAtComputer = "85000000-0000-4000-8000-0000000000c1";
        if (command.kind === "list-running") {
          return mockJsonResponse({
            kind: "project-shells-running",
            projectId: command.projectId,
            shells: [{ terminalId: shellAtComputer, openedFrom: { kind: "window" } }],
          });
        }
        if (command.kind === "attach" && command.terminalId === shellAtComputer) {
          terminalId = shellAtComputer;
          terminalOutput =
            "\u001b[1;32malex@studio\u001b[0m:\u001b[34m~/launch\u001b[0m$ bun run build\r\n" +
            "Bundled 214 modules\r\n" +
            "\u001b[1;32malex@studio\u001b[0m:\u001b[34m~/launch\u001b[0m$ ";
        }
        if (command.kind === "start") {
          terminalId = command.terminalId;
          terminalOutput =
            "\u001b[1;32malex@studio\u001b[0m:\u001b[34m~/launch\u001b[0m$ ls\r\n" +
            "checklist.md  press-kit  visa-letters\r\n" +
            "\u001b[1;32malex@studio\u001b[0m:\u001b[34m~/launch\u001b[0m$ ";
        }
        if (command.kind === "write" && command.data !== undefined) {
          // Echoes typing as a shell does, runs the line on Return, and
          // answers Backspace and Control-C, since the terminal sends keys.
          for (const key of command.data) {
            if (key === "\r") {
              terminalOutput += `\r\n${terminalLine === "" ? "" : `ran ${terminalLine}\r\n`}$ `;
              terminalLine = "";
            } else if (key === "\u007f") {
              if (terminalLine.length > 0) terminalOutput += "\b \b";
              terminalLine = terminalLine.slice(0, -1);
            } else if (key === "\u0003") {
              terminalOutput += "^C\r\n$ ";
              terminalLine = "";
            } else if (key >= " ") {
              terminalOutput += key;
              terminalLine += key;
            }
          }
        }
        const ended = command.kind === "stop" || terminalId !== command.terminalId;
        const terminal = {
          projectId: command.projectId,
          terminalId: command.terminalId,
          state: ended ? "exited" : "running",
          posture: "approval-gated",
        };
        if (command.kind === "read-output") {
          const after = Math.min(command.afterCharacters ?? 0, terminalOutput.length);
          return mockJsonResponse({
            kind: "project-terminal",
            terminal,
            output: {
              text: terminalOutput.slice(after),
              replace: false,
              characters: terminalOutput.length,
            },
          });
        }
        if (command.kind === "stop") terminalId = undefined;
        return mockJsonResponse({ kind: "project-terminal", terminal });
      }
      if (request.method === "POST" && request.path === "/api/browser/project-contexts") {
        const command = JSON.parse(String(request.body ?? "{}")) as {
          readonly kind: string;
          readonly projectId: string;
          readonly url?: string;
        };
        const view = {
          projectId: command.projectId,
          mode:
            command.projectId === CHECKOUT_PROJECT_ID ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder,
          subjectId: "85000000-0000-4000-8000-000000000002",
        };
        if (command.kind !== "open" || command.url === undefined) {
          return mockJsonResponse({ kind: "project-browser", browser: view });
        }
        // A small picture of a booking page, as the host would send the page's own.
        const picture =
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAUAAAADwBAMAAACDA6BYAAAAMFBMVEX08erJ" +
          "1uPj08nY0sTUz8HOyLvPyLjBvLCkoJaBfndmZWBcWldLSkhBQUA9PDw5OTiCgoyXAAAB9klEQVR42u3Y" +
          "zyvDcRzH8dd3NoQyByk5jBwc5EIpB+3AcfX9BySJk6PVypIfK1flJBdHxx3MBZk7WbODm+9BUmotUcbX" +
          "vg4LTZTCvt94Pi+f79ba99Gnb/vu/ZWIiIiI6D9nvBz0ewz2lCmvPq/vIECAAAECBPiTwCnVhyveaHxb" +
          "R70AvFFn+rNP7roDrHk5aJekvH/IjtrXkxM7ya3kSdS2aifNu5nC+OBRae3wcaevqXlmLFkdmHP10Q7m" +
          "w82RuGncpyQpEjdlXJ0Oz4+cXah1TwrOmcPzoSrvoL/iVSnY25YwlL6WpIGEIaUbVuz+9QZFNhpl28Fe" +
          "291r8Kn7vBg7cCxJvmAxdiDJKf+v7ZSUd+MafLeDPisQCEnSbY1ygZAUrsv5j8N120vmriTl/C7/Dl5m" +
          "sssZSUotFrLLGTk9Hdml/Z4OPY5Ikk4XLW/PJLOr8QVPzyS5RJqpjqkOIECAAAESERERERF9sdenW9O/" +
          "doqHTaY6gAABAgRIRETk3kzyvYmFezFAgAABAiQiImaSas0f3IsBAgQIECARERERERFVtdfngy3f/y6n" +
          "UF67fgJWspiLAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAg" +
          "QIAAAQIESERERER/rGdjU2qnYean+QAAAABJRU5ErkJggg==";
        return mockJsonResponse({
          kind: "project-browser",
          browser: {
            ...view,
            context: {
              contextId: "85000000-0000-4000-8000-000000000003",
              state: "active",
              profile: "private",
            },
            page: { url: command.url, title: "Venue booking", screenshotDataUrl: picture },
          },
        });
      }
      if (request.method === "POST" && request.path === "/api/canvas/import-html") {
        const command = JSON.parse(String(request.body ?? "{}")) as {
          readonly requestId: string;
          readonly originThreadId: string;
          readonly workspace: unknown;
          readonly title?: string;
          readonly fileName?: string;
        };
        const title = command.title ?? command.fileName ?? "Imported page";
        const authority = {
          filesystem: false,
          shell: false,
          git: false,
          network: false,
          tools: true,
          subagents: false,
          executionPolicy: "plan",
          permissionPersistence: "current-session",
        };
        const shared = {
          schemaVersion: 1,
          canvasId: "85000000-0000-4000-8000-000000000004",
          versionId: "85000000-0000-4000-8000-000000000005",
          originThreadId: command.originThreadId,
          scope: { hostId: "local", mode: THREAD_ROUTE.text, workspace: command.workspace },
          title,
          createdAt: clock.stamp(),
        };
        return mockJsonResponse({
          kind: "imported",
          receipt: {
            ...shared,
            kind: "canvas-create-receipt",
            receiptId: "85000000-0000-4000-8000-000000000006",
            requestId: command.requestId,
            intent: "blank",
            effectiveAuthority: authority,
            outcome: "ready",
          },
          card: {
            ...shared,
            kind: "canvas-reference-card",
            cardId: "85000000-0000-4000-8000-000000000007",
            status: "ready",
            authority,
            actorId: "85000000-0000-4000-8000-000000000008",
            providerInstanceId: PROVIDER_ID,
            modelId: MODEL_ID,
            actionCount: 0,
          },
          frame: "static",
          dropped: [
            { kind: "stylesheet", count: 1, examples: ["https://fonts.example/inter.css"] },
            { kind: "link", count: 3, examples: ["https://example.com/tickets"] },
          ],
        });
      }
      if (request.method === "POST" && request.path === THREAD_COMMAND_PATH.startFolderTurn) {
        const command = JSON.parse(String(request.body ?? "{}")) as {
          readonly threadId?: string;
          readonly requestId?: string;
          readonly turnId?: string;
          readonly prompt?: string;
          readonly authority?: { readonly projectId?: string };
        };
        if (command.threadId === undefined || command.prompt === undefined) {
          return new Response("Mock route not found", { status: 404 });
        }
        const turn = {
          requestId: command.requestId,
          threadId: command.threadId,
          turnId: command.turnId,
          projectId: command.authority?.projectId ?? PROJECT_ID,
          authority: command.authority,
          status: "accepted",
          prompt: command.prompt,
          transcript: [{ role: "user", text: command.prompt }],
          capabilities: {
            workspace: "project-backed",
            confinement: "project-root-confined",
            shell: "denied",
            git: "denied",
            worktree: "denied",
            pullRequest: "denied",
            code: "denied",
          },
          version: 1,
          acceptedAt: clock.stamp(),
          updatedAt: clock.stamp(),
        };
        folderTurns.set(command.threadId, [...(folderTurns.get(command.threadId) ?? []), turn]);
        return mockJsonResponse({ kind: "accepted", turn });
      }
      if (
        request.method === "GET" &&
        request.path.startsWith("/api/code/threads/") &&
        request.path.endsWith("/conversation/window")
      ) {
        const threadId = decodeURIComponent(
          request.path.slice("/api/code/threads/".length, -"/conversation/window".length),
        );
        // Answers one page as the host does: the newest, the page before a
        // turn, or the page ending with one; a turn the thread lacks is stale.
        const params = new URLSearchParams(request.query ?? "");
        const limit = Number(params.get("limit") ?? "20");
        const turns = checkoutTurns.get(threadId) ?? [];
        const anchor = params.get("through") ?? params.get("before");
        const at =
          anchor === null ? -1 : turns.findIndex((turn) => String(turn.operationId) === anchor);
        if (anchor !== null && at < 0) {
          return mockJsonResponse(
            { category: "stale", message: "That turn is no longer in this thread." },
            { status: 409 },
          );
        }
        const end = anchor === null ? turns.length : params.has("through") ? at + 1 : at;
        const start = Math.max(0, end - limit);
        return mockJsonResponse({
          version: 1,
          threadId,
          turns: turns.slice(start, end),
          hasEarlier: start > 0,
          hasLater: end < turns.length,
        });
      }
      if (
        request.method === "GET" &&
        request.path.startsWith("/api/code/threads/") &&
        request.path.endsWith("/conversation")
      ) {
        const threadId = decodeURIComponent(
          request.path.slice("/api/code/threads/".length, -"/conversation".length),
        );
        const turns = checkoutTurns.get(threadId) ?? [];
        return mockJsonResponse({
          version: 3,
          threadId,
          turns,
          nextCursor: turns.length,
          hasMore: false,
        });
      }
      if (request.method === "POST" && request.path === "/api/code/evidence/batch") {
        const body = JSON.parse(String(request.body ?? "{}")) as {
          readonly threadId?: string;
          readonly items?: ReadonlyArray<{
            readonly operationId?: string;
            readonly contentId?: string;
          }>;
        };
        const items = (body.items ?? []).flatMap((item) => {
          if (item.operationId === undefined || item.contentId === undefined) return [];
          const evidence = codeEvidence.get(item.contentId);
          if (evidence === undefined) return [];
          return [
            {
              operationId: item.operationId,
              contentId: item.contentId,
              text: evidence.text,
            },
          ];
        });
        return mockJsonResponse({ threadId: body.threadId, items });
      }
      if (request.method === "GET" && request.path === "/api/code/bootstrap") {
        return mockJsonResponse(
          decodeCheckoutThreadBootstrap({
            settings: checkoutSettings(clock.now),
            threads: checkoutThreads,
            checkouts: [codeCheckout],
            activity: [],
            // The review thread's agent is at work, so Home still counts one Working.
            runtime: checkoutThreads
              .filter(
                (thread) =>
                  String(thread.id) === CHECKOUT_THREAD_ID && thread.lifecycle === "active",
              )
              .map((thread) => ({ threadId: thread.id, executing: true })),
          }),
        );
      }
      if (request.method === "POST" && request.path === "/api/code/board") {
        return mockJsonResponse(createCodeBoardView(checkoutThreads, clock.stamp()));
      }
      if (request.method === "GET" && request.path === "/api/providers/bootstrap") {
        return mockJsonResponse(providerSnapshot(clock));
      }
      if (request.method === "GET" && request.path === "/api/projects/bootstrap") {
        return mockJsonResponse(projects.withAdded(projectBootstrap(clock)));
      }
      const projectAnswer = projects.answer(request, () => projectBootstrap(clock));
      if (projectAnswer !== undefined) return projectAnswer;
      if (request.method === "GET" && request.path.endsWith("/events")) {
        return waitForAbort(request.signal);
      }
      if (request.method === "GET" && request.path.startsWith("/api/chat/threads/")) {
        const threadId = decodeURIComponent(request.path.slice("/api/chat/threads/".length));
        const view = folderlessThreadViews.get(threadId);
        return view === undefined
          ? new Response("missing", { status: 404 })
          : mockJsonResponse(view);
      }
      if (request.method === "GET" && request.path.startsWith("/api/code/threads/")) {
        const threadId = decodeURIComponent(request.path.slice("/api/code/threads/".length));
        const thread = checkoutThreads.find((candidate) => String(candidate.id) === threadId);
        return thread === undefined
          ? new Response("missing", { status: 404 })
          : mockJsonResponse({ thread, checkout: codeCheckout, lastSequence: 0 });
      }
      if (request.method === "POST") {
        const git = codeGit.answer(request.path, String(request.body ?? "{}"));
        if (git !== undefined) return mockJsonResponse(git);
      }
      if (request.method === "POST" && request.path === THREAD_COMMAND_PATH.checkout) {
        const received = JSON.parse(String(request.body ?? "{}")) as {
          readonly kind?: string;
          readonly diffPaths?: ReadonlyArray<string>;
          readonly gitOperationId?: string;
          readonly operationId?: string;
          readonly threadId?: string;
          readonly sessionId?: string;
          readonly title?: string;
          readonly providerInstanceId?: string;
          readonly modelId?: string;
          readonly deliveryTarget?: ThreadWithCheckout["deliveryTarget"];
          readonly prompt?: {
            readonly contentId?: string;
            readonly digest?: string;
            readonly byteLength?: number;
          };
          readonly thread?: {
            readonly id?: string;
            readonly title?: string;
            readonly providerInstanceId?: string;
            readonly modelId?: string;
            readonly deliveryTarget?: ThreadWithCheckout["deliveryTarget"];
          };
        };
        const command =
          received.kind === undefined
            ? received
            : { ...received, kind: readThreadCommandKind(received.kind) };
        const restedCode = applyMockRest(
          THREAD_COMMAND.checkout,
          checkoutThreads,
          command,
          decodeThreadWithCheckout,
          clock.stamp(),
        );
        if (restedCode !== undefined) {
          return mockJsonResponse({ kind: "thread-updated", thread: restedCode });
        }
        if (
          command.kind === THREAD_COMMAND.checkout.scheduleUsageResume ||
          command.kind === THREAD_COMMAND.checkout.cancelUsageResume
        ) {
          // Binds the opt-in to the waiting turn's limit the way the host does.
          const index = checkoutThreads.findIndex(
            (thread) => String(thread.id) === command.threadId,
          );
          const current = checkoutThreads[index];
          const stopped = (checkoutTurns.get(String(command.threadId)) ?? []).at(-1);
          const failure = stopped?.failure as
            | { readonly usageLimit?: { readonly resetsAt?: string } }
            | undefined;
          if (current === undefined) return new Response("missing", { status: 404 });
          const { usageResume: _withdrawn, ...withoutResume } = current;
          const next = decodeThreadWithCheckout(
            command.kind === THREAD_COMMAND.checkout.cancelUsageResume
              ? { ...withoutResume, version: current.version + 1 }
              : {
                  ...current,
                  usageResume: {
                    status: "scheduled",
                    record: {
                      threadId: String(current.id),
                      turnId: command.operationId,
                      providerInstanceId: PROVIDER_ID,
                      usageLimit: failure?.usageLimit,
                      resetsAt: failure?.usageLimit?.resetsAt,
                      scheduledAt: clock.stamp(),
                    },
                  },
                  version: current.version + 1,
                },
          );
          checkoutThreads[index] = next;
          return mockJsonResponse({ kind: "thread-updated", thread: next });
        }
        if (command.kind === "prepare-code-project-checkout") {
          return mockJsonResponse({
            kind: "checkout-prepared",
            bindingRevisionId: BINDING_ID,
            checkout: codeCheckout,
          });
        }
        if (command.kind === "get-worktree-remote-facts") {
          return mockJsonResponse({
            kind: "worktree-remote-facts-retrieved",
            projectId: CHECKOUT_PROJECT_ID,
            facts: { remotes: ["origin"], defaultRemote: "origin" },
          });
        }
        const createdThreadFields =
          command.kind === THREAD_COMMAND.checkout.create
            ? command.thread === undefined
              ? undefined
              : {
                  id: command.thread.id,
                  title: command.thread.title,
                  providerInstanceId: command.thread.providerInstanceId,
                  modelId: command.thread.modelId,
                  deliveryTarget: command.thread.deliveryTarget,
                }
            : command.kind === THREAD_COMMAND.checkout.createManaged
              ? {
                  id: command.threadId,
                  title: command.title,
                  providerInstanceId: command.providerInstanceId,
                  modelId: command.modelId,
                  deliveryTarget: command.deliveryTarget,
                }
              : undefined;
        if (
          createdThreadFields !== undefined &&
          createdThreadFields.id !== undefined &&
          createdThreadFields.title !== undefined &&
          createdThreadFields.providerInstanceId !== undefined &&
          createdThreadFields.modelId !== undefined &&
          createdThreadFields.deliveryTarget !== undefined
        ) {
          const thread = {
            ...createCheckoutThread(clock, "active"),
            id: createdThreadFields.id,
            title: createdThreadFields.title,
            providerInstanceId: createdThreadFields.providerInstanceId,
            modelId: createdThreadFields.modelId,
            deliveryTarget: createdThreadFields.deliveryTarget,
            version: 1,
            createdAt: clock.stamp(),
            updatedAt: clock.stamp(),
          } as ThreadWithCheckout;
          checkoutThreads.unshift(thread);
          return mockJsonResponse(
            command.kind === THREAD_COMMAND.checkout.create
              ? { kind: "thread-created", thread }
              : {
                  kind: "managed-thread-created",
                  thread,
                  checkout: codeCheckout,
                  provenance: {
                    receiptId: "90000000-0000-4000-8000-000000000001",
                    mode: "local",
                    branch: REVIEW_BRANCH,
                    resolvedHead: "a".repeat(40),
                  },
                },
          );
        }
        if (command.kind === "start-provider-turn" && command.operationId !== undefined) {
          if (
            command.threadId !== undefined &&
            command.prompt?.contentId !== undefined &&
            command.prompt.digest !== undefined &&
            command.prompt.byteLength !== undefined
          ) {
            const existing = checkoutTurns.get(command.threadId) ?? [];
            const assistant: Array<{
              readonly contentId: string;
              readonly digest: string;
              readonly byteLength: number;
            }> = [];
            const prompt = codeEvidence.get(command.prompt.contentId);
            if (prompt !== undefined) {
              const text = sampleReply(prompt.text);
              const reply = {
                contentId: globalThis.crypto.randomUUID(),
                digest: mockDigest(codeEvidence.size + 1),
                byteLength: new TextEncoder().encode(text).byteLength,
              };
              codeEvidence.set(reply.contentId, { ...reply, text });
              assistant.push(reply);
            }
            checkoutTurns.set(command.threadId, [
              ...existing,
              {
                operationId: command.operationId,
                providerInstanceId: PROVIDER_ID,
                modelId: MODEL_ID,
                sessionId: command.sessionId ?? globalThis.crypto.randomUUID(),
                prompt: {
                  contentId: command.prompt.contentId,
                  digest: command.prompt.digest,
                  byteLength: command.prompt.byteLength,
                },
                assistant,
                status: "completed",
                startedAt: clock.stamp(),
                updatedAt: clock.stamp(),
              },
            ]);
          }
          return mockJsonResponse({
            kind: "provider-turn-state",
            operationId: command.operationId,
            state: "running",
          });
        }
        if (command.kind === "observe-git" && command.operationId !== undefined) {
          const diffId = globalThis.crypto.randomUUID();
          const git = codeGit.checkout(command.threadId ?? CHECKOUT_THREAD_ID).observation();
          const files = parseUnifiedDiff(MOCK_WORKING_TREE_DIFF, { retainSource: true }).filter(
            (file) => git.changedPaths.includes(file.path),
          );
          const text = files
            .filter((file) => !command.diffPaths || command.diffPaths.includes(file.path))
            .map(({ source }) => MOCK_WORKING_TREE_DIFF.slice(source?.start, source?.end))
            .join("");
          const byteLength = new TextEncoder().encode(text).byteLength;
          codeEvidence.set(diffId, {
            contentId: diffId,
            digest: "8".repeat(64),
            byteLength,
            text,
          });
          return mockJsonResponse({
            kind: "git-observed",
            operationId: command.operationId,
            gitOperationId: command.gitOperationId,
            ...git,
            insertions: files.reduce((sum, file) => sum + file.additions, 0),
            deletions: files.reduce((sum, file) => sum + file.deletions, 0),
            diff: { contentId: diffId, digest: "8".repeat(64), byteLength, truncated: false },
            upstream: null,
            worktrees: [],
          });
        }
        if (command.kind === "observe-pull-request" && command.operationId !== undefined) {
          return mockJsonResponse(pullRequestReview(command.operationId));
        }
        return mockJsonResponse({
          kind: "pull-request-state",
          operationId: command.operationId,
          state: "failed",
          failureCode: "checks",
        });
      }
      if (request.method === "PUT" && request.path === "/api/code/evidence") {
        const body = String(request.body ?? "");
        const contentId = globalThis.crypto.randomUUID();
        const digest = "f".repeat(64);
        const byteLength = new TextEncoder().encode(body).byteLength;
        codeEvidence.set(contentId, { contentId, digest, byteLength, text: body });
        return mockJsonResponse({
          contentId,
          digest,
          byteLength,
        });
      }
      if (request.method === "GET" && request.path === "/api/chat/transcript-search") {
        // Matches message bodies the way the host does, naming the turn each one is in.
        const needle = new URLSearchParams(request.query ?? "").get("q")?.toLowerCase() ?? "";
        const hits = folderlessThreads.flatMap((thread) => {
          const view = folderlessThreadViews.get(String(thread.id));
          if (view === undefined || needle.length === 0) return [];
          return view.contents
            .filter((content) => content.body.toLowerCase().includes(needle))
            .flatMap((content) => {
              const turn = view.turns.find(
                (entry) =>
                  String(entry.userMessageRef.contentId) === String(content.contentId) ||
                  entry.attempts.some((attempt) =>
                    attempt.responseRefs.some(
                      (ref) => String(ref.contentId) === String(content.contentId),
                    ),
                  ),
              );
              if (turn === undefined) return [];
              const at = content.body.toLowerCase().indexOf(needle);
              return [
                {
                  threadId: thread.id,
                  title: thread.title,
                  lifecycle: thread.lifecycle,
                  turnId: turn.id,
                  snippet: content.body.slice(at < 40 ? 0 : at - 40, at + 100),
                },
              ];
            });
        });
        return mockJsonResponse({ query: needle, hits, truncated: false });
      }
      if (request.method === "GET" && request.path === "/api/work/transcript-search") {
        // One hit per turn whose prompt or reply holds the text, as the host answers.
        const needle = new URLSearchParams(request.query ?? "").get("q")?.toLowerCase() ?? "";
        const hits = folderThreads.flatMap((thread) =>
          (folderTurns.get(String(thread.id)) ?? []).flatMap((turn) => {
            const body = [turn.prompt, turn.response]
              .filter((text): text is string => typeof text === "string")
              .find((text) => needle.length > 0 && text.toLowerCase().includes(needle));
            return body === undefined
              ? []
              : [
                  {
                    threadId: thread.id,
                    turnId: turn.turnId,
                    title: thread.title,
                    lifecycle: thread.lifecycle === "archived" ? "archived" : "active",
                    projectId: thread.projectId,
                    snippet: mockSnippet(body, needle),
                  },
                ];
          }),
        );
        return mockJsonResponse({ query: needle, hits, truncated: false });
      }
      if (request.method === "GET" && request.path === "/api/code/transcript-search") {
        // One hit per provider turn, named by its operation, reading the evidence text.
        const needle = new URLSearchParams(request.query ?? "").get("q")?.toLowerCase() ?? "";
        const textOf = (reference: unknown) =>
          typeof reference === "object" && reference !== null && "contentId" in reference
            ? codeEvidence.get(String(reference.contentId))?.text
            : undefined;
        const hits = checkoutThreads.flatMap((thread) =>
          (checkoutTurns.get(String(thread.id)) ?? []).flatMap((turn) => {
            const reply = Array.isArray(turn.assistant) ? turn.assistant.map(textOf).join("") : "";
            const body = [textOf(turn.prompt), reply]
              .filter((text): text is string => typeof text === "string")
              .find((text) => needle.length > 0 && text.toLowerCase().includes(needle));
            return body === undefined
              ? []
              : [
                  {
                    threadId: thread.id,
                    operationId: turn.operationId,
                    title: thread.title,
                    lifecycle: thread.lifecycle === "archived" ? "archived" : "active",
                    projectId: thread.projectId,
                    snippet: mockSnippet(body, needle),
                  },
                ];
          }),
        );
        return mockJsonResponse({ query: needle, hits, truncated: false });
      }
      if (request.method === "POST" && request.path === THREAD_COMMAND_PATH.text) {
        const received = JSON.parse(String(request.body ?? "{}")) as {
          readonly kind?: string;
          readonly title?: string;
          readonly threadId?: string;
          readonly prompt?: string;
          readonly providerInstanceId?: string;
          readonly modelId?: string;
          readonly modelOptionValues?: unknown;
        };
        const command =
          received.kind === undefined
            ? received
            : { ...received, kind: readThreadCommandKind(received.kind) };
        const restedFolderlessThread = applyMockRest(
          THREAD_COMMAND.text,
          folderlessThreads,
          command,
          decodeThreadWithoutFolder,
          clock.stamp(),
        );
        if (restedFolderlessThread !== undefined) {
          return mockJsonResponse({ kind: "thread-updated", thread: restedFolderlessThread });
        }
        if (command.kind === THREAD_COMMAND.text.create) {
          const thread = createFolderlessThread({
            id: command.threadId ?? mockUuid(0x84, ++mockFolderlessMutationSequence),
            title: command.title ?? "New thread",
            updatedAt: clock.stamp(),
            earlier: clock.earlier,
          });
          folderlessThreads.unshift(thread);
          folderlessThreadViews.set(String(thread.id), createFolderlessView(thread, false, clock));
          return mockJsonResponse({ kind: "thread-created", thread });
        }
        if (command.kind === THREAD_COMMAND.text.changeProvider && command.threadId !== undefined) {
          const thread = folderlessThreads.find((entry) => String(entry.id) === command.threadId);
          if (thread === undefined) return new Response("missing", { status: 404 });
          // The chosen model stays chosen, as a computer keeps it: the sample
          // offers several, and a change that only bumped the version put the
          // next message back on the first.
          const updated = decodeThreadWithoutFolder({
            ...thread,
            ...(command.providerInstanceId === undefined
              ? {}
              : { providerInstanceId: command.providerInstanceId }),
            ...(command.modelId === undefined ? {} : { modelId: command.modelId }),
            ...(command.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: command.modelOptionValues }),
            version: thread.version + 1,
            updatedAt: clock.stamp(),
          });
          const index = folderlessThreads.findIndex(
            (entry) => String(entry.id) === command.threadId,
          );
          if (index >= 0) folderlessThreads[index] = updated;
          const view = folderlessThreadViews.get(command.threadId);
          if (view !== undefined) {
            folderlessThreadViews.set(command.threadId, { ...view, thread: updated });
          }
          return mockJsonResponse({ kind: "thread-updated", thread: updated });
        }
        if (
          command.kind === THREAD_COMMAND.text.sendTurn &&
          command.threadId !== undefined &&
          command.prompt !== undefined
        ) {
          const view = folderlessThreadViews.get(command.threadId);
          if (view === undefined) return new Response("missing", { status: 404 });
          const nextView = appendMockFolderlessTurn(
            view,
            command.prompt,
            ++mockFolderlessMutationSequence,
            clock.stamp(),
          );
          folderlessThreadViews.set(command.threadId, nextView);
          const threadIndex = folderlessThreads.findIndex(
            (entry) => String(entry.id) === command.threadId,
          );
          if (threadIndex >= 0) folderlessThreads[threadIndex] = nextView.thread;
          return mockJsonResponse({ kind: "turn-created", turn: nextView.turns.at(-1) });
        }
        return mockJsonResponse({ kind: "command-accepted" });
      }
      if (request.method === "POST" && request.path === THREAD_COMMAND_PATH.folder) {
        const received = JSON.parse(String(request.body ?? "{}")) as {
          readonly kind?: string;
          readonly threadId?: string;
          readonly projectId?: string;
          readonly title?: string;
          readonly providerInstanceId?: string;
          readonly modelId?: string;
        };
        const command =
          received.kind === undefined
            ? received
            : { ...received, kind: readThreadCommandKind(received.kind) };
        const restedWork = applyMockRest(
          THREAD_COMMAND.folder,
          folderThreads,
          command,
          decodeThreadWithFolderGrant,
          clock.stamp(),
        );
        if (restedWork !== undefined) {
          return mockJsonResponse({ kind: "thread-updated", thread: restedWork });
        }
        if (command.kind !== THREAD_COMMAND.folder.create) {
          return new Response("Mock route not found", { status: 404 });
        }
        const thread = createFolderThread(clock, {
          updatedAt: clock.stamp(),
          id: command.threadId,
          projectId: command.projectId,
          title: command.title,
          providerInstanceId: command.providerInstanceId,
          modelId: command.modelId,
        });
        folderThreads.unshift(thread);
        return mockJsonResponse({ kind: "thread-created", thread });
      }
      if (
        request.method === "GET" &&
        (/^\/api\/chat\/attachments\/[^/]+\/picture$/.test(request.path) ||
          request.path === "/api/work/attachments/picture" ||
          request.path === "/api/code/attachments/picture")
      ) {
        // The mock keeps no bytes, so every attachment has the same small
        // drawing of a screen for its picture.
        return new Response(
          Uint8Array.from(atob(MOCK_ATTACHMENT_PICTURE), (character) => character.charCodeAt(0)),
          { headers: { "content-type": "image/png" } },
        );
      }
      const attachmentMode =
        request.method === "POST" && request.path === "/api/chat/attachments"
          ? THREAD_ROUTE.text
          : request.method === "PUT" && request.path === "/api/work/attachments"
            ? THREAD_ROUTE.folder
            : request.method === "PUT" && request.path === "/api/code/attachments"
              ? THREAD_ROUTE.checkout
              : undefined;
      if (attachmentMode !== undefined) {
        // The mock keeps no bytes: it answers with what the host would record.
        const header = (name: string) => request.headers?.[`x-octant-${attachmentMode}-${name}`];
        const displayName = decodeURIComponent(header("display-name") ?? "attachment");
        const byteLength = request.body instanceof Uint8Array ? request.body.byteLength : 1;
        const fields = {
          displayName,
          mediaType: request.contentType ?? "image/jpeg",
          byteLength,
          digest: "0".repeat(64),
        };
        return mockJsonResponse(
          attachmentMode === THREAD_ROUTE.text
            ? {
                ...fields,
                id: header("attachment-id"),
                threadId: header("thread-id"),
                status: "finalized",
                createdAt: clock.stamp(),
              }
            : { ...fields, attachmentId: header("attachment-id") },
        );
      }
      if (
        request.method === "GET" &&
        request.path === `/api/projects/${CHECKOUT_PROJECT_ID}/environment`
      ) {
        const threadId =
          new URLSearchParams(request.query ?? "").get("threadId") ?? CHECKOUT_THREAD_ID;
        return mockJsonResponse({
          ...mockCheckoutEnvironment({
            projectId: CHECKOUT_PROJECT_ID,
            threadId,
            checkoutId: CHECKOUT_ID,
          }),
          ...codeGit.checkout(threadId).environment(),
        });
      }
      if (request.method === "POST" && request.path === "/api/code/local-servers/commands") {
        const body = JSON.parse(String(request.body ?? "{}")) as {
          readonly requestId?: string;
          readonly threadId?: string;
        };
        return mockJsonResponse(
          mockLocalServers({
            requestId: body.requestId ?? "",
            projectId: CHECKOUT_PROJECT_ID,
            threadId: body.threadId ?? CHECKOUT_THREAD_ID,
          }),
        );
      }
      if (request.method === "GET" && request.path === "/api/code/git/history") {
        const query = JSON.parse(new URLSearchParams(request.query ?? "").get("query") ?? "{}") as {
          readonly threadId?: string;
          readonly checkoutId?: string;
        };
        return mockJsonResponse(
          mockGitHistory({
            threadId: query.threadId ?? CHECKOUT_THREAD_ID,
            checkoutId: query.checkoutId ?? CHECKOUT_ID,
          }),
        );
      }
      if (request.method === "POST" && request.path === "/api/usage/query") {
        const body = JSON.parse(String(request.body ?? "{}")) as {
          readonly filter?: { readonly subjectAggregateId?: string };
        };
        const threadId = body.filter?.subjectAggregateId ?? CHECKOUT_THREAD_ID;
        return mockJsonResponse(
          threadId === CHECKOUT_THREAD_ID
            ? mockUsageQuery({ threadId, providerInstanceId: PROVIDER_ID, modelId: MODEL_ID })
            : {
                ...mockUsageQuery({ threadId, providerInstanceId: PROVIDER_ID, modelId: MODEL_ID }),
                turnMetrics: undefined,
              },
        );
      }
      if (request.method === "POST" && request.path === "/api/context/inspect") {
        const body = JSON.parse(String(request.body ?? "{}")) as { readonly subject?: unknown };
        return mockJsonResponse({ kind: "not-planned", subject: body.subject });
      }
      if (request.method === "GET" && request.path === "/api/reply-detail") {
        return mockJsonResponse({
          defaultLevel: shellSettings.settings.replyDetail,
          threads: shellSettings.settings.threadReplyDetail,
        });
      }
      if (request.path === SHELL_SETTINGS_PATH) {
        if (request.method === "GET") return mockJsonResponse(shellSettings);
        const asked = decodeShellSettingsReplacement(JSON.parse(String(request.body ?? "{}")));
        if (asked.expectedVersion !== shellSettings.version)
          return new Response(null, { status: 409 });
        shellSettings = {
          settings: asked.settings,
          version: decodeAggregateVersion(shellSettings.version + 1),
        };
        return mockJsonResponse({ kind: "settings-replaced", ...shellSettings });
      }
      const folderAnswer = answerFolders(request);
      if (folderAnswer !== undefined) return folderAnswer;
      const goalAnswer = goals.answer(request);
      if (goalAnswer !== undefined) return goalAnswer;
      if (request.method === "POST" && request.path === "/api/side-chats/commands") {
        return sideChats.command(request.body);
      }
      if (request.method === "GET" && request.path === "/api/plans") {
        return mockJsonResponse({ plan: null, history: [] });
      }
      if (request.method === "POST" && request.path === "/api/thread-mentions/trackers") {
        return mockJsonResponse({ candidates: [] });
      }
      if (request.method === "GET" && request.path === "/api/usage/hub-members") {
        return mockJsonResponse({ error: "Hub role is off." }, { status: 409 });
      }
      return new Response("Mock route not found", { status: 404 });
    },
  };
}

/**
 * The mock host's first Reply detail. A web preview may name the default and the
 * review thread's own level in its address (`?replyDetail=medium`,
 * `&threadReplyDetail=high`) so each level can be looked at; otherwise every
 * thread follows Low, as on a host where no one has chosen.
 */
function mockReplyDetail() {
  const search = new URLSearchParams(globalThis.location?.search ?? "");
  const level = (value: string | null) => REPLY_DETAIL_LEVELS.find((known) => known === value);
  const threadLevel = level(search.get("threadReplyDetail"));
  return {
    replyDetail: level(search.get("replyDetail")) ?? "low",
    threadReplyDetail:
      threadLevel === undefined
        ? []
        : [{ mode: THREAD_ROUTE.text, threadId: FOLDERLESS_THREAD_ID, level: threadLevel }],
  };
}

function registration(input: {
  readonly hostId: string;
  readonly origin: string;
  readonly label: string;
}): MobileHostRegistration {
  return {
    ...input,
    keyId: `mock-key-${input.hostId}`,
    credentialGeneration: 1,
    hostKeyFingerprint: "mock-fingerprint",
  };
}

/**
 * `clock` places the threads in time and stamps what the person does: the
 * offline demo and the development preview pass the device's clock, so each
 * row's age is counted from now; tests leave it at the fixed sample time.
 */
export function createMobileMockScenario(
  id: MobileMockScenarioId,
  options: { readonly clock?: () => Date } = {},
): MobileMockScenario {
  const clock = sampleClock(options.clock);
  const hoursAgo = (hours: number) => clock.ago(hours * 60);
  if (id === "empty") {
    return { id, label: "Empty workspace", hosts: [], health: [], transports: [] };
  }

  const studio = registration({
    hostId: STUDIO_HOST_ID,
    origin: "https://studio.octant.invalid",
    label: "Studio Mac",
  });
  const macbook = registration({
    hostId: MACBOOK_HOST_ID,
    origin: "https://travel.octant.invalid",
    label: "Travel MacBook",
  });
  const devbox = registration({
    hostId: DEVBOX_HOST_ID,
    origin: "https://devbox.octant.invalid",
    label: "Devbox",
  });
  const mainFolderlessThread = createFolderlessThread({
    id: FOLDERLESS_THREAD_ID,
    title: "Plan the beta release",
    updatedAt: hoursAgo(0.25),
    earlier: clock.earlier,
  });
  const waitingFolderlessThread = createFolderlessThread({
    id: FOLDERLESS_WAITING_ID,
    title: "Plan the device test pass",
    updatedAt: hoursAgo(26),
    earlier: clock.earlier,
  });
  const earlierFolderlessThread = createFolderlessThread({
    id: FOLDERLESS_EARLIER_ID,
    title: "Sketch the onboarding copy",
    updatedAt: hoursAgo(24 * 12),
    earlier: clock.earlier,
  });
  const folderThread = createFolderThread(clock, { updatedAt: hoursAgo(1) });
  const weekFolderThread = createFolderThread(clock, {
    id: FOLDER_WEEK_ID,
    title: "Vendor contract review",
    updatedAt: hoursAgo(24 * 3),
  });
  const checkoutThread = createCheckoutThread(clock, id === "stale" ? "waiting" : "active", {
    updatedAt: hoursAgo(0.5),
  });
  const resumeCheckoutThread = createCheckoutThread(clock, "waiting", {
    id: CHECKOUT_RESUME_THREAD_ID,
    title: "Speed up the sync worker",
    updatedAt: hoursAgo(30),
    // The one sample thread whose Git steps need no confirmation on the phone.
    executionPolicy: "full-access",
  });
  const studioTransport = createMockTransport({
    hostId: STUDIO_HOST_ID,
    folderlessThreads: [mainFolderlessThread, waitingFolderlessThread, earlierFolderlessThread],
    folderlessThreadViews: [
      createFolderlessView(mainFolderlessThread, true, clock),
      createFolderlessView(waitingFolderlessThread, false, clock),
      createFolderlessView(earlierFolderlessThread, false, clock),
    ],
    folderThreads: [folderThread, weekFolderThread],
    checkoutThreads: [checkoutThread, resumeCheckoutThread],
    usageResetsAt: hoursAgo(-2),
    clock,
  });
  const travelTransport = createMockTransport({
    hostId: MACBOOK_HOST_ID,
    folderlessThreads: [],
    folderlessThreadViews: [],
    folderThreads: [],
    checkoutThreads: [],
    clock,
  });

  if (id === "stale") {
    return {
      id,
      label: "Stale host",
      hosts: [studio],
      health: [
        {
          hostId: STUDIO_HOST_ID,
          origin: studio.origin,
          label: studio.label,
          kind: "stale",
          detail: "Last seen 12 minutes ago",
        },
      ],
      transports: [studioTransport],
    };
  }

  return {
    id,
    label: "Full workspace",
    hosts: [studio, macbook, devbox],
    health: [
      {
        hostId: STUDIO_HOST_ID,
        origin: studio.origin,
        label: studio.label,
        kind: "ready",
      },
      {
        hostId: MACBOOK_HOST_ID,
        origin: macbook.origin,
        label: macbook.label,
        kind: "stale",
        detail: "Last seen 2 hours ago",
      },
      {
        hostId: DEVBOX_HOST_ID,
        origin: devbox.origin,
        label: devbox.label,
        kind: "unavailable",
        detail: "Turned off",
      },
    ],
    transports: [studioTransport, travelTransport],
  };
}
