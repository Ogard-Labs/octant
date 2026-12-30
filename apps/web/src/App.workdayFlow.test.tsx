import { THREAD_COMMAND, THREAD_COMMAND_PATH } from "@octant/contracts/thread-protocol";
import {
  decodeCheckoutThreadCommandResult,
  decodeCheckoutThreadNavigation,
  decodeThreadId,
  decodeThreadPendingRequest,
  decodeThreadWithCheckout,
  decodeThreadWithFolderGrant,
  type ProjectBootstrap,
} from "@octant/contracts";
import { decodeHostId, LOCAL_HOST_ID, type HostIdentity } from "@octant/contracts/host";
import type { PlaybooksView } from "@octant/contracts/playbook";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import {
  AUTOMATION_UI_TEST_IDS,
  automationDefinitionFixture,
  automationRunFixture,
  automationSummaryFixture,
} from "@octant/domain/automation-fixtures";
import type { AutomationClient } from "@octant/client-runtime";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  backFromLaunchHome,
  chats,
  checkoutShellBootstrap,
  checkoutThreadId,
  client,
  codes,
  folderProjectId,
  folderThreadId,
  otherProjectId,
  projectBootstrap,
  projectId,
  projectWindowCapability,
  projects,
  providersWithToolModel,
  windowId,
} from "./App.test-fixtures";
import CoordinatorPlaybooksPanel from "./checkout/CoordinatorPlaybooksPanel";
import {
  CoordinatorWorkerRequests,
  type CoordinatorWorker,
  type CoordinatorWorkerRequestSource,
} from "./checkout/CoordinatorWorkerRequests";
import { CheckoutWorkspace } from "./checkout/CheckoutWorkspace";
import type { CheckoutThreadController } from "./checkout/useCheckoutThreadController";
import {
  composerStashRecoveryKey,
  emptyComposerStashDraft,
  hasComposerStashContent,
  type ComposerStashDraft,
  type ComposerStashLocation,
} from "./composer/composerStashDraft";
import * as stashStorage from "./composer/composerStashStore";
import type { ComposerDraftRecovery, SavedComposerDraft } from "./composer/composerStashStore";
import { decisionsFixture } from "./decisions/decisions.test-fixtures";
import { createPairedComputerCheckoutThreadClients } from "./host/pairedComputerCheckoutThreadClients";
import { HOST_ID, readyPairedBridge } from "./host/pairedComputerTestBridge.test-support";
import { PairedComputerCheckoutSurface } from "./host/PairedComputerCheckoutSurface";
import { queueTestHost } from "./messageQueue/queueTestHost.test-fixture";
import { useWindowThreadAttention } from "./notifications/useWindowThreadAttention";
import {
  codeApproval,
  codeQuestion,
  pendingIds,
  workApproval,
} from "./palette/pendingRequests.test-fixtures";
import { buildReviewEntries } from "./review/reviewModel";
import type { RemoteCheckoutSurfaceProps } from "./remote/RemoteWorkspace";
import type { ThreadNavigationItem } from "./shell/navigationModel";
import { isFinishedThread, isWaitingForReview } from "./shell/runningNow";
import { ThreadConnectionLostContext } from "./transcript/ThreadConnectionNotice";
import { workflowRunSummaryFixture } from "./automation/workflows/workflowTestFixtures";

const capturedRemoteSurfaces: RemoteCheckoutSurfaceProps[] = [];
vi.mock("./remote/RemoteWorkspace", () => ({
  RemoteCheckoutSurface: (props: RemoteCheckoutSurfaceProps) => {
    capturedRemoteSurfaces.push(props);
    return <p>Paired computer workspace</p>;
  },
}));

const siblingCheckoutThreadId = decodeThreadId("00000000-0000-4000-8000-000000000891");
const now = "2026-12-20T09:00:00.000Z";

const draftDisk = {
  saved: new Map<string, SavedComposerDraft>(),
  recovered: new Map<string, ComposerDraftRecovery>(),
  openWindows: new Set<string>(),
  listeners: new Set<() => void>(),
};

