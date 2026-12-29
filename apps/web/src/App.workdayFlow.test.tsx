import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeCheckoutThreadCommandResult,
  decodeCheckoutThreadNavigation,
  decodeThreadId,
  decodeThreadWithCheckout,
  decodeThreadPendingRequest,
  type ProjectBootstrap,
} from "@octant/contracts";
import { decodeHostId, LOCAL_HOST_ID, type HostIdentity } from "@octant/contracts/host";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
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
  otherProjectId,
  projectBootstrap,
  projectId,
  projectWindowCapability,
  projects,
  providers,
  windowId,
} from "./App.test-fixtures";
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
import { HOST_ID, readyPairedBridge } from "./host/pairedComputerTestBridge.test-support";
import { PairedComputerCheckoutSurface } from "./host/PairedComputerCheckoutSurface";
import { queueTestHost } from "./messageQueue/queueTestHost.test-fixture";
import { useWindowThreadAttention } from "./notifications/useWindowThreadAttention";
import { codeApproval, workApproval } from "./palette/pendingRequests.test-fixtures";
import { buildReviewEntries } from "./review/reviewModel";
import type { RemoteCheckoutSurfaceProps } from "./remote/RemoteWorkspace";
import type { ThreadNavigationItem } from "./shell/navigationModel";
import { isFinishedThread, isWaitingForReview } from "./shell/runningNow";
import { ThreadConnectionLostContext } from "./transcript/ThreadConnectionNotice";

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

