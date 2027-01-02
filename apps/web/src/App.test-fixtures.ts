import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  decodeProjectId,
  decodeWorkspaceOperation,
  decodeWindowId,
  decodeWorkspaceLayoutNode,
  type ShellBootstrap,
  type ShellCommand,
  type CheckoutEnvironmentObservation,
  type ProjectBootstrap,
  type ProjectCommand,
  type ProjectCommandResult,
  type ProjectId,
  type ProviderInstance,
  type ProviderModel,
  type ProviderObservedState,
  type UtcTimestamp,
  type WorkspaceLayoutNode,
} from "@octant/contracts";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import {
  FolderlessThreadClientFailure,
  type FolderlessThreadClient,
} from "@octant/client-runtime/folderless-thread-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ContextClient } from "@octant/client-runtime/context-client";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import {
  applyWorkspaceOperation,
  buildSurfaceCatalog,
  defaultEnvironmentPresentationState,
  defaultShellSettings,
  defaultWindowWorkspace,
  reconcileWorkspaceWithSettings,
} from "@octant/domain/shell-policy";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { compactionStateFixture, contextFixture } from "./context/contextFixtures";
import { type SplitWorkspaceProps } from "./shell/SplitWorkspace";
import type { WorkspaceSurfaceDragHandle } from "./shell/useWorkspaceTabDrag";
import {
  decodeFolderlessThreadBootstrap,
  decodeFolderlessThreadNavigation,
  decodeFolderlessThreadCommandResult,
  decodeThreadWithoutFolder,
  decodeFolderlessThreadView,
  type ThreadWithoutFolder,
} from "@octant/contracts/folderless-threads";
import {
  decodeCheckoutThreadActivity,
  decodeCodeProjectReport,
  decodeThreadWithCheckout,
} from "@octant/contracts/checkout-threads";

/**
 * Shell settings for a host that has already resolved first run. These suites
 * exercise the workspace, and the first-run surface is a modal that correctly
 * hides the workspace from assistive technology while it is open.
 */
export function settingsPastFirstRun(): ReturnType<typeof defaultShellSettings> {
  // The App suite reaches destinations through the sidebar's own rows. The
  // default rail beside the sidebar moves them there, which ShellSidebar's
  // own tests cover; these keep the rail to a hidden sidebar.
  return {
    ...defaultShellSettings(),
    firstRunOnboarding: "completed" as const,
    sidebarCollapsedPresentation: "rail" as const,
  };
}

export async function openMoreDestination(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name: "More destinations" }));
  await user.click(await screen.findByRole("menuitem", { name }));
}

export const windowId = decodeWindowId("00000000-0000-4000-8000-000000000601");
export const projectWindowCapability = "C".repeat(43);
export const bindingReceipt = `${"R".repeat(42)}A`;
export const projectId = decodeProjectId("00000000-0000-4000-8000-000000000801");
export const otherProjectId = decodeProjectId("00000000-0000-4000-8000-000000000802");
export const oldFolderlessThreadId = decodeThreadId("00000000-0000-4000-8000-000000000803");
export const createdFolderlessThreadId = decodeThreadId("00000000-0000-4000-8000-000000000804");
export const archivedFolderlessThreadId = decodeThreadId("00000000-0000-4000-8000-000000000805");
export const checkoutThreadId = decodeThreadId("00000000-0000-4000-8000-000000000805");
export const folderProjectId = decodeProjectId("00000000-0000-4000-8000-000000000806");
export const folderThreadId = decodeThreadId("00000000-0000-4000-8000-000000000807");
export const styles = [
  readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8").replace(
    '@import "./styles/shell.css";',
    "",
  ),
  readFileSync(resolve(process.cwd(), "src/styles/shell.css"), "utf8"),
  readFileSync(resolve(process.cwd(), "src/styles/dock.css"), "utf8"),
].join("\n");

export const readyEnvironment: Extract<CheckoutEnvironmentObservation, { status: "ready" }> = {
  status: "ready",
  projectId,
  projectName: "Octant",
  observedAt: "2026-07-16T09:00:00.000Z" as CheckoutEnvironmentObservation["observedAt"],
  repositoryRoot: "/Users/example/Dev/Repos/octant",
  worktreeRoot: "/Users/example/Dev/Repos/octant/.agent-worktrees/issue-52-distilled-shell",
  branch: { kind: "named", name: "feature/issue-52-distilled-shell" },
  changes: "dirty",
};

export function credentialHostOperations() {
  return {
    clearProviderCredential: vi.fn(),
    providerCredentialStatus: vi.fn(async () => "missing" as const),
    setProviderCredential: vi.fn(),
    addProviderApiKey: vi.fn(),
    listProviderApiKeys: vi.fn(async () => []),
    renameProviderApiKey: vi.fn(),
    replaceProviderApiKey: vi.fn(),
    removeProviderApiKey: vi.fn(),
    setActiveProviderApiKey: vi.fn(),
    moveProviderApiKey: vi.fn(),
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, reject, resolve };
}