beforeAll(async () => {
  await import("./projects/ThreadSnoozeDialog");
  await import("./automation/AutomationCenter");
  await import("./automation/workflows/WorkflowsView");
  const changed = <Value,>(value: Value): Value => {
    for (const listener of draftDisk.listeners) listener();
    return value;
  };
  const makeRecovery = (
    location: ComposerStashLocation,
    beforeText: string,
    draft: ComposerStashDraft,
  ): ComposerDraftRecovery => ({
    location,
    revision: globalThis.crypto.randomUUID(),
    updatedAt: Date.now(),
    beforeText,
    draft,
  });
  const saveEntry = (source: ComposerStashLocation, draft: ComposerStashDraft) => {
    const entry: SavedComposerDraft = {
      id: globalThis.crypto.randomUUID(),
      source,
      savedAt: Date.now(),
      draft,
    };
    draftDisk.saved.set(entry.id, entry);
    return entry;
  };
  const store = {
    list: async (host: string) => {
      for (const [key, record] of draftDisk.recovered) {
        const { location } = record;
        if (
          location.host !== host ||
          location.threadId !== null ||
          location.windowId === undefined ||
          draftDisk.openWindows.has(location.windowId) ||
          !hasComposerStashContent(record.draft)
        ) {
          continue;
        }
        saveEntry(location, record.draft);
        draftDisk.recovered.delete(key);
      }
      return [...draftDisk.saved.values()]
        .filter((entry) => entry.source.host === host)
        .sort((left, right) => right.savedAt - left.savedAt);
    },
    readRecovery: async (location: ComposerStashLocation) =>
      draftDisk.recovered.get(composerStashRecoveryKey(location)),
    stash: async (
      move: {
        readonly location: ComposerStashLocation;
        readonly expectedRevision: string | undefined;
        readonly beforeText: string;
        readonly stillCurrent: () => boolean;
      },
      draft: ComposerStashDraft,
    ) => {
      const key = composerStashRecoveryKey(move.location);
      if (
        draftDisk.recovered.get(key)?.revision !== move.expectedRevision ||
        !move.stillCurrent()
      ) {
        return undefined;
      }
      const entry = saveEntry(move.location, draft);
      const cleared = makeRecovery(move.location, move.beforeText, emptyComposerStashDraft());
      draftDisk.recovered.set(key, cleared);
      return changed({ ...cleared, savedDraftId: entry.id });
    },
    restore: async (
      id: string,
      move: {
        readonly location: ComposerStashLocation;
        readonly expectedRevision: string | undefined;
        readonly beforeText: string;
        readonly stillCurrent: () => boolean;
      },
      draft: ComposerStashDraft,
    ) => {
      const key = composerStashRecoveryKey(move.location);
      if (
        draftDisk.saved.get(id)?.source.host !== move.location.host ||
        draftDisk.recovered.get(key)?.revision !== move.expectedRevision ||
        !move.stillCurrent()
      ) {
        return undefined;
      }
      const restored = makeRecovery(move.location, move.beforeText, draft);
      draftDisk.recovered.set(key, restored);
      draftDisk.saved.delete(id);
      return changed(restored);
    },
    revise: async (
      previous: ComposerDraftRecovery,
      draft: ComposerStashDraft,
      beforeText: string,
      location = previous.location,
    ) => {
      const key = composerStashRecoveryKey(previous.location);
      if (draftDisk.recovered.get(key)?.revision !== previous.revision) return undefined;
      const revised = makeRecovery(location, beforeText, draft);
      draftDisk.recovered.set(key, revised);
      return revised;
    },
    retire: async (previous: ComposerDraftRecovery) => {
      const key = composerStashRecoveryKey(previous.location);
      if (draftDisk.recovered.get(key)?.revision !== previous.revision) return false;
      draftDisk.recovered.delete(key);
      return true;
    },
    discardNewTaskRecovery: async (composerId: string, activeWindowId?: string) => {
      for (const [key, { location }] of draftDisk.recovered) {
        if (
          location.threadId === null &&
          location.composerId === composerId &&
          location.windowId === activeWindowId
        ) {
          draftDisk.recovered.delete(key);
        }
      }
    },
    discard: async (id: string, host: string) => {
      if (draftDisk.saved.get(id)?.source.host === host) draftDisk.saved.delete(id);
      changed(undefined);
    },
    keep: async (location: ComposerStashLocation, draft: ComposerStashDraft) => {
      const entry = saveEntry(location, draft);
      draftDisk.recovered.delete(composerStashRecoveryKey(location));
      return changed(entry);
    },
    track: async (location: ComposerStashLocation, draft: ComposerStashDraft) => {
      const key = composerStashRecoveryKey(location);
      const existing = draftDisk.recovered.get(key);
      if (existing !== undefined) return existing;
      const tracked = makeRecovery(location, "", draft);
      draftDisk.recovered.set(key, tracked);
      return tracked;
    },
    removePurgedThreads: async () => undefined,
  };
  vi.spyOn(stashStorage, "createComposerStashStore").mockReturnValue(store);
  vi.spyOn(stashStorage, "notifyDraftChange").mockImplementation(() => changed(undefined));
  vi.spyOn(stashStorage, "subscribeSavedComposerDrafts").mockImplementation((listener) => {
    draftDisk.listeners.add(listener);
    return () => {
      draftDisk.listeners.delete(listener);
    };
  });
  vi.spyOn(stashStorage, "removePurgedComposerDrafts").mockResolvedValue(undefined);
  vi.spyOn(stashStorage, "reconcileComposerStashPurges").mockResolvedValue(undefined);
  vi.spyOn(stashStorage, "connectComposerStashWindow").mockImplementation((id, _client, signal) => {
    draftDisk.openWindows.add(id);
    signal.addEventListener("abort", () => draftDisk.openWindows.delete(id), { once: true });
  });
  vi.spyOn(stashStorage, "discardComposerNewTaskRecovery").mockImplementation(
    store.discardNewTaskRecovery,
  );
});

beforeEach(() => {
  vi.stubGlobal("indexedDB", {});
  capturedRemoteSurfaces.length = 0;
});

afterEach(() => {
  cleanup();
  draftDisk.saved.clear();
  draftDisk.recovered.clear();
  draftDisk.openWindows.clear();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function multiModeProjects(): ProjectBootstrap {
  const base = projectBootstrap();
  const primary = base.active[0];
  if (primary === undefined || primary.type !== "code") {
    throw new Error("Expected primary code Project fixture.");
  }
  const companion = {
    ...primary,
    id: otherProjectId,
    name: "Companion",
    rank: "1/1" as ProjectBootstrap["active"][number]["rank"],
    binding: { canonicalRoot: "/Users/example/Dev/Repos/companion" },
    bindingRevisionId: "30000000-0000-4000-8000-000000000098" as never,
  };
  const workProject = {
    id: folderProjectId,
    type: "work" as const,
    name: "Strategy Docs",
    lifecycle: "active" as const,
    pinned: true,
    rank: "0/1" as ProjectBootstrap["active"][number]["rank"],
    version: 1 as ProjectBootstrap["active"][number]["version"],
    createdAt: "2026-07-26T09:00:00.000Z" as ProjectBootstrap["active"][number]["createdAt"],
    updatedAt: "2026-07-26T09:00:00.000Z" as ProjectBootstrap["active"][number]["updatedAt"],
    binding: { canonicalRoot: "/Users/example/Documents/strategy-docs" },
    bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
  };
  return {
    active: [primary, companion, workProject as ProjectBootstrap["active"][number]],
    archived: [],
    availability: [
      {
        projectId,
        status: "available",
        observedAt: now as never,
      } as ProjectBootstrap["availability"][number],
      {
        projectId: folderProjectId,
        status: "available",
        observedAt: now as never,
      } as ProjectBootstrap["availability"][number],
    ],
    memory: [],
  };
}

function workThreadsFixture() {
  const folderThread = decodeThreadWithFolderGrant({
    id: folderThreadId,
    projectId: folderProjectId,
    title: "Draft brief",
    lifecycle: "active",
    providerInstanceId: "50000000-0000-4000-8000-000000000001" as never,
    modelId: "model-a" as never,
    bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
    workingDirectory: "." as never,
    version: 1,
    createdAt: "2026-07-26T09:30:00.000Z" as never,
    updatedAt: "2026-07-26T09:30:00.000Z" as never,
  });
  return {
    folderThreadClient: {
      bootstrap: vi.fn(async () => ({ threads: [folderThread] })),
      navigation: vi.fn(async () => ({ threads: [folderThread], activity: [], runtime: [] })),
      execute: vi.fn(),
    },
    folderTurnClient: {
      startFirstTurn: vi.fn(),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: folderThreadId, turns: [] })),
    },
  };
}

