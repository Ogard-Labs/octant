import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ContextClient } from "@octant/client-runtime/context-client";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ProjectBrowserClient } from "@octant/client-runtime/project-browser-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import type { WorkMutationClient } from "@octant/client-runtime/work-mutation-client";
import type { WorkRequestClient } from "@octant/client-runtime/work-request-client";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import {
  decodeFolderlessThreadBootstrap,
  decodeFolderlessThreadView,
  type ThreadWithoutFolder,
} from "@octant/contracts/folderless-threads";
import {
  decodeThreadExternalContentClearOutcome,
  decodeThreadExternalContentState,
  type ThreadExternalContentState,
} from "@octant/contracts/content-provenance";
import {
  decodeThreadWithCheckout,
  decodeProjectMemoryProposal,
  decodeProjectSummary,
  decodeProjectTerminalResult,
  decodeProviderInstance,
  decodeProviderObservedState,
  decodeThreadWithFolderGrant,
  decodeFolderThreadBootstrap,
  decodeFolderThreadTranscript,
  decodeFolderThreadTranscriptWindow,
  type CheckoutThreadBootstrap,
} from "@octant/contracts";
import { decodeCommandCredentialResult } from "@octant/contracts/command-credentials";
import { defaultShellSettings } from "@octant/domain";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { filesCloseScope, registerFilesCloseEntry } from "../checkout/filesCloseGuard";
import { noticePill } from "../composer/composerNotices.test-support";
import type { MachineChangeRevisions } from "../polling/useMachineChangeFeed";
import { GATEWAY, GATEWAY_SEEN } from "../settings/harness/harness.test-support";
import { RemoteCodePullRequest } from "./RemoteThreadTools";
import { RemoteCheckoutSurface, RemoteWorkspace } from "./RemoteWorkspace";
import type { RemoteProductClients } from "./remoteProductClients";

const now = "2026-08-03T00:00:00.000Z";