export function projectBootstrap(): ProjectBootstrap {
  return {
    active: [
      {
        id: projectId,
        type: "code",
        name: "Octant",
        lifecycle: "active",
        pinned: true,
        rank: "0/1" as ProjectBootstrap["active"][number]["rank"],
        version: 1 as ProjectBootstrap["active"][number]["version"],
        createdAt: "2026-07-14T08:00:00.000Z" as ProjectBootstrap["active"][number]["createdAt"],
        updatedAt: "2026-07-14T08:00:00.000Z" as ProjectBootstrap["active"][number]["updatedAt"],
        binding: { canonicalRoot: "/Users/example/Dev/Repos/octant" },
        bindingRevisionId: "30000000-0000-4000-8000-000000000099" as never,
        codeAccessPersistence: "current-session",
      },
    ],
    archived: [],
    availability: [
      {
        projectId,
        status: "unavailable",
        reason: "Repository moved.",
        observedAt:
          "2026-07-14T09:00:00.000Z" as ProjectBootstrap["availability"][number]["observedAt"],
      },
    ],
    memory: [],
  };
}

export function projects(value = projectBootstrap()): ProjectClient {
  return {
    bootstrap: vi.fn(async () => value),
    search: vi.fn(async () => value.active),
    executeProject: vi.fn(async (command: ProjectCommand): Promise<ProjectCommandResult> => {
      if (command.kind === "relink-project") {
        return {
          kind: "project-relinked",
          project: {
            ...value.active[0]!,
            bindingHistory: [
              {
                revisionId: "00000000-0000-4000-8000-000000000811" as never,
                revision: 1,
                currentBinding: { canonicalRoot: "/Users/example/Dev/Repos/octant" },
                actor: {
                  kind: "local-user",
                  actorId: "00000000-0000-4000-8000-000000000812" as never,
                },
                changedAt: "2026-07-14T09:00:00.000Z" as never,
              },
            ],
          } as never,
        };
      }
      throw new Error(`Unhandled ${command.kind}`);
    }),
    memory: vi.fn(async (requestedProjectId) => ({
      projectId: requestedProjectId,
      active: [],
      history: [],
    })),
    environment: vi.fn(async () => {
      throw new Error("Unexpected environment request.");
    }),
    environmentForThread: vi.fn(async () => {
      throw new Error("Unexpected thread environment request.");
    }),
    executeMemory: vi.fn(),
    listMemoryProposals: vi.fn(async () => []),
    decideMemoryProposal: vi.fn(),
    listDesignSystems: vi.fn(),
    readDesignSystem: vi.fn(),
    saveDesignSystem: vi.fn(),
  };
}

export function bootstrap(): ShellBootstrap {
  return {
    settings: settingsPastFirstRun(),
    workspace: defaultWindowWorkspace(windowId),
    availableSurfaces: buildSurfaceCatalog(defaultWindowWorkspace(windowId).contextByMode),
    connectionStatus: "connected",
    settingsVersion: 0 as ShellBootstrap["settingsVersion"],
    workspaceVersion: 0 as ShellBootstrap["workspaceVersion"],
    environmentPresentation: defaultEnvironmentPresentationState(),
    presentationVersion: 0 as ShellBootstrap["presentationVersion"],
  };
}

export function folderlessShellBootstrap(): ShellBootstrap {
  const value = bootstrap();
  return {
    ...value,
    workspace: applyWorkspaceOperation(value.workspace, { kind: "set-active-mode", mode: "chat" }),
  };
}

export function splitChatShellBootstrap(): ShellBootstrap {
  const value = folderlessShellBootstrap();
  const folderlessThreadLayout = value.workspace.layouts.chat;
  if (folderlessThreadLayout.kind !== "pane") throw new Error("Expected the default Chat pane.");
  const withOlderChat = applyWorkspaceOperation(
    value.workspace,
    decodeWorkspaceOperation({
      kind: "open-surface",
      mode: "chat",
      paneId: String(folderlessThreadLayout.paneId),
      surface: {
        kind: "thread",
        id: "00000000-0000-4000-8000-000000000831",
        threadId: oldFolderlessThreadId,
        mode: "chat",
        title: "Older chat",
      },
    }),
  );
  return {
    ...value,
    workspace: applyWorkspaceOperation(
      withOlderChat,
      decodeWorkspaceOperation({
        kind: "split-pane",
        mode: "chat",
        targetPaneId: String(folderlessThreadLayout.paneId),
        surface: {
          kind: "thread",
          id: "00000000-0000-4000-8000-000000000832",
          threadId: createdFolderlessThreadId,
          mode: "chat",
          title: "Exact created chat",
        },
        splitNodeId: "00000000-0000-4000-8000-000000000833",
        newPaneNodeId: "00000000-0000-4000-8000-000000000834",
        newPaneId: "00000000-0000-4000-8000-000000000835",
        orientation: "horizontal",
        placement: "after",
        ratio: 0.5,
      }),
    ),
  };
}