function twoCodeProjects(): ProjectBootstrap {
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
  return {
    active: [primary, companion],
    archived: [],
    availability: [],
    memory: [],
  };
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
  it("steers only the intended running turn without affecting a sibling thread", async () => {
    const user = userEvent.setup();
    const queueHost = queueTestHost();
    render(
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
  });

  it("preserves New thread draft text and switched Project across thread navigation and window reopen", async () => {
    const user = userEvent.setup();
    const shellApi = client(checkoutShellBootstrap());
    const projectApi = projects(twoCodeProjects());
    const baseCodes = codes();
    const firstCodeThread = (await baseCodes.bootstrap()).threads[0];
    if (firstCodeThread === undefined) throw new Error("Expected checkout thread");
    const codeApi: CheckoutThreadClient = {
      ...baseCodes,
      navigation: vi.fn(async () =>
        decodeCheckoutThreadNavigation({ threads: [firstCodeThread], activity: [] }),
      ),
    };
    const mountShell = () =>
      render(
        <App
          checkoutThreadClient={codeApi}
          folderlessThreadClient={chats()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projectApi}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={shellApi}
        />,
      );

    const clickNewThread = async () => {
      const button = screen
        .getAllByRole("button", { name: "New thread" })
        .find((candidate) => candidate.classList.contains("sidebar__new-thread"));
      if (button === undefined) throw new Error("Missing New thread button");
      await user.click(button);
    };

    const firstRender = mountShell();
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    const initialSidebar = await screen.findByRole("navigation", { name: "Projects" });
    expect(
      await within(initialSidebar).findByRole("button", { name: /Controller foundation/ }),
    ).toBeVisible();
    await clickNewThread();
    const chooser = await screen.findByRole("dialog", { name: "Start a thread in" });
    await user.click(within(chooser).getByRole("option", { name: /^Octant/ }));
    const draftRegion = within(await screen.findByRole("region", { name: "New thread" }));
    const composer = await draftRegion.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Draft for Octant release");
    expect(composer).toHaveValue("Draft for Octant release");

    // Switch Project inside the draft while keeping the unsent text intact.
    await user.click(await draftRegion.findByRole("button", { name: /^Project: / }));
    await user.click(await screen.findByRole("option", { name: /^Companion/ }));
    expect(await draftRegion.findByRole("button", { name: "Project: Companion" })).toBeVisible();
    expect(composer).toHaveValue("Draft for Octant release");

    // Switch away to an existing thread in the sidebar, then return via New thread.
    const sidebar = await screen.findByRole("navigation", { name: "Projects" });
    await user.click(
      await within(sidebar).findByRole("button", { name: /Older chat|Controller foundation/ }),
    );
    expect(
      await screen.findByRole("region", {
        name: /Workspace pane: (Older chat|Controller foundation)/,
      }),
    ).toBeVisible();

    await clickNewThread();
    const returnedRegion = within(await screen.findByRole("region", { name: "New thread" }));
    const returnedComposer = await returnedRegion.findByRole("textbox", { name: "First message" });
    await waitFor(() => expect(returnedComposer).toHaveValue("Draft for Octant release"));
    expect(await returnedRegion.findByRole("button", { name: "Project: Companion" })).toBeVisible();

    // Simulate closing and reopening the window on the same persisted workspace.
    firstRender.unmount();
    const reopenedRender = mountShell();
    await backFromLaunchHome(user);
    const reopenedRegion = within(await screen.findByRole("region", { name: "New thread" }));
    const reopenedComposer = await reopenedRegion.findByRole("textbox", { name: "First message" });
    await waitFor(() => expect(reopenedComposer).toHaveValue("Draft for Octant release"));
    expect(await reopenedRegion.findByRole("button", { name: "Project: Companion" })).toBeVisible();
    reopenedRender.unmount();
  });

  it("keeps a restricted paired computer read-only and blocks remote work dispatch", async () => {
    const sentUrls: URL[] = [];
    const restrictedBridge = await readyPairedBridge(sentUrls, {
      actsAsHostPerson: false,
      accessLevel: "read-only",
    });
    const laptopHostId = decodeHostId(HOST_ID);
    const hostList: ReadonlyArray<HostIdentity> = [
      { hostId: LOCAL_HOST_ID, displayName: "This Mac", health: "healthy", capabilities: ["code"] },
      { hostId: laptopHostId, displayName: "Laptop", health: "healthy", capabilities: ["code"] },
    ];
    render(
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
    expect(
      sentUrls.filter(
        (url) => url.pathname.includes("/threads/create") || url.pathname.includes("/operations"),
      ),
    ).toEqual([]);
  });

  it("resolves colliding local and paired waiting requests to the owning computer and worker, blocks disconnected/stale/denied answers, and produces one answer per approval", async () => {
    const user = userEvent.setup();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);

    // 1. Attention resolution with colliding thread ID across local and paired computers,
    // plus watched-thread suppression, cover/restore, and read-only paired exclusion.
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
        { hostId: "office", computer: "Office", request: collidingPairedAsk, readOnly: false },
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
    // Local thread is visible (suppressed), read-only paired is ignored, actionable paired resolves by hostId.
    expect(result.current.waitingCount).toBe(1);
    expect(result.current.nextWaiting).toMatchObject({
      hostId: "office",
      threadId: localAsk.threadId,
      reason: "approval-required",
    });

    // Viewing the paired thread suppresses the paired ask while the local thread
    // (sharing the same colliding threadId) is now unseen and counted on its own.
    rerender({
      ...baseAttention,
      visible: undefined,
      currentPaired: { hostId: "office", threadId: localAsk.threadId, covered: false },
    });
    expect(result.current.waitingCount).toBe(1);
    expect(result.current.nextWaiting?.threadId).toBe(localAsk.threadId);
    expect(result.current.nextWaiting).not.toHaveProperty("hostId");

    // Covering the paired thread brings both the local and paired asks into attention.
    rerender({
      ...baseAttention,
      visible: undefined,
      currentPaired: { hostId: "office", threadId: localAsk.threadId, covered: true },
    });
    expect(result.current.waitingCount).toBe(2);

    // Returning to the local thread suppresses local again and points nextWaiting to office.
    rerender({
      ...baseAttention,
      currentPaired: undefined,
    });
    expect(result.current.waitingCount).toBe(1);
    expect(result.current.nextWaiting).toMatchObject({
      hostId: "office",
      threadId: localAsk.threadId,
    });

    // 2. Coordinator with its own worker across disconnect -> reconnect -> single answer,
    // plus stale-turn refusal.
    const workerApprovalFields = {
      mode: "code" as const,
      kind: "approval" as const,
      projectId: String(projectId),
      threadId: "worker-1",
      threadTitle: "Fix parser",
      text: "Run parser verification",
      approves: "tool-call" as const,
      requestedAt: now,
      answer: { threadId: "worker-1", checkoutId: "checkout-1", approvalId: "approval-1" },
    };
    const workerApproval: ThreadPendingRequest = workerApprovalFields as never;
    const unrelatedApproval: ThreadPendingRequest = {
      ...workerApprovalFields,
      threadId: "other-thread",
      threadTitle: "Unrelated thread",
      text: "Unrelated approval",
      answer: { threadId: "other-thread", checkoutId: "checkout-9", approvalId: "approval-9" },
    } as never;
    const workers: ReadonlyArray<CoordinatorWorker> = [
      { threadId: "worker-1", title: "Fix parser" },
    ];
    const executeOperation = vi
      .fn()
      .mockResolvedValueOnce({ kind: "operation-accepted" })
      .mockResolvedValueOnce({ kind: "provider-turn-state", operationId: "op-2", state: "failed" });
    const answerClients = {
      folderlessThreadClient: { execute: vi.fn(async () => ({})) },
      checkoutThreadClient: {
        executeOperation,
        putEvidence: vi.fn(async () => ({ evidenceId: "ev-1" })),
      },
      workRequestClient: { execute: vi.fn(async () => ({})) },
      folderTurnClient: { startFirstTurn: vi.fn(async () => ({ kind: "accepted" })) },
    };
    const pendingReader: PendingRequestClient = {
      list: vi.fn(async () => ({
        requests: [unrelatedApproval, workerApproval],
        truncated: false,
      })),
    };
    const workerSource: CoordinatorWorkerRequestSource = {
      pendingRequestClient: pendingReader,
      answerClients: answerClients as never,
      feedRevision: 0,
      settings: {},
      workspace: {},
      modes: ["code"],
    };

    const view = render(
      <ThreadConnectionLostContext.Provider value={true}>
        <CoordinatorWorkerRequests onOpenWorker={vi.fn()} source={workerSource} workers={workers} />
      </ThreadConnectionLostContext.Provider>,
    );
    const disconnectedRegion = await screen.findByRole("group", { name: "Worker requests" });
    expect(within(disconnectedRegion).getByText("Reconnect to answer this request.")).toBeVisible();
    expect(within(disconnectedRegion).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(disconnectedRegion).queryByText("Unrelated approval")).toBeNull();
    expect(executeOperation).not.toHaveBeenCalled();

    // Reconnect and answer once: produces exactly one command targeting worker-1
    // and disables duplicate submission for the answered approval.
    view.rerender(
      <ThreadConnectionLostContext.Provider value={false}>
        <CoordinatorWorkerRequests onOpenWorker={vi.fn()} source={workerSource} workers={workers} />
      </ThreadConnectionLostContext.Provider>,
    );
    const approveButton = await screen.findByRole("button", { name: "Approve" });
    await user.click(approveButton);
    expect(executeOperation).toHaveBeenCalledTimes(1);
    expect(executeOperation).toHaveBeenCalledWith({
      kind: "answer-provider-approval",
      operationId: expect.any(String),
      threadId: "worker-1",
      checkoutId: "checkout-1",
      approvalId: "approval-1",
      decision: "approved",
    });
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    view.unmount();

    // A stale/changed worker turn refuses cleanly without producing a duplicate answer.
    const staleApproval: ThreadPendingRequest = {
      ...workerApprovalFields,
      answer: { threadId: "worker-1", checkoutId: "checkout-1", approvalId: "approval-stale" },
    } as never;
    const staleView = render(
      <CoordinatorWorkerRequests
        onOpenWorker={vi.fn()}
        source={{
          ...workerSource,
          pendingRequestClient: {
            list: vi.fn(async () => ({ requests: [staleApproval], truncated: false })),
          },
        }}
        workers={workers}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "The answer was not delivered. The turn changed since it asked.",
    );
    expect(executeOperation).toHaveBeenCalledTimes(2);
    staleView.unmount();

    // 3. Simulated paired transport logs exact answer requests and rejects denied (403) answers.
    const bridgeRequests: Array<{ readonly method: string; readonly path: string }> = [];
    const sentUrls: URL[] = [];
    const pairedBridge = await readyPairedBridge(sentUrls, {
      actsAsHostPerson: true,
      handleProductRequest: (request) => {
        bridgeRequests.push({ method: request.method, path: request.path });
        if (request.path === "/api/code/approvals/allowed") {
          return Response.json({ kind: "operation-accepted" }, { status: 200 });
        }
        if (request.path === "/api/code/approvals/denied") {
          return Response.json({ code: "forbidden", message: "Access denied" }, { status: 403 });
        }
        return undefined;
      },
    });
    const connection = pairedBridge.connection();
    if (connection === undefined) throw new Error("Expected ready paired connection");
    const allowedReply = await connection.authenticatedFetch({
      method: "POST",
      path: "/api/code/approvals/allowed",
      body: JSON.stringify({ approvalId: "approval-1", decision: "approved" }),
    });
    expect(allowedReply.status).toBe(200);
    const deniedReply = await connection.authenticatedFetch({
      method: "POST",
      path: "/api/code/approvals/denied",
      body: JSON.stringify({ approvalId: "approval-2", decision: "approved" }),
    });
    expect(deniedReply.status).toBe(403);
    expect(
      bridgeRequests.filter((item) => item.path === "/api/code/approvals/allowed"),
    ).toHaveLength(1);
    expect(
      bridgeRequests.filter((item) => item.path === "/api/code/approvals/denied"),
    ).toHaveLength(1);
  });

  it.each([false, true] as const)(
    "keeps unread failures out of Finished, shelves only the chosen eligible thread, and checks Automations at narrow=%s",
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
        title: "Failing build",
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

      // 2. Drive real shell actions: keyboard palette -> Automations check -> return ->
      // Settle + Undo + Snooze + Archive on ONLY the chosen eligible thread.
      const base = codes();
      const firstThread = (await base.bootstrap()).threads[0];
      if (firstThread === undefined) throw new Error("Expected checkout thread");
      let chosen = decodeThreadWithCheckout({ ...firstThread, version: 1 });
      const sibling = decodeThreadWithCheckout({
        ...firstThread,
        id: siblingCheckoutThreadId,
        title: "Sibling task",
        version: 1,
      });
      const executedCommands: Array<Record<string, unknown>> = [];
      const execute = vi.fn<CheckoutThreadClient["execute"]>(async (command) => {
        executedCommands.push(command as Record<string, unknown>);
        const targetThreadId = "threadId" in command ? String(command.threadId) : undefined;
        if (targetThreadId !== String(checkoutThreadId)) {
          throw new Error(`Unexpected command targeting sibling thread ${String(targetThreadId)}`);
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
          }),
        ),
        execute,
      };

      render(
        <App
          checkoutThreadClient={checkoutClient}
          folderlessThreadClient={chats()}
          isNarrow={isNarrow}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(checkoutShellBootstrap())}
        />,
      );

      expect(
        await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
      ).toBeVisible();
      await act(() => vi.dynamicImportSettled());

      // Keyboard check: find Automations from the command palette (optional tools stay off), then close.
      await user.keyboard("{Control>}k{/Control}");
      const paletteSearch = await screen.findByRole("combobox", {
        name: "Search threads, Projects and commands",
      });
      await waitFor(() => expect(paletteSearch).toHaveFocus());
      await user.keyboard("Automations");
      const automationsOption = await screen.findByRole("option", { name: /^Automations/ });
      expect(automationsOption).toBeVisible();
      await user.keyboard("{Escape}");

      // Open the sidebar drawer on narrow viewports if collapsed so pointer row actions are reachable.
      if (isNarrow) {
        const showSidebar = screen.queryByRole("button", { name: "Show sidebar" });
        if (showSidebar !== null) await user.click(showSidebar);
      }
      const nav = await screen.findByRole("navigation", { name: "Projects" });
      const chosenRow = () => within(nav).getByRole("button", { name: /Controller foundation/ });

      // Settle + Undo on the chosen eligible thread only.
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

      // Snooze (custom future wake time) on the chosen eligible thread only.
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

      // Archive on the chosen eligible thread only; sibling thread remains completely untouched.
      await user.pointer({ target: chosenRow(), keys: "[MouseRight]" });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
      await waitFor(() =>
        expect(execute).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: THREAD_COMMAND.checkout.changeLifecycle,
            threadId: checkoutThreadId,
            lifecycle: "archived",
            expectedVersion: 4,
          }),
        ),
      );

      expect(
        executedCommands.every((cmd) => String(cmd.threadId) === String(checkoutThreadId)),
      ).toBe(true);
      expect(sibling.version).toBe(1);
      expect(sibling.lifecycle).toBe("active");
    },
  );
});