function hostCreatedThread() {
  return decodeThreadWithFolderGrant({
    id: "20000000-0000-4000-8000-000000000001",
    projectId: "30000000-0000-4000-8000-000000000002",
    title: "Host brief",
    lifecycle: "active",
    providerInstanceId: "10000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function unused<T extends object>(label: string): T {
  return new Proxy({} as T, {
    get(_target, property) {
      throw new Error(`${label}.${String(property)} is unused in this test`);
    },
  });
}

function folderThreadClients(
  folderThread: Pick<FolderThreadClient, "bootstrap" | "navigation">,
  replyDetailRead: RemoteProductClients["replyDetail"]["read"] = async () => undefined,
): RemoteProductClients {
  return {
    chat: {
      ...unused<FolderlessThreadClient>("chat"),
      bootstrap: async () =>
        decodeFolderlessThreadBootstrap({
          settings: {
            defaultProviderInstanceId: "10000000-0000-4000-8000-000000000001",
            defaultModelId: "model-a",
            defaultResearchEnabled: false,
            defaultResearchRouting: "automatic",
            defaultPersonalityInstructions: "Be calm.",
            version: 1,
            updatedAt: now,
          },
          threads: [],
        }),
      navigation: async () => ({ threads: [] }),
      toolsOffReadOnly: true,
    } as unknown as FolderlessThreadClient,
    canvas: unused<RemoteProductClients["canvas"]>("canvas"),
    code: {
      ...unused<CheckoutThreadClient>("code"),
      bootstrap: async () => ({
        threads: [],
        checkouts: [],
        runtime: [],
        activity: [],
        settings: {
          defaultExecutionPolicy: "plan",
          defaultPermissionPersistence: "current-session",
          requireGitRepository: false,
        },
      }),
      navigation: async () => ({ threads: [], runtime: [], activity: [] }),
    } as unknown as CheckoutThreadClient,
    syncStatus: unused<ReplicaSyncStatusClient>("syncStatus"),
    project: unused<ProjectClient>("project"),
    folderBrowse: unused<RemoteProductClients["folderBrowse"]>("folderBrowse"),
    provider: {
      bootstrap: async () => ({
        instances: [],
        defaults: { permissionPersistence: "current-session", version: 1 as never },
        observedStates: [],
      }),
      execute: async () => {
        throw new Error("provider.execute is unused");
      },
      probe: async () => {
        throw new Error("provider.probe is unused");
      },
    } satisfies ProviderClient,
    folderThread: {
      ...unused<FolderThreadClient>("folderThread"),
      bootstrap: folderThread.bootstrap,
      navigation: folderThread.navigation,
    },
    folderTurn: unused<FolderTurnClient>("folderTurn"),
    workMutation: unused<WorkMutationClient>("workMutation"),
    workRequest: unused<WorkRequestClient>("workRequest"),
    replyDetail: { read: replyDetailRead, setThreadLevel: async () => undefined },
    canvasHostPerson: {},
    canvasImportHtml: async () => {
      throw new Error("canvasImportHtml is unused");
    },
    projectTerminal: unused<ProjectTerminalClient>("projectTerminal"),
    projectBrowser: unused<ProjectBrowserClient>("projectBrowser"),
  };
}

function coordinatorFixture(workProjectId?: string) {
  const projectId = "30000000-0000-4000-8000-000000000009";
  const checkoutId = "31000000-0000-4000-8000-000000000009";
  const coordinator = decodeThreadWithCheckout({
    id: "21000000-0000-4000-8000-000000000009",
    projectId,
    bindingRevisionId: "32000000-0000-4000-8000-000000000009",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId,
    title: "Backlog coordinator",
    lifecycle: "active",
    coordinator: true,
    providerInstanceId: "10000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/coordinate",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  const checkout = {
    id: checkoutId,
    repositoryId: coordinator.repositoryId,
    kind: "existing-worktree",
    availability: "available",
    head: { kind: "branch", name: "main", oid: "a".repeat(40) },
    observedAt: now,
  };
  const proposal = {
    id: "70000000-0000-4000-8000-000000000109",
    projectId: workProjectId ?? projectId,
    plannerThreadId: coordinator.id,
    fromCoordinator: true,
    title: "Fix the flaky test",
    intent: "Find and fix it.",
    status: "pending",
    proposedAt: now,
    workerOptions: { executionPolicy: "approval-gated" },
  };
  const bootstrap = {
    checkouts: [checkout],
    settings: {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      requireGitRepository: true,
      defaultDiffLayout: "unified",
      updatedAt: now,
      version: 1,
    },
    threads: [coordinator],
    activity: [],
    runtime: [],
  } as unknown as CheckoutThreadBootstrap;
  let workerId = "";
  const executeOperation = vi.fn(async (command: { operationId: string }) => ({
    kind: "provider-turn-state",
    operationId: command.operationId,
    state: "running",
  }));
  const code = {
    ...unused<CheckoutThreadClient>("code"),
    bootstrap: vi.fn(async () => bootstrap),
    navigation: vi.fn(async () => ({ threads: [coordinator], activity: [], runtime: [] })),
    thread: vi.fn(async () => ({ thread: coordinator, checkout, lastSequence: 0 })),
    conversation: vi.fn(async () => ({
      version: 3,
      threadId: coordinator.id,
      turns: [],
      nextCursor: 0,
      hasMore: false,
    })),
    subscribe: vi.fn(async function* (_id: unknown, _cursor: unknown, signal: AbortSignal) {
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      yield* [];
    }),
    readFollowUp: vi.fn(async (threadId: string) => ({ threadId, followUpVersion: 0 })),
    readPlanner: vi.fn(async () => ({
      designation: { kind: "none", projectId, updatedAt: now },
      designationVersion: 0,
      proposals: workerId === "" ? [{ proposal, proposalVersion: 1 }] : [],
    })),
    execute: vi.fn(async () => ({
      kind: "checkout-prepared",
      bindingRevisionId: coordinator.bindingRevisionId,
      checkout,
    })),
    executePlannerProposal: vi.fn(async (command: { creation: { threadId: string } }) => {
      workerId = command.creation.threadId;
      return {
        status: "confirmed",
        proposal: { ...proposal, status: "confirmed" },
        creation: {
          kind: "managed-thread-created",
          thread: { ...coordinator, id: workerId, coordinator: undefined },
        },
      };
    }),
    putEvidence: vi.fn(async () => ({
      contentId: "60000000-0000-4000-8000-000000000001",
      digest: "a".repeat(64),
      byteLength: 16,
    })),
    executeOperation,
  } as unknown as CheckoutThreadClient;
  const clients = {
    ...folderThreadClients({
      bootstrap: async () => decodeFolderThreadBootstrap({ threads: [] }),
      navigation: async () => ({ threads: [], runtime: [] }),
    }),
    canvas: {
      ...unused<RemoteProductClients["canvas"]>("canvas"),
      threadReferenceCards: async () => ({ cards: [] }) as never,
    },
    code,
  };
  return { clients, code, coordinator, executeOperation, getWorkerId: () => workerId };
}

describe("RemoteWorkspace", () => {
  it("selects just the intended thread when two kinds share the same id", async () => {
    const { clients, coordinator, code } = coordinatorFixture();
    const work = decodeThreadWithFolderGrant({ ...hostCreatedThread(), id: coordinator.id });
    const folderThread = {
      ...clients.folderThread,
      bootstrap: async () => decodeFolderThreadBootstrap({ threads: [work] }),
    };
    render(
      <RemoteWorkspace clients={{ ...clients, folderThread }} connected mode="code" readOnly />,
    );
    const list = within(await screen.findByRole("navigation", { name: "Thread list" }));
    const other = await list.findByRole("button", { name: work.title });
    const target = await list.findByRole("button", { name: coordinator.title });
    await userEvent.click(target);
    expect(target).toHaveAttribute("aria-current", "true");
    expect(other).not.toHaveAttribute("aria-current");
    await waitFor(() => expect(code.thread).toHaveBeenCalled());
  });

  it("offers an unproved device the Code start form for the Projects its host lists, and none without them", async () => {
    // An older host may still list such a device some of its checkout Projects.
    const actProject = {
      id: "30000000-0000-4000-8000-000000000021",
      type: "code",
      name: "Tools",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
      binding: { canonicalRoot: "/repositories/tools" },
      bindingRevisionId: "30000000-0000-4000-8000-000000000022",
      codeAccessPersistence: "current-session",
    };
    const listing = (projects: ReadonlyArray<typeof actProject>) =>
      ({
        ...unused<ProjectClient>("project"),
        bootstrap: async () => ({
          active: projects,
          archived: [],
          availability: projects.map((project) => ({
            projectId: project.id,
            status: "available",
            observedAt: now,
          })),
          memory: [],
        }),
      }) as unknown as ProjectClient;

    const named = coordinatorFixture();
    const { unmount } = render(
      <RemoteWorkspace
        clients={{ ...named.clients, project: listing([actProject]) }}
        connected
        mode="code"
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "New thread" }));
    expect(await screen.findByRole("textbox", { name: "First message" })).toBeInTheDocument();
    // Making a Project from a folder stays with the host's own person.
    expect(screen.queryByRole("button", { name: /Add Project from a folder/ })).toBeNull();
    unmount();

    const none = coordinatorFixture();
    render(
      <RemoteWorkspace clients={{ ...none.clients, project: listing([]) }} connected mode="code" />,
    );
    await screen.findByRole("button", { name: "Backlog coordinator" });
    expect(screen.queryByRole("button", { name: "New thread" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();
  });

  it("lists a host-created folder thread after navigation refresh without remounting", async () => {
    vi.useFakeTimers();
    let threads: ReturnType<typeof hostCreatedThread>[] = [];
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap({ threads }));
    const navigation = vi.fn(async () => ({ threads, runtime: [] }));
    render(
      <RemoteWorkspace
        clients={folderThreadClients({ bootstrap, navigation })}
        connected
        mode="work"
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/No threads yet/i)).toBeInTheDocument();
    expect(bootstrap).toHaveBeenCalledTimes(1);
    expect(navigation).not.toHaveBeenCalled();

    threads = [hostCreatedThread()];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(navigation).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Host brief" })).toBeInTheDocument();
    expect(bootstrap).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("re-reads Work navigation after a change notice for a person-paired browser, and not on a five-second timer", async () => {
    vi.useFakeTimers();
    let threads: ReturnType<typeof hostCreatedThread>[] = [];
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap({ threads }));
    const navigation = vi.fn(async () => ({ threads, runtime: [] }));
    const quiet: MachineChangeRevisions = {
      computerUse: 0,
      navigation: { [THREAD_ROUTE.text]: 0, [THREAD_ROUTE.folder]: 0, [THREAD_ROUTE.checkout]: 0 },
      folderSettings: 0,
      projects: 0,
      extensions: 0,
      imageJobs: 0,
      browserCaptures: 0,
      toolApprovals: 0,
      threadFollowUps: 0,
      threadMessageQueue: 0,
      todos: 0,
      canvasChoiceAnswers: 0,
      accessActivity: 0,
      changeNotices: 0,
    };
    const clients = folderThreadClients({ bootstrap, navigation });
    const view = render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={clients}
        connected
        machineChanges={quiet}
        mode="work"
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    threads = [hostCreatedThread()];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(navigation).not.toHaveBeenCalled();

    view.rerender(
      <RemoteWorkspace
        actsAsHostPerson
        clients={clients}
        connected
        machineChanges={{ ...quiet, navigation: { ...quiet.navigation, [THREAD_ROUTE.folder]: 1 } }}
        mode="work"
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(navigation).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Host brief" })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("reads the host's reply detail when it opens and again when the window regains focus", async () => {
    const read = vi.fn(async () => ({ defaultLevel: "high" as const, threads: [] }));
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap({ threads: [] }));
    const navigation = vi.fn(async () => ({ threads: [], runtime: [] }));
    render(
      <RemoteWorkspace
        clients={folderThreadClients({ bootstrap, navigation }, read)}
        connected
        mode="work"
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("opens the selected checkout thread’s desktop only when the paired person asks", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const request = vi.fn(async () => ({ status: "refused", reason: "not-permitted" }) as const);
    render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={{ ...clients, desktop: { request, frame: vi.fn() } }}
        connected
        mode="code"
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    const desktop = await screen.findByRole("button", { name: "Desktop" });
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(desktop);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({ kind: "overview", threadId: coordinator.id }),
    );
  });

  it("opens a checkout thread's files beside it in a paired browser, read over the session", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const list = vi.fn(async () => ({
      status: "listed",
      listing: {
        kind: "code-file-listing",
        threadId: coordinator.id,
        checkoutId: coordinator.checkoutId,
        entries: [
          {
            kind: "file",
            fileId: "00000000-0000-4000-8000-000000000931",
            path: "README.md",
            byteLength: 4,
            availability: { status: "available" },
          },
        ],
        truncated: false,
        observedAt: now,
      },
    }));
    render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={{
          ...clients,
          codeFileListing: {
            list,
            watch: vi.fn(async function* () {}),
            search: vi.fn(),
          } as unknown as NonNullable<RemoteProductClients["codeFileListing"]>,
        }}
        connected
        mode="code"
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Files" }));
    const files = await screen.findByRole("region", { name: "Files" });
    await act(async () => {
      await import("../checkout/CodeFilesViewer");
    });
    expect(await within(files).findByRole("treeitem", { name: "README.md" })).toBeVisible();
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: coordinator.id, checkoutId: coordinator.checkoutId }),
      expect.anything(),
    );
    // Closing asks about unsaved edits first; with none it closes.
    fireEvent.click(within(files).getByRole("button", { name: "Close Files" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Files" })).toBeNull());
  });

  it("asks about unsaved edits in Files before another tool replaces it, and keeps Files open on Cancel", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const list = vi.fn(async () => ({
      status: "listed",
      listing: {
        kind: "code-file-listing",
        threadId: coordinator.id,
        checkoutId: coordinator.checkoutId,
        entries: [],
        truncated: false,
        observedAt: now,
      },
    }));
    render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={{
          ...clients,
          codeFileListing: {
            list,
            watch: vi.fn(async function* () {}),
            search: vi.fn(),
          } as unknown as NonNullable<RemoteProductClients["codeFileListing"]>,
        }}
        connected
        mode="code"
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    const tools = await screen.findByRole("toolbar", { name: "Thread tools" });
    fireEvent.click(within(tools).getByRole("button", { name: "Files" }));
    await screen.findByRole("region", { name: "Files" });
    // An edit the person has not saved, as the open editor registers it.
    let edited = true;
    const discard = vi.fn(() => {
      edited = false;
    });
    const release = registerFilesCloseEntry({
      scope: filesCloseScope(undefined, String(coordinator.id)),
      key: "octant-code://checkout/readme",
      name: "README.md",
      isDirty: () => edited,
      save: async () => false,
      discard,
    });
    try {
      fireEvent.click(within(tools).getByRole("button", { name: "Review" }));
      const question = await screen.findByRole("dialog", { name: "Save changes to README.md?" });
      fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "Review" })).toBeNull();
      expect(discard).not.toHaveBeenCalled();

      fireEvent.click(within(tools).getByRole("button", { name: "Review" }));
      fireEvent.click(
        within(await screen.findByRole("dialog", { name: "Save changes to README.md?" })).getByRole(
          "button",
          { name: "Don't save" },
        ),
      );
      expect(await screen.findByRole("region", { name: "Review" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "Files" })).toBeNull();
      expect(discard).toHaveBeenCalledTimes(1);
    } finally {
      release();
    }
  });

  it("offers a paired person the thread's Simulator when its folder holds an Xcode project, and its Browser", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const list = vi.fn(async () => ({
      status: "listed",
      listing: {
        kind: "code-file-listing",
        threadId: coordinator.id,
        checkoutId: coordinator.checkoutId,
        entries: [{ kind: "directory", path: "Divetools.xcodeproj" }],
        truncated: false,
        observedAt: now,
      },
    }));
    const discover = vi.fn(() => new Promise<never>(() => undefined));
    const codeFileListing = {
      list,
      watch: vi.fn(async function* () {}),
      search: vi.fn(),
    } as unknown as NonNullable<RemoteProductClients["codeFileListing"]>;
    const appleToolchain = {
      discover,
      snapshot: vi.fn(() => new Promise<never>(() => undefined)),
      execute: vi.fn(),
      cancel: vi.fn(),
      readScreenshot: vi.fn(),
      watchScreen: vi.fn(),
    } as unknown as NonNullable<RemoteProductClients["appleToolchain"]>;
    // Every Browser read stays pending, so the pane draws its waiting state;
    // each method keeps one identity, as a real client's do.
    const pending = new Map<PropertyKey, unknown>();
    const browserAutomation = new Proxy(
      {},
      {
        get: (_target, property) => {
          if (typeof property === "symbol" || property === "then") return undefined;
          if (property === "pairedControl") return undefined;
          if (!pending.has(property)) {
            pending.set(
              property,
              vi.fn(() => new Promise<never>(() => undefined)),
            );
          }
          return pending.get(property);
        },
      },
    ) as unknown as NonNullable<RemoteProductClients["browserAutomation"]>;
    const { rerender } = render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={{ ...clients, codeFileListing, appleToolchain, browserAutomation }}
        connected
        mode="code"
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    const tools = await screen.findByRole("toolbar", { name: "Thread tools" });
    fireEvent.click(await within(tools).findByRole("button", { name: "Simulator" }));
    expect(await screen.findByRole("region", { name: "Simulator" })).toBeVisible();
    // The pane loads lazily, which took over a second with other suites running.
    await waitFor(
      () =>
        expect(discover).toHaveBeenCalledWith(
          expect.objectContaining({ projectPath: "Divetools.xcodeproj", threadId: coordinator.id }),
          expect.anything(),
        ),
      { timeout: 5_000 },
    );
    // One tool beside the thread at a time.
    fireEvent.click(within(tools).getByRole("button", { name: "Browser" }));
    expect(await screen.findByRole("region", { name: "Browser" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Simulator" })).toBeNull();

    // A device its person paired at Approve and steer drives the Simulator
    // too, confirming its own actions on the page; the Browser's captures
    // and prompts stay the person's.
    const steerProjects = {
      ...unused<ProjectClient>("project"),
      bootstrap: async () => ({
        active: [
          {
            id: coordinator.projectId,
            type: "code",
            name: "Backlog",
            lifecycle: "active",
            pinned: false,
            rank: "0/1",
            version: 1,
            createdAt: now,
            updatedAt: now,
            binding: { canonicalRoot: "/repositories/backlog" },
            bindingRevisionId: coordinator.bindingRevisionId,
            codeAccessPersistence: "current-session",
          },
        ],
        archived: [],
        availability: [],
        memory: [],
      }),
    } as unknown as ProjectClient;
    rerender(
      <RemoteWorkspace
        clients={{
          ...clients,
          project: steerProjects,
          codeFileListing,
          appleToolchain,
          browserAutomation,
        }}
        confirmsOwnActions
        connected
        mode="code"
      />,
    );
    const steerTools = await screen.findByRole("toolbar", { name: "Thread tools" });
    expect(await within(steerTools).findByRole("button", { name: "Simulator" })).toBeVisible();
    expect(within(steerTools).queryByRole("button", { name: "Browser" })).toBeNull();

    // A session its person did not pair at Full or Approve and steer is offered neither.
    rerender(
      <RemoteWorkspace
        clients={{ ...clients, codeFileListing, appleToolchain, browserAutomation }}
        connected
        mode="code"
      />,
    );
    const restrictedTools = await screen.findByRole("toolbar", { name: "Thread tools" });
    expect(within(restrictedTools).queryByRole("button", { name: "Simulator" })).toBeNull();
    expect(within(restrictedTools).queryByRole("button", { name: "Browser" })).toBeNull();
  });

  it("opens a checkout thread's changes in Review beside it in a paired browser", async () => {
    const { clients } = coordinatorFixture();
    render(<RemoteWorkspace actsAsHostPerson clients={clients} connected mode="code" />);

    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    const tools = await screen.findByRole("toolbar", { name: "Thread tools" });
    fireEvent.click(within(tools).getByRole("button", { name: "Review" }));
    expect(await screen.findByRole("region", { name: "Review" })).toBeVisible();
    expect(within(tools).getByRole("button", { name: "Review" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("attaches Browser proof to a pull request from a Full paired browser and withholds proof from unauthorized sessions", async () => {
    const { clients, code, coordinator } = coordinatorFixture();
    const fullAccessThread = { ...coordinator, executionPolicy: "full-access" as const };
    const createdCommands: Array<Record<string, unknown>> = [];
    const executeOperation = vi.fn(async (command: Record<string, unknown>) => {
      if (command.kind === "observe-pull-request") {
        return { kind: "pull-request-review", state: "none" };
      }
      if (command.kind === "observe-git") {
        return {
          kind: "git-observed",
          operationId: command.operationId,
          status: [],
          head: { kind: "branch", name: "octant/backlog" },
        };
      }
      if (command.kind === "create-pull-request") {
        createdCommands.push(command);
        return {
          kind: "pull-request-state",
          operationId: command.operationId,
          state: "created",
          number: 42,
          url: "https://github.com/octant/octant/pull/42",
          headRepository: "octant/octant",
          headBranch: "octant/backlog",
          baseRepository: "octant/octant",
          baseBranch: "main",
        };
      }
      return { kind: "provider-turn-state", operationId: command.operationId, state: "running" };
    });
    const prCode = {
      ...code,
      bootstrap: vi.fn(async () => ({
        ...(await code.bootstrap()),
        threads: [fullAccessThread],
      })),
      navigation: vi.fn(async () => ({ threads: [fullAccessThread], activity: [], runtime: [] })),
      thread: vi.fn(async () => ({
        ...(await code.thread(coordinator.id)),
        thread: fullAccessThread,
      })),
      executeOperation,
    } as unknown as CheckoutThreadClient;
    const captureId = "c2000000-0000-4000-8000-000000000001";
    const listSteps = vi.fn(async () => ({
      steps: [
        {
          stepId: "c3000000-0000-4000-8000-000000000001",
          threadId: String(coordinator.id),
          operation: "click",
          element: { role: "button", name: "Save" },
          origin: "https://example.com",
          path: "/settings",
          changed: "The page's text changed.",
          recordedAt: "2026-10-12T09:00:01.000Z",
        },
        {
          stepId: "c3000000-0000-4000-8000-000000000002",
          threadId: String(coordinator.id),
          operation: "screenshot",
          captureId,
          origin: "https://example.com",
          path: "/settings",
          recordedAt: "2026-10-12T09:00:02.000Z",
        },
      ],
    }));
    const listCaptures = vi.fn(async () => ({
      captures: [
        {
          captureId,
          threadId: String(coordinator.id),
          origin: "https://example.com",
          url: "https://example.com/settings",
          hash: "a".repeat(64),
          size: 8,
          mime: "image/png",
          capturedAt: "2026-10-12T09:00:02.000Z",
        },
      ],
    }));
    const browserAutomation = {
      listSteps,
      listCaptures,
      listPendingPrompts: vi.fn(async () => ({ prompts: [] })),
    } as unknown as NonNullable<RemoteProductClients["browserAutomation"]>;

    const { rerender } = render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={{ ...clients, code: prCode, browserAutomation }}
        connected
        mode="code"
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    const tools = await screen.findByRole("toolbar", { name: "Thread tools" });
    fireEvent.click(within(tools).getByRole("button", { name: "Pull request" }));
    const panel = await screen.findByRole("region", { name: "Pull request" });

    const proofCheckbox = await within(panel).findByRole(
      "checkbox",
      { name: "Include Browser proof" },
      { timeout: 5_000 },
    );
    fireEvent.click(proofCheckbox);
    expect(
      await within(panel).findByText(/Adds a “Browser check” section with 2 steps/),
    ).toBeVisible();
    // No desktop bridge in a paired browser, so saving screenshots to disk stays local-only.
    expect(within(panel).queryByRole("button", { name: /Save screenshots/ })).toBeNull();

    fireEvent.change(within(panel).getByLabelText("Pull request title"), {
      target: { value: "Attach paired Browser proof" },
    });
    fireEvent.change(within(panel).getByLabelText("Pull request body"), {
      target: { value: "Verified remotely." },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Create pull request" }));
    await waitFor(() => expect(createdCommands).toHaveLength(1));
    expect(createdCommands[0]?.body).toContain("Verified remotely.\n\n## Browser check\n");
    expect(createdCommands[0]?.body).toContain(
      '1. click button "Save" on https://example.com/settings',
    );
    expect(createdCommands[0]?.body).toContain("   - Screenshot: browser-check-01.png");

    // An Approve-and-steer device can open Pull request on its Project but sees
    // no Browser proof choice and makes no proof reads.
    listSteps.mockClear();
    listCaptures.mockClear();
    const steerProjects = {
      ...unused<ProjectClient>("project"),
      bootstrap: async () => ({
        active: [
          {
            id: coordinator.projectId,
            type: "code",
            name: "Backlog",
            lifecycle: "active",
            pinned: false,
            rank: "0/1",
            version: 1,
            createdAt: now,
            updatedAt: now,
            binding: { canonicalRoot: "/repositories/backlog" },
            bindingRevisionId: coordinator.bindingRevisionId,
            codeAccessPersistence: "current-session",
          },
        ],
        archived: [],
        availability: [],
        memory: [],
      }),
    } as unknown as ProjectClient;
    rerender(
      <RemoteWorkspace
        clients={{ ...clients, project: steerProjects, code: prCode, browserAutomation }}
        confirmsOwnActions
        connected
        mode="code"
      />,
    );
    const restrictedPanel = await screen.findByRole("region", { name: "Pull request" });
    await within(restrictedPanel).findByLabelText("Pull request title", undefined, {
      timeout: 5_000,
    });
    expect(
      within(restrictedPanel).queryByRole("checkbox", { name: "Include Browser proof" }),
    ).toBeNull();
    expect(listSteps).not.toHaveBeenCalled();
    expect(listCaptures).not.toHaveBeenCalled();

    // A read-only session is not offered the Pull request creation tool.
    rerender(
      <RemoteWorkspace
        clients={{ ...clients, code: prCode, browserAutomation }}
        connected
        mode="code"
        readOnly
      />,
    );
    const readOnlyTools = await screen.findByRole("toolbar", { name: "Thread tools" });
    expect(within(readOnlyTools).queryByRole("button", { name: "Pull request" })).toBeNull();
  });

  it("keeps the paired Pull request draft intact when activeView refreshes without changing thread or checkout", async () => {
    const { coordinator } = coordinatorFixture();
    let observeCalls = 0;
    const executeOperation = vi.fn(async (command: Record<string, unknown>) => {
      if (command.kind === "observe-pull-request") {
        observeCalls += 1;
        return { kind: "pull-request-review", state: "none" };
      }
      return {
        kind: "git-observed",
        operationId: command.operationId,
        status: [],
        head: { kind: "branch", name: "feature/paired-pr" },
      };
    });
    const client = { executeOperation };
    const controllerFor = (title: string) =>
      ({
        client,
        activeView: {
          thread: { ...coordinator, title, executionPolicy: "full-access" },
          checkout: {
            id: coordinator.checkoutId,
            kind: "worktree",
            head: { kind: "branch", name: "feature/paired-pr" },
          },
          extraRepositories: [],
        },
      }) as never;

    const { rerender } = render(
      <RemoteCodePullRequest controller={controllerFor("Initial title")} />,
    );
    const titleInput = (await screen.findByLabelText("Pull request title", undefined, {
      timeout: 5_000,
    })) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "Keep this PR draft" } });

    rerender(<RemoteCodePullRequest controller={controllerFor("Renamed elsewhere")} />);

    expect((screen.getByLabelText("Pull request title") as HTMLInputElement).value).toBe(
      "Keep this PR draft",
    );
    expect(observeCalls).toBe(1);
  });

  it("approves a worker while its coordinator is selected and leaves the coordinator idle and sendable", async () => {
    const { clients, code, executeOperation, getWorkerId } = coordinatorFixture();
    render(<RemoteWorkspace actsAsHostPerson clients={clients} connected mode="code" />);

    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    const card = await screen.findByRole("article", {
      name: "Proposed worker: Fix the flaky test",
    });
    fireEvent.click(within(card).getByRole("button", { name: "Approve and start" }));

    await waitFor(() => expect(code.executePlannerProposal).toHaveBeenCalled());
    await screen.findByText("Worker approved and started.");
    // The worker's first turn went to the host for the worker itself.
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "start-provider-turn", threadId: getWorkerId() }),
    );
    // The coordinator stays idle: nothing offers to stop it, and its composer sends.
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Stop/ })).toBeNull());
  });

  it("names the Project a coordinator proposed work for when it is not its own", async () => {
    const website = "30000000-0000-4000-8000-0000000000a9";
    const { clients } = coordinatorFixture(website);
    const project = {
      ...clients.project,
      bootstrap: async () =>
        ({
          active: [{ id: website, name: "Website" }],
          archived: [],
          availability: [],
          memory: [],
        }) as never,
    };
    render(
      <RemoteWorkspace actsAsHostPerson clients={{ ...clients, project }} connected mode="code" />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    const card = await screen.findByRole("article", {
      name: "Proposed worker: Fix the flaky test",
    });
    expect(await within(card).findByText(/^Works in Website/)).toBeVisible();
  });

  it("holds Send while Octant Harness is off on that computer, and lets go once it is turned on there", async () => {
    const user = userEvent.setup();
    const { clients, coordinator, executeOperation } = coordinatorFixture();
    const account = { ...GATEWAY, id: coordinator.providerInstanceId };
    let on = false;
    const provider: ProviderClient = {
      ...clients.provider,
      bootstrap: async () => ({
        instances: [account],
        defaults: { permissionPersistence: "current-session", version: 1 as never },
        observedStates: [
          {
            ...GATEWAY_SEEN,
            instanceId: account.id,
            ...(on ? {} : { threadsOff: "octant-harness-off" as const }),
          },
        ],
        ...(on ? {} : { threadsOffInstanceIds: [account.id] }),
      }),
    };
    render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={{ ...clients, provider }}
        connected
        hostName="Studio"
        mode="code"
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    const message = await screen.findByLabelText("Follow-up message");
    await waitFor(() =>
      expect(noticePill()).toHaveTextContent(
        "Octant Harness is off on Studio. Turn it on there in Settings › Octant Harness, or choose another model.",
      ),
    );
    await user.type(message, "check tests too");
    expect(screen.getByRole("button", { name: "Send follow-up" })).toBeDisabled();
    await user.keyboard("{Enter}");
    expect(executeOperation).not.toHaveBeenCalled();

    // Nothing tells this window of it: the thread asks by itself while it waits.
    on = true;
    fireEvent(window, new Event("online"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send follow-up" })).toBeEnabled(),
    );
    expect(document.body).not.toHaveTextContent("Octant Harness is off");
  });

  it("shows a watching device the checkout conversation and pending workers without decision controls", async () => {
    const { clients } = coordinatorFixture();
    render(<RemoteWorkspace clients={clients} connected mode="code" readOnly />);

    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    await screen.findByText("No messages yet");
    const workspace = await screen.findByRole("region", { name: "Thread conversation" });
    expect(within(workspace).queryByRole("textbox")).not.toBeInTheDocument();
    const proposal = await screen.findByRole("article", {
      name: "Proposed worker: Fix the flaky test",
    });
    expect(
      within(proposal).queryByRole("button", { name: "Approve and start" }),
    ).not.toBeInTheDocument();
    expect(within(proposal).queryByRole("button", { name: "Decline" })).not.toBeInTheDocument();
  });

  it("provides ThreadNativeSetupProvider to a paired browser so @ loads and labels Project Codex skills", async () => {
    const user = userEvent.setup();
    const projectId = "30000000-0000-4000-8000-000000000011";
    const checkoutId = "31000000-0000-4000-8000-000000000011";
    const instanceId = "10000000-0000-4000-8000-000000000011";
    const thread = decodeThreadWithCheckout({
      id: "21000000-0000-4000-8000-000000000011",
      projectId,
      bindingRevisionId: "32000000-0000-4000-8000-000000000011",
      repositoryId: `repo_${"b".repeat(64)}`,
      checkoutId,
      title: "Codex remote thread",
      lifecycle: "active",
      providerInstanceId: instanceId,
      modelId: "gpt-5.4",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: {
        branchIntent: "feature/remote-skills",
        remoteName: "origin",
        proposedBaseRepository: "octant/octant",
        proposedBaseBranch: "main",
        outcomeKind: "local-implementation",
        confirmedAt: now,
      },
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const checkout = {
      id: checkoutId,
      repositoryId: thread.repositoryId,
      kind: "existing-worktree",
      availability: "available",
      head: { kind: "branch", name: "main", oid: "b".repeat(40) },
      observedAt: now,
    };
    const bootstrap = {
      checkouts: [checkout],
      settings: {
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        requireGitRepository: true,
        defaultDiffLayout: "unified",
        updatedAt: now,
        version: 1,
      },
      threads: [thread],
      activity: [],
      runtime: [],
    } as unknown as CheckoutThreadBootstrap;
    const codexInstance = decodeProviderInstance({
      id: instanceId,
      displayName: "Codex",
      driverKind: "codex",
      configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
      enabled: true,
      environmentPolicy: "inherit-host",
      nativeSetup: true,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const codexObserved = decodeProviderObservedState({
      instanceId,
      readiness: "ready",
      processState: "running",
      models: [
        {
          id: "gpt-5.4",
          displayName: "GPT 5.4",
          reasoning: "supported",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
      capabilities: {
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
        nativeChildAgents: "unsupported",
        harnessAutoReview: "supported",
        nativeAttachments: "supported",
        nativeWebResearch: "unsupported",
        appManagedTools: "supported",
        citations: "unsupported",
      },
      mentions: [{ kind: "skill", name: "tidy", description: "Tidy the code" }],
      observedAt: now,
    });
    const threadProviderMentions = vi.fn(async () => ({
      mentions: [
        {
          kind: "skill" as const,
          name: "local",
          scope: "project" as const,
          description: "Deploy this Project",
        },
        { kind: "skill" as const, name: "tidy", description: "Tidy the code" },
      ],
    }));
    const code = {
      ...unused<CheckoutThreadClient>("code"),
      bootstrap: vi.fn(async () => bootstrap),
      navigation: vi.fn(async () => ({ threads: [thread], activity: [], runtime: [] })),
      thread: vi.fn(async () => ({ thread, checkout, lastSequence: 0 })),
      conversation: vi.fn(async () => ({
        version: 1,
        threadId: thread.id,
        turns: [],
        nextCursor: 0,
        hasMore: false,
      })),
      subscribe: vi.fn(async function* (_id: unknown, _cursor: unknown, signal: AbortSignal) {
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        yield* [];
      }),
      readFollowUp: vi.fn(async (threadId: string) => ({ threadId, followUpVersion: 0 })),
      readPlanner: vi.fn(async () => ({
        designation: { kind: "none", projectId, updatedAt: now },
        designationVersion: 0,
        proposals: [],
      })),
    } as unknown as CheckoutThreadClient;
    const baseClients = folderThreadClients({
      bootstrap: async () => decodeFolderThreadBootstrap({ threads: [] }),
      navigation: async () => ({ threads: [], runtime: [] }),
    });
    const clients: RemoteProductClients = {
      ...baseClients,
      provider: {
        ...baseClients.provider,
        bootstrap: async () => ({
          instances: [codexInstance],
          defaults: { permissionPersistence: "current-session", version: 1 as never },
          observedStates: [codexObserved],
        }),
        threadNativeSetup: vi.fn(async () => ({
          threadId: String(thread.id),
          choice: "inherit" as const,
        })),
        threadProjectCode: vi.fn(async () => ({
          threadId: String(thread.id),
          projectCode: { status: "none" as const },
        })),
        threadProviderMentions,
      },
      canvas: {
        ...unused<RemoteProductClients["canvas"]>("canvas"),
        threadReferenceCards: async () => ({ cards: [] }) as never,
      },
      code,
    };

    render(<RemoteWorkspace actsAsHostPerson clients={clients} connected mode="code" />);
    await user.click(await screen.findByRole("button", { name: "Codex remote thread" }));
    const composer = await screen.findByRole("textbox");
    await user.type(composer, "/");

    await waitFor(() =>
      expect(threadProviderMentions).toHaveBeenCalledWith({
        kind: "mentions",
        mode: "code",
        threadId: String(thread.id),
      }),
    );
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toContain(
      "$localProject · Codex's own skill · Deploy this Project",
    );
  });

  it("shows an agent's secret request on a paired browser and sends a pasted answer to the host", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const card = {
      id: "00000000-0000-4000-8000-000000000301",
      threadId: String(coordinator.id),
      name: "DEPLOY_TOKEN",
      label: "Deploy token",
      kind: "token",
      reason: "Publish the preview build.",
      delivery: "file",
      fields: [{ name: "DEPLOY_TOKEN", label: "Deploy token", secret: true }],
      lifetimes: ["this-turn", "24-hours"],
      defaultLifetime: "24-hours",
      sources: ["pasted"],
      remembered: [],
      state: "pending",
    };
    // The session's fetch: it owns the destination, so the base URL only shapes the path.
    const sessionPort = () => {
      const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
        String(init?.body).includes('"list"')
          ? Response.json({ requests: [card], active: [] })
          : Response.json({ status: "accepted" }),
      );
      return { baseUrl: "http://127.0.0.1", fetch, windowCapability: "" };
    };
    const threadSecrets = sessionPort();
    const sent = () =>
      threadSecrets.fetch.mock.calls.map(([url, init]) => [
        String(url),
        JSON.parse(String(init?.body)),
      ]);
    // The agent asks during a turn, so the thread has one running.
    const operationId = "71000000-0000-4000-8000-000000000301";
    const promptId = "72000000-0000-4000-8000-000000000301";
    const replyId = "72000000-0000-4000-8000-000000000302";
    const code = {
      ...clients.code,
      conversation: vi.fn(async () => ({
        version: 3,
        threadId: coordinator.id,
        turns: [
          {
            operationId,
            providerInstanceId: coordinator.providerInstanceId,
            modelId: coordinator.modelId,
            sessionId: "73000000-0000-4000-8000-000000000301",
            prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 19 },
            assistant: [{ contentId: replyId, digest: "b".repeat(64), byteLength: 18 }],
            status: "running",
            startedAt: now,
            updatedAt: now,
          },
        ],
        nextCursor: 0,
        hasMore: false,
      })),
      operationContents: vi.fn(async () => ({
        threadId: coordinator.id,
        items: [
          { operationId, contentId: promptId, text: "Publish the preview" },
          { operationId, contentId: replyId, text: "I need the token." },
        ],
      })),
    } as unknown as CheckoutThreadClient;
    const user = userEvent.setup();
    const { unmount } = render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={{ ...clients, code, threadSecrets }}
        connected
        mode="code"
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    const input = await screen.findByLabelText("Deploy token", { selector: "input" });
    // Copied from a password manager on this device and pasted into the card.
    await user.click(input);
    await user.paste("pasted-from-this-device");
    await user.click(screen.getByRole("button", { name: "Save securely" }));
    await waitFor(() =>
      expect(sent()).toContainEqual([
        "http://127.0.0.1/api/thread-secrets/paired",
        {
          kind: "answer",
          threadId: String(coordinator.id),
          answer: {
            id: card.id,
            action: "save",
            lifetime: "24-hours",
            fields: [{ name: "DEPLOY_TOKEN", source: "pasted", value: "pasted-from-this-device" }],
          },
        },
      ]),
    );
    expect(sent()).toContainEqual([
      "http://127.0.0.1/api/thread-secrets/paired",
      { kind: "list", threadId: String(coordinator.id) },
    ]);
    unmount();

    // A session the host does not take as its person is not asked for cards.
    const watching = sessionPort();
    render(
      <RemoteWorkspace
        clients={{ ...clients, code, threadSecrets: watching }}
        connected
        mode="code"
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(watching.fetch).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Deploy token", { selector: "input" })).toBeNull();
  });

  it("opens the thread a desktop window chose from its list of another computer's threads", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const onActiveThreadChange = vi.fn();
    const { unmount } = render(
      <RemoteCheckoutSurface
        onActiveThreadChange={onActiveThreadChange}
        actsAsHostPerson
        clients={clients}
        connected
        followsContinuationLink={false}
        initialThreadId={coordinator.id}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
        extensionClient={undefined}
      />,
    );

    // The thread is open without picking it from the list.
    expect(
      await screen.findByRole("article", { name: "Proposed worker: Fix the flaky test" }),
    ).toBeInTheDocument();
    expect(onActiveThreadChange).toHaveBeenLastCalledWith(coordinator.id);
    unmount();
    expect(onActiveThreadChange).toHaveBeenLastCalledWith(undefined);
  });

  it("opens a to-do-selected checkout thread while continuation links are isolated", async () => {
    const { clients, coordinator } = coordinatorFixture();
    render(
      <RemoteCheckoutSurface
        actsAsHostPerson
        clients={clients}
        connected
        followsContinuationLink={false}
        initialThread={{ mode: "code", threadId: String(coordinator.id) }}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
        extensionClient={undefined}
      />,
    );

    expect(
      await screen.findByRole("article", { name: "Proposed worker: Fix the flaky test" }),
    ).toBeInTheDocument();
  });

  it("loads thread video clips for a directly paired Read only browser without offering Stop", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const list = vi.fn(async () => ({ jobs: [] }));
    const videoResults = {
      list,
      clipUrl: vi.fn(),
    };
    const clientsWithVideo: RemoteProductClients = { ...clients, videoResults };

    const { rerender } = render(
      <RemoteWorkspace
        actsAsHostPerson={false}
        canWatchVideoClips
        clients={clientsWithVideo}
        connected
        mode="code"
        readOnly
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    await waitFor(() =>
      expect(list).toHaveBeenCalledWith({
        threadKind: "thread.checkout",
        scopeId: String(coordinator.id),
      }),
    );

    list.mockClear();
    rerender(
      <RemoteWorkspace
        actsAsHostPerson={false}
        canWatchVideoClips={false}
        clients={clientsWithVideo}
        connected
        mode="code"
        readOnly
      />,
    );
    expect(list).not.toHaveBeenCalled();
  });

  it("shows a Watching bar with Connect to reply and no composer when an unproved window opens a thread outside Act", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const onConnectToReply = vi.fn();
    const restrictedClients = {
      ...clients,
      project: {
        ...unused<ProjectClient>("project"),
        bootstrap: async () => ({
          active: [],
          archived: [],
          availability: [],
          memory: [],
        }),
      } as unknown as ProjectClient,
    };

    render(
      <RemoteCheckoutSurface
        actsAsHostPerson={false}
        clients={restrictedClients}
        connected
        extensionClient={undefined}
        followsContinuationLink={false}
        hostName="Studio"
        initialThreadId={coordinator.id}
        onConnectToReply={onConnectToReply}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
      />,
    );

    const bar = await screen.findByTestId("watching-thread-bar");
    expect(bar).toHaveTextContent("Watching");
    expect(bar).toHaveTextContent("Read-only on Studio");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Stop$/i })).toBeNull();

    await userEvent.click(within(bar).getByRole("button", { name: "Connect to reply" }));
    expect(onConnectToReply).toHaveBeenCalledOnce();
  });

  it("omits the Watching bar and Connect button when the thread's Project is in the host's Act bootstrap", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const actClients = {
      ...clients,
      project: {
        ...unused<ProjectClient>("project"),
        bootstrap: async () => ({
          active: [
            {
              id: coordinator.projectId,
              type: "code",
              name: "Octant",
              lifecycle: "active",
              pinned: false,
              rank: "0/1",
              version: 1,
              createdAt: now,
              updatedAt: now,
              binding: { canonicalRoot: "/repositories/octant" },
              bindingRevisionId: "32000000-0000-4000-8000-000000000009",
              codeAccessPersistence: "current-session",
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      } as unknown as ProjectClient,
    };

    render(
      <RemoteCheckoutSurface
        actsAsHostPerson={false}
        clients={actClients}
        connected
        extensionClient={undefined}
        followsContinuationLink={false}
        hostName="Studio"
        initialThreadId={coordinator.id}
        onConnectToReply={vi.fn()}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
      />,
    );

    await waitFor(() => expect(screen.queryByTestId("watching-thread-bar")).toBeNull());
    expect(screen.queryByRole("button", { name: "Connect to reply" })).toBeNull();
  });

  it("exposes board editing and HTML import on paired browser Canvas clients only for host-person sessions", async () => {
    const { canvasClientFor, createRemoteProductClients } = await import("./remoteProductClients");
    const bridge = {
      connection: () => undefined,
      getState: () => ({ kind: "ready" }),
      subscribe: () => () => undefined,
    } as never;
    const clients = createRemoteProductClients(bridge);

    const restrictedCanvas = canvasClientFor(clients, false);
    expect(restrictedCanvas.revise).toBeUndefined();
    expect(restrictedCanvas.reviseDiagramLayout).toBeUndefined();
    expect(restrictedCanvas.reviseDocument).toBeUndefined();
    expect(restrictedCanvas.importHtml).toBeUndefined();

    const personCanvas = canvasClientFor(clients, true);
    expect(typeof personCanvas.revise).toBe("function");
    expect(typeof personCanvas.reviseDiagramLayout).toBe("function");
    expect(typeof personCanvas.reviseDocument).toBe("function");
    expect(typeof personCanvas.revisePlanTask).toBe("function");
    expect(typeof personCanvas.restoreVersion).toBe("function");
    expect(typeof personCanvas.importHtml).toBe("function");
  });

  it("shows Server Project vitals in Thread tools for an authorized host-person session and hides them for restricted or read-only sessions", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const resources = vi.fn(async () => ({
      status: "ready" as const,
      snapshot: {
        cores: 16,
        cpuPercent: 62,
        memory: { usedBytes: 8_000_000_000, totalBytes: 32_000_000_000 },
        sampledAt: now as never,
      },
    }));
    const readServerProjects = vi.fn(async () => ({
      projects: [
        {
          id: coordinator.projectId,
          serverId: "80000000-0000-4000-8000-000000000088" as never,
          name: "Build Box",
          folder: "/srv/build",
          boundAt: now as never,
          actions: [],
          actionsVersion: 0 as never,
        },
      ],
    }));
    const projectClient = {
      ...unused<ProjectClient>("project"),
      bootstrap: async () => ({
        active: [],
        archived: [],
        availability: [],
        memory: [],
      }),
    } as unknown as ProjectClient;
    const projectTerminal: ProjectTerminalClient = {
      execute: vi.fn(async () => ({
        kind: "project-shells-running" as const,
        projectId: coordinator.projectId,
        shells: [],
      })),
    };
    const serverClients: RemoteProductClients = {
      ...clients,
      project: projectClient,
      projectTerminal,
      serverProjects: {
        read: readServerProjects,
        resources,
        command: vi.fn(),
      },
    };
    const user = userEvent.setup();

    const { unmount } = render(
      <RemoteWorkspace actsAsHostPerson clients={serverClients} connected mode="code" />,
    );
    await user.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    const toolbar = await screen.findByRole("toolbar", { name: "Thread tools" });
    const vitalsButton = await within(toolbar).findByRole("button", { name: "Vitals" });
    expect(resources).not.toHaveBeenCalled();

    await user.click(vitalsButton);
    const vitalsPanel = await screen.findByRole("region", { name: "Vitals" });
    expect(await within(vitalsPanel).findByText("16 cores")).toBeVisible();
    expect(within(vitalsPanel).getByText("62%")).toBeVisible();
    expect(resources).toHaveBeenCalledWith(String(coordinator.projectId), expect.any(AbortSignal));
    unmount();

    // Restricted sessions never read server Projects or expose Vitals; read-only
    // host-person sessions may read catalog status for suspended notices but
    // never expose Vitals or open SSH resource polls.
    for (const props of [
      { actsAsHostPerson: false, readOnly: false },
      { actsAsHostPerson: false, readOnly: true },
      { actsAsHostPerson: true, readOnly: true },
    ]) {
      readServerProjects.mockClear();
      resources.mockClear();
      const view = render(
        <RemoteWorkspace
          actsAsHostPerson={props.actsAsHostPerson}
          clients={serverClients}
          connected
          mode="code"
          readOnly={props.readOnly}
        />,
      );
      await user.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
      const tools = await screen.findByRole("toolbar", { name: "Thread tools" });
      expect(within(tools).queryByRole("button", { name: "Vitals" })).toBeNull();
      if (!props.actsAsHostPerson) expect(readServerProjects).not.toHaveBeenCalled();
      expect(resources).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("shows Server Project vitals in folder thread tools only for an authorized host-person session", async () => {
    const folderThread = hostCreatedThread();
    const resources = vi.fn(async () => ({
      status: "ready" as const,
      snapshot: {
        cores: 8,
        cpuPercent: 27,
        memory: { usedBytes: 3_000_000_000, totalBytes: 16_000_000_000 },
        sampledAt: now as never,
      },
    }));
    const readServerProjects = vi.fn(async () => ({
      projects: [
        {
          id: folderThread.projectId,
          serverId: "80000000-0000-4000-8000-000000000088" as never,
          name: "Work Box",
          folder: "/srv/work",
          mode: "work" as const,
          workBindingRevisionId: "80000000-0000-4000-8000-000000000089" as never,
          boundAt: now as never,
          actions: [],
          actionsVersion: 0 as never,
        },
      ],
    }));
    const baseWork = folderThreadClients({
      bootstrap: async () => decodeFolderThreadBootstrap({ threads: [folderThread] }),
      navigation: async () => ({ threads: [folderThread], runtime: [] }),
    });
    const workServerClients: RemoteProductClients = {
      ...baseWork,
      canvas: {
        ...unused<RemoteProductClients["canvas"]>("canvas"),
        threadReferenceCards: async () => ({ cards: [] }) as never,
      },
      project: {
        ...unused<ProjectClient>("project"),
        bootstrap: async () => ({
          active: [],
          archived: [],
          availability: [],
          memory: [],
        }),
      } as unknown as ProjectClient,
      projectTerminal: {
        execute: vi.fn(async () => ({
          kind: "project-shells-running" as const,
          projectId: folderThread.projectId,
          shells: [],
        })),
      },
      folderThread: {
        ...baseWork.folderThread,
        readFollowUp: vi.fn(async () => ({ threadId: folderThread.id, followUpVersion: 0 })),
      } as unknown as FolderThreadClient,
      folderTurn: {
        list: vi.fn(async () => ({ turns: [] })),
        window: vi.fn(async () => ({ turns: [], hasEarlier: false })),
        subscribe: vi.fn(async function* (_id: unknown, signal: AbortSignal) {
          await new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => resolve(), { once: true }),
          );
          yield* [];
        }),
      } as unknown as FolderTurnClient,
      workMutation: {
        list: vi.fn(async () => ({ mutations: [] })),
      } as unknown as WorkMutationClient,
      workRequest: {
        list: vi.fn(async () => ({ requests: [] })),
      } as unknown as WorkRequestClient,
      serverProjects: {
        read: readServerProjects,
        resources,
        command: vi.fn(),
      },
    };
    const user = userEvent.setup();

    const { unmount } = render(
      <RemoteWorkspace actsAsHostPerson clients={workServerClients} connected mode="work" />,
    );
    await user.click(await screen.findByRole("button", { name: "Host brief" }));
    const toolbar = await screen.findByRole("toolbar", { name: "Thread tools" });
    await user.click(await within(toolbar).findByRole("button", { name: "Vitals" }));
    const vitalsPanel = await screen.findByRole("region", { name: "Vitals" });
    expect(await within(vitalsPanel).findByText("8 cores")).toBeVisible();
    expect(within(vitalsPanel).getByText("27%")).toBeVisible();
    expect(resources).toHaveBeenCalledWith(String(folderThread.projectId), expect.any(AbortSignal));
    unmount();

    readServerProjects.mockClear();
    resources.mockClear();
    render(
      <RemoteWorkspace
        actsAsHostPerson={false}
        clients={workServerClients}
        connected
        mode="work"
        readOnly
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Host brief" }));
    expect(screen.queryByRole("button", { name: "Vitals" })).toBeNull();
    expect(readServerProjects).not.toHaveBeenCalled();
    expect(resources).not.toHaveBeenCalled();
  });

  it("exposes session handoff start and imported history only for authorized host-person paired sessions", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const localProject = {
      id: coordinator.projectId,
      type: "code" as const,
      name: "Octant",
      lifecycle: "active" as const,
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
      binding: { canonicalRoot: "/repositories/octant" },
      bindingRevisionId: "32000000-0000-4000-8000-000000000009",
      codeAccessPersistence: "current-session" as const,
    };
    const list = vi.fn(async () => [
      {
        provider: "claude" as const,
        sessionId: "0b4c1f2e-1111-4111-8111-111111111111" as never,
        title: "Handoff from terminal",
        updatedAt: now as never,
      },
    ]);
    const history = vi.fn(async () => ({
      provider: "claude" as const,
      sessionId: "0b4c1f2e-1111-4111-8111-111111111111" as never,
      title: "Handoff from terminal",
      updatedAt: now as never,
      importedAt: now as never,
      entries: [{ role: "user" as const, text: "Inspect paired browser controls" }],
      truncated: false,
    }));
    const operationId = "71000000-0000-4000-8000-000000000401";
    const promptId = "72000000-0000-4000-8000-000000000401";
    const handoffCode = {
      ...clients.code,
      conversation: vi.fn(async () => ({
        version: 3,
        threadId: coordinator.id,
        turns: [
          {
            operationId,
            providerInstanceId: coordinator.providerInstanceId,
            modelId: coordinator.modelId,
            sessionId: "73000000-0000-4000-8000-000000000401",
            prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 37 },
            assistant: [],
            status: "completed",
            startedAt: now,
            updatedAt: now,
          },
        ],
        nextCursor: 0,
        hasMore: false,
      })),
      operationContents: vi.fn(async () => ({
        threadId: coordinator.id,
        items: [
          {
            operationId,
            contentId: promptId,
            text: "Continue where this session left off.",
          },
        ],
      })),
    } as unknown as CheckoutThreadClient;
    const handoffClients: RemoteProductClients = {
      ...clients,
      code: handoffCode,
      project: {
        ...unused<ProjectClient>("project"),
        bootstrap: async () => ({
          active: [localProject],
          archived: [],
          availability: [{ projectId: localProject.id, status: "available", observedAt: now }],
          memory: [],
        }),
      } as unknown as ProjectClient,
      projectTerminal: {
        execute: vi.fn(async () => ({
          kind: "project-shells-running" as const,
          projectId: coordinator.projectId,
          shells: [],
        })),
      },
      terminalSessions: { list, history },
    };
    const user = userEvent.setup();

    const { unmount } = render(
      <RemoteWorkspace actsAsHostPerson clients={handoffClients} connected mode="code" />,
    );
    const opener = await screen.findByRole("button", { name: "New thread" });
    await waitFor(() => expect(opener).toBeEnabled());
    await user.click(opener);
    await user.click(await screen.findByRole("button", { name: "Start from a terminal session" }));
    await waitFor(() => expect(list).toHaveBeenCalledWith(localProject.id));
    await user.click(await screen.findByRole("button", { name: /Handoff from terminal/ }));
    expect(screen.getByText("Claude Code: Handoff from terminal")).toBeVisible();

    await user.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
    await waitFor(() =>
      expect(history).toHaveBeenCalledWith(String(coordinator.id), expect.anything()),
    );
    expect(
      await screen.findByText("Started from a Claude Code session: Handoff from terminal"),
    ).toBeVisible();
    unmount();

    // Restricted and read-only sessions hide the trigger and never call terminal-session routes.
    for (const props of [
      { actsAsHostPerson: false, readOnly: false },
      { actsAsHostPerson: false, readOnly: true },
      { actsAsHostPerson: true, readOnly: true },
    ]) {
      list.mockClear();
      history.mockClear();
      const view = render(
        <RemoteWorkspace
          actsAsHostPerson={props.actsAsHostPerson}
          clients={handoffClients}
          connected
          mode="code"
          readOnly={props.readOnly}
        />,
      );
      if (!props.readOnly) {
        await user.click(await screen.findByRole("button", { name: "New thread" }));
        await screen.findByRole("textbox", { name: "First message" });
      }
      await user.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
      expect(screen.queryByRole("button", { name: "Start from a terminal session" })).toBeNull();
      expect(list).not.toHaveBeenCalled();
      expect(history).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("wakes a suspended cloud-machine server Project when a host-person-paired browser opens its checkout thread, and never auto-wakes in read-only mode", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const remoteCheckout = {
      id: coordinator.checkoutId,
      repositoryId: coordinator.repositoryId,
      kind: "remote-root" as const,
      availability: "available" as const,
      head: { kind: "none" as const },
      observedAt: now,
    };
    const code = {
      ...clients.code,
      bootstrap: vi.fn(async () => ({
        ...(await clients.code.bootstrap()),
        checkouts: [remoteCheckout],
      })),
      thread: vi.fn(async () => ({
        thread: coordinator,
        checkout: remoteCheckout,
        lastSequence: 0,
      })),
    } as unknown as CheckoutThreadClient;
    let state: "suspended" | "running" = "suspended";
    let resolveWake: (() => void) | undefined;
    const cloudMachinesCommand = vi.fn(
      async () =>
        await new Promise<{ kind: "cloud-machines-updated"; view: { targets: []; machines: [] } }>(
          (resolve) => {
            resolveWake = () => {
              state = "running";
              resolve({ kind: "cloud-machines-updated", view: { targets: [], machines: [] } });
            };
          },
        ),
    );
    const serverProjects = {
      read: vi.fn(async () => ({
        projects: [
          {
            id: coordinator.projectId,
            serverId: "80000000-0000-4000-8000-000000000088" as never,
            name: "Boat Box",
            folder: "/home/user/repo",
            boundAt: now as never,
            cloudMachine: {
              machineId: "80000000-0000-4000-8000-000000000095" as never,
              targetId: "octant.boat/cloud-machine" as never,
              state,
              stateObservedAt: now as never,
            },
          },
        ],
      })),
      cloudMachinesCommand,
    } as unknown as NonNullable<RemoteProductClients["serverProjects"]>;
    const project = {
      ...unused<ProjectClient>("project"),
      bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
    } as unknown as ProjectClient;

    const projectTerminal = {
      execute: vi.fn(async () => ({ kind: "project-shells-running" as const, shells: [] })),
    } as unknown as ProjectTerminalClient;
    const projectBrowser = unused<ProjectBrowserClient>("projectBrowser");

    // Read-only paired view shows the suspended notice without sending a wake command.
    const readOnlyView = render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={{ ...clients, code, project, projectTerminal, projectBrowser, serverProjects }}
        connected
        initialThread={{ mode: "code", threadId: String(coordinator.id) }}
        mode="code"
        readOnly
      />,
    );
    expect(
      (
        await screen.findAllByText(
          "Boat Box is suspended. Resume it in Settings › Computers & devices.",
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(cloudMachinesCommand).not.toHaveBeenCalled();
    readOnlyView.unmount();

    // Writable host-person-paired browser wakes the suspended cloud machine once on open and clears once running.
    const personView = render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={{
          ...clients,
          code,
          project,
          projectTerminal,
          projectBrowser,
          serverProjects,
        }}
        connected
        initialThread={{ mode: "code", threadId: String(coordinator.id) }}
        mode="code"
      />,
    );
    await waitFor(() =>
      expect(cloudMachinesCommand).toHaveBeenCalledWith({
        kind: "wake-cloud-machine-for-project",
        projectId: coordinator.projectId,
      }),
    );
    expect(cloudMachinesCommand).toHaveBeenCalledTimes(1);
    expect((await screen.findAllByText("Waking Boat Box…")).length).toBeGreaterThan(0);

    resolveWake?.();

    await waitFor(() => expect(screen.queryByText("Waking Boat Box…")).toBeNull());
    personView.unmount();
  });

  it("reads expandable structured tool-call records for Full host-person folder threads and refuses reads when restricted or read-only", async () => {
    const user = userEvent.setup();
    const thread = hostCreatedThread();
    const requestId = "20000000-0000-4000-8000-000000000091";
    const transcript = {
      threadId: thread.id,
      turns: [
        {
          requestId,
          threadId: thread.id,
          projectId: thread.projectId,
          status: "completed",
          authority: {
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
            permissionMode: "ask-first",
          },
          transcript: [
            { role: "user", text: "Inspect the folder" },
            { role: "assistant", text: "Checked the files." },
          ],
          acceptedAt: now,
          updatedAt: now,
          settledAt: now,
          toolSteps: [
            {
              toolCallId: "call-1",
              toolName: "Bash",
              state: "completed",
              summary: "exit 0",
              updatedAt: now,
            },
          ],
          toolStepsTruncated: false,
          mutations: [],
          requests: [],
        },
      ],
      hasMoreBefore: false,
      lastSequence: 1,
    };
    const readToolCallRecords = vi.fn(async () => ({
      kind: "records" as const,
      records: [
        {
          toolCallId: "call-1",
          toolName: "Bash",
          input: { text: "ls -la", truncated: false },
          output: { text: "notes.md", truncated: true },
          recordedAt: now as never,
        },
      ],
    }));
    const base = folderThreadClients(
      {
        bootstrap: async () => decodeFolderThreadBootstrap({ threads: [thread] }),
        navigation: async () => ({ threads: [thread], runtime: [] }),
      },
      async () => ({ defaultLevel: "medium", threads: [] }),
    );
    const clients: RemoteProductClients = {
      ...base,
      canvas: {
        ...unused<RemoteProductClients["canvas"]>("canvas"),
        threadReferenceCards: async () => ({
          mode: "work",
          threadId: thread.id,
          projectId: thread.projectId,
          cards: [],
        }),
      },
      projectTerminal: {
        execute: async () =>
          decodeProjectTerminalResult({
            kind: "project-shells-running",
            projectId: thread.projectId,
            shells: [],
          }),
      },
      project: {
        ...unused<ProjectClient>("project"),
        bootstrap: async () => ({
          active: [
            {
              id: thread.projectId,
              type: "work",
              name: "Docs",
              lifecycle: "active",
              pinned: false,
              rank: "0/1",
              version: 1,
              createdAt: now,
              updatedAt: now,
              binding: { canonicalRoot: "/docs" },
              bindingRevisionId: "30000000-0000-4000-8000-000000000093",
              developerTools: {
                enabled: true,
                changedBy: {
                  kind: "local-user",
                  actorId: "30000000-0000-4000-8000-000000000099",
                },
                changedAt: now,
              },
              actions: [
                {
                  id: "30000000-0000-4000-8000-000000000092",
                  name: "Check docs",
                  command: "ls",
                  directory: ".",
                },
              ],
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      } as unknown as ProjectClient,
      folderTurn: {
        ...unused<FolderTurnClient>("folderTurn"),
        transcript: async () => transcript as never,
        window: async () => transcript as never,
        subscribe: async function* () {
          // settled transcript only
        },
      } as unknown as FolderTurnClient,
      workRequest: {
        ...unused<WorkRequestClient>("workRequest"),
        list: async () => ({ requests: [] }) as never,
      } as unknown as WorkRequestClient,
      toolCallRecords: { readToolCallRecords },
    };

    const full = render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={clients}
        connected
        initialThread={{ mode: "work", threadId: String(thread.id) }}
        mode="work"
      />,
    );
    expect(await screen.findByText("Checked the files.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check docs" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Bash, done" }));
    expect(await screen.findByText("ls -la")).toBeVisible();
    expect(screen.getByText("notes.md")).toBeVisible();
    expect(readToolCallRecords).toHaveBeenCalledWith({
      mode: "work",
      threadId: String(thread.id),
      turnId: requestId,
    });
    full.unmount();

    // Restricted and read-only sessions never read tool-call records and hide Project tools.
    for (const restrictedProps of [
      { actsAsHostPerson: false, readOnly: false },
      { actsAsHostPerson: true, readOnly: true },
    ]) {
      readToolCallRecords.mockClear();
      const view = render(
        <RemoteWorkspace
          actsAsHostPerson={restrictedProps.actsAsHostPerson}
          clients={clients}
          connected
          initialThread={{ mode: "work", threadId: String(thread.id) }}
          mode="work"
          readOnly={restrictedProps.readOnly}
        />,
      );
      expect(await screen.findByText("Checked the files.")).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Project tools" })).toBeNull();
      await user.click(await screen.findByRole("button", { name: "Bash, done" }));
      expect(screen.getByText("exit 0")).toBeVisible();
      expect(screen.queryByText("ls -la")).toBeNull();
      expect(readToolCallRecords).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("wires Project memory confirmation cards, one-use credential cards, and saved-command run approvals in a host-person paired checkout thread and hides them when restricted", async () => {
    const user = userEvent.setup();
    const { clients, coordinator } = coordinatorFixture();
    const proposalId = "70000000-0000-4000-8000-000000000501";
    const credentialId = "70000000-0000-4000-8000-000000000502";
    const commandRequestId = "70000000-0000-4000-8000-000000000503";
    const bindingId = "70000000-0000-4000-8000-000000000504";

    let memoryDecided = false;
    const memoryProposal = decodeProjectMemoryProposal({
      proposalId,
      projectId: coordinator.projectId,
      mode: "code",
      threadId: coordinator.id,
      change: {
        kind: "create",
        memoryKind: "decision",
        content: "Prefer Bun workspaces.",
      },
      expectedVersion: 1,
      requestedAt: now,
    });
    const listMemoryProposals = vi.fn(async () => (memoryDecided ? [] : [memoryProposal]));
    const decideMemoryProposal = vi.fn(async () => {
      memoryDecided = true;
      return { kind: "project-memory-proposal-declined" as const };
    });

    let credentialSettled = false;
    const credentialFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        credentialSettled = true;
        return Response.json({ status: "accepted" });
      }
      return Response.json({
        requests: [
          {
            id: credentialId,
            threadId: String(coordinator.id),
            label: "Linear API key",
            reason: "Verify Linear access",
            consumer: "Linear",
            destination: "https://api.linear.app",
            actionLabel: "Check access",
            state: credentialSettled ? ("used" as const) : ("pending" as const),
          },
        ],
      });
    });

    const commandView = decodeCommandCredentialResult({
      kind: "command-credential-view",
      bindings: [],
      requests: [
        {
          requestId: commandRequestId,
          binding: {
            kind: "command-credential-binding",
            bindingId,
            revision: 1,
            definition: {
              label: "Deploy check",
              projectId: coordinator.projectId,
              executable: "/usr/bin/client",
              args: ["status"],
              directory: "",
              accountId: "a".repeat(26),
              environment: [
                {
                  name: "API_TOKEN",
                  vaultId: "v".repeat(26),
                  itemId: "i".repeat(26),
                  fieldId: "credential",
                },
              ],
              timeoutMs: 1000,
            },
            executableDigest: "a".repeat(64),
            credentialExecutable: "/usr/local/bin/op",
            credentialExecutableDigest: "b".repeat(64),
            credentialVersion: "2.33.0",
          },
          threadId: coordinator.id,
          expiresAt: "2026-12-12T00:00:00.000Z",
          executionPolicy: "approval-gated",
          state: "pending",
        },
      ],
      receipts: [],
    });
    const commandReceipt = decodeCommandCredentialResult({
      kind: "command-credential-receipt",
      requestId: commandRequestId,
      status: "exited",
      effect: "completed",
      exitCode: 0,
      output: "",
      truncated: false,
    });
    const commandRead = vi.fn(async () => commandView);
    const commandExecute = vi.fn(async () => commandReceipt);

    const pairedProject: ProjectClient = {
      ...unused<ProjectClient>("project"),
      bootstrap: async () => ({
        active: [],
        archived: [],
        availability: [],
        memory: [],
      }),
      listMemoryProposals,
      decideMemoryProposal,
    };

    const pairedClients = {
      ...clients,
      project: pairedProject,
      credentialRequests: { baseUrl: "http://127.0.0.1", fetch: credentialFetch },
      commandCredentials: { read: commandRead, execute: commandExecute },
    };

    // Restricted device receives none of the host-person cards and never polls them.
    const restricted = render(
      <RemoteCheckoutSurface
        actsAsHostPerson={false}
        clients={pairedClients}
        connected
        extensionClient={undefined}
        followsContinuationLink={false}
        hostName="Studio"
        initialThreadId={coordinator.id}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
      />,
    );
    await screen.findByTestId("watching-thread-bar");
    expect(listMemoryProposals).not.toHaveBeenCalled();
    expect(credentialFetch).not.toHaveBeenCalled();
    expect(commandRead).not.toHaveBeenCalled();
    restricted.unmount();

    // Host-person Full paired browser renders and submits all three cards.
    render(
      <RemoteCheckoutSurface
        actsAsHostPerson
        clients={pairedClients}
        connected
        extensionClient={undefined}
        followsContinuationLink={false}
        hostName="Studio"
        initialThreadId={coordinator.id}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
      />,
    );

    const credentialForm = await screen.findByRole("form", { name: "Linear API key" });
    await user.type(within(credentialForm).getByLabelText("Linear API key"), "paired-secret");
    await user.click(within(credentialForm).getByRole("button", { name: "Check access" }));
    await waitFor(() =>
      expect(credentialFetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true),
    );

    await waitFor(() => expect(listMemoryProposals).toHaveBeenCalled());
    // PendingRequests shows one ask at a time: after submitting the credential card,
    // the Project memory confirmation card advances into view.
    expect(await screen.findByText("Prefer Bun workspaces.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save to memory" }));
    await waitFor(() =>
      expect(decideMemoryProposal).toHaveBeenCalledWith({
        proposalId,
        decision: "confirm",
      }),
    );

    await waitFor(() => expect(commandRead).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: /Thread details|Thread info|Info/i }));
    await user.click(screen.getByText(/Credential commands/i));
    const approveRun = await screen.findByRole("button", { name: "Approve one run" });
    await user.click(approveRun);
    await waitFor(() =>
      expect(commandExecute).toHaveBeenCalledWith({
        kind: "approve",
        requestId: commandRequestId,
      }),
    );
  });

  it("says in the thread's pill that a confirmed memory change was refused, with no window around it", async () => {
    const user = userEvent.setup();
    const { clients, coordinator } = coordinatorFixture();
    let decided = false;
    const memoryProposal = decodeProjectMemoryProposal({
      proposalId: "70000000-0000-4000-8000-000000000601",
      projectId: coordinator.projectId,
      mode: "code",
      threadId: coordinator.id,
      change: { kind: "create", memoryKind: "decision", content: "Prefer Bun workspaces." },
      expectedVersion: 1,
      requestedAt: now,
    });
    const project: ProjectClient = {
      ...unused<ProjectClient>("project"),
      bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
      listMemoryProposals: async () => (decided ? [] : [memoryProposal]),
      decideMemoryProposal: async () => {
        decided = true;
        return {
          kind: "project-memory-proposal-not-applied" as const,
          message: "The Project's memory changed since the agent read it.",
        };
      },
    };
    render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={{ ...clients, project }}
        connected
        initialThread={{ mode: "code", threadId: String(coordinator.id) }}
        mode="code"
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Save to memory" }));
    await waitFor(() =>
      expect(noticePill()).toHaveTextContent(
        "Couldn't change the Project's memory. The Project's memory changed since the agent read it.",
      ),
    );
    expect(screen.queryByRole("button", { name: "Save to memory" })).toBeNull();
  });

  describe("paired thread access and outside content", () => {
    function markedOutsideContent(threadId: string, version = 4): ThreadExternalContentState {
      return decodeThreadExternalContentState({
        threadId,
        externalContentIngested: true,
        version,
        ingestionCount: 2,
        sources: [
          {
            sourceLabel: "web-fetch",
            ingestionCount: 2,
            firstIngestedAt: "2026-10-12T10:00:00.000Z",
            lastIngestedAt: "2026-10-12T10:05:00.000Z",
          },
        ],
      });
    }

    function fakeOutsideContentClient(threadId: string, version = 4) {
      let current = markedOutsideContent(threadId, version);
      const readExternalContent = vi.fn(async () => current);
      const clearExternalContent = vi.fn(async (input: { readonly expectedVersion: number }) => {
        current = decodeThreadExternalContentState({
          threadId,
          externalContentIngested: false,
          version: input.expectedVersion + 1,
          ingestionCount: 0,
          sources: [],
        });
        return decodeThreadExternalContentClearOutcome({ kind: "cleared", state: current });
      });
      const hostPerson = {
        externalContentAvailable: true,
        readExternalContent,
        clearExternalContent,
        inspect: vi.fn(),
        execute: vi.fn(),
        readCompaction: vi.fn(),
      } as unknown as ContextClient;
      const restricted = {
        ...hostPerson,
        externalContentAvailable: false,
      } as unknown as ContextClient;
      return {
        externalContent: restricted,
        externalContentHostPerson: hostPerson,
        readExternalContent,
        clearExternalContent,
      };
    }

    it("shows the mark in a host-person-paired checkout thread, opens Review, and clears at the expected version", async () => {
      const { clients, coordinator } = coordinatorFixture();
      const taint = fakeOutsideContentClient(String(coordinator.id), 4);
      const user = userEvent.setup();

      render(
        <RemoteWorkspace
          actsAsHostPerson
          clients={{
            ...clients,
            externalContent: taint.externalContent,
            externalContentHostPerson: taint.externalContentHostPerson,
          }}
          connected
          mode="code"
        />,
      );

      await user.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
      const mark = await screen.findByRole("button", { name: "Outside content, review" });
      expect(mark).toHaveTextContent("Outside content");
      const row = await screen.findByRole("region", { name: "Outside content" });
      expect(row).toHaveTextContent("Outside content · read 2 times");
      expect(row).toHaveAttribute("data-effective", "true");
      expect(taint.readExternalContent).toHaveBeenCalledWith(
        { mode: "code", threadId: String(coordinator.id) },
        expect.any(AbortSignal),
      );

      await user.click(mark);
      const dialog = await screen.findByRole("dialog", { name: "Outside content in this thread" });
      expect(within(dialog).getByText("Web pages")).toBeVisible();
      expect(within(dialog).getByRole("button", { name: "Keep asking" })).toBeEnabled();
      await user.click(within(dialog).getByRole("button", { name: "Clear mark" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(taint.clearExternalContent).toHaveBeenCalledWith({
        mode: "code",
        threadId: String(coordinator.id),
        expectedVersion: 4,
      });
      expect(screen.queryByRole("button", { name: "Outside content, review" })).toBeNull();
      expect(screen.queryByRole("region", { name: "Outside content" })).toBeNull();
    });

    it("keeps the outside-content row reachable to review and clear in a Full access paired checkout thread", async () => {
      const { clients, coordinator } = coordinatorFixture();
      const fullAccessThread = decodeThreadWithCheckout({
        ...coordinator,
        executionPolicy: "full-access",
      });
      const code = {
        ...clients.code,
        bootstrap: vi.fn(async () => ({
          ...(await clients.code.bootstrap()),
          threads: [fullAccessThread],
        })),
        navigation: vi.fn(async () => ({ threads: [fullAccessThread], activity: [], runtime: [] })),
        thread: vi.fn(async () => ({
          ...(await clients.code.thread(coordinator.id)),
          thread: fullAccessThread,
        })),
      } as unknown as CheckoutThreadClient;
      const taint = fakeOutsideContentClient(String(fullAccessThread.id), 6);
      const user = userEvent.setup();

      render(
        <RemoteWorkspace
          actsAsHostPerson
          clients={{
            ...clients,
            code,
            externalContent: taint.externalContent,
            externalContentHostPerson: taint.externalContentHostPerson,
          }}
          connected
          mode="code"
        />,
      );

      await user.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
      const row = await screen.findByRole("region", { name: "Outside content" });
      await waitFor(() => expect(row).toHaveAttribute("data-effective", "false"));
      expect(screen.queryByRole("button", { name: "Outside content, review" })).toBeNull();

      await user.click(within(row).getByRole("button", { name: "Review" }));
      const dialog = await screen.findByRole("dialog", { name: "Outside content in this thread" });
      expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeEnabled();
      expect(within(dialog).queryByRole("button", { name: "Keep asking" })).toBeNull();
      await user.click(within(dialog).getByRole("button", { name: "Clear mark" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(taint.clearExternalContent).toHaveBeenCalledWith({
        mode: "code",
        threadId: String(fullAccessThread.id),
        expectedVersion: 6,
      });
      expect(screen.queryByRole("region", { name: "Outside content" })).toBeNull();
    });

    function pairedChatView(id: string, title: string) {
      return decodeFolderlessThreadView({
        thread: {
          id,
          title,
          lifecycle: "active",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "Be calm.",
          version: 1,
          createdAt: now,
          updatedAt: now,
        },
        turns: [],
        lastSequence: 0,
        contents: [],
        attachments: [],
        citations: [],
        workListVersion: 0,
        followUpVersion: 0,
        workItems: [],
      });
    }

    function pairedFolderlessThreadClients(
      threads: ReadonlyArray<ThreadWithoutFolder>,
      thread: FolderlessThreadClient["thread"],
    ): RemoteProductClients {
      const baseClients = folderThreadClients({
        bootstrap: async () => decodeFolderThreadBootstrap({ threads: [] }),
        navigation: async () => ({ threads: [], runtime: [] }),
      });
      return {
        ...baseClients,
        shareSnapshot: vi.fn(),
        project: {
          ...baseClients.project,
          bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
        },
        canvas: {
          ...baseClients.canvas,
          threadReferenceCards: async () => ({ cards: [] }) as never,
        },
        chat: {
          ...baseClients.chat,
          bootstrap: async () => ({ ...(await baseClients.chat.bootstrap()), threads }),
          thread,
          async *subscribe(_id, _cursor, signal) {
            await new Promise<void>((resolve) =>
              signal.addEventListener("abort", () => resolve(), { once: true }),
            );
          },
        },
      };
    }

    const folderlessView = pairedChatView("22000000-0000-4000-8000-000000000001", "Paired chat");
    const olderView = pairedChatView("22000000-0000-4000-8000-000000000002", "Private chat");
    const restrictedView = decodeFolderlessThreadView({
      ...olderView,
      thread: { ...olderView.thread, toolsOff: true, restartContinuationOff: true },
    });

    it("waits for the matching Chat view before offering sharing on an older list", async () => {
      const user = userEvent.setup();
      const pending = Promise.withResolvers<typeof restrictedView>();
      const clients = pairedFolderlessThreadClients(
        [folderlessView.thread, olderView.thread],
        async (id) => (id === folderlessView.thread.id ? folderlessView : pending.promise),
      );
      render(<RemoteWorkspace actsAsHostPerson clients={clients} connected mode="chat" />);

      await user.click(await screen.findByRole("button", { name: "Paired chat" }));
      expect(await screen.findByRole("button", { name: "Share as link" })).toBeEnabled();
      await user.click(screen.getByRole("button", { name: "Private chat" }));
      expect(screen.queryByRole("button", { name: "Share as link" })).toBeNull();
      await act(async () => pending.resolve(restrictedView));
      expect(await screen.findByText(/^Tools off · .+ · Read only$/)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Share as link" })).toBeNull();

      await user.click(screen.getByRole("button", { name: "Paired chat" }));
      expect(await screen.findByRole("button", { name: "Share as link" })).toBeEnabled();
    });

    it("keeps Tools off titles hidden across thread switches after access narrows", async () => {
      const user = userEvent.setup();
      const clients = pairedFolderlessThreadClients(
        [folderlessView.thread, olderView.thread],
        async (id) => (id === folderlessView.thread.id ? folderlessView : restrictedView),
      );
      const { rerender } = render(
        <RemoteWorkspace actsAsHostPerson clients={clients} connected mode="chat" />,
      );
      await user.click(await screen.findByRole("button", { name: "Private chat" }));
      expect(await screen.findByText(/^Tools off · .+ · Read only$/)).toBeVisible();

      rerender(
        <RemoteWorkspace actsAsHostPerson clients={clients} connected mode="chat" readOnly />,
      );
      expect(screen.getByText("This conversation is unavailable")).toBeVisible();
      expect(screen.queryByText("Private chat")).toBeNull();

      rerender(<RemoteWorkspace clients={clients} connected mode="chat" />);
      expect(screen.getByText("This conversation is unavailable")).toBeVisible();
      expect(screen.queryByText("Private chat")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Paired chat" }));
      expect(await screen.findByRole("heading", { name: "Paired chat" })).toBeInTheDocument();
      expect(screen.queryByText("Private chat")).toBeNull();
    });

    it("keeps a listed Tools off chat unshareable when its view omits the flag", async () => {
      const clients = pairedFolderlessThreadClients([restrictedView.thread], async () => olderView);
      render(<RemoteWorkspace actsAsHostPerson clients={clients} connected mode="chat" />);
      await userEvent.click(await screen.findByRole("button", { name: "Private chat" }));
      expect(await screen.findByRole("heading", { name: "Private chat" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Share as link" })).toBeNull();
    });

    it("shows and clears the outside-content mark in host-person-paired text and folder threads", async () => {
      const user = userEvent.setup();
      const folderlessThreadId = folderlessView.thread.id;
      const chatTaint = fakeOutsideContentClient(folderlessThreadId, 2);
      const folderlessThreadClients: RemoteProductClients = {
        ...pairedFolderlessThreadClients([folderlessView.thread], async () => folderlessView),
        externalContent: chatTaint.externalContent,
        externalContentHostPerson: chatTaint.externalContentHostPerson,
      };

      const { unmount } = render(
        <RemoteWorkspace
          actsAsHostPerson
          clients={folderlessThreadClients}
          connected
          mode="chat"
        />,
      );
      await user.click(await screen.findByRole("button", { name: "Paired chat" }));
      const chatMark = await screen.findByRole("button", { name: "Outside content, review" });
      await user.click(chatMark);
      const chatDialog = await screen.findByRole("dialog", {
        name: "Outside content in this thread",
      });
      await user.click(within(chatDialog).getByRole("button", { name: "Clear mark" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(chatTaint.clearExternalContent).toHaveBeenCalledWith({
        mode: "chat",
        threadId: folderlessThreadId,
        expectedVersion: 2,
      });
      unmount();

      const folderThread = hostCreatedThread();
      const workTaint = fakeOutsideContentClient(String(folderThread.id), 3);
      const folderThreadBootstrap = decodeFolderThreadBootstrap({ threads: [folderThread] });
      const workTestClients: RemoteProductClients = {
        ...folderThreadClients({
          bootstrap: async () => folderThreadBootstrap,
          navigation: async () => ({ threads: [folderThread], runtime: [] }),
        }),
        project: {
          ...unused<ProjectClient>("project"),
          bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
        } as unknown as ProjectClient,
        canvas: {
          ...unused<RemoteProductClients["canvas"]>("canvas"),
          threadReferenceCards: async () => ({ cards: [] }) as never,
        },
        folderThread: {
          ...unused<FolderThreadClient>("folderThread"),
          bootstrap: vi.fn(async () => folderThreadBootstrap),
          navigation: vi.fn(async () => ({ threads: [folderThread], runtime: [] })),
        } as unknown as FolderThreadClient,
        folderTurn: {
          ...unused<FolderTurnClient>("folderTurn"),
          transcript: vi.fn(async () =>
            decodeFolderThreadTranscript({ threadId: folderThread.id, turns: [] }),
          ),
          transcriptWindow: vi.fn(async () =>
            decodeFolderThreadTranscriptWindow({
              version: 1,
              threadId: folderThread.id,
              turns: [],
              liveCursor: 0,
              hasEarlier: false,
              hasLater: false,
            }),
          ),
          subscribe: vi.fn(async function* (_id: unknown, _cursor: unknown, signal: AbortSignal) {
            await new Promise<void>((resolve) =>
              signal.addEventListener("abort", () => resolve(), { once: true }),
            );
            yield* [];
          }),
        } as unknown as FolderTurnClient,
        workMutation: {
          ...unused<WorkMutationClient>("workMutation"),
          list: vi.fn(async () => ({ items: [] })),
        } as unknown as WorkMutationClient,
        workRequest: {
          ...unused<WorkRequestClient>("workRequest"),
          list: vi.fn(async () => ({
            requests: [],
            pendingApprovals: [],
            pendingQuestions: [],
          })),
        } as unknown as WorkRequestClient,
        externalContent: workTaint.externalContent,
        externalContentHostPerson: workTaint.externalContentHostPerson,
      };

      render(<RemoteWorkspace actsAsHostPerson clients={workTestClients} connected mode="work" />);
      await user.click(await screen.findByRole("button", { name: "Host brief" }));
      const workMark = await screen.findByRole("button", { name: "Outside content, review" });
      await user.click(workMark);
      const workDialog = await screen.findByRole("dialog", {
        name: "Outside content in this thread",
      });
      await user.click(within(workDialog).getByRole("button", { name: "Clear mark" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(workTaint.clearExternalContent).toHaveBeenCalledWith({
        mode: "work",
        threadId: String(folderThread.id),
        expectedVersion: 3,
      });
    });

    it("neither fetches nor renders the outside-content mark or clear action for restricted, non-host-person, or read-only sessions", async () => {
      const { clients, coordinator } = coordinatorFixture();
      const user = userEvent.setup();
      const cases = [
        { label: "non-host-person", actsAsHostPerson: false, readOnly: false },
        { label: "read-only", actsAsHostPerson: false, readOnly: true },
        { label: "read-only-with-person-flag", actsAsHostPerson: true, readOnly: true },
      ] as const;

      for (const scenario of cases) {
        const taint = fakeOutsideContentClient(String(coordinator.id), 4);
        const { unmount } = render(
          <RemoteWorkspace
            actsAsHostPerson={scenario.actsAsHostPerson}
            clients={{
              ...clients,
              project: {
                ...unused<ProjectClient>("project"),
                bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
              } as unknown as ProjectClient,
              // Even if a caller passed an enabled client directly, non-host-person
              // and read-only sessions must never query or render it.
              externalContent: taint.externalContentHostPerson,
              externalContentHostPerson: taint.externalContentHostPerson,
            }}
            connected
            mode="code"
            readOnly={scenario.readOnly}
          />,
        );

        await user.click(await screen.findByRole("button", { name: "Backlog coordinator" }));
        await screen.findByRole("region", { name: "Thread conversation" });
        await act(async () => {
          await Promise.resolve();
        });
        expect(taint.readExternalContent).not.toHaveBeenCalled();
        expect(taint.clearExternalContent).not.toHaveBeenCalled();
        expect(screen.queryByRole("button", { name: "Outside content, review" })).toBeNull();
        expect(screen.queryByRole("region", { name: "Outside content" })).toBeNull();
        unmount();
      }
    });
  });

  it("offers Terminal with Browser grant switch in a Full person-paired checkout thread and hides it when restricted or read-only", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const operations: Array<Record<string, unknown>> = [];
    const executeOperation = vi.fn(
      async (command: {
        readonly kind: string;
        readonly operationId: string;
        readonly terminalId?: string;
        readonly browserGrant?: "on";
      }) => {
        operations.push(command);
        if (command.kind === "attach-terminal") {
          return {
            kind: "terminal-state",
            operationId: command.operationId,
            terminalId: command.terminalId,
            state: "running",
            browserGrant: {
              status: "granted",
              grantId: "77000000-0000-4000-8000-000000000001",
              threadId: coordinator.id,
              terminalId: command.terminalId,
              issuedAt: now,
            },
          };
        }
        if (command.kind === "revoke-terminal-browser-grant") {
          return {
            kind: "terminal-state",
            operationId: command.operationId,
            terminalId: command.terminalId,
            state: "running",
            browserGrant: {
              status: "revoked",
              grantId: "77000000-0000-4000-8000-000000000001",
              reason: "switched-off",
            },
          };
        }
        return {
          kind: "terminal-state",
          operationId: command.operationId,
          terminalId: command.terminalId,
          state: "running",
        };
      },
    );
    const terminalClients = {
      ...clients,
      code: {
        ...clients.code,
        executeOperation,
        operationContent: vi.fn(async () => new Uint8Array()),
        subscribeOperation: vi.fn(async function* (
          _t: unknown,
          _o: unknown,
          _c: unknown,
          signal?: AbortSignal,
        ) {
          await new Promise<void>((resolve) =>
            signal?.addEventListener("abort", () => resolve(), { once: true }),
          );
          yield* [];
        }),
        watchTerminal: undefined,
      } as unknown as CheckoutThreadClient,
    };

    const user = userEvent.setup();
    const { unmount } = render(
      <RemoteCheckoutSurface
        actsAsHostPerson
        clients={terminalClients}
        connected
        extensionClient={undefined}
        followsContinuationLink={false}
        initialThreadId={coordinator.id}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
      />,
    );

    const terminalButton = await screen.findByRole("button", { name: "Terminal" });
    await user.click(terminalButton);
    expect(await screen.findByText("Browser on")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Switch off" }));
    await waitFor(() =>
      expect(operations).toContainEqual(
        expect.objectContaining({ kind: "revoke-terminal-browser-grant" }),
      ),
    );
    unmount();

    // Restricted / unproved and Read-only sessions never see the Terminal tool.
    for (const props of [
      { actsAsHostPerson: false, readOnly: false },
      { actsAsHostPerson: true, readOnly: true },
    ]) {
      const restrictedRender = render(
        <RemoteCheckoutSurface
          actsAsHostPerson={props.actsAsHostPerson}
          clients={{
            ...terminalClients,
            project: {
              ...unused<ProjectClient>("project"),
              bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
            } as unknown as ProjectClient,
          }}
          connected
          extensionClient={undefined}
          followsContinuationLink={false}
          initialThreadId={coordinator.id}
          onNavigate={() => undefined}
          onOpenCanvas={() => undefined}
          providerGroups={[]}
          readOnly={props.readOnly}
        />,
      );
      await waitFor(() => expect(screen.queryByRole("button", { name: "Review" })).toBeVisible());
      expect(screen.queryByRole("button", { name: "Terminal" })).toBeNull();
      restrictedRender.unmount();
    }
  });

  it("reattaches to the Browser-granted replacement terminal when closing and reopening the Terminal tool", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const terminals = new Map<
      string,
      { readonly state: "running" | "stopped"; readonly browserGranted: boolean }
    >([[String(coordinator.id), { state: "running", browserGranted: false }]]);
    const attachIds: Array<string> = [];
    const executeOperation = vi.fn(
      async (command: {
        readonly kind: string;
        readonly operationId: string;
        readonly terminalId?: string;
        readonly browserGrant?: string;
      }) => {
        const id = command.terminalId ?? String(coordinator.id);
        if (command.kind === "stop-terminal") {
          terminals.set(id, { state: "stopped", browserGranted: false });
          return {
            kind: "terminal-state",
            operationId: command.operationId,
            terminalId: id,
            state: "stopped",
          };
        }
        if (command.kind === "start-terminal") {
          const granted = command.browserGrant === "on";
          terminals.set(id, { state: "running", browserGranted: granted });
          return {
            kind: "terminal-state",
            operationId: command.operationId,
            terminalId: id,
            state: "running",
            ...(granted
              ? {
                  browserGrant: {
                    status: "granted",
                    terminalId: id,
                    grantedAt: now,
                  },
                }
              : {}),
          };
        }
        if (command.kind === "attach-terminal") {
          attachIds.push(id);
          const entry = terminals.get(id) ?? { state: "stopped", browserGranted: false };
          return {
            kind: "terminal-state",
            operationId: command.operationId,
            terminalId: id,
            state: entry.state,
            ...(entry.browserGranted
              ? {
                  browserGrant: {
                    status: "granted",
                    terminalId: id,
                    grantedAt: now,
                  },
                }
              : {}),
          };
        }
        return {
          kind: "terminal-state",
          operationId: command.operationId,
          terminalId: id,
          state: "running",
        };
      },
    );
    const terminalClients = {
      ...clients,
      code: {
        ...clients.code,
        executeOperation,
        operationContent: vi.fn(async () => new Uint8Array()),
        subscribeOperation: vi.fn(async function* (
          _t: unknown,
          _o: unknown,
          _c: unknown,
          signal?: AbortSignal,
        ) {
          await new Promise<void>((resolve) =>
            signal?.addEventListener("abort", () => resolve(), { once: true }),
          );
          yield* [];
        }),
        watchTerminal: undefined,
      } as unknown as CheckoutThreadClient,
    };

    const user = userEvent.setup();
    render(
      <RemoteCheckoutSurface
        actsAsHostPerson
        clients={terminalClients}
        connected
        extensionClient={undefined}
        followsContinuationLink={false}
        initialThreadId={coordinator.id}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
      />,
    );

    // Open Terminal -> switch Browser grant ON (creates replacement terminal ID).
    await user.click(await screen.findByRole("button", { name: "Terminal" }));
    await user.click(await screen.findByRole("button", { name: "More terminal actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Let this terminal use the Browser…" }),
    );
    await user.click(await screen.findByRole("button", { name: "Restart with the Browser" }));
    expect(await screen.findByText("Browser on")).toBeVisible();
    const grantedId = [...terminals.entries()].find(([, entry]) => entry.browserGranted)?.[0];
    expect(grantedId).toBeDefined();
    expect(grantedId).not.toBe(String(coordinator.id));

    // Close and reopen the Terminal tool: it reattaches to the granted replacement shell.
    await user.click(screen.getByRole("button", { name: "Close Terminal" }));
    await user.click(screen.getByRole("button", { name: "Terminal" }));
    expect(await screen.findByText("Browser on")).toBeVisible();
    expect(screen.getByRole("button", { name: "Switch off" })).toBeVisible();
    expect(attachIds.at(-1)).toBe(grantedId);
  });

  it("shows Browser downloads view and direct switch in paired Browser for Full host-person and hides them when restricted", async () => {
    const { clients, coordinator } = coordinatorFixture();
    let shellSettings = defaultShellSettings();
    let shellVersion = 1;
    const remoteFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === "/api/shell/settings" && (init?.method ?? "GET") === "GET") {
        return Response.json({ settings: shellSettings, version: shellVersion });
      }
      if (path === "/api/shell/settings" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          readonly settings: typeof shellSettings;
        };
        shellSettings = body.settings;
        shellVersion += 1;
        return Response.json({ settings: shellSettings, version: shellVersion });
      }
      return Response.json({});
    });
    const browserAutomation = {
      resolve: vi.fn(async () => ({ threadId: coordinator.id, authority: {} })),
      inspectThread: vi.fn(async () => ({
        status: "idle",
        threadId: coordinator.id,
        evidence: [],
      })),
      inspect: vi.fn(async () => ({ status: "idle", threadId: coordinator.id, evidence: [] })),
      create: vi.fn(async () => ({ status: "idle", threadId: coordinator.id, evidence: [] })),
      releaseThread: vi.fn(async () => ({
        status: "idle",
        threadId: coordinator.id,
        evidence: [],
      })),
      act: vi.fn(async () => ({ status: "idle", threadId: coordinator.id, evidence: [] })),
      cancel: vi.fn(async () => ({ status: "idle", threadId: coordinator.id, evidence: [] })),
      stop: vi.fn(async () => ({ status: "idle", threadId: coordinator.id, evidence: [] })),
      listApprovals: vi.fn(async () => ({ approvals: [] })),
      listCaptures: vi.fn(async () => ({ captures: [] })),
      listSteps: vi.fn(async () => ({ steps: [] })),
      listDownloads: vi.fn(async () => ({
        downloads: [
          {
            kind: "saved" as const,
            threadId: coordinator.id,
            origin: "https://example.com",
            path: "downloads/report.pdf",
            sizeBytes: 2048,
            mediaType: "application/pdf",
            sha256: "a".repeat(64),
            savedAt: now,
          },
        ],
      })),
    };
    const user = userEvent.setup();
    const { unmount } = render(
      <RemoteCheckoutSurface
        actsAsHostPerson
        clients={{ ...clients, browserAutomation: browserAutomation as never }}
        connected
        extensionClient={undefined}
        followsContinuationLink={false}
        initialThreadId={coordinator.id}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
        worktreePort={{
          baseUrl: "http://127.0.0.1",
          fetch: remoteFetch as never,
          windowCapability: "",
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Browser" }));
    const toggle = await screen.findByRole("switch", { name: "Let agents download files" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.click(toggle);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));

    const downloadsButton = await screen.findByRole("button", { name: "Downloads (1)" });
    await user.click(downloadsButton);
    expect(await screen.findByText("downloads/report.pdf")).toBeVisible();
    expect(screen.getByText(/Saved · 2\.0 KB · application\/pdf/)).toBeVisible();
    unmount();

    render(
      <RemoteCheckoutSurface
        actsAsHostPerson={false}
        clients={{
          ...clients,
          browserAutomation: browserAutomation as never,
          project: {
            ...unused<ProjectClient>("project"),
            bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
          } as unknown as ProjectClient,
        }}
        connected
        extensionClient={undefined}
        followsContinuationLink={false}
        initialThreadId={coordinator.id}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
      />,
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Review" })).toBeVisible());
    expect(screen.queryByRole("button", { name: "Browser" })).toBeNull();
  });

  it("shows Playbooks on a coordinator thread for a paired host-person session and hides it when restricted", async () => {
    const { clients, coordinator } = coordinatorFixture();
    const read = vi.fn(async () => ({
      coordinatorThreadId: String(coordinator.id),
      projectId: String(coordinator.projectId),
      runs: [],
      playbooks: [],
      settingsOpen: false,
    }));
    const playbooks = { read, execute: vi.fn(async () => ({ kind: "ok" as const })) };
    const user = userEvent.setup();
    const { unmount } = render(
      <RemoteCheckoutSurface
        actsAsHostPerson
        clients={{ ...clients, playbooks: playbooks as never }}
        connected
        extensionClient={undefined}
        followsContinuationLink={false}
        initialThreadId={coordinator.id}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
      />,
    );

    const playbooksButton = await screen.findByRole("button", { name: "Playbooks" });
    await user.click(playbooksButton);
    await waitFor(() =>
      expect(read).toHaveBeenCalledWith(String(coordinator.id), expect.any(AbortSignal)),
    );
    unmount();

    render(
      <RemoteCheckoutSurface
        actsAsHostPerson={false}
        clients={{ ...clients, playbooks: playbooks as never }}
        connected
        extensionClient={undefined}
        followsContinuationLink={false}
        initialThreadId={coordinator.id}
        onNavigate={() => undefined}
        onOpenCanvas={() => undefined}
        providerGroups={[]}
      />,
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Review" })).toBeVisible());
    expect(screen.queryByRole("button", { name: "Playbooks" })).toBeNull();
  });

  it("shows memory Project Ask again only for a Full host-person paired browser", async () => {
    const memoryProject = decodeProjectSummary({
      id: "80000000-0000-4000-8000-000000000077",
      type: "chat",
      name: "Chat Space",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
      imageGenerationChoice: {
        profileInstanceId: "a3000000-0000-4000-8000-000000000001",
        modelId: "gpt-image-2",
      },
    });
    const folderlessThreadClients = {
      ...folderThreadClients({
        bootstrap: async () => decodeFolderThreadBootstrap({ threads: [] }),
        navigation: async () => ({ threads: [], runtime: [] }),
      }),
      project: {
        ...unused<ProjectClient>("project"),
        bootstrap: async () => ({
          active: [memoryProject],
          archived: [],
          availability: [],
          memory: [],
        }),
        executeProject: vi.fn(),
      } as unknown as ProjectClient,
    };

    const full = render(
      <RemoteWorkspace actsAsHostPerson clients={folderlessThreadClients} connected mode="chat" />,
    );
    expect(await screen.findByRole("button", { name: "Ask again" })).toBeVisible();
    full.unmount();

    render(
      <RemoteWorkspace
        actsAsHostPerson={false}
        clients={folderlessThreadClients}
        connected
        mode="chat"
      />,
    );
    await waitFor(() => expect(screen.getByText("No threads yet")).toBeVisible());
    expect(screen.queryByRole("button", { name: "Ask again" })).toBeNull();
  });

  it("offers Claude artifacts on a folder thread only for a Full host-person paired browser", async () => {
    const claudeId = "10000000-0000-4000-8000-000000000055";
    const claudeInstance = decodeProviderInstance({
      id: claudeId,
      driverKind: "claude",
      displayName: "Claude personal",
      enabled: true,
      environmentPolicy: "inherit-host",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/usr/local/bin/claude",
        authentication: "subscription",
        artifactDelivery: true,
      },
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const claudeObserved = decodeProviderObservedState({
      instanceId: claudeId,
      readiness: "ready",
      processState: "running",
      observedAt: now,
      capabilities: {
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
        nativeChildAgents: "unsupported",
        harnessAutoReview: "supported",
        nativeAttachments: "supported",
        nativeWebResearch: "unsupported",
        appManagedTools: "supported",
        citations: "unsupported",
        nativeArtifacts: { chat: "unsupported", work: "supported", code: "supported" },
      },
      models: [
        {
          id: "claude-sonnet-4-6",
          displayName: "Claude Sonnet 4.6",
          reasoning: "supported",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
    });
    const thread = decodeThreadWithFolderGrant({
      id: "20000000-0000-4000-8000-000000000055",
      projectId: "30000000-0000-4000-8000-000000000055",
      title: "Artifact brief",
      lifecycle: "active",
      providerInstanceId: claudeId,
      modelId: "claude-sonnet-4-6",
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const workFixtureClients = {
      ...folderThreadClients({
        bootstrap: async () => decodeFolderThreadBootstrap({ threads: [thread] }),
        navigation: async () => ({ threads: [thread], runtime: [] }),
      }),
      canvas: {
        inventory: vi.fn(async () => ({ items: [] })),
        get: vi.fn(),
        history: vi.fn(),
        threadReferenceCards: vi.fn(async () => ({ cards: [] })),
      } as unknown as RemoteProductClients["canvas"],
      project: {
        ...unused<ProjectClient>("project"),
        bootstrap: async () => ({ active: [], archived: [], availability: [], memory: [] }),
      } as unknown as ProjectClient,
      provider: {
        bootstrap: async () => ({
          instances: [claudeInstance],
          defaults: { permissionPersistence: "current-session", version: 1 as never },
          observedStates: [claudeObserved],
        }),
        execute: vi.fn(),
        probe: vi.fn(),
      } as unknown as ProviderClient,
      folderThread: {
        ...unused<FolderThreadClient>("folderThread"),
        bootstrap: async () => decodeFolderThreadBootstrap({ threads: [thread] }),
        navigation: async () => ({ threads: [thread], runtime: [] }),
        read: async () => ({ thread, lastSequence: 0 }),
        readFollowUp: async () => ({ threadId: thread.id, followUpVersion: 0 }),
        execute: vi.fn(),
      } as unknown as FolderThreadClient,
      folderTurn: {
        ...unused<FolderTurnClient>("folderTurn"),
        transcript: async () => ({
          threadId: thread.id,
          turns: [],
          hasMore: false,
          liveCursor: 0,
        }),
        subscribe: async function* (_id: unknown, _cursor: unknown, signal?: AbortSignal) {
          await new Promise<void>((resolve) =>
            signal?.addEventListener("abort", () => resolve(), { once: true }),
          );
          yield* [];
        },
        readActive: async () => ({ turn: undefined }),
      } as unknown as FolderTurnClient,
      workMutation: {
        ...unused<WorkMutationClient>("workMutation"),
        list: async () => ({ mutations: [] }),
      } as unknown as WorkMutationClient,
      workRequest: {
        ...unused<WorkRequestClient>("workRequest"),
        list: async () => ({ requests: [] }),
      } as unknown as WorkRequestClient,
    };

    const user = userEvent.setup();
    const full = render(
      <RemoteWorkspace
        actsAsHostPerson
        clients={workFixtureClients}
        connected
        initialThread={{ mode: "work", threadId: String(thread.id) }}
        mode="work"
      />,
    );
    await screen.findByRole("button", { name: "Provider and model" });
    await user.click(screen.getByRole("button", { name: "Add attachment or thread action" }));
    expect(
      await screen.findByRole("menuitem", {
        name: "Use Claude artifacts instead of Octant artifacts",
      }),
    ).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Mark done" })).toBeNull();
    full.unmount();

    render(
      <RemoteWorkspace
        actsAsHostPerson={false}
        clients={workFixtureClients}
        connected
        initialThread={{ mode: "work", threadId: String(thread.id) }}
        mode="work"
      />,
    );
    await screen.findByRole("button", { name: "Provider and model" });
    await user.click(screen.getByRole("button", { name: "Add attachment or thread action" }));
    expect(await screen.findByRole("menuitem", { name: "Thread info" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Mark done" })).toBeNull();
    expect(
      screen.queryByRole("menuitem", { name: "Use Claude artifacts instead of Octant artifacts" }),
    ).toBeNull();
  });
});