function automationClientFixture(): AutomationClient {
  const definition = automationDefinitionFixture();
  const workSummary = automationSummaryFixture({ recentRuns: [] });
  const codeSummary = automationSummaryFixture({
    id: AUTOMATION_UI_TEST_IDS.otherAutomation,
    displayName: "Nightly build check",
    mode: "code",
    projectId: String(projectId),
    lifecycle: "paused",
    nextDueAt: null,
    latestRunLifecycle: "failed",
  } as never);
  const completedRun = automationRunFixture(definition, { lifecycle: "completed" });
  return {
    list: vi.fn(async () => ({
      kind: "automation-list" as const,
      items: [workSummary, codeSummary],
    })),
    get: vi.fn(async () => ({
      kind: "automation-detail" as const,
      automation: definition,
      runs: [completedRun],
    })),
    history: vi.fn(async () => ({
      kind: "automation-history" as const,
      automationId: definition.id,
      runs: [completedRun],
    })),
    execute: vi.fn(async () => ({ kind: "automation-paused" as const, automation: definition })),
  } as unknown as AutomationClient;
}

function runningCheckoutController(
  threadIdValue: typeof checkoutThreadId,
): CheckoutThreadController {
  return {
    activeView: {
      checkout: {
        id: "40000000-0000-4000-8000-000000000001",
        repositoryId: `repo_${"a".repeat(64)}`,
        kind: "existing-worktree",
        availability: "available",
        head: { kind: "branch", name: "feature/controller", oid: "a".repeat(40) },
        observedAt: now,
      },
      lastSequence: 1,
      thread: {
        id: threadIdValue,
        title: "Controller foundation",
        lifecycle: "active",
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        checkoutId: "40000000-0000-4000-8000-000000000001",
        projectId,
        providerInstanceId: "50000000-0000-4000-8000-000000000001",
        modelId: "model-a",
        version: 1,
      },
    },
    accessNotice: undefined,
    setAccessNotice: vi.fn(),
    conversation: [],
    conversationHistory: "loaded",
    followUps: new Map(),
    markFollowUp: vi.fn(async () => true),
    completeFollowUp: vi.fn(async () => true),
    refreshFollowUp: vi.fn(async () => undefined),
    pendingDraft: "",
    providerRequests: [],
    providerAnswerRefusal: undefined,
    answerProviderRequest: vi.fn(async () => true),
    cancelTurn: vi.fn(async () => true),
    threadUsage: { inputTokens: 0, outputTokens: 0, limits: [] },
    noteRestoreUndo: vi.fn(),
    turnActivity: new Map(),
    turnErrorInTranscript: false,
    sendFollowUp: vi.fn(async () => true),
    setPendingDraft: vi.fn(),
    status: "ready",
    turnStatus: "running",
    retry: vi.fn(),
  } as never;
}