export function checkoutShellBootstrap(): ShellBootstrap {
  const value = bootstrap();
  const activeCodeWorkspace = applyWorkspaceOperation(value.workspace, {
    kind: "set-active-mode",
    mode: "code",
  });
  const layout = activeCodeWorkspace.layouts.code;
  if (layout.kind !== "pane") throw new Error("Expected the default Code pane.");
  return {
    ...value,
    workspace: applyWorkspaceOperation(
      activeCodeWorkspace,
      decodeWorkspaceOperation({
        kind: "open-surface",
        mode: "code",
        paneId: String(layout.paneId),
        surface: {
          kind: "thread",
          id: "00000000-0000-4000-8000-000000000806",
          threadId: checkoutThreadId,
          mode: "code",
          title: "Controller foundation",
        },
      }),
    ),
  };
}

export function chats(options: { readonly threadProjectId?: string } = {}): FolderlessThreadClient {
  const now = "2026-07-20T08:00:00.000Z";
  const providerInstanceId = "10000000-0000-4000-8000-000000000001";
  const oldThread = {
    id: oldFolderlessThreadId,
    title: "Older chat",
    ...(options.threadProjectId === undefined ? {} : { projectId: options.threadProjectId }),
    lifecycle: "active" as const,
    providerInstanceId,
    modelId: "model-a",
    researchEnabled: false,
    researchRouting: "automatic" as const,
    personalityInstructions: "Be calm.",
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  const createdThread = {
    ...oldThread,
    id: createdFolderlessThreadId,
    title: "Exact created chat",
  };
  let created = false;
  return {
    attachment: vi.fn(async () => new Blob()),
    attachmentThumbnail: vi.fn(async () => new Blob()),
    // A host from before thread windows: the client falls back to the whole read.
    threadWindow: vi.fn(async () => {
      throw new FolderlessThreadClientFailure(
        { category: "unsupported", message: "Not found." },
        404,
      );
    }),
    bootstrap: vi.fn(async () =>
      decodeFolderlessThreadBootstrap({
        settings: {
          defaultProviderInstanceId: providerInstanceId,
          defaultModelId: "model-a",
          defaultResearchEnabled: false,
          defaultResearchRouting: "automatic",
          defaultPersonalityInstructions: "Be calm.",
          version: 1,
          updatedAt: now,
        },
        threads: created ? [createdThread, oldThread] : [oldThread],
      }),
    ),
    execute: vi.fn<FolderlessThreadClient["execute"]>(async (command) => {
      if (command.kind === THREAD_COMMAND.text.sendTurn)
        return decodeFolderlessThreadCommandResult({
          kind: "turn-created",
          turn: {
            id: crypto.randomUUID(),
            threadId: command.threadId,
            submissionId: command.submissionId,
            sequence: 1,
            userMessageRef: {
              contentId: crypto.randomUUID(),
              digest: "a".repeat(64),
              byteLength: 5,
            },
            attachmentIds: command.attachmentIds ?? [],
            attempts: [],
            createdAt: now,
          },
        });
      created = true;
      return decodeFolderlessThreadCommandResult({ kind: "thread-created", thread: createdThread });
    }),
    navigation: vi.fn(async () =>
      decodeFolderlessThreadNavigation({
        threads: (created ? [createdThread, oldThread] : [oldThread]).map((thread) => ({
          id: thread.id,
          ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
          title: thread.title,
          providerInstanceId: thread.providerInstanceId,
          updatedAt: thread.updatedAt,
          lastSequence: 0,
          followUpOpen: false,
        })),
      }),
    ),
    search: vi.fn(async () => []),
    searchTranscript: vi.fn(async () => ({ query: "", hits: [], truncated: false })),
    subscribe: vi.fn(async function* () {}),
    thread: vi.fn(async (threadId) =>
      decodeFolderlessThreadView({
        thread: String(threadId) === String(createdFolderlessThreadId) ? createdThread : oldThread,
        turns: [],
        lastSequence: 0,
        contents: [],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 0,
        followUpVersion: 0,
      }),
    ),
    upload: vi.fn(),
    discard: vi.fn(),
  };
}

/** One archived text thread, as only the host's thread search can report it. */
export function archivedFolderlessThread(): ThreadWithoutFolder {
  const now = "2026-07-20T08:00:00.000Z";
  return decodeThreadWithoutFolder({
    id: archivedFolderlessThreadId,
    title: "Retired chat",
    lifecycle: "archived",
    providerInstanceId: "10000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be calm.",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * The checkout thread `codes()` lists, then `count - 1` more in the same Project, as
 * a host with that many listed threads answers. Rows are fresh objects on every
 * call, so a list read after a change never shares identity with the one before.
 */
export async function checkoutThreadRows(base: CheckoutThreadClient, count: number) {
  const first = (await base.navigation()).threads[0];
  if (first === undefined) throw new Error("The Code fixture listed no thread.");
  return (version = 0, changed?: { readonly index: number; readonly title: string }) =>
    Array.from({ length: count }, (_, index) => {
      if (index === 0) return { ...first };
      const id = `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      return {
        ...first,
        id,
        title: changed?.index === index ? changed.title : `Synthetic thread ${index}`,
        version: changed?.index === index ? version + 1 : 1,
        updatedAt: new Date(Date.parse("2026-06-01T00:00:00.000Z") + index * 60_000).toISOString(),
      };
    });
}

export function codes(): CheckoutThreadClient {
  const now = "2026-07-21T12:00:00.000Z";
  const checkout = {
    id: "40000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"a".repeat(64)}`,
    kind: "existing-worktree",
    availability: "available",
    head: { kind: "branch", name: "development", oid: "a".repeat(40) },
    observedAt: now,
  } as const;
  const thread = {
    id: checkoutThreadId,
    projectId,
    bindingRevisionId: "30000000-0000-4000-8000-000000000001",
    repositoryId: checkout.repositoryId,
    checkoutId: checkout.id,
    title: "Controller foundation",
    lifecycle: "active",
    providerInstanceId: "50000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/controller",
      remoteName: "origin",
      proposedBaseRepository: "octocat/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  } as const;
  return {
    searchTranscript: vi.fn(async () => ({ query: "", hits: [], truncated: false })),
    bootstrap: vi.fn(
      async () =>
        ({
          checkouts: [checkout],
          activity: [],
          settings: {
            defaultExecutionPolicy: "approval-gated",
            defaultPermissionPersistence: "current-session",
            version: 1,
            updatedAt: now,
          },
          threads: [thread],
        }) as never,
    ),
    navigation: vi.fn(async () => ({ threads: [thread], activity: [] }) as never),
    queryBoard: vi.fn(
      async () => ({ version: 1, query: { version: 1 }, cards: [], generatedAt: now }) as never,
    ),
    queryProjectPullRequests: vi.fn(
      async () =>
        ({
          version: 1,
          query: { version: 1 },
          projects: [],
          rows: [],
          repositoriesTruncated: false,
          pullRequestsTruncated: false,
          freshness: { status: "empty" },
          generatedAt: now,
        }) as never,
    ),
    refreshProjectPullRequests: vi.fn(
      async () =>
        ({
          version: 1,
          query: { version: 1 },
          projects: [],
          rows: [],
          repositoriesTruncated: false,
          pullRequestsTruncated: false,
          freshness: { status: "empty" },
          generatedAt: now,
        }) as never,
    ),
    queryProjectPullRequestDetail: vi.fn(
      async (query) =>
        ({
          version: 1,
          query,
          detail: { state: "empty" },
          freshness: { status: "empty" },
          linkedThreads: [],
          generatedAt: now,
        }) as never,
    ),
    refreshProjectPullRequestDetail: vi.fn(
      async (command) =>
        ({
          version: 1,
          query: {
            projectId: command.projectId,
            repositoryOwner: command.repositoryOwner,
            repositoryName: command.repositoryName,
            number: command.number,
          },
          detail: { state: "empty" },
          freshness: { status: "empty" },
          linkedThreads: [],
          generatedAt: now,
        }) as never,
    ),
    conversation: vi.fn(async (threadId) => ({
      version: 3 as const,
      threadId,
      turns: [],
      nextCursor: 0,
      hasMore: false,
    })),
    content: vi.fn(),
    operationContent: vi.fn(),
    execute: vi.fn(),
    executeOperation: vi.fn(),
    inspectTerminal: vi.fn(),
    putAttachment: vi.fn(),
    discardAttachment: vi.fn(),
    attachment: vi.fn(),
    putEvidence: vi.fn(),
    save: vi.fn(),
    openFile: vi.fn(),
    subscribe: vi.fn(async function* () {}),
    subscribeOperation: vi.fn(),
    thread: vi.fn(async () => ({ checkout, lastSequence: 0, thread }) as never),
    readFollowUp: vi.fn(async (threadId) => ({ threadId, followUpVersion: 0 }) as never),
    executeFollowUp: vi.fn(),
  };
}

export async function projectConversationCodes(): Promise<CheckoutThreadClient> {
  const api = codes();
  const bootstrap = await api.bootstrap();
  const view = await api.thread(checkoutThreadId);
  const conversation = decodeThreadWithCheckout({
    ...view.thread,
    id: "00000000-0000-4000-8000-000000000891",
    title: "Octant",
    coordinator: true,
  });
  const worker = decodeThreadWithCheckout({
    ...view.thread,
    title: "Fix updater retries",
    coordinatorThreadId: conversation.id,
  });
  const threads = [worker, conversation];
  const projectConversationIds = [conversation.id];
  const report = decodeCodeProjectReport({
    workerId: worker.id,
    operationId: "00000000-0000-4000-8000-000000000892",
    sequence: 2,
    title: worker.title,
    state: "completed",
    summary: "Retry coverage now includes interrupted downloads.",
    updatedAt: worker.updatedAt,
  });
  const activity = [
    decodeCheckoutThreadActivity({
      threadId: conversation.id,
      lastSequence: 0,
      projectReportSequence: report.sequence,
    }),
  ];
  const runtime = [
    {
      threadId: worker.id,
      executing: false,
      awaitingInput: true as const,
      awaitingKind: "user-input" as const,
    },
  ];
  return {
    ...api,
    bootstrap: async () => ({ ...bootstrap, threads, projectConversationIds, activity, runtime }),
    navigation: async () => ({ threads, projectConversationIds, activity, runtime }),
    thread: async (id) => ({ ...view, thread: id === conversation.id ? conversation : worker }),
    execute: vi.fn<CheckoutThreadClient["execute"]>(async (command, signal) => {
      if (command.kind === THREAD_COMMAND.checkout.openProjectConversation)
        return { kind: "project-conversation-opened", thread: conversation };
      if (command.kind === "read-code-project-report-page")
        return { kind: "project-report-page", reports: [report] };
      return api.execute(command, signal);
    }),
  };
}

export function client(value: ShellBootstrap = checkoutShellBootstrap()) {
  let state = value;
  return {
    bootstrap: vi.fn(async () => state),
    execute: vi.fn(async (command: ShellCommand) => {
      if (command.kind === "replace-settings") {
        state = {
          ...state,
          settings: command.settings,
          settingsVersion: (state.settingsVersion + 1) as ShellBootstrap["settingsVersion"],
        };
        return {
          kind: "settings-replaced" as const,
          settings: state.settings,
          version: state.settingsVersion,
        };
      }
      if (command.kind === "set-environment-presentation") {
        state = {
          ...state,
          environmentPresentation: command.presentation,
          presentationVersion: (state.presentationVersion +
            1) as ShellBootstrap["presentationVersion"],
        };
        return {
          kind: "environment-presentation-replaced" as const,
          presentation: state.environmentPresentation,
          version: state.presentationVersion,
        };
      }
      const workspace = applyWorkspaceOperation(
        reconcileWorkspaceWithSettings(state.workspace, state.settings),
        command.operation,
      );
      state = {
        ...state,
        workspace,
        workspaceVersion: (state.workspaceVersion + 1) as ShellBootstrap["workspaceVersion"],
      };
      return { kind: "workspace-replaced" as const, workspace, version: state.workspaceVersion };
    }),
  };
}

export function providers(): ProviderClient {
  return {
    bootstrap: vi.fn(async () => ({
      instances: [],
      defaults: { permissionPersistence: "current-session" as const, version: 0 as never },
      observedStates: [],
    })),
    execute: vi.fn(),
    probe: vi.fn(),
  };
}

export function providersWithToolModel(): ProviderClient {
  const instance = openAiProvider("90000000-0000-4000-8000-000000000001", "OpenAI Compatible");
  const readyModel = providerModel({
    id: "gpt-5",
    displayName: "GPT-5",
    toolCalling: "supported",
    evidence: "supported",
  });
  return {
    bootstrap: vi.fn(async () => ({
      instances: [instance],
      defaults: { permissionPersistence: "current-session" as const, version: 0 as never },
      observedStates: [observedProvider(instance.id, [readyModel])],
    })),
    execute: vi.fn(),
    probe: vi.fn(),
  };
}

/**
 * A ready provider whose only model is chat-only. The Code picker lists it with
 * an unavailableReason, so no Code flow may offer or silently select it.
 */
export function providersWithChatOnlyModel(): ProviderClient {
  const instance = openAiProvider("90000000-0000-4000-8000-000000000001", "OpenAI Compatible");
  const chatOnlyModel = providerModel({
    id: "chat-only",
    displayName: "Chat Only",
    toolCalling: "unsupported",
    evidence: "unsupported",
  });
  return {
    bootstrap: vi.fn(async () => ({
      instances: [instance],
      defaults: { permissionPersistence: "current-session" as const, version: 0 as never },
      observedStates: [observedProvider(instance.id, [chatOnlyModel])],
    })),
    execute: vi.fn(),
    probe: vi.fn(),
  };
}

export function folderProjects(
  overrides: Partial<ProjectBootstrap> = {},
  availabilityStatus: "available" | "unavailable" = "available",
): ProjectClient {
  return projects({
    active: [
      {
        id: folderProjectId,
        type: "work",
        name: "Strategy Docs",
        lifecycle: "active",
        pinned: true,
        rank: "0/1" as ProjectBootstrap["active"][number]["rank"],
        version: 1 as ProjectBootstrap["active"][number]["version"],
        createdAt: "2026-07-26T09:00:00.000Z" as ProjectBootstrap["active"][number]["createdAt"],
        updatedAt: "2026-07-26T09:00:00.000Z" as ProjectBootstrap["active"][number]["updatedAt"],
        binding: { canonicalRoot: "/Users/example/Documents/strategy-docs" },
        bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
      } as ProjectBootstrap["active"][number],
    ],
    archived: [],
    availability: [
      {
        projectId: folderProjectId,
        status: availabilityStatus,
        ...(availabilityStatus === "available" ? {} : { reason: "Folder moved." }),
        observedAt:
          "2026-07-26T09:05:00.000Z" as ProjectBootstrap["availability"][number]["observedAt"],
      } as ProjectBootstrap["availability"][number],
    ],
    memory: [],
    ...overrides,
  });
}

export function workShellBootstrap(): ShellBootstrap {
  const value = bootstrap();
  const activeWorkModeWorkspace = applyWorkspaceOperation(value.workspace, {
    kind: "set-active-mode",
    mode: "work",
  });
  const layout = activeWorkModeWorkspace.layouts.work;
  if (layout.kind !== "pane") throw new Error("Expected the default Work pane.");
  const boundWorkspace = {
    ...activeWorkModeWorkspace,
    contextByMode: {
      ...activeWorkModeWorkspace.contextByMode,
      work: {
        ...activeWorkModeWorkspace.contextByMode.work,
        projectId: folderProjectId,
        boundRoot: "/Users/example/Documents/strategy-docs",
      },
    },
  };
  return {
    ...value,
    workspace: applyWorkspaceOperation(
      boundWorkspace,
      decodeWorkspaceOperation({
        kind: "open-surface",
        mode: "work",
        paneId: String(layout.paneId),
        surface: {
          kind: "project",
          id: "00000000-0000-4000-8000-000000000808",
          projectId: folderProjectId,
          mode: "work",
          title: "Strategy Docs",
        },
      }),
    ),
  };
}

export function folderDraftShellBootstrap(): ShellBootstrap {
  const value = workShellBootstrap();
  const layout = value.workspace.layouts.work;
  if (layout.kind !== "pane") throw new Error("Expected the Work layout pane.");
  return {
    ...value,
    workspace: applyWorkspaceOperation(
      value.workspace,
      decodeWorkspaceOperation({
        kind: "open-surface",
        mode: "work",
        paneId: String(layout.paneId),
        surface: {
          kind: "draft-thread",
          id: "00000000-0000-4000-8000-000000000809",
          mode: "work",
          title: "New thread",
          projectId: folderProjectId,
        },
      }),
    ),
  };
}

/**
 * A checkout draft tab still bound to `draftProjectId` while the Code mode context
 * is bound to a different Project — the shape a rehydrated draft has after its
 * chosen Project was archived or deleted.
 */
export function checkoutDraftShellBootstrap(draftProjectId: ProjectId): ShellBootstrap {
  const value = bootstrap();
  const activeWorkspace = applyWorkspaceOperation(value.workspace, {
    kind: "set-active-mode",
    mode: "code",
  });
  const layout = activeWorkspace.layouts.code;
  if (layout.kind !== "pane") throw new Error("Expected the Code layout pane.");
  return {
    ...value,
    workspace: applyWorkspaceOperation(
      {
        ...activeWorkspace,
        contextByMode: {
          ...activeWorkspace.contextByMode,
          code: { ...activeWorkspace.contextByMode.code, projectId },
        },
      },
      decodeWorkspaceOperation({
        kind: "open-surface",
        mode: "code",
        paneId: String(layout.paneId),
        surface: {
          kind: "draft-thread",
          id: "00000000-0000-4000-8000-000000000810",
          mode: "code",
          title: "New thread",
          projectId: String(draftProjectId),
        },
      }),
    ),
  };
}

/** The active "Octant" checkout Project plus an archived checkout Project. */
export function projectsWithArchivedCodeProject(): ProjectClient {
  const base = projectBootstrap();
  const active = base.active[0]!;
  return projects({
    active: [active],
    archived: [{ ...active, id: otherProjectId, name: "Retired repo", lifecycle: "archived" }],
    availability: [
      {
        projectId,
        status: "available",
        observedAt: "2026-07-14T09:00:00.000Z" as never,
      } as ProjectBootstrap["availability"][number],
    ],
    memory: [],
  });
}

/** A Code client that prepares a checkout and reports every create it is given. */
export function codesRecordingCreates() {
  const value = codes();
  const execute = vi.fn(async (command: { readonly kind: string }) => {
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
          observedAt: "2026-07-21T12:00:00.000Z",
        },
      };
    }
    // Every other command is a create or a composer preview this fixture does
    // not serve; the controller reports the failure instead of crashing.
    throw new Error(`Unhandled ${command.kind}`);
  });
  return { ...value, execute } as unknown as CheckoutThreadClient & { execute: typeof execute };
}

export function hostClient() {
  return {
    list: vi.fn(async () => []),
  };
}

export function contextClient(): ContextClient {
  return {
    inspect: vi.fn(async ({ subject }) => {
      const snapshot = contextFixture();
      return {
        ...snapshot,
        subject,
        displayLabel: "Strategy Docs",
        next: {
          ...snapshot.next,
          manifest: { ...snapshot.next.manifest, subject },
        },
        latestSent: snapshot.latestSent
          ? {
              ...snapshot.latestSent,
              manifest: { ...snapshot.latestSent.manifest, subject },
            }
          : undefined,
        capacity: snapshot.capacity ? { ...snapshot.capacity, subject } : undefined,
      } as never;
    }),
    execute: vi.fn(),
    readCompaction: vi.fn(async (subject) => compactionStateFixture(subject)),
    externalContentAvailable: false,
    readExternalContent: vi.fn(),
    clearExternalContent: vi.fn(),
  };
}

export function openAiProvider(id: string, displayName: string): ProviderInstance {
  const now = "2026-07-26T09:00:00.000Z" as UtcTimestamp;
  return {
    id: id as ProviderInstance["id"],
    displayName,
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://gateway.example/v1/",
      authentication: "none",
      protocol: "responses",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as never,
    createdAt: now,
    updatedAt: now,
  };
}

export function providerModel(input: {
  id: string;
  displayName: string;
  toolCalling?: "supported" | "unsupported" | "unavailable";
  evidence?: "supported" | "unsupported" | "unavailable";
}): ProviderModel {
  const now = "2026-07-26T09:00:00.000Z" as UtcTimestamp;
  return {
    id: input.id as ProviderModel["id"],
    displayName: input.displayName,
    orderHint: undefined,
    contextLimit: undefined,
    maxOutputTokens: undefined,
    reasoning: "unavailable",
    toolCalling: input.toolCalling,
    parallelTools: undefined,
    structuredOutput: undefined,
    streaming: undefined,
    inputModalities: ["text"],
    options: [],
    capabilityEvidence:
      input.evidence === undefined
        ? undefined
        : [
            {
              capability: "tool-calling",
              support: input.evidence,
              source: "endpoint-observation",
              confidence: "high",
              protocol: "responses",
              observedAt: now,
              invalidated: false,
            },
          ],
    source: "discovered",
    verification: "verified",
  };
}

export function observedProvider(
  instanceId: ProviderInstance["id"],
  models: ReadonlyArray<ProviderModel>,
): ProviderObservedState {
  return {
    instanceId,
    readiness: "ready",
    processState: "running",
    models,
    capabilities: {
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
    },
    observedAt: "2026-07-26T09:00:00.000Z" as UtcTimestamp,
  };
}

export function splitLayout(
  orientation: "horizontal" | "vertical" = "horizontal",
  ratio = 0.3,
): WorkspaceLayoutNode {
  return decodeWorkspaceLayoutNode({
    kind: "split",
    nodeId: "00000000-0000-4000-8000-000000000610",
    orientation,
    ratio,
    first: {
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000611",
      paneId: "00000000-0000-4000-8000-000000000612",
      surface: {
        kind: "welcome",
        id: "00000000-0000-4000-8000-000000000613",
        mode: "code",
        title: "First",
      },
    },
    second: {
      kind: "pane",
      nodeId: "00000000-0000-4000-8000-000000000621",
      paneId: "00000000-0000-4000-8000-000000000622",
      surface: {
        kind: "welcome",
        id: "00000000-0000-4000-8000-000000000623",
        mode: "code",
        title: "Second",
      },
    },
  });
}

/** A drag handle whose gestures are recorded but never resolve a drop. */
export function stubSurfaceDragHandle(): WorkspaceSurfaceDragHandle {
  return {
    active: null,
    consumeSuppressedClick: vi.fn(() => false),
    onPointerCancel: vi.fn(),
    onPointerDown: vi.fn(),
    onPointerMove: vi.fn(),
    onPointerUp: vi.fn(),
    rootRef: { current: null },
  };
}

export function splitCallbacks(): Omit<SplitWorkspaceProps, "layout" | "renderSurface"> {
  return {
    drag: stubSurfaceDragHandle(),
    mode: "code",
    onActivatePane: vi.fn(),
    onClearFocus: vi.fn(),
    onClosePane: vi.fn(),
    onCommitResize: vi.fn(),
    onFocus: vi.fn(),
    onPreviewResize: vi.fn(),
    onSplitPane: vi.fn(),
    totalWorkspacePaneCount: 4,
  };
}

export function emptyCanvasInventoryResponse(
  projectId: string = "00000000-0000-4000-8000-000000000806",
) {
  return new Response(JSON.stringify({ projectId, entries: [] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

export function canvasFetchPassthrough(url: string): Response | undefined {
  if (url.includes("/api/canvas/inventory")) {
    const projectId = new URL(url, "http://127.0.0.1").searchParams.get("projectId") ?? undefined;
    return emptyCanvasInventoryResponse(projectId);
  }
  if (url.includes("/api/canvas/get")) {
    return new Response(
      JSON.stringify({
        kind: "unavailable",
        canvasId: "11111111-1111-4111-8111-111111111111",
        reason: "Artifact is unavailable.",
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  return undefined;
}

/**
 * A window that puts back no thread opens Home when the host has threads.
 * Tests that start from New thread leave it by the window's Back, which shows
 * the New thread under it as the window restored it.
 *
 * Home's page loads on demand. When no earlier test in the file has loaded it,
 * the window shows "Opening Home" for longer than the one-second default wait:
 * a Chat test run on its own failed here on every run.
 */
export async function backFromLaunchHome(
  user: ReturnType<typeof userEvent.setup> = userEvent.setup(),
): Promise<void> {
  await screen.findByRole("region", { name: "Home" }, { timeout: 10_000 });
  await user.click(screen.getByRole("button", { name: "Back" }));
}

export async function openSidebarProject(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name: "Projects" }));
  // The directory loads with the reader pages on first use, like Home.
  const directory = await waitFor(
    () => {
      const candidate = screen
        .getAllByRole("navigation", { name: "Projects" })
        .find(
          (nav) => within(nav).queryByRole("button", { name: new RegExp(`^${name},`) }) !== null,
        );
      if (candidate === undefined) throw new Error("Expected the Projects directory.");
      return candidate;
    },
    { timeout: 10_000 },
  );
  await user.click(within(directory).getByRole("button", { name: new RegExp(`^${name},`) }));
}

/**
 * The sidebar names the person, and their settings hang off that row, so a test
 * that wants Settings opens their row first.
 */
export async function openSettingsFromSidebar(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Account menu, Set your name" }));
  await user.click(await screen.findByRole("menuitem", { name: "Settings" }));
}

/** A row of Settings' list: a page, or a part of the page that is open. */
export async function findSettingsRow(name: string): Promise<HTMLElement> {
  const list = await screen.findByRole("navigation", { name: "Settings sections" });
  return within(list).findByRole("button", { name });
}

/** Leaves Settings the way a person does with the keyboard, for what it covers. */
export async function leaveSettings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("searchbox", { name: "Search settings" }));
  await user.keyboard("{Escape}");
}

/** A thread's Browser with a live page, as the host reads it. */
export function liveBrowserSnapshot(contextId: string, threadId = checkoutThreadId) {
  return {
    status: "running",
    threadId,
    context: {
      contextId,
      threadId,
      actionId: "40000000-0000-4000-8000-000000000001",
      correlationId: "50000000-0000-4000-8000-000000000001",
      authority: {
        hostId: "local",
        mode: "code",
        projectId,
        rootId: "70000000-0000-4000-8000-000000000001",
        providerInstanceId: "80000000-0000-4000-8000-000000000001",
        extension: { kind: "core" },
      },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
      state: "active",
      createdAt: "2026-08-10T12:00:00.000Z",
    },
    observation: {
      contextId,
      actionId: "40000000-0000-4000-8000-000000000001",
      correlationId: "50000000-0000-4000-8000-000000000001",
      authority: {
        hostId: "local",
        mode: "code",
        projectId,
        rootId: "70000000-0000-4000-8000-000000000001",
        providerInstanceId: "80000000-0000-4000-8000-000000000001",
        extension: { kind: "core" },
      },
      url: "https://example.com/dashboard",
      title: "Live dashboard",
      screenshotDataUrl: "data:image/jpeg;base64,AQID",
      observedAt: "2026-08-10T12:00:01.000Z",
      stale: false,
    },
    evidence: [],
  };
}