describe("end-to-end workday flow", () => {
  it("steers only the intended running turn and answers a waiting Playbook step", async () => {
    const user = userEvent.setup();
    const queueHost = queueTestHost();
    const checkoutView = render(
      <CheckoutWorkspace
        controller={runningCheckoutController(checkoutThreadId)}
        messageQueueClient={queueHost}
        threadId={checkoutThreadId}
      />,
    );
    const followUp = screen.getByLabelText("Follow-up message");
    await user.type(followUp, "Focus on the retry guard only");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(queueHost.execute).toHaveBeenCalledTimes(1));
    expect(queueHost.execute.mock.calls[0]?.[0]).toMatchObject({
      kind: "enqueue",
      scope: { mode: "code", threadId: checkoutThreadId },
      payload: { mode: "code", prompt: "Focus on the retry guard only" },
    });
    expect(queueHost.execute.mock.calls[0]?.[0]).not.toHaveProperty("timing", "next-turn");
    expect(String(queueHost.execute.mock.calls[0]?.[0]?.scope.threadId)).not.toBe(
      String(siblingCheckoutThreadId),
    );
    checkoutView.unmount();

    // Coordinator Playbooks panel: review and answer a waiting ask step.
    const playbookRunId = "22222222-2222-4222-8222-222222222222";
    const playbookView: PlaybooksView = {
      runs: [
        {
          playbookRunId: playbookRunId as never,
          threadId: checkoutThreadId as never,
          projectId: projectId as never,
          playbookId: "44444444-4444-4444-8444-444444444444" as never,
          revisionId: "55555555-5555-4555-8555-555555555555" as never,
          name: "Release readiness",
          steps: [
            { title: "Verify checks", instructions: "Run verification.", kind: "work" },
            {
              title: "Choose rollout",
              instructions: "Which rollout strategy should run?",
              kind: "ask",
              question: { choices: ["Canary", "Full"] },
            },
          ],
          startedAt: now as never,
          stepStates: [
            { step: 1, status: "done", attempt: 1, resultSource: "helper", at: now as never },
            { step: 2, status: "waiting-for-person", attempt: 0, at: now as never },
          ],
        },
      ],
      playbooks: [],
    };
    const executePlaybook = vi.fn(async () => ({ status: "ok" as const }));
    render(
      <CoordinatorPlaybooksPanel
        client={{ read: vi.fn(async () => playbookView), execute: executePlaybook }}
        coordinatorThreadId={String(checkoutThreadId)}
        onClose={() => undefined}
        serverUrl="http://127.0.0.1:13773"
        windowCapability={projectWindowCapability}
      />,
    );
    const runArticle = await screen.findByRole("article", { name: "Release readiness" });
    await user.click(screen.getByRole("button", { name: "Review “Choose rollout”" }));
    await user.type(within(runArticle).getByLabelText("Reason (optional)"), "Safer first");
    await user.click(within(runArticle).getByRole("button", { name: "Canary" }));
    expect(executePlaybook).toHaveBeenCalledWith({
      kind: "answer-step",
      threadId: String(checkoutThreadId),
      playbookRunId,
      step: 2,
      choice: "Canary",
      reason: "Safer first",
    });
  });

  it("dispatches real paired worker approval and question cards over CheckoutThreadClient /api/code/commands with host/worker identity, read-only refusal, and exactly-once delivery", async () => {
    const user = userEvent.setup();
    const hasFocusSpy = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      // 1. Colliding local and paired waiting requests resolve to the owning computer,
      // honor watched-thread suppression + cover/restore, and exclude read-only paired hosts.
      const localAsk = workApproval();
      const baseCodeAsk = codeApproval();
      const collidingPairedAsk = decodeThreadPendingRequest({
        ...baseCodeAsk,
        threadId: String(localAsk.threadId),
        answer: {
          ...baseCodeAsk.answer,
          threadId: String(localAsk.threadId),
        },
      });
      const { decisions } = decisionsFixture({ requests: [localAsk], suggestions: [] });
      const pending = decisions.shared?.read;
      if (pending === undefined) throw new Error("Missing pending decision reader");

      const baseAttention: Parameters<typeof useWindowThreadAttention>[0] = {
        hostBridge: undefined,
        folderlessThreads: [],
        folderThreads: [
          {
            threadId: localAsk.threadId,
            title: "Local work",
            activity: "attention",
            awaitingKind: "approval",
          },
        ],
        checkoutThreads: [],
        pending,
        loadedSources: ["work"],
        paired: [
          { hostId: HOST_ID, computer: "Laptop", request: collidingPairedAsk, readOnly: false },
          {
            hostId: "readonly-box",
            computer: "Readonly",
            request: collidingPairedAsk,
            readOnly: true,
          },
        ],
        currentThreadKey: `work:${localAsk.threadId}`,
        visible: { mode: "work", threadId: localAsk.threadId },
      };

      const { result, rerender } = renderHook(useWindowThreadAttention, {
        initialProps: baseAttention,
      });
      expect(result.current.waitingCount).toBe(1);
      expect(result.current.nextWaiting).toMatchObject({
        hostId: HOST_ID,
        threadId: localAsk.threadId,
        reason: "approval-required",
      });

      rerender({
        ...baseAttention,
        visible: undefined,
        currentPaired: { hostId: HOST_ID, threadId: localAsk.threadId, covered: false },
      });
      expect(result.current.waitingCount).toBe(1);
      expect(result.current.nextWaiting?.threadId).toBe(localAsk.threadId);
      expect(result.current.nextWaiting).not.toHaveProperty("hostId");

      rerender({
        ...baseAttention,
        visible: undefined,
        currentPaired: { hostId: HOST_ID, threadId: localAsk.threadId, covered: true },
      });
      expect(result.current.waitingCount).toBe(2);

      // 2. Real paired CheckoutThreadClient (/api/code/commands) backing real worker approval + question cards.
      const recordedCommands: Array<{
        readonly method: string;
        readonly path: string;
        readonly body: Record<string, unknown>;
      }> = [];
      let failNextApprovalAsStale = false;
      const pairedBridge = await readyPairedBridge([], {
        actsAsHostPerson: true,
        handleProductRequest: (request) => {
          if (request.path === "/api/code/evidence" && request.method === "PUT") {
            const text =
              typeof request.body === "string" ? request.body : JSON.stringify(request.body ?? "");
            return Response.json({
              contentId: "88888888-8888-4888-8888-888888888881",
              digest: "a".repeat(64),
              byteLength: new TextEncoder().encode(text).byteLength,
            });
          }
          if (request.path === THREAD_COMMAND_PATH.checkout && request.method === "POST") {
            const body = request.body as Record<string, unknown>;
            recordedCommands.push({ method: request.method, path: request.path, body });
            const operationId = String(body.operationId ?? "");
            if (failNextApprovalAsStale) {
              failNextApprovalAsStale = false;
              return Response.json({
                kind: "provider-turn-state",
                operationId,
                state: "failed",
              });
            }
            return Response.json({ kind: "operation-accepted", operationId });
          }
          return undefined;
        },
      });
      const pairedCheckoutClient = createPairedComputerCheckoutThreadClients(pairedBridge).code;

      const workerApproval = codeApproval();
      const workerQuestion = codeQuestion();
      const unrelatedApproval = decodeThreadPendingRequest({
        mode: "code",
        kind: "approval",
        projectId: pendingIds.project,
        threadId: String(siblingCheckoutThreadId),
        threadTitle: "Unrelated thread",
        text: "Unrelated approval",
        approves: "tool-call",
        requestedAt: now,
        answer: {
          threadId: String(siblingCheckoutThreadId),
          checkoutId: pendingIds.checkout,
          approvalId: "77777777-7777-4777-8777-777777777770",
        },
      });
      const workers: ReadonlyArray<CoordinatorWorker> = [
        { threadId: pendingIds.checkoutThread, title: "Fix the parser" },
      ];
      const makeSource = (
        requests: ReadonlyArray<ThreadPendingRequest>,
        checkoutClient: CheckoutThreadClient,
      ): CoordinatorWorkerRequestSource => ({
        pendingRequestClient: {
          list: vi.fn(async () => ({ requests: [...requests], truncated: false })),
        } satisfies PendingRequestClient,
        answerClients: {
          folderlessThreadClient: { execute: vi.fn(async () => ({})) },
          checkoutThreadClient: checkoutClient,
          workRequestClient: { execute: vi.fn(async () => ({})) },
          folderTurnClient: { startFirstTurn: vi.fn(async () => ({ kind: "accepted" })) },
        } as never,
        feedRevision: 0,
        settings: {},
        workspace: {},
        modes: ["code"],
      });

      // Disconnected state blocks answering and dispatches nothing.
      const approvalView = render(
        <ThreadConnectionLostContext.Provider value={true}>
          <CoordinatorWorkerRequests
            onOpenWorker={vi.fn()}
            source={makeSource(
              [unrelatedApproval, workerApproval, workerQuestion],
              pairedCheckoutClient,
            )}
            workers={workers}
          />
        </ThreadConnectionLostContext.Provider>,
      );
      const disconnectedRegion = await screen.findByRole("group", { name: "Worker requests" });
      expect(
        within(disconnectedRegion).getByText("Reconnect to answer this request."),
      ).toBeVisible();
      expect(within(disconnectedRegion).queryByRole("button", { name: "Allow once" })).toBeNull();
      expect(within(disconnectedRegion).queryByText("Unrelated approval")).toBeNull();
      expect(recordedCommands).toHaveLength(0);

      // Reconnect and approve once through the real paired /api/code/commands transport.
      approvalView.rerender(
        <ThreadConnectionLostContext.Provider value={false}>
          <CoordinatorWorkerRequests
            onOpenWorker={vi.fn()}
            source={makeSource(
              [unrelatedApproval, workerApproval, workerQuestion],
              pairedCheckoutClient,
            )}
            workers={workers}
          />
        </ThreadConnectionLostContext.Provider>,
      );
      const approveButton = await screen.findByRole("button", { name: "Allow once" });
      await user.click(approveButton);
      await waitFor(() => expect(recordedCommands).toHaveLength(1));
      expect(recordedCommands[0]).toEqual({
        method: "POST",
        path: THREAD_COMMAND_PATH.checkout,
        body: expect.objectContaining({
          kind: "answer-provider-approval",
          threadId: pendingIds.checkoutThread,
          checkoutId: pendingIds.checkout,
          approvalId: pendingIds.approval,
          decision: "approved",
          operationId: expect.any(String),
        }),
      });
      // Exactly-once delivery: button is disabled after answering so duplicate dispatch cannot fire.
      expect(screen.getByRole("button", { name: "Allow once" })).toBeDisabled();

      // Switch to the worker question card and answer it over the same real paired transport.
      await user.click(screen.getByRole("button", { name: "Request 2" }));
      await user.click(await screen.findByRole("button", { name: "main" }));
      await waitFor(() => expect(recordedCommands).toHaveLength(2));
      expect(recordedCommands[1]).toEqual({
        method: "POST",
        path: THREAD_COMMAND_PATH.checkout,
        body: expect.objectContaining({
          kind: "answer-provider-input",
          threadId: pendingIds.checkoutThread,
          checkoutId: pendingIds.checkout,
          requestId: "question-1",
          operationId: expect.any(String),
          response: expect.objectContaining({
            contentId: "88888888-8888-4888-8888-888888888881",
          }),
        }),
      });
      approvalView.unmount();

      // Stale/changed turn refuses cleanly with no duplicate delivery.
      failNextApprovalAsStale = true;
      const staleApproval = decodeThreadPendingRequest({
        mode: "code",
        kind: "approval",
        projectId: pendingIds.project,
        threadId: pendingIds.checkoutThread,
        threadTitle: "Fix the parser",
        text: "Allow stale command?",
        approves: "tool-call",
        requestedAt: now,
        answer: {
          threadId: pendingIds.checkoutThread,
          checkoutId: pendingIds.checkout,
          approvalId: "66666666-6666-4666-8666-666666666669",
        },
      });
      const staleView = render(
        <CoordinatorWorkerRequests
          onOpenWorker={vi.fn()}
          source={makeSource([staleApproval], pairedCheckoutClient)}
          workers={workers}
        />,
      );
      await user.click(await screen.findByRole("button", { name: "Allow once" }));
      expect(await screen.findByRole("status")).toHaveTextContent(
        "The answer was not delivered. The turn changed since it asked.",
      );
      expect(recordedCommands).toHaveLength(3);
      staleView.unmount();

      // 3. Read-only / restricted paired computer: surface stays read-only AND a real
      // /api/code/commands dispatch attempt is refused (403) without mutating host state.
      const restrictedServerState = {
        accessLevel: "read-only" as "read-only" | "full",
        approvalStatus: "pending" as "pending" | "approved" | "denied",
        attempts: [] as Array<{
          readonly path: string;
          readonly kind: unknown;
          readonly status: number;
        }>,
        appliedMutations: [] as Array<{
          readonly kind: unknown;
          readonly approvalId: unknown;
          readonly decision: unknown;
        }>,
      };
      const restrictedHandler = (request: {
        readonly method: string;
        readonly path: string;
        readonly body: unknown;
      }) => {
        if (request.path === THREAD_COMMAND_PATH.checkout && request.method === "POST") {
          const body = request.body as Record<string, unknown>;
          if (restrictedServerState.accessLevel !== "full") {
            restrictedServerState.attempts.push({
              path: request.path,
              kind: body.kind,
              status: 403,
            });
            return Response.json(
              { category: "forbidden", code: "forbidden", message: "Read-only paired access." },
              { status: 403 },
            );
          }
          restrictedServerState.attempts.push({
            path: request.path,
            kind: body.kind,
            status: 200,
          });
          restrictedServerState.approvalStatus =
            body.decision === "approved" ? "approved" : "denied";
          restrictedServerState.appliedMutations.push({
            kind: body.kind,
            approvalId: body.approvalId,
            decision: body.decision,
          });
          return Response.json({
            kind: "operation-accepted",
            operationId: String(body.operationId ?? ""),
          });
        }
        return undefined;
      };
      const restrictedBridge = await readyPairedBridge([], {
        actsAsHostPerson: false,
        accessLevel: restrictedServerState.accessLevel,
        handleProductRequest: restrictedHandler,
      });
      const laptopHostId = decodeHostId(HOST_ID);
      const hostList: ReadonlyArray<HostIdentity> = [
        {
          hostId: LOCAL_HOST_ID,
          displayName: "This Mac",
          health: "healthy",
          capabilities: ["code"],
        },
        { hostId: laptopHostId, displayName: "Laptop", health: "healthy", capabilities: ["code"] },
      ];
      const surfaceView = render(
        <PairedComputerCheckoutSurface
          bridge={restrictedBridge}
          hosts={hostList}
          onSelectHost={() => undefined}
          selectedHostId={laptopHostId}
        />,
      );
      await waitFor(() => expect(capturedRemoteSurfaces.at(-1)?.readOnly).toBe(true));
      expect(capturedRemoteSurfaces.every((surface) => surface.actsAsHostPerson === false)).toBe(
        true,
      );
      surfaceView.unmount();

      const restrictedCheckoutClient =
        createPairedComputerCheckoutThreadClients(restrictedBridge).code;
      const restrictedSource: CoordinatorWorkerRequestSource = {
        ...makeSource([], restrictedCheckoutClient),
        pendingRequestClient: {
          list: vi.fn(async () => ({
            requests: restrictedServerState.approvalStatus === "pending" ? [workerApproval] : [],
            truncated: false,
          })),
        } satisfies PendingRequestClient,
      };
      const restrictedView = render(
        <CoordinatorWorkerRequests
          onOpenWorker={vi.fn()}
          source={restrictedSource}
          workers={workers}
        />,
      );
      await user.click(await screen.findByRole("button", { name: "Allow once" }));
      await waitFor(() => expect(restrictedServerState.attempts).toHaveLength(1));
      expect(restrictedServerState.attempts[0]).toEqual({
        path: THREAD_COMMAND_PATH.checkout,
        kind: "answer-provider-approval",
        status: 403,
      });
      expect(await screen.findByRole("status")).toHaveTextContent(
        /not delivered|failed|read-only|refused/i,
      );
      expect(restrictedServerState.approvalStatus).toBe("pending");
      expect(restrictedServerState.appliedMutations).toEqual([]);
      restrictedView.unmount();
    } finally {
      hasFocusSpy.mockRestore();
    }
  });

  it.each([false, true] as const)(
    "runs a unified shared-state workday journey across Chat/Work/Code, draft preservation, waiting shortcut, Automations/Workflows, and Settle/Snooze/Wake/Archive at narrow=%s",
    async (isNarrow) => {
      const user = userEvent.setup();

      // 1. Unread failure belongs in Review, NEVER in Finished.
      const finishedRow: ThreadNavigationItem = {
        threadId: String(checkoutThreadId),
        title: "Controller foundation",
        projectId: String(projectId),
        unread: true,
      };
      const failedUnreadRow: ThreadNavigationItem = {
        threadId: String(siblingCheckoutThreadId),
        title: "Waiting build",
        projectId: String(projectId),
        unread: true,
        latestTurnFailed: true,
      };
      expect(isWaitingForReview(finishedRow)).toBe(true);
      expect(isFinishedThread(finishedRow)).toBe(true);
      expect(isWaitingForReview(failedUnreadRow)).toBe(true);
      expect(isFinishedThread(failedUnreadRow)).toBe(false);
      const reviewList = buildReviewEntries({
        threads: [
          { mode: "code", thread: finishedRow },
          { mode: "code", thread: failedUnreadRow },
        ],
        projectNames: new Map([[String(projectId), "Octant"]]),
        unfiledLabel: "No Project",
      });
      expect(reviewList.map((entry) => entry.threadId)).toEqual([
        String(checkoutThreadId),
        String(siblingCheckoutThreadId),
      ]);

      // 2. Shared-state App shell with Chat, Work, Code, waiting thread, and Automations + Workflows.
      const workflowRun = workflowRunSummaryFixture({
        workflow: "release-check",
        label: { title: "Release check workflow" },
      });
      const realFetch = globalThis.fetch;
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/api/workflows/runs")) {
          return Response.json({ status: "page", items: [workflowRun] });
        }
        if (url.includes("/api/workflows/definitions")) {
          return Response.json({ status: "page", items: [] });
        }
        if (url.includes("/api/pending-requests")) {
          return Response.json({ requests: [], truncated: false });
        }
        return realFetch(input, init);
      });
      try {
        const base = codes();
        const firstThread = (await base.bootstrap()).threads[0];
        if (firstThread === undefined) throw new Error("Expected checkout thread");
        let chosen = decodeThreadWithCheckout({ ...firstThread, version: 1 });
        const sibling = decodeThreadWithCheckout({
          ...firstThread,
          id: siblingCheckoutThreadId,
          title: "Waiting build",
          version: 1,
        });
        const executedCommands: Array<Record<string, unknown>> = [];
        const execute = vi.fn<CheckoutThreadClient["execute"]>(async (command) => {
          if (command.kind === "prepare-code-project-checkout") {
            return {
              kind: "checkout-prepared",
              bindingRevisionId: "30000000-0000-4000-8000-000000000099",
              checkout: {
                id: "40000000-0000-4000-8000-000000000001",
                repositoryId: `repo_${"a".repeat(64)}`,
                kind: "existing-worktree",
                availability: "available",
                head: { kind: "branch", name: "development", oid: "a".repeat(40) },
                observedAt: now,
              },
            } as never;
          }
          if (command.kind === "get-worktree-remote-facts") {
            return { kind: "worktree-remote-facts-retrieved", facts: { remotes: [] } } as never;
          }
          if (command.kind === "list-code-worktree-refs") {
            return {
              kind: "worktree-refs-listed",
              projectId: command.projectId,
              refs: [],
            } as never;
          }
          if (command.kind === "list-code-worktree-branch-names") {
            return {
              kind: "worktree-branch-names-listed",
              projectId: command.projectId,
              names: [],
              truncated: false,
            } as never;
          }
          const targetThreadId = "threadId" in command ? String(command.threadId) : undefined;
          if (targetThreadId === undefined) {
            return base.execute(command);
          }
          executedCommands.push(command as Record<string, unknown>);
          if (targetThreadId !== String(checkoutThreadId)) {
            throw new Error(`Unexpected command targeting sibling thread ${targetThreadId}`);
          }
          const { completedAt: _completed, snooze: _snooze, ...rest } = chosen;
          const nextVersion = chosen.version + 1;
          if (command.kind === THREAD_COMMAND.checkout.complete) {
            chosen = decodeThreadWithCheckout({
              ...rest,
              completedAt: now,
              version: nextVersion,
            });
          } else if (command.kind === THREAD_COMMAND.checkout.reopen) {
            chosen = decodeThreadWithCheckout({ ...rest, version: nextVersion });
          } else if (command.kind === THREAD_COMMAND.checkout.snooze) {
            chosen = decodeThreadWithCheckout({
              ...rest,
              snooze: { at: now, until: command.until },
              version: nextVersion,
            });
          } else if (command.kind === THREAD_COMMAND.checkout.wake) {
            chosen = decodeThreadWithCheckout({ ...rest, version: nextVersion });
          } else if (command.kind === THREAD_COMMAND.checkout.changeLifecycle) {
            chosen = decodeThreadWithCheckout({
              ...rest,
              lifecycle: command.lifecycle,
              version: nextVersion,
            });
          } else {
            throw new Error(`Unhandled checkout command ${command.kind}`);
          }
          return decodeCheckoutThreadCommandResult({ kind: "thread-updated", thread: chosen });
        });

        const baseView = await base.thread(checkoutThreadId);
        const checkoutClient: CheckoutThreadClient = {
          ...base,
          bootstrap: vi.fn(async () => ({
            ...(await base.bootstrap()),
            threads: [chosen, sibling],
          })),
          navigation: vi.fn(async () =>
            decodeCheckoutThreadNavigation({
              threads: [chosen, sibling],
              activity: [],
              runtime: [
                { threadId: siblingCheckoutThreadId, executing: false, awaitingInput: true },
              ],
            }),
          ),
          thread: vi.fn(async (requestedId) => {
            if (String(requestedId) === String(siblingCheckoutThreadId)) {
              return { ...baseView, thread: sibling };
            }
            return { ...baseView, thread: chosen };
          }),
          execute,
        };
        const baseShell = checkoutShellBootstrap();
        const shellApi = client({
          ...baseShell,
          settings: {
            ...baseShell.settings,
            workflowsEnabled: true,
          },
        });
        const projectApi = projects(multiModeProjects());
        const { folderThreadClient, folderTurnClient } = workThreadsFixture();
        const automationApi = automationClientFixture();
        const providerApi = providersWithToolModel();

        const mountShell = () =>
          render(
            <App
              automationClient={automationApi}
              checkoutThreadClient={checkoutClient}
              folderThreadClient={folderThreadClient as never}
              folderTurnClient={folderTurnClient as never}
              folderlessThreadClient={chats()}
              isNarrow={isNarrow}
              launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
              projectClient={projectApi}
              projectWindowCapability={projectWindowCapability}
              providerClient={providerApi}
              shellClient={shellApi}
            />,
          );

        const ensureSidebarOpen = async () => {
          if (isNarrow) {
            const showSidebar = screen.queryByRole("button", { name: "Show sidebar" });
            if (showSidebar !== null) await user.click(showSidebar);
          }
          return screen.findByRole("navigation", { name: "Projects" });
        };

        const firstRender = mountShell();
        expect(
          await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
        ).toBeVisible();
        await act(() => vi.dynamicImportSettled());

        // A. Switch across Code -> Chat -> Work -> back to Code in the shared shell.
        let nav = await ensureSidebarOpen();
        await user.click(await within(nav).findByRole("button", { name: /Older chat/ }));
        expect(
          await screen.findByRole("region", { name: "Workspace pane: Older chat" }),
        ).toBeVisible();

        nav = await ensureSidebarOpen();
        await user.click(await within(nav).findByRole("button", { name: /Draft brief/ }));
        expect(
          await screen.findByRole("region", { name: "Workspace pane: Draft brief" }),
        ).toBeVisible();

        // B. Actual waiting shortcut (Ctrl+Shift+J -> next-waiting-thread) jumps directly to Waiting build!
        await user.keyboard("{Control>}{Shift>}j{/Shift}{/Control}");
        expect(
          await screen.findByRole("region", { name: "Workspace pane: Waiting build" }),
        ).toBeVisible();

        // C. Unsent New thread draft preservation + Project switch across navigation & window reopen.
        await ensureSidebarOpen();
        const clickNewThread = async () => {
          const button = screen
            .getAllByRole("button", { name: "New thread" })
            .find((candidate) => candidate.classList.contains("sidebar__new-thread"));
          if (button === undefined) throw new Error("Missing New thread button");
          await user.click(button);
        };
        await clickNewThread();
        const chooser = await screen.findByRole("dialog", { name: "Start a thread in" });
        await user.click(within(chooser).getByRole("option", { name: /^Octant/ }));
        const draftRegion = within(await screen.findByRole("region", { name: "New thread" }));
        const composer = await draftRegion.findByRole("textbox", { name: "First message" });
        expect(
          await draftRegion.findByRole("button", { name: "Provider and model" }),
        ).toBeEnabled();
        await user.type(composer, "Draft for Octant release");
        await user.click(await draftRegion.findByRole("button", { name: /^Project: / }));
        await user.click(await screen.findByRole("option", { name: /^Companion/ }));
        expect(
          await draftRegion.findByRole("button", { name: "Project: Companion" }),
        ).toBeVisible();

        nav = await ensureSidebarOpen();
        await user.click(await within(nav).findByRole("button", { name: /Controller foundation/ }));
        expect(
          await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
        ).toBeVisible();

        // D. Open Automation Center from Command Palette and verify routines + Workflows history!
        await user.keyboard("{Control>}k{/Control}");
        const paletteSearch = await screen.findByRole("combobox", {
          name: "Search threads, Projects and commands",
        });
        await waitFor(() => expect(paletteSearch).toHaveFocus());
        await user.keyboard("Automations");
        const automationsOption = await screen.findByRole("option", { name: /^Automations/ });
        await user.click(automationsOption);

        // Verify real routines loaded in Automation Center.
        expect(
          await screen.findByText("Nightly build check", {}, { timeout: 10_000 }),
        ).toBeVisible();
        expect(automationApi.list).toHaveBeenCalled();

        // Switch to Workflows page and verify workflow history renders.
        const workflowsButton = await screen.findByRole("button", { name: "Workflows" });
        await user.click(workflowsButton);
        expect(
          await screen.findByText("Release check workflow", {}, { timeout: 10_000 }),
        ).toBeVisible();

        // Return to workspace from Automation Center.
        const backButton = screen.queryByRole("button", { name: "Back" });
        if (backButton !== null) {
          await user.click(backButton);
        } else {
          nav = await ensureSidebarOpen();
          await user.click(
            await within(nav).findByRole("button", { name: /Controller foundation/ }),
          );
        }
        expect(
          await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
        ).toBeVisible();

        // E. Shelving (Settle + Undo), Snooze + Wake, and Archive on ONLY the chosen eligible thread.
        nav = await ensureSidebarOpen();
        const chosenRow = () => within(nav).getByRole("button", { name: /Controller foundation/ });

        await user.pointer({ target: chosenRow(), keys: "[MouseRight]" });
        fireEvent.click(await screen.findByRole("menuitem", { name: "Settle" }));
        await waitFor(() =>
          expect(execute).toHaveBeenCalledWith(
            expect.objectContaining({
              kind: THREAD_COMMAND.checkout.complete,
              threadId: checkoutThreadId,
              expectedVersion: 1,
            }),
          ),
        );
        await user.click(await screen.findByRole("button", { name: "Undo" }));
        await waitFor(() =>
          expect(execute).toHaveBeenCalledWith(
            expect.objectContaining({
              kind: THREAD_COMMAND.checkout.reopen,
              threadId: checkoutThreadId,
              expectedVersion: 2,
            }),
          ),
        );

        // Snooze (custom future wake time), then Wake the snoozed thread cleanly.
        await user.pointer({ target: chosenRow(), keys: "[MouseRight]" });
        await user.hover(await screen.findByRole("menuitem", { name: "Snooze" }));
        fireEvent.click(await screen.findByRole("menuitem", { name: "Custom…" }));
        const snoozeDialog = await screen.findByRole(
          "dialog",
          { name: "Snooze until" },
          { timeout: 5_000 },
        );
        fireEvent.change(within(snoozeDialog).getByLabelText("Date"), {
          target: { value: "2099-04-10" },
        });
        fireEvent.change(within(snoozeDialog).getByLabelText("Time"), {
          target: { value: "10:15" },
        });
        await user.click(within(snoozeDialog).getByRole("button", { name: "Snooze" }));
        await waitFor(() =>
          expect(execute).toHaveBeenCalledWith(
            expect.objectContaining({
              kind: THREAD_COMMAND.checkout.snooze,
              threadId: checkoutThreadId,
              expectedVersion: 3,
            }),
          ),
        );

        // Wake the snoozed thread via command palette or row menu.
        await user.keyboard("{Control>}k{/Control}");
        const wakeSearch = await screen.findByRole("combobox", {
          name: "Search threads, Projects and commands",
        });
        await waitFor(() => expect(wakeSearch).toHaveFocus());
        await user.keyboard("Wake");
        const wakeOption = await screen.findByRole("option", { name: /^Wake/ });
        await user.click(wakeOption);
        await waitFor(() =>
          expect(execute).toHaveBeenCalledWith(
            expect.objectContaining({
              kind: THREAD_COMMAND.checkout.wake,
              threadId: checkoutThreadId,
              expectedVersion: 4,
            }),
          ),
        );

        // Archive ONLY the chosen eligible thread; sibling stays untouched.
        nav = await ensureSidebarOpen();
        await user.pointer({ target: chosenRow(), keys: "[MouseRight]" });
        fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
        await waitFor(() =>
          expect(execute).toHaveBeenCalledWith(
            expect.objectContaining({
              kind: THREAD_COMMAND.checkout.changeLifecycle,
              threadId: checkoutThreadId,
              lifecycle: "archived",
              expectedVersion: 5,
            }),
          ),
        );

        expect(
          executedCommands.every((cmd) => String(cmd.threadId) === String(checkoutThreadId)),
        ).toBe(true);
        expect(sibling.version).toBe(1);
        expect(sibling.lifecycle).toBe("active");

        // F. Verify New thread draft survived all mode switches, Automations, and shelving — including window reopen.
        await ensureSidebarOpen();
        await clickNewThread();
        const returnedRegion = within(await screen.findByRole("region", { name: "New thread" }));
        const returnedComposer = await returnedRegion.findByRole("textbox", {
          name: "First message",
        });
        await waitFor(() => expect(returnedComposer).toHaveValue("Draft for Octant release"));
        expect(
          await returnedRegion.findByRole("button", { name: "Project: Companion" }),
        ).toBeVisible();

        firstRender.unmount();
        const reopenedRender = mountShell();
        await backFromLaunchHome(user);
        const reopenedRegion = within(await screen.findByRole("region", { name: "New thread" }));
        const reopenedComposer = await reopenedRegion.findByRole("textbox", {
          name: "First message",
        });
        await waitFor(() => expect(reopenedComposer).toHaveValue("Draft for Octant release"));
        expect(
          await reopenedRegion.findByRole("button", { name: "Project: Companion" }),
        ).toBeVisible();
        expect(
          await reopenedRegion.findByRole("button", { name: "Provider and model" }),
        ).toBeEnabled();
        await waitFor(() => expect(reopenedComposer).toHaveFocus());
        reopenedRender.unmount();
      } finally {
        fetchSpy.mockRestore();
      }
    },
    30_000,
  );
});
