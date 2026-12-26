import * as firstSendStore from "./composer/firstSendStore";
import { openNotices } from "./composer/composerNotices.test-support";
import { useFirstSendDisk } from "./composer/firstSend.test-fixtures";
import { suggestion as otherThreadSuggestion } from "./decisions/decisions.test-fixtures";
import { noNavigatorProposals } from "./navigator/navigatorConversation.test-fixture";
import {
  decodeBindingRevisionId,
  decodeWorkThread,
  decodeCodeThreadId,
  decodeCodeThreadFollowUpView,
  decodeCodeCheckoutIdentity,
  decodeCodeConversationTurn,
  decodeCodeEvidenceReference,
  decodeCodePlannerView,
  decodeCodeThread,
  decodeWorkspaceOperation,
  decodeThreadBoardPullRequestSummary,
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestView,
  decodeProviderInstanceId,
  decodeProviderModelId,
  LOCAL_HOST_ID,
  type CreateManagedCodeThreadCommand,
  type NavigatorAssistantSnapshot,
  type ShellBootstrap,
  type ShellCommand,
  type ProjectBootstrap,
  type ProviderRegistryCommand,
  type ProviderRegistryCommandResult,
} from "@octant/contracts";
import type { NavigatorAssistantClient } from "@octant/client-runtime/navigator-assistant-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import { ChatClientFailure, type ChatClient } from "@octant/client-runtime/chat-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasCreateRequest, CanvasCreateResult } from "@octant/contracts/canvas-cards";
import type { ShellClient } from "@octant/client-runtime/shell-client";
import type { CodeClient } from "@octant/client-runtime/code-client";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import { decodeAgentRunId, decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import { decodeProject, decodeProjectId, decodeProjectSummary } from "@octant/contracts/projects";
import { resultPacketFixture } from "./agents/agentActivityFixtures";
import type { ContextClient } from "@octant/client-runtime/context-client";
import { applyWorkspaceOperation } from "@octant/domain/shell-policy";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  decodeChatCommandResult,
  decodeChatEventFrame,
  decodeChatNavigation,
  decodeChatThreadView,
  type ChatThread,
} from "@octant/contracts/chat";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import type { ZenClient } from "@octant/client-runtime/zen-client";
import { DEFAULT_ZEN_APPEARANCE, DEFAULT_ZEN_VIEWPORT } from "@octant/contracts/zen";
import type { OctantHostBridge } from "./shell/hostBridge";
import { openNextWaitingThread } from "./shell/nextWaitingNavigation";
import { App } from "./App";
import { troubleshootingAccount } from "./support/troubleshooting.test-fixtures";
import { createLazyCanvasClient } from "./app/lazyCanvasClient";
import { RENDERER_OVERLAY_SELECTOR } from "./browser/rendererOverlaySelector";
import { clearInteractionMarks, readInteractionMarks } from "./polling/interactionTrace";
import {
  filesClosePromptSnapshot,
  filesCloseScope,
  registerFilesCloseEntry,
} from "./code/filesCloseGuard";
import { createCodeReadCursorStore } from "./code/codeControllerState";
import { composerThreadDrafts } from "./composer/composerThreadDraftStore";
import { newTaskTypedScope, newThreadDraftScope } from "./composer/useNewTaskPrompt";
import { readLastModelChoice } from "./providers/modelChoiceMemory";
import { setProjectDeveloperControls } from "./projects/projectDeveloperControls";
import { composerTextWasTyped } from "@octant/client-runtime/typed-composer-text";
import {
  threadUtilityDockKey,
  writeBottomPanelToolPresentation,
  writeUtilityDockPresentation,
} from "./shell/rightUtilityDockSelection";
import { writeBottomPanelPresentation } from "./shell/useShellPresentation";
import { writeThreadArrangement } from "./shell/activityViewModel";
import { CREATE_HOST_LAST_HEALTHY_STORAGE_KEY } from "./shell/createHostPreference";
import {
  archivedChatThread,
  bindingReceipt,
  bootstrap,
  canvasFetchPassthrough,
  chatShellBootstrap,
  openMoreDestination,
  chats,
  client,
  codeDraftShellBootstrap,
  codeShellBootstrap,
  codes,
  codesRecordingCreates,
  codeThreadId,
  contextClient,
  createdChatThreadId,
  credentialHostOperations,
  deferred,
  hostClient,
  observedProvider,
  oldChatThreadId,
  openAiProvider,
  leaveSettings,
  openSettingsFromSidebar,
  openSidebarProject,
  otherProjectId,
  projectBootstrap,
  projectConversationCodes,
  projectId,
  projectWindowCapability,
  projects,
  projectsWithArchivedCodeProject,
  providerModel,
  providers,
  providersWithChatOnlyModel,
  providersWithToolModel,
  readyEnvironment,
  settingsPastFirstRun,
  splitChatShellBootstrap,
  windowId,
  workDraftShellBootstrap,
  workProjectId,
  workProjects,
  workShellBootstrap,
  workThreadId,
  backFromLaunchHome,
} from "./App.test-fixtures";
import { compactionStateFixture, contextFixture } from "./context/contextFixtures";
import { resetBrowserCardActivityForTests } from "./threadActivity/browserCardActivity";

// Observe the real pane boundary without replacing its rendered behavior.
const paneBoundary = vi.hoisted(() => ({
  observing: false,
  renders: 0,
  latest: undefined as import("./app/ThreadPaneContainer").ThreadPaneContainerProps | undefined,
}));
// A reply's code block colours its code through Monaco, whose theme service
// reads matchMedia, which jsdom lacks. Monaco reported that from a timer of its
// own, past the code block's catch: "mainWindow.matchMedia is not a function",
// twice a run, failing the file although every test passed. The code stays
// plain text here; colouring has its own tests.
//
// The stub stands in for the whole module. Spreading the real one in loaded
// all of Monaco the first time a test asked for the runtime, about five
// seconds here, and the next test to wait on `vi.dynamicImportSettled()` waited
// for it: "opens nothing for a link to an archived Project" timed out in a full
// local run of this file and passed alone. No test here draws an editor; a tab
// that asks for one gets the adapters' own "Couldn't load" notice.
vi.mock("./code/monacoRuntime", () => {
  const notLoaded = () => {
    throw new Error("This file does not load the editor runtime.");
  };
  return { colorizeCode: async () => undefined, mount: notLoaded, mountDiff: notLoaded };
});
vi.mock("./app/ThreadPaneContainer", async (original) => {
  const actual = await original<typeof import("./app/ThreadPaneContainer")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    ThreadPaneContainer: (props: import("./app/ThreadPaneContainer").ThreadPaneContainerProps) => {
      if (paneBoundary.observing) {
        paneBoundary.renders += 1;
        paneBoundary.latest = props;
      }
      return createElement(actual.ThreadPaneContainer, props);
    },
  };
});

// Observe streamed Chat workspace renders without altering rendered behavior.
const chatBoundary = vi.hoisted(() => ({
  observing: false,
  renders: 0,
  latest: undefined as import("./chat/ChatWorkspace").ChatWorkspaceProps | undefined,
}));
vi.mock("./chat/ChatWorkspace", async (original) => {
  const actual = await original<typeof import("./chat/ChatWorkspace")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    ChatWorkspace: (props: import("./chat/ChatWorkspace").ChatWorkspaceProps) => {
      if (chatBoundary.observing) {
        chatBoundary.renders += 1;
        chatBoundary.latest = props;
      }
      return createElement(actual.ChatWorkspace, props);
    },
  };
});

// Observe which Project the `/` skills and plugins affordance is asked about,
// without altering what it returns.
const commandAudience = vi.hoisted(() => ({
  latest: undefined as
    | { readonly mode: string; readonly projectId: string | null; readonly threadId: string | null }
    | undefined,
}));
vi.mock("./palette/useCommandSkills", async (original) => {
  const actual = await original<typeof import("./palette/useCommandSkills")>();
  return {
    ...actual,
    useCommandExtensions: (
      client: Parameters<typeof actual.useCommandExtensions>[0],
      options: Parameters<typeof actual.useCommandExtensions>[1],
    ) => {
      if (options?.audience !== undefined) commandAudience.latest = options.audience;
      return actual.useCommandExtensions(client, options);
    },
  };
});

// Server Projects come from the host's catalog, which no test here serves; this
// lets one test name them.
const serverProjectsStub = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<import("./projects/serverProjectEntries").ServerCodeProject>,
}));
vi.mock("./projects/serverProjectEntries", async (original) => {
  const actual = await original<typeof import("./projects/serverProjectEntries")>();
  return {
    ...actual,
    useServerCodeProjectsSource: (
      ...args: Parameters<typeof actual.useServerCodeProjectsSource>
    ) => {
      const real = actual.useServerCodeProjectsSource(...args);
      return serverProjectsStub.projects.length === 0
        ? real
        : { ...real, catalog: "ready" as const, projects: serverProjectsStub.projects };
    },
  };
});

// With the gate off the window has no paired-computer registry, or only the
// transports a test stands in for it.
const federationGate = vi.hoisted(() => ({ off: false, transports: undefined as unknown }));
vi.mock("./host/useHostFederationLifecycle", async (original) => {
  const actual = await original<typeof import("./host/useHostFederationLifecycle")>();
  type Federation = ReturnType<typeof actual.useHostFederationLifecycle>;
  return {
    ...actual,
    useHostFederationLifecycle: (...args: Parameters<typeof actual.useHostFederationLifecycle>) =>
      federationGate.off
        ? federationGate.transports === undefined
          ? undefined
          : ({ transports: federationGate.transports } as Federation)
        : actual.useHostFederationLifecycle(...args),
  };
});

// A paired computer's start screen reads that computer over its session. These
// tests ask only whether it took a pane, so it stands in as an empty region
// named for the computer.
vi.mock("./host/PairedComputerCodeSurface", async () => {
  const { createElement } = await import("react");
  return {
    PairedComputerCodeSurface: (props: { readonly selectedHostId: string }) =>
      createElement("section", { "aria-label": `New thread on ${props.selectedHostId}` }),
  };
});

const automationGate = vi.hoisted(() => ({ enabled: false }));
vi.mock("./automation/automationCenterGate", () => ({
  get AUTOMATION_CENTER_NAVIGATION_ENABLED() {
    return automationGate.enabled;
  },
}));

// Settings is a lazy chunk. The first test in the file to open it otherwise
// waits on a cold import of the whole Settings module graph behind the
// "Opening Settings" fallback, and under CI load that took longer than
// findBy's 1 s default, so whichever Settings test ran first failed on its
// first Settings query. Loading the chunk once here keeps that cost out of
// every test's assertions; the lazy boundary still renders through Suspense.
// Search threads is a lazy chunk too, so its first click needs the same head start.
// So is a Work thread's workspace: run on its own, the test that opens a created
// Work thread failed waiting 1 s for its prompt while the chunk loaded.
beforeAll(async () => {
  await Promise.all([
    import("./app/ReaderPagesContainer"),
    import("./app/SettingsContainer"),
    import("./onboarding/FirstRunOnboarding"),
    import("./shell/SettingsView"),
    import("./shell/ThreadSearchOverlay"),
    import("./work/WorkThreadWorkspace"),
  ]);
  // Cold chunks on a busy runner can near the 10 s hook default.
}, 30_000);

afterEach(() => {
  automationGate.enabled = false;
  federationGate.off = false;
  federationGate.transports = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  try {
    window.sessionStorage.clear();
  } catch {
    // ignore
  }
  try {
    window.localStorage.clear();
  } catch {
    // ignore
  }
});

/** Status is the default sidebar arrangement; tests that read the Project tree choose it. */
function chooseProjectTree(): void {
  writeThreadArrangement("projects", undefined, globalThis, "all");
}

async function mixedProjects(): Promise<ProjectBootstrap> {
  const work = await workProjects().bootstrap();
  const chat = decodeProjectSummary({
    id: otherProjectId,
    type: "chat",
    name: "Planning",
    lifecycle: "active",
    pinned: true,
    rank: "1/1",
    version: 1,
    createdAt: "2026-07-20T08:00:00.000Z",
    updatedAt: "2026-07-20T08:00:00.000Z",
  });
  return { ...work, active: [...work.active, chat, ...projectBootstrap().active] };
}

/** Tests that need the side panel show it as a person does, from the thread's header. */
async function showRightUtilityDock(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const toggle = await waitFor(() => paneHeaderButton(/^(Show|Hide) side panel$/));
  if (toggle.getAttribute("aria-expanded") === "true") return;
  await user.click(toggle);
}

/**
 * The bottom panel as a thread that moved its Terminal there leaves it. The
 * window has no button that opens the panel empty, so a test that needs it open
 * starts from this stored state, before the app renders.
 */
function seedBottomPanelTerminal(): void {
  writeBottomPanelPresentation(globalThis, String(windowId), { open: true, height: 260 });
  writeBottomPanelToolPresentation(
    globalThis,
    String(windowId),
    new Map([
      [
        threadUtilityDockKey("code", String(codeThreadId)),
        { tabs: [{ id: "terminal", surface: "terminal" }], active: "terminal" },
      ],
    ]),
  );
}

/**
 * The controls at the end of the focused thread's header: Environment, then
 * the side panel's and the bottom panel's toggles. Waiting for them waits for
 * the thread's tools to be known.
 */
async function findHeaderTools(): Promise<HTMLElement> {
  return waitFor(() => {
    const tools = document.querySelector<HTMLElement>(
      '.workspace-pane[data-active="true"] .workspace-pane__header-tools',
    );
    if (tools === null) throw new Error("The focused thread's header has no controls yet");
    return tools;
  });
}

/**
 * A panel or Environment control for the focused thread: Environment stays at
 * the end of the focused pane's header, while the bottom-panel and side-panel
 * toggles sit at the header's end when the side panel is hidden and move to the
 * expanded side panel bar's trailing edge while open.
 */
function paneHeaderButton(name: string | RegExp): HTMLElement {
  const sideBar = document.querySelector<HTMLElement>(".side-panel-bar__toggles");
  if (sideBar !== null) {
    const inSideBar = within(sideBar).queryByRole("button", { hidden: true, name });
    if (inSideBar !== null) return inSideBar;
  }
  const pane = document.querySelector<HTMLElement>('.workspace-pane[data-active="true"]');
  if (pane === null) throw new Error("No pane is focused");
  const header = pane.querySelector<HTMLElement>(".workspace-pane__header");
  if (header === null) throw new Error("The focused pane has no header");
  return within(header).getByRole("button", { hidden: true, name });
}

/** The focused thread's Environment button, at the end of its pane's header. */
function environmentButton(): HTMLElement {
  return paneHeaderButton("Environment");
}

/** The side panel's tab bar: every tool open beside the thread is a tab in it. */
function panelTabs(): HTMLElement {
  return screen.getByRole("tablist", { name: "Side panel" });
}

/** A tool's tab in the side panel; `aria-selected` says it is the one in front. */
function toolTab(name: string): HTMLElement {
  return within(panelTabs()).getByRole("tab", { name });
}

/** Closes a tool's tab in the side panel, then opens the tool afresh from the +. */
async function reopenTool(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(within(panelTabs()).getByRole("button", { name: `Close ${name}` }));
  await openFromPanelAdd(user, name);
}

/** Opens the + at the end of the side panel's tab bar, showing the panel first. */
async function openAddToolMenu(
  user: ReturnType<typeof userEvent.setup>,
  _dock?: HTMLElement,
): Promise<HTMLElement> {
  await showRightUtilityDock(user);
  const panel = screen.queryByRole("complementary", { name: "Side panel" }) ?? document.body;
  await user.click(await within(panel).findByRole("button", { name: "Add tool" }));
  return screen.findByRole("menu", { name: "Add tool" });
}

/** Opens a tool from the + at the end of the side panel's tab bar. */
async function openFromPanelAdd(
  user: ReturnType<typeof userEvent.setup>,
  tool: string,
): Promise<void> {
  const menu = await openAddToolMenu(user);
  if (tool === "Agents" || tool === "Plan")
    await user.click(within(menu).getByRole("menuitem", { name: "More tools" }));
  await user.click(within(menu).getByRole("menuitem", { name: new RegExp(`^${tool}`) }));
}

/** Environment from its button in the thread's header; any other tool from the side panel's +. */
async function openQuickDockTool(
  user: ReturnType<typeof userEvent.setup>,
  _dock: HTMLElement,
  tool: string,
): Promise<void> {
  await findHeaderTools();
  if (tool === "Environment") await user.click(environmentButton());
  else await openFromPanelAdd(user, tool);
}

/** The Code thread's Browser with a live page, as the host reads it. */
function liveBrowserSnapshot(contextId: string) {
  return {
    status: "running",
    threadId: codeThreadId,
    context: {
      contextId,
      threadId: codeThreadId,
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

/** Work with nothing open: the Work welcome tab, which renders Work's home. */
// Search and the sidebar wait for every enabled list before declaring it empty.
function emptyWorkThreads() {
  const empty = async () => ({ threads: [] });
  return { bootstrap: empty, archivedThreads: empty } as never;
}

function workHomeShellBootstrap(): ShellBootstrap {
  const value = bootstrap();
  return {
    ...value,
    workspace: applyWorkspaceOperation(value.workspace, { kind: "set-active-mode", mode: "work" }),
  };
}

/** {@link codeHomeShellBootstrap} for a person who put open issues on Home. */
function issuesOnHomeShellBootstrap(): ShellBootstrap {
  const value = codeHomeShellBootstrap();
  return {
    ...value,
    settings: {
      ...value.settings,
      homeCards: {
        order: [],
        visibility: [],
        sections: [{ id: "new-issues", column: "main" }],
      },
    },
  };
}

/** Code with nothing open: the Code welcome tab, which renders Code Home. */
function codeHomeShellBootstrap(): ShellBootstrap {
  const value = bootstrap();
  return {
    ...value,
    workspace: applyWorkspaceOperation(value.workspace, { kind: "set-active-mode", mode: "code" }),
  };
}

/** A host with a Navigator on Model A; `opened` counts each time a surface opened it. */
function navigatorAssistantClient(opened: { count: number }): NavigatorAssistantClient {
  const snapshot = {
    status: "ready",
    settingsTarget: { section: "navigator", setting: "default-model" },
    threadId: null,
    transcript: [],
    defaultProvider: {
      providerInstanceId: "00000000-0000-4000-8000-00000000b001",
      modelId: "model-a",
    },
    imageInput: "supported",
    visionReviewer: null,
  } as unknown as NavigatorAssistantSnapshot;
  return {
    ...noNavigatorProposals,
    snapshot: async () => snapshot,
    execute: async () => {
      opened.count += 1;
      return { kind: "conversation-opened", snapshot };
    },
  };
}

/**
 * The sidebar header's compose button. With the sidebar hidden the window's
 * controls offer the same action under the same name, so the class tells them
 * apart.
 */
function composeButton(name: string): HTMLElement {
  const button = screen
    .getAllByRole("button", { name })
    .find((candidate) => candidate.classList.contains("sidebar__new-thread"));
  if (button === undefined) throw new Error(`No header compose button named ${name}`);
  return button;
}

async function findComposeButton(name: string): Promise<HTMLElement> {
  return waitFor(() => composeButton(name));
}

/** The palette opens on what needs you and recent threads; a command is found by typing it. */
async function openThreadSearchFromPalette(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard("{Control>}k{/Control}");
  const search = await screen.findByRole("combobox", {
    name: "Search threads, Projects and commands",
  });
  await waitFor(() => expect(search).toHaveFocus());
  await user.keyboard("Search threads");
  await user.click(await screen.findByRole("option", { name: /^Search threads/ }));
}

async function pickNewThreadProject(
  user: ReturnType<typeof userEvent.setup>,
  project: RegExp,
): Promise<void> {
  const list = await screen.findByRole("dialog", { name: "Start a thread in" });
  await user.click(within(list).getByRole("option", { name: project }));
}

/**
 * The host's answer to Home's open-issue read: one recent repository with one
 * issue nobody has picked up. Anything else is not this read's.
 */
function openIssueOnHome(url: string, init?: RequestInit): Response | undefined {
  if (!url.endsWith("/api/github/catalogue/reads")) return undefined;
  const request = JSON.parse(String(init?.body ?? "{}")) as { readonly kind?: string };
  if (request.kind === "recent-repositories") {
    return Response.json({
      kind: "recent-repositories",
      rows: [
        {
          nodeId: "R_octant",
          owner: "octant",
          name: "octant",
          visibility: "public",
          defaultBranch: "main",
          viewerPermission: "admin",
          capabilities: [],
        },
      ],
    });
  }
  if (request.kind === "issues") {
    return Response.json({
      kind: "issues",
      page: {
        rows: [
          {
            number: 42,
            title: "Fix the flaky login test",
            state: "open",
            author: "ada",
            createdAt: "2026-12-04T08:00:00.000Z",
            updatedAt: "2026-12-04T08:00:00.000Z",
            url: "https://github.com/octant/octant/issues/42",
          },
        ],
        sort: "updated-desc",
        hasNextPage: false,
        freshness: { status: "fresh" },
      },
    });
  }
  return undefined;
}

const firstSendDisk = useFirstSendDisk(createdChatThreadId, workThreadId);

/** What agents remember stands on a tab of its own on the Project's page. */
async function openProjectMemory(
  user: ReturnType<typeof userEvent.setup>,
  overview: HTMLElement,
): Promise<void> {
  await user.click(await within(overview).findByRole("tab", { name: /^Memory/ }));
}

describe("App", () => {
  it("keeps thread-pane inputs stable when only its parent renders again", async () => {
    paneBoundary.observing = true;
    // Navigator's read answers from memory and records the pane's render count
    // when it does. Left to the launch's own client, it is a request to a
    // closed port whose refusal could land after the wait below and rebuild
    // Zen's callbacks on the first re-render, which failed this test on CI.
    const navigator = navigatorAssistantClient({ count: 0 });
    const navigatorAnswer = { rendersBefore: -1 };
    try {
      const props = {
        shellClient: client(bootstrap()),
        chatClient: chats(),
        codeClient: codes(),
        contextClient: contextClient(),
        projectClient: projects(),
        providerClient: providers(),
        hostClient: hostClient() as never,
        isNarrow: false,
        launch: { serverUrl: "http://127.0.0.1:13773", windowId },
        projectWindowCapability,
        navigatorAssistantClient: {
          ...navigator,
          snapshot: async () => {
            const snapshot = await navigator.snapshot();
            navigatorAnswer.rendersBefore = paneBoundary.renders;
            return snapshot;
          },
        },
      };
      const view = render(<App {...props} />);
      await waitFor(() => {
        expect(paneBoundary.latest?.chatController.status).toBe("ready");
        expect(paneBoundary.latest?.codeController.status).toBe("ready");
        // Bootstrap readiness precedes its follow-up batch. Include that real
        // data arrival before measuring an otherwise quiet parent update.
        expect(paneBoundary.latest?.codeController.followUps.has(String(codeThreadId))).toBe(true);
        // So is Navigator's first answer, which the pane draws after it.
        expect(navigatorAnswer.rendersBefore).toBeGreaterThanOrEqual(0);
        expect(paneBoundary.renders).toBeGreaterThan(navigatorAnswer.rendersBefore);
      });
      const previous = paneBoundary.latest;
      if (previous === undefined) throw new Error("The pane must be mounted");
      for (let index = 0; index < 10; index += 1) {
        view.rerender(<App {...props} />);
        const current = paneBoundary.latest;
        if (current === undefined) throw new Error("The pane must stay mounted");
        expect(Object.keys(current)).toEqual(Object.keys(previous));
        for (const key of Object.keys(previous)) {
          expect(Reflect.get(current, key), key).toBe(Reflect.get(previous, key));
        }
      }
    } finally {
      paneBoundary.observing = false;
      paneBoundary.renders = 0;
      paneBoundary.latest = undefined;
    }
  });

  it("batches streamed Chat reply deltas so the Chat pane commits once per 50 ms beat", async () => {
    // The fake clock measures reply commits, not the nested workspace imports.
    await Promise.all([
      import("./environment/ChatThreadEnvironment"),
      import("./chat/ChatWorkspace"),
    ]);
    vi.useFakeTimers();
    let view: ReturnType<typeof render> | undefined;
    paneBoundary.observing = true;
    chatBoundary.observing = true;
    paneBoundary.renders = 0;
    try {
      const now = "2026-07-20T08:00:00.000Z";
      const turnId = "00000000-0000-4000-8000-000000000951";
      const attemptId = "00000000-0000-4000-8000-000000000953";
      const chunk = (index: number, text: string) => ({
        contentId: `00000000-0000-4000-8000-${String(960 + index).padStart(12, "0")}`,
        role: "assistant" as const,
        body: text,
        digest: "b".repeat(64),
        byteLength: text.length,
      });
      const reference = (item: ReturnType<typeof chunk>) => ({
        contentId: item.contentId,
        digest: item.digest,
        byteLength: item.byteLength,
      });
      const prompt = {
        contentId: "00000000-0000-4000-8000-000000000952",
        role: "user" as const,
        body: "?",
        digest: "a".repeat(64),
        byteLength: 1,
      };
      const initialChunk = chunk(0, "start");
      const baseChat = chats();
      const baseBootstrap = await baseChat.bootstrap();
      const threadRecord = baseBootstrap.threads[0];
      if (threadRecord === undefined) throw new Error("Missing chat thread fixture.");
      const snapshot = decodeChatThreadView({
        thread: threadRecord,
        turns: [
          {
            id: turnId,
            threadId: oldChatThreadId,
            sequence: 1,
            userMessageRef: {
              contentId: prompt.contentId,
              digest: prompt.digest,
              byteLength: prompt.byteLength,
            },
            attachmentIds: [],
            attempts: [
              {
                id: attemptId,
                turnId,
                threadId: oldChatThreadId,
                providerInstanceId: threadRecord.providerInstanceId,
                providerSessionId: "00000000-0000-4000-8000-000000000954",
                modelId: "model-a",
                contextManifestId: "00000000-0000-4000-8000-000000000955",
                outcome: "streaming",
                responseRefs: [reference(initialChunk)],
                citationIds: [],
                createdAt: now,
                updatedAt: now,
              },
            ],
            createdAt: now,
          },
        ],
        lastSequence: 1,
        contents: [prompt, initialChunk],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 0,
        followUpVersion: 0,
      });
      const streamReady = deferred<void>();
      const startBatch = deferred<void>();
      const batchDone = deferred<void>();
      const holdOpen = deferred<void>();
      const chatClient: ChatClient = {
        ...baseChat,
        thread: vi.fn(async () => snapshot),
        subscribe: vi.fn(async function* (_threadId, _cursor, signal: AbortSignal) {
          signal.addEventListener(
            "abort",
            () => {
              startBatch.resolve();
              holdOpen.resolve();
            },
            { once: true },
          );
          streamReady.resolve();
          await startBatch.promise;
          for (let index = 1; index <= 20; index += 1) {
            const delta = chunk(index, `-${index}`);
            yield decodeChatEventFrame({
              threadId: oldChatThreadId,
              sequence: index + 1,
              event: {
                kind: "attempt-response-appended",
                threadId: oldChatThreadId,
                turnId,
                attemptId,
                responseRef: reference(delta),
                updatedAt: now,
              },
              contents: [delta],
            });
          }
          batchDone.resolve();
          await holdOpen.promise;
        }),
      };
      const baseShell = chatShellBootstrap();
      const chatLayout = baseShell.workspace.layouts.chat;
      if (chatLayout.kind !== "pane") throw new Error("Expected the default Chat pane.");
      const shellBootstrap: ShellBootstrap = {
        ...baseShell,
        workspace: applyWorkspaceOperation(
          baseShell.workspace,
          decodeWorkspaceOperation({
            kind: "open-surface",
            mode: "chat",
            paneId: String(chatLayout.paneId),
            surface: {
              kind: "chat-thread",
              id: "00000000-0000-4000-8000-000000000831",
              threadId: oldChatThreadId,
              mode: "chat",
              title: "Older chat",
            },
          }),
        ),
      };
      view = render(
        <App
          shellClient={client(shellBootstrap)}
          chatClient={chatClient}
          codeClient={codes()}
          contextClient={contextClient()}
          projectClient={projects()}
          providerClient={providers()}
          hostClient={hostClient() as never}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectWindowCapability={projectWindowCapability}
        />,
      );
      await vi.waitFor(() => {
        expect(paneBoundary.latest?.chatController.status).toBe("ready");
        expect(paneBoundary.latest?.codeController.status).toBe("ready");
        expect(paneBoundary.latest?.codeController.followUps.has(String(codeThreadId))).toBe(true);
      });
      await act(() => vi.dynamicImportSettled());
      await vi.waitFor(() =>
        expect(chatBoundary.latest?.controller.activeView?.lastSequence).toBe(1),
      );
      await streamReady.promise;

      // Drain startup's deferred read-cursor notification before measuring
      // reply publication, with every timer owned by the same fake clock.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      const chatRendersBeforeBatch = chatBoundary.renders;
      const paneRendersBeforeBatch = paneBoundary.renders;
      startBatch.resolve();
      await batchDone.promise;
      await act(async () => {
        for (let tick = 0; tick < 30; tick += 1) await Promise.resolve();
      });
      expect(chatBoundary.renders - chatRendersBeforeBatch).toBe(0);
      expect(paneBoundary.renders - paneRendersBeforeBatch).toBe(0);
      expect(chatBoundary.latest?.controller.activeView?.lastSequence).toBe(1);

      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(chatBoundary.latest?.controller.activeView?.lastSequence).toBe(21);
      expect(chatBoundary.renders - chatRendersBeforeBatch).toBe(1);
      expect(paneBoundary.renders - paneRendersBeforeBatch).toBe(0);
      view.unmount();
    } finally {
      view?.unmount();
      vi.useRealTimers();
      paneBoundary.observing = false;
      paneBoundary.renders = 0;
      paneBoundary.latest = undefined;
      chatBoundary.observing = false;
      chatBoundary.renders = 0;
      chatBoundary.latest = undefined;
    }
  });

  it("opens a created Code task while the first provider turn is still starting", async () => {
    const user = userEvent.setup();
    const base = codes();
    const initial = await base.bootstrap();
    let createdThread = initial.threads[0];
    const pendingStart = deferred<Awaited<ReturnType<CodeClient["putEvidence"]>>>();
    const codeApi: CodeClient = {
      ...base,
      execute: vi.fn<CodeClient["execute"]>(async (command) => {
        if (command.kind === "prepare-code-project-checkout") {
          const checkout = initial.checkouts[0];
          if (checkout === undefined || createdThread === undefined)
            throw new Error("Missing fixture");
          return {
            kind: "checkout-prepared",
            bindingRevisionId: createdThread.bindingRevisionId,
            checkout,
          };
        }
        if (command.kind === "create-code-thread") {
          createdThread = command.thread;
          return { kind: "thread-created", thread: command.thread };
        }
        throw new Error(`Unexpected ${command.kind}`);
      }),
      putEvidence: vi.fn(() => pendingStart.promise),
      thread: vi.fn(async () => {
        const view = await base.thread(codeThreadId);
        if (createdThread === undefined) throw new Error("Missing thread");
        return { ...view, thread: createdThread };
      }),
    };
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Open immediately",
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Open immediately" }),
    ).toBeVisible();
    await waitFor(() => expect(codeApi.putEvidence).toHaveBeenCalled());
    expect(screen.queryByText("Starting the first turn…")).not.toBeInTheDocument();
  });

  it.each(["composer", "planner"] as const)(
    "moves managed-worktree progress below the first prompt from the %s",
    async (source) => {
      await Promise.all([
        import("./environment/CodeThreadEnvironment"),
        import("./code/CodeWorkspaceTab"),
        import("./code/CodeWorkspace"),
        import("./code/CodeOverview"),
        import("./projects/ProjectOverview"),
      ]);
      const user = userEvent.setup();
      const base = codes();
      const original = await base.thread(codeThreadId);
      const releaseCheckout = deferred<void>();
      const pendingStart = deferred<Awaited<ReturnType<CodeClient["putEvidence"]>>>();
      let view = original;
      const promptText = "Check the new branch";
      const promptEvidence = decodeCodeEvidenceReference({
        contentId: "90000000-0000-4000-8000-000000000002",
        digest: "a".repeat(64),
        byteLength: promptText.length,
      });
      const createdWorktree = (command: CreateManagedCodeThreadCommand) => {
        const checkout = decodeCodeCheckoutIdentity({
          ...original.checkout,
          kind: "managed-worktree",
          ownershipReceiptId: "90000000-0000-4000-8000-000000000001",
        });
        if (checkout.kind !== "managed-worktree") throw new Error("Expected a managed checkout");
        const thread = decodeCodeThread({
          ...original.thread,
          id: command.threadId,
          title: command.title,
        });
        view = { ...original, thread, checkout };
        return {
          kind: "managed-thread-created" as const,
          thread,
          checkout,
          provenance: {
            receiptId: checkout.ownershipReceiptId,
            mode: "local" as const,
            branch: "main",
            resolvedHead: "a".repeat(40),
          },
        };
      };
      const observedAt = original.checkout.observedAt;
      const planner = decodeCodePlannerView({
        designation: { kind: "none", projectId, updatedAt: observedAt },
        designationVersion: 0,
        proposals: [
          {
            proposal: {
              id: "70000000-0000-4000-8000-000000000003",
              projectId,
              plannerThreadId: codeThreadId,
              title: promptText,
              intent: promptText,
              proposedAt: observedAt,
              status: "pending",
            },
            proposalVersion: 2,
          },
        ],
      });
      const executePlannerProposal = vi.fn<NonNullable<CodeClient["executePlannerProposal"]>>(
        async (command) => {
          if (
            command.kind !== "confirm-planner-work-proposal" ||
            command.creation.kind !== "create-managed-code-thread"
          ) {
            throw new Error("Expected a managed worktree planner approval");
          }
          const review = planner.proposals[0];
          if (review === undefined) throw new Error("Expected a proposal");
          await releaseCheckout.promise;
          const creation = createdWorktree(command.creation);
          return {
            status: "confirmed",
            proposal: {
              ...review.proposal,
              status: "confirmed",
              resolvedAt: observedAt,
              createdThreadId: creation.thread.id,
            },
            creation,
          };
        },
      );
      const codeApi: CodeClient = {
        ...base,
        thread: vi.fn(async () => view),
        putEvidence: vi.fn(() => pendingStart.promise),
        executeOperation: vi.fn<CodeClient["executeOperation"]>(async (command, signal) =>
          command.kind === "start-provider-turn"
            ? { kind: "provider-turn-state", operationId: command.operationId, state: "running" }
            : base.executeOperation(command, signal),
        ),
        subscribeOperation: vi.fn(async function* () {}),
        ...(source === "planner"
          ? {
              readPlanner: async () => planner,
              executePlannerProposal,
              bootstrap: async () => {
                const result = await base.bootstrap();
                return {
                  ...result,
                  settings: {
                    ...result.settings,
                    defaultModel: {
                      providerInstanceId: decodeProviderInstanceId(
                        "90000000-0000-4000-8000-000000000001",
                      ),
                      modelId: decodeProviderModelId("gpt-5"),
                    },
                  },
                };
              },
            }
          : {}),
        execute: vi.fn<CodeClient["execute"]>(async (command, signal, progress) => {
          if (command.kind === "get-worktree-remote-facts")
            return { kind: "worktree-remote-facts-retrieved", projectId, facts: { remotes: [] } };
          if (command.kind === "list-code-worktree-refs")
            return { kind: "worktree-refs-listed", projectId, refs: [] };
          if (command.kind === "list-code-worktree-branch-names")
            return { kind: "worktree-branch-names-listed", projectId, names: [], truncated: false };
          if (command.kind === "prepare-code-project-checkout") {
            return {
              kind: "checkout-prepared",
              bindingRevisionId: original.thread.bindingRevisionId,
              checkout: original.checkout,
            };
          }
          if (command.kind !== "create-managed-code-thread") return base.execute(command, signal);
          progress?.({ phase: "source" });
          progress?.({ phase: "checkout", sourceMs: 42 });
          await releaseCheckout.promise;
          progress?.({ phase: "ready", checkoutMs: 83 });
          return createdWorktree(command);
        }),
      };
      const initial = codeDraftShellBootstrap(projectId);
      let shell = initial;
      let projectApi = projects();
      if (source === "planner") {
        const workspace = applyWorkspaceOperation(
          initial.workspace,
          decodeWorkspaceOperation({
            kind: "open-surface",
            mode: "code",
            paneId: String(initial.workspace.activePaneIds.code),
            surface: {
              kind: "project",
              id: "00000000-0000-4000-8000-000000000630",
              projectId,
              mode: "code",
              title: "Octant",
            },
          }),
        );
        shell = { ...initial, workspace, workspaceVersion: workspace.version };
        const projectFacts = projectBootstrap();
        projectApi = projects({
          ...projectFacts,
          active: projectFacts.active.map((project) =>
            project.type === "code"
              ? { ...project, newThreadWorkspace: "managed-worktree" }
              : project,
          ),
          availability: [{ projectId, status: "available", observedAt }],
        });
        vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
      }
      render(
        <App
          codeClient={codeApi}
          contextClient={contextClient()}
          hostClient={hostClient() as never}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projectApi}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(shell)}
        />,
      );
      // The planner's window puts its thread back; the composer's opens Home.
      if (source === "composer") await backFromLaunchHome(user);
      if (source === "planner") {
        // The page opens on its threads and says a proposal waits.
        await user.click(await screen.findByRole("button", { name: "Review" }, { timeout: 8000 }));
        await user.click(
          await screen.findByRole("button", { name: "Review and approve" }, { timeout: 8000 }),
        );
        const composer = within(
          await screen.findByRole("dialog", { name: "Approve coordinator proposal" }),
        );
        expect(
          composer.getByRole("button", { name: /^Where this thread works: New worktree/ }),
        ).toBeVisible();
        const approve = composer.getByRole("button", {
          name: "Approve and start described thread",
        });
        await waitFor(() => expect(approve).toBeEnabled());
        await user.click(approve);
        await waitFor(() => expect(executePlannerProposal).toHaveBeenCalledOnce());
        const pending = await composer.findByRole("list", { name: "Worktree setup stages" });
        expect(pending).toHaveTextContent("Check out filesPending");
        expect(codeApi.putEvidence).not.toHaveBeenCalled();
      } else {
        await user.click(await screen.findByRole("button", { name: /^Where this thread works/ }));
        await user.click(await screen.findByRole("radio", { name: /New worktree/ }));
        await user.keyboard("{Escape}");
        await user.type(screen.getByRole("textbox", { name: "First message" }), promptText);
        await user.click(screen.getByRole("button", { name: "Create thread" }));
        const draftProgress = await screen.findByRole("list", { name: "Worktree setup stages" });
        expect(draftProgress).toHaveTextContent("Done · 42 ms");
        expect(draftProgress).toHaveTextContent("Check out filesRunning");
      }

      releaseCheckout.resolve();
      const pane = await screen.findByRole("region", {
        name: "Workspace pane: Check the new branch",
      });
      const prompt = await within(pane).findByRole(
        "article",
        { name: "Your message" },
        { timeout: 8000 },
      );
      const progress = await within(pane).findByRole("list", { name: "Worktree setup stages" });
      expect(
        prompt.compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(progress).toHaveTextContent(
        source === "planner" ? "Check out filesDone" : "Done · 83 ms",
      );
      expect(prompt).toHaveTextContent(promptText);
      await waitFor(() =>
        expect(codeApi.putEvidence).toHaveBeenCalledExactlyOnceWith(view.thread.id, promptText),
      );
      const saved = [...firstSendDisk.values()][0]?.firstSend;
      if (source === "composer") {
        expect(saved).toMatchObject({
          mode: "code",
          threadId: view.thread.id,
          phase: "created",
          binding: view.checkout.id,
          operationId: expect.any(String),
        });
      }
      pendingStart.resolve(promptEvidence);
      await waitFor(() =>
        expect(codeApi.executeOperation).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: "start-provider-turn",
            threadId: view.thread.id,
            checkoutId: view.checkout.id,
            prompt: promptEvidence,
            ...(saved?.mode === "code" ? { operationId: saved.operationId } : {}),
          }),
        ),
      );
      await waitFor(() => expect(firstSendDisk.size).toBe(0));
      const ready = await within(pane).findByText("Worktree ready");
      expect(ready.closest("details")).not.toHaveAttribute("open");
    },
  );

  it.each(["attachment", "evidence", "acknowledgement"] as const)(
    "recovers a Code start after a lost %s without a second create or automatic turn",
    async (failure) => {
      const message =
        failure === "attachment" ? "See the attached pasted-text-1.txt." : "Open immediately";
      const conversationWindow = vi.fn(async (threadId: string) => ({
        threadId,
        turns: [] as Array<{
          operationId: string;
          checkoutId: string;
          providerInstanceId: string | undefined;
        }>,
      }));
      await Promise.all([
        import("./environment/CodeThreadEnvironment"),
        import("./code/CodeWorkspaceTab"),
        import("./code/CodeWorkspace"),
      ]);
      const user = userEvent.setup();
      const base = codes();
      const initial = await base.bootstrap();
      let createdThread = initial.threads[0];
      const codeApi: CodeClient = {
        ...base,
        bootstrap: vi.fn(async () => ({
          ...initial,
          threads: createdThread === undefined ? initial.threads : [createdThread],
        })),
        execute: vi.fn<CodeClient["execute"]>(async (command) => {
          if (command.kind === "prepare-code-project-checkout") {
            const checkout = initial.checkouts[0];
            if (checkout === undefined || createdThread === undefined)
              throw new Error("Missing fixture");
            return {
              kind: "checkout-prepared",
              bindingRevisionId: createdThread.bindingRevisionId,
              checkout,
            };
          }
          if (command.kind === "create-code-thread") {
            createdThread = command.thread;
            return { kind: "thread-created", thread: command.thread };
          }
          throw new Error(`Unexpected ${command.kind}`);
        }),
        putAttachment: vi.fn(async () => {
          throw new Error("Could not upload");
        }),
        putEvidence: vi.fn(async () => {
          if (failure === "evidence") throw new Error("Evidence storage unavailable");
          return decodeCodeEvidenceReference({
            contentId: crypto.randomUUID(),
            digest: "a".repeat(64),
            byteLength: message.length,
          });
        }),
        executeOperation: vi.fn(async () => {
          throw new Error("Connection lost");
        }),
        conversationWindow: conversationWindow as never,
        thread: vi.fn(async () => {
          const view = await base.thread(codeThreadId);
          if (createdThread === undefined) throw new Error("Missing thread");
          return { ...view, thread: createdThread };
        }),
      };
      const show = () =>
        render(
          <App
            codeClient={codeApi}
            contextClient={contextClient()}
            hostClient={hostClient() as never}
            isNarrow={false}
            launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
            projectClient={projects()}
            projectWindowCapability={projectWindowCapability}
            providerClient={providersWithToolModel()}
            shellClient={client(codeDraftShellBootstrap(projectId))}
          />,
        );
      const app = show();
      await backFromLaunchHome(user);
      const prompt = await screen.findByRole("textbox", { name: "First message" });
      if (failure === "attachment") {
        prompt.focus();
        fireEvent.paste(prompt, {
          clipboardData: {
            getData: (type: string) => (type === "text/plain" ? "x".repeat(40 * 1024) : ""),
            files: [],
            items: [],
            types: ["text/plain"],
          },
        });
        expect(await screen.findByText("pasted-text-1.txt")).toBeVisible();
      } else await user.type(prompt, message);
      await user.click(screen.getByRole("button", { name: "Create thread" }));
      expect(
        await screen.findByRole("region", { name: `Workspace pane: ${message}` }),
      ).toBeVisible();
      await act(() => vi.dynamicImportSettled());
      await screen.findByRole("button", {
        name: failure === "acknowledgement" ? "Check again" : "Restore draft",
      });
      app.unmount();
      show();
      if (failure === "acknowledgement") {
        const check = await screen.findByRole("button", { name: "Check again" });
        const receipt = [...firstSendDisk.values()][0]?.firstSend;
        if (receipt?.mode !== "code" || !receipt.binding) throw new Error("Missing Code receipt");
        expect(receipt.phase).toBe("sending");
        expect(codeApi.executeOperation).toHaveBeenCalledWith(
          expect.objectContaining({
            operationId: receipt.operationId,
            threadId: receipt.threadId,
            checkoutId: receipt.binding,
          }),
        );
        expect(conversationWindow).toHaveBeenCalledWith(receipt.threadId, {
          through: receipt.operationId,
          limit: 1,
        });
        expect(screen.queryByRole("button", { name: "Restore draft" })).toBeNull();
        conversationWindow.mockResolvedValue({
          threadId: receipt.threadId,
          turns: [
            {
              operationId: receipt.operationId,
              checkoutId: receipt.binding,
              providerInstanceId: receipt.providerInstanceId,
            },
          ],
        });
        await user.click(check);
        expect(await screen.findByRole("button", { name: "Open thread" })).toBeVisible();
        expect(codeApi.executeOperation).toHaveBeenCalledOnce();
        expect(
          vi
            .mocked(codeApi.execute)
            .mock.calls.filter(([command]) => command.kind === "create-code-thread"),
        ).toHaveLength(1);
        return;
      }
      if (failure === "attachment") {
        expect(codeApi.putEvidence).not.toHaveBeenCalled();
      } else expect(codeApi.putEvidence).toHaveBeenCalledOnce();
      const restore = await screen.findByRole("button", { name: "Restore draft" });
      expect(codeApi.executeOperation).not.toHaveBeenCalled();
      await user.click(restore);
      await waitFor(() =>
        expect([...firstSendDisk.values()]).toMatchObject([
          {
            location: {
              composerId: createdThread?.id,
              threadId: createdThread?.id,
              binding: createdThread?.checkoutId,
            },
            draft: {
              text: message,
              ...(failure === "attachment"
                ? { files: [{ name: "pasted-text-1.txt", size: 40 * 1024 }] }
                : { typed: true }),
            },
          },
        ]),
      );
      expect(
        vi
          .mocked(codeApi.execute)
          .mock.calls.filter(([command]) => command.kind === "create-code-thread"),
      ).toHaveLength(1);
      expect(codeApi.executeOperation).not.toHaveBeenCalled();
      expect(screen.queryByRole("article", { name: "Your message" })).not.toBeInTheDocument();
    },
  );

  it("starts a Code thread with ⌘↩ without opening it, and reports its refusal to the composer that stayed", async () => {
    const user = userEvent.setup();
    const base = codes();
    const initial = await base.bootstrap();
    let createdThread = initial.threads[0];
    const codeApi: CodeClient = {
      ...base,
      bootstrap: vi.fn(async () => ({
        ...initial,
        threads: createdThread === undefined ? initial.threads : [createdThread],
      })),
      execute: vi.fn<CodeClient["execute"]>(async (command) => {
        if (command.kind === "prepare-code-project-checkout") {
          const checkout = initial.checkouts[0];
          if (checkout === undefined || createdThread === undefined)
            throw new Error("Missing fixture");
          return {
            kind: "checkout-prepared",
            bindingRevisionId: createdThread.bindingRevisionId,
            checkout,
          };
        }
        if (command.kind === "create-code-thread") {
          createdThread = command.thread;
          return { kind: "thread-created", thread: command.thread };
        }
        throw new Error(`Unexpected ${command.kind}`);
      }),
      putEvidence: vi.fn(async () => {
        throw new Error("Evidence storage unavailable");
      }),
    };
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Stay right here");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "create-code-thread" }),
      ),
    );
    await waitFor(() => expect(codeApi.putEvidence).toHaveBeenCalled());
    // The first turn failed after the thread was made: the refusal is the
    // stayed composer's to show, in its own pill, not the draft's alert.
    expect(await screen.findByText("Couldn't start the thread.")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Workspace pane: Stay right here" })).toBeNull();
    expect([...firstSendDisk.values()]).toMatchObject([
      { firstSend: { mode: "code", phase: "created" }, draft: { text: "Stay right here" } },
    ]);
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("");
  });

  it("tells the user why a Code draft bound to a vanished Project cannot start, and creates nothing", async () => {
    const user = userEvent.setup();
    const codeApi = codesRecordingCreates();
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectsWithArchivedCodeProject()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeDraftShellBootstrap(otherProjectId))}
      />,
    );
    await backFromLaunchHome(user);

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Fix the parser");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(
      await screen.findByText(
        "The folder this draft was started in is no longer available. Choose another folder before starting the thread.",
      ),
    ).toBeVisible();
    // The active "Octant" Project must never stand in for the archived one.
    for (const [command] of codeApi.execute.mock.calls) {
      expect(String((command as { readonly kind: string }).kind)).not.toMatch(/^create-/);
    }
  });

  /**
   * A ready provider that reports only chat-only models offers no usable Code
   * model. The Code create paths must say so instead of falling back to the
   * first picker entry — which the picker itself marks unusable — and failing
   * only after the work exists.
   */
  it("starts the Code draft on the shared default rather than the first catalogued model", async () => {
    const user = userEvent.setup();
    const providerApi = providersWithToolModel();
    const catalog = await providerApi.bootstrap();
    const observed = catalog.observedStates[0];
    const first = observed?.models[0];
    if (observed === undefined || first === undefined) throw new Error("Missing provider fixture");
    const modelId = decodeProviderModelId("default-code-model");
    const codeApi = codesRecordingCreates();
    const codeBootstrap = await codeApi.bootstrap();
    render(
      <App
        codeClient={{
          ...codeApi,
          bootstrap: async () => ({
            ...codeBootstrap,
            settings: {
              ...codeBootstrap.settings,
              defaultModel: { providerInstanceId: observed.instanceId, modelId },
            },
          }),
        }}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={{
          ...providerApi,
          bootstrap: async () => ({
            ...catalog,
            observedStates: [
              {
                ...observed,
                models: [first, { ...first, id: modelId, displayName: "Default Code model" }],
              },
            ],
          }),
        }}
        shellClient={client(codeDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Use the configured default",
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "create-code-thread",
          thread: expect.objectContaining({ providerInstanceId: observed.instanceId, modelId }),
        }),
      ),
    );
  });

  it("starts a fresh Code thread on the default saved after onboarding", async () => {
    const user = userEvent.setup();
    const providerApi = providersWithToolModel();
    const catalog = await providerApi.bootstrap();
    const observed = catalog.observedStates[0];
    const first = observed?.models[0];
    if (observed === undefined || first === undefined) throw new Error("Missing provider fixture");
    const modelA = decodeProviderModelId("onboarding-model-a");
    const modelB = decodeProviderModelId("settings-model-b");
    const providerClient = {
      ...providerApi,
      bootstrap: vi.fn(async () => ({
        ...catalog,
        observedStates: [
          {
            ...observed,
            models: [
              { ...first, id: modelA, displayName: "Model A" },
              { ...first, id: modelB, displayName: "Model B" },
            ],
          },
        ],
      })),
    };
    const codeApi = codesRecordingCreates();
    const initialCode = await codeApi.bootstrap();
    const checkout = initialCode.checkouts[0];
    if (checkout === undefined) throw new Error("Missing checkout fixture");
    let codeSettings = { ...initialCode.settings, requireGitRepository: false };
    const execute = vi.fn<CodeClient["execute"]>(async (command) => {
      if (command.kind === "update-code-settings") {
        codeSettings = {
          ...codeSettings,
          ...(command.defaultModel === undefined || command.defaultModel === null
            ? {}
            : { defaultModel: command.defaultModel }),
          defaultExecutionPolicy: command.defaultExecutionPolicy,
          defaultPermissionPersistence: command.defaultPermissionPersistence,
          ...(command.defaultAutoApprove === undefined
            ? {}
            : { defaultAutoApprove: command.defaultAutoApprove }),
          version: (command.expectedVersion + 1) as typeof codeSettings.version,
        };
        return { kind: "settings-updated", settings: codeSettings };
      }
      if (command.kind === "prepare-code-project-checkout") {
        return {
          kind: "checkout-prepared",
          bindingRevisionId: decodeBindingRevisionId("30000000-0000-4000-8000-000000000099"),
          checkout,
        };
      }
      if (command.kind === "create-code-thread")
        return { kind: "thread-created", thread: command.thread };
      throw new Error(`Unhandled ${command.kind}`);
    });
    const codeClient = {
      ...codeApi,
      bootstrap: vi.fn(async () => ({ ...initialCode, settings: codeSettings })),
      execute,
    };
    const initialShell = codeShellBootstrap();
    const shellClient = client({
      ...initialShell,
      settings: { ...initialShell.settings, firstRunOnboarding: "pending" },
    });

    const projectCatalog = projectBootstrap();
    render(
      <App
        codeClient={codeClient}
        contextClient={contextClient()}
        hostClient={firstRunComputer()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({
          ...projectCatalog,
          active: projectCatalog.active.map((project) => ({
            ...project,
            repositoryHost: "github.com",
          })),
        })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerClient}
        shellClient={shellClient}
      />,
    );

    const onboarding = await screen.findByRole("dialog", { name: "Welcome to Octant" });
    await user.click(await within(onboarding).findByRole("button", { name: "Change Model" }));
    await user.click(await screen.findByRole("option", { name: /Model A/ }));
    await user.click(within(onboarding).getByRole("button", { name: /^Providers / }));
    await user.click(within(onboarding).getByRole("button", { name: "Set up a provider" }));
    const account = await screen.findByRole("dialog", { name: "Add provider" });
    await user.click(within(account).getByRole("button", { name: "Cancel" }));
    await user.click(await within(onboarding).findByText("How providers work"));
    await user.click(await within(onboarding).findByRole("button", { name: "Provider settings" }));
    await user.click(await screen.findByRole("button", { name: "Threads" }));
    await user.click(
      screen.getByRole("button", { name: "Default provider and model for general threads" }),
    );
    await user.click(await screen.findByRole("option", { name: /Model B/ }));
    await leaveSettings(user);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Settings" })).toBeNull());

    const returnedOnboarding = await screen.findByRole("dialog", { name: "Welcome to Octant" });
    expect(within(returnedOnboarding).getByText("No Project")).toBeVisible();
    await user.click(within(returnedOnboarding).getByRole("button", { name: "Change Project" }));
    const folderPicker = within(returnedOnboarding).queryByRole("combobox", {
      name: "First thread folder",
    });
    if (folderPicker) await user.click(folderPicker);
    await user.click(
      await screen.findByRole(folderPicker ? "option" : "radio", { name: "Octant" }),
    );
    await user.click(within(returnedOnboarding).getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByText("Check capabilities"));
    await user.click(screen.getByRole("button", { name: "Check now" }));
    // A fallback host is also present on repositories with no remotes.
    expect(screen.getByText("Git remote").nextElementSibling).toHaveTextContent("Not reported");
    await user.click(await screen.findByText("Choose a first message"));
    await user.click(screen.getByRole("button", { name: "Map the codebase" }));
    await user.click(await screen.findByRole("button", { name: "Start a thread" }));
    await act(() => vi.dynamicImportSettled());
    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await waitFor(() =>
      expect(prompt).toHaveValue(
        "Map this codebase. Show the main entry points, how the parts fit together and which files to read first.",
      ),
    );
    expect(execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "create-code-thread" }),
    );
    await user.clear(prompt);
    await user.type(prompt, "Use the updated default");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "create-code-thread",
          thread: expect.objectContaining({
            providerInstanceId: observed.instanceId,
            modelId: modelB,
          }),
        }),
      ),
    );
  });

  function firstRunComputer(platform: "darwin" | "win32" = "darwin") {
    return {
      list: vi.fn(async () => [
        {
          hostId: LOCAL_HOST_ID,
          displayName: "This computer",
          health: "healthy" as const,
          capabilities: ["chat", "work", "code"],
          platform,
        },
      ]),
    };
  }

  async function firstRunWithoutFolder(
    options: {
      readonly gitRequired?: boolean;
      readonly platform?: "darwin" | "win32";
      readonly hostUnread?: boolean;
      readonly projectsUnread?: boolean;
    } = {},
  ) {
    const codeApi = codes();
    const initialCode = await codeApi.bootstrap();
    const settings = {
      ...initialCode.settings,
      requireGitRepository: options.gitRequired === true,
    };
    vi.mocked(codeApi.bootstrap).mockResolvedValue({ ...initialCode, settings });
    vi.mocked(codeApi.execute).mockImplementation(async (command) => {
      if (command.kind !== "update-code-settings") throw new Error(`Unexpected ${command.kind}`);
      return { kind: "settings-updated", settings };
    });
    const computer = firstRunComputer(options.platform);
    if (options.hostUnread) computer.list.mockRejectedValue(new Error("Host unavailable"));
    const projectApi = projects({ ...projectBootstrap(), active: [], availability: [] });
    if (options.projectsUnread)
      vi.mocked(projectApi.bootstrap).mockRejectedValue(new Error("Projects unavailable"));
    const createScratchProject = vi.fn();
    const initialShell = bootstrap();
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        hostClient={computer}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={{ ...projectApi, createScratchProject }}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({
          ...initialShell,
          settings: { ...initialShell.settings, firstRunOnboarding: "pending" },
        })}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Welcome to Octant" });
    await waitFor(() => expect(computer.list).toHaveBeenCalled());
    await act(() => vi.dynamicImportSettled());
    return { setup: within(dialog), createScratchProject, codeApi };
  }

  it("opens a No Project draft from first run without creating a folder or sending a turn", async () => {
    const { setup, createScratchProject, codeApi } = await firstRunWithoutFolder();
    await userEvent.click(await setup.findByRole("button", { name: "Start a thread" }));
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByRole("button", { name: "Project: No Project" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("");
    expect(screen.queryByRole("dialog", { name: "Welcome to Octant" })).toBeNull();
    expect(createScratchProject).not.toHaveBeenCalled();
    expect(codeApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "create-code-thread" }),
    );
  });

  it.each([
    { reason: "Git is required", options: { gitRequired: true } },
    { reason: "the host runs Windows", options: { platform: "win32" } },
    { reason: "the host could not be read", options: { hostUnread: true } },
    { reason: "the Project list could not be read", options: { projectsUnread: true } },
  ] as const)("still asks for a folder in first run when $reason", async ({ options }) => {
    const { setup } = await firstRunWithoutFolder(options);
    expect(await setup.findByRole("heading", { name: "Needs a Project" })).toBeVisible();
    expect(setup.getByRole("button", { name: "Choose a folder…" })).toBeVisible();
    expect(setup.queryByRole("button", { name: "Start a thread" })).toBeNull();
  });

  it("keeps Chat's model choice when switching from a Code draft with its own default", async () => {
    const user = userEvent.setup();
    chooseProjectTree();
    const providerApi = providersWithToolModel();
    const catalog = await providerApi.bootstrap();
    const observed = catalog.observedStates[0];
    const first = observed?.models[0];
    if (observed === undefined || first === undefined) throw new Error("Missing provider fixture");
    const chatModelId = decodeProviderModelId("chat-draft-model");
    const codeModelId = decodeProviderModelId("code-draft-model");
    const providerClient = {
      ...providerApi,
      bootstrap: async () => ({
        ...catalog,
        observedStates: [
          {
            ...observed,
            models: [
              first,
              { ...first, id: chatModelId, displayName: "Chat draft model" },
              { ...first, id: codeModelId, displayName: "Code draft model" },
            ],
          },
        ],
      }),
    };
    const codeApi = codesRecordingCreates();
    const codeBootstrap = await codeApi.bootstrap();
    const codeClient = {
      ...codeApi,
      bootstrap: async () => ({
        ...codeBootstrap,
        settings: {
          ...codeBootstrap.settings,
          defaultModel: { providerInstanceId: observed.instanceId, modelId: codeModelId },
        },
      }),
    };
    const chatApi = chats();
    const chatBootstrap = await chatApi.bootstrap();
    const chatClient = {
      ...chatApi,
      bootstrap: async () => ({
        ...chatBootstrap,
        settings: {
          ...chatBootstrap.settings,
          defaultProviderInstanceId: observed.instanceId,
          defaultModelId: chatModelId,
        },
      }),
    };
    render(
      <App
        chatClient={chatClient}
        codeClient={codeClient}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerClient}
        shellClient={client(codeDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);

    await screen.findByRole("textbox", { name: "First message" });
    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    const draft = await screen.findByRole("region", { name: "New thread" });
    await user.type(
      within(draft).getByRole("textbox", { name: "First message" }),
      "Keep Chat's choice",
    );
    await user.click(within(draft).getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(chatApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "change-chat-provider",
          providerInstanceId: observed.instanceId,
          modelId: chatModelId,
        }),
      ),
    );
  });

  it("shows first run the Code default, not Chat's, while the window is in Chat", async () => {
    const user = userEvent.setup();
    const providerApi = providersWithToolModel();
    const catalog = await providerApi.bootstrap();
    const observed = catalog.observedStates[0];
    const first = observed?.models[0];
    if (observed === undefined || first === undefined) throw new Error("Missing provider fixture");
    const chatModelId = decodeProviderModelId("chat-default-model");
    const codeModelId = decodeProviderModelId("code-default-model");
    const providerClient = {
      ...providerApi,
      bootstrap: async () => ({
        ...catalog,
        observedStates: [
          {
            ...observed,
            models: [
              first,
              { ...first, id: chatModelId, displayName: "Chat default model" },
              { ...first, id: codeModelId, displayName: "Code default model" },
            ],
          },
        ],
      }),
    };
    const codeApi = codesRecordingCreates();
    const codeBootstrap = await codeApi.bootstrap();
    const codeClient = {
      ...codeApi,
      bootstrap: async () => ({
        ...codeBootstrap,
        settings: {
          ...codeBootstrap.settings,
          defaultModel: { providerInstanceId: observed.instanceId, modelId: codeModelId },
        },
      }),
    };
    const chatApi = chats();
    const chatBootstrap = await chatApi.bootstrap();
    const chatClient = {
      ...chatApi,
      bootstrap: async () => ({
        ...chatBootstrap,
        settings: {
          ...chatBootstrap.settings,
          defaultProviderInstanceId: observed.instanceId,
          defaultModelId: chatModelId,
        },
      }),
    };
    const initialShell = bootstrap();
    render(
      <App
        chatClient={chatClient}
        codeClient={codeClient}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerClient}
        shellClient={client({
          ...initialShell,
          settings: { ...initialShell.settings, firstRunOnboarding: "pending" },
        })}
      />,
    );

    const onboarding = await screen.findByRole("dialog", { name: "Welcome to Octant" });
    await user.click(await within(onboarding).findByRole("button", { name: "Change Model" }));
    expect(await screen.findByRole("option", { name: /Code default model/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("option", { name: /Chat default model/ })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("reports no usable Code model instead of starting a turn on a chat-only model", async () => {
    const user = userEvent.setup();
    const codeApi = codesRecordingCreates();
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithChatOnlyModel()}
        shellClient={client(codeDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Refactor the parser");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(
      await screen.findByText(
        "No provider is available. Configure a provider before starting a thread.",
      ),
    ).toBeVisible();
    for (const [command] of codeApi.execute.mock.calls) {
      expect(String((command as { readonly kind: string }).kind)).not.toMatch(/^create-/);
    }
  });

  it("renders the authoritative Code conversation and thread navigation", async () => {
    const codeApi = codes();
    render(
      <App
        chatClient={chats()}
        codeClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5_000 }),
    ).toBeVisible();
    const projectsDestination = screen.getByRole("button", { name: "Projects" });
    expect(projectsDestination).toBeVisible();
    await userEvent.click(projectsDestination);
    const directory = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(".projects-directory");
      if (element === null) throw new Error("Expected the Projects directory.");
      return element;
    });
    expect(within(directory).getByRole("button", { name: /Octant, Project/ })).toBeVisible();
    expect(codeApi.thread).toHaveBeenCalledWith(codeThreadId, expect.any(AbortSignal));
    expect(codeApi.subscribe).toHaveBeenCalledWith(codeThreadId, 0, expect.any(AbortSignal));
  });

  it("collapses the sidebar to its icon rail and brings it back from the rail", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5_000 }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Show sidebar" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).not.toBeInTheDocument();
    const rail = screen.getByRole("complementary", { name: "Octant sidebar, collapsed" });
    expect(within(rail).getByRole("button", { name: /^Inbox\b/ })).toBeVisible();
    // Show sidebar is one of the window's own controls, not the rail's, and only once.
    expect(within(rail).queryByRole("button", { name: "Show sidebar" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Show sidebar" })).toHaveLength(1);
    expect(globalThis.localStorage.getItem("octant.shell.sidebar-collapsed.v1")).toBe("true");
    // One control with two names: it stays where it was and keeps the focus.
    expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    expect(globalThis.localStorage.getItem("octant.shell.sidebar-collapsed.v1")).toBeNull();
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toHaveFocus();

    // Dragging the sidebar's edge shut is the same hidden state as the button's.
    const separator = screen.getByRole("separator", { name: "Resize navigation sidebar" });
    Object.assign(separator, {
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
      setPointerCapture: vi.fn(),
    });
    fireEvent.pointerDown(separator, { button: 0, clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(separator, { clientX: 10, pointerId: 1 });
    fireEvent.pointerUp(separator, { clientX: 10, pointerId: 1 });
    expect(screen.getByRole("complementary", { name: "Octant sidebar, collapsed" })).toBeVisible();
    expect(globalThis.localStorage.getItem("octant.shell.sidebar-collapsed.v1")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    expect(globalThis.localStorage.getItem("octant.shell.sidebar-collapsed.v1")).toBeNull();
  });

  it.each([
    { iconRail: "always" as const, rail: true },
    { iconRail: "rail" as const, rail: true },
    { iconRail: "hidden" as const, rail: false },
  ])(
    "shows Search and New thread beside Forward when the sidebar is hidden, under every Icon rail choice, and never twice: $iconRail",
    async ({ iconRail, rail }) => {
      const user = userEvent.setup();
      const shell = codeShellBootstrap();
      render(
        <App
          chatClient={chats()}
          codeClient={codes()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client({
            ...shell,
            settings: { ...shell.settings, sidebarCollapsedPresentation: iconRail },
          })}
        />,
      );

      expect(
        await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5000 }),
      ).toBeVisible();
      const cluster = screen.getByRole("group", { name: "Window controls" });
      const names = () =>
        within(cluster)
          .getAllByRole("button")
          .map((button) => button.getAttribute("aria-label"));
      const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
      expect(sidebar).toContainElement(composeButton("New thread"));
      expect(within(sidebar).getByRole("button", { name: "Search threads" })).toBeVisible();
      expect(screen.queryByLabelText(/^Workspace mode/)).toBeNull();
      expect(names()).toEqual(["Hide sidebar", "Back", "Forward"]);

      await user.click(within(cluster).getByRole("button", { name: "Hide sidebar" }));
      expect(document.querySelector(".sidebar-rail") !== null).toBe(rail);
      expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
      expect(screen.queryByLabelText(/^Workspace mode/)).toBeNull();
      expect(names()).toEqual([
        "Show sidebar",
        "Back",
        "Forward",
        "Search",
        "New coordinator",
        "New thread",
      ]);
      for (const name of [
        "Show sidebar",
        "Back",
        "Forward",
        "Search",
        "New thread",
        "New coordinator",
      ]) {
        expect(screen.getAllByRole("button", { name }), name).toHaveLength(1);
      }
      await user.click(within(cluster).getByRole("button", { name: "Search" }));
      expect(await screen.findByRole("dialog", { name: "Search threads" })).toBeVisible();
    },
  );

  it("keeps one sidebar of threads and Projects when opening a different kind of thread", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats({ threadProjectId: otherProjectId })}
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5000 });
    const sidebar = () => within(screen.getByRole("complementary", { name: "Octant sidebar" }));
    const chat = await sidebar().findByRole("button", { name: /Older chat/ });
    expect(sidebar().getByRole("button", { name: /Controller foundation/ })).toBeVisible();
    for (const project of ["Octant", "Strategy Docs", "Planning"]) {
      expect(sidebar().getByRole("button", { name: `New thread in ${project}` })).toBeVisible();
    }
    await user.click(chat);
    expect(await screen.findByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    expect(sidebar().getByRole("button", { name: "New thread" })).toBeVisible();
    expect(sidebar().queryByRole("button", { name: "New chat" })).toBeNull();
    await user.click(sidebar().getByRole("button", { name: /Controller foundation/ }));
    expect(await screen.findByRole("region", { name: "Thread conversation" })).toBeVisible();
  });

  async function toggleCoordinators(
    user: ReturnType<typeof userEvent.setup>,
    sidebar: HTMLElement,
  ) {
    await user.click(within(sidebar).getByRole("button", { name: /Project view filters/ }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Only coordinators" }));
    await user.keyboard("{Escape}");
  }

  it("filters coordinators without changing the open thread or the New thread action", async () => {
    const user = userEvent.setup();
    const api = codes();
    const base = await api.bootstrap();
    const view = await api.thread(codeThreadId);
    const coordinator = decodeCodeThread({
      ...view.thread,
      id: "00000000-0000-4000-8000-000000000893",
      title: "Release train",
      coordinator: true,
    });
    const threads = [...base.threads, coordinator];
    render(
      <App
        chatClient={chats()}
        codeClient={{
          ...api,
          bootstrap: async () => ({ ...base, threads }),
          navigation: async () => ({ threads, activity: [] }) as never,
        }}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    const page = await screen.findByRole(
      "region",
      { name: "Thread conversation" },
      { timeout: 5000 },
    );
    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    const row = (title: string) =>
      within(sidebar).queryByRole("button", { name: new RegExp(title) });
    await waitFor(() => expect(row("Release train")).not.toBeNull());
    expect(row("Controller foundation")).not.toBeNull();

    await waitFor(() => expect(row("Older chat")).not.toBeNull());
    await toggleCoordinators(user, sidebar);
    expect(row("Release train")).not.toBeNull();
    expect(row("Controller foundation")).toBeNull();
    expect(page).toBeVisible();
    expect(row("Older chat")).toBeNull();
    await toggleCoordinators(user, sidebar);
    expect(row("Controller foundation")).not.toBeNull();
    expect(page).toBeVisible();
    await toggleCoordinators(user, sidebar);
    await user.click(within(sidebar).getByRole("button", { name: "New thread" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByText("Octant"),
    );
    await screen.findByRole("textbox", { name: "First message" });
    expect(screen.queryByRole("heading", { name: "New coordinator" })).not.toBeInTheDocument();
    await user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("combobox", {
      name: "Search threads, Projects and commands",
    });
    await waitFor(() => expect(search).toHaveFocus());
    await user.keyboard("New coordinator{Enter}");
    const picker = await screen.findByRole("dialog", { name: "Start a coordinator in" });
    expect(within(picker).queryByRole("option", { name: /No Project/ })).toBeNull();
    expect(within(picker).queryByRole("option", { name: /Strategy Docs|Planning/ })).toBeNull();
    await user.click(within(picker).getByText("Octant"));
    expect(await screen.findByRole("heading", { name: "New coordinator" })).toBeVisible();
  });

  it("offers a server Project directly in New thread and opens its bound draft", async () => {
    const user = userEvent.setup();
    serverProjectsStub.projects = [
      {
        projectId: decodeProjectId("00000000-0000-4000-8000-0000000008a1"),
        name: "Build box",
        location: "devbox:/srv/app",
        serverName: "devbox",
        folder: "/srv/app",
      },
    ];
    try {
      render(
        <App
          codeClient={codes()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(codeShellBootstrap())}
        />,
      );
      await user.click(await findComposeButton("New thread"));
      const picker = await screen.findByRole("dialog", { name: "Start a thread in" });
      const row = within(picker).getByRole("option", { name: /Build box/ });
      expect(row).toHaveTextContent("devbox · app");
      await user.click(row);
      expect(await screen.findByRole("button", { name: "Project: Build box" })).toBeVisible();
    } finally {
      serverProjectsStub.projects = [];
    }
  });

  it("applies the coordinator filter to server Projects as well", async () => {
    const user = userEvent.setup();
    const api = codes();
    const base = await api.bootstrap();
    const view = await api.thread(codeThreadId);
    const serverProjectId = "00000000-0000-4000-8000-0000000008a1";
    serverProjectsStub.projects = [
      {
        projectId: decodeProjectId(serverProjectId),
        name: "Build box",
        location: "devbox:/srv/app",
      },
    ];
    try {
      const onServer = (title: string, id: string, extra: object) =>
        decodeCodeThread({
          ...view.thread,
          id,
          title,
          projectId: serverProjectId,
          ...extra,
        });
      const threads = [
        ...base.threads,
        onServer("Remote coordinator", "00000000-0000-4000-8000-0000000008a2", {
          coordinator: true,
        }),
        onServer("Remote ordinary", "00000000-0000-4000-8000-0000000008a3", {}),
      ];
      render(
        <App
          chatClient={chats()}
          codeClient={{
            ...api,
            bootstrap: async () => ({ ...base, threads }),
            navigation: async () => ({ threads, activity: [] }) as never,
          }}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(codeShellBootstrap())}
        />,
      );

      const sidebar = await screen.findByRole("complementary", { name: "Octant sidebar" });
      const servers = await within(sidebar).findByRole("region", { name: "On your servers" });
      await waitFor(() => expect(within(servers).queryByText("Remote ordinary")).not.toBeNull());

      await toggleCoordinators(user, sidebar);
      expect(within(servers).queryByText("Remote coordinator")).not.toBeNull();
      expect(within(servers).queryByText("Remote ordinary")).toBeNull();
    } finally {
      serverProjectsStub.projects = [];
    }
  });

  it("can clear the coordinator filter even when no coordinators match", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        workThreadClient={emptyWorkThreads()}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    const sidebar = await screen.findByRole("complementary", { name: "Octant sidebar" });
    const ordinary = () => within(sidebar).queryByRole("button", { name: /Controller foundation/ });
    await waitFor(() => expect(ordinary()).not.toBeNull());
    await toggleCoordinators(user, sidebar);
    expect(ordinary()).toBeNull();
    expect(within(sidebar).getByText(/No threads match/)).toBeVisible();
    await user.click(
      within(sidebar).getByRole("button", { name: /Project view filters, 1 active/ }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Reset filters" }));
    await waitFor(() => expect(ordinary()).not.toBeNull());
  });

  it("focuses the sidebar's thread search on Mod+Shift+K, and opens the full search while the sidebar is hidden", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5_000 }),
    ).toBeVisible();
    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    expect(within(sidebar).queryByRole("combobox", { name: "Search threads" })).toBeNull();
    const searchKey = async () => {
      await user.keyboard("{Control>}{Shift>}K{/Shift}{/Control}");
    };

    await searchKey();
    const field = within(sidebar).getByRole("combobox", { name: "Search threads" });
    expect(field).toHaveFocus();
    expect(screen.queryByRole("dialog", { name: "Search threads" })).toBeNull();

    // The palette keeps Mod+K.
    field.blur();
    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("dialog", { name: "Command palette" })).toBeVisible();
    await user.keyboard("{Escape}");

    await user.keyboard("{Control>}\\{/Control}");
    expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
    await searchKey();
    expect(await screen.findByRole("dialog", { name: "Search threads" })).toBeVisible();
  });

  it("moves focus to the sidebar control when the control that had it leaves with the sidebar's chord, and otherwise leaves it", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5_000 }),
    ).toBeVisible();
    const cluster = screen.getByRole("group", { name: "Window controls" });
    const toggle = async () => {
      await user.keyboard("{Control>}\\{/Control}");
    };

    // Shown, the sidebar's list offers Search and New thread, so the window's
    // own leave: their focus fell to the page's body, and Tab began again at the
    // window's first control.
    for (const leaving of ["Search", "New thread"]) {
      await toggle();
      within(cluster).getByRole("button", { name: leaving }).focus();
      await toggle();
      expect(within(cluster).queryByRole("button", { name: leaving }), leaving).toBeNull();
      expect(within(cluster).getByRole("button", { name: "Hide sidebar" }), leaving).toHaveFocus();
    }

    // Hidden, the list itself leaves, and its head's search field with it.
    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    await user.click(within(sidebar).getByRole("button", { name: "Search threads" }));
    within(sidebar).getByRole("combobox", { name: "Search threads" }).focus();
    await toggle();
    expect(within(cluster).getByRole("button", { name: "Show sidebar" })).toHaveFocus();

    // What stays keeps it, and focus nobody placed is not taken up.
    const control = within(cluster).getByRole("button", { name: "Show sidebar" });
    control.blur();
    await toggle();
    expect(document.body).toHaveFocus();
    const composer = screen.getByRole("textbox", { name: "Follow-up message" });
    composer.focus();
    await toggle();
    expect(composer).toHaveFocus();
    await toggle();
    expect(composer).toHaveFocus();
  });

  it("lets the narrow sidebar overlay be dismissed and restored", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        isNarrow
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    expect(await screen.findByRole("button", { name: "Hide sidebar" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
  });

  it("closes the phone drawer when the dimmed page behind it is tapped", async () => {
    const user = userEvent.setup();
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(max-width: 680px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      render(
        <App
          chatClient={chats()}
          codeClient={codes()}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(codeShellBootstrap())}
        />,
      );

      await user.click(await screen.findByRole("button", { name: "Show sidebar" }));
      expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
      // The scrim is the frame's own ::after, so a tap on it lands on the frame.
      const frame = document.querySelector(".shell-frame");
      if (frame === null) throw new Error("the shell frame did not render");
      await user.pointer({ keys: "[MouseLeft]", target: frame });
      expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();

      // The window's controls stand over the page, not in the drawer. A press
      // on Hide sidebar is not a tap on the page behind: closed by the press,
      // the same click then opened the drawer again.
      await user.click(screen.getByRole("button", { name: "Show sidebar" }));
      expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Hide sidebar" }));
      expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
      expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveFocus();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("keeps Plugins off the sidebar and opens its Settings page from the command palette", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5_000 }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "More destinations" }));
    await screen.findByRole("menuitem", { name: "Customize sidebar" });
    expect(screen.queryByRole("menuitem", { name: "Plugins" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("combobox", {
      name: "Search threads, Projects and commands",
    });
    await waitFor(() => expect(search).toHaveFocus());
    await user.keyboard("Plugins{Enter}");

    // Skills and extensions have a real Settings section, so the entry opens it
    // rather than a placeholder explaining where the surface would be.
    expect(await screen.findByRole("navigation", { name: "Settings sections" })).toBeVisible();
    expect(document.querySelector(".rail-placeholder")).toBeNull();
  });

  it("uses the resolved Chat client when the global Archive opens", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/chat/archived")) {
        return new Response(JSON.stringify({ threads: [archivedChatThread()] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const canvasResponse = canvasFetchPassthrough(url);
      if (canvasResponse !== undefined) return canvasResponse;
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <App
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));

    expect(await screen.findByRole("heading", { name: "Archive" })).toBeVisible();
    expect(await screen.findByText("Retired chat")).toBeVisible();
    expect(screen.getByLabelText("Filter archive by Project")).toBeVisible();
    expect(screen.queryByText("Chat")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/chat/archived?limit=50"),
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("asks for a launch from the desktop app or `octant web` when the address is typed, and asks the host nothing", async () => {
    const originalHref = window.location.href;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      throw new Error(`unexpected fetch ${typeof input === "string" ? input : input.toString()}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      window.sessionStorage.clear();
      window.history.replaceState(null, "", `${window.location.origin}/`);
      render(
        <App
          chatClient={chats()}
          codeClient={codes()}
          projectClient={projects()}
          providerClient={providers()}
          shellClient={client(codeShellBootstrap())}
        />,
      );
      expect(
        await screen.findByText("Open Octant from the desktop app or run `octant web`"),
      ).toBeVisible();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      window.history.replaceState(null, "", originalHref);
    }
  });

  it("opens a browser session from a one-time launch link and removes the token from the address bar", async () => {
    const browserCapability = `${"C".repeat(42)}A`;
    const launchToken = `${"T".repeat(42)}A`;
    const originalHref = window.location.href;
    let addressAtExchange: string | undefined;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/shell/launch-session")) {
        addressAtExchange = window.location.href;
        return new Response(JSON.stringify({ windowId, capability: browserCapability }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const canvasResponse = canvasFetchPassthrough(url);
      if (canvasResponse !== undefined) {
        return canvasResponse;
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      window.sessionStorage.clear();
      window.history.replaceState(
        null,
        "",
        `${window.location.origin}/#launchToken=${launchToken}`,
      );
      render(
        <App
          chatClient={chats()}
          codeClient={codes()}
          projectClient={projects()}
          providerClient={providers()}
          shellClient={client(codeShellBootstrap())}
        />,
      );
      expect(
        await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
      ).toBeVisible();
      expect(fetchMock).toHaveBeenCalledWith(
        new URL("/api/shell/launch-session", window.location.origin),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ launchToken }),
        }),
      );
      expect(addressAtExchange).not.toContain(launchToken);
      expect(window.location.href).not.toContain(launchToken);
    } finally {
      vi.unstubAllGlobals();
      window.history.replaceState(null, "", originalHref);
    }
  });

  it("refuses to send the window capability over plain HTTP to a host off loopback, and says so", async () => {
    const originalHref = window.location.href;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      throw new Error(`unexpected fetch ${typeof input === "string" ? input : input.toString()}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(
      null,
      "",
      `/?serverUrl=${encodeURIComponent("http://192.168.1.5:13773")}`,
    );
    try {
      render(<App />);
      expect(
        await screen.findByText(
          "Octant refuses to send this window's capability over plain HTTP to 192.168.1.5:13773. Open Octant over https://, or on this computer's loopback address.",
        ),
      ).toBeVisible();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      window.history.replaceState(null, "", originalHref);
    }
  });

  it("fails closed before rendering the shell when an injected capability is invalid", () => {
    render(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectWindowCapability="invalid"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Octant could not open this window" }),
    ).toBeVisible();
    expect(screen.queryByRole("main", { name: "Octant workspace" })).not.toBeInTheDocument();
  });

  it("keeps Chat free of generic right and bottom tool panels", async () => {
    render(
      <App
        chatClient={chats()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );
    await screen.findByRole("heading", { name: "Exact created chat" });
    expect(screen.queryByRole("button", { name: /Right sidebar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /bottom panel/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).not.toBeInTheDocument();
  });

  it("opens a mentioned pull request in the browser from Chat, which has no pull-request pane", async () => {
    // The mention chip is its own chunk; a cold transform of it can outlast a query's wait.
    await import("./transcript/SentMentionText");
    const user = userEvent.setup();
    const openBrowserExternal = vi.fn(async () => undefined);
    const url = "https://github.com/octant/octant/pull/7";
    const text = `Compare [#7 Old fix](${url}) today`;
    const now = "2026-07-20T08:00:00.000Z";
    const turnId = "00000000-0000-4000-8000-000000000940";
    const attemptId = "00000000-0000-4000-8000-000000000941";
    const contentId = "00000000-0000-4000-8000-000000000942";
    const chatApi = chats();
    const emptyThread = chatApi.thread;
    chatApi.thread = vi.fn(async (...input: Parameters<typeof emptyThread>) => {
      const view = await emptyThread(...input);
      return decodeChatThreadView({
        ...view,
        turns: [
          {
            id: turnId,
            threadId: view.thread.id,
            sequence: 1,
            userMessageRef: { contentId, digest: "a".repeat(64), byteLength: text.length },
            attachmentIds: [],
            trackerMentions: [{ kind: "pull-request", source: "github", id: "7", url }],
            attempts: [
              {
                id: attemptId,
                turnId,
                threadId: view.thread.id,
                providerInstanceId: view.thread.providerInstanceId,
                providerSessionId: "20000000-0000-4000-8000-000000000001",
                modelId: "model-a",
                contextManifestId: "30000000-0000-4000-8000-000000000001",
                outcome: "completed",
                responseRefs: [],
                citationIds: [],
                createdAt: now,
                updatedAt: now,
              },
            ],
            createdAt: now,
          },
        ],
        contents: [
          {
            contentId,
            role: "user",
            body: text,
            digest: "a".repeat(64),
            byteLength: text.length,
          },
        ],
        lastSequence: 1,
      });
    });
    const listed = projectBootstrap();

    render(
      <App
        chatClient={chatApi}
        hostBridge={{
          ...credentialHostOperations(),
          close: vi.fn(),
          maximizeOrRestore: vi.fn(),
          minimize: vi.fn(),
          projectWindowCapability,
          resetBounds: vi.fn(),
          selectProjectRoot: vi.fn(),
          setSidebarMaterialPreference: vi.fn(),
          subscribeResolvedMaterial: vi.fn(() => () => undefined),
          openBrowserExternal,
        }}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        // A Code Project of this window holds the mentioned repository.
        projectClient={projects({
          ...listed,
          active: listed.active.map((project) => ({
            ...project,
            connectedRepository: { host: "github.com", owner: "octant", repository: "octant" },
          })) as typeof listed.active,
        })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );

    const chips = await screen.findAllByRole("button", { name: "Pull request #7: Old fix" });
    await user.click(chips[0] as HTMLElement);
    const card = await screen.findByRole("dialog", { name: "Pull request details" });
    await user.click(within(card).getByRole("button", { name: "Open" }));

    expect(openBrowserExternal).toHaveBeenCalledWith(url);
  });

  it("offers Tasks from the side panel's + for a Chat thread showing a task list", async () => {
    const user = userEvent.setup();
    const now = "2026-07-20T08:00:00.000Z";
    const turnId = "00000000-0000-4000-8000-000000000971";
    const prompt = {
      contentId: "00000000-0000-4000-8000-000000000972",
      role: "user" as const,
      body: "Plan the fix",
      digest: "a".repeat(64),
      byteLength: 12,
    };
    const baseChat = chats();
    const threadRecord = (await baseChat.bootstrap()).threads[0];
    if (threadRecord === undefined) throw new Error("Missing chat thread fixture.");
    const snapshot = decodeChatThreadView({
      thread: threadRecord,
      turns: [
        {
          id: turnId,
          threadId: oldChatThreadId,
          sequence: 1,
          userMessageRef: {
            contentId: prompt.contentId,
            digest: prompt.digest,
            byteLength: prompt.byteLength,
          },
          attachmentIds: [],
          attempts: [
            {
              id: "00000000-0000-4000-8000-000000000973",
              turnId,
              threadId: oldChatThreadId,
              providerInstanceId: threadRecord.providerInstanceId,
              providerSessionId: "00000000-0000-4000-8000-000000000974",
              modelId: "model-a",
              contextManifestId: "00000000-0000-4000-8000-000000000975",
              outcome: "completed",
              responseRefs: [],
              citationIds: [],
              tasks: [
                { taskId: "t1", state: "completed", summary: "Read the failing test" },
                { taskId: "t2", state: "pending", summary: "Fix the parser" },
              ],
              createdAt: now,
              updatedAt: now,
            },
          ],
          createdAt: now,
        },
      ],
      lastSequence: 1,
      contents: [prompt],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 0,
      followUpVersion: 0,
    });
    const baseShell = chatShellBootstrap();
    const chatLayout = baseShell.workspace.layouts.chat;
    if (chatLayout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    render(
      <App
        chatClient={{ ...baseChat, thread: vi.fn(async () => snapshot) }}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({
          ...baseShell,
          workspace: applyWorkspaceOperation(
            baseShell.workspace,
            decodeWorkspaceOperation({
              kind: "open-surface",
              mode: "chat",
              paneId: String(chatLayout.paneId),
              surface: {
                kind: "chat-thread",
                id: "00000000-0000-4000-8000-000000000976",
                threadId: oldChatThreadId,
                mode: "chat",
                title: "Older chat",
              },
            }),
          ),
        })}
      />,
    );

    // The Chat workspace loads on demand, so its first read takes a moment.
    expect(
      await screen.findByText("1 of 2 tasks completed", {}, { timeout: 10_000 }),
    ).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).not.toBeInTheDocument();
    // Its header's toggle shows the side panel, whose + lists Tasks.
    const menu = await openAddToolMenu(user, document.body);
    await user.click(within(menu).getByRole("menuitem", { name: "More tools" }));
    expect(within(menu).getByRole("menuitem", { name: /Tasks/ })).toBeVisible();
  });

  it("renders independent authoritative Chat sessions in every visible split pane", async () => {
    const chatApi = chats();

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Older chat" })).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Exact created chat" })).toBeVisible();
    await waitFor(() => {
      expect(chatApi.subscribe).toHaveBeenCalledWith(oldChatThreadId, 0, expect.any(AbortSignal));
      expect(chatApi.subscribe).toHaveBeenCalledWith(
        createdChatThreadId,
        0,
        expect.any(AbortSignal),
      );
    });
    const older = screen.getByRole("region", { name: "Workspace pane: Older chat" });
    const created = screen.getByRole("region", { name: "Workspace pane: Exact created chat" });
    expect(created).toHaveAttribute("data-active", "true");
    expect(created).toHaveAttribute("aria-current", "true");
    expect(older).toHaveAttribute("data-active", "false");
    expect(older).not.toHaveAttribute("aria-current");
    expect(screen.queryByRole("tablist", { name: /tabs/i })).toBeNull();
  });

  it("pins a sidebar thread into a new split pane and keeps the list pin separate", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const originalBootstrap = chatApi.bootstrap;
    chatApi.bootstrap = vi.fn(async () => {
      const value = await originalBootstrap();
      const first = value.threads[0];
      if (first === undefined) throw new Error("Expected a Chat thread.");
      return {
        ...value,
        threads: [
          ...value.threads,
          { ...first, id: createdChatThreadId, title: "Exact created chat" },
        ],
      };
    });

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );

    // The start screen also offers this thread under Continue. The sidebar
    // renders before the workspace, so its row is the first match.
    await user.click((await screen.findAllByRole("button", { name: /Older chat/ }))[0]!);
    expect(await screen.findByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Workspace pane: Exact created chat" })).toBeNull();

    await user.pointer({
      target: screen.getByRole("button", { name: /Exact created chat/ }),
      keys: "[MouseRight]",
    });
    await user.click(await screen.findByRole("menuitem", { name: "Open beside" }));

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    const pinned = screen.getByRole("region", { name: "Workspace pane: Exact created chat" });
    expect(pinned).toHaveAttribute("data-active", "true");
    expect(pinned).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("region", { name: "Workspace pane: Older chat" })).toHaveAttribute(
      "data-active",
      "false",
    );
    expect(screen.queryByRole("menuitem", { name: "Pin to sidebar" })).toBeNull();
    expect(document.querySelector(".workspace-pane-actions")).toBeNull();
  });

  it("hands off a sidebar thread through the thread menu's dialog, writing nothing until confirmed", async () => {
    // Fake timers from the start, so any timer the notice schedules is fake. A
    // real wait outlived the default 5 s test timeout and left its act() scope
    // open, which stopped the following tests in this file from rendering.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const handOff = deferred<Response>();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/threads/hand-off")) return await handOff.promise;
      const canvasResponse = canvasFetchPassthrough(url);
      if (canvasResponse !== undefined) return canvasResponse;
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    const projectsNavigation = await screen.findByRole("navigation", { name: "Projects" });
    await user.pointer({
      target: within(projectsNavigation).getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await user.hover(await screen.findByRole("menuitem", { name: "More" }));
    const handOffAction = await screen.findByRole("menuitem", { name: "Hand off…" });
    // Pressed as an event, not as a pointer path: while the pointer travels
    // from More to its submenu the menu takes no pointer, and under this
    // test's stopped clock that guard never lifts.
    fireEvent.click(handOffAction);

    // The row asks first, in the dialog the thread's own menu opens, and
    // writes nothing until the person confirms.
    const dialog = await screen.findByRole("dialog", { name: "Write a hand-off for this thread?" });
    expect(within(dialog).getByText(/writes a hand-off document/)).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalledWith(
      "http://127.0.0.1:13773/api/threads/hand-off",
      expect.anything(),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Write hand-off" }));
    expect(await within(dialog).findByRole("button", { name: "Writing…" })).toBeVisible();
    expect(within(projectsNavigation).queryByText(/hand-off document/)).toBeNull();
    // The pending state can render before the hand-off request is dispatched.
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "http://127.0.0.1:13773/api/threads/hand-off",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ mode: "code", threadId: String(codeThreadId) }),
        }),
      ),
    );

    handOff.resolve(
      new Response(
        JSON.stringify({
          kind: "handed-off",
          canvasId: "30000000-0000-4000-8000-000000000001",
          versionId: "30000000-0000-4000-8000-000000000002",
          projectId,
          title: "Hand-off: Controller foundation",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    expect(await screen.findByRole("complementary", { name: "Side panel" })).toBeVisible();
    const result = await screen.findByText("Hand-off: Controller foundation is open in the dock.");
    expect(result.closest(".toast")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(result).not.toBeInTheDocument();
  });

  it("asks before a sidebar thread's Share as link makes its private copy", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const canvasResponse = canvasFetchPassthrough(url);
      if (canvasResponse !== undefined) return canvasResponse;
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const snapshotRequests = () =>
      fetchMock.mock.calls.filter(([input]) =>
        String(input).includes("/api/threads/share-snapshot"),
      );

    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    const projectsNavigation = await screen.findByRole("navigation", { name: "Projects" });
    const openShare = async () => {
      await user.pointer({
        target: within(projectsNavigation).getByRole("button", { name: /Controller foundation/ }),
        keys: "[MouseRight]",
      });
      await user.hover(await screen.findByRole("menuitem", { name: "More" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Share as link…" }));
      return await screen.findByRole("dialog", { name: "Make a private copy to share?" });
    };

    const asked = await openShare();
    expect(within(asked).getByText(/Nothing leaves this computer/)).toBeVisible();
    expect(snapshotRequests()).toHaveLength(0);
    await user.click(within(asked).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Make a private copy to share?" })).toBeNull(),
    );
    expect(snapshotRequests()).toHaveLength(0);

    const again = await openShare();
    await user.click(within(again).getByRole("button", { name: "Make a private copy" }));
    await waitFor(() => expect(snapshotRequests()).toHaveLength(1));
  });

  it.each(["cancel", "changed destination", "stale receipt", "changed model", "send"])(
    "protects the original conversation and reviewed text in Troubleshoot Octant on %s",
    async (action) => {
      const user = userEvent.setup();
      const chatApi = chats();
      const { instance, model, client: providerApi } = troubleshootingAccount();
      const state = codeShellBootstrap();
      const at = "2026-07-20T08:00:00.000Z";
      const binding = JSON.stringify([
        instance.id,
        "openai-compatible-http",
        "https://gateway.example/v1/",
        "responses",
        "bearer",
        null,
      ]);
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(binding));
      const digest = Array.from(new Uint8Array(hash), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      if (action === "changed destination" || action === "changed model") {
        vi.mocked(chatApi.execute).mockRejectedValueOnce(
          new ChatClientFailure({
            category: action === "changed model" ? "unsupported" : "stale",
            message: "Selection unavailable.",
          }),
        );
      } else
        vi.mocked(chatApi.execute).mockResolvedValueOnce(
          decodeChatCommandResult({
            kind: "thread-created",
            thread: {
              id: createdChatThreadId,
              providerInstanceId: instance.id,
              modelId: model.id,
              title: "Troubleshoot Octant",
              toolsOff: true,
              toolsOffEndpointDigest: action === "send" ? digest : "b".repeat(64),
              lifecycle: "active",
              researchEnabled: false,
              researchRouting: "automatic",
              restartContinuationOff: true,
              personalityInstructions: "Be calm.",
              version: 1,
              createdAt: at,
              updatedAt: at,
            },
          }),
        );
      const reads: string[] = [];
      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/diagnostics/")) {
          reads.push((init?.method ?? "GET") + " " + new URL(url).pathname + new URL(url).search);
          return Response.json({
            providers: { enabled: 1, unavailable: 1, stopped: 1, unknown: 0, unauthenticated: 0 },
          });
        }
        return canvasFetchPassthrough(url) ?? new Response("not found", { status: 404 });
      });
      render(
        <App
          chatClient={chatApi}
          codeClient={codes()}
          hostBridge={{
            ...credentialHostOperations(),
            close: vi.fn(),
            maximizeOrRestore: vi.fn(),
            minimize: vi.fn(),
            projectWindowCapability,
            resetBounds: vi.fn(),
            selectProjectRoot: vi.fn(),
            setSidebarMaterialPreference: vi.fn(),
            subscribeResolvedMaterial: vi.fn(() => () => undefined),
          }}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providerApi}
          shellClient={client({ ...state, settings: { ...state.settings, chatEnabled: true } })}
        />,
      );
      const conversation = await screen.findByRole(
        "region",
        { name: "Thread conversation" },
        { timeout: 8_000 },
      );
      const composer = await screen.findByRole("textbox", { name: "Follow-up message" });
      await user.type(composer, "Keep this draft");
      await user.keyboard("{Control>}k{/Control}");
      const search = await screen.findByRole("combobox", {
        name: "Search threads, Projects and commands",
      });
      await waitFor(() => expect(search).toHaveFocus());
      await user.keyboard("Troubleshoot Octant{Enter}");
      const dialog = within(
        await screen.findByRole("dialog", { name: "Troubleshoot Octant" }, { timeout: 5_000 }),
      );
      await dialog.findByText(/1 unavailable/);
      fireEvent.change(dialog.getByLabelText("Problem"), {
        target: { value: "Provider failed to start." },
      });
      await user.click(dialog.getByRole("button", { name: "Review brief" }));
      fireEvent.change(dialog.getByLabelText("Brief"), { target: { value: "Edited but unsent." } });
      expect(chatApi.execute).not.toHaveBeenCalled();
      if (action === "send") {
        await user.click(dialog.getByRole("button", { name: "Send" }));
        await waitFor(() => expect(chatApi.execute).toHaveBeenCalledTimes(2));
        const [creation, turn] = vi.mocked(chatApi.execute).mock.calls;
        expect(creation?.[0]).toMatchObject({
          kind: "create-tools-off-chat-thread",
          toolsOff: true,
          reviewedEndpointDigest: digest,
        });
        expect(JSON.stringify(creation)).not.toContain("Edited but unsent.");
        expect(turn?.[0]).toMatchObject({
          kind: "send-tools-off-chat-turn",
          threadId: createdChatThreadId,
          prompt: "Edited but unsent.",
        });
        expect(reads).toEqual(["GET /api/diagnostics/triage"]);
        return;
      }
      if (action !== "cancel") {
        await user.click(dialog.getByRole("button", { name: "Send" }));
        await dialog.findByText(/destination changed/);
        expect(dialog.getByLabelText("Brief")).toHaveValue("Edited but unsent.");
        expect(dialog.queryByRole("button", { name: "Send" })).toBeNull();
        expect(chatApi.execute).toHaveBeenCalledTimes(1);
        expect(vi.mocked(chatApi.execute).mock.calls[0]?.[0]).toMatchObject({
          kind: "create-tools-off-chat-thread",
          reviewedEndpointDigest: digest,
        });
        expect(composerThreadDrafts.read("chat", String(createdChatThreadId))?.text).not.toBe(
          "Edited but unsent.",
        );
      }
      await user.click(dialog.getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Troubleshoot Octant" })).toBeNull(),
      );
      expect(screen.getByRole("region", { name: "Thread conversation" })).toBe(conversation);
      expect(composer).toHaveValue("Keep this draft");
      expect(reads).toEqual(["GET /api/diagnostics/triage"]);
      expect(chatApi.execute).toHaveBeenCalledTimes(action === "cancel" ? 0 : 1);
    },
  );

  it("opens one command palette and starts a Code draft from Chat through New thread", async () => {
    const user = userEvent.setup();
    const shellApi = client(chatShellBootstrap());

    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await backFromLaunchHome(user);
    await screen.findByRole("region", { name: "Thread welcome" });

    await user.keyboard("{Control>}k{/Control}");

    const search = await screen.findByRole("combobox", {
      name: "Search threads, Projects and commands",
    });
    // The dialog moves focus into the search field on a later frame.
    await waitFor(() => expect(search).toHaveFocus());
    // Exactly one palette exists for the window, mounted at the App level.
    expect(
      screen.getAllByRole("combobox", { name: "Search threads, Projects and commands" }),
    ).toHaveLength(1);

    await user.keyboard("Switch to");
    expect(screen.queryByRole("option", { name: /Switch to (Chat|Work|Code)/ })).toBeNull();
    await user.clear(search);
    await user.keyboard("New thread{Enter}");
    await pickNewThreadProject(user, /Octant/);
    expect(await screen.findByRole("button", { name: "Project: Octant" })).toBeVisible();
    expect(shellApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          mode: "code",
          surface: expect.objectContaining({ kind: "draft-thread", projectId }),
        }),
      }),
    );
    expect(
      screen.queryByRole("combobox", { name: "Search threads, Projects and commands" }),
    ).not.toBeInTheDocument();
  });

  it("opens the Review page from the command palette and leaves it with Back", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    await screen.findByRole("region", { name: "Thread welcome" });

    await user.keyboard("{Control>}k{/Control}");
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Search threads, Projects and commands" }),
      ).toHaveFocus(),
    );
    await user.keyboard("review finished");
    await user.keyboard("{Enter}");

    // Nothing in this fixture is waiting, and the page says so.
    expect(await screen.findByRole("heading", { level: 1, name: "To review" })).toBeVisible();
    expect(screen.getByText("No unread threads to review")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Back to workspace" }));
    expect(screen.queryByRole("heading", { level: 1, name: "To review" })).toBeNull();
    expect(await screen.findByRole("region", { name: "Thread welcome" })).toBeVisible();
  });

  it.each(["Archive", "Automations"])(
    "finds %s in the command palette beside a Chat thread, by the name it has elsewhere",
    async (place) => {
      const user = userEvent.setup();
      render(
        <App
          chatClient={chats()}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(chatShellBootstrap())}
        />,
      );
      await backFromLaunchHome(user);
      await screen.findByRole("region", { name: "Thread welcome" });

      await user.keyboard("{Control>}k{/Control}");
      const search = await screen.findByRole("combobox", {
        name: "Search threads, Projects and commands",
      });
      await waitFor(() => expect(search).toHaveFocus());
      await user.keyboard(place);
      const row = await screen.findByRole("option", { name: new RegExp(`^${place}`) });
      expect(row.querySelector("svg")).not.toBeNull();
      await user.click(row);

      expect(await screen.findByRole("heading", { level: 1, name: place })).toBeVisible();
    },
  );

  it("keeps a fresh wide workspace focused until a utility is chosen", async () => {
    render(
      <App
        chatClient={chats()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await backFromLaunchHome();

    expect(await screen.findByRole("region", { name: "Thread welcome" })).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Decisions/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Inbox/ })).toBeVisible();
  });

  function stubInboxRequests(suggestions: readonly (typeof otherThreadSuggestion)[] = []) {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes("/api/pending-requests")) {
        return Response.json({ requests: [], truncated: false, suggestions });
      }
      return canvasFetchPassthrough(url) ?? new Response("not found", { status: 404 });
    });
  }

  /** The rail stays beside the open sidebar, as Settings › Sidebar can keep it. */
  function shellWithRailBeside() {
    const shell = codeShellBootstrap();
    return {
      ...shell,
      settings: { ...shell.settings, sidebarCollapsedPresentation: "always" as const },
    };
  }

  it("keeps the rail's places where they are on an open thread, Home and a page", async () => {
    stubInboxRequests([
      {
        ...otherThreadSuggestion,
        threadId: String(codeThreadId),
        threadTitle: "Controller foundation",
      },
    ]);
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(shellWithRailBeside())}
      />,
    );
    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    await within(pane).findByRole("button", { name: "Decisions, 1 waiting: input" });
    const rail = screen.getByRole("navigation", { name: "Destinations" });
    // A place's name without its count, which changes with what is new there.
    const places = () =>
      within(rail)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")?.replace(/, .*$/, ""));
    const onThread = places();
    expect(onThread.slice(0, 2)).toEqual(["Home", "Inbox"]);

    await user.click(within(rail).getByRole("button", { name: "Home" }));
    expect(within(rail).getByRole("button", { name: "Home" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(places()).toEqual(onThread);

    await user.click(within(rail).getByRole("button", { name: /^Inbox/ }));
    expect(within(rail).getByRole("button", { name: /^Inbox/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(places()).toEqual(onThread);
  });

  it("shows the Inbox count under New thread when a suggestion is the only wait", async () => {
    stubInboxRequests([otherThreadSuggestion]);
    render(
      <App
        chatClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await backFromLaunchHome();
    expect(await screen.findByRole("button", { name: "Inbox, 1 waiting" })).toBeVisible();
    await waitFor(() =>
      expect(document.querySelector(".new-thread-foot")).toHaveTextContent("1 thread needs you"),
    );
  });

  it("reads what waits again once the window opens a thread in another Project", async () => {
    const user = userEvent.setup();
    const otherThreadId = "00000000-0000-4000-8000-0000000008f2";
    const base = codes();
    const codeBootstrap = await base.bootstrap();
    const navigation = await base.navigation();
    const [thread] = codeBootstrap.threads;
    const [row] = navigation.threads;
    if (thread === undefined || row === undefined) throw new Error("The fixture lists no thread.");
    const other = { id: otherThreadId, projectId: otherProjectId, title: "Retry failed webhooks" };
    const directory = projectBootstrap();
    const active = [
      ...directory.active,
      { ...directory.active[0], id: otherProjectId, name: "Webhooks" },
    ] as typeof directory.active;
    // The host binds the window to the Project of the thread it opens, and
    // lists what waits in that Project only.
    const shell = client(codeShellBootstrap());
    const bound = (workspace: ShellBootstrap["workspace"]) => ({
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: {
          ...workspace.contextByMode.code,
          projectId: JSON.stringify(workspace.layouts.code).includes(otherThreadId)
            ? otherProjectId
            : projectId,
        },
      },
    });
    const shellBootstrap = async () => {
      const value = await shell.bootstrap();
      return { ...value, workspace: bound(value.workspace) };
    };
    const approval = {
      mode: "code",
      kind: "approval",
      projectId: String(otherProjectId),
      threadId: otherThreadId,
      threadTitle: other.title,
      text: "Run: bun run test",
      requestedAt: "2026-10-12T09:00:00.000Z",
      answer: {
        threadId: otherThreadId,
        checkoutId: String(thread.checkoutId),
        approvalId: "60000000-0000-4000-8000-000000000001",
      },
    };
    let answers = Promise.resolve();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (!String(input).includes("/api/pending-requests"))
        return new Response("not found", { status: 404 });
      await answers;
      const { workspace } = await shellBootstrap();
      const listed = workspace.contextByMode.code.projectId === otherProjectId;
      return Response.json({ requests: listed ? [approval] : [], truncated: false });
    });
    render(
      <App
        codeClient={
          {
            ...base,
            bootstrap: async () => ({
              ...codeBootstrap,
              threads: [thread, { ...thread, ...other }],
            }),
            navigation: async () => ({
              ...navigation,
              threads: [row, { ...row, ...other }],
              runtime: [
                {
                  threadId: otherThreadId,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "approval",
                },
              ],
            }),
          } as unknown as CodeClient
        }
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...directory, active })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={
          {
            bootstrap: shellBootstrap,
            execute: async (command: ShellCommand) => {
              const result = await shell.execute(command);
              return result.kind === "workspace-replaced"
                ? { ...result, workspace: bound(result.workspace) }
                : result;
            },
          } as never
        }
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    expect(screen.queryByRole("button", { name: /^Decisions, / })).toBeNull();

    await user.click(
      await screen.findByRole("button", { name: /^Retry failed webhooks.*Needs you: permission/ }),
    );
    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Retry failed webhooks",
    });
    expect(
      await within(pane).findByRole("button", { name: "Decisions, 1 waiting: permission" }),
    ).toBeVisible();

    // Back in the first Project the list is read anew. What it last said stays
    // until the host answers, so nothing drawn from it leaves and comes back.
    let answer = () => {};
    answers = new Promise((resolve) => {
      answer = resolve;
    });
    await user.click(await screen.findByRole("button", { name: /^Controller foundation/ }));
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    const asking = { name: /^Retry failed webhooks.*Run: bun run test/ };
    expect(await screen.findByRole("button", asking)).toBeVisible();
    answer();
    await waitFor(() => expect(screen.queryByRole("button", asking)).toBeNull());
  });

  it("opens Decisions in the active thread's side panel and keeps Inbox independent", async () => {
    const local = {
      ...otherThreadSuggestion,
      threadId: String(codeThreadId),
      threadTitle: "Controller foundation",
      text: "Should we keep the controller?",
      deferralKey: "d".repeat(64),
    };
    stubInboxRequests([local, otherThreadSuggestion]);
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(shellWithRailBeside())}
      />,
    );
    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    expect(await screen.findByRole("button", { name: "Inbox, 2 waiting" })).toBeVisible();
    // The thread's own header counts what waits on it; the rail has no place for it.
    const waiting = await within(pane).findByRole("button", {
      name: "Decisions, 1 waiting: input",
    });
    expect(
      within(screen.getByRole("navigation", { name: "Destinations" })).queryByRole("button", {
        name: /^Decisions/,
      }),
    ).toBeNull();
    await user.click(waiting);
    const tabs = await screen.findByRole("tablist", { name: "Side panel" }, { timeout: 5000 });
    expect(within(tabs).getByRole("tab", { name: "Decisions" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByText(local.text)).toBeVisible();
    expect(screen.queryByText(otherThreadSuggestion.text)).toBeNull();
    expect(pane).toBeVisible();
    expect(screen.queryByRole("button", { name: "Back to Inbox" })).toBeNull();
    const inbox = screen.getByRole("button", { name: /^Inbox/ });
    await user.click(inbox);
    expect(inbox).toHaveAttribute("aria-current", "page");
    expect(await screen.findByText(otherThreadSuggestion.text)).toBeVisible();
    expect(screen.getByText(local.text)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Inbox filters" }));
    await user.click(screen.getByRole("button", { name: /Decide/ }));
    await user.click(screen.getByRole("button", { name: otherThreadSuggestion.threadTitle }));
    expect(
      await screen.findByRole("region", {
        name: `Workspace pane: ${otherThreadSuggestion.threadTitle}`,
      }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /^Inbox/ })).not.toHaveAttribute("aria-current");
    await user.click(await screen.findByRole("button", { name: "Back to Inbox" }));
    expect(await screen.findByText(otherThreadSuggestion.text)).toBeVisible();
    expect(screen.getByRole("button", { name: /Decide/, pressed: true })).toBeVisible();
    expect(screen.getByRole("button", { name: "Forward" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("button", { name: "Back to Inbox" })).toBeNull();
  });

  it("marks Inbox as the active destination until a new thread starts", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(chatShellBootstrap())}
      />,
    );

    const inbox = await screen.findByRole("button", { name: /^Inbox/ });
    await user.click(inbox);
    expect(inbox).toHaveAttribute("aria-current", "page");

    await user.click(composeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Inbox/ })).not.toHaveAttribute("aria-current"),
    );
  });

  it("offers no Board from an empty Chat Inbox, because Chat has none", async () => {
    stubInboxRequests();
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(chatShellBootstrap())}
      />,
    );

    await user.click(await screen.findByRole("button", { name: /^Inbox/ }));

    expect(
      await screen.findByText("Threads that need an answer or an approval show here."),
    ).toBeVisible();
    // Opening one used to hide the workspace and render no page in its place.
    expect(screen.queryByRole("button", { name: "Open the Board" })).toBeNull();
  });

  it("offers Add Project in the Project tree before any threads exist", async () => {
    chooseProjectTree();
    const chatApi = chats();
    vi.mocked(chatApi.bootstrap).mockResolvedValue({ ...(await chatApi.bootstrap()), threads: [] });
    vi.mocked(chatApi.navigation).mockResolvedValue(decodeChatNavigation({ threads: [] }));
    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(chatShellBootstrap())}
      />,
    );

    expect(await screen.findByRole("button", { name: "Add Project" })).toBeVisible();
  });

  it("opens the exact thread returned by the authoritative New chat command", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const shellApi = client(chatShellBootstrap());

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "New chat");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    expect(chatApi.execute).toHaveBeenCalledWith({
      kind: "create-chat-thread",
      threadId: createdChatThreadId,
      title: "New chat",
    });
    expect(chatApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "send-chat-turn",
        threadId: createdChatThreadId,
        prompt: "New chat",
      }),
    );
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    expect(shellApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          surface: expect.objectContaining({
            kind: "chat-thread",
            threadId: createdChatThreadId,
          }),
        }),
      }),
    );
    const sendCallOrder = vi
      .mocked(chatApi.execute)
      .mock.invocationCallOrder.find(
        (_, index) => vi.mocked(chatApi.execute).mock.calls[index]?.[0].kind === "send-chat-turn",
      );
    const openCallOrder = shellApi.execute.mock.invocationCallOrder.find(
      (_, index) =>
        shellApi.execute.mock.calls[index]?.[0].kind === "apply-workspace-operation" &&
        shellApi.execute.mock.calls[index]?.[0].operation.kind === "open-surface" &&
        shellApi.execute.mock.calls[index]?.[0].operation.surface.kind === "chat-thread",
    );
    expect(sendCallOrder).toBeDefined();
    expect(openCallOrder).toBeDefined();
    expect(openCallOrder!).toBeLessThan(sendCallOrder!);
  });

  it("does not restore the Chat welcome prompt after a thread is created", async () => {
    chooseProjectTree();
    const user = userEvent.setup();

    render(
      <App
        chatClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "New chat");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();

    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    await screen.findByRole("region", { name: "New thread" });
    expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue("");
  });

  it.each(["accepted", "refused"] as const)(
    "keeps quick-start sending conditional on reasoning settings being %s",
    async (outcome) => {
      const user = userEvent.setup();
      const chatApi = chats();
      const originalExecute = vi.mocked(chatApi.execute).getMockImplementation();
      if (originalExecute === undefined) throw new Error("Expected Chat fixture");
      vi.mocked(chatApi.execute).mockImplementation(async (command) => {
        if (command.kind === "change-chat-provider" && outcome === "refused") {
          throw new Error("Model settings could not be applied.");
        }
        const result = await originalExecute(command);
        if (command.kind === "change-chat-provider" && result.kind === "thread-created") {
          return decodeChatCommandResult({
            kind: "thread-updated",
            thread: {
              ...result.thread,
              providerInstanceId: command.providerInstanceId,
              modelId: command.modelId,
              modelOptionValues: command.modelOptionValues,
              version: result.thread.version + 1,
            },
          });
        }
        return result;
      });
      const providerApi = providers();
      const instance = openAiProvider("10000000-0000-4000-8000-000000000001", "Reasoning provider");
      const bootstrapProviders = await providerApi.bootstrap();
      vi.mocked(providerApi.bootstrap).mockResolvedValue({
        ...bootstrapProviders,
        instances: [instance],
        observedStates: [
          observedProvider(instance.id, [
            {
              ...providerModel({ id: "model-a", displayName: "Reasoning model" }),
              options: [
                { id: "effort", displayName: "Effort", kind: "selection", values: ["low", "high"] },
              ],
            },
          ]),
        ],
      });
      const chatProject = {
        id: projectId,
        type: "chat",
        name: "Launch planning",
        lifecycle: "active",
        pinned: true,
        rank: "0/1",
        version: 1,
        createdAt: "2026-07-20T08:00:00.000Z",
        updatedAt: "2026-07-20T08:00:00.000Z",
      } as never;
      const projectApi = projects({
        active: [chatProject],
        archived: [],
        availability: [],
        memory: [],
      });
      projectApi.memory = vi.fn(async () => ({ projectId, active: [], history: [] }) as never);
      const initial = chatShellBootstrap();
      const layout = initial.workspace.layouts.chat;
      if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
      const projectWorkspace = applyWorkspaceOperation(initial.workspace, {
        kind: "open-surface",
        mode: "chat",
        paneId: layout.paneId,
        surface: {
          kind: "project",
          id: "00000000-0000-4000-8000-000000000890" as never,
          projectId,
          mode: "chat",
          title: "Launch planning",
        },
      });
      const shellApi = client({
        ...initial,
        workspace: {
          ...projectWorkspace,
          contextByMode: {
            ...projectWorkspace.contextByMode,
            chat: {
              ...projectWorkspace.contextByMode.chat,
              projectId: otherProjectId,
            },
          },
        },
      });

      render(
        <App
          chatClient={chatApi}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projectApi}
          projectWindowCapability={projectWindowCapability}
          providerClient={providerApi}
          shellClient={shellApi}
        />,
      );

      await screen.findByRole("region", { name: "Workspace pane: Launch planning" });
      await act(() => vi.dynamicImportSettled());
      const quickStart = await screen.findByRole("region", { name: "Project quick start" });
      await user.click(within(quickStart).getByRole("button", { name: "Provider and model" }));
      const effortGroup = await screen.findByRole("group", { name: "Effort" });
      await user.click(within(effortGroup).getByRole("button", { name: "High" }));
      await user.keyboard("{Escape}");
      await user.type(
        within(quickStart).getByRole("textbox", { name: "Start a new thread" }),
        "Prepare launch brief",
      );
      await user.click(within(quickStart).getByRole("button", { name: "Start thread" }));

      expect(chatApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "change-chat-provider",
          threadId: createdChatThreadId,
          modelOptionValues: { effort: "high" },
        }),
      );
      expect(chatApi.execute).toHaveBeenCalledWith({
        kind: "create-chat-thread",
        threadId: createdChatThreadId,
        projectId,
        title: "Prepare launch brief",
      });
      if (outcome === "accepted") {
        expect(chatApi.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: "send-chat-turn",
            expectedVersion: 2,
            threadId: createdChatThreadId,
            prompt: "Prepare launch brief",
          }),
        );
      } else {
        expect(chatApi.execute).not.toHaveBeenCalledWith(
          expect.objectContaining({ kind: "send-chat-turn" }),
        );
      }
      await waitFor(() =>
        expect(shellApi.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: "apply-workspace-operation",
            operation: expect.objectContaining({
              kind: "switch-project-surface",
              mode: "chat",
              surface: expect.objectContaining({
                kind: "chat-thread",
                threadId: createdChatThreadId,
              }),
            }),
          }),
        ),
      );
    },
  );

  it("opens the created Project Chat thread when its first turn cannot be dispatched", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const execute = vi.mocked(chatApi.execute);
    const baseExecute = execute.getMockImplementation()!;
    execute.mockImplementation(async (command) => {
      if (command.kind === "send-chat-turn") throw new Error("Provider is unavailable.");
      return await baseExecute(command);
    });
    const chatProject = {
      id: projectId,
      type: "chat",
      name: "Launch planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-20T08:00:00.000Z",
      updatedAt: "2026-07-20T08:00:00.000Z",
    } as never;
    const projectApi = projects({
      active: [chatProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn(async () => ({ projectId, active: [], history: [] }) as never);
    const initial = chatShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const shellApi = client({
      ...initial,
      workspace: applyWorkspaceOperation(initial.workspace, {
        kind: "open-surface",
        mode: "chat",
        paneId: layout.paneId,
        surface: {
          kind: "project",
          id: "00000000-0000-4000-8000-000000000891" as never,
          projectId,
          mode: "chat",
          title: "Launch planning",
        },
      }),
    });

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );

    const quickStart = await screen.findByRole("region", { name: "Project quick start" });
    await user.type(
      within(quickStart).getByRole("textbox", { name: "Start a new thread" }),
      "Prepare launch brief",
    );
    await user.click(within(quickStart).getByRole("button", { name: "Start thread" }));

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Restore draft" })).toBeNull();
    expect(await screen.findByRole("textbox", { name: "Message" })).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Check again" }));
    await screen.findByRole("button", { name: "Check again" });
    expect(
      execute.mock.calls.filter(([command]) => command.kind === "send-chat-turn"),
    ).toHaveLength(1);
  });

  it("keeps the created Project Chat thread unsent when opening it is refused", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const chatProject = {
      id: projectId,
      type: "chat",
      name: "Launch planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-20T08:00:00.000Z",
      updatedAt: "2026-07-20T08:00:00.000Z",
    } as never;
    const projectApi = projects({
      active: [chatProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn(async () => ({ projectId, active: [], history: [] }) as never);
    const initial = chatShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const shellApi = client({
      ...initial,
      workspace: applyWorkspaceOperation(initial.workspace, {
        kind: "open-surface",
        mode: "chat",
        paneId: layout.paneId,
        surface: {
          kind: "project",
          id: "00000000-0000-4000-8000-000000000891" as never,
          projectId,
          mode: "chat",
          title: "Launch planning",
        },
      }),
    });
    const shellExecute = vi.mocked(shellApi.execute);
    const baseShell = shellExecute.getMockImplementation();
    if (baseShell === undefined) throw new Error("Expected a shell fixture");
    const continueShell = baseShell as ShellClient["execute"];
    shellExecute.mockImplementation(async (command) => {
      if (
        command.kind === "apply-workspace-operation" &&
        command.operation.kind === "open-surface" &&
        command.operation.surface.kind === "chat-thread"
      ) {
        throw {
          category: "invalid",
          message: "Workspace changed. Try again.",
        };
      }
      return await continueShell(command);
    });

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );

    const quickStart = await screen.findByRole("region", { name: "Project quick start" });
    await user.type(
      within(quickStart).getByRole("textbox", { name: "Start a new thread" }),
      "Prepare launch brief",
    );
    await user.click(within(quickStart).getByRole("button", { name: "Start thread" }));

    // The Project page's Memory row stands open, so its own read may answer
    // with an alert too; this one is the sidebar's.
    expect(
      (
        await screen.findByText(
          "The chat was created, but it could not be opened. Open it from the sidebar to continue.",
        )
      ).closest("[role='alert']"),
    ).not.toBeNull();
    expect(screen.queryByRole("region", { name: "Workspace pane: Exact created chat" })).toBeNull();
    expect(chatApi.execute).toHaveBeenCalledWith({
      kind: "create-chat-thread",
      threadId: createdChatThreadId,
      projectId,
      title: "Prepare launch brief",
    });
    expect(chatApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "send-chat-turn" }),
    );
    expect(composerThreadDrafts.read("chat", createdChatThreadId)).toBeUndefined();
    expect([...firstSendDisk.values()]).toMatchObject([
      {
        firstSend: { threadId: createdChatThreadId, phase: "created" },
        draft: { text: "Prepare launch brief" },
      },
    ]);
  });

  it("clears the Chat welcome composer after create succeeds but opening is refused", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const shellApi = client(chatShellBootstrap());
    const shellExecute = vi.mocked(shellApi.execute);
    const baseShell = shellExecute.getMockImplementation();
    if (baseShell === undefined) throw new Error("Expected a shell fixture");
    const continueShell = baseShell as ShellClient["execute"];
    shellExecute.mockImplementation(async (command) => {
      if (
        command.kind === "apply-workspace-operation" &&
        command.operation.kind === "open-surface" &&
        command.operation.surface.kind === "chat-thread"
      ) {
        throw {
          category: "invalid",
          message: "Workspace changed. Try again.",
        };
      }
      return await continueShell(command);
    });

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Keep going");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    const remainingWelcome = await screen.findByRole("region", { name: "Thread welcome" });
    expect(await within(remainingWelcome).findByRole("alert")).toHaveTextContent(
      "The chat was created, but it could not be opened. Open it from the sidebar to continue.",
    );
    expect(within(remainingWelcome).getByRole("textbox", { name: "First message" })).toHaveValue(
      "",
    );
    expect(within(remainingWelcome).getByRole("button", { name: "Create thread" })).toBeDisabled();
    expect(chatApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "send-chat-turn" }),
    );
    expect(composerThreadDrafts.read("chat", createdChatThreadId)).toBeUndefined();
    expect(await screen.findByRole("button", { name: "Restore draft" })).toBeVisible();
  });

  it("starts a Chat thread with ⌘↩ without opening it, and reports a first-turn refusal to the stayed composer", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const execute = vi.mocked(chatApi.execute);
    const baseExecute = execute.getMockImplementation();
    if (baseExecute === undefined) throw new Error("Expected a chat fixture");
    let sendCount = 0;
    execute.mockImplementation(async (command) => {
      if (command.kind === "send-chat-turn") {
        sendCount += 1;
        if (sendCount === 2) {
          throw new Error("Chat model is temporarily unavailable.");
        }
      }
      return await baseExecute(command);
    });
    const shellApi = client(chatShellBootstrap());
    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    const prompt = within(welcome).getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Stay on chat");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() =>
      expect(chatApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "create-chat-thread", title: "Stay on chat" }),
      ),
    );
    await waitFor(() =>
      expect(chatApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "send-chat-turn", prompt: "Stay on chat" }),
      ),
    );
    expect(await within(welcome).findByText("Thread started")).toBeVisible();
    expect(prompt).toHaveValue("");
    expect(shellApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          surface: expect.objectContaining({ kind: "chat-thread" }),
        }),
      }),
    );

    await user.type(prompt, "Second chat fails");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(await within(welcome).findByText("1 started, 1 couldn't start")).toBeVisible();
    expect(
      await within(await openNotices(user)).findByText(/Chat model is temporarily unavailable\./),
    ).toBeVisible();
    expect(prompt).toHaveValue("");
    expect(shellApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          surface: expect.objectContaining({ kind: "chat-thread" }),
        }),
      }),
    );
    expect(composerThreadDrafts.read("chat", createdChatThreadId)).toBeUndefined();
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
  });

  it("applies the selected Chat provider and model before starting the first turn", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const execute = vi.mocked(chatApi.execute);
    const baseExecute = execute.getMockImplementation()!;
    execute.mockImplementation(async (command) => {
      if (command.kind === "change-chat-provider") {
        return decodeChatCommandResult({
          kind: "thread-updated",
          thread: {
            id: createdChatThreadId,
            title: "Exact created chat",
            lifecycle: "active",
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            researchEnabled: false,
            researchRouting: "automatic",
            personalityInstructions: "Be calm.",
            version: 2,
            createdAt: "2026-07-20T08:00:00.000Z",
            updatedAt: "2026-07-20T08:00:01.000Z",
          },
        });
      }
      return await baseExecute(command);
    });

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.click(within(welcome).getByRole("button", { name: "Provider and model" }));
    await user.click(screen.getByRole("option", { name: "GPT-5" }));
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Use GPT-5");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    expect(execute).toHaveBeenCalledWith({
      kind: "change-chat-provider",
      threadId: createdChatThreadId,
      expectedVersion: 1,
      providerInstanceId: "90000000-0000-4000-8000-000000000001",
      modelId: "gpt-5",
    });
    expect(execute).toHaveBeenCalledWith({
      kind: "send-chat-turn",
      submissionId: expect.any(String),
      threadId: createdChatThreadId,
      expectedVersion: 2,
      prompt: "Use GPT-5",
      // The first message was typed into the welcome composer.
      typedByPerson: true,
    });
    const commands = execute.mock.calls.map(([command]) => command.kind);
    expect(commands.indexOf("change-chat-provider")).toBeLessThan(
      commands.indexOf("send-chat-turn"),
    );
  });

  it("chooses a visible Chat model when the stored default is hidden", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const execute = vi.mocked(chatApi.execute);
    const baseExecute = execute.getMockImplementation()!;
    execute.mockImplementation(async (command) => {
      if (command.kind === "change-chat-provider") {
        const created = await baseExecute({ kind: "create-chat-thread", title: "ignored" });
        if (created?.kind !== "thread-created") throw new Error("Expected created Chat thread");
        return decodeChatCommandResult({
          kind: "thread-updated",
          thread: {
            ...created.thread,
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            version: 2,
          },
        });
      }
      return baseExecute(command);
    });
    const providerApi = providersWithToolModel();
    const providerBootstrap = await providerApi.bootstrap();
    const instance = providerBootstrap.instances[0];
    const observed = providerBootstrap.observedStates[0];
    if (instance === undefined || observed === undefined)
      throw new Error("Expected provider fixture");
    const visibleModel = providerModel({
      id: "visible-model",
      displayName: "Visible model",
      toolCalling: "supported",
      evidence: "supported",
    });
    const hiddenModel = providerModel({
      id: "gpt-5",
      displayName: "GPT-5",
      toolCalling: "supported",
      evidence: "supported",
    });
    const hiddenProviderApi = {
      ...providerApi,
      bootstrap: vi.fn(async () => ({
        ...providerBootstrap,
        defaults: {
          ...providerBootstrap.defaults,
          hiddenModels: [{ providerInstanceId: instance.id, modelId: hiddenModel.id }],
        },
        observedStates: [{ ...observed, models: [hiddenModel, visibleModel] }],
      })),
    };

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={hiddenProviderApi}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Visible");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(
        execute.mock.calls.some(
          ([command]) =>
            command.kind === "change-chat-provider" && command.modelId === "visible-model",
        ),
      ).toBe(true),
    );
    expect(
      execute.mock.calls.some(
        ([command]) => command.kind === "send-chat-turn" && command.prompt === "Visible",
      ),
    ).toBe(true);
  });

  it("keeps a visible saved Chat default ahead of the first catalog model", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const baseBootstrap = vi.mocked(chatApi.bootstrap).getMockImplementation()!;
    const baseExecute = vi.mocked(chatApi.execute).getMockImplementation()!;
    const execute = vi.mocked(chatApi.execute);
    const providerApi = providersWithToolModel();
    const providerBootstrap = await providerApi.bootstrap();
    const instance = providerBootstrap.instances[0];
    const observed = providerBootstrap.observedStates[0];
    if (instance === undefined || observed === undefined)
      throw new Error("Expected provider fixture");
    const preferredModel = providerModel({
      id: "preferred-model",
      displayName: "Preferred model",
      toolCalling: "supported",
      evidence: "supported",
    });
    const firstModel = providerModel({
      id: "first-model",
      displayName: "First model",
      toolCalling: "supported",
      evidence: "supported",
    });
    vi.mocked(chatApi.bootstrap).mockImplementation(async () => {
      const current = await baseBootstrap();
      return {
        ...current,
        settings: {
          ...current.settings,
          defaultProviderInstanceId: instance.id,
          defaultModelId: preferredModel.id,
        },
      };
    });
    execute.mockImplementation(async (command) => {
      if (command.kind === "change-chat-provider") {
        const created = await baseExecute({ kind: "create-chat-thread", title: "ignored" });
        if (created?.kind !== "thread-created") throw new Error("Expected created Chat thread");
        return decodeChatCommandResult({
          kind: "thread-updated",
          thread: {
            ...created.thread,
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            version: 2,
          },
        });
      }
      return baseExecute(command);
    });
    const preferredProviderApi = {
      ...providerApi,
      bootstrap: vi.fn(async () => ({
        ...providerBootstrap,
        observedStates: [{ ...observed, models: [firstModel, preferredModel] }],
      })),
    };

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={preferredProviderApi}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Preferred");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(
        execute.mock.calls.some(
          ([command]) =>
            command.kind === "change-chat-provider" && command.modelId === "preferred-model",
        ),
      ).toBe(true),
    );
  });

  it("refuses a new Chat task when every provider model is hidden", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const providerApi = providersWithToolModel();
    const providerBootstrap = await providerApi.bootstrap();
    const instance = providerBootstrap.instances[0];
    const observed = providerBootstrap.observedStates[0];
    if (instance === undefined || observed === undefined)
      throw new Error("Expected provider fixture");
    const hiddenProviderApi = {
      ...providerApi,
      bootstrap: vi.fn(async () => ({
        ...providerBootstrap,
        defaults: {
          ...providerBootstrap.defaults,
          hiddenModels: observed.models.map((model) => ({
            providerInstanceId: instance.id,
            modelId: model.id,
          })),
        },
      })),
    };

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={hiddenProviderApi}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Blocked");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    expect(chatApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "create-chat-thread" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No model is visible for this thread. Re-enable a model in Settings first.",
    );
  });

  it("replaces a disabled draft provider with a visible model before sending", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const baseExecute = vi.mocked(chatApi.execute).getMockImplementation();
    if (baseExecute === undefined) throw new Error("Expected Chat fixture");
    vi.mocked(chatApi.execute).mockImplementation(async (command) => {
      const result = await baseExecute(command);
      if (command.kind !== "change-chat-provider" || result?.kind !== "thread-created")
        return result;
      return decodeChatCommandResult({
        kind: "thread-updated",
        thread: {
          ...result.thread,
          providerInstanceId: command.providerInstanceId,
          modelId: command.modelId,
          version: 2,
        },
      });
    });
    const instanceA = openAiProvider("90000000-0000-4000-8000-000000000001", "Primary Gateway");
    const instanceB = openAiProvider("90000000-0000-4000-8000-000000000002", "Backup Gateway");
    let primaryEnabled = true;
    const providerApi = {
      bootstrap: vi.fn(async () => ({
        instances: [{ ...instanceA, enabled: primaryEnabled }, instanceB],
        defaults: { permissionPersistence: "current-session" as const, version: 0 as never },
        observedStates: [
          observedProvider(instanceA.id, [
            providerModel({
              id: "gpt-5",
              displayName: "GPT-5",
              toolCalling: "supported",
              evidence: "supported",
            }),
          ]),
          observedProvider(instanceB.id, [
            providerModel({
              id: "backup-1",
              displayName: "Backup 1",
              toolCalling: "supported",
              evidence: "supported",
            }),
          ]),
        ],
      })),
      execute: vi.fn(
        async (command: ProviderRegistryCommand): Promise<ProviderRegistryCommandResult> => {
          if (command.kind === "set-provider-enabled") {
            primaryEnabled = command.enabled;
            return {
              kind: "provider-updated",
              instance: { ...instanceA, enabled: primaryEnabled },
            };
          }
          throw new Error(`Unexpected provider command ${command.kind}.`);
        },
      ),
      probe: vi.fn(),
    };
    const execute = vi.mocked(chatApi.execute);

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerApi}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.click(within(welcome).getByRole("button", { name: "Provider and model" }));
    // Both gateways run the native harness, so the picker lists them under
    // one Octant entry; GPT-5 lives only on the primary one.
    await user.click(screen.getByRole("option", { name: "Octant" }));
    await user.click(screen.getByRole("option", { name: "GPT-5" }));

    await openSettingsFromSidebar(user);
    fireEvent.click(await screen.findByRole("button", { name: "Models" }));
    // An endpoint's Use switch is on its detail page; its row says Off.
    await user.click(await screen.findByRole("link", { name: /^Primary Gateway,/ }));
    await user.click(await screen.findByRole("switch", { name: "Use Primary Gateway" }));
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Use Primary Gateway" })).toHaveAttribute(
        "aria-checked",
        "false",
      ),
    );
    await leaveSettings(user);

    const freshWelcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(freshWelcome).getByRole("textbox", { name: "First message" }), "Hi");
    await user.click(within(freshWelcome).getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(execute.mock.calls.some(([command]) => command.kind === "send-chat-turn")).toBe(true),
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "change-chat-provider",
        providerInstanceId: instanceB.id,
        modelId: "backup-1",
      }),
    );
  });

  it("opens a newly created chat while its first provider turn is still pending", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    const chatApi = chats();
    const shellApi = client(chatShellBootstrap());
    const execute = vi.mocked(chatApi.execute);
    const baseExecute = execute.getMockImplementation();
    let resolveSend: ((value: Awaited<ReturnType<ChatClient["execute"]>>) => void) | undefined;
    execute.mockImplementation((command) => {
      if (command.kind !== "send-chat-turn") return baseExecute!(command);
      return new Promise((resolve) => {
        resolveSend = resolve;
      });
    });

    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    const createProject = screen.getByRole("button", { name: "Add Project" });
    expect(createProject).toHaveClass("project-section__add");
    expect(createProject).not.toHaveTextContent("Add Project");
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Open now");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    expect(resolveSend).toBeDefined();
    resolveSend!(
      decodeChatCommandResult({
        kind: "thread-created",
        thread: {
          id: createdChatThreadId,
          title: "Exact created chat",
          lifecycle: "active",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "Be calm.",
          version: 1,
          createdAt: "2026-07-20T08:00:00.000Z",
          updatedAt: "2026-07-20T08:00:00.000Z",
        },
      }),
    );
  });

  it("enables overview Start task and opens the created Work thread", async () => {
    const user = userEvent.setup();
    const shellApi = client(workShellBootstrap());
    const workThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(async () => ({
        kind: "thread-created" as const,
        thread: decodeWorkThread({
          id: workThreadId,
          projectId: workProjectId,
          title: "Draft brief",
          lifecycle: "active",
          providerInstanceId: "90000000-0000-4000-8000-000000000001" as never,
          modelId: "gpt-5" as never,
          bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
          workingDirectory: "." as never,
          version: 1,
          createdAt: "2026-07-26T09:30:00.000Z" as never,
          updatedAt: "2026-07-26T09:30:00.000Z" as never,
        }),
      })),
    };
    const workTurnClient = {
      putAttachment: vi.fn(),
      startFirstTurn: vi.fn(
        async ({ requestId, turnId }: import("@octant/contracts").StartWorkThreadTurnCommand) => ({
          kind: "accepted",
          turn: {
            requestId,
            threadId: workThreadId,
            turnId,
            projectId: workProjectId,
            authority: {
              hostId: "local",
              projectId: workProjectId,
              bindingRevisionId: "30000000-0000-4000-8000-000000000001",
              workingDirectory: ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: "90000000-0000-4000-8000-000000000001",
              modelId: "gpt-5",
            },
            status: "accepted",
            prompt: "Draft brief",
            transcript: [{ role: "user", text: "Draft brief" }],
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
            acceptedAt: "2026-07-26T09:45:00.000Z",
            updatedAt: "2026-07-26T09:45:00.000Z",
          },
        }),
      ),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: workThreadId, turns: [] })),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/work/overview")) {
          return new Response(
            JSON.stringify({
              projectId: workProjectId,
              filesAndArtifacts: [],
              workflowsAndThreads: [],
              approvals: [],
              versions: [],
              validation: [],
              exports: [],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) {
          return canvasResponse;
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );

    render(
      <App
        contextClient={contextClient()}
        workThreadClient={workThreadClient as never}
        workTurnClient={workTurnClient as never}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={workProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shellApi}
      />,
    );

    const prompt = await screen.findByRole("textbox", { name: "Start a new thread" });
    await user.type(prompt, "Draft brief");
    await user.upload(
      screen.getByLabelText("Choose attachment file"),
      new File(["Project brief"], "brief.txt", { type: "text/plain" }),
    );
    expect(await screen.findByText("brief.txt")).toBeVisible();
    const start = screen.getByRole("button", { name: "Start thread" });
    expect(start).toBeEnabled();
    await user.click(start);

    await waitFor(() => expect(workTurnClient.startFirstTurn).toHaveBeenCalledOnce());
    expect(workThreadClient.execute).toHaveBeenCalledWith({
      kind: "create-work-thread",
      threadId: expect.any(String),
      projectId: workProjectId,
      title: "Draft brief",
      providerInstanceId: "90000000-0000-4000-8000-000000000001",
      modelId: "gpt-5",
      hostId: "local",
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
    });
    expect(workTurnClient.putAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: workThreadId, displayName: "brief.txt" }),
    );
    expect(workTurnClient.startFirstTurn).toHaveBeenCalledWith({
      attachmentIds: [workTurnClient.putAttachment.mock.calls[0]?.[0].attachmentId],
      kind: "start-work-thread-turn",
      requestId: expect.any(String),
      threadId: workThreadId,
      turnId: expect.any(String),
      prompt: "Draft brief",
      authority: {
        hostId: "local",
        projectId: workProjectId,
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        workingDirectory: ".",
        confinementPosture: "project-root-confined",
        providerInstanceId: "90000000-0000-4000-8000-000000000001",
        modelId: "gpt-5",
      },
    });
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Draft brief" }),
    ).toBeVisible();
    expect(shellApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          mode: "work",
          surface: expect.objectContaining({
            kind: "work-thread",
            threadId: workThreadId,
          }),
        }),
      }),
    );
  });

  it("keeps an uncertain first Work request private when its response is lost", async () => {
    const user = userEvent.setup();
    const shellApi = client(workShellBootstrap());
    const createdWorkThread = decodeWorkThread({
      id: workThreadId,
      projectId: workProjectId,
      title: "Draft brief",
      lifecycle: "active",
      providerInstanceId: "90000000-0000-4000-8000-000000000001" as never,
      modelId: "gpt-5" as never,
      bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
      workingDirectory: "." as never,
      version: 1,
      createdAt: "2026-07-26T09:30:00.000Z" as never,
      updatedAt: "2026-07-26T09:30:00.000Z" as never,
    });
    const workThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [createdWorkThread] })),
      execute: vi.fn(async () => ({
        kind: "thread-created" as const,
        thread: createdWorkThread,
      })),
    };
    const workTurnClient = {
      startFirstTurn: vi.fn(async () => {
        throw new Error("The first turn could not start.");
      }),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: workThreadId, turns: [] })),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/work/overview")) {
          return new Response(
            JSON.stringify({
              projectId: workProjectId,
              filesAndArtifacts: [],
              workflowsAndThreads: [],
              approvals: [],
              versions: [],
              validation: [],
              exports: [],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) {
          return canvasResponse;
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );

    const show = () =>
      render(
        <App
          contextClient={contextClient()}
          workThreadClient={workThreadClient as never}
          workTurnClient={workTurnClient as never}
          hostClient={hostClient() as never}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={workProjects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={shellApi}
        />,
      );

    const app = show();
    await user.type(
      await screen.findByRole("textbox", { name: "Start a new thread" }),
      "Draft brief",
    );
    await user.click(screen.getByRole("button", { name: "Start thread" }));

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Draft brief" }),
    ).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Start a new thread" })).toBeNull();
    expect(await screen.findByRole("textbox", { name: "Work prompt" })).toHaveValue("");
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    const saved = [...firstSendDisk.values()][0]?.firstSend;
    if (saved?.mode !== "work") throw new Error("Missing Work receipt");
    expect(workTurnClient.lookupFirstTurn).toHaveBeenCalledWith(saved.requestId);
    expect(workTurnClient.startFirstTurn).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: saved.requestId, turnId: saved.turnId }),
    );
    app.unmount();
    show();
    await screen.findByRole("button", { name: "Check again" });
    workTurnClient.lookupFirstTurn.mockResolvedValue({
      kind: "accepted",
      turn: {
        threadId: workThreadId,
        requestId: saved.requestId,
        turnId: saved.turnId,
        projectId: workProjectId,
        authority: {
          hostId: saved.authorityHostId,
          providerInstanceId: saved.providerInstanceId,
          bindingRevisionId: saved.binding,
        },
      },
    });
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("button", { name: "Open thread" })).toBeVisible();
    expect(workTurnClient.startFirstTurn).toHaveBeenCalledOnce();
    expect(workThreadClient.execute).toHaveBeenCalledOnce();
  });

  it("keeps an interrupted Work overview start for checking before another create", async () => {
    const user = userEvent.setup();
    const shellApi = client(workShellBootstrap());
    const providerApi = providersWithToolModel();
    const providerSnapshot = await providerApi.bootstrap();
    vi.mocked(providerApi.bootstrap).mockResolvedValue({
      ...providerSnapshot,
      observedStates: providerSnapshot.observedStates.map((state) => ({
        ...state,
        models: state.models.map((model) => ({
          ...model,
          options: [
            { id: "effort", displayName: "Effort", kind: "selection", values: ["low", "high"] },
          ],
        })),
      })),
    });
    const workThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(async () => {
        throw new Error("Work Project is unavailable for this window.");
      }),
    };
    const workTurnClient = {
      startFirstTurn: vi.fn(),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: workThreadId, turns: [] })),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/work/overview")) {
          return new Response(
            JSON.stringify({
              projectId: workProjectId,
              filesAndArtifacts: [],
              workflowsAndThreads: [],
              approvals: [],
              versions: [],
              validation: [],
              exports: [],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) {
          return canvasResponse;
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );

    render(
      <App
        contextClient={contextClient()}
        workThreadClient={workThreadClient as never}
        workTurnClient={workTurnClient as never}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={workProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerApi}
        shellClient={shellApi}
      />,
    );

    const prompt = await screen.findByRole("textbox", { name: "Start a new thread" });
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const effortGroup = await screen.findByRole("group", { name: "Effort" });
    await user.click(within(effortGroup).getByRole("button", { name: "High" }));
    await user.keyboard("{Escape}");
    await user.type(prompt, "Keep this overview draft");
    await user.click(screen.getByRole("button", { name: "Start thread" }));

    expect(workThreadClient.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "create-work-thread",
        modelOptionValues: { effort: "high" },
      }),
    );
    expect(workTurnClient.startFirstTurn).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    expect([...firstSendDisk.values()]).toMatchObject([
      { draft: { text: "Keep this overview draft" } },
    ]);
    expect(
      screen.queryByRole("region", { name: "Workspace pane: Keep this overview draft" }),
    ).toBeNull();
  });

  it("creates a Work thread from a draft tab and opens the authoritative thread tab", async () => {
    const user = userEvent.setup();
    const shellApi = client(workDraftShellBootstrap());
    const workThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(async () => ({
        kind: "thread-created" as const,
        thread: decodeWorkThread({
          id: workThreadId,
          projectId: workProjectId,
          title: "Release checklist",
          lifecycle: "active",
          providerInstanceId: "90000000-0000-4000-8000-000000000001" as never,
          modelId: "gpt-5" as never,
          bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
          workingDirectory: "." as never,
          version: 1,
          createdAt: "2026-07-26T09:45:00.000Z" as never,
          updatedAt: "2026-07-26T09:45:00.000Z" as never,
        }),
      })),
    };

    const workTurnClient = {
      startFirstTurn: vi.fn(async () => ({ kind: "accepted", turn: { status: "accepted" } })),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: workThreadId, turns: [] })),
    };

    render(
      <App
        contextClient={contextClient()}
        workThreadClient={workThreadClient as never}
        workTurnClient={workTurnClient as never}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={workProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shellApi}
      />,
    );

    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Release checklist",
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(workThreadClient.execute).toHaveBeenCalledWith({
      kind: "create-work-thread",
      threadId: expect.any(String),
      projectId: workProjectId,
      title: "Release checklist",
      providerInstanceId: "90000000-0000-4000-8000-000000000001",
      modelId: "gpt-5",
      hostId: "local",
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
    });
    expect(workTurnClient.startFirstTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "start-work-thread-turn",
        threadId: workThreadId,
        prompt: "Release checklist",
        authority: expect.objectContaining({
          hostId: "local",
          projectId: workProjectId,
          bindingRevisionId: "30000000-0000-4000-8000-000000000001",
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          providerInstanceId: "90000000-0000-4000-8000-000000000001",
          modelId: "gpt-5",
        }),
      }),
    );
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Release checklist" }),
    ).toBeVisible();
    expect(shellApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          mode: "work",
          surface: expect.objectContaining({
            kind: "work-thread",
            threadId: workThreadId,
          }),
        }),
      }),
    );
  });

  it("starts a Work thread with ⌘↩ without opening it, and reports a first-turn refusal to the stayed composer", async () => {
    const user = userEvent.setup();
    const shellApi = client(workDraftShellBootstrap());
    const secondWorkThreadId = "77777777-7777-4777-8777-777777777772";
    vi.mocked(firstSendStore.newFirstSendThreadId)
      .mockReturnValueOnce(workThreadId)
      .mockReturnValueOnce(secondWorkThreadId);
    let createCount = 0;
    const workThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(async (command: { readonly title?: string }) => {
        createCount += 1;
        return {
          kind: "thread-created" as const,
          thread: decodeWorkThread({
            id: createCount === 1 ? workThreadId : secondWorkThreadId,
            projectId: workProjectId,
            title: command.title ?? "Background work",
            lifecycle: "active",
            providerInstanceId: "90000000-0000-4000-8000-000000000001" as never,
            modelId: "gpt-5" as never,
            bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
            workingDirectory: "." as never,
            version: 1,
            createdAt: "2026-07-26T09:45:00.000Z" as never,
            updatedAt: "2026-07-26T09:45:00.000Z" as never,
          }),
        };
      }),
    };
    const workTurnClient = {
      startFirstTurn: vi
        .fn()
        .mockImplementationOnce(async (command) => ({
          kind: "accepted",
          turn: { ...command, projectId: command.authority.projectId, status: "accepted" },
        }))
        .mockImplementationOnce(async (command) => ({
          kind: "not-created",
          requestId: command.requestId,
          message: "Provider quota reached.",
        })),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: workThreadId, turns: [] })),
    };

    render(
      <App
        contextClient={contextClient()}
        workThreadClient={workThreadClient as never}
        workTurnClient={workTurnClient as never}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={workProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shellApi}
      />,
    );

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Stay on work");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() => expect(workThreadClient.execute).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(workTurnClient.startFirstTurn).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Thread started")).toBeVisible();
    expect(prompt).toHaveValue("");
    expect(screen.queryByRole("region", { name: "Workspace pane: Stay on work" })).toBeNull();
    expect(shellApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          mode: "work",
          surface: expect.objectContaining({ kind: "work-thread" }),
        }),
      }),
    );

    await user.type(prompt, "Second work fails");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(await screen.findByText("1 started, 1 couldn't start")).toBeVisible();
    expect(
      await within(await openNotices(user)).findByText("GPT-5: Provider quota reached."),
    ).toBeVisible();
    expect(prompt).toHaveValue("");
    expect(shellApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          mode: "work",
          surface: expect.objectContaining({ kind: "work-thread" }),
        }),
      }),
    );
    expect(composerThreadDrafts.read("work", secondWorkThreadId)).toBeUndefined();
    expect([...firstSendDisk.values()]).toMatchObject([
      {
        firstSend: { threadId: secondWorkThreadId, phase: "refused" },
        draft: { text: "Second work fails" },
      },
    ]);
  });

  it("preserves the Work draft tab when create fails before a first turn", async () => {
    const user = userEvent.setup();
    const shellApi = client(workDraftShellBootstrap());
    const workThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(async () => {
        throw new Error("Selected provider is unavailable.");
      }),
    };
    const workTurnClient = {
      startFirstTurn: vi.fn(),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: workThreadId, turns: [] })),
    };

    render(
      <App
        contextClient={contextClient()}
        workThreadClient={workThreadClient as never}
        workTurnClient={workTurnClient as never}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={workProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shellApi}
      />,
    );

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Do not lose this Work draft");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    expect(workThreadClient.execute).toHaveBeenCalled();
    expect(workTurnClient.startFirstTurn).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    expect([...firstSendDisk.values()]).toMatchObject([
      { draft: { text: "Do not lose this Work draft" } },
    ]);
    expect(
      await screen.findByText(
        /Selected provider is unavailable\. Check the first message in recovery/,
      ),
    ).toBeVisible();
  });

  it("puts the active thread's context usage on the composer and keeps the dock free of Context", async () => {
    const user = userEvent.setup();
    const inspect = vi.fn<ContextClient["inspect"]>(async ({ subject }) => {
      const snapshot = contextFixture();
      const latestSent = snapshot.latestSent;
      const capacity = snapshot.capacity;
      const displayLabel =
        String(subject.aggregateId) === String(createdChatThreadId)
          ? "Exact created chat"
          : "Older chat";
      return {
        ...snapshot,
        subject,
        displayLabel,
        next: {
          ...snapshot.next,
          manifest: { ...snapshot.next.manifest, subject },
        },
        ...(latestSent === undefined
          ? {}
          : { latestSent: { ...latestSent, manifest: { ...latestSent.manifest, subject } } }),
        ...(capacity === undefined ? {} : { capacity: { ...capacity, subject } }),
      };
    });
    const readCompaction = vi.fn<ContextClient["readCompaction"]>(async (subject) =>
      compactionStateFixture(subject, {
        compaction: { status: "available" },
        executor: {
          kind: "host",
          providerInstanceId: contextFixture().modelLimits.providerInstanceId,
          modelId: "model-a",
        },
      }),
    );
    const contextApi: ContextClient = {
      inspect,
      execute: vi.fn(),
      readCompaction,
      externalContentAvailable: false,
      readExternalContent: vi.fn(),
      clearExternalContent: vi.fn(),
    };

    render(
      <App
        chatClient={chats()}
        contextClient={contextApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Exact created chat" }),
    ).toBeVisible();
    await waitFor(() =>
      expect(contextApi.inspect).toHaveBeenCalledWith(
        {
          subject: { aggregateType: "chat-thread", aggregateId: String(createdChatThreadId) },
        },
        expect.any(AbortSignal),
      ),
    );
    const inspectCalls = inspect.mock.calls.length;
    const created = screen.getByRole("region", { name: "Workspace pane: Exact created chat" });
    const meter = await within(created).findByRole("button", {
      name: /Show context usage for Exact created chat/i,
    });
    expect(meter).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Workspace pane: Older chat" })).queryByRole(
        "button",
        { name: /context usage/i },
      ),
    ).toBeNull();

    await user.click(meter);
    const popover = screen.getByRole("dialog", { name: "Context window" });
    expect(popover).toHaveTextContent("Context window104 / 1K (10%)");
    await user.click(within(popover).getByRole("button", { name: "Context breakdown" }));
    expect(popover).toHaveTextContent("Last sent · Model A · Provider reported");
    expect(popover).toHaveTextContent("Free space79680%");
    expect(popover).toHaveTextContent(/Tools2 loaded · 6 deferred/);
    expect(inspect.mock.calls.length).toBe(inspectCalls);
    // The focused thread's compaction state is read from the host for its subject.
    expect(readCompaction).toHaveBeenCalledWith(
      { aggregateType: "chat-thread", aggregateId: String(createdChatThreadId) },
      expect.any(AbortSignal),
    );
    expect(within(popover).getByRole("button", { name: "Compact session" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Inspect context" }));
    expect(await screen.findByRole("dialog", { name: "Context inspector" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Rebuild context plan" })).toBeVisible();
    expect(inspect.mock.calls.length).toBe(inspectCalls);
    await user.click(screen.getByRole("button", { name: "Pin Repository search next turn" }));
    expect(contextApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "update-context-overrides" }),
      expect.any(AbortSignal),
    );

    await user.keyboard("{Escape}");
    await user.keyboard("{Control>}{Shift>}u{/Shift}{/Control}");
    expect(screen.getByRole("dialog", { name: "Context window" })).toBeVisible();
    expect(inspect.mock.calls.length).toBe(inspectCalls);

    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open Right sidebar" })).toBeNull();
  });

  it("resumes the focused pane's context after Settings uncovers it", async () => {
    const user = userEvent.setup();
    const contextApi = contextClient();
    render(
      <App
        chatClient={chats()}
        contextClient={contextApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );
    const subject = { aggregateType: "chat-thread", aggregateId: String(createdChatThreadId) };
    await waitFor(() =>
      expect(contextApi.inspect).toHaveBeenCalledWith({ subject }, expect.any(AbortSignal)),
    );
    await openSettingsFromSidebar(user);
    await screen.findByRole("region", { name: "Settings" });
    vi.mocked(contextApi.inspect).mockClear();
    // Returning to the window leaves the thread behind Settings.
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      fireEvent(document, new Event("visibilitychange"));
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      expect(contextApi.inspect).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
    }
    await leaveSettings(user);
    await waitFor(() =>
      expect(contextApi.inspect).toHaveBeenCalledWith(
        { subject, afterSequence: contextFixture().sequence },
        expect.any(AbortSignal),
      ),
    );
  });

  it("closes the previous pane's context popover and retargets usage when the active pane changes", async () => {
    const user = userEvent.setup();
    const contextApi: ContextClient = {
      inspect: vi.fn(async ({ subject }) => {
        const snapshot = contextFixture();
        const latestSent = snapshot.latestSent;
        const capacity = snapshot.capacity;
        const displayLabel =
          String(subject.aggregateId) === String(createdChatThreadId)
            ? "Exact created chat"
            : "Older chat";
        return {
          ...snapshot,
          subject,
          displayLabel,
          next: {
            ...snapshot.next,
            manifest: { ...snapshot.next.manifest, subject },
          },
          ...(latestSent === undefined
            ? {}
            : { latestSent: { ...latestSent, manifest: { ...latestSent.manifest, subject } } }),
          ...(capacity === undefined ? {} : { capacity: { ...capacity, subject } }),
        };
      }),
      execute: vi.fn(),
      readCompaction: vi.fn(async (subject) => compactionStateFixture(subject)),
      externalContentAvailable: false,
      readExternalContent: vi.fn(),
      clearExternalContent: vi.fn(),
    };

    render(
      <App
        chatClient={chats()}
        contextClient={contextApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(splitChatShellBootstrap())}
      />,
    );

    const created = await screen.findByRole("region", {
      name: "Workspace pane: Exact created chat",
    });
    await user.click(
      await within(created).findByRole("button", {
        name: /Show context usage for Exact created chat/i,
      }),
    );
    expect(screen.getByRole("dialog", { name: "Context window" })).toBeVisible();

    await user.click(screen.getByRole("region", { name: "Workspace pane: Older chat" }));
    expect(screen.queryByRole("dialog", { name: "Context window" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(contextApi.inspect).toHaveBeenCalledWith(
        {
          subject: { aggregateType: "chat-thread", aggregateId: String(oldChatThreadId) },
        },
        expect.any(AbortSignal),
      ),
    );
    const older = screen.getByRole("region", { name: "Workspace pane: Older chat" });
    expect(
      await within(older).findByRole("button", { name: /Show context usage for Older chat/i }),
    ).toBeVisible();
    expect(within(created).queryByRole("button", { name: /context usage/i })).toBeNull();
  });

  it("previews and authoritatively commits a wide left-sidebar resize", async () => {
    const shellApi = client();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );
    expect(await screen.findByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    const separator = screen.getByRole("separator", { name: "Resize navigation sidebar" });
    Object.assign(separator, {
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
      setPointerCapture: vi.fn(),
    });

    // The handle sits on the sidebar's edge, which is the default width.
    fireEvent.pointerDown(separator, { button: 0, clientX: 280, pointerId: 30 });
    fireEvent.pointerMove(separator, { clientX: 300, pointerId: 30 });
    await waitFor(() =>
      expect(document.querySelector(".shell")).toHaveStyle({ "--octant-sidebar-width": "300px" }),
    );
    expect(shellApi.execute).not.toHaveBeenCalled();

    fireEvent.pointerUp(separator, { clientX: 300, pointerId: 30 });
    await waitFor(() =>
      expect(shellApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "replace-settings",
          settings: expect.objectContaining({ sidebarWidth: 300 }),
        }),
      ),
    );
    expect(document.querySelector(".shell")).toHaveStyle({ "--octant-sidebar-width": "300px" });
  });

  it("hides and restores a sidebar thread-row property through Sidebar settings", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    const shellApi = client();
    const codeApi = codes();
    const codeValue = await codeApi.bootstrap();
    const codeThread = codeValue.threads[0];
    if (codeThread === undefined) throw new Error("Expected the Code bootstrap to hold a thread.");
    const runtime = [
      {
        executing: false,
        threadId: codeThread.id,
        checkoutChip: { checkoutKind: "managed-worktree", label: "feature/sidebar" },
      },
    ] as const;
    codeApi.bootstrap = vi.fn(async () => ({ ...codeValue, runtime }) as never);
    codeApi.navigation = vi.fn(
      async () => ({ activity: [], runtime, threads: codeValue.threads }) as never,
    );

    render(
      <App
        codeClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    const row = await screen.findByRole("button", { name: /Controller foundation/ });
    expect(within(row).getByText("feature/sidebar")).toBeVisible();

    await openSettingsFromSidebar(user);
    fireEvent.click(await screen.findByRole("button", { name: "Appearance" }));
    await user.click(await screen.findByRole("tab", { name: "Sidebar" }));
    await user.click(
      within(await screen.findByRole("group", { name: "Sidebar view" })).getByRole("button", {
        name: "Project tree",
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Hide Branch" }));
    const defaults = settingsPastFirstRun().sidebarRowProperties;
    expect(shellApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "replace-settings",
        settings: expect.objectContaining({
          // The List row's mirrored properties follow its three-line layout,
          // which carries the branch; only the Project tree row changes.
          sidebarRowProperties: expect.objectContaining({
            projects: { ...defaults.projects, branch: false },
          }),
        }),
      }),
    );

    await leaveSettings(user);
    await waitFor(() =>
      expect(
        within(screen.getByRole("button", { name: /Controller foundation/ })).queryByText(
          "feature/sidebar",
        ),
      ).toBeNull(),
    );

    // The saved choice comes back with the page, so the layout is a persisted
    // setting rather than renderer state that dies with the surface.
    await openSettingsFromSidebar(user);
    fireEvent.click(await screen.findByRole("button", { name: "Appearance" }));
    await user.click(await screen.findByRole("tab", { name: "Sidebar" }));
    await user.click(
      within(await screen.findByRole("group", { name: "Sidebar view" })).getByRole("button", {
        name: "Project tree",
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Show Branch" }));
    await leaveSettings(user);
    await waitFor(() =>
      expect(
        within(screen.getByRole("button", { name: /Controller foundation/ })).getByText(
          "feature/sidebar",
        ),
      ).toBeVisible(),
    );
  }, 15_000);

  it("adopts sidebar row choices a renderer stored before the host owned them", async () => {
    const legacyActivity = {
      project: false,
      branch: false,
      pullRequest: false,
      lastUpdated: true,
      status: true,
    };
    window.localStorage.setItem(
      "octant.sidebar.row-properties.v1.activity",
      JSON.stringify(legacyActivity),
    );
    const shellApi = client();

    render(
      <App
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    const defaults = settingsPastFirstRun().sidebarRowProperties;
    await vi.waitFor(() =>
      expect(shellApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "replace-settings",
          settings: expect.objectContaining({
            sidebarRowProperties: { ...defaults, activity: legacyActivity },
          }),
        }),
      ),
    );
    expect(window.localStorage.getItem("octant.sidebar.row-properties.v1.activity")).toBeNull();
  });

  it("keeps the committed desktop width and omits horizontal resizing when responsive", async () => {
    render(
      <App
        isNarrow
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({
          ...codeShellBootstrap(),
          settings: { ...settingsPastFirstRun(), sidebarWidth: 320 },
        })}
      />,
    );

    expect(await screen.findByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    expect(screen.queryByRole("separator", { name: "Resize navigation sidebar" })).toBeNull();
    expect(document.querySelector(".shell")).toHaveStyle({ "--octant-sidebar-width": "320px" });
  });

  it("shows Project memory on Overview and refuses a restored Project memory dock tab", async () => {
    const user = userEvent.setup();
    const value = projectBootstrap();
    const secondProject = { ...value.active[0]!, id: otherProjectId, name: "Other Repository" };
    const projectApi = projects({
      ...value,
      active: [...value.active, secondProject],
      availability: [
        { ...value.availability[0]!, status: "available" as const },
        { ...value.availability[0]!, projectId: otherProjectId, status: "available" as const },
      ],
    });
    const shellApi = client({
      ...codeShellBootstrap(),
      settings: { ...settingsPastFirstRun(), lastContextSurface: "project-memory" },
    });
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    vi.mocked(projectApi.memory).mockResolvedValue({
      projectId,
      active: [
        {
          id: "00000000-0000-4000-8000-000000000882",
          projectId,
          kind: "fact",
          content: "Keep this Project's memory visible.",
          provenance: { kind: "user-authored" },
          author: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000881" },
          status: "active",
          version: 1,
          createdAt: "2026-08-11T09:00:00.000Z",
          updatedAt: "2026-08-11T09:00:00.000Z",
        },
      ],
      history: [],
    } as never);

    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    await openSidebarProject(user, "Octant");
    const overview = (await screen.findByDisplayValue("Octant")).closest(".project-overview");
    if (!(overview instanceof HTMLElement)) throw new Error("Expected Octant Overview.");
    await openProjectMemory(user, overview);
    expect(await within(overview).findByText("Keep this Project's memory visible.")).toBeVisible();
    expect(document.querySelector("#environment-hub, #context-sidebar")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Project memory" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Navigator" })).not.toBeInTheDocument();
    expect(projectApi.memory).toHaveBeenCalledWith(projectId);

    vi.mocked(projectApi.memory).mockImplementation(async (requestedProjectId) => ({
      projectId: requestedProjectId,
      active: [],
      history: [],
    }));
    await openSidebarProject(user, "Other Repository");
    const otherOverview = screen.getByDisplayValue("Other Repository").closest(".project-overview");
    if (!(otherOverview instanceof HTMLElement)) throw new Error("Expected other Overview.");
    await waitFor(() => expect(projectApi.memory).toHaveBeenCalledWith(otherProjectId));
    expect(within(otherOverview).queryByText("Keep this Project's memory visible.")).toBeNull();
  });

  it("opens Navigator in the main workspace without changing the active Project or thread, and reuses it on reopen", async () => {
    const user = userEvent.setup();
    const opened = { count: 0 };
    render(
      <App
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        navigatorAssistantClient={navigatorAssistantClient(opened)}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({ ...codeShellBootstrap(), settings: settingsPastFirstRun() })}
      />,
    );

    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    expect(pane).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Navigator" }));

    const navigator = await screen.findByRole("region", { name: "Navigator" });
    expect(navigator).toBeVisible();
    expect(navigator.closest(".navigator-workspace-layer")).not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "Navigator" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    // Opening Navigator in the main workspace asks the host for its conversation once.
    await waitFor(() => expect(opened.count).toBe(1));

    await user.click(within(navigator).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Navigator" })).toBeNull();
    // Closing Navigator restores the exact active thread underneath.
    expect(screen.getByRole("region", { name: "Workspace pane: Controller foundation" })).toBe(
      pane,
    );

    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Navigator" }));
    expect(await screen.findByRole("region", { name: "Navigator" })).toBe(navigator);
    // It only hid, so its conversation was not opened a second time.
    expect(opened.count).toBe(1);
  });

  it("lets Navigator be added as a thread dock tab bound to that thread's context", async () => {
    const user = userEvent.setup();
    const opened = { count: 0 };
    render(
      <App
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        navigatorAssistantClient={navigatorAssistantClient(opened)}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({ ...codeShellBootstrap(), settings: settingsPastFirstRun() })}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    const addTool = await openAddToolMenu(user, dock);
    await user.click(within(addTool).getByRole("menuitem", { name: "Navigator" }));

    expect(await within(dock).findByRole("tab", { name: "Navigator" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const navigator = await within(dock).findByRole("region", { name: "Navigator" });
    expect(navigator).toBeVisible();
    // Wait for the lazy dock module to mount inside the tile, then confirm the
    // dock tile remains the sole Navigator region landmark.
    expect(await within(navigator).findByRole("heading", { name: "Navigator" })).toBeVisible();
    expect(within(dock).getAllByRole("region", { name: "Navigator" })).toHaveLength(1);
    await waitFor(() => expect(opened.count).toBe(1));
  });

  it("opens memory for the invoking Chat Project instead of the globally active split", async () => {
    const user = userEvent.setup();
    const betaMemory = deferred<Awaited<ReturnType<ProjectClient["memory"]>>>();
    const firstChatProject = {
      id: projectId,
      type: "chat",
      name: "Project Alpha",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-08-11T09:00:00.000Z",
      updatedAt: "2026-08-11T09:00:00.000Z",
    } as ProjectBootstrap["active"][number];
    const secondChatProject = {
      ...firstChatProject,
      id: otherProjectId,
      name: "Project Beta",
      rank: "1/1" as ProjectBootstrap["active"][number]["rank"],
    };
    const projectApi = projects({
      active: [firstChatProject, secondChatProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn((requestedProjectId) => {
      if (String(requestedProjectId) === String(otherProjectId)) return betaMemory.promise;
      return Promise.resolve({
        projectId: requestedProjectId,
        active: Array.from({ length: 9 }, (_, index) => ({
          id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
          projectId: requestedProjectId,
          kind: "fact",
          content: `Memory ${index + 1}`,
          provenance: { kind: "user-authored" },
          author: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000801" },
          status: "active",
          version: 1,
          createdAt: "2026-08-11T09:00:00.000Z",
          updatedAt: "2026-08-11T09:00:00.000Z",
        })),
        history: [],
      } as never);
    });
    const initial = chatShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const withFirstProject = applyWorkspaceOperation(initial.workspace, {
      kind: "open-surface",
      mode: "chat",
      paneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000883" as never,
        projectId,
        mode: "chat",
        title: "Project Alpha",
      },
    });
    // A pane holds one surface, so the second Project opens through a split
    // rather than a second tab in the same group.
    const splitProjects = applyWorkspaceOperation(withFirstProject, {
      kind: "split-pane",
      mode: "chat",
      targetPaneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000884" as never,
        projectId: otherProjectId,
        mode: "chat",
        title: "Project Beta",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000885" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000886" as never,
      newPaneId: "00000000-0000-4000-8000-000000000887" as never,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });

    render(
      <App
        chatClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({
          ...initial,
          workspace: splitProjects,
          workspaceVersion: splitProjects.version,
        })}
      />,
    );

    const alphaOverview = await screen.findByDisplayValue("Project Alpha");
    const alphaProject = alphaOverview.closest(".project-overview");
    if (!(alphaProject instanceof HTMLElement)) throw new Error("Expected Project Alpha overview.");
    await openProjectMemory(user, alphaProject);
    const alphaMemory = await within(alphaProject).findByRole("region", { name: "Project memory" });
    expect(await within(alphaMemory).findByText("Memory 1")).toBeVisible();

    const betaOverview = screen.getByDisplayValue("Project Beta").closest(".project-overview");
    if (!(betaOverview instanceof HTMLElement)) throw new Error("Expected Project Beta overview.");
    await openProjectMemory(user, betaOverview);
    const betaMemoryRegion = within(betaOverview).getByRole("region", { name: "Project memory" });
    expect(within(betaMemoryRegion).queryByText("Memory 1")).not.toBeInTheDocument();
    expect(within(betaMemoryRegion).getByRole("button", { name: "Add memory" })).toBeDisabled();

    betaMemory.resolve({ projectId: otherProjectId, active: [], history: [] } as never);
    await waitFor(() =>
      expect(within(betaMemoryRegion).getByRole("button", { name: "Add memory" })).toBeEnabled(),
    );
    expect(within(betaMemoryRegion).queryByText("Memory 1")).not.toBeInTheDocument();
  });

  it("keeps each Overview's memory with its Project when another pane is activated", async () => {
    const user = userEvent.setup();
    const firstChatProject = {
      id: projectId,
      type: "chat",
      name: "Project Alpha",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-08-11T09:00:00.000Z",
      updatedAt: "2026-08-11T09:00:00.000Z",
    } as ProjectBootstrap["active"][number];
    const secondChatProject = {
      ...firstChatProject,
      id: otherProjectId,
      name: "Project Beta",
      rank: "1/1" as ProjectBootstrap["active"][number]["rank"],
    };
    const projectApi = projects({
      active: [firstChatProject, secondChatProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn(
      async (requestedProjectId) =>
        ({ projectId: requestedProjectId, active: [], history: [] }) as never,
    );
    const initial = chatShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const withFirstProject = applyWorkspaceOperation(initial.workspace, {
      kind: "open-surface",
      mode: "chat",
      paneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000883" as never,
        projectId,
        mode: "chat",
        title: "Project Alpha",
      },
    });
    const splitProjects = applyWorkspaceOperation(withFirstProject, {
      kind: "split-pane",
      mode: "chat",
      targetPaneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000884" as never,
        projectId: otherProjectId,
        mode: "chat",
        title: "Project Beta",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000885" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000886" as never,
      newPaneId: "00000000-0000-4000-8000-000000000887" as never,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });

    render(
      <App
        chatClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({
          ...initial,
          workspace: splitProjects,
          workspaceVersion: splitProjects.version,
        })}
      />,
    );

    const alphaOverview = await screen.findByDisplayValue("Project Alpha");
    const alphaProject = alphaOverview.closest(".project-overview");
    if (!(alphaProject instanceof HTMLElement)) throw new Error("Expected Project Alpha overview.");
    await openProjectMemory(user, alphaProject);
    expect(within(alphaProject).getByRole("region", { name: "Project memory" })).toBeVisible();

    await user.click(screen.getByDisplayValue("Project Beta"));
    const betaOverview = screen.getByDisplayValue("Project Beta").closest(".project-overview");
    if (!(betaOverview instanceof HTMLElement)) throw new Error("Expected Project Beta overview.");
    expect(within(betaOverview).queryByText("Project Alpha")).not.toBeInTheDocument();
    await openProjectMemory(user, betaOverview);
    expect(within(betaOverview).getByRole("region", { name: "Project memory" })).toBeVisible();
    await waitFor(() => expect(projectApi.memory).toHaveBeenCalledWith(otherProjectId));
  });

  it("does not attribute Overview memory to a pane that holds no Project", async () => {
    const user = userEvent.setup();
    const chatProject = {
      id: projectId,
      type: "chat",
      name: "Project Alpha",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-08-11T09:00:00.000Z",
      updatedAt: "2026-08-11T09:00:00.000Z",
    } as ProjectBootstrap["active"][number];
    const projectApi = projects({
      active: [chatProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn(
      async () =>
        ({
          projectId,
          active: [
            {
              id: "00000000-0000-4000-8000-000000000892",
              projectId,
              kind: "fact",
              content: "Alpha remembers the roadmap.",
              provenance: { kind: "user-authored" },
              author: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000891" },
              status: "active",
              version: 1,
              createdAt: "2026-08-11T09:00:00.000Z",
              updatedAt: "2026-08-11T09:00:00.000Z",
            },
          ],
          history: [],
        }) as never,
    );
    const initial = chatShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const withProject = applyWorkspaceOperation(initial.workspace, {
      kind: "open-surface",
      mode: "chat",
      paneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000893" as never,
        projectId,
        mode: "chat",
        title: "Project Alpha",
      },
    });
    const withThreadPane = applyWorkspaceOperation(withProject, {
      kind: "split-pane",
      mode: "chat",
      targetPaneId: layout.paneId,
      surface: {
        kind: "chat-thread",
        id: "00000000-0000-4000-8000-000000000894" as never,
        threadId: oldChatThreadId as never,
        mode: "chat",
        title: "Older chat",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000895" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000896" as never,
      newPaneId: "00000000-0000-4000-8000-000000000897" as never,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });

    render(
      <App
        chatClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({
          ...initial,
          workspace: withThreadPane,
          workspaceVersion: withThreadPane.version,
        })}
      />,
    );

    const alphaOverview = await screen.findByDisplayValue("Project Alpha");
    const alphaProject = alphaOverview.closest(".project-overview");
    if (!(alphaProject instanceof HTMLElement)) throw new Error("Expected Project Alpha overview.");
    await openProjectMemory(user, alphaProject);
    const alphaMemory = await within(alphaProject).findByRole("region", { name: "Project memory" });
    await within(alphaMemory).findByText("Alpha remembers the roadmap.");

    await user.click(screen.getByRole("region", { name: "Workspace pane: Older chat" }));

    expect(screen.queryByRole("tab", { name: "Project memory" })).not.toBeInTheDocument();
    expect(alphaMemory).toHaveTextContent("Alpha remembers the roadmap.");
    expect(
      screen.getByRole("region", { name: "Workspace pane: Older chat" }),
    ).not.toHaveTextContent("Alpha remembers the roadmap.");
  });

  it("shows a Chat Project one threads list in its Overview and opens a thread from it", async () => {
    const user = userEvent.setup();
    const chatProject = {
      id: projectId,
      type: "chat",
      name: "Project Alpha",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-08-11T09:00:00.000Z",
      updatedAt: "2026-08-11T09:00:00.000Z",
    } as ProjectBootstrap["active"][number];
    const projectApi = projects({
      active: [chatProject],
      archived: [],
      availability: [],
      memory: [],
    });
    projectApi.memory = vi.fn(async (requestedProjectId) => ({
      projectId: requestedProjectId,
      active: [],
      history: [],
    }));
    const initial = chatShellBootstrap();
    const layout = initial.workspace.layouts.chat;
    if (layout.kind !== "pane") throw new Error("Expected the default Chat pane.");
    const withProject = applyWorkspaceOperation(initial.workspace, {
      kind: "open-surface",
      mode: "chat",
      paneId: layout.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000888" as never,
        projectId,
        mode: "chat",
        title: "Project Alpha",
      },
    });

    render(
      <App
        chatClient={chats({ threadProjectId: String(projectId) })}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client({
          ...initial,
          workspace: withProject,
          workspaceVersion: withProject.version,
        })}
      />,
    );

    // Chat Projects already carry their own threads list, which can create a
    // thread and expand the full list, so the shared section stands down and
    // the overview shows exactly one list rather than the same threads twice.
    // The Active threads region is in the document while Chat bootstrap is
    // still loading, so wait for the thread row rather than treating the
    // heading as a filled list.
    const threads = await screen.findByRole("region", { name: "Active threads" });
    expect(
      screen.queryByRole("region", { name: /Threads and recent activity/ }),
    ).not.toBeInTheDocument();
    // The region exists while the list still says Loading, so wait for the
    // thread row rather than clicking a button that has not been rendered yet.
    await user.click(await within(threads).findByRole("button", { name: /Older chat/ }));

    expect(await screen.findByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
  });

  it("keeps the owning Code Project active while a Code thread tab is selected", async () => {
    const user = userEvent.setup();
    const projectApi = projects({
      ...projectBootstrap(),
      availability: [{ ...projectBootstrap().availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    const shell = codeShellBootstrap();

    render(
      <App
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({
          ...shell,
          settings: { ...shell.settings, lastContextSurface: "project-memory" },
        })}
      />,
    );

    expect(
      await screen.findByRole(
        "region",
        { name: "Workspace pane: Controller foundation" },
        { timeout: 5_000 },
      ),
    ).toBeVisible();
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    expect(within(dock).queryByRole("tab", { name: "Project memory" })).not.toBeInTheDocument();
    expect(within(dock).queryByRole("tab", { name: "Navigator" })).not.toBeInTheDocument();
    expect(within(dock).queryByRole("tab", { name: "Thread tools" })).not.toBeInTheDocument();
    expect(within(dock).queryByRole("button", { name: "Project memory" })).not.toBeInTheDocument();
    expect(within(dock).queryByRole("button", { name: "Thread tools" })).not.toBeInTheDocument();
    const addTool = await openAddToolMenu(user, dock);
    expect(within(addTool).getByRole("menuitem", { name: /^Files/ })).toBeVisible();
    expect(within(addTool).getByRole("menuitem", { name: "Navigator" })).toBeVisible();
    await user.click(within(addTool).getByRole("menuitem", { name: "More tools" }));
    expect(within(addTool).queryByRole("menuitem", { name: /^Plan/ })).not.toBeInTheDocument();
    expect(within(addTool).queryByRole("menuitem", { name: /^Delivery/ })).not.toBeInTheDocument();
    expect(within(addTool).getByRole("menuitem", { name: /^Agents/ })).toBeVisible();
  });

  it.each([
    ["chat", "Agents list"],
    ["code", "Environment"],
    ["code", "Agents list"],
  ])(
    "opens completed replies in %s and returns from %s on every Agents request",
    async (mode, openedFrom) => {
      const user = userEvent.setup();
      const runId = decodeAgentRunId("30000000-0000-4000-8000-000000000003");
      const finishedRunId = decodeAgentRunId("30000000-0000-4000-8000-000000000004");
      const agentRunClient: AgentRunClient = {
        parentSummary: vi.fn(async (parentThreadId) => ({
          parentThreadId,
          entries: [
            { runId, task: "Inspect parser", lifecycleStatus: "running" },
            { runId: finishedRunId, task: "Earlier review", lifecycleStatus: "completed" },
          ].map((entry) => ({
            ...entry,
            parentThreadId,
            requestId: String(entry.runId),
            role: "review",
            executionKind: "octant-managed",
            usageQuality: "unavailable",
            resultAcknowledgement: { required: false, acknowledged: false },
            ...(entry.runId === finishedRunId
              ? {
                  resultPackets: [
                    resultPacketFixture({
                      runId: finishedRunId,
                      parentThreadId,
                      reportedSummary: {
                        status: "available",
                        text: "Retained completed reply",
                        truncated: false,
                      },
                    }),
                  ],
                }
              : {}),
            version: 1,
            updatedAt: "2026-09-26T19:00:35.599Z",
          })),
        })),
        conversation: vi.fn(async () => {
          throw new Error("No live transcript in this fixture");
        }),
        center: vi.fn(async () => ({ items: [] })),
        snapshotCanvas: vi.fn(),
        acknowledge: vi.fn(),
        cancel: vi.fn(),
        steer: vi.fn(),
        retry: vi.fn(),
        resume: vi.fn(),
        usageResume: vi.fn(),
      };
      render(
        <App
          agentRunClient={agentRunClient}
          chatClient={chats()}
          codeClient={codes()}
          providerClient={providers()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(mode === "chat" ? chatShellBootstrap() : codeShellBootstrap())}
        />,
      );

      if (mode === "chat") {
        const [olderChat] = await screen.findAllByRole("button", { name: /Older chat/ });
        if (olderChat === undefined) throw new Error("Expected Chat navigation");
        await user.click(olderChat);
      }
      expect(screen.queryByRole("group", { name: "Agents" })).not.toBeInTheDocument();
      const openEnvironmentCard = async () => {
        const existing = screen.queryByRole("region", { name: "Environment" });
        if (existing !== null) return existing;
        const buttons = await screen.findAllByRole("button", { name: "Environment" });
        const target = buttons[0];
        if (target === undefined) throw new Error("Expected Environment button");
        await user.click(target);
        return await screen.findByRole("region", { name: "Environment" });
      };
      if (openedFrom === "Environment") {
        const environment = await openEnvironmentCard();
        await user.click(
          await within(environment).findByRole("button", { name: /^Inspect parser/ }),
        );
        // A row in Environment's Running group opens the subagent as a thread of
        // its own, beside its parent; clicking Agents opens the full Agents list.
        expect(await screen.findByRole("region", { name: "Agent" })).toBeVisible();
      } else {
        await showRightUtilityDock(user);
        const dock = screen.getByRole("complementary", { name: "Side panel" });
        await openFromPanelAdd(user, "Agents");
        await act(async () => {
          await import("./dockModules/AgentsModule");
        });
        await user.click(await within(dock).findByRole("button", { name: /^Inspect parser/ }));
        const opened = screen.getByRole("complementary", { name: "Side panel" });
        expect(await within(opened).findByRole("region", { name: "Agent" })).toBeVisible();
      }
      const returnToAgentsList = async () => {
        if (mode === "code") {
          const parentPane = screen.queryByRole("region", {
            name: "Workspace pane: Controller foundation",
          });
          if (parentPane !== null) await user.click(parentPane);
          const environment = await openEnvironmentCard();
          await user.click(await within(environment).findByRole("button", { name: /^Agents/ }));
        } else {
          const dock = screen.getByRole("complementary", { name: "Side panel" });
          await user.click(within(dock).getByRole("button", { name: /Back to agents/i }));
        }
      };
      for (let request = 0; request < 2; request += 1) {
        await returnToAgentsList();
        const dock = await screen.findByRole("complementary", { name: "Side panel" });
        expect(await within(dock).findByRole("button", { name: /^Earlier review/ })).toBeVisible();
        expect(within(dock).getByRole("region", { name: "Agents" })).toBeVisible();
        expect(within(dock).queryByRole("region", { name: "Agent" })).not.toBeInTheDocument();
        await user.click(within(dock).getByRole("button", { name: /^Inspect parser/ }));
        expect(await within(dock).findByRole("region", { name: "Agent" })).toBeVisible();
      }
      await returnToAgentsList();
      const dock = screen.getByRole("complementary", { name: "Side panel" });
      await user.click(await within(dock).findByRole("button", { name: /^Earlier review/ }));
      expect(await within(dock).findByText("Retained completed reply")).toBeVisible();
      expect(within(dock).queryByRole("button", { name: "Terminal" })).not.toBeInTheDocument();
      expect(agentRunClient.conversation).toHaveBeenCalledWith(runId);
      expect(agentRunClient.cancel).not.toHaveBeenCalled();
    },
  );

  it.each(["ordinary Review", "a thread switch", "its subagent tab"])(
    "opens captured generations without reading the parent checkout and forgets them after %s",
    async (returnThrough) => {
      const user = userEvent.setup();
      const packet = resultPacketFixture({
        parentThreadId: decodeAgentRunParentThreadId(String(codeThreadId)),
      });
      const reviewMetadata = {
        capturedAt: packet.occurredAt,
        baseTree: "a".repeat(40),
        resultTree: "b".repeat(40),
        changedPaths: ["src/parser.ts"],
        truncated: false,
      };
      const packets = [1, 2].map((generation) => ({
        ...packet,
        generation,
        review: reviewMetadata,
        files: {
          ...packet.files,
          reviewStatus: "available" as const,
          items:
            generation === 2
              ? []
              : [
                  ...packet.files.items,
                  {
                    path: "reported-only.ts",
                    change: "modified" as const,
                    reference: "report",
                    source: "provider-reported" as const,
                    verified: false as const,
                  },
                ],
        },
      }));
      const review = vi.fn<NonNullable<AgentRunClient["review"]>>(async (runId, generation) => ({
        runId,
        parentThreadId: packet.parentThreadId,
        generation,
        status: "available",
        snapshot: {
          ...reviewMetadata,
          diff: `diff --git a/src/parser.ts b/src/parser.ts\n--- a/src/parser.ts\n+++ b/src/parser.ts\n@@ -1 +1 @@\n-before\n+captured generation ${generation}\n`,
        },
      }));
      const agentRunClient: AgentRunClient = {
        review,
        parentSummary: vi.fn(async (parentThreadId) => ({
          parentThreadId,
          entries: [
            {
              runId: packet.runId,
              parentThreadId,
              requestId: "captured-review",
              task: "Review parser",
              role: "review",
              lifecycleStatus: "completed",
              executionKind: "octant-managed",
              usageQuality: "unavailable",
              resultAcknowledgement: { required: true, acknowledged: false },
              version: 1,
              updatedAt: packet.occurredAt,
              resultPackets: packets,
            },
          ],
        })),
        conversation: vi.fn(async () => {
          throw new Error("No live transcript in this fixture");
        }),
        center: vi.fn(),
        snapshotCanvas: vi.fn(),
        acknowledge: vi.fn(),
        cancel: vi.fn(),
        steer: vi.fn(),
        retry: vi.fn(),
        resume: vi.fn(),
        usageResume: vi.fn(),
      };
      const codeApi = codes();
      const bootstrap = await codeApi.bootstrap();
      const original = await codeApi.thread(codeThreadId);
      const otherId = decodeCodeThreadId("00000000-0000-4000-8000-000000000807");
      const otherThread = { ...original.thread, id: otherId, title: "Another Code thread" };
      vi.mocked(codeApi.bootstrap).mockResolvedValue({
        ...bootstrap,
        threads: [...bootstrap.threads, otherThread],
      });
      vi.mocked(codeApi.navigation).mockResolvedValue({
        threads: [...bootstrap.threads, otherThread],
        activity: [],
        runtime: [],
      });
      vi.mocked(codeApi.thread).mockImplementation(async (id) => ({
        ...original,
        thread: String(id) === String(otherId) ? otherThread : original.thread,
      }));
      const shell = codeShellBootstrap();
      const layout = shell.workspace.layouts.code;
      if (layout.kind !== "pane") throw new Error("Expected Code pane");
      const split = applyWorkspaceOperation(
        shell.workspace,
        decodeWorkspaceOperation({
          kind: "split-pane",
          mode: "code",
          targetPaneId: layout.paneId,
          surface: {
            kind: "code-overview",
            mode: "code",
            id: "00000000-0000-4000-8000-000000000808",
            threadId: otherId,
            title: otherThread.title,
          },
          splitNodeId: "00000000-0000-4000-8000-000000000809",
          newPaneNodeId: "00000000-0000-4000-8000-000000000810",
          newPaneId: "00000000-0000-4000-8000-000000000811",
          orientation: "horizontal",
          placement: "after",
          ratio: 0.5,
        }),
      );
      const workspace = split;
      const executeOperation = vi.spyOn(codeApi, "executeOperation");
      render(
        <App
          agentRunClient={agentRunClient}
          codeClient={codeApi}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          shellClient={client({ ...shell, workspace, workspaceVersion: workspace.version })}
        />,
      );
      const originalPane = await screen.findByRole("region", {
        name: "Workspace pane: Controller foundation",
      });
      await user.click(originalPane);
      await user.click(within(originalPane).getByRole("button", { name: "Environment" }));
      const environment = await screen.findByRole("region", { name: "Environment" });
      if (returnThrough === "its subagent tab") {
        await user.click(
          await within(environment).findByRole("button", { name: /^Previous agents/ }),
        );
        // Opened from the subagent's own tab, the saved review's Back leaves
        // that tab in view, and on a wide window the dock stays as it was.
        await user.click(
          await within(environment).findByRole("button", { name: /^Review parser/ }),
        );
        const subagent = await screen.findByRole("region", { name: "Agent" });
        const latestInTab = await within(subagent).findByRole("region", {
          name: "Generation 2 result",
        });
        await user.click(within(latestInTab).getByRole("button", { name: "Review changes" }));
        const reviewDock = screen.getByRole("complementary", { name: "Side panel" });
        expect(
          await within(reviewDock).findByRole("table", { name: "Diff for src/parser.ts" }),
        ).toHaveTextContent("captured generation 2");
        await user.click(within(reviewDock).getByRole("button", { name: "Back to agent" }));
        expect(
          screen.queryByRole("region", { name: "Saved child review" }),
        ).not.toBeInTheDocument();
        expect(screen.getByRole("region", { name: "Agent" })).toBeVisible();
        expect(screen.getByRole("complementary", { name: "Side panel" })).toBeVisible();
        expect(within(reviewDock).queryByRole("region", { name: "Agent" })).toBeNull();
        // Ordinary Review afterwards is the working tree, not the saved diff.
        await reopenTool(user, "Review");
        expect(await screen.findByRole("button", { name: "Working tree" })).toBeVisible();
        expect(
          screen.queryByRole("region", { name: "Saved child review" }),
        ).not.toBeInTheDocument();
        return;
      }
      await user.click(await within(environment).findByRole("button", { name: /^Agents/ }));
      const dock = screen.getByRole("complementary", { name: "Side panel" });
      await user.click(await within(dock).findByRole("button", { name: /Review parser/ }));
      await user.click(within(dock).getByRole("button", { name: /Generation 1/ }));
      const earlier = within(dock).getByRole("region", { name: "Generation 1 result" });
      expect(
        within(earlier).queryByRole("button", { name: /reported-only.ts/ }),
      ).not.toBeInTheDocument();
      await user.click(within(earlier).getByRole("button", { name: "Review src/parser.ts" }));
      expect(
        await within(dock).findByRole("heading", { name: "Generation 1 changes" }),
      ).toBeVisible();
      expect(
        await within(dock).findByRole("table", { name: "Diff for src/parser.ts" }),
      ).toHaveTextContent("captured generation 1");
      expect(toolTab("Review")).toHaveAttribute("aria-selected", "true");
      await user.click(within(dock).getByRole("button", { name: "Back to agent" }));
      const latest = await within(dock).findByRole("region", { name: "Generation 2 result" });
      await user.click(within(latest).getByRole("button", { name: "Review changes" }));
      expect(
        await within(dock).findByRole("table", { name: "Diff for src/parser.ts" }),
      ).toHaveTextContent("captured generation 2");
      expect(review).toHaveBeenNthCalledWith(1, packet.runId, 1);
      expect(review).toHaveBeenLastCalledWith(packet.runId, 2);
      expect(
        within(dock).queryByRole("button", {
          name: /^(Open(?! a tool)|Discard|Stage|Commit|Working tree)/,
        }),
      ).not.toBeInTheDocument();
      expect(executeOperation).not.toHaveBeenCalled();
      expect(agentRunClient.acknowledge).not.toHaveBeenCalled();
      if (returnThrough === "a thread switch") {
        await user.click(
          screen.getByRole("region", { name: "Workspace pane: Another Code thread" }),
        );
        expect(
          screen.queryByRole("region", { name: "Saved child review" }),
        ).not.toBeInTheDocument();
        await user.click(originalPane);
      } else {
        // Closing Review's tab and opening it again opens it afresh.
        await reopenTool(user, "Review");
      }
      expect(await screen.findByRole("button", { name: "Working tree" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "Saved child review" })).not.toBeInTheDocument();
      expect(review).toHaveBeenCalledTimes(2);
    },
  );

  it("offers Plan only when the thread has a current plan artifact", async () => {
    const user = userEvent.setup();
    const projectApi = projects({
      ...projectBootstrap(),
      availability: [{ ...projectBootstrap().availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    const planClient = {
      read: vi.fn(async () => ({
        plan: {
          id: "20000000-0000-4000-8000-000000000001",
          threadId: String(codeThreadId),
          revisionId: "30000000-0000-4000-8000-000000000001",
          title: "Land the replay fix",
          status: "proposed",
          steps: [
            {
              stepId: "40000000-0000-4000-8000-000000000001",
              position: 0,
              title: "Reproduce the gap",
              status: "pending",
            },
          ],
          proposedAt: "2026-08-18T09:00:00.000Z",
          updatedAt: "2026-08-18T09:00:00.000Z",
          version: 1,
        },
        history: [],
      })),
      execute: vi.fn(),
    };

    render(
      <App
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        planClient={planClient as never}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openFromPanelAdd(user, "Plan");
    expect(await within(dock).findByText("Land the replay fix")).toBeVisible();
    expect(within(dock).queryByRole("button", { name: "Propose plan" })).not.toBeInTheDocument();
  });

  it("offers Delivery only when a target is enabled", async () => {
    const user = userEvent.setup();
    const projectApi = projects({
      ...projectBootstrap(),
      availability: [{ ...projectBootstrap().availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    const shipClient = {
      targets: vi.fn(async () => [
        {
          id: "00000000-0000-4000-8000-000000000702",
          extensionId: "ship-to-a-branch",
          displayName: "Public site",
          destination: {
            kind: "git-branch",
            remoteName: "origin",
            branch: "published",
            artifactDirectory: "dist",
          },
          enabled: true,
          credentialReference: "credential/site",
          version: 2,
          updatedAt: "2026-08-19T09:00:00.000Z",
        },
      ]),
      execute: vi.fn(),
    };

    render(
      <App
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
        shipClient={shipClient as never}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    const addTool = await openAddToolMenu(user, dock);
    await user.click(within(addTool).getByRole("menuitem", { name: "More tools" }));
    expect(await within(addTool).findByRole("menuitem", { name: /^Delivery/ })).toBeVisible();
    expect(within(dock).queryByRole("button", { name: "Publish" })).not.toBeInTheDocument();
  });

  it("keeps the right sidebar unavailable for a restored Project overview", async () => {
    const initial = codeShellBootstrap().workspace;
    const code = initial.layouts.code;
    if (code.kind !== "pane") throw new Error("Default Code layout must be a pane.");
    const restoredWorkspace = applyWorkspaceOperation(initial, {
      kind: "open-surface",
      mode: "code",
      paneId: code.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000630" as never,
        projectId,
        mode: "code",
        title: "Octant",
      },
    });
    const value = projectBootstrap();
    const projectApi = projects({
      ...value,
      availability: [{ ...value.availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    const shellApi = client({
      ...bootstrap(),
      settings: { ...settingsPastFirstRun(), lastContextSurface: "project-memory" },
      workspace: restoredWorkspace,
      workspaceVersion: restoredWorkspace.version,
    });

    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    expect(await screen.findByRole("region", { name: "Workspace pane: Octant" })).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Right sidebar/ })).not.toBeInTheDocument();
  });

  it("keeps Project context on the active split group without offering thread tools", async () => {
    const initial = codeShellBootstrap().workspace;
    const code = initial.layouts.code;
    if (code.kind !== "pane") throw new Error("Default Code layout must be a pane.");
    const projectTabId = "00000000-0000-4000-8000-000000000631" as never;
    const withProject = applyWorkspaceOperation(initial, {
      kind: "open-surface",
      mode: "code",
      paneId: code.paneId,
      surface: {
        kind: "project",
        id: projectTabId,
        projectId,
        mode: "code",
        title: "Octant",
      },
    });
    const withSplit = applyWorkspaceOperation(withProject, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: code.paneId,
      surface: {
        kind: "welcome",
        id: "00000000-0000-4000-8000-000000000632" as never,
        mode: "code",
        title: "Welcome to Code",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000633" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000634" as never,
      newPaneId: "00000000-0000-4000-8000-000000000635" as never,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });
    // Re-activate the Project pane: the dock should follow the active pane.
    const withSplitProject = applyWorkspaceOperation(withSplit, {
      kind: "open-surface",
      mode: "code",
      paneId: code.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000636" as never,
        projectId,
        mode: "code",
        title: "Octant",
      },
    });
    const projectApi = projects();
    vi.mocked(projectApi.memory).mockResolvedValue({ projectId, active: [], history: [] });

    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({
          ...codeShellBootstrap(),
          workspace: withSplitProject,
          workspaceVersion: withSplitProject.version,
        })}
      />,
    );

    expect(await screen.findByRole("region", { name: "Workspace pane: Octant" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Right sidebar/ })).not.toBeInTheDocument();
  });

  const otherCodeThreadId = decodeCodeThreadId("00000000-0000-4000-8000-0000000006a1");

  /** The Code host knowing one more thread, which lives in "Other repo". */
  function codesWithOtherProjectThread() {
    const base = codes();
    const otherThread = async (view: { readonly thread: object }) => ({
      ...view,
      thread: {
        ...view.thread,
        id: otherCodeThreadId,
        projectId: otherProjectId,
        title: "Other repo thread",
      },
    });
    return {
      ...base,
      bootstrap: vi.fn(async () => {
        const value = await base.bootstrap();
        const first = value.threads[0];
        if (first === undefined) throw new Error("Expected the fixture thread.");
        return {
          ...value,
          threads: [...value.threads, (await otherThread({ thread: first })).thread],
        } as never;
      }),
      navigation: vi.fn(async () => {
        const value = await base.navigation();
        const first = value.threads[0];
        if (first === undefined) throw new Error("Expected the fixture thread.");
        return {
          ...value,
          threads: [...value.threads, (await otherThread({ thread: first })).thread],
        } as never;
      }),
      thread: vi.fn(async (threadId: Parameters<typeof base.thread>[0]) => {
        const view = await base.thread(threadId);
        return String(threadId) === String(otherCodeThreadId)
          ? ((await otherThread(view)) as never)
          : view;
      }),
    } as typeof base;
  }

  /**
   * One Code window whose lead pane holds a thread of Octant and whose second
   * pane holds a tool surface of "Other repo", a different Project.
   */
  function mixedProjectCodeWindow(second: "tool" | "thread" = "tool") {
    const initial = codeShellBootstrap();
    const code = initial.workspace.layouts.code;
    if (code.kind !== "pane") throw new Error("Default Code layout must be a pane.");
    const bound = {
      ...initial.workspace,
      contextByMode: {
        ...initial.workspace.contextByMode,
        code: {
          ...initial.workspace.contextByMode.code,
          projectId,
          boundRoot: "/Users/example/Dev/Repos/octant",
        },
      },
    };
    const split = applyWorkspaceOperation(bound, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: code.paneId,
      surface:
        second === "tool"
          ? {
              kind: "browser",
              id: "00000000-0000-4000-8000-000000000641" as never,
              mode: "code",
              title: "Other repo preview",
            }
          : {
              kind: "code-overview",
              id: "00000000-0000-4000-8000-000000000641" as never,
              threadId: otherCodeThreadId,
              mode: "code",
              title: "Other repo thread",
            },
      splitNodeId: "00000000-0000-4000-8000-000000000642" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000643" as never,
      newPaneId: "00000000-0000-4000-8000-000000000644" as never,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });
    const layout = split.layouts.code;
    if (layout.kind !== "split" || layout.second.kind !== "pane") {
      throw new Error("Expected a split Code layout.");
    }
    const workspace = {
      ...split,
      activePaneIds: { ...split.activePaneIds, code: code.paneId },
      layouts: {
        ...split.layouts,
        code: {
          ...layout,
          second: {
            ...layout.second,
            context: {
              host: LOCAL_HOST_ID,
              mode: "code" as const,
              projectId: otherProjectId,
              boundRoot: "/Users/example/Dev/Repos/other",
            },
          },
        },
      },
    };
    const action = (id: string, name: string, command: string) => ({
      id: id as never,
      name,
      command,
      directory: ".",
    });
    const base = projectBootstrap();
    const octant = {
      ...base.active[0]!,
      actions: [action("a0000000-0000-4000-8000-000000000001", "Test Octant", "bun test")],
    };
    const other = {
      ...octant,
      id: otherProjectId,
      name: "Other repo",
      binding: { canonicalRoot: "/Users/example/Dev/Repos/other" },
      actions: [action("a0000000-0000-4000-8000-000000000002", "Build Other", "make")],
    };
    const projectApi = projects({ ...base, active: [octant, other] as never, availability: [] });
    return {
      projectApi,
      codeApi: codesWithOtherProjectThread(),
      shellApi: client({
        ...initial,
        workspace,
        workspaceVersion: workspace.version,
      }),
    };
  }

  async function paletteActions(user: ReturnType<typeof userEvent.setup>) {
    await user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("combobox", {
      name: "Search threads, Projects and commands",
    });
    await waitFor(() => expect(search).toHaveFocus());
    // A Project's actions answer a search; the list the palette opens on is
    // what is waiting, recent threads and places.
    const offered: string[] = [];
    for (const name of ["Test Octant", "Build Other"]) {
      await user.clear(search);
      await user.type(search, name);
      offered.push(
        ...screen
          .queryAllByRole("option")
          .map((option) => option.textContent ?? "")
          // Searching the messages is offered for any words, whatever pane is active.
          .filter((text) => text.includes(name) && !text.startsWith("Search messages")),
      );
    }
    await user.keyboard("{Escape}");
    return offered;
  }

  it("serves the Project of whichever split pane is active in a window showing two Projects", async () => {
    const user = userEvent.setup();
    const { projectApi, shellApi } = mixedProjectCodeWindow();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    const lead = await screen.findByRole("region", {
      name: "Workspace pane: Octant, Controller foundation",
    });
    const other = screen.getByRole("region", {
      name: "Workspace pane: Other repo, Other repo preview",
    });
    expect(await paletteActions(user)).toEqual([expect.stringContaining("Test Octant")]);

    await user.click(other);
    await waitFor(async () =>
      expect(await paletteActions(user)).toEqual([expect.stringContaining("Build Other")]),
    );

    await user.click(lead);
    await waitFor(async () =>
      expect(await paletteActions(user)).toEqual([expect.stringContaining("Test Octant")]),
    );
  });

  it("asks for skills and plugins of the active pane's own Project, not the lead's", async () => {
    const user = userEvent.setup();
    const { projectApi, shellApi } = mixedProjectCodeWindow();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    const lead = await screen.findByRole("region", {
      name: "Workspace pane: Octant, Controller foundation",
    });
    const other = screen.getByRole("region", {
      name: "Workspace pane: Other repo, Other repo preview",
    });
    await waitFor(() => expect(commandAudience.latest?.projectId).toBe(String(projectId)));

    await user.click(other);
    await waitFor(() => expect(commandAudience.latest?.projectId).toBe(String(otherProjectId)));

    await user.click(lead);
    await waitFor(() => expect(commandAudience.latest?.projectId).toBe(String(projectId)));
  });

  it("shows an approval a thread of the other Project raised inside that thread's pane while the lead pane is active", async () => {
    const { projectApi, shellApi, codeApi } = mixedProjectCodeWindow("thread");
    const extensionApi = {
      toolGrantsAvailable: false,
      snapshot: vi.fn(async () => ({ packages: [], skills: [] })) as never,
      listToolApprovals: vi.fn(async () => [
        {
          approvalId: "a0000000-0000-4000-8000-0000000006b1",
          threadId: String(otherCodeThreadId),
          projectId: String(otherProjectId),
          extensionId: "a0000000-0000-4000-8000-0000000006b2",
          packageId: "a0000000-0000-4000-8000-0000000006b3",
          componentId: "files-server",
          serverName: "files",
          providerToolName: "plugin__files__read",
          mcpToolName: "read_file",
          inputJson: "{}",
          requestedAt: "2026-10-12T10:00:00.000Z",
          rememberable: false,
          answerCovers: "call",
        },
      ]) as never,
      decideToolApproval: vi.fn(),
    } as unknown as NonNullable<React.ComponentProps<typeof App>["extensionClient"]>;
    render(
      <App
        codeClient={codeApi}
        extensionClient={extensionApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    const lead = await screen.findByRole("region", {
      name: "Workspace pane: Octant, Controller foundation",
    });
    const other = screen.getByRole("region", {
      name: "Workspace pane: Other repo, Other repo thread",
    });
    expect(await within(other).findByText(/Allow read_file from/)).toBeVisible();
    expect(within(lead).queryByText(/Allow read_file from/)).toBeNull();
  });

  it("puts the current folder before No Project and the other enabled folders", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5000 }),
    ).toBeVisible();

    await user.click(await findComposeButton("New thread"));
    const list = await screen.findByRole("dialog", { name: "Start a thread in" });
    const rows = within(within(list).getByRole("listbox", { name: "Projects" })).getAllByRole(
      "option",
    );
    expect(rows.map((row) => row.querySelector(".new-thread-projects__name")?.textContent)).toEqual(
      ["Octant", "No Project", "Strategy Docs", "Add Project…"],
    );
    // The folder by its last name; the row's tooltip holds the whole path.
    expect(rows[0]).toHaveTextContent("Local · octant");
    expect(rows[0]).toHaveAttribute("title", expect.stringContaining("/Dev/Repos/octant"));

    // Escape closes the list and opens Home with the ready draft in its composer.
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Start a thread in" })).toBeNull(),
    );
    expect(await screen.findByRole("textbox", { name: "First message" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Home" })).toBeVisible();

    await user.click(composeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);

    expect(await screen.findByRole("textbox", { name: "First message" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Home" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
  });

  it("opens No Project directly from Chat when no enabled Project has a folder", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    const catalog = await mixedProjects();
    const initial = chatShellBootstrap();
    const shell = client({
      ...initial,
      settings: { ...initial.settings, workEnabled: false },
    });
    const createScratchProject = vi.fn();
    render(
      <App
        chatClient={chats({ threadProjectId: otherProjectId })}
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={{
          ...projects({
            ...catalog,
            active: catalog.active.filter((project) => project.type !== "code"),
          }),
          createScratchProject,
        }}
        projectWindowCapability={projectWindowCapability}
        shellClient={shell}
      />,
    );
    await screen.findByRole("button", { name: "New thread in Planning" });
    expect(screen.queryByRole("button", { name: "New thread in Strategy Docs" })).toBeNull();
    await user.keyboard("{Control>}n{/Control}");
    await screen.findByRole("region", { name: "New thread" });
    expect(screen.getByRole("button", { name: "Project: No Project" })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "Start a thread in" })).toBeNull();
    expect(createScratchProject).not.toHaveBeenCalled();
  });

  it("omits No Project when Git is required", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const initial = await codeApi.bootstrap();
    vi.mocked(codeApi.bootstrap).mockResolvedValue({
      ...initial,
      settings: { ...initial.settings, requireGitRepository: true },
    });
    render(
      <App
        codeClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Thread conversation" });
    await user.click(composeButton("New thread"));
    const picker = await screen.findByRole("dialog", { name: "Start a thread in" });
    expect(within(picker).getByRole("option", { name: /Octant/ })).toBeVisible();
    expect(within(picker).queryByRole("option", { name: /No Project/ })).toBeNull();
  });

  it("binds a private Code folder on first send from No Project before preparing its checkout", async () => {
    const user = userEvent.setup();
    const prompt = "Sketch a prototype";
    const shell = client(codeDraftShellBootstrap(projectId));
    const apply = shell.execute.getMockImplementation();
    if (!apply) throw new Error("Missing shell fixture");
    const binding = deferred<void>();
    shell.execute.mockImplementation(async (command) => {
      if (
        command.kind === "apply-workspace-operation" &&
        "surface" in command.operation &&
        command.operation.surface.kind === "draft-thread" &&
        command.operation.surface.projectId !== undefined
      ) {
        await binding.promise;
      }
      return apply(command);
    });

    const revision = decodeBindingRevisionId("30000000-0000-4000-8000-000000000842");
    let catalog: ProjectBootstrap = { ...projectBootstrap(), availability: [] };
    const createScratchProject = vi.fn<NonNullable<ProjectClient["createScratchProject"]>>(
      async (input) => {
        const folder = { canonicalRoot: "/Users/example/Octant/Code/prototype" };
        const summary = decodeProjectSummary({
          ...catalog.active[0],
          id: input.projectId,
          name: input.title,
          origin: "scratch",
          binding: folder,
          bindingRevisionId: revision,
          pinned: false,
          rank: "1/1",
        });
        if (summary.type !== "code") throw new Error("Missing Code Project");
        const { bindingRevisionId, ...fields } = summary;
        const project = decodeProject({
          ...fields,
          bindingHistory: [
            {
              revisionId: bindingRevisionId,
              revision: 1,
              currentBinding: folder,
              actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000812" },
              changedAt: summary.createdAt,
            },
          ],
        });
        if (project.type !== "code") throw new Error("Missing Code binding");
        catalog = { ...catalog, active: [...catalog.active, summary] };
        return { project };
      },
    );
    const projectApi = {
      ...projects(catalog),
      bootstrap: async () => catalog,
      createScratchProject,
    };
    const base = codes();
    const initial = await base.bootstrap();
    let view = await base.thread(codeThreadId);
    const checkout = decodeCodeCheckoutIdentity({
      ...view.checkout,
      id: "40000000-0000-4000-8000-000000000842",
      kind: "plain-folder",
      head: { kind: "none" },
    });
    const codeApi: CodeClient = {
      ...base,
      bootstrap: async () => ({
        ...initial,
        settings: { ...initial.settings, requireGitRepository: false },
      }),
      thread: async () => view,
      execute: vi.fn<CodeClient["execute"]>(async (command) => {
        if (command.kind === "prepare-code-project-checkout") {
          return { kind: "checkout-prepared", bindingRevisionId: revision, checkout };
        }
        if (command.kind === "create-code-thread") {
          view = { ...view, thread: command.thread, checkout };
          return { kind: "thread-created", thread: command.thread };
        }
        throw new Error(`Unexpected ${command.kind}`);
      }),
      putEvidence: vi.fn(async () =>
        decodeCodeEvidenceReference({
          contentId: "90000000-0000-4000-8000-000000000002",
          digest: "a".repeat(64),
          byteLength: prompt.length,
        }),
      ),
      executeOperation: vi.fn<CodeClient["executeOperation"]>(async (command, signal) =>
        command.kind === "start-provider-turn"
          ? { kind: "provider-turn-state", operationId: command.operationId, state: "running" }
          : base.executeOperation(command, signal),
      ),
      subscribeOperation: vi.fn(async function* () {}),
    };
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shell}
      />,
    );
    await backFromLaunchHome(user);
    await screen.findByRole("button", { name: "Project: Octant" });
    await user.click(composeButton("New thread"));
    await pickNewThreadProject(user, /No Project/);
    await screen.findByRole("button", { name: "Project: No Project" });
    await user.type(screen.getByRole("textbox", { name: "First message" }), prompt);
    expect(createScratchProject).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(createScratchProject).toHaveBeenCalledExactlyOnceWith({
        projectId: expect.any(String),
        projectType: "code",
        hostId: LOCAL_HOST_ID,
        title: prompt,
      }),
    );
    const scratchId = createScratchProject.mock.calls[0]![0].projectId;
    expect(scratchId).not.toBe(projectId);
    await waitFor(() =>
      expect(shell.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: expect.objectContaining({
            mode: "code",
            surface: expect.objectContaining({ kind: "draft-thread", projectId: scratchId }),
          }),
        }),
      ),
    );
    expect([...firstSendDisk.values()]).toMatchObject([
      {
        firstSend: { phase: "preparing", mode: "code", projectId: scratchId },
        draft: { text: prompt },
      },
    ]);
    const prepare = { kind: "prepare-code-project-checkout", projectId: scratchId };
    expect(codeApi.execute).not.toHaveBeenCalledWith(prepare);
    await act(async () => binding.resolve());
    await waitFor(() =>
      expect(codeApi.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "start-provider-turn",
          threadId: view.thread.id,
          checkoutId: checkout.id,
        }),
      ),
    );
    expect(codeApi.execute).toHaveBeenCalledWith(prepare);
    expect(view.thread).toMatchObject({
      projectId: scratchId,
      bindingRevisionId: revision,
      checkoutId: checkout.id,
      permissionPersistence: "current-session",
    });
    expect(codeApi.putEvidence).toHaveBeenCalledWith(view.thread.id, prompt);
    expect(projectApi.executeProject).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "ensure-default-project" }),
    );
  });

  it("opens on Home when the window puts back no thread and the host has threads", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(chatShellBootstrap())}
      />,
    );

    expect(await screen.findByRole("region", { name: "Home" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
    // New thread waits under it, as the window put it back.
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("textbox", { name: "First message" })).toBeVisible();
  });

  it("opens on New thread when the host has no thread at all", async () => {
    const chatApi = chats();
    const bootstrap = await chatApi.bootstrap();
    vi.mocked(chatApi.bootstrap).mockResolvedValue({ ...bootstrap, threads: [] });
    vi.mocked(chatApi.navigation).mockResolvedValue(decodeChatNavigation({ threads: [] }));
    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(chatShellBootstrap())}
      />,
    );

    expect(await screen.findByRole("textbox", { name: "First message" })).toBeVisible();
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
  });

  it.each([
    ["Chat", chatShellBootstrap],
    ["Work", workHomeShellBootstrap],
    ["Code", codeHomeShellBootstrap],
  ] as const)(
    "opens the same Home from the rail and from New thread in %s",
    async (_mode, bootstrapFor) => {
      const user = userEvent.setup();
      render(
        <App
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects({ ...projectBootstrap(), availability: [] })}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(bootstrapFor())}
        />,
      );
      await screen.findByRole("textbox", { name: "First message" });
      const home = () => screen.getByRole("button", { name: "Home" });

      await user.click(home());
      const page = await screen.findByRole("region", { name: "Home" });
      expect(within(page).getByRole("heading", { level: 1, name: /^Good / })).toBeVisible();
      expect(home()).toHaveAttribute("aria-current", "page");
      // Home opens on New thread's own composer, the only one on screen.
      expect(await within(page).findByRole("textbox", { name: "First message" })).toBeVisible();
      expect(screen.getAllByRole("textbox", { name: "First message" })).toHaveLength(1);

      await user.click(composeButton("New thread"));
      await pickNewThreadProject(user, /Octant/);
      const again = await screen.findByRole("region", { name: "Home" });
      expect(await within(again).findByRole("button", { name: "Project: Octant" })).toBeVisible();
      const composer = within(again).getByRole("textbox", { name: "First message" });
      expect(screen.getAllByRole("textbox", { name: "First message" })).toHaveLength(1);
      await waitFor(() => expect(composer).toHaveFocus());
      expect(home()).toHaveAttribute("aria-current", "page");
    },
  );

  it("holds the same sections in Chat, Work and Code", async () => {
    const user = userEvent.setup();
    for (const bootstrapFor of [
      chatShellBootstrap,
      workHomeShellBootstrap,
      codeHomeShellBootstrap,
    ]) {
      const codeApi = codes();
      vi.mocked(codeApi.bootstrap).mockResolvedValue({
        ...(await codeApi.bootstrap()),
        threads: [],
      });
      vi.mocked(codeApi.navigation).mockResolvedValue({ threads: [], activity: [], runtime: [] });
      const view = render(
        <App
          codeClient={codeApi}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects({ ...projectBootstrap(), availability: [] })}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(bootstrapFor())}
        />,
      );
      await screen.findByRole("textbox", { name: "First message" });
      await user.click(screen.getByRole("button", { name: "Home" }));
      const page = await screen.findByRole("region", { name: "Home" }, { timeout: 10_000 });
      // Nothing waits, works or has finished here, so Home shows none of them;
      // Customize shows every section it holds.
      await user.click(await within(page).findByRole("button", { name: "Customize Home" }));
      expect(
        [...page.querySelectorAll<HTMLElement>("[data-widget]")].map(
          (section) => section.dataset.widget,
        ),
      ).toEqual([
        "needs-you",
        "working-now",
        "finished",
        "recent-work",
        "usage",
        "pull-requests",
        "activity",
      ]);
      view.unmount();
    }
  }, 30_000);

  it("opens Home on Mod+Shift+H and New thread on Mod+N", async () => {
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await screen.findByRole("textbox", { name: "First message" });

    fireEvent.keyDown(window, { key: "H", ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole("region", { name: "Home" })).toBeVisible();

    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    const list = await screen.findByRole("dialog", { name: "Start a thread in" });
    fireEvent.keyDown(within(list).getByRole("combobox", { name: "Search Projects" }), {
      key: "1",
      ctrlKey: true,
    });
    const page = await screen.findByRole("region", { name: "Home" });
    await waitFor(() =>
      expect(within(page).getByRole("textbox", { name: "First message" })).toHaveFocus(),
    );
  });

  it("opens Home from New thread's foot line, as the rail's Home does", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    const home = () => screen.getByRole("button", { name: "Home" });

    await user.click(await findComposeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);
    // New thread holds no list of Home's: what waits and what works is one line at its foot.
    expect(screen.queryByRole("region", { name: "Continue" })).toBeNull();

    await user.click(await screen.findByRole("button", { name: "Open Home" }));
    expect(await screen.findByRole("region", { name: "Home" })).toBeVisible();
    expect(home()).toHaveAttribute("aria-current", "page");
  });

  it("keeps Home over a Chat draft until Back returns to the same Project", async () => {
    chooseProjectTree();
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    await screen.findByRole("region", { name: "New thread" });
    const home = screen.getByRole("button", { name: "Home" });
    await user.click(home);
    const page = await screen.findByRole("region", { name: "Home" });
    // The draft came along with its Project: Home's composer is that draft's.
    expect(await within(page).findByRole("button", { name: "Project: Planning" })).toBeVisible();
    expect(home).toHaveAttribute("aria-current", "page");

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("region", { name: "New thread" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Project: Planning" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
    expect(home).not.toHaveAttribute("aria-current");
  });

  it("opens a Work draft from Home and resumes it from a Code thread with Mod+N", async () => {
    const user = userEvent.setup();
    const shell = client(codeShellBootstrap());
    render(
      <App
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(await mixedProjects())}
        projectWindowCapability={projectWindowCapability}
        shellClient={shell}
      />,
    );
    await screen.findByRole("region", { name: "Thread conversation" });
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await user.keyboard("{Control>}n{/Control}");
    await pickNewThreadProject(user, /Strategy Docs/);
    await screen.findByRole("button", { name: "Project: Strategy Docs" });
    expect(screen.getByRole("region", { name: "Home" })).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Keep the brief");

    const sidebar = within(screen.getByRole("complementary", { name: "Octant sidebar" }));
    await user.click(await sidebar.findByRole("button", { name: /Controller foundation/ }));
    await screen.findByRole("region", { name: "Thread conversation" });
    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
    await user.keyboard("{Control>}n{/Control}");
    await screen.findByRole("button", { name: "Project: Strategy Docs" });
    expect(screen.getByRole("region", { name: "Home" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Keep the brief");
    expect(screen.queryByRole("dialog", { name: "Start a thread in" })).toBeNull();
    expect((await shell.bootstrap()).workspace.activeMode).toBe("work");
  });

  it("starts New thread from an open issue on Home, with the issue written in", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const issues = openIssueOnHome(url, init);
        if (issues !== undefined) return issues;
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) return canvasResponse;
        return new Response("not found", { status: 404 });
      }),
    );
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(issuesOnHomeShellBootstrap())}
      />,
    );
    await screen.findByRole("textbox", { name: "First message" });
    await user.click(screen.getByRole("button", { name: "Home" }));

    const issue = await screen.findByRole(
      "button",
      { name: /Fix the flaky login test/ },
      { timeout: 8_000 },
    );
    expect(within(issue).getByRole("img", { name: "Open issue" })).toHaveAttribute(
      "data-forge-state",
      "open",
    );
    expect(within(issue).getByText("#42")).toBeVisible();
    await user.click(issue);

    expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
        "Work on octant/octant#42: Fix the flaky login test",
      ),
    );
  }, 15_000);

  it("starts New thread on this computer from an issue on Home while a paired computer is chosen", async () => {
    const user = userEvent.setup();
    const studio = "studio";
    // The window's paired-computer registry always lists this computer and
    // wins over the host's own list, so the second computer comes from that
    // list with the registry off; it is the one the picker last held. Its
    // session is ready, so a Code draft opened while the picker holds it is
    // that computer's start screen.
    federationGate.off = true;
    const ready = { hostId: studio, displayName: "Studio" };
    federationGate.transports = {
      list: () => [],
      get: (hostId: string) =>
        hostId === studio
          ? {
              ...ready,
              kind: "remote",
              origin: "https://studio.test:3773",
              state: { kind: "ready", ...ready },
              bridge: {},
            }
          : undefined,
      remoteTransportFor: () => undefined,
      subscribe: () => () => {},
    };
    window.localStorage.setItem(CREATE_HOST_LAST_HEALTHY_STORAGE_KEY, studio);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const issues = openIssueOnHome(url, init);
        if (issues !== undefined) return issues;
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) return canvasResponse;
        return new Response("not found", { status: 404 });
      }),
    );
    const computers = {
      list: vi.fn(async () => [
        {
          hostId: LOCAL_HOST_ID,
          displayName: "This Mac",
          health: "healthy" as const,
          capabilities: ["chat", "work", "code"],
        },
        {
          hostId: studio,
          displayName: "Studio",
          health: "healthy" as const,
          capabilities: ["chat", "work", "code"],
        },
      ]),
    };
    render(
      <App
        hostClient={computers as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(issuesOnHomeShellBootstrap())}
      />,
    );
    // Code's start is a draft, so the paired computer's start screen holds it.
    await screen.findByRole("region", { name: `New thread on ${studio}` });
    await user.click(screen.getByRole("button", { name: "Home" }));

    await user.click(
      await screen.findByRole("button", { name: /Fix the flaky login test/ }, { timeout: 8_000 }),
    );

    // The issue is this computer's. With the paired computer left chosen, its
    // start screen took the draft's place, and the issue waited for whichever
    // draft opened next.
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
        "Work on octant/octant#42: Fix the flaky login test",
      ),
    );
    expect(screen.queryByRole("region", { name: `New thread on ${studio}` })).toBeNull();
    expect(screen.getByTestId("host-selector")).toHaveAttribute(
      "data-host-id",
      String(LOCAL_HOST_ID),
    );
  }, 15_000);

  it("counts the open thread's question while a page covers the thread", async () => {
    const user = userEvent.setup();
    // A window nobody looks at counts the thread on its screen too.
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    onTestFinished(() => focus.mockRestore());
    const codeApi = codes();
    const listed = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({
      ...listed,
      runtime: [
        {
          threadId: codeThreadId,
          executing: false,
          awaitingInput: true,
          awaitingKind: "user-input",
        },
      ],
    } as never);
    render(
      <App
        codeClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    // On screen the thread asks for itself.
    expect(await screen.findByRole("button", { name: "Inbox" })).toBeVisible();

    await openMoreDestination(user, "To-dos");

    expect(await screen.findByRole("button", { name: "Inbox, 1 waiting" })).toBeVisible();
  });

  it("leaves Home for the thread a Finished row opens", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    // Its turn ended after this window last read the host, so the sidebar and
    // Home both say Finished.
    createCodeReadCursorStore().seedBaseline(0);
    const activity = [{ threadId: codeThreadId, lastSequence: 40 }];
    const codeBootstrap = await codeApi.bootstrap();
    vi.mocked(codeApi.bootstrap).mockResolvedValue({ ...codeBootstrap, activity } as never);
    const listed = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({ ...listed, activity } as never);
    vi.mocked(codeApi.queryBoard).mockImplementation(
      async () =>
        ({
          version: 1,
          query: { version: 1 },
          generatedAt: "2026-07-21T12:00:00.000Z",
          cards: [
            {
              threadId: codeThreadId,
              projectId,
              checkoutKind: "managed-worktree",
              title: "Controller foundation",
              status: "waiting",
              statusReason: "delivery-waiting",
              executing: false,
              worktree: { kind: "unavailable" },
              changedFiles: { kind: "unavailable" },
              linkedPullRequest: { kind: "none" },
              pullRequestSummaries: { items: [], hiddenCount: 0 },
              checks: { freshness: { status: "empty" }, state: "unknown" },
              lastMeaningfulActivityAt: "2026-07-21T11:00:00.000Z",
            },
          ],
        }) as never,
    );
    render(
      <App
        codeClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    await screen.findByRole("textbox", { name: "First message" });
    // The window read the board on every Code navigation change for a list
    // only Home shows; it reads it while Home is open.
    vi.mocked(codeApi.queryBoard).mockClear();
    await act(async () => {});
    expect(codeApi.queryBoard).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Home" }));
    const finished = await screen.findByRole(
      "region",
      { name: "Finished since you looked" },
      { timeout: 4000 },
    );
    expect(codeApi.queryBoard).toHaveBeenCalled();
    await user.click(within(finished).getByRole("button", { name: "Open Controller foundation" }));

    // Home covers the workspace: a thread opened under it was never seen.
    await waitFor(() => expect(screen.queryByRole("region", { name: "Home" })).toBeNull());
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
  });

  it("leaves Home for the Browser tab a thread's server opens beside the thread", async () => {
    const user = userEvent.setup();
    const listenerId = `lsn_${"1".padStart(32, "0")}`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/code/local-servers/commands")) {
          const command = JSON.parse(String(init?.body ?? "{}")) as {
            readonly kind: string;
            readonly requestId: string;
          };
          const answer =
            command.kind === "open-running-service"
              ? {
                  kind: "running-service-open-prepared",
                  requestId: command.requestId,
                  listenerId,
                  target: {
                    url: "http://127.0.0.1:5171/",
                    allowedOrigin: "http://127.0.0.1:5171",
                    acceptsLocalCertificate: false,
                  },
                }
              : {
                  kind: "running-services-listed",
                  requestId: command.requestId,
                  snapshot: {
                    observedAt: "2026-07-21T12:00:00.000Z",
                    services: [
                      {
                        listenerId,
                        port: 5171,
                        url: "http://127.0.0.1:5171/",
                        processName: "node",
                        framework: "vite",
                        ownership: "octant-owned",
                        health: "listening",
                        openAvailable: true,
                        stop: { status: "available", confirmationRequired: false },
                        projectId,
                        projectName: "Octant",
                        thread: { threadId: codeThreadId, title: "Controller foundation" },
                      },
                    ],
                  },
                };
          return Response.json(answer);
        }
        const canvasResponse = canvasFetchPassthrough(url);
        if (canvasResponse !== undefined) return canvasResponse;
        return new Response("not found", { status: 404 });
      }),
    );
    const authority = {
      hostId: "20000000-0000-4000-8000-000000000001",
      mode: "code",
      projectId,
      rootId: "40000000-0000-4000-8000-000000000001",
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      extension: { kind: "core" },
    };
    const context = {
      contextId: "60000000-0000-4000-8000-000000000001",
      threadId: codeThreadId,
      actionId: "70000000-0000-4000-8000-000000000001",
      correlationId: "80000000-0000-4000-8000-000000000001",
      authority,
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["http://127.0.0.1:5171"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
      state: "active",
      createdAt: "2026-07-21T12:00:00.000Z",
    };
    const running = { status: "running", threadId: codeThreadId, context, evidence: [] };
    const browser = {
      resolve: vi.fn(async () => ({ threadId: codeThreadId, authority })),
      create: vi.fn(async () => running),
      inspect: vi.fn(async () => running),
      inspectThread: vi.fn(async () => ({ status: "ready", threadId: codeThreadId, evidence: [] })),
      releaseThread: vi.fn(async () => ({ status: "ready", threadId: codeThreadId, evidence: [] })),
      act: vi.fn(async () => running),
      cancel: vi.fn(async () => running),
      stop: vi.fn(async () => running),
    };
    // A Browser tab belongs to a Code workspace bound to a Project's root.
    const initial = codeShellBootstrap();
    const bound = {
      ...initial.workspace,
      contextByMode: {
        ...initial.workspace.contextByMode,
        code: {
          ...initial.workspace.contextByMode.code,
          projectId,
          boundRoot: "/Users/example/Dev/Repos/octant",
        },
      },
    } as typeof initial.workspace;
    render(
      <App
        browserAutomationClient={browser as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({
          ...initial,
          // Local servers is not among Octant's own sections; the person put it
          // on the board Home had before sections.
          settings: {
            ...initial.settings,
            homeCards: {
              order: [],
              visibility: [],
              board: [{ id: "running-services", size: "wide" }],
            },
          },
          workspace: bound,
          workspaceVersion: bound.version,
        })}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await user.click(screen.getByRole("button", { name: "Home" }));

    await user.click(
      await screen.findByRole("button", { name: "Open vite on port 5171" }, { timeout: 8_000 }),
    );

    // The tab opens in a split of the workspace Home covers, so Home makes way.
    await waitFor(() => expect(screen.queryByRole("region", { name: "Home" })).toBeNull());
    expect(browser.create).toHaveBeenCalledOnce();
    expect(await screen.findByRole("region", { name: /^Workspace pane: Browser/ })).toBeVisible();
  }, 15_000);

  it.each([
    ["Chat", chatShellBootstrap, "Planning"],
    ["Work", workHomeShellBootstrap, "Strategy Docs"],
    ["Code", codeHomeShellBootstrap, "Octant"],
  ] as const)(
    "keeps the %s question and composer in the same column when opening a Project draft",
    async (_mode, bootstrapFor, project) => {
      chooseProjectTree();
      const user = userEvent.setup();
      render(
        <App
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects(await mixedProjects())}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(bootstrapFor())}
        />,
      );
      // The question and the composer are the column's first two children, so
      // the one stylesheet rule that places the column places both screens alike.
      const columnHead = () => {
        const heading = screen.getByRole("heading", {
          name: /^(What are we building today\?|What should we build in .+\?)$/,
        });
        const column = heading.closest(".welcome");
        return Array.from(column?.children ?? [])
          .slice(0, 2)
          .map((child) => child.className.split(" ")[0]);
      };
      await screen.findByRole("textbox", { name: "First message" });
      const onStart = columnHead();
      expect(onStart).toEqual(["welcome__heading", "composer-stack"]);

      expect(screen.queryByRole("group", { name: "Thread kind" })).toBeNull();
      await user.click(await screen.findByRole("button", { name: `New thread in ${project}` }));
      await screen.findByRole("button", { name: `Project: ${project}` });
      expect(screen.getByRole("region", { name: /Workspace pane: New / })).toBeVisible();
      expect(screen.queryByRole("group", { name: "Thread kind" })).toBeNull();
      expect(columnHead()).toEqual(onStart);
    },
  );

  it("shows New thread's unsent text in Home's composer and brings it back with Back", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );

    await user.click(await findComposeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Half a thought",
    );

    await user.click(screen.getByRole("button", { name: "Home" }));
    const page = await screen.findByRole("region", { name: "Home" });
    // One draft, wherever it is written.
    const onHome = await within(page).findByRole("textbox", { name: "First message" });
    expect(onHome).toHaveValue("Half a thought");
    await user.type(onHome, " more");

    await user.click(screen.getByRole("button", { name: "Back" }));

    expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(
      "Half a thought more",
    );
    expect(screen.getByRole("button", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  it("keeps the focus in the composer when the chord opens Home from it, and with Back", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Half a thought",
    );

    // The composer moves from the workspace Home hides onto the page, and the
    // focus with it.
    await user.keyboard("{Control>}{Shift>}H{/Shift}{/Control}");
    const page = await screen.findByRole("region", { name: "Home" });
    await waitFor(() =>
      expect(within(page).getByRole("textbox", { name: "First message" })).toHaveFocus(),
    );

    await user.click(screen.getByRole("button", { name: "Back" }));

    const composer = await screen.findByRole("textbox", { name: "First message" });
    await waitFor(() => expect(composer).toHaveFocus());
    expect(composer).toHaveValue("Half a thought");
  });

  it("gives focus back to the composer with Back when Home was opened from the rail with the pointer", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Half a thought");

    // A press on the rail's Home moves focus to the rail before Home opens,
    // so what had focus in the workspace is no longer what has it then.
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await user.click(screen.getByRole("button", { name: "Back" }));

    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveFocus(),
    );
  });

  it("keeps the draft composer's chosen Project after a visit to Settings", async () => {
    const user = userEvent.setup();
    const projectApi = projects({ ...projectBootstrap(), availability: [] });
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await user.click(await findComposeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);
    expect(await screen.findByRole("button", { name: "Project: Octant" })).toBeVisible();

    await openSettingsFromSidebar(user);
    await screen.findByRole("heading", { level: 1, name: "General" });
    await leaveSettings(user);

    expect(await screen.findByRole("button", { name: "Project: Octant" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Project: Choose a Project" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the side panel and its tools as they were, out of sight, while it is open", async () => {
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await showRightUtilityDock(user);
    const panel = await screen.findByRole("complementary", { name: "Side panel" });

    await openSettingsFromSidebar(user);
    await screen.findByRole("region", { name: "Settings" });
    expect(panel).not.toBeVisible();

    // The very same panel: one drawn afresh has lost what was typed in it.
    await leaveSettings(user);
    expect(screen.getByRole("complementary", { name: "Side panel" })).toBe(panel);
    expect(panel).toBeVisible();
  });

  it("closes a menu left open here when the desktop app's own menu opens it, and waits for a dialog", async () => {
    const user = userEvent.setup();
    let openFromTheApp: () => void = () => undefined;
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeOpenSettings: (listener) => {
        openFromTheApp = listener;
        return () => undefined;
      },
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
    };
    render(
      <App
        hostBridge={hostBridge}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        shellClient={client(bootstrap())}
      />,
    );
    await user.click(await screen.findByRole("button", { name: /^Account menu/ }));
    expect(await screen.findByRole("menu")).toBeVisible();

    act(() => openFromTheApp());
    expect(await screen.findByRole("heading", { level: 1, name: "General" })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.getByRole("searchbox", { name: "Search settings" })).toHaveFocus();
    await leaveSettings(user);

    // A dialog wants its answer first, and keeps the keyboard.
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const palette = await screen.findByRole("dialog", { name: "Command palette" });
    act(() => openFromTheApp());
    expect(screen.queryByRole("region", { name: "Settings" })).toBeNull();
    await waitFor(() => expect(palette.contains(document.activeElement)).toBe(true));
  });

  it("stands beside the threads: a row, a place and a shortcut leave it, and Back returns to what it covered", async () => {
    const user = userEvent.setup();
    render(
      <App
        chatClient={chats()}
        codeClient={await projectConversationCodes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    // Read again at each use: the list is drawn anew as the window's first reads land.
    const row = () => sidebar.getByRole("button", { name: /Older chat/ });
    await user.click(await sidebar.findByRole("button", { name: /Older chat/ }));
    await screen.findByRole("region", { name: "Workspace pane: Older chat" });
    expect(row()).toHaveAttribute("aria-current", "page");
    const settings = () => screen.queryByRole("region", { name: "Settings" });

    // The thread it covers is still open, and its row no longer looks it.
    await openSettingsFromSidebar(user);
    await screen.findByRole("heading", { level: 1, name: "General" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(row()).toBeVisible();
    expect(row()).not.toHaveAttribute("aria-current");
    expect(screen.queryByRole("region", { name: "Workspace pane: Older chat" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Account menu/ })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Escape gives focus back to the control whose menu opened it.
    await leaveSettings(user);
    expect(settings()).toBeNull();
    expect(screen.getByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Account menu/ })).toHaveFocus();

    // A thread's row.
    await openSettingsFromSidebar(user);
    await screen.findByRole("region", { name: "Settings" });
    await user.click(row());
    expect(settings()).toBeNull();
    expect(row()).toHaveAttribute("aria-current", "page");

    // A place, and then Settings over that place.
    await openSettingsFromSidebar(user);
    await screen.findByRole("region", { name: "Settings" });
    await user.click(screen.getByRole("button", { name: /^Inbox/ }));
    expect(settings()).toBeNull();
    expect(await screen.findByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    await openSettingsFromSidebar(user);
    await screen.findByRole("region", { name: "Settings" });
    expect(screen.queryByRole("heading", { level: 1, name: "Inbox" })).toBeNull();

    // Settings is a step of its own in the window's history.
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(settings()).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Forward" }));
    expect(await screen.findByRole("region", { name: "Settings" })).toBeVisible();

    // A shortcut does what it does anywhere else.
    await user.keyboard("{Control>}{Shift>}H{/Shift}{/Control}");
    expect(await screen.findByRole("region", { name: "Home" })).toBeVisible();
    expect(settings()).toBeNull();
  }, 15_000);

  it("keeps half-written text in Settings while the person looks at a thread", async () => {
    const user = userEvent.setup();
    const themeClient = {
      bootstrap: vi.fn(async () => ({ settings: DEFAULT_THEME_SETTINGS, version: 1 as never })),
      execute: vi.fn(),
    };
    render(
      <App
        chatClient={chats()}
        codeClient={await projectConversationCodes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
        themeClient={themeClient}
      />,
    );
    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    await sidebar.findByRole("button", { name: /Older chat/ });
    await openSettingsFromSidebar(user);
    await user.click(await screen.findByRole("button", { name: "Appearance" }));
    await user.click(await screen.findByText("Theme file"));
    const field = await screen.findByRole("textbox", { name: "Theme JSON" });
    await user.type(field, "Half a sentence");
    await user.click(sidebar.getByRole("button", { name: /Older chat/ }));
    expect(screen.queryByRole("region", { name: "Settings" })).toBeNull();

    await openSettingsFromSidebar(user);
    expect(screen.getByRole("heading", { level: 1, name: "Appearance" })).toBeVisible();
    expect(field).toBeVisible();
    expect(field).toHaveValue("Half a sentence");
  }, 15_000);

  it("keeps unsent Code text across navigation, and New thread returns to it", async () => {
    const user = userEvent.setup();
    const projectApi = projects({ ...projectBootstrap(), availability: [] });
    render(
      <App
        chatClient={chats()}
        codeClient={await projectConversationCodes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await user.click(await findComposeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);
    expect(await screen.findByRole("button", { name: "Project: Octant" })).toBeVisible();

    await user.type(screen.getByRole("textbox", { name: "First message" }), "Keep my unsent draft");
    await openSettingsFromSidebar(user);
    await screen.findByRole("heading", { level: 1, name: "General" });
    // A send can finish and ask to open the next waiting thread after Settings opens.
    act(() => {
      expect(openNextWaitingThread()).toBe(false);
    });
    expect(screen.getByRole("region", { name: "Settings" })).toBeVisible();
    await leaveSettings(user);

    expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(
      "Keep my unsent draft",
    );
    const sidebar = within(screen.getByRole("complementary", { name: "Octant sidebar" }));
    await user.click(await sidebar.findByRole("button", { name: /Older chat/ }));
    await screen.findByRole("region", { name: "Workspace pane: Older chat" });
    expect(screen.queryByDisplayValue("Keep my unsent draft")).not.toBeInTheDocument();

    await user.click(composeButton("New thread"));
    await screen.findByRole("button", { name: "Project: Octant" });
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
      "Keep my unsent draft",
    );
    expect(screen.queryByRole("dialog", { name: "Start a thread in" })).not.toBeInTheDocument();
    act(() => {
      expect(openNextWaitingThread()).toBe(true);
    });
  });

  it.each(["command palette", "thread search", "menu-bar Start new agent"] as const)(
    "returns to the unsent Code draft from the %s, as the sidebar's New thread does",
    async (entry) => {
      const user = userEvent.setup();
      let startNewAgent: (() => void) | undefined;
      const hostBridge: OctantHostBridge = {
        ...credentialHostOperations(),
        close: vi.fn(),
        maximizeOrRestore: vi.fn(),
        minimize: vi.fn(),
        projectWindowCapability,
        resetBounds: vi.fn(),
        selectProjectRoot: vi.fn(),
        setSidebarMaterialPreference: vi.fn(),
        subscribeResolvedMaterial: vi.fn(() => () => undefined),
        subscribeStartNewAgent: vi.fn((listener: () => void) => {
          startNewAgent = listener;
          return () => undefined;
        }),
      };
      render(
        <App
          codeClient={codesRecordingCreates()}
          hostBridge={hostBridge}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects({ ...projectBootstrap(), availability: [] })}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(codeHomeShellBootstrap())}
        />,
      );
      await backFromLaunchHome(user);

      await user.type(
        await screen.findByRole("textbox", { name: "First message" }),
        "Left over from an earlier task",
      );
      await user.click(screen.getByRole("button", { name: "Home" }));
      await screen.findByRole("region", { name: "Home" });
      if (entry === "command palette") {
        await user.keyboard("{Control>}k{/Control}");
        const search = await screen.findByRole("combobox", {
          name: "Search threads, Projects and commands",
        });
        await waitFor(() => expect(search).toHaveFocus());
        await user.keyboard("New thread");
        await user.keyboard("{Enter}");
      } else if (entry === "thread search") {
        await openThreadSearchFromPalette(user);
        const dialog = await screen.findByRole("dialog", { name: "Search threads" });
        await user.click(within(dialog).getByRole("button", { name: "New thread" }));
      } else {
        await act(async () => startNewAgent?.());
      }

      await waitFor(() =>
        expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
          "Left over from an earlier task",
        ),
      );
      // The draft itself in Home's composer, without the list of Projects.
      expect(screen.queryByRole("dialog", { name: "Start a thread in" })).not.toBeInTheDocument();
      const home = screen.getByRole("region", { name: "Home" });
      await waitFor(() =>
        expect(within(home).getByRole("textbox", { name: "First message" })).toHaveFocus(),
      );
    },
  );

  it("docks one narrow side panel sheet beside the thread and restores focus through Escape", async () => {
    const user = userEvent.setup();
    const projectApi = projects();
    vi.mocked(projectApi.memory).mockResolvedValue({ projectId, active: [], history: [] });
    render(
      <App
        isNarrow
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });

    const toggle = await waitFor(() => paneHeaderButton("Show side panel"));
    await user.click(toggle);

    const sheet = await screen.findByRole("complementary", { name: "Side panel" });
    expect(sheet).toHaveAttribute("data-sheet", "true");
    expect(screen.queryByRole("dialog", { name: "Side panel" })).toBeNull();
    // No backdrop and nothing held behind it: the thread beside it still answers.
    expect(document.querySelectorAll(".octant-dialog__backdrop")).toHaveLength(0);
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(toggle).toHaveFocus());
    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
  });

  it("opens the pinned conversation by keyboard and keeps the ordinary Project's Overview choice", async () => {
    const user = userEvent.setup();
    const codeApi = await projectConversationCodes();
    const providerApi = providersWithToolModel();
    const catalog = await providerApi.bootstrap();
    const observed = catalog.observedStates[0];
    const first = observed?.models[0];
    if (!observed || !first) throw new Error("Expected a ready Code model");
    const allowed = {
      ...providerModel({
        id: "project-model",
        displayName: "Project model",
        toolCalling: "supported",
        evidence: "supported",
      }),
      dataTags: ["zdr" as const],
    };
    const restricted = projectBootstrap();
    const projectApi = projects({
      ...restricted,
      active: restricted.active.map((project) => ({
        ...project,
        providerPolicy: { mode: "eu-zdr" as const, providerInstanceIds: [] },
      })),
    });
    const shell = codeShellBootstrap();
    const key = `octant.code.project-destination.${projectId}`;
    localStorage.removeItem(key);
    // A host seen for the first time reads as read; the thread moved after.
    createCodeReadCursorStore().seedBaseline(0);
    try {
      render(
        <App
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          codeClient={codeApi}
          projectClient={projectApi}
          projectWindowCapability={projectWindowCapability}
          shellClient={client({
            ...shell,
            settings: {
              ...shell.settings,
              sidebarCollapsedPresentation: "always",
              sidebarPinnedProjects: [projectId],
            },
          })}
          providerClient={{
            ...providerApi,
            bootstrap: async () => ({
              ...catalog,
              observedStates: [{ ...observed, models: [first, allowed] }],
            }),
          }}
        />,
      );
      const rail = await screen.findByRole("navigation", { name: "Destinations" });
      const pin = await within(rail).findByRole("button", { name: "Octant, unread" });
      // The initial Code thread composer loads on demand and takes focus on mount.
      // Let it settle before moving keyboard focus to the sidebar rail pin so it
      // cannot steal focus between `pin.focus()` and `Enter` under CI load.
      // Run on its own, the composer's chunk is cold and took longer than the
      // default second to load in two runs of four.
      await act(() => vi.dynamicImportSettled());
      await screen.findByRole("textbox", { name: "Follow-up message" }, { timeout: 5_000 });
      pin.focus();
      await user.keyboard("{Enter}");
      await waitFor(() =>
        expect(codeApi.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: "open-code-project-conversation",
            model: { providerInstanceId: observed.instanceId, modelId: allowed.id },
          }),
        ),
      );
      const views = await screen.findByRole("navigation", { name: "Project views" });
      await waitFor(() =>
        expect(within(views).getByRole("button", { name: "Conversation" })).toHaveAttribute(
          "aria-current",
          "page",
        ),
      );
      // The switch stands in the pane's header, where a thread's title is, so
      // the row keeps one shape from a thread to its Project and back.
      expect(views.closest(".workspace-pane__header")).not.toBeNull();
      // The Project's name heads its conversation there.
      expect(
        within(views.closest<HTMLElement>(".workspace-pane__header") ?? document.body).getByRole(
          "heading",
          { level: 2, name: "Octant" },
        ),
      ).toBeVisible();
      expect(
        await screen.findByText("Retry coverage now includes interrupted downloads."),
      ).toBeVisible();
      await waitFor(() => expect(pin).toHaveAccessibleName("Octant"));
      expect(screen.getByText(/Needs you \(1\)/)).toBeVisible();
      await user.click(within(views).getByRole("button", { name: "Overview" }));
      expect(await screen.findByDisplayValue("Octant")).toBeVisible();
      expect(
        screen
          .getByRole("navigation", { name: "Project views" })
          .closest(".workspace-pane__header"),
      ).not.toBeNull();
      await user.click(pin);
      expect(
        await screen.findByText("Retry coverage now includes interrupted downloads."),
      ).toBeVisible();
      await openSidebarProject(user, "Octant");
      expect(await screen.findByDisplayValue("Octant")).toBeVisible();
      expect(localStorage.getItem(key)).toBe("overview");
    } finally {
      localStorage.removeItem(key);
    }
  });

  it("counts a Project's threads on the Projects page without its conversation", async () => {
    render(
      <App
        chatClient={chats()}
        codeClient={await projectConversationCodes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Projects" }));
    const directory = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(".projects-directory");
      if (element === null) throw new Error("Expected the Projects directory.");
      return element;
    });
    // The Project holds one worker thread and its conversation, which is not
    // one of its threads: the Project's own page lists one.
    const row = within(directory).getByRole("button", { name: /Octant, Project/ });
    await waitFor(() => expect(row).toHaveAccessibleDescription(/\b1 thread\b/));
  });

  it("recovers from an unavailable default Project conversation only when explicitly retried", async () => {
    const user = userEvent.setup();
    const codeApi = await projectConversationCodes();
    let available = false;
    const openConversation = vi.fn();
    const execute: CodeClient["execute"] = async (command, signal) => {
      if (command.kind === "open-code-project-conversation") {
        openConversation();
        if (!available) throw new Error("Project checkout is unavailable.");
      }
      return codeApi.execute(command, signal);
    };
    const key = `octant.code.project-destination.${projectId}`;
    localStorage.removeItem(key);
    try {
      render(
        <App
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          codeClient={{ ...codeApi, execute }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          shellClient={client()}
        />,
      );
      await openSidebarProject(user, "Octant");
      expect(await screen.findByDisplayValue("Octant")).toBeVisible();
      await waitFor(() => expect(openConversation).toHaveBeenCalledOnce());
      await openSidebarProject(user, "Octant");
      expect(await screen.findByDisplayValue("Octant")).toBeVisible();
      expect(openConversation).toHaveBeenCalledOnce();
      available = true;
      const views = screen.getByRole("navigation", { name: "Project views" });
      await user.click(within(views).getByRole("button", { name: "Conversation" }));
      expect(
        await screen.findByText("Retry coverage now includes interrupted downloads."),
      ).toBeVisible();
      expect(openConversation).toHaveBeenCalledTimes(2);
    } finally {
      localStorage.removeItem(key);
    }
  });

  it("does not disclose a thread environment for a Project overview", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client()}
      />,
    );

    expect(await screen.findByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    await openSidebarProject(user, "Octant");
    expect(screen.queryByRole("button", { name: /Right sidebar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Code environment" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Code environment" })).toBeNull();
  });

  it("borrows the empty tool column for Environment and returns to the picker without a presentation command", async () => {
    const user = userEvent.setup();
    const projectApi = projects({
      ...projectBootstrap(),
      availability: [{ ...projectBootstrap().availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environmentForThread).mockResolvedValue(readyEnvironment);
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    const shellApi = client(codeShellBootstrap());

    render(
      <App
        codeClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    // Environment opens from the thread's own button in its header; nothing
    // else offers a second way in.
    expect(
      screen
        .queryAllByRole("button", { name: "Open Environment" })
        .filter((button) => button.closest(".right-utility-dock") === null),
    ).toHaveLength(0);
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openQuickDockTool(user, dock, "Environment");
    expect(environmentButton()).toHaveAttribute("aria-pressed", "true");
    const card = await within(dock).findByRole("region", { name: "Environment" });
    expect(await within(card).findByRole("region", { name: "Environment details" })).toBeVisible();
    await user.click(within(card).getByRole("button", { name: "Close Environment" }));
    expect(await screen.findByRole("button", { name: "Add tool" })).toBeVisible();
    expect(environmentButton()).toHaveFocus();
    expect(shellApi.execute.mock.calls.map(([command]) => command.kind)).not.toContain(
      "set-environment-presentation",
    );
  });

  it("returns to the narrow thread from Environment without opening the tool sheet", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        isNarrow
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    const opener = await waitFor(() => environmentButton());
    const pane = opener.closest(".workspace-pane");
    if (!pane) throw new Error("Expected an active thread pane");
    vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 560, 700));
    await user.click(opener);
    // The sheet's own Close is the way back; the thread stays beside it.
    const close = await screen.findByRole("button", { name: "Close Environment" });
    expect(close).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Back to thread" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps Environment in a roomy thread pane when the person opens a tool beside it", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    const pane = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    // Environment is never a tab: the side panel's + does not offer it.
    const menu = await openAddToolMenu(user);
    expect(within(menu).queryByRole("menuitem", { name: /^Environment/ })).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(paneHeaderButton("Hide side panel"));
    await user.click(environmentButton());
    const card = await screen.findByRole("region", { name: "Environment" });
    // The thread owns the inspector while the side panel is hidden.
    expect(pane.contains(card)).toBe(true);
    expect(card.closest(".workspace-pane__environment")).not.toBeNull();
    // Alone it takes no column: the stage is one column wide.
    const shell = document.querySelector(".shell-frame");
    expect(shell).not.toHaveClass("shell--wide-context-open");
    // Asking for the picker now keeps the inspector in its own column.
    await openFromPanelAdd(user, "Files");
    const files = await screen.findByRole("region", { name: "Files" });
    expect(shell).toHaveClass("shell--wide-context-open");
    expect(screen.getByRole("region", { name: "Environment" })).toBe(card);
    expect(pane.contains(card)).toBe(true);
    expect(files.contains(card)).toBe(false);
    // A press in the thread leaves it open.
    await user.click(pane);
    expect(screen.getByRole("region", { name: "Environment" })).toBe(card);
    expect(environmentButton()).toHaveAttribute("aria-pressed", "true");
  });

  it("leaves a hidden side panel hidden when Environment opens, though the panel holds a tool", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await openFromPanelAdd(user, "Files");
    await screen.findByRole("region", { name: "Files" });
    const shell = document.querySelector(".shell-frame");
    expect(shell).toHaveClass("shell--wide-context-open");
    await user.click(paneHeaderButton("Hide side panel"));
    expect(shell).not.toHaveClass("shell--wide-context-open");

    await user.click(environmentButton());
    expect(await screen.findByRole("region", { name: "Environment" })).toBeVisible();
    expect(shell).not.toHaveClass("shell--wide-context-open");
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();

    // Closing the card does not bring the panel back either.
    await user.click(environmentButton());
    expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
    expect(shell).not.toHaveClass("shell--wide-context-open");
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();

    // The panel's own toggle does, with the tool it held.
    await user.click(environmentButton());
    await screen.findByRole("region", { name: "Environment" });
    await user.click(paneHeaderButton("Show side panel"));
    expect(await screen.findByRole("region", { name: "Files" })).toBeVisible();
    expect(shell).toHaveClass("shell--wide-context-open");
    expect(screen.getByRole("region", { name: "Environment" })).toBeVisible();

    // Hidden with the card open, the card's button shows the card alone again.
    await user.click(screen.getByRole("button", { name: "Hide side panel" }));
    expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
    await user.click(environmentButton());
    expect(await screen.findByRole("region", { name: "Environment" })).toBeVisible();
    expect(shell).not.toHaveClass("shell--wide-context-open");
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();

    // A tool opened another way asks for the panel, so the hold ends with it.
    await user.keyboard("{Control>}k{/Control}");
    const commands = await screen.findByRole("combobox", {
      name: "Search threads, Projects and commands",
    });
    await waitFor(() => expect(commands).toHaveFocus());
    await user.keyboard("Open Files");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("region", { name: "Files" })).toBeVisible();
    expect(shell).toHaveClass("shell--wide-context-open");
  });

  it.each([{ sidePanel: "shown" as const }, { sidePanel: "hidden" as const }])(
    "leaves a hidden sidebar hidden when Environment opens and closes, with the side panel $sidePanel",
    async ({ sidePanel }) => {
      window.localStorage.clear();
      const user = userEvent.setup();
      render(
        <App
          codeClient={codes()}
          contextClient={contextClient()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(codeShellBootstrap())}
        />,
      );

      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
      if (sidePanel === "hidden") await user.click(paneHeaderButton("Hide side panel"));
      await user.click(screen.getByRole("button", { name: "Hide sidebar" }));
      expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();

      await user.click(environmentButton());
      expect(await screen.findByRole("region", { name: "Environment" })).toBeVisible();
      expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
      expect(screen.getByRole("button", { name: "Show sidebar" })).toBeVisible();

      await user.click(environmentButton());
      expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
    },
  );

  it.each([
    { turn: "idle", awaitingInput: false },
    { turn: "waiting for input", awaitingInput: true },
  ])(
    "shows the right move choices for a hidden worker whose turn is $turn",
    async ({ awaitingInput }) => {
      const user = userEvent.setup();
      const base = projectBootstrap();
      const second = {
        ...base.active[0]!,
        id: otherProjectId,
        name: "Octant mirror",
      };
      const projectApi = projects({
        ...base,
        active: [base.active[0]!, second],
        availability: base.availability.map((entry) => ({
          ...entry,
          status: "available" as const,
        })),
      });
      vi.mocked(projectApi.environmentForThread).mockResolvedValue(readyEnvironment);
      vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);

      const worker = await projectConversationCodes();
      const runtime = [
        {
          threadId: codeThreadId,
          executing: false,
          ...(awaitingInput
            ? { awaitingInput: true as const, awaitingKind: "user-input" as const }
            : {}),
        },
      ];
      const codeApi: CodeClient = {
        ...worker,
        bootstrap: async () => ({
          ...(await worker.bootstrap()),
          runtime,
        }),
        navigation: async () => ({
          ...(await worker.navigation()),
          runtime,
        }),
        readFollowUp: async (threadId) =>
          threadId === codeThreadId
            ? decodeCodeThreadFollowUpView({
                threadId,
                followUpVersion: 1,
                followUp: {
                  threadId,
                  state: "open",
                  origin: "manual",
                  reason: "Review the retry fix",
                  triggerSequence: 1,
                  acknowledgedThroughSequence: 0,
                  createdAt: "2026-11-26T12:00:00.000Z",
                },
              })
            : worker.readFollowUp(threadId),
      };
      render(
        <App
          providerClient={providersWithToolModel()}
          codeClient={codeApi}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projectApi}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(codeShellBootstrap())}
        />,
      );

      await openSidebarProject(user, "Octant");
      // The report arrives after on-demand loads that took 2.9 to 4.2 seconds
      // when no earlier test had opened a Project, past the default wait.
      const report = await screen.findByRole(
        "region",
        { name: "Project report" },
        { timeout: 10_000 },
      );
      await user.click(
        within(report).getByRole("button", { name: "Open Fix updater retries beside the Project" }),
      );
      const pane = await screen.findByRole("region", {
        name: "Workspace pane: Fix updater retries",
      });
      await user.click(within(pane).getByRole("textbox", { name: "Follow-up message" }));
      await showRightUtilityDock(user);
      const dock = await screen.findByRole("complementary", { name: "Side panel" });
      await openQuickDockTool(user, dock, "Environment");
      // Environment floats over the stage in its own card, outside the dock.
      const environment = await screen.findByRole("region", { name: "Environment" });
      await within(environment).findByRole("region", { name: "Environment details" });
      // The dialog used to live inside the sidebar's own tree, so hiding the
      // sidebar took the move choice with it.
      await user.click(screen.getByRole("button", { name: "Hide sidebar" }));
      expect(
        screen.queryByRole("complementary", { name: "Octant sidebar" }),
      ).not.toBeInTheDocument();
      // Moving the thread to another Project stands in the folder row's fold.
      await user.click(within(environment).getByRole("button", { name: /^Folder / }));
      await user.click(within(environment).getByRole("button", { name: /^Move to Project/ }));
      const dialog = await screen.findByRole("dialog", { name: "Move to Project" });
      expect(dialog).toBeVisible();
      const stop = within(dialog).queryByRole("radio", { name: "Stop and move now" });
      if (awaitingInput) expect(stop).toBeVisible();
      else expect(stop).not.toBeInTheDocument();
    },
  );

  it("stops the exact operation a thread slot is running when Move to Project picks Stop and move now", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const now = "2026-07-21T12:00:00.000Z";
    const startedOperations: string[] = [];
    const cancelledTurnOperations: string[] = [];
    // The busy marker rides the bootstrap's runtime sidecar, which the thread
    // slot's controller shares with the window's.
    const bootstrap = await codeApi.bootstrap();
    const busyRuntime = [
      {
        threadId: codeThreadId,
        executing: true,
        turnStartedAt: "2026-07-21T11:00:00.000Z",
      },
    ];
    vi.mocked(codeApi.bootstrap).mockResolvedValue({
      ...bootstrap,
      runtime: busyRuntime,
    } as never);
    // The navigation read owns the runtime sidecar on refresh, so the busy
    // marker has to arrive there too or it is dropped from the sidebar.
    const navigation = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({
      ...navigation,
      runtime: busyRuntime,
    } as never);
    vi.mocked(codeApi.executeOperation).mockImplementation(async (command) => {
      if (command.kind === "start-provider-turn") {
        startedOperations.push(String(command.operationId));
        return {
          kind: "provider-turn-state",
          operationId: command.operationId,
          state: "running",
        } as never;
      }
      if (command.kind === "cancel-provider-turn") {
        if ("turnOperationId" in command && command.turnOperationId !== undefined) {
          cancelledTurnOperations.push(String(command.turnOperationId));
        }
        return {
          kind: "provider-turn-state",
          operationId: command.operationId,
          state: "cancelled",
        } as never;
      }
      return {
        kind: "operation-failed",
        operationId: command.operationId,
        failure: { message: "no" },
      } as never;
    });
    vi.mocked(codeApi.subscribeOperation).mockImplementation(((
      _threadId: unknown,
      operationId: unknown,
    ) => {
      async function* frames() {
        yield {
          threadId: codeThreadId,
          operationId,
          cursor: 1,
          occurredAt: now,
          event: {
            kind: "operation-result",
            result: { kind: "provider-turn-state", operationId, state: "running" },
          },
        };
        // The turn never ends: a live subscription stays open, so the runner
        // never resubscribes and the operation keeps running for the move.
        await new Promise<never>(() => undefined);
      }
      return frames();
    }) as never);
    const base = projectBootstrap();
    const second = { ...base.active[0]!, id: otherProjectId, name: "Octant mirror" };
    const projectApi = projects({
      ...base,
      active: [base.active[0]!, second],
      availability: base.availability.map((entry) => ({
        ...entry,
        status: "available" as const,
      })),
    });
    vi.mocked(projectApi.environmentForThread).mockResolvedValue(readyEnvironment);
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);

    render(
      <App
        codeClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    // The follow-up goes out through the thread's own slot controller, which
    // is the only controller that can name the operation it started.
    const composer = await screen.findByRole(
      "textbox",
      { name: "Follow-up message" },
      { timeout: 5_000 },
    );
    await user.type(composer, "keep working{Enter}");
    await waitFor(() => expect(startedOperations).toHaveLength(1));

    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openQuickDockTool(user, dock, "Environment");
    const environment = await screen.findByRole("region", { name: "Environment" });
    await within(environment).findByRole("region", { name: "Environment details" });
    await user.click(within(environment).getByRole("button", { name: /^Folder / }));
    await user.click(within(environment).getByRole("button", { name: /^Move to Project/ }));
    const dialog = await screen.findByRole("dialog", { name: "Move to Project" });
    await user.click(within(dialog).getByRole("radio", { name: "Stop and move now" }));
    await user.click(within(dialog).getByRole("radio", { name: /Octant mirror/ }));
    await user.click(within(dialog).getByRole("button", { name: "Move" }));

    // Routed through the slot: the stop names the operation that slot started.
    // The window controller alone could not identify it and refused instead.
    await waitFor(() => expect(cancelledTurnOperations).toEqual(startedOperations));
    expect(
      await within(dialog).findByText("The move is queued for when this turn finishes."),
    ).toBeVisible();
  });

  it("treats the native minimum width as compact desktop chrome", async () => {
    const originalMatchMedia = window.matchMedia;
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    window.matchMedia = vi.fn(() => ({
      matches: true,
      media: "(max-width: 960px)",
      onchange: null,
      addEventListener,
      removeEventListener,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      render(
        <App
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          shellClient={client()}
        />,
      );

      expect((await screen.findAllByRole("group", { name: "Window controls" }))[0]).toBeVisible();
      expect(window.matchMedia).toHaveBeenCalledWith("(max-width: 960px)");
      expect(document.querySelector(".shell")).toHaveStyle({
        "--octant-sidebar-width": "280px",
      });
      expect(addEventListener).toHaveBeenCalledWith("change", expect.any(Function));
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("integrates host-resolved material and honest top chrome actions", async () => {
    const user = userEvent.setup();
    let resolveMaterial: ((material: "translucent" | "opaque") => void) | undefined;
    const setSidebarMaterialPreference = vi.fn();
    const subscribeResolvedMaterial = vi.fn(
      (listener: (material: "translucent" | "opaque") => void) => {
        resolveMaterial = listener;
        return () => undefined;
      },
    );
    let reportVibrancy: ((material: "glass" | "sidebar" | "mica" | null) => void) | undefined;
    const subscribeResolvedSidebarVibrancy = vi.fn(
      (listener: (material: "glass" | "sidebar" | "mica" | null) => void) => {
        reportVibrancy = listener;
        return () => undefined;
      },
    );
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability: "C".repeat(43),
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference,
      subscribeResolvedMaterial,
      subscribeResolvedSidebarVibrancy,
    };
    render(
      <App
        hostBridge={hostBridge}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        shellClient={client(bootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: New thread" });
    expect(document.querySelector(".window-chrome")).toHaveClass("window-chrome--material-opaque");
    expect(document.querySelector(".shell")).toHaveClass("shell--material-opaque");
    expect(screen.queryByRole("button", { name: /Right sidebar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Zen" })).not.toBeInTheDocument();
    expect(document.querySelector(".window-chrome__identity")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Workspace pane: New thread" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Workspace pane: New thread" })).toBeVisible();

    await waitFor(() => expect(subscribeResolvedMaterial).toHaveBeenCalledOnce());
    expect(setSidebarMaterialPreference).toHaveBeenLastCalledWith("system");
    expect(subscribeResolvedMaterial.mock.invocationCallOrder[0]).toBeLessThan(
      setSidebarMaterialPreference.mock.invocationCallOrder.at(-1) ?? Number.MAX_SAFE_INTEGER,
    );
    resolveMaterial?.("translucent");
    await waitFor(() =>
      expect(document.querySelector(".shell")).toHaveClass("shell--sidebar-translucent"),
    );

    // The near-opaque native wash relaxes only on the host's report that a
    // native material (vibrancy, macOS 26 glass or Windows Mica) is applied,
    // and returns as soon as the host withdraws it.
    expect(document.documentElement.dataset.octantHostVibrancy).toBeUndefined();
    for (const material of ["sidebar", "glass", "mica"] as const) {
      reportVibrancy?.(material);
      await waitFor(() =>
        expect(document.documentElement.dataset.octantHostVibrancy).toBe("active"),
      );
      reportVibrancy?.(null);
      await waitFor(() =>
        expect(document.documentElement.dataset.octantHostVibrancy).toBeUndefined(),
      );
    }

    await openSettingsFromSidebar(user);
    // A page in the stage. The window keeps its sidebar, its draft and its material.
    expect(await screen.findByRole("region", { name: "Settings" })).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    expect(document.querySelector(".shell")).toHaveClass(
      "shell-frame",
      "shell--sidebar-translucent",
    );
    expect(document.querySelector(".shell")).not.toHaveClass("shell-frame--standalone");
    fireEvent.click(await screen.findByRole("button", { name: "Appearance" }));
    await user.click(
      within(screen.getByRole("group", { name: "Transparency" })).getByRole("button", {
        name: "Window",
      }),
    );
    await waitFor(() =>
      expect(document.querySelector(".shell")).toHaveClass("shell--material-translucent"),
    );
    await user.click(
      within(screen.getByRole("group", { name: "Transparency" })).getByRole("button", {
        name: "Off",
      }),
    );
    await waitFor(() => expect(setSidebarMaterialPreference).toHaveBeenLastCalledWith("opaque"));
    await leaveSettings(user);
    expect(document.querySelector(".shell")).toHaveClass("shell--material-opaque");

    await openSettingsFromSidebar(user);
    fireEvent.click(await screen.findByRole("button", { name: "This computer" }));
    await user.click(await screen.findByRole("button", { name: "Reset window size and position" }));
    expect(hostBridge.resetBounds).toHaveBeenCalledOnce();
    // The window says it once, from a region Settings does not hide.
    const spoken = () =>
      [...document.querySelectorAll<HTMLElement>('[aria-live="polite"]')].filter((region) =>
        region.textContent?.includes("Window size and position reset."),
      );
    await waitFor(() => expect(spoken()).toHaveLength(1));
    expect(spoken()[0]?.closest('[hidden], [inert], [aria-hidden="true"]')).toBeNull();
  });

  it("names the host's computer from the platform the host reports once it answers", async () => {
    const user = userEvent.setup();
    // The test window reports no Apple platform; only the host says macOS.
    const macHost = {
      list: vi.fn(async () => [
        {
          hostId: LOCAL_HOST_ID,
          displayName: "Studio Mac",
          health: "healthy" as const,
          capabilities: ["chat", "work", "code"],
          platform: "darwin" as const,
        },
      ]),
    };
    render(
      <App
        contextClient={contextClient()}
        hostClient={macHost}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client()}
      />,
    );
    await waitFor(() => expect(macHost.list).toHaveBeenCalled());
    await openSettingsFromSidebar(user);
    fireEvent.click(await screen.findByRole("button", { name: "General" }));
    expect(await screen.findByText("Everything is optional and kept on this Mac.")).toBeVisible();
  });

  it("paints the theme's own opaque surfaces in a browser, where no native host can resolve Glass", async () => {
    render(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client()}
      />,
    );

    await screen.findByRole("button", { name: "Account menu, Set your name" });
    // The stored preference is Glass (system); with nothing behind the page
    // the frame and sheet would only be the page colour.
    expect(document.querySelector(".shell")).toHaveClass("shell--material-opaque");
    expect(document.querySelector(".shell")).not.toHaveClass("shell--material-translucent");
  });

  it("reserves the native titlebar inset only for a host that hides its own title bar", async () => {
    const shellClient = client();
    const framedHost: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
      windowChrome: "system-frame",
    };
    const { rerender } = render(
      <App
        hostBridge={framedHost}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        shellClient={shellClient}
      />,
    );

    await screen.findAllByRole("group", { name: "Window controls" });
    expect(document.documentElement.dataset.octantNativeHost).toBeUndefined();
    const cluster = screen.getByRole("group", { name: "Window controls" });
    expect(cluster).toContainElement(screen.getByRole("button", { name: "Hide sidebar" }));

    rerender(
      <App
        hostBridge={{ ...framedHost, windowChrome: "hidden-inset" }}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        shellClient={shellClient}
      />,
    );

    await waitFor(() => expect(document.documentElement.dataset.octantNativeHost).toBe("true"));
    // The same cluster on both: only the room before it follows the mark above.
    expect(screen.getByRole("group", { name: "Window controls" })).toBe(cluster);
    expect(screen.getAllByRole("button", { name: "Hide sidebar" })).toHaveLength(1);
  });

  it("keeps the desktop window mark in macOS full screen, where the titlebar inset is released", async () => {
    const shellClient = client();
    let reportFullScreen: (fullScreen: boolean) => void = () => undefined;
    const macHost: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
      subscribeWindowFullScreen: (listener) => {
        reportFullScreen = listener;
        return () => undefined;
      },
      windowChrome: "hidden-inset",
    };
    const { unmount } = render(
      <App
        hostBridge={macHost}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        shellClient={shellClient}
      />,
    );

    await waitFor(() => expect(document.documentElement.dataset.octantNativeHost).toBe("true"));
    expect(document.documentElement.dataset.octantDesktopWindow).toBe("true");

    act(() => reportFullScreen(true));

    await waitFor(() => expect(document.documentElement.dataset.octantNativeHost).toBeUndefined());
    expect(document.documentElement.dataset.octantDesktopWindow).toBe("true");

    unmount();
    expect(document.documentElement.dataset.octantDesktopWindow).toBeUndefined();
  });

  it("applies reduced transparency to the native sidebar material", async () => {
    const setSidebarVibrancyMode = vi.fn();
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      getHostCapabilities: () => ({
        sidebarVibrancySupported: true,
        liveBrowserSupported: false,
        liveSimulatorFrameSupported: false,
        liveAndroidFrameSupported: false,
      }),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      setSidebarVibrancyMode,
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
    };
    const themeClient = {
      bootstrap: vi.fn(async () => ({
        settings: {
          ...DEFAULT_THEME_SETTINGS,
          reducedTransparency: true,
          sidebarBackground: {
            kind: "preset" as const,
            presetId: "gradient-aurora" as never,
            overlayColor: "#0d0d0f" as never,
            overlayOpacity: 40 as never,
            vibrancyMode: "subtle" as const,
          },
        },
        version: 1 as never,
      })),
      execute: vi.fn(),
    };

    render(
      <App
        hostBridge={hostBridge}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(bootstrap())}
        themeClient={themeClient as never}
      />,
    );

    await waitFor(() => expect(themeClient.bootstrap).toHaveBeenCalledOnce());
    await waitFor(() => expect(setSidebarVibrancyMode).toHaveBeenLastCalledWith("off"));
    expect(document.querySelector("[data-octant-sidebar-background]")).not.toBeInTheDocument();
  });

  it("applies increased contrast to the rendered sidebar overlay", async () => {
    const themeClient = {
      bootstrap: vi.fn(async () => ({
        settings: {
          ...DEFAULT_THEME_SETTINGS,
          increasedContrast: true,
          sidebarBackground: {
            kind: "preset" as const,
            presetId: "gradient-aurora" as never,
            overlayColor: "#0d0d0f" as never,
            overlayOpacity: 20 as never,
            vibrancyMode: "subtle" as const,
          },
        },
        version: 1 as never,
      })),
      execute: vi.fn(),
    };

    render(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(bootstrap())}
        themeClient={themeClient as never}
      />,
    );

    await waitFor(() =>
      expect(document.querySelector("[data-octant-sidebar-overlay]")).toHaveStyle({
        opacity: "0.8",
      }),
    );
  });

  it("routes menu-bar Start new agent through the ordinary workspace composer", async () => {
    let startNewAgent: (() => void) | undefined;
    const subscribeStartNewAgent = vi.fn((listener: () => void) => {
      startNewAgent = listener;
      return () => undefined;
    });
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
      subscribeStartNewAgent,
    };
    const shellApi = client(chatShellBootstrap());
    render(
      <App
        hostBridge={hostBridge}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        shellClient={shellApi}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: New thread" });
    await waitFor(() => expect(subscribeStartNewAgent).toHaveBeenCalled());
    await act(async () => startNewAgent?.());
    await waitFor(() =>
      expect(
        shellApi.execute.mock.calls.some(
          ([command]) =>
            command.kind === "apply-workspace-operation" &&
            command.operation.kind === "open-surface" &&
            command.operation.mode === "code" &&
            command.operation.surface.kind === "draft-thread" &&
            command.operation.surface.projectId === undefined,
        ),
      ).toBe(true),
    );
  });

  it("keeps native menu subscriptions while the shell controller refreshes", async () => {
    const unsubscribe = vi.fn();
    const subscribeStartNewAgent = vi.fn(() => unsubscribe);
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
      subscribeStartNewAgent,
    };
    const props = {
      hostBridge,
      launch: { serverUrl: "http://127.0.0.1:13773", windowId },
      shellClient: client(chatShellBootstrap()),
    };
    const rendered = render(<App {...props} />);

    await screen.findByRole("region", { name: "Workspace pane: New thread" });
    rendered.rerender(<App {...props} />);

    expect(subscribeStartNewAgent).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it("consumes an Electron Project-window target once after Project bootstrap", async () => {
    const shellApi = client(bootstrap());
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      initialProjectTarget: { kind: "project", projectId: String(projectId) },
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      openInNewWindow: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
    };

    render(
      <App
        hostBridge={hostBridge}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        shellClient={shellApi}
      />,
    );

    await waitFor(() =>
      expect(
        shellApi.execute.mock.calls.some(
          ([command]) =>
            command.kind === "apply-workspace-operation" &&
            command.operation.kind === "open-surface" &&
            command.operation.surface.kind === "project" &&
            String(command.operation.surface.projectId) === String(projectId),
        ),
      ).toBe(true),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      shellApi.execute.mock.calls.filter(
        ([command]) =>
          command.kind === "apply-workspace-operation" &&
          command.operation.kind === "open-surface" &&
          command.operation.surface.kind === "project",
      ),
    ).toHaveLength(1);
  });

  it("opens the exact Code thread carried by an Electron Project-window target", async () => {
    const shellApi = client(bootstrap());
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      initialProjectTarget: {
        kind: "project-thread",
        projectId: String(projectId),
        mode: "code",
        threadId: String(codeThreadId),
      },
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      openInNewWindow: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
    };

    render(
      <App
        codeClient={codes()}
        hostBridge={hostBridge}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        shellClient={shellApi}
      />,
    );

    await waitFor(() =>
      expect(
        shellApi.execute.mock.calls.some(
          ([command]) =>
            command.kind === "apply-workspace-operation" &&
            command.operation.kind === "open-surface" &&
            command.operation.surface.kind === "code-overview" &&
            String(command.operation.surface.threadId) === String(codeThreadId),
        ),
      ).toBe(true),
    );
  });

  it("does not consume a Project-window target whose canonical thread belongs elsewhere", async () => {
    const shellApi = client(bootstrap());
    const available = projectBootstrap();
    const projectApi = projects({
      ...available,
      active: [
        ...available.active,
        { ...available.active[0]!, id: otherProjectId, name: "Other repository" },
      ],
    });
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      initialProjectTarget: {
        kind: "project-thread",
        projectId: String(otherProjectId),
        mode: "code",
        threadId: String(codeThreadId),
      },
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      openInNewWindow: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
    };

    render(
      <App
        codeClient={codes()}
        hostBridge={hostBridge}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        shellClient={shellApi}
      />,
    );

    await waitFor(() => expect(projectApi.bootstrap).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(
      shellApi.execute.mock.calls.some(
        ([command]) =>
          command.kind === "apply-workspace-operation" &&
          command.operation.kind === "open-surface" &&
          command.operation.surface.kind === "code-overview" &&
          String(command.operation.surface.threadId) === String(codeThreadId),
      ),
    ).toBe(false);
  });

  it("does not report usable interaction while Chat navigation is ready but the workspace is still loading", async () => {
    const shell = deferred<ShellBootstrap>();
    const value = workDraftShellBootstrap();
    const chatApi = chats();
    const shellApi = client(value);
    shellApi.bootstrap.mockImplementation(() => shell.promise);
    vi.stubGlobal("__OCTANT_PERF_TRACE", true);
    clearInteractionMarks();
    const usable = () => readInteractionMarks().filter((mark) => mark.name === "usable-painted");
    const painted = () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    const originalHitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    const hit = vi.fn((): Element => document.body);
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: hit });
    const view = render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={workProjects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );
    try {
      await waitFor(() => expect(chatApi.navigation).toHaveResolvedTimes(1));
      await act(painted);
      expect(chatApi.bootstrap).not.toHaveBeenCalled();
      expect(screen.getByRole("status")).toHaveTextContent("Loading Octant workspace");
      expect(usable()).toHaveLength(0);
      await act(async () => shell.resolve(value));
      // The window puts back no thread and the host has one, so it opens on
      // Home, and Home's own control is the one a person can use first.
      const customize = await screen.findByRole("button", { name: "Customize Home" });
      expect(customize).toBeEnabled();
      vi.spyOn(customize, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 28, 28));
      await act(painted);
      expect(usable()).toHaveLength(0);
      hit.mockReturnValue(customize);
      await waitFor(() => expect(usable()).toHaveLength(1));
    } finally {
      view.unmount();
      if (originalHitTest) Object.defineProperty(document, "elementFromPoint", originalHitTest);
      else Reflect.deleteProperty(document, "elementFromPoint");
      vi.unstubAllGlobals();
      clearInteractionMarks();
    }
  });

  it("bootstraps the durable shell and exposes Projects as a first-class workspace", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const readyCodeBootstrap = await codeApi.bootstrap();
    const readyCodeThread = await codeApi.thread(codeThreadId);
    const codeBootstrap = deferred<Awaited<ReturnType<CodeClient["bootstrap"]>>>();
    const codeThread = deferred<Awaited<ReturnType<CodeClient["thread"]>>>();
    codeApi.bootstrap = vi.fn(() => codeBootstrap.promise);
    codeApi.thread = vi.fn(() => codeThread.promise);
    const projectApi = projects();
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(async () => ({
        kind: "selected" as const,
        receiptId: bindingReceipt,
        displayName: "Documents",
      })),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
    };
    render(
      <App
        codeClient={codeApi}
        hostBridge={hostBridge}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        shellClient={client()}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Loading Octant workspace");
    expect(await screen.findByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    expect(document.querySelector(".shell")).toHaveStyle({
      "--octant-sidebar-width": "280px",
    });
    expect(document.querySelector(".shell")?.getAttribute("style")).not.toMatch(
      /grid-template-columns/i,
    );
    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    expect(sidebar).toHaveClass("sidebar");
    expect(document.querySelectorAll(".shell-frame")).toHaveLength(1);
    const controls = screen.getByRole("group", { name: "Window controls" });
    expect(document.querySelector(".shell-frame")?.children[1]).toBe(controls);
    expect(document.querySelector(".shell-frame")?.children[2]).toBe(sidebar);
    expect(document.querySelector(".shell-frame")?.children[3]).toHaveClass(
      "shell-frame__sidebar-resize",
    );
    expect(document.querySelector(".shell-frame")?.children[4]).toBe(
      document.querySelector(".window-chrome"),
    );
    expect(document.querySelector(".shell-frame")?.children[5]).toHaveClass("workspace-layer");
    expect(sidebar).not.toHaveClass("window-drag-region");
    expect(sidebar.querySelector(".sidebar__drag-surface")).not.toBeInTheDocument();
    expect(controls).toContainElement(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(within(sidebar).queryByRole("button", { name: "Hide sidebar" })).toBeNull();
    expect(sidebar.querySelector(".sidebar__content")).not.toHaveClass("window-no-drag");
    expect(screen.queryByLabelText(/^Workspace mode/)).toBeNull();
    // Code puts the two creation actions beside Search, outside the window drag region.
    const searchToggle = within(sidebar).getByRole("button", { name: "Search threads" });
    expect(searchToggle).toBeVisible();
    expect(searchToggle).toHaveClass("window-no-drag");
    for (const name of ["New thread", "New coordinator"]) {
      const create = within(sidebar).getByRole("button", { name });
      expect(create).toBeVisible();
      expect(create).not.toHaveAttribute("aria-haspopup");
      expect(searchToggle.closest(".sidebar__primary-actions")).toContainElement(create);
    }
    expect(
      within(sidebar).getByRole("button", { name: "Account menu, Set your name" }),
    ).toHaveClass("window-no-drag");
    expect(
      within(sidebar).getByRole("button", { name: "Account menu, Set your name" }),
    ).toHaveClass("rail-account");
    for (const button of within(sidebar).getAllByRole("button")) {
      expect(button).toHaveClass("window-no-drag");
    }
    const projectsDestination = await screen.findByRole("button", { name: "Projects" });
    expect(projectsDestination).toBeVisible();
    expect(composeButton("New thread")).toBeVisible();
    await user.click(within(sidebar).getByRole("button", { name: "More destinations" }));
    expect(await screen.findByRole("menuitem", { name: "Customize sidebar" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Plugins" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Board" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "To-dos" })).toBeVisible();
    expect(within(sidebar).queryByRole("button", { name: "Board" })).toBeNull();
    expect(within(sidebar).getByRole("button", { name: "Pull requests" })).toBeVisible();
    await user.click(projectsDestination);
    // The directory loads on demand.
    const projectsDirectory = await waitFor(() => {
      const directory = document.querySelector<HTMLElement>(".projects-directory");
      if (directory === null) throw new Error("Expected the Projects directory.");
      return directory;
    });
    expect(within(sidebar).queryByRole("region", { name: "Projects sidebar" })).toBeNull();
    expect(document.querySelector(".shell-frame")).not.toHaveClass("shell--projects-sidebar-open");
    expect(projectsDirectory.closest(".workspace-layer")).not.toBeNull();
    expect(within(projectsDirectory).getByRole("button", { name: "Add Project" })).toBeVisible();
    expect(
      within(projectsDirectory).getByRole("searchbox", { name: "Search Projects" }),
    ).toBeVisible();
    expect(
      within(projectsDirectory).getByRole("button", {
        name: /Octant, Project, Relink required/,
      }),
    ).toBeVisible();
    for (const destination of ["Board", "Pull requests", /^Inbox\b/]) {
      if (destination === "Board") await openMoreDestination(user, destination);
      else await user.click(within(sidebar).getByRole("button", { name: destination }));
      expect(within(sidebar).queryByRole("region", { name: "Projects sidebar" })).toBeNull();
      expect(document.querySelector(".shell-frame")).not.toHaveClass(
        "shell--projects-sidebar-open",
      );
      await user.click(within(sidebar).getByRole("button", { name: "Projects" }));
      expect(within(sidebar).queryByRole("region", { name: "Projects sidebar" })).toBeNull();
      expect(screen.getByRole("searchbox", { name: "Search Projects" })).toBeVisible();
    }
    // Starting a thread from the directory must uncover its draft.
    await user.click(composeButton("New thread"));
    await pickNewThreadProject(user, /Octant/);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Start a thread in" })).toBeNull(),
    );
    expect(screen.queryByRole("searchbox", { name: "Search Projects" })).toBeNull();
    expect(document.querySelector(".projects-page-layer")).toBeNull();
    await act(async () => {
      codeBootstrap.resolve(readyCodeBootstrap);
      codeThread.resolve(readyCodeThread);
    });
    expect(
      within(screen.getByRole("complementary", { name: "Octant sidebar" })).getByRole("button", {
        name: "Pull requests",
      }),
    ).toBeVisible();
    expect(await findComposeButton("New thread")).toBeVisible();
    await openSidebarProject(user, "Octant");
    const overview = await screen.findByRole("region", { name: "Workspace pane: Octant" });
    expect(overview).toBeVisible();
    const projectDetail = await waitFor(() => {
      const detail = overview.querySelector<HTMLElement>(".project-overview");
      if (detail === null) throw new Error("Expected the selected Project detail.");
      return detail;
    });
    expect(within(projectDetail).getByText("Relink required")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Choose new root" }));
    expect(hostBridge.selectProjectRoot).toHaveBeenCalledWith("code");
    expect(projectApi.executeProject).toHaveBeenCalledWith({
      kind: "relink-project",
      projectId,
      expectedVersion: 1,
      receiptId: bindingReceipt,
    });
    expect(document.body).not.toHaveTextContent("/private/unvalidated-selection");

    // Opening the head's search field and pressing Enter on text that matches
    // nothing in the list hands it to the full search, which searches every mode.
    await user.click(within(sidebar).getByRole("button", { name: "Search threads" }));
    await user.type(
      within(sidebar).getByRole("combobox", {
        name: "Search threads",
      }),
      "zqxv{Enter}",
    );
    const dialog = await screen.findByRole("dialog", { name: "Search threads" });
    const search = within(dialog).getByRole("combobox", { name: "Search threads" });
    expect(search).toHaveValue("zqxv");
    await waitFor(() => expect(search).toHaveFocus());
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Search threads" })).toBeNull();
  }, 15_000);

  it("lists an archived Chat thread the host search reports in the Archived group", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    vi.mocked(chatApi.search).mockResolvedValue([archivedChatThread()]);
    render(
      <App
        chatClient={chatApi}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );

    await openThreadSearchFromPalette(user);
    await user.type(screen.getByRole("combobox", { name: "Search threads" }), "Retired");

    // The Chat bootstrap is deliberately active-only, so the Archived group can
    // only ever be filled by the host's own lifecycle-spanning thread search.
    const archived = await screen.findByRole("group", { name: "Archived" });
    expect(within(archived).getByRole("option", { name: /Retired chat/ })).toBeVisible();
    expect(chatApi.search).toHaveBeenCalledWith("Retired");
  });

  it("never reports a loading or unavailable archived listing as an empty Archived group", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const pending = deferred<ReadonlyArray<ChatThread>>();
    vi.mocked(chatApi.search).mockReturnValue(pending.promise);
    render(
      <App
        chatClient={chatApi}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        workThreadClient={emptyWorkThreads()}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );

    await openThreadSearchFromPalette(user);
    await user.type(screen.getByRole("combobox", { name: "Search threads" }), "Retired");

    expect(
      await screen.findByText(
        "Archived threads are still loading, so the Archived group may be incomplete.",
      ),
    ).toBeVisible();
    expect(screen.queryByText("No matching threads.")).toBeNull();

    await act(async () => {
      pending.reject(new Error("Chat search is unavailable."));
      await Promise.resolve();
    });

    expect(
      await screen.findByText(
        "Archived threads are unavailable, so no Archived group can be shown.",
      ),
    ).toBeVisible();
    expect(screen.queryByText("No matching threads.")).toBeNull();
  });

  it("opens a search hit from a non-active Project with the thread's own Project", async () => {
    const user = userEvent.setup();
    const bound = codeShellBootstrap();
    const shellApi = client({
      ...bound,
      workspace: {
        ...bound.workspace,
        contextByMode: {
          ...bound.workspace.contextByMode,
          code: { ...bound.workspace.contextByMode.code, projectId: otherProjectId },
        },
      },
    });
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );

    await openThreadSearchFromPalette(user);
    await user.type(screen.getByRole("combobox", { name: "Search threads" }), "Controller");
    await user.click(await screen.findByRole("option", { name: /Controller foundation/ }));

    // The hit's thread lives in "Octant" while this window's Code context is
    // bound to another Project, so the open must carry the thread's Project and
    // dispatch the Project switch rather than a plain open the server-side
    // workspace policy would reject.
    await waitFor(() =>
      expect(shellApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: expect.objectContaining({
            kind: "switch-project-surface",
            mode: "code",
            surface: expect.objectContaining({ threadId: codeThreadId }),
          }),
        }),
      ),
    );
  });

  it("opens the Canvas itself, in its thread's mode and Project, from a Canvas search hit", async () => {
    const user = userEvent.setup();
    const canvasId = "00000000-0000-4000-8000-0000000009c1";
    const shellApi = client(codeShellBootstrap());
    const threadSearchClient = {
      search: vi.fn(async () => ({
        status: "ready" as const,
        search: {
          query: "pricing",
          scope: "all" as const,
          truncated: false,
          unavailable: [],
          hits: [
            {
              mode: "code" as const,
              threadId: codeThreadId,
              field: "canvas" as const,
              canvasId: canvasId as never,
              canvasTitle: "Launch plan",
              title: "Controller foundation",
              lifecycle: "active" as const,
              projectId,
              updatedAt: "2026-11-15T10:00:00.000Z",
              snippet: "Ship the pricing page on Friday.",
            },
          ],
        },
      })),
    };
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
        threadSearchClient={threadSearchClient}
      />,
    );

    await openThreadSearchFromPalette(user);
    await user.type(screen.getByRole("combobox", { name: "Search threads" }), "pricing");
    const hit = await screen.findByRole("option", { name: /Ship the pricing page/ });
    expect(hit).toHaveTextContent("Canvas");
    await user.click(hit);

    await waitFor(() =>
      expect(JSON.stringify(vi.mocked(shellApi.execute).mock.calls)).toContain(canvasId),
    );
    expect(JSON.stringify(vi.mocked(shellApi.execute).mock.calls)).toContain("Launch plan");
  });

  it("shows the thread a search hit opens instead of leaving Home over it", async () => {
    const user = userEvent.setup();
    const threadSearchClient = {
      search: vi.fn(async () => ({
        status: "ready" as const,
        search: {
          query: "retry",
          scope: "all" as const,
          truncated: false,
          unavailable: [],
          hits: [
            {
              mode: "code" as const,
              threadId: codeThreadId,
              field: "title" as const,
              title: "Controller foundation",
              lifecycle: "active" as const,
              projectId,
              updatedAt: "2026-11-15T10:00:00.000Z",
              snippet: "Controller retry foundation",
            },
          ],
        },
      })),
    };
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
        threadSearchClient={threadSearchClient}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await user.click(screen.getByRole("button", { name: "Home" }));
    expect(await screen.findByRole("region", { name: "Home" })).toBeVisible();

    await openThreadSearchFromPalette(user);
    await user.type(screen.getByRole("combobox", { name: "Search threads" }), "retry");
    await user.click(await screen.findByRole("option", { name: /Controller foundation/ }));

    await waitFor(() => expect(screen.queryByRole("region", { name: "Home" })).toBeNull());
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
  });

  it("opens a palette thread command from a non-active Project with the thread's own Project", async () => {
    const user = userEvent.setup();
    const bound = codeShellBootstrap();
    const shellApi = client({
      ...bound,
      workspace: {
        ...bound.workspace,
        contextByMode: {
          ...bound.workspace.contextByMode,
          code: { ...bound.workspace.contextByMode.code, projectId: otherProjectId },
        },
      },
    });
    render(
      <App
        chatClient={chats()}
        codeClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });

    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("Controller");
    await user.click(await screen.findByRole("option", { name: /Controller foundation/ }));

    // The palette entry keeps the thread's own Project exactly like a search
    // hit, so the cross-Project open dispatches the Project switch instead of
    // a plain open the server-side workspace policy would reject.
    await waitFor(() =>
      expect(shellApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: expect.objectContaining({
            kind: "switch-project-surface",
            mode: "code",
            surface: expect.objectContaining({ threadId: codeThreadId }),
          }),
        }),
      ),
    );
  });

  it("keeps native picker cancellation and raw paths out of Project creation state", async () => {
    const user = userEvent.setup();
    const projectApi = projects();
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(async () => ({ kind: "cancelled" as const })),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
    };
    render(
      <App
        hostBridge={hostBridge}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        shellClient={client()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Projects" }));
    const directory = document.querySelector<HTMLElement>(".projects-directory");
    if (directory === null) throw new Error("Expected the Projects directory.");
    await user.click(within(directory).getByRole("button", { name: "Add Project" }));
    // The creation dialog loads on demand after the directory opens.
    const dialog = await screen.findByRole("dialog", { name: "Add Project" }, { timeout: 5_000 });
    await user.click(within(dialog).getByRole("button", { name: "Choose a folder" }));

    await waitFor(() => expect(hostBridge.selectProjectRoot).toHaveBeenCalledWith("code"));
    expect(projectApi.executeProject).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", { name: "Choose folder…" })).toBeEnabled();
    expect(document.body).not.toHaveTextContent("/private/unvalidated-selection");
  });

  it("renders the mode welcome for a surface the server restored as layout-only", async () => {
    const restored = codeShellBootstrap();
    const code = restored.workspace.layouts.code;
    if (code.kind !== "pane") throw new Error("default code layout must be a pane");
    // The server restores a pane whose surface no longer resolves as that
    // mode's welcome surface in place, so the renderer only ever receives
    // surfaces it can honestly show.
    const recoveredTab = {
      kind: "welcome" as const,
      id: code.surface.id,
      mode: "code" as const,
      title: "Welcome to Code",
    };
    const recovered: ShellBootstrap = {
      ...restored,
      workspace: {
        ...restored.workspace,
        layouts: {
          ...restored.workspace.layouts,
          code: { ...code, surface: recoveredTab },
        },
      },
    };

    render(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(recovered)}
      />,
    );

    expect(await screen.findByRole("region", { name: "Workspace pane: New thread" })).toBeVisible();
  });

  it("opens implemented settings and deep-links search results to focused controls", async () => {
    const user = userEvent.setup();
    const providerApi = providers();
    render(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerApi}
        shellClient={client()}
      />,
    );

    const activePaneId = (
      await screen.findByRole("region", { name: /Workspace pane:/ })
    ).getAttribute("data-workspace-pane-id");
    await openSettingsFromSidebar(user);
    expect(await screen.findByRole("heading", { level: 1, name: "General" })).toBeVisible();
    expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();
    expect(screen.queryByRole("region", { name: /Workspace pane:/ })).not.toBeInTheDocument();
    expect(document.querySelector(".settings-view")).toBeVisible();
    // General is the page Settings opens on, with who the person is first.
    expect(screen.getByRole("heading", { level: 2, name: "Your identity" })).toBeVisible();
    expect(providerApi.bootstrap).toHaveBeenCalledTimes(1);

    await leaveSettings(user);
    expect(screen.queryByRole("region", { name: "Settings" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: /Workspace pane:/ })).toHaveAttribute(
      "data-workspace-pane-id",
      activePaneId,
    );

    await openSettingsFromSidebar(user);
    await screen.findByRole("searchbox", { name: "Search settings" });

    // Search is navigation: typing "material" shows a result list, and
    // selecting the Transparency result deep-links to Appearance.
    await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "material");
    const listbox = await screen.findByRole("listbox", { name: "Settings search results" });
    listbox.focus();
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: "Enter" });
    expect(screen.getByRole("group", { name: "Transparency" })).toBeVisible();
    expect(
      screen.queryByRole("heading", { level: 2, name: "Your identity" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("listbox", { name: "Settings search results" }),
    ).not.toBeInTheDocument();

    // Search a sidebar setting, jump to its control and apply it to the window.
    await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "When collapsed");
    const sidebarList = await screen.findByRole("listbox", { name: "Settings search results" });
    await within(sidebarList).findByRole("option", { name: /When collapsed/ });
    sidebarList.focus();
    fireEvent.keyDown(sidebarList, { key: "Home" });
    fireEvent.keyDown(sidebarList, { key: "Enter" });
    const rail = screen.getByRole("group", { name: "Icon rail" });
    expect(screen.queryByRole("group", { name: "Mode switcher" })).toBeNull();
    await user.click(within(rail).getByRole("button", { name: "Always" }));
    await leaveSettings(user);
    await waitFor(() => expect(document.querySelector(".sidebar-rail")).toBeVisible());
    await openSettingsFromSidebar(user);
    await screen.findByRole("searchbox", { name: "Search settings" });

    // Search "providers" and deep-link to the Providers & Models tab.
    await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "providers");
    const providersListbox = await screen.findByRole("listbox", {
      name: "Settings search results",
    });
    providersListbox.focus();
    fireEvent.keyDown(providersListbox, { key: "Home" });
    fireEvent.keyDown(providersListbox, { key: "Enter" });
    expect(await screen.findByRole("tab", { name: "Providers & Models" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByLabelText("Permission persistence")).toHaveTextContent(
      "Current session only",
    );

    // Keyword search still routes to the Providers section.
    await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "OpenCode");
    const openCodeListbox = await screen.findByRole("listbox", { name: "Settings search results" });
    openCodeListbox.focus();
    fireEvent.keyDown(openCodeListbox, { key: "Home" });
    fireEvent.keyDown(openCodeListbox, { key: "Enter" });
    expect(await screen.findByRole("tab", { name: "Providers & Models" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  }, 15_000);

  it("renders recovery-required separately from a disconnected shell", async () => {
    const recoveryClient = client();
    recoveryClient.bootstrap.mockRejectedValueOnce({
      category: "recovery-required",
      message: "Storage recovery is required.",
    });
    const { rerender } = render(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={recoveryClient}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Storage recovery required" })).toBeVisible();

    const disconnectedClient = client();
    disconnectedClient.bootstrap.mockRejectedValueOnce({
      category: "unavailable",
      message: "Shell unavailable.",
    });
    rerender(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={disconnectedClient}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Octant is disconnected" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Shell unavailable.");
    expect(screen.getByRole("button", { name: "Retry connection" })).toBeVisible();
  });

  it("opens utilities in the right dock and restores each active thread's selection", async () => {
    const user = userEvent.setup();
    const initial = codeShellBootstrap();
    const firstPane = initial.workspace.layouts.code;
    if (firstPane.kind !== "pane") throw new Error("Expected the Code thread pane.");
    const secondPaneId = "00000000-0000-4000-8000-000000000912" as never;
    const secondThreadId = "30000000-0000-4000-8000-000000000913" as never;
    const split = applyWorkspaceOperation(initial.workspace, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: firstPane.paneId,
      surface: {
        kind: "code-overview",
        id: "00000000-0000-4000-8000-000000000914" as never,
        threadId: secondThreadId,
        mode: "code",
        title: "Second thread",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000915" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000916" as never,
      newPaneId: secondPaneId,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });
    const workspace = applyWorkspaceOperation(split, {
      kind: "open-surface",
      mode: "code",
      paneId: firstPane.paneId,
      surface: firstPane.surface,
    });
    const workspaceWithContext = {
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: {
          ...workspace.contextByMode.code,
          projectId,
          boundRoot: "/Users/example/Dev/Repos/octant",
        },
      },
    } as typeof workspace;
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({
          ...initial,
          workspace: workspaceWithContext,
          workspaceVersion: workspaceWithContext.version,
        })}
      />,
    );
    await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    const second = screen.getByRole("region", { name: "Workspace pane: Second thread" });

    await showRightUtilityDock(user);
    let dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openQuickDockTool(user, dock, "Browser");
    expect(toolTab("Browser")).toHaveAttribute("aria-selected", "true");

    expect(
      screen.getByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toHaveAttribute("data-active", "true");
    fireEvent.pointerDown(second);
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Workspace pane: Second thread" })).toBeVisible(),
    );
    expect(second).toHaveAttribute("aria-current", "true");
    expect(
      screen.getByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).not.toHaveAttribute("aria-current");
    // The second thread's side panel holds its own tabs, not the first's.
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull());
    await openQuickDockTool(user, dock, "Terminal");
    dock = await screen.findByRole("complementary", { name: "Side panel" });
    expect(toolTab("Terminal")).toHaveAttribute("aria-selected", "true");

    fireEvent.pointerDown(
      screen.getByRole("region", { name: "Workspace pane: Controller foundation" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Workspace pane: Controller foundation" }),
      ).toBeVisible(),
    );
    await waitFor(() => expect(toolTab("Browser")).toHaveAttribute("aria-selected", "true"));
    expect(screen.queryByRole("tab", { name: "Terminal" })).toBeNull();
    expect(
      screen.getByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: "Workspace pane: Second thread" })).toBeVisible();
  });

  it("opens a selected pull request in the reading pane beside the list, not in the dock", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    vi.mocked(codeApi.queryProjectPullRequests).mockResolvedValue(
      decodeCodeProjectPullRequestView({
        version: 1,
        query: { version: 1 },
        projects: [
          {
            kind: "connected",
            projectId,
            projectName: "Octant",
            repositoryOwner: "octant",
            repositoryName: "octant",
          },
        ],
        rows: [
          {
            projectId,
            projectName: "Octant",
            repositoryOwner: "octant",
            repositoryName: "octant",
            number: 12,
            title: "Inspect selected pull request",
            draft: false,
            state: "open",
            mergeability: "mergeable",
            author: "octocat",
            baseBranch: "main",
            headBranch: "feature/preview",
            updatedAt: "2026-09-08T00:00:00.000Z",
            checks: "passing",
            review: "pending",
            linkedThreads: [],
          },
        ],
        repositoriesTruncated: false,
        pullRequestsTruncated: false,
        freshness: { status: "empty" },
        generatedAt: "2026-09-08T00:00:00.000Z",
      }),
    );
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await user.click(
      within(screen.getByRole("complementary", { name: "Octant sidebar" })).getByRole("button", {
        name: "Pull requests",
      }),
    );
    await user.click(await screen.findByRole("button", { name: /Inspect selected pull request/ }));
    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
    expect(screen.getByRole("region", { name: "Pull requests" })).toBeVisible();
    await waitFor(() =>
      expect(codeApi.refreshProjectPullRequestDetail).toHaveBeenCalledWith({
        projectId,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 12,
      }),
    );
    await user.click(screen.getByRole("button", { name: "More destinations" }));
    expect(screen.queryByRole("menuitem", { name: "Image generator" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("menuitem", { name: "Artifacts" }));
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "New" }));
    await user.click(await screen.findByRole("menuitem", { name: "Image" }));
    expect(await screen.findByRole("region", { name: "Image generator" })).toBeVisible();
    // The generator is no place of its own; More, which holds Artifacts,
    // keeps the mark while it shows.
    expect(screen.getByRole("button", { name: "More destinations" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await user.click(screen.getByRole("button", { name: "Account menu, Set your name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));
    expect(await screen.findByRole("region", { name: "Archive" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Image generator" })).not.toBeInTheDocument();
  });

  it("offers a custom image source from Settings in the Image generator", async () => {
    const user = userEvent.setup();
    const shell = codeShellBootstrap();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({
          ...shell,
          settings: {
            ...shell.settings,
            imageGeneration: {
              customSources: [
                {
                  providerInstanceId: decodeProviderInstanceId(
                    "90000000-0000-4000-8000-000000000001",
                  ),
                  modelId: decodeProviderModelId("recraftv3"),
                  label: "Recraft",
                },
              ],
            },
          },
        })}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await user.click(screen.getByRole("button", { name: "More destinations" }));
    expect(screen.queryByRole("menuitem", { name: "Image generator" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("menuitem", { name: "Artifacts" }));
    await user.click(await screen.findByRole("button", { name: "New" }));
    await user.click(await screen.findByRole("menuitem", { name: "Image" }));

    const generator = await screen.findByRole("region", { name: "Image generator" });
    expect(await within(generator).findByRole("button", { name: "Create image" })).toBeEnabled();
    expect(within(generator).queryByText(/No image profile yet/)).not.toBeInTheDocument();
  });

  it("starts a thread from New and asks the host for the blank document beside it", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    const create = vi.fn(
      async (_request: CanvasCreateRequest): Promise<CanvasCreateResult> => ({
        kind: "denied",
        denialCode: "mode-mismatch",
        message: "This test stops before the Canvas opens.",
      }),
    );
    const canvasApi: CanvasClient = {
      ...createLazyCanvasClient({
        baseUrl: "http://127.0.0.1:13773",
        fetch: globalThis.fetch,
        windowCapability: projectWindowCapability,
      }),
      create,
    };
    render(
      <App
        canvasClient={canvasApi}
        chatClient={chatApi}
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await user.click(screen.getByRole("button", { name: "More destinations" }));
    await user.click(await screen.findByRole("menuitem", { name: "Artifacts" }));
    await user.click(await screen.findByRole("button", { name: "New" }));
    await user.click(await screen.findByRole("menuitem", { name: "Document" }));

    // The thread comes first, so the blank document carries the thread it
    // was made in; the thread is named for what it starts.
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(chatApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "create-chat-thread", title: "New document" }),
    );
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      kind: "canvas-create",
      intent: "template",
      templateId: "quick-start-document",
      title: "Untitled document",
      mode: "chat",
      originThreadId: createdChatThreadId,
    });
  });

  it("lists the active Project's pull requests in the dock and opens a row in the same dock", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    vi.mocked(codeApi.queryProjectPullRequests).mockResolvedValue(
      decodeCodeProjectPullRequestView({
        version: 1,
        query: { version: 1 },
        projects: [
          {
            kind: "connected",
            projectId,
            projectName: "Octant",
            repositoryOwner: "octant",
            repositoryName: "octant",
          },
        ],
        rows: [
          {
            projectId,
            projectName: "Octant",
            repositoryOwner: "octant",
            repositoryName: "octant",
            number: 12,
            title: "Inspect dock pull request",
            draft: false,
            state: "open",
            mergeability: "mergeable",
            author: "octocat",
            baseBranch: "development",
            headBranch: "feature/dock-list",
            updatedAt: "2026-09-08T00:00:00.000Z",
            checks: "passing",
            review: "approved",
            linkedThreads: [],
          },
        ],
        repositoriesTruncated: false,
        pullRequestsTruncated: false,
        freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-09-08T00:00:00.000Z" },
        generatedAt: "2026-09-08T00:00:00.000Z",
      }),
    );
    vi.mocked(codeApi.refreshProjectPullRequestDetail).mockResolvedValue(
      decodeCodeProjectPullRequestDetailView({
        version: 1,
        query: {
          projectId,
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 12,
        },
        detail: {
          state: "observed",
          freshness: "fresh",
          ambiguous: false,
          staleSections: [],
          number: 12,
          url: "https://github.com/octant/octant/pull/12",
          title: "Inspect dock pull request",
          pullRequestState: "open",
          baseRepository: "octant/octant",
          baseBranch: "development",
          headRepository: "octant/octant",
          headBranch: "feature/dock-list",
          headSha: "9".repeat(40),
          author: "octocat",
          mergeability: "mergeable",
          matchesDeliveryBranch: false,
          description: "Lists the Project's pull requests in the dock.",
          diff: "",
          diffTruncated: false,
          commits: [],
          files: [],
          checks: [],
          reviews: [],
          comments: [],
        },
        freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-09-08T00:00:00.000Z" },
        linkedThreads: [],
        generatedAt: "2026-09-08T00:00:00.000Z",
      }),
    );
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });

    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openFromPanelAdd(user, "Pull requests");
    expect(await within(dock).findByText("Inspect dock pull request")).toBeVisible();

    await user.click(within(dock).getByRole("button", { name: /Inspect dock pull request/ }));
    await waitFor(() =>
      expect(codeApi.refreshProjectPullRequestDetail).toHaveBeenCalledWith({
        projectId,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 12,
      }),
    );
    // The row opens its own pull-request tab in this dock, and the list keeps
    // its tab so the reader can pick another request without taking over Review.
    expect(toolTab("#12")).toHaveAttribute("aria-selected", "true");
    const more = await openAddToolMenu(user, dock);
    expect(within(more).getByRole("menuitem", { name: /^Pull requests/ })).toHaveAttribute(
      "aria-description",
      "Open",
    );
    await user.keyboard("{Escape}");
    expect(await within(dock).findByRole("region", { name: "Pull request review" })).toBeVisible();
  });

  it("opens a pull request named on a Code pane tab in the dock", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const runtime = {
      threadId: codeThreadId,
      executing: false,
      pullRequestSummaries: {
        items: [
          decodeThreadBoardPullRequestSummary({
            identity: {
              projectId,
              repositoryOwner: "octant",
              repositoryName: "octant",
              number: 12,
            },
            title: "Named on the pane tab",
            state: "open",
            checks: "failing",
            review: "pending",
            mergeability: "mergeable",
            freshness: "fresh",
            readyToMerge: false,
          }),
        ],
        hiddenCount: 0,
      },
    };
    const bootstrap = await codeApi.bootstrap();
    vi.mocked(codeApi.bootstrap).mockResolvedValue({ ...bootstrap, runtime: [runtime] });
    // The read effect asks the host for navigation as soon as a thread is in
    // front; that response owns the runtime sidecar, so the summary has to
    // arrive there too rather than only in the bootstrap.
    const navigation = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({ ...navigation, runtime: [runtime] });
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });

    await user.click(await screen.findByRole("button", { name: "Pull request #12 · Open" }));

    await screen.findByRole("complementary", { name: "Side panel" });
    expect(toolTab("#12")).toHaveAttribute("aria-selected", "true");
    await waitFor(() =>
      expect(codeApi.refreshProjectPullRequestDetail).toHaveBeenCalledWith({
        projectId,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 12,
      }),
    );
  });

  it("opens a pull request in the side panel from Environment, from the header's chip and from the hover card", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const pr12 = decodeThreadBoardPullRequestSummary({
      identity: {
        projectId,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 12,
      },
      title: "Named on the pane tab",
      state: "open",
      checks: "passing",
      review: "approved",
      mergeability: "mergeable",
      freshness: "fresh",
      readyToMerge: true,
    });
    const pr13 = decodeThreadBoardPullRequestSummary({
      identity: {
        projectId,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 13,
      },
      title: "Second thread pull request",
      state: "draft",
      checks: "pending",
      review: "none",
      mergeability: "mergeable",
      freshness: "fresh",
      readyToMerge: false,
    });
    const runtime = {
      threadId: codeThreadId,
      executing: false,
      pullRequestSummaries: {
        items: [pr12, pr13],
        hiddenCount: 0,
      },
    };
    const bootstrap = await codeApi.bootstrap();
    vi.mocked(codeApi.bootstrap).mockResolvedValue({ ...bootstrap, runtime: [runtime] });
    const navigation = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({ ...navigation, runtime: [runtime] });
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });

    // 1. From the thread header chip -> opens #12 as its own side-panel tab.
    await user.click(await screen.findByRole("button", { name: "Pull request #12 · Open" }));
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    expect(toolTab("#12")).toHaveAttribute("aria-selected", "true");

    // 2. From Environment -> opens #13 as a second side-panel tab beside #12.
    await user.click(screen.getByRole("button", { name: "Environment" }));
    const environment = await screen.findByRole("region", { name: "Environment" });
    const envPr13 = await within(environment).findByRole("button", {
      name: /Pull request 13, Second thread pull request/,
    });
    await user.click(envPr13);
    await waitFor(() => expect(toolTab("#13")).toHaveAttribute("aria-selected", "true"));
    expect(within(dock).getByRole("tab", { name: "#12" })).toBeVisible();

    // 3. From the sidebar hover card -> focuses #12's existing side-panel tab.
    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const card = await screen.findByRole("group", { name: "Thread details" });
    await user.click(within(card).getByRole("button", { name: /Open pull request #12:/ }));
    await waitFor(() => expect(toolTab("#12")).toHaveAttribute("aria-selected", "true"));
  });

  it("hands the pane to the Board and gives the dock back afterwards, toggle included", async () => {
    const user = userEvent.setup();
    const initial = codeShellBootstrap();
    const workspaceWithContext = {
      ...initial.workspace,
      contextByMode: {
        ...initial.workspace.contextByMode,
        code: {
          ...initial.workspace.contextByMode.code,
          projectId,
          boundRoot: "/Users/example/Dev/Repos/octant",
        },
      },
    } as typeof initial.workspace;
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({
          ...initial,
          workspace: workspaceWithContext,
          workspaceVersion: workspaceWithContext.version,
        })}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await showRightUtilityDock(user);
    await screen.findByRole("complementary", { name: "Side panel" });

    // The Board is a page about many threads; while it is up the dock steps
    // aside and the page has the pane.
    await openMoreDestination(user, "Board");
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Side panel" })).not.toBeInTheDocument(),
    );

    // Leaving the Board shows the dock again, as it was, rather than finding it
    // closed: it was only stepped aside.
    await user.click(await screen.findByRole("button", { name: "Back" }));
    expect(await screen.findByRole("complementary", { name: "Side panel" })).toBeVisible();
  });

  it("hands the pane to the Board and gives the bottom panel back afterwards", async () => {
    window.localStorage.clear();
    seedBottomPanelTerminal();
    const user = userEvent.setup();
    const initial = codeShellBootstrap();
    const workspaceWithContext = {
      ...initial.workspace,
      contextByMode: {
        ...initial.workspace.contextByMode,
        code: {
          ...initial.workspace.contextByMode.code,
          projectId,
          boundRoot: "/Users/example/Dev/Repos/octant",
        },
      },
    } as typeof initial.workspace;
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({
          ...initial,
          workspace: workspaceWithContext,
          workspaceVersion: workspaceWithContext.version,
        })}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await screen.findByRole("region", { name: "Bottom panel" });

    // The Board is a page about many threads and shows none of them, so the
    // panel steps aside the way the dock does instead of keeping a quarter of
    // the viewport for one thread's terminal.
    await openMoreDestination(user, "Board");
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Bottom panel" })).not.toBeInTheDocument(),
    );

    // Leaving the Board shows the panel again, with the tab it had, rather than
    // finding it closed: it was only stepped aside.
    await user.click(await screen.findByRole("button", { name: "Back" }));
    const restored = await screen.findByRole("region", { name: "Bottom panel" });
    expect(within(restored).getByRole("tab", { name: "Terminal" })).toBeVisible();
  });

  it("starts a restored dock terminal only after an explicit add gesture", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const codeApi = codes();
    vi.mocked(codeApi.executeOperation).mockImplementation(async (command) => ({
      kind: "operation-failed",
      operationId: command.operationId,
      failure: { category: "unavailable", message: "Terminal is unavailable." },
    }));
    writeUtilityDockPresentation(globalThis, String(windowId), {
      open: true,
      threads: new Map([
        [
          threadUtilityDockKey("code", String(codeThreadId)),
          {
            tabs: [{ id: "terminal", surface: "terminal" }],
            active: "terminal",
          },
        ],
      ]),
    });
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    expect(await within(dock).findByRole("button", { name: "Start terminal" })).toBeVisible();
    expect(
      vi
        .mocked(codeApi.executeOperation)
        .mock.calls.some(([command]) => command.kind === "start-terminal"),
    ).toBe(false);
    await openFromPanelAdd(user, "Terminal");
    await waitFor(() =>
      expect(
        vi
          .mocked(codeApi.executeOperation)
          .mock.calls.filter(([command]) => command.kind === "start-terminal"),
      ).toHaveLength(1),
    );
  });

  it("draws the side panel beside Environment's card only in the thread whose toggle asked for it", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const codeApi = codes();
    const initial = codeShellBootstrap();
    const layout = initial.workspace.layouts.code;
    if (layout.kind !== "pane") throw new Error("Expected Code pane");
    const otherId = decodeCodeThreadId("00000000-0000-4000-8000-000000000817");
    const original = await codeApi.thread(codeThreadId);
    const other = { ...original.thread, id: otherId, title: "Another Code thread" };
    vi.mocked(codeApi.thread).mockImplementation(async (id) => ({
      ...original,
      thread: String(id) === String(otherId) ? other : original.thread,
    }));
    const workspace = applyWorkspaceOperation(
      initial.workspace,
      decodeWorkspaceOperation({
        kind: "split-pane",
        mode: "code",
        targetPaneId: layout.paneId,
        surface: {
          kind: "code-overview",
          mode: "code",
          id: "00000000-0000-4000-8000-000000000818",
          threadId: otherId,
          title: other.title,
        },
        splitNodeId: "00000000-0000-4000-8000-000000000819",
        newPaneNodeId: "00000000-0000-4000-8000-000000000820",
        newPaneId: "00000000-0000-4000-8000-000000000821",
        orientation: "horizontal",
        placement: "after",
        ratio: 0.5,
      }),
    );
    // Each thread has only Environment's card open.
    writeUtilityDockPresentation(globalThis, String(windowId), {
      open: true,
      threads: new Map(
        [codeThreadId, otherId].map((id) => [
          threadUtilityDockKey("code", String(id)),
          { tabs: [{ id: "environment", surface: "environment" }], active: "environment" },
        ]),
      ),
    });
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({ ...initial, workspace, workspaceVersion: workspace.version })}
      />,
    );
    const first = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    const second = screen.getByRole("region", { name: "Workspace pane: Another Code thread" });
    await user.click(first);
    await findHeaderTools();
    await user.click(paneHeaderButton("Show side panel"));
    await waitFor(() => expect(paneHeaderButton("Hide side panel")).toBeInTheDocument());
    expect(screen.getByRole("tablist", { name: "Side panel" })).toBeInTheDocument();

    // The other thread asked for nothing: its card stands alone, and its
    // toggle offers to show the panel.
    await user.click(second);
    await waitFor(() =>
      expect(document.querySelector('.workspace-pane[data-active="true"]')).toBe(second),
    );
    await waitFor(() => expect(paneHeaderButton("Show side panel")).toBeInTheDocument());
    expect(screen.queryByRole("tablist", { name: "Side panel" })).toBeNull();

    // Back in the thread that asked, the panel it asked for is there again.
    await user.click(first);
    await waitFor(() => expect(paneHeaderButton("Hide side panel")).toBeInTheDocument());
    expect(screen.getByRole("tablist", { name: "Side panel" })).toBeInTheDocument();
  });

  it("retains terminal selection across thread switches without activating another thread", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const codeApi = codes();
    const initial = codeShellBootstrap();
    const layout = initial.workspace.layouts.code;
    if (layout.kind !== "pane") throw new Error("Expected Code pane");
    const otherId = decodeCodeThreadId("00000000-0000-4000-8000-000000000807");
    const original = await codeApi.thread(codeThreadId);
    const other = { ...original.thread, id: otherId, title: "Another Code thread" };
    vi.mocked(codeApi.thread).mockImplementation(async (id) => ({
      ...original,
      thread: String(id) === String(otherId) ? other : original.thread,
    }));
    const workspace = applyWorkspaceOperation(
      initial.workspace,
      decodeWorkspaceOperation({
        kind: "split-pane",
        mode: "code",
        targetPaneId: layout.paneId,
        surface: {
          kind: "code-overview",
          mode: "code",
          id: "00000000-0000-4000-8000-000000000808",
          threadId: otherId,
          title: other.title,
        },
        splitNodeId: "00000000-0000-4000-8000-000000000809",
        newPaneNodeId: "00000000-0000-4000-8000-000000000810",
        newPaneId: "00000000-0000-4000-8000-000000000811",
        orientation: "horizontal",
        placement: "after",
        ratio: 0.5,
      }),
    );
    writeUtilityDockPresentation(globalThis, String(windowId), {
      open: true,
      threads: new Map(
        [codeThreadId, otherId].map((id) => [
          threadUtilityDockKey("code", String(id)),
          { tabs: [{ id: "terminal", surface: "terminal" }], active: "terminal" },
        ]),
      ),
    });
    const pendingAttach = deferred<void>();
    let holdAttach = true;
    vi.mocked(codeApi.executeOperation).mockImplementation(async (command) => {
      if (
        command.kind === "attach-terminal" &&
        String(command.threadId) === String(codeThreadId) &&
        holdAttach
      ) {
        await pendingAttach.promise;
      }
      return {
        kind: "operation-failed",
        operationId: command.operationId,
        failure: { category: "unavailable", message: "Terminal is unavailable." },
      };
    });
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({ ...initial, workspace, workspaceVersion: workspace.version })}
      />,
    );
    const first = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    const second = screen.getByRole("region", { name: "Workspace pane: Another Code thread" });
    await user.click(first);
    await screen.findByRole("complementary", { name: "Side panel" });
    // The explicit gesture is opening a terminal from the side panel's +: the
    // restored tab is closed, and the + opens a fresh one.
    await reopenTool(user, "Terminal");
    await user.click(second);
    // Closing the thread's last tool took the dock away; it is back with the
    // terminal, so the page is asked rather than the element held from before.
    expect(await screen.findByRole("button", { name: "Start terminal" })).toBeVisible();
    const starts = () =>
      vi.mocked(codeApi.executeOperation).mock.calls.filter(([c]) => c.kind === "start-terminal");
    expect(starts()).toHaveLength(0);
    holdAttach = false;
    await act(async () => pendingAttach.resolve());
    await user.click(first);
    await waitFor(() => expect(starts()).toHaveLength(1));
    expect(starts()[0]?.[0].threadId).toBe(codeThreadId);
  });

  it("does not close another thread's dock tab when its Files prompt outlives a thread switch", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const codeApi = codes();
    const initial = codeShellBootstrap();
    const layout = initial.workspace.layouts.code;
    if (layout.kind !== "pane") throw new Error("Expected Code pane");
    const otherId = decodeCodeThreadId("00000000-0000-4000-8000-000000000807");
    const original = await codeApi.thread(codeThreadId);
    const other = { ...original.thread, id: otherId, title: "Another Code thread" };
    vi.mocked(codeApi.thread).mockImplementation(async (id) => ({
      ...original,
      thread: String(id) === String(otherId) ? other : original.thread,
    }));
    const workspace = applyWorkspaceOperation(
      initial.workspace,
      decodeWorkspaceOperation({
        kind: "split-pane",
        mode: "code",
        targetPaneId: layout.paneId,
        surface: {
          kind: "code-overview",
          mode: "code",
          id: "00000000-0000-4000-8000-000000000808",
          threadId: otherId,
          title: other.title,
        },
        splitNodeId: "00000000-0000-4000-8000-000000000809",
        newPaneNodeId: "00000000-0000-4000-8000-000000000810",
        newPaneId: "00000000-0000-4000-8000-000000000811",
        orientation: "horizontal",
        placement: "after",
        ratio: 0.5,
      }),
    );
    writeUtilityDockPresentation(globalThis, String(windowId), {
      open: true,
      threads: new Map(
        [codeThreadId, otherId].map((id) => [
          threadUtilityDockKey("code", String(id)),
          { tabs: [{ id: "files", surface: "files" }], active: "files" },
        ]),
      ),
    });
    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({ ...initial, workspace, workspaceVersion: workspace.version })}
      />,
    );
    const first = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    screen.getByRole("region", { name: "Workspace pane: Another Code thread" });
    await user.click(first);
    await screen.findByRole("complementary", { name: "Side panel" });

    let dirty = true;
    let settleSave!: () => void;
    const release = registerFilesCloseEntry({
      scope: filesCloseScope(undefined, String(codeThreadId)),
      key: "own-doc",
      name: "draft.ts",
      isDirty: () => dirty,
      save: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            settleSave = () => {
              dirty = false;
              resolve(true);
            };
          }),
      ),
      discard: vi.fn(),
    });
    try {
      await user.click(within(panelTabs()).getByRole("button", { name: "Close Files" }));
      await vi.waitFor(() => expect(filesClosePromptSnapshot()?.name).toBe("draft.ts"));
      // The answer leaves the save in flight and dismisses the dialog, so the
      // person is free to focus the other thread's pane before it settles.
      await act(async () => {
        filesClosePromptSnapshot()?.answer("save");
      });
      await user.click(screen.getByRole("region", { name: "Workspace pane: Another Code thread" }));
      await act(async () => {
        settleSave();
      });
      // The consent belonged to the first thread's dock: the second thread's
      // Files tab was never asked about and stays open.
      const dock = await screen.findByRole("complementary", { name: "Side panel" });
      // The tile and its inner file tree both expose the "Files" region name.
      expect(within(dock).getAllByRole("region", { name: "Files" }).length).toBeGreaterThan(0);
    } finally {
      dirty = false;
      release();
    }
  });

  it("restores a thread's dock tools after the window reloads", async () => {
    writeUtilityDockPresentation(globalThis, String(windowId), {
      open: true,
      threads: new Map([
        [
          threadUtilityDockKey("code", String(codeThreadId)),
          {
            tabs: [
              { id: "terminal", surface: "terminal" },
              { id: "browser", surface: "browser" },
            ],
            active: "browser",
          },
        ],
      ]),
    });
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await screen.findByRole("complementary", { name: "Side panel" });
    expect(
      within(panelTabs())
        .getAllByRole("tab")
        .map(
          (tab) => `${tab.textContent}${tab.getAttribute("aria-selected") === "true" ? "*" : ""}`,
        ),
    ).toEqual(["Terminal", "Browser*"]);
  });

  it("reuses the unstarted Browser page from Add tool", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openQuickDockTool(user, dock, "Browser");
    await openFromPanelAdd(user, "Browser");

    expect(within(panelTabs()).getAllByRole("tab", { name: "Browser" })).toHaveLength(1);
    expect(screen.queryByRole("tablist", { name: "Browser pages" })).toBeNull();
    expect(toolTab("Browser")).toHaveAttribute("aria-selected", "true");
  });

  it("hides the side panel from the thread's header and shows it on the next press", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    // A wide window shows the side panel from the start, its + ready.
    const toggle = await waitFor(() => paneHeaderButton("Hide side panel"));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls", "right-utility-dock");
    expect(screen.getByRole("complementary", { name: "Side panel" })).toBeVisible();

    await user.click(toggle);
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull(),
    );
    const reopenToggle = paneHeaderButton("Show side panel");
    expect(reopenToggle).toHaveAccessibleName("Show side panel");
    expect(reopenToggle).toHaveAttribute("aria-expanded", "false");
    expect(reopenToggle).toHaveFocus();

    await user.click(reopenToggle);
    expect(await screen.findByRole("complementary", { name: "Side panel" })).toBeVisible();
    const expandedToggle = paneHeaderButton("Hide side panel");
    expect(expandedToggle).toHaveAccessibleName("Hide side panel");
    // The press unmounted the header's toggle; focus follows it to the bar.
    await waitFor(() => expect(expandedToggle).toHaveFocus());
    expect(screen.getByRole("button", { name: "Add tool" })).toBeVisible();
  });

  it("maximizes the side panel over the thread and restores it from the same button, from Hide side panel, and when the last tool closes", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    const layer = () => document.querySelector<HTMLElement>(".workspace-layer");
    const thread = () => document.querySelector<HTMLElement>(".primary-workspace-layer");
    // Nothing is open to maximize yet.
    await screen.findByRole("complementary", { name: "Side panel" });
    expect(screen.queryByRole("button", { name: "Maximize panel" })).toBeNull();

    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openQuickDockTool(user, dock, "Browser");
    await user.click(await screen.findByRole("button", { name: "Maximize panel" }));
    expect(layer()).toHaveAttribute("data-side-panel-maximized", "true");
    expect(thread()).toHaveAttribute("inert");
    const restore = screen.getByRole("button", { name: "Restore panel" });
    expect(restore).toHaveAttribute("aria-pressed", "true");

    await user.click(restore);
    expect(layer()).not.toHaveAttribute("data-side-panel-maximized");
    expect(thread()).not.toHaveAttribute("inert");

    // Hiding the panel ends it: shown again, the panel is beside the thread.
    await user.click(screen.getByRole("button", { name: "Maximize panel" }));
    await user.click(paneHeaderButton("Hide side panel"));
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull(),
    );
    expect(layer()).not.toHaveAttribute("data-side-panel-maximized");
    await user.click(paneHeaderButton("Show side panel"));
    expect(await screen.findByRole("button", { name: "Maximize panel" })).toBeVisible();
    expect(thread()).not.toHaveAttribute("inert");

    // Closing the last tool ends it too.
    await user.click(screen.getByRole("button", { name: "Maximize panel" }));
    await user.click(within(panelTabs()).getByRole("button", { name: "Close Browser" }));
    await waitFor(() => expect(thread()).not.toHaveAttribute("inert"));
    expect(screen.queryByRole("button", { name: "Restore panel" })).toBeNull();
  });

  it("minimizes an open Browser tab into the live picture-in-picture card and restores it to the side panel", async () => {
    window.localStorage.clear();
    resetBrowserCardActivityForTests();
    const user = userEvent.setup();
    const stop = vi.fn();
    const browserSnapshot = liveBrowserSnapshot("30000000-0000-4000-8000-000000000099");
    const browserClient = {
      inspectThread: vi.fn(async () => browserSnapshot),
      listApprovals: vi.fn(async () => []),
      listCaptures: vi.fn(async () => ({ captures: [], recording: null })),
      stop,
    };
    try {
      render(
        <App
          browserAutomationClient={browserClient as never}
          codeClient={codes()}
          contextClient={contextClient()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(codeShellBootstrap())}
        />,
      );

      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
      const dock = await screen.findByRole("complementary", { name: "Side panel" });
      await openQuickDockTool(user, dock, "Browser");
      await waitFor(() =>
        expect(within(panelTabs()).getByRole("tab", { name: "Browser" })).toHaveAttribute(
          "aria-selected",
          "true",
        ),
      );
      expect(screen.queryByRole("group", { name: "Browser preview" })).toBeNull();

      // Minimize the open Browser tab to PiP: hides panel without stopping the session.
      const browserChip = within(panelTabs())
        .getByRole("tab", { name: "Browser" })
        .closest(".side-panel-tab");
      if (browserChip === null) throw new Error("Missing Browser tab chip.");
      fireEvent.contextMenu(browserChip);
      await user.click(
        await screen.findByRole("menuitem", { name: "Minimize to picture-in-picture" }),
      );

      await waitFor(() =>
        expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull(),
      );
      expect(stop).not.toHaveBeenCalled();

      const pip = await screen.findByRole("group", { name: "Browser preview" });
      expect(pip).toBeVisible();
      expect(within(pip).getByText("Live dashboard")).toBeVisible();
      expect(pip.querySelector("img")).toHaveAttribute("src", "data:image/jpeg;base64,AQID");

      // Reopen in side panel from the PiP card.
      await user.click(within(pip).getByRole("button", { name: "Open in side panel" }));
      await waitFor(() =>
        expect(screen.queryByRole("group", { name: "Browser preview" })).toBeNull(),
      );
      expect(await screen.findByRole("complementary", { name: "Side panel" })).toBeVisible();
      expect(within(panelTabs()).getByRole("tab", { name: "Browser" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    } finally {
      resetBrowserCardActivityForTests();
    }
  });

  it("brings a dismissed Browser card back when the side panel that shows the Browser is hidden again", async () => {
    window.localStorage.clear();
    resetBrowserCardActivityForTests();
    const user = userEvent.setup();
    const browserClient = {
      inspectThread: vi.fn(async () => liveBrowserSnapshot("30000000-0000-4000-8000-000000000098")),
      listApprovals: vi.fn(async () => []),
      listCaptures: vi.fn(async () => ({ captures: [], recording: null })),
    };
    try {
      render(
        <App
          browserAutomationClient={browserClient as never}
          codeClient={codes()}
          contextClient={contextClient()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(codeShellBootstrap())}
        />,
      );

      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
      const dock = await screen.findByRole("complementary", { name: "Side panel" });
      await openQuickDockTool(user, dock, "Browser");
      await waitFor(() => expect(toolTab("Browser")).toHaveAttribute("aria-selected", "true"));

      // Hidden, the panel leaves the page to its card, and the person dismisses it.
      await user.click(paneHeaderButton("Hide side panel"));
      const card = await screen.findByRole("group", { name: "Browser preview" });
      await user.click(within(card).getByRole("button", { name: "Dismiss Browser preview" }));
      expect(screen.queryByRole("group", { name: "Browser preview" })).toBeNull();

      // Shown and hidden again, the panel minimizes the Browser afresh.
      await user.click(paneHeaderButton("Show side panel"));
      await waitFor(() => expect(toolTab("Browser")).toHaveAttribute("aria-selected", "true"));
      expect(screen.queryByRole("group", { name: "Browser preview" })).toBeNull();
      await user.click(paneHeaderButton("Hide side panel"));
      expect(await screen.findByRole("group", { name: "Browser preview" })).toBeVisible();
    } finally {
      resetBrowserCardActivityForTests();
    }
  });

  it("restores the thread beside a maximized side panel when another thread is chosen", async () => {
    const user = userEvent.setup();
    const initial = codeShellBootstrap();
    const firstPane = initial.workspace.layouts.code;
    if (firstPane.kind !== "pane") throw new Error("Expected the Code thread pane.");
    const secondPaneId = "00000000-0000-4000-8000-000000000912" as never;
    const secondThreadId = "30000000-0000-4000-8000-000000000913" as never;
    const split = applyWorkspaceOperation(initial.workspace, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: firstPane.paneId,
      surface: {
        kind: "code-overview",
        id: "00000000-0000-4000-8000-000000000914" as never,
        threadId: secondThreadId,
        mode: "code",
        title: "Second thread",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000915" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000916" as never,
      newPaneId: secondPaneId,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });
    const workspace = applyWorkspaceOperation(split, {
      kind: "open-surface",
      mode: "code",
      paneId: firstPane.paneId,
      surface: firstPane.surface,
    });
    const workspaceWithContext = {
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: {
          ...workspace.contextByMode.code,
          projectId,
          boundRoot: "/Users/example/Dev/Repos/octant",
        },
      },
    } as typeof workspace;
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({
          ...initial,
          workspace: workspaceWithContext,
          workspaceVersion: workspaceWithContext.version,
        })}
      />,
    );
    await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    const second = screen.getByRole("region", { name: "Workspace pane: Second thread" });
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openQuickDockTool(user, dock, "Browser");
    await user.click(await screen.findByRole("button", { name: "Maximize panel" }));
    const thread = () => document.querySelector<HTMLElement>(".primary-workspace-layer");
    expect(thread()).toHaveAttribute("inert");

    fireEvent.pointerDown(second);
    await waitFor(() => expect(thread()).not.toHaveAttribute("inert"));
    expect(screen.queryByRole("button", { name: "Restore panel" })).toBeNull();
  });

  it("restores a maximized side panel when the bottom panel is asked for", async () => {
    window.localStorage.clear();
    seedBottomPanelTerminal();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await screen.findByRole("region", { name: "Bottom panel" });
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openQuickDockTool(user, dock, "Browser");
    await user.click(await screen.findByRole("button", { name: "Maximize panel" }));
    const thread = () => document.querySelector<HTMLElement>(".primary-workspace-layer");
    expect(thread()).toHaveAttribute("inert");

    // The bottom panel is covered, so its button offers to show it, and does.
    await user.click(paneHeaderButton("Show bottom panel"));
    await waitFor(() => expect(thread()).not.toHaveAttribute("inert"));
    expect(screen.getByRole("region", { name: "Bottom panel" })).toBeVisible();
    expect(paneHeaderButton("Hide bottom panel")).toBeVisible();
  });

  it("restores the side panel when a tool moves to the bottom panel", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await openFromPanelAdd(user, "Files");
    await openFromPanelAdd(user, "Review");
    await user.click(await screen.findByRole("button", { name: "Maximize panel" }));
    const thread = () => document.querySelector<HTMLElement>(".primary-workspace-layer");
    expect(thread()).toHaveAttribute("inert");

    await user.pointer({
      target: within(panelTabs()).getByRole("tab", { name: "Files" }),
      keys: "[MouseRight]",
    });
    await user.click(await screen.findByRole("menuitem", { name: "Move to bottom panel" }));
    await waitFor(() => expect(thread()).not.toHaveAttribute("inert"));
    expect(await screen.findByRole("region", { name: "Bottom panel" })).toBeVisible();
  });

  it("hides and shows the bottom panel from the thread's header, keeping focus on the toggle", async () => {
    window.localStorage.clear();
    seedBottomPanelTerminal();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await screen.findByRole("region", { name: "Bottom panel" });
    const toggle = await waitFor(() => paneHeaderButton("Hide bottom panel"));
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    await user.click(toggle);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Bottom panel" })).toBeNull());
    await new Promise((done) => setTimeout(done, 50));
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAccessibleName("Show bottom panel");
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    // Shown again, an empty panel draws a Terminal rather than nothing.
    await user.click(toggle);
    const panel = await screen.findByRole("region", { name: "Bottom panel" });
    expect(within(panel).getByRole("tab", { name: "Terminal" })).toBeVisible();
    expect(toggle).toHaveAccessibleName("Hide bottom panel");
  });

  it("closes Environment from its button's context menu and leaves the side panel as it was", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await openFromPanelAdd(user, "Files");
    await user.click(environmentButton());
    await screen.findByRole("region", { name: "Environment" });
    expect(screen.getByRole("region", { name: "Files" })).toBeVisible();

    // Environment is a card over the thread, never a tab: its menu has
    // nothing to arrange and only closes it, and the panel stays as it is.
    await user.pointer({ target: environmentButton(), keys: "[MouseRight]" });
    const close = await screen.findByRole("menuitem", { name: "Close Environment" });
    expect(screen.queryByRole("menuitem", { name: "Move to bottom panel" })).toBeNull();
    await user.click(close);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Environment" })).toBeNull());
    expect(environmentButton()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
  });

  it("opens each tool as a tab and shows the one in front, with Environment a card apart from them", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    // Every tool opens as a tab, however many there are: none is replaced.
    for (const tool of ["Files", "Browser", "Environment", "Terminal", "Review"]) {
      await openQuickDockTool(user, document.body, tool);
    }

    await screen.findByRole("region", { name: "Review" });
    await waitFor(() =>
      expect(
        within(panelTabs())
          .getAllByRole("tab")
          .map((tab) => tab.textContent),
      ).toEqual(["Files", "Browser", "Terminal", "Review"]),
    );
    // The last one opened is in front, and it is the one shown.
    expect(within(panelTabs()).getByRole("tab", { name: "Review" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    for (const tool of ["Files", "Browser", "Terminal"]) {
      expect(screen.queryByRole("region", { name: tool })).toBeNull();
    }
    await user.click(within(panelTabs()).getByRole("tab", { name: "Files" }));
    expect(await screen.findByRole("region", { name: "Files" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Review" })).toBeNull();
    // Environment is a card over the thread, never a tab, and keeps its
    // content whatever the panel shows.
    const section = screen.getByRole("region", { name: "Environment" });
    expect(section).toBeVisible();
    expect(
      await within(section).findByRole("region", { name: "Environment details" }),
    ).toBeInTheDocument();
  });

  it("hides everything in the side panel with one press and brings the same tabs back", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await showRightUtilityDock(user);
    for (const tool of ["Files", "Terminal", "Review"]) await openFromPanelAdd(user, tool);
    await user.click(within(panelTabs()).getByRole("tab", { name: "Terminal" }));
    const tabs = () =>
      within(panelTabs())
        .getAllByRole("tab")
        .map(
          (tab) => `${tab.textContent}${tab.getAttribute("aria-selected") === "true" ? "*" : ""}`,
        );
    await waitFor(() => expect(tabs()).toEqual(["Files", "Terminal*", "Review"]));

    // One press in the thread's header hides the panel and every tool in it,
    // and closes none of them.
    await user.click(paneHeaderButton("Hide side panel"));
    await waitFor(() => expect(screen.queryByRole("tablist", { name: "Side panel" })).toBeNull());
    expect(screen.queryByRole("region", { name: "Terminal" })).toBeNull();
    expect(paneHeaderButton("Show side panel")).toHaveAttribute("aria-expanded", "false");

    // The same button brings back the same tabs, with the same one in front.
    await user.click(paneHeaderButton("Show side panel"));
    await waitFor(() => expect(tabs()).toEqual(["Files", "Terminal*", "Review"]));
    expect(paneHeaderButton("Hide side panel")).toHaveAttribute("aria-expanded", "true");

    // So does the keyboard, from anywhere in the window.
    await user.keyboard("{Control>}{Shift>}B{/Shift}{/Control}");
    await waitFor(() => expect(screen.queryByRole("tablist", { name: "Side panel" })).toBeNull());
    await user.keyboard("{Control>}{Shift>}B{/Shift}{/Control}");
    await waitFor(() => expect(tabs()).toEqual(["Files", "Terminal*", "Review"]));
  });

  it.each(["a plain folder", "hidden developer tools"])(
    "omits Review from the bottom panel launcher with %s",
    async (context) => {
      window.localStorage.clear();
      seedBottomPanelTerminal();
      const user = userEvent.setup();
      const api = codes();
      if (context === "a plain folder") {
        const view = await api.thread(codeThreadId);
        const bootstrap = await api.bootstrap();
        const checkout = decodeCodeCheckoutIdentity({
          ...view.checkout,
          kind: "plain-folder",
          head: { kind: "none" },
        });
        vi.mocked(api.thread).mockResolvedValue({ ...view, checkout });
        vi.mocked(api.bootstrap).mockResolvedValue({ ...bootstrap, checkouts: [checkout] });
      } else {
        await setProjectDeveloperControls(projectId, false);
      }
      render(
        <App
          codeClient={api}
          contextClient={contextClient()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(codeShellBootstrap())}
        />,
      );
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
      const panel = await screen.findByRole("region", { name: "Bottom panel" });
      await user.click(within(panel).getByRole("button", { name: "Add tool" }));
      const menu = within(await screen.findByRole("menu", { name: "Add tool" }));
      expect(menu.getByRole("menuitem", { name: "Files" })).toBeVisible();
      expect(menu.queryByRole("menuitem", { name: "Review" })).toBeNull();
    },
  );

  it("shows the thread Terminal in a remembered bottom panel and still offers another", async () => {
    window.localStorage.clear();
    seedBottomPanelTerminal();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    const panel = await screen.findByRole("region", { name: "Bottom panel" });
    expect(within(panel).getByRole("tab", { name: "Terminal" })).toBeVisible();

    // A terminal in the bottom panel does not spend the reader's only terminal:
    // a second one is a second shell, so the side panel's + keeps offering it.
    const add = await openAddToolMenu(user);
    expect(within(add).getByRole("menuitem", { name: /^Terminal/ })).not.toHaveAttribute(
      "aria-disabled",
    );
    await user.keyboard("{Escape}");

    await user.click(within(panel).getByRole("button", { name: "Add tool" }));
    await user.click(
      within(await screen.findByRole("menu", { name: "Add tool" })).getByRole("menuitem", {
        name: "Review",
      }),
    );
    expect(within(panel).getByRole("tab", { name: "Terminal" })).toBeVisible();
    expect(within(panel).getByRole("tab", { name: "Review" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await act(async () => {
      await setProjectDeveloperControls(projectId, false);
    });
    expect(within(panel).getByRole("tab", { name: "Review" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.click(within(panel).getByRole("button", { name: "Hide bottom panel" }));
    expect(screen.queryByRole("region", { name: "Bottom panel" })).not.toBeInTheDocument();
    // Focus lands on the panel's toggle in the thread's header, which brings it back.
    await waitFor(() => expect(paneHeaderButton("Show bottom panel")).toHaveFocus());
  });

  it("shows a message review when Review is behind Terminal in the bottom panel", async () => {
    window.localStorage.clear();
    seedBottomPanelTerminal();
    const user = userEvent.setup();
    const api = codes();
    const { thread } = await api.thread(codeThreadId);
    const prompt = "Update the parser";
    const turn = decodeCodeConversationTurn({
      operationId: "70000000-0000-4000-8000-000000000001",
      sessionId: "80000000-0000-4000-8000-000000000001",
      checkoutId: thread.checkoutId,
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      prompt: {
        contentId: "90000000-0000-4000-8000-000000000001",
        digest: "a".repeat(64),
        byteLength: prompt.length,
      },
      assistant: [],
      status: "completed",
      startedAt: thread.createdAt,
      updatedAt: thread.updatedAt,
    });
    vi.mocked(api.conversation).mockResolvedValue({
      version: 3,
      threadId: codeThreadId,
      turns: [turn],
      nextCursor: 1,
      hasMore: false,
    });
    vi.mocked(api.operationContent).mockResolvedValue(new TextEncoder().encode(prompt));
    render(
      <App
        codeClient={api}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    const panel = await screen.findByRole("region", { name: "Bottom panel" });
    await user.click(within(panel).getByRole("button", { name: "Add tool" }));
    await user.click(await screen.findByRole("menuitem", { name: "Review" }));
    await user.click(within(panel).getByRole("tab", { name: "Terminal" }));
    const review = within(panel).getByRole("tab", { name: "Review" });
    expect(review).toHaveAttribute("aria-selected", "false");

    const message = await screen.findByRole("article", { name: "Your message" });
    await user.click(within(message).getByRole("button", { name: "More actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Review changes since this message" }),
    );
    expect(
      await within(panel).findByRole("region", { name: "Changes since this message" }),
    ).toBeVisible();
    expect(review).toHaveAttribute("aria-selected", "true");
    await user.click(within(panel).getByRole("button", { name: "Full review" }));
    await user.click(within(panel).getByRole("tab", { name: "Terminal" }));
    await user.click(within(panel).getByRole("tab", { name: "Review" }));
    // The regular checkout review reports this fixture's unavailable Git status.
    expect(
      await within(panel).findByRole("heading", { name: "This checkout can't be read" }),
    ).toBeVisible();
    expect(within(panel).queryByRole("region", { name: "Changes since this message" })).toBeNull();
  });

  it("keeps the bottom panel open when a tool opens in the dock beside it", async () => {
    window.localStorage.clear();
    seedBottomPanelTerminal();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    const panel = await screen.findByRole("region", { name: "Bottom panel" });
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });

    await openQuickDockTool(user, dock, "Environment");

    await waitFor(() => expect(environmentButton()).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByRole("region", { name: "Bottom panel" })).toBe(panel);
    expect(within(panel).getByRole("tab", { name: "Terminal" })).toBeVisible();
  });

  it("moves a tool to the bottom panel from its tab's menu and back to the side panel", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await openFromPanelAdd(user, "Files");
    await screen.findByRole("region", { name: "Files" });
    expect(screen.queryByRole("region", { name: "Bottom panel" })).toBeNull();

    await user.pointer({
      target: within(panelTabs()).getByRole("tab", { name: "Files" }),
      keys: "[MouseRight]",
    });
    await user.click(await screen.findByRole("menuitem", { name: "Move to bottom panel" }));
    const panel = await screen.findByRole("region", { name: "Bottom panel" });
    expect(within(panel).getByRole("tab", { name: "Files" })).toBeVisible();
    // One tool stands in one place: its tab left the side panel.
    expect(document.querySelector('[data-side-panel-tab="files"]')).toBeNull();

    // Another tool is shown in the side panel while Files is below.
    await openFromPanelAdd(user, "Review");
    await screen.findByRole("region", { name: "Review" });

    await user.pointer({
      target: within(panel).getByRole("tab", { name: "Files" }),
      keys: "[MouseRight]",
    });
    await user.click(await screen.findByRole("menuitem", { name: "Move to side panel" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Bottom panel" })).toBeNull());
    // It comes back as the tab in front, and Review keeps its tab.
    expect(await screen.findByRole("region", { name: "Files" })).toBeVisible();
    expect(within(panelTabs()).getByRole("tab", { name: "Files" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(panelTabs()).getByRole("tab", { name: "Review" })).toBeVisible();
  });

  it("moves the first Terminal opened from the + to the bottom panel, and the + opens another beside the thread", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await openFromPanelAdd(user, "Terminal");
    await waitFor(() => expect(within(panelTabs()).getAllByRole("tab")).toHaveLength(1));

    await user.pointer({
      target: within(panelTabs()).getByRole("tab", { name: /^Terminal/ }),
      keys: "[MouseRight]",
    });
    await user.click(await screen.findByRole("menuitem", { name: "Move to bottom panel" }));
    const panel = await screen.findByRole("region", { name: "Bottom panel" });
    expect(within(panel).getByRole("tab", { name: "Terminal" })).toBeVisible();
    expect(document.querySelector('[data-side-panel-tab="terminal"]')).toBeNull();

    // The bottom panel holds the thread's own Terminal, so the + opens a new
    // shell, and the panel steps aside with its Terminal kept.
    await openFromPanelAdd(user, "Terminal");
    await waitFor(() =>
      expect(document.querySelectorAll('[data-side-panel-tab="terminal"]')).toHaveLength(1),
    );
    await waitFor(() => expect(screen.queryByRole("region", { name: "Bottom panel" })).toBeNull());
    // Stepped aside, it still holds that Terminal, so the next + opens another
    // new shell rather than the thread's own beside the thread.
    await openFromPanelAdd(user, "Terminal");
    await waitFor(() =>
      expect(document.querySelectorAll('[data-side-panel-tab="terminal"]')).toHaveLength(2),
    );
    expect(panelTabs().querySelector('[data-panel-tab="terminal"]')).toBeNull();
    await user.click(paneHeaderButton("Show bottom panel"));
    const shown = await screen.findByRole("region", { name: "Bottom panel" });
    expect(within(shown).getByRole("tab", { name: "Terminal" })).toBeVisible();
  });

  it("opens the thread's own Terminal beside the thread from the + once the bottom panel that held it is hidden", async () => {
    window.localStorage.clear();
    seedBottomPanelTerminal();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await screen.findByRole("region", { name: "Bottom panel" });
    await findHeaderTools();
    // Hiding is the panel's own Hide: the thread's panel keeps nothing, so the
    // thread's Terminal is held nowhere and the + brings it beside the thread.
    await user.click(paneHeaderButton("Hide bottom panel"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Bottom panel" })).toBeNull());
    await openFromPanelAdd(user, "Terminal");
    await waitFor(() =>
      expect(panelTabs().querySelector('[data-panel-tab="terminal"]')).not.toBeNull(),
    );
    // Shown again, the panel opens on that same Terminal, which then stands
    // below alone: one shell is in one place at a time.
    await user.click(paneHeaderButton("Show bottom panel"));
    const shown = await screen.findByRole("region", { name: "Bottom panel" });
    expect(within(shown).getByRole("tab", { name: "Terminal" })).toBeVisible();
    expect(document.querySelector('[data-side-panel-tab="terminal"]')).toBeNull();
    // It moved there rather than hiding beside the thread: the next + steps
    // the panel aside and opens a new shell, and the thread's own stays below.
    await openFromPanelAdd(user, "Terminal");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Bottom panel" })).toBeNull());
    await waitFor(() =>
      expect(document.querySelectorAll('[data-side-panel-tab="terminal"]')).toHaveLength(1),
    );
    expect(panelTabs().querySelector('[data-panel-tab="terminal"]')).toBeNull();
  });

  it("splits the side panel in two from a tab's menu, one tab on each side, and shows one alone again", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await openFromPanelAdd(user, "Files");
    await openFromPanelAdd(user, "Review");
    await screen.findByRole("region", { name: "Review" });
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();

    await user.pointer({
      target: within(panelTabs()).getByRole("tab", { name: "Files" }),
      keys: "[MouseRight]",
    });
    await user.click(await screen.findByRole("menuitem", { name: "Open to the side" }));
    // The tab in front keeps its side and the chosen one takes the other.
    expect(await screen.findByRole("region", { name: "Files" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Review" })).toBeVisible();
    expect(screen.getByRole("separator", { name: "Resize Review and Files" })).toBeVisible();

    await user.pointer({
      target: within(panelTabs()).getByRole("tab", { name: "Files" }),
      keys: "[MouseRight]",
    });
    await user.click(await screen.findByRole("menuitem", { name: "Show alone" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Review" })).toBeNull());
    expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
    expect(
      within(panelTabs())
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Files", "Review"]);
  });

  it("retains the restored Terminal tab when another bottom tool opens", async () => {
    window.localStorage.clear();
    window.localStorage.setItem(
      `octant.shell.bottom-panel.${String(windowId)}.v1`,
      JSON.stringify({ open: true, height: 260 }),
    );
    const user = userEvent.setup();
    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    const panel = await screen.findByRole("region", { name: "Bottom panel" });
    expect(within(panel).getByRole("tab", { name: "Terminal" })).toBeVisible();
    await user.click(within(panel).getByRole("button", { name: "Add tool" }));
    await user.click(
      within(await screen.findByRole("menu", { name: "Add tool" })).getByRole("menuitem", {
        name: "Review",
      }),
    );

    expect(within(panel).getByRole("tab", { name: "Terminal" })).toBeVisible();
    expect(within(panel).getByRole("tab", { name: "Review" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("shows no change count, tool row or dock on a new Code task, and brings them back once the task has a thread", async () => {
    const user = userEvent.setup();
    const base = codes();
    const initialCode = await base.bootstrap();
    let createdThread = initialCode.threads[0];
    const codeApi: CodeClient = {
      ...base,
      execute: vi.fn<CodeClient["execute"]>(async (command) => {
        if (command.kind === "prepare-code-project-checkout") {
          const checkout = initialCode.checkouts[0];
          if (checkout === undefined || createdThread === undefined)
            throw new Error("Missing fixture");
          return {
            kind: "checkout-prepared",
            bindingRevisionId: createdThread.bindingRevisionId,
            checkout,
          };
        }
        if (command.kind === "create-code-thread") {
          createdThread = command.thread;
          return { kind: "thread-created", thread: command.thread };
        }
        throw new Error(`Unexpected ${command.kind}`);
      }),
      thread: vi.fn(async (threadId) => {
        const view = await base.thread(codeThreadId);
        if (createdThread !== undefined && String(threadId) === String(createdThread.id)) {
          return { ...view, thread: createdThread };
        }
        return view;
      }),
    };
    const initial = codeShellBootstrap();
    const firstPane = initial.workspace.layouts.code;
    if (firstPane.kind !== "pane") throw new Error("Expected the Code thread pane.");
    const draftPaneId = "00000000-0000-4000-8000-000000000928" as never;
    const split = applyWorkspaceOperation(initial.workspace, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: firstPane.paneId,
      surface: {
        kind: "draft-thread",
        id: "00000000-0000-4000-8000-000000000929" as never,
        mode: "code",
        title: "New thread",
        projectId,
      },
      splitNodeId: "00000000-0000-4000-8000-000000000930" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000931" as never,
      newPaneId: draftPaneId,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });
    const workspace = applyWorkspaceOperation(split, {
      kind: "open-surface",
      mode: "code",
      paneId: firstPane.paneId,
      surface: firstPane.surface,
    });
    const workspaceWithContext = {
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: {
          ...workspace.contextByMode.code,
          projectId,
          boundRoot: "/Users/example/Dev/Repos/octant",
        },
      },
    } as typeof workspace;

    render(
      <App
        codeClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({
          ...initial,
          workspace: workspaceWithContext,
          workspaceVersion: workspaceWithContext.version,
        })}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await showRightUtilityDock(user);
    await screen.findByRole("complementary", { name: "Side panel" });
    const menu = await openAddToolMenu(user);
    expect(within(menu).getByRole("menuitem", { name: /^Terminal/ })).not.toHaveAttribute(
      "aria-disabled",
    );
    await user.keyboard("{Escape}");

    fireEvent.pointerDown(screen.getByRole("region", { name: "Workspace pane: New thread" }));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Workspace pane: New thread" })).toHaveAttribute(
        "aria-current",
        "true",
      ),
    );

    // A task with no thread has nothing of its own to show, so the dock the
    // thread had open does not follow the person onto the blank start screen.
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull(),
    );

    // A start screen has no tools of its own (maintainer request,
    // 2026-11-18): no side panel, no toggle for it in the pane's header and
    // no uncommitted-changes count, with a Project chosen as well. A draft's
    // header holds its Environment alone (maintainer decision, 2026-12-05).
    expect(screen.queryByRole("button", { name: /Right sidebar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Uncommitted changes/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Project terminal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Project browser" })).toBeNull();
    const draftPane = screen.getByRole("region", { name: "Workspace pane: New thread" });
    const draftTools = await waitFor(() => {
      const found = draftPane.querySelector<HTMLElement>(".workspace-pane__header-tools");
      if (found === null) throw new Error("The draft's header has no Environment");
      within(found).getByRole("button", { name: "Environment" });
      return found;
    });
    expect(within(draftTools).getAllByRole("button")).toEqual([
      within(draftTools).getByRole("button", { name: "Environment" }),
    ]);
    expect(within(draftPane).queryByRole("button", { name: /(side|bottom) panel/ })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();

    await user.type(screen.getByRole("textbox", { name: "First message" }), "Start here");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await screen.findByRole("region", { name: "Workspace pane: Start here" });

    // The window's own choice, made on the thread earlier, shows the dock again
    // once the task has a thread.
    await screen.findByRole("complementary", { name: "Side panel" });
    await waitFor(() => expect(paneHeaderButton("Hide side panel")).toBeVisible());
  });

  it("closes the dock when the active pane becomes a Project overview, which holds neither a thread nor a task draft", async () => {
    const user = userEvent.setup();
    const initial = codeShellBootstrap();
    const firstPane = initial.workspace.layouts.code;
    if (firstPane.kind !== "pane") throw new Error("Expected the Code thread pane.");
    const projectPaneId = "00000000-0000-4000-8000-000000000918" as never;
    const split = applyWorkspaceOperation(initial.workspace, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: firstPane.paneId,
      surface: {
        kind: "project",
        id: "00000000-0000-4000-8000-000000000919" as never,
        projectId,
        mode: "code",
        title: "Octant",
      },
      splitNodeId: "00000000-0000-4000-8000-000000000920" as never,
      newPaneNodeId: "00000000-0000-4000-8000-000000000921" as never,
      newPaneId: projectPaneId,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5 as never,
    });
    const workspace = applyWorkspaceOperation(split, {
      kind: "open-surface",
      mode: "code",
      paneId: firstPane.paneId,
      surface: firstPane.surface,
    });
    const workspaceWithContext = {
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: {
          ...workspace.contextByMode.code,
          projectId,
          boundRoot: "/Users/example/Dev/Repos/octant",
        },
      },
    } as typeof workspace;

    render(
      <App
        codeClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client({
          ...initial,
          workspace: workspaceWithContext,
          workspaceVersion: workspaceWithContext.version,
        })}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await showRightUtilityDock(user);
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    await openQuickDockTool(user, dock, "Terminal");
    expect(toolTab("Terminal")).toHaveAttribute("aria-selected", "true");

    fireEvent.pointerDown(screen.getByRole("region", { name: "Workspace pane: Octant" }));

    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull(),
    );
    expect(screen.getByRole("region", { name: "Workspace pane: Octant" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(screen.queryByRole("button", { name: /Right sidebar/ })).not.toBeInTheDocument();
  });

  it("opens a document a Code turn wrote beside the transcript once, and not again after it is closed", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const now = "2026-07-21T12:00:00.000Z";
    const contentId = "60000000-0000-4000-8000-000000000031";
    const operations: string[] = [];
    let change: "created" | "modified" = "created";
    vi.mocked(codeApi.putEvidence).mockResolvedValue({
      contentId,
      digest: "a".repeat(64),
      byteLength: 5,
    } as never);
    vi.mocked(codeApi.executeOperation).mockImplementation(async (command) => {
      if (command.kind !== "start-provider-turn") {
        return {
          kind: "operation-failed",
          operationId: command.operationId,
          failure: { message: "no" },
        } as never;
      }
      operations.push(String(command.operationId));
      return {
        kind: "provider-turn-state",
        operationId: command.operationId,
        state: "running",
      } as never;
    });
    vi.mocked(codeApi.subscribeOperation).mockImplementation(((
      _threadId: unknown,
      operationId: unknown,
      cursor: number,
    ) => {
      const frame = (index: number, event: unknown, displayText?: string) => ({
        threadId: codeThreadId,
        operationId,
        cursor: index,
        occurredAt: now,
        event,
        ...(displayText === undefined ? {} : { displayText }),
      });
      async function* initial() {
        yield frame(1, {
          kind: "operation-result",
          result: { kind: "provider-turn-state", operationId, state: "running" },
        });
      }
      async function* completion() {
        yield frame(2, { kind: "file-change", path: "docs/handoff.md", change, reconciled: true });
        yield frame(
          3,
          {
            kind: "provider-content",
            channel: "message",
            content: { contentId, digest: "b".repeat(64), byteLength: 5 },
          },
          "Written.",
        );
        yield frame(4, { kind: "operation-state", state: "completed" });
      }
      return cursor === 0 ? initial() : completion();
    }) as never);
    vi.mocked(codeApi.openFile).mockResolvedValue({
      status: "editable",
      fileId: "80000000-0000-4000-8000-000000000031",
      metadata: {
        identity: { device: "1", inode: "2" },
        byteLength: 20,
        modifiedNanoseconds: "1",
        digest: "c".repeat(64),
      },
      content: { contentId, digest: "c".repeat(64), byteLength: 20 },
    } as never);
    vi.mocked(codeApi.content).mockResolvedValue(new TextEncoder().encode("# Handoff\n\nDone.\n"));

    render(
      <App
        codeClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    const composer = await screen.findByRole(
      "textbox",
      { name: "Follow-up message" },
      { timeout: 5_000 },
    );
    await user.type(composer, "write the handoff{Enter}");

    // The written document opens in the dock beside the transcript, already
    // readable, while the caret stays in the composer.
    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    expect(await within(dock).findByRole("region", { name: "Document" })).toBeVisible();
    expect(await within(dock).findByRole("heading", { name: "Handoff" })).toBeVisible();
    expect(composer).toHaveFocus();
    expect(codeApi.openFile).toHaveBeenCalledWith(
      codeThreadId,
      "40000000-0000-4000-8000-000000000001",
      "docs/handoff.md",
    );

    // Closing the Document's tab closes it.
    await user.click(within(panelTabs()).getByRole("button", { name: "Close Document" }));
    // The last tool to close takes the dock with it, so the page is asked.
    expect(screen.queryByRole("region", { name: "Document" })).toBeNull();

    // The next turn rewrites the same file: the tab the person closed stays closed.
    change = "modified";
    await user.type(composer, "rewrite it{Enter}");
    await waitFor(() => expect(operations).toHaveLength(2));
    await screen.findAllByText("Written.");
    expect(screen.queryByRole("region", { name: "Document" })).toBeNull();
  }, 15_000);

  it("stops offering a written document after the turn deletes it", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const now = "2026-07-21T12:00:00.000Z";
    const contentId = "60000000-0000-4000-8000-000000000032";
    const operations: string[] = [];
    let change: "created" | "deleted" = "created";
    vi.mocked(codeApi.putEvidence).mockResolvedValue({
      contentId,
      digest: "a".repeat(64),
      byteLength: 5,
    } as never);
    vi.mocked(codeApi.executeOperation).mockImplementation(async (command) => {
      if (command.kind !== "start-provider-turn") {
        return {
          kind: "operation-failed",
          operationId: command.operationId,
          failure: { message: "no" },
        } as never;
      }
      operations.push(String(command.operationId));
      return {
        kind: "provider-turn-state",
        operationId: command.operationId,
        state: "running",
      } as never;
    });
    vi.mocked(codeApi.subscribeOperation).mockImplementation(((
      _threadId: unknown,
      operationId: unknown,
      cursor: number,
    ) => {
      const frame = (index: number, event: unknown, displayText?: string) => ({
        threadId: codeThreadId,
        operationId,
        cursor: index,
        occurredAt: now,
        event,
        ...(displayText === undefined ? {} : { displayText }),
      });
      async function* initial() {
        yield frame(1, {
          kind: "operation-result",
          result: { kind: "provider-turn-state", operationId, state: "running" },
        });
      }
      async function* completion() {
        yield frame(2, { kind: "file-change", path: "docs/handoff.md", change, reconciled: true });
        yield frame(
          3,
          {
            kind: "provider-content",
            channel: "message",
            content: { contentId, digest: "b".repeat(64), byteLength: 5 },
          },
          "Written.",
        );
        yield frame(4, { kind: "operation-state", state: "completed" });
      }
      return cursor === 0 ? initial() : completion();
    }) as never);
    vi.mocked(codeApi.openFile).mockResolvedValue({
      status: "editable",
      fileId: "80000000-0000-4000-8000-000000000032",
      metadata: {
        identity: { device: "1", inode: "2" },
        byteLength: 20,
        modifiedNanoseconds: "1",
        digest: "c".repeat(64),
      },
      content: { contentId, digest: "c".repeat(64), byteLength: 20 },
    } as never);
    vi.mocked(codeApi.content).mockResolvedValue(new TextEncoder().encode("# Handoff\n\nDone.\n"));

    render(
      <App
        codeClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    const composer = await screen.findByRole(
      "textbox",
      { name: "Follow-up message" },
      { timeout: 5_000 },
    );
    await user.type(composer, "write the handoff{Enter}");

    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    expect(await within(dock).findByRole("region", { name: "Document" })).toBeVisible();

    // The next turn removes the file it wrote, so the dock stops offering a
    // document whose path can no longer be read.
    change = "deleted";
    await user.type(composer, "drop it again{Enter}");
    await waitFor(() => expect(operations).toHaveLength(2));
    await waitFor(() =>
      expect(within(dock).queryByRole("region", { name: "Document" })).toBeNull(),
    );
  }, 15_000);

  it("opens Review beside the active Code thread from Environment's Changes row", async () => {
    const user = userEvent.setup();
    const projectApi = projects({
      ...projectBootstrap(),
      availability: [{ ...projectBootstrap().availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environmentForThread).mockResolvedValue(readyEnvironment);
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);
    const codeApi = codes();
    vi.mocked(codeApi.executeOperation).mockImplementation(async (command) => {
      if (command.kind === "observe-git") {
        return {
          kind: "git-observed",
          operationId: command.operationId,
          gitOperationId: command.gitOperationId,
          head: { kind: "branch", name: "feature/editor", oid: "a".repeat(40) },
          stateToken: "b".repeat(64),
          status: [{ path: "src/index.ts", index: " ", worktree: "M" }],
          changedPaths: ["src/index.ts"],
          diff: {
            contentId: "20000000-0000-4000-8000-000000000002",
            digest: "c".repeat(64),
            byteLength: 64,
          },
          remotes: [],
          upstream: null,
          worktrees: [],
        } as never;
      }
      return {
        kind: "operation-failed",
        operationId: command.operationId,
        failure: { message: "no" },
      } as never;
    });
    vi.mocked(codeApi.operationContent).mockResolvedValue(
      new TextEncoder().encode(
        [
          "diff --git a/src/index.ts b/src/index.ts",
          "--- a/src/index.ts",
          "+++ b/src/index.ts",
          "@@ -1 +1 @@",
          "-old",
          "+new",
          "",
        ].join("\n"),
      ),
    );

    render(
      <App
        codeClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    const thread = await screen.findByRole("region", {
      name: "Workspace pane: Controller foundation",
    });
    await showRightUtilityDock(user);
    await openQuickDockTool(
      user,
      await screen.findByRole("complementary", { name: "Side panel" }),
      "Environment",
    );
    await user.click(await screen.findByRole("button", { name: /^Changes, .*Open Review$/ }));

    const dock = await screen.findByRole("complementary", { name: "Side panel" });
    expect(toolTab("Review")).toHaveAttribute("aria-selected", "true");
    await user.click(await within(dock).findByRole("button", { name: "More review actions" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Side by side" }));
    expect(await within(dock).findByRole("navigation", { name: "Changed files" })).toBeVisible();
    expect(thread).toBeVisible();
    expect(screen.queryByRole("heading", { name: "No Code Project open" })).not.toBeInTheDocument();
  });

  it("opens Review in the narrow side panel sheet and restores focus when it closes", async () => {
    const user = userEvent.setup();
    const projectApi = projects({
      ...projectBootstrap(),
      availability: [{ ...projectBootstrap().availability[0]!, status: "available" as const }],
    });
    vi.mocked(projectApi.environmentForThread).mockResolvedValue(readyEnvironment);
    vi.mocked(projectApi.environment).mockResolvedValue(readyEnvironment);

    render(
      <App
        codeClient={codes()}
        isNarrow
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    // A narrow window's header holds the same toggle, which opens the sheet.
    const toggle = await waitFor(() => paneHeaderButton("Show side panel"));
    await user.click(toggle);
    const sheet = await screen.findByRole("complementary", { name: "Side panel" });
    // The sheet holds the same tab bar as the docked panel, + and all.
    await openFromPanelAdd(user, "Review");
    expect(await within(sheet).findByRole("region", { name: "Review" })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "Review" })).toBeNull();
    await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(toggle).toHaveFocus());
    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
    expect(
      screen.getByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
  });

  it("reports no open renderer overlay after launch until the quit hint appears and clears it when the hint leaves", async () => {
    const user = userEvent.setup();
    let triggerQuitHint: (() => void) | undefined;
    const setRendererOverlayOpen = vi.fn(async (_open: boolean) => undefined);
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability: "C".repeat(43),
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setRendererOverlayOpen,
      setSidebarMaterialPreference: vi.fn(async () => undefined),
      subscribeQuitShortcutHint: (listener) => {
        triggerQuitHint = listener;
        return () => {
          triggerQuitHint = undefined;
        };
      },
      subscribeResolvedMaterial: () => () => undefined,
    };

    render(
      <App
        hostBridge={hostBridge}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        shellClient={client(bootstrap())}
      />,
    );

    expect(await screen.findByRole("region", { name: "Workspace pane: New thread" })).toBeVisible();
    expect(document.querySelector(".toast-stack")).not.toBeNull();
    expect(document.querySelector(RENDERER_OVERLAY_SELECTOR)).toBeNull();
    expect(setRendererOverlayOpen).not.toHaveBeenCalledWith(true);

    act(() => {
      triggerQuitHint?.();
    });

    const hint = await screen.findByText("Press ⌘Q again to quit Octant");
    expect(hint).toHaveAttribute("role", "status");
    // The hint stands at the window's centre, outside the notice stack, with no button.
    expect(hint.closest(".quit-hint")).not.toBeNull();
    expect(hint.closest(".toast-stack")).toBeNull();
    expect(within(hint).queryByRole("button")).toBeNull();
    expect(document.querySelector(RENDERER_OVERLAY_SELECTOR)).not.toBeNull();
    await waitFor(() => expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(true));

    await waitFor(() => expect(document.querySelector(".quit-hint")).toBeNull(), {
      timeout: 4_000,
    });
    expect(document.querySelector(RENDERER_OVERLAY_SELECTOR)).toBeNull();
    await waitFor(() => expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(false));
  });

  /** A window whose Zen is on the host, with a Navigator no model is chosen for. */
  function zenWindow() {
    const spaceId = "00000000-0000-4000-8000-000000000991" as never;
    const space = {
      spaceId,
      windowId,
      version: 1 as never,
      elements: [],
      viewport: DEFAULT_ZEN_VIEWPORT,
      appearance: DEFAULT_ZEN_APPEARANCE,
      active: true,
      barCollapsed: false,
      layout: "arrange" as const,
      assistant: null,
      research: null,
      createdAt: "2026-07-26T12:00:00.000Z" as never,
      updatedAt: "2026-07-26T12:00:00.000Z" as never,
    };
    const zenClient: ZenClient = {
      bootstrap: vi.fn(async () => ({ space, focusZone: null, windowId })),
      command: vi.fn(async () => ({ result: "mutation" as const, space })),
      space: vi.fn() as never,
      pinTerminal: vi.fn() as never,
      pinProjectTerminal: vi.fn() as never,
      pinCanvas: vi.fn() as never,
      dockResearch: vi.fn() as never,
      searchThreads: vi.fn(async () => ({ query: "", entries: [] })),
      pinThread: vi.fn() as never,
      continueThread: vi.fn() as never,
      assistant: vi.fn() as never,
      ensureAssistant: vi.fn() as never,
      uploadBackground: vi.fn() as never,
      readBackground: vi.fn() as never,
    };
    const navigatorAssistantClient: NavigatorAssistantClient = {
      ...noNavigatorProposals,
      snapshot: vi.fn(async () => ({
        status: "unconfigured" as const,
        settingsTarget: { section: "navigator" as const, setting: "default-model" as const },
        threadId: null,
        transcript: [],
        defaultProvider: null,
        imageInput: "unknown" as const,
        visionReviewer: null,
      })),
      execute: vi.fn() as never,
    };
    return { zenClient, navigatorAssistantClient };
  }

  it("toggles Zen Navigator open and closed with Mod+Alt+A while Zen is active", async () => {
    render(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(bootstrap())}
        {...zenWindow()}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: New thread" });
    // Enter Zen via the keyboard chord (Mod+Alt+E).
    fireEvent.keyDown(window, { key: "e", ctrlKey: true, altKey: true });
    expect(await screen.findByRole("region", { name: "Zen workspace" })).toBeVisible();

    // First Mod+Alt+A opens Zen Navigator.
    fireEvent.keyDown(window, { key: "a", ctrlKey: true, altKey: true });
    expect(await screen.findByRole("heading", { name: "Navigator" })).toBeVisible();

    // Second Mod+Alt+A closes Zen Navigator instead of leaving it stuck open.
    fireEvent.keyDown(window, { key: "a", ctrlKey: true, altKey: true });
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Navigator" })).not.toBeInTheDocument(),
    );
  });

  it("leaves Zen for Settings, and goes back to Zen from it", async () => {
    const user = userEvent.setup();
    render(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(bootstrap())}
        {...zenWindow()}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: New thread" });
    fireEvent.keyDown(window, { key: "e", ctrlKey: true, altKey: true });
    expect(await screen.findByRole("region", { name: "Zen workspace" })).toBeVisible();
    fireEvent.keyDown(window, { key: "a", ctrlKey: true, altKey: true });
    await user.click(await screen.findByRole("button", { name: "Open Navigator settings" }));

    // Zen covers the stage Settings stands in, so the two are never up at once.
    expect(
      await screen.findByRole("tab", { name: "Navigator & background tasks" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("region", { name: "Zen workspace" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeVisible();

    await leaveSettings(user);
    expect(await screen.findByRole("region", { name: "Zen workspace" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Settings" })).toBeNull();
  });
});

describe("prompt links", () => {
  type DeepLink = Parameters<
    Parameters<NonNullable<OctantHostBridge["subscribeCodeDeepLinks"]>>[0]
  >[0];

  function linkBridge() {
    let deliver: ((link: DeepLink) => void) | undefined;
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
      subscribeCodeDeepLinks: vi.fn((listener: (link: DeepLink) => void) => {
        deliver = listener;
        return () => undefined;
      }),
    };
    const send = async (link: DeepLink) => {
      await waitFor(() => expect(deliver).toBeDefined());
      await act(async () => deliver?.(link));
    };
    return { hostBridge, send };
  }

  function renderCode(hostBridge: OctantHostBridge, codeApi = codesRecordingCreates()) {
    render(
      <App
        chatClient={chats()}
        codeClient={codeApi}
        hostBridge={hostBridge}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectsWithArchivedCodeProject()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    return codeApi;
  }

  const firstMessage = () => screen.findByRole("textbox", { name: "First message" });

  it("opens a Code draft in the link's Project with the prompt in the composer and sends nothing", async () => {
    const { hostBridge, send } = linkBridge();
    const codeApi = renderCode(hostBridge);
    await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5000 });

    await send({
      kind: "new-thread",
      mode: "code",
      projectId: String(projectId),
      prompt: "Fix the flaky test",
    });

    await waitFor(async () => expect(await firstMessage()).toHaveValue("Fix the flaky test"));
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
    expect(
      codeApi.execute.mock.calls.some(([command]) => command.kind === "create-code-thread"),
    ).toBe(false);
  });

  /** Octant and a second Code Project, both using one repository, both available. */
  function repositoryProjects(options: { readonly second?: boolean } = {}) {
    const base = projectBootstrap();
    const octant = base.active[0];
    if (octant === undefined) throw new Error("Missing Project fixture");
    const repository = { host: "github.com" as const, owner: "Ogard-Labs", repository: "octant" };
    const active = [
      ...(options.second === true
        ? [{ ...octant, id: otherProjectId, name: "Octant fork", connectedRepository: repository }]
        : []),
      { ...octant, connectedRepository: repository },
    ];
    return projects({
      active: active as ProjectBootstrap["active"],
      archived: [],
      availability: active.map(
        (project) =>
          ({
            projectId: project.id,
            status: "available",
            observedAt: "2026-07-14T09:00:00.000Z",
          }) as unknown as ProjectBootstrap["availability"][number],
      ),
      memory: [],
    });
  }

  function renderWith(
    hostBridge: OctantHostBridge,
    options: {
      readonly projectClient?: ProjectClient;
      readonly codeApi?: ReturnType<typeof codesRecordingCreates>;
      readonly providerClient?: ReturnType<typeof providers>;
    } = {},
  ) {
    const codeApi = options.codeApi ?? codesRecordingCreates();
    render(
      <App
        chatClient={chats()}
        codeClient={codeApi}
        hostBridge={hostBridge}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={options.projectClient ?? projectsWithArchivedCodeProject()}
        projectWindowCapability={projectWindowCapability}
        providerClient={options.providerClient ?? providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    return codeApi;
  }

  const codeThreadReady = () =>
    screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5000 });

  it("opens Work and Chat drafts from their links and sends nothing", async () => {
    const { hostBridge, send } = linkBridge();
    const codeApi = renderWith(hostBridge);
    await codeThreadReady();

    await send({ kind: "new-thread", mode: "chat", prompt: "Plan the offsite" });
    await waitFor(async () => expect(await firstMessage()).toHaveValue("Plan the offsite"));

    await send({ kind: "new-thread", mode: "work", prompt: "Draft the memo" });
    await waitFor(async () => expect(await firstMessage()).toHaveValue("Draft the memo"));
    expect(
      codeApi.execute.mock.calls.some(([command]) => command.kind === "create-code-thread"),
    ).toBe(false);
  });

  it("opens the draft in the Project whose repository the link names", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge, { projectClient: repositoryProjects() });
    await codeThreadReady();

    await send({
      kind: "new-thread",
      mode: "code",
      repo: { host: "github.com", owner: "ogard-labs", name: "OCTANT" },
      prompt: "Fix it",
    });

    await waitFor(async () => expect(await firstMessage()).toHaveValue("Fix it"));
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
  });

  it("opens the draft in the most recently used of two Projects with the link's repository and lets the person switch", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    const codeApi = codesRecordingCreates();
    const codeBootstrap = await codeApi.bootstrap();
    const activity = [{ threadId: codeThreadId, lastSequence: 40 }];
    vi.mocked(codeApi.bootstrap).mockResolvedValue({ ...codeBootstrap, activity } as never);
    const navigation = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({ ...navigation, activity } as never);
    renderWith(hostBridge, { projectClient: repositoryProjects({ second: true }), codeApi });
    await codeThreadReady();

    await send({
      kind: "new-thread",
      mode: "code",
      repo: { host: "github.com", owner: "Ogard-Labs", name: "octant" },
      prompt: "Fix it",
    });

    await waitFor(async () => expect(await firstMessage()).toHaveValue("Fix it"));
    // The thread in Octant is the latest activity, though Octant fork is listed first.
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
    await user.click(await screen.findByRole("button", { name: /Switch Project/ }));
    const list = await screen.findByRole("dialog", { name: "Start a thread in" });
    expect(within(list).queryByRole("option", { name: /No Project/ })).toBeNull();
    await user.click(within(list).getByRole("option", { name: /Octant fork/ }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Project: Octant fork" })).toBeVisible(),
    );
    expect(await firstMessage()).toHaveValue("Fix it");
  });

  it("lets the person switch Project when a link without a prompt names a repository two Projects use", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge, { projectClient: repositoryProjects({ second: true }) });
    await codeThreadReady();

    await send({
      kind: "new-thread",
      mode: "code",
      repo: { host: "github.com", owner: "Ogard-Labs", name: "octant" },
    });

    expect(await screen.findByText("More than one Project uses this repository.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Switch Project/ }));
    const list = await screen.findByRole("dialog", { name: "Start a thread in" });
    const other = within(list)
      .getAllByRole("option")
      .find((option) => !option.textContent?.includes("Octant fork"));
    if (other === undefined) throw new Error("Missing the other Project");
    await user.click(other);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible(),
    );
  });

  it("offers Clone and Start without a Project when no Project uses the link's repository, and keeps the prompt for both", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();

    await send({
      kind: "new-thread",
      mode: "code",
      repo: { host: "github.com", owner: "someone", name: "elsewhere" },
      prompt: "Read the README",
    });

    const notice = await screen.findByText(/No Project here uses someone\/elsewhere/);
    const card = notice.closest(".toast");
    if (!(card instanceof HTMLElement)) throw new Error("Missing notice");
    expect(within(card).getByRole("button", { name: "Clone" })).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();

    await user.click(within(card).getByRole("button", { name: "Start without a Project" }));
    await waitFor(async () => expect(await firstMessage()).toHaveValue("Read the README"));
  });

  it("tells the person to read a prompt that came from a link before sending", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();

    await send({ kind: "new-thread", mode: "chat", prompt: "Summarise this" });

    const notice = await screen.findByText("Read it before you send.");
    expect(notice.closest(".toast")).toHaveTextContent("Prompt from a link");
  });

  it("warns how many hidden characters a linked prompt held", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();

    await send({ kind: "new-thread", mode: "chat", prompt: "Fix\u200B it\u{E0041}\u202E" });

    await waitFor(async () => expect(await firstMessage()).toHaveValue("Fix it"));
    expect(
      await screen.findByText(
        "This prompt held 3 hidden characters. Octant removed them. Read the prompt before you send it.",
      ),
    ).toBeVisible();
  });

  it("opens nothing for a prompt made only of hidden characters", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();

    await send({ kind: "new-thread", mode: "chat", prompt: "\u200B\u{E0041}" });

    expect(
      await screen.findByText(
        "The link's prompt held only hidden characters, so Octant opened nothing.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();
    expect(screen.getByRole("region", { name: "Thread conversation" })).toBeVisible();
  });

  it("opens nothing for a link to an archived Project", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();

    await send({
      kind: "new-thread",
      mode: "code",
      projectId: String(otherProjectId),
      prompt: "Revive it",
    });
    await act(async () => vi.dynamicImportSettled());

    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();
    expect(screen.queryByText("Prompt from a link")).toBeNull();
  });

  it("starts the draft as a new worktree from the link's branch", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();
    paneBoundary.observing = true;
    try {
      await send({
        kind: "new-thread",
        mode: "code",
        projectId: String(projectId),
        prompt: "Fix it",
        branch: "feature/links",
      });
      await waitFor(async () => expect(await firstMessage()).toHaveValue("Fix it"));
      expect(paneBoundary.latest?.pendingDraftBranch).toBe("feature/links");
    } finally {
      paneBoundary.observing = false;
    }
  });

  it("says so when the link's branch name can't be used", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();

    await send({
      kind: "new-thread",
      mode: "code",
      projectId: String(projectId),
      prompt: "Fix it",
      branch: "bad..name",
    });

    expect(
      await screen.findByText(
        "The link named a branch Octant can't use, so the draft starts from your usual branch.",
      ),
    ).toBeVisible();
    expect(await firstMessage()).toHaveValue("Fix it");
  });

  it("does not count a link's prompt as typed by the person until they change it", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();
    await send({ kind: "new-thread", mode: "chat", prompt: "Linked words" });
    const composer = await firstMessage();
    await waitFor(() => expect(composer).toHaveValue("Linked words"));
    const scope = newTaskTypedScope(newThreadDraftScope("chat"));

    expect(composerTextWasTyped(scope, "Linked words")).toBe(false);
    await user.type(composer, "!");
    expect(composerTextWasTyped(scope, "Linked words!")).toBe(true);
  });

  /** One OpenAI-compatible provider offering two Code models. */
  function twoModelProvider() {
    const instance = openAiProvider("90000000-0000-4000-8000-000000000001", "Gateway");
    const model = (id: string) =>
      providerModel({ id, displayName: id, toolCalling: "supported", evidence: "supported" });
    return {
      bootstrap: vi.fn(async () => ({
        instances: [instance],
        defaults: { permissionPersistence: "current-session" as const, version: 0 as never },
        observedStates: [observedProvider(instance.id, [model("gpt-5"), model("gpt-mini")])],
      })),
      execute: vi.fn(),
      probe: vi.fn(),
    } as unknown as ReturnType<typeof providers>;
  }

  it("uses the link's provider and model for that draft only", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    const codeApi = renderWith(hostBridge, { providerClient: twoModelProvider() });
    await codeThreadReady();

    await send({
      kind: "new-thread",
      mode: "code",
      projectId: String(projectId),
      prompt: "Use the small model",
      provider: "openai-compatible",
      model: "gpt-mini",
    });
    await waitFor(async () => expect(await firstMessage()).toHaveValue("Use the small model"));
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "create-code-thread",
          thread: expect.objectContaining({ modelId: "gpt-mini" }),
        }),
      ),
    );
  });

  it("applies the provider and model of a link that launched the app once providers load", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    const providerClient = twoModelProvider();
    const loaded = vi.mocked(providerClient.bootstrap);
    const load = loaded.getMockImplementation();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    loaded.mockImplementation(async () => {
      await held;
      if (load === undefined) throw new Error("Missing provider fixture");
      return load();
    });
    const codeApi = renderWith(hostBridge, { providerClient });

    await send({
      kind: "new-thread",
      mode: "code",
      projectId: String(projectId),
      prompt: "Use the small model",
      provider: "openai-compatible",
      model: "gpt-mini",
    });
    await act(() => vi.dynamicImportSettled());
    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();
    await act(async () => release());

    await waitFor(async () => expect(await firstMessage()).toHaveValue("Use the small model"));
    expect(screen.queryByText(/isn't set up here/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "create-code-thread",
          thread: expect.objectContaining({ modelId: "gpt-mini" }),
        }),
      ),
    );
  });

  it("never says no Project uses a link's repository before Projects have loaded", async () => {
    const { hostBridge, send } = linkBridge();
    const projectClient = repositoryProjects();
    const loaded = vi.mocked(projectClient.bootstrap);
    const load = loaded.getMockImplementation();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    loaded.mockImplementation(async () => {
      await held;
      if (load === undefined) throw new Error("Missing Project fixture");
      return load();
    });
    renderWith(hostBridge, { projectClient });

    await send({
      kind: "new-thread",
      mode: "code",
      repo: { host: "github.com", owner: "Ogard-Labs", name: "octant" },
      prompt: "Fix it",
    });
    await act(() => vi.dynamicImportSettled());
    expect(screen.queryByText(/No Project here uses/)).toBeNull();
    await act(async () => release());

    await waitFor(async () => expect(await firstMessage()).toHaveValue("Fix it"));
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
    expect(screen.queryByText(/No Project here uses/)).toBeNull();
  });

  it("says so when the link's provider or model can't be used here, and keeps a usable model", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge, { providerClient: twoModelProvider() });
    await codeThreadReady();

    await send({
      kind: "new-thread",
      mode: "chat",
      prompt: "Try it",
      provider: "not-here",
      model: "gpt-mini",
    });
    expect(
      await screen.findByText(
        "The link asked for a provider that isn't set up here, so the draft uses your usual model.",
      ),
    ).toBeVisible();

    await send({
      kind: "new-thread",
      mode: "code",
      projectId: String(projectId),
      prompt: "Try it",
      provider: "openai-compatible",
      model: "retired",
    });
    expect(
      await screen.findByText(
        "The link asked for a model this provider doesn't offer here, so the draft uses its first model.",
      ),
    ).toBeVisible();
  });

  it("does not save a link's provider or model as the last model choice or as Code's default model", async () => {
    const { hostBridge, send } = linkBridge();
    const codeApi = renderWith(hostBridge, { providerClient: twoModelProvider() });
    await codeThreadReady();
    const savedBefore = readLastModelChoice();

    await send({
      kind: "new-thread",
      mode: "chat",
      prompt: "Hello",
      provider: "openai-compatible",
      model: "gpt-mini",
    });
    await waitFor(async () => expect(await firstMessage()).toHaveValue("Hello"));
    await send({
      kind: "new-thread",
      mode: "code",
      projectId: String(projectId),
      prompt: "Hello",
      provider: "openai-compatible",
      model: "gpt-mini",
    });
    await waitFor(async () => expect(await firstMessage()).toHaveValue("Hello"));

    expect(readLastModelChoice()).toEqual(savedBefore);
    expect(JSON.stringify(codeApi.execute.mock.calls)).not.toContain("defaultModel");
  });

  it("offers both Copy prompt link actions in a New thread draft and in a thread's composer, and disables them while the composer is empty, and says why words of only hidden characters make no link", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();
    await act(async () => vi.dynamicImportSettled());
    const openMenu = async () => {
      const add = await screen.findByRole("button", {
        name: /^(Add attachment or thread action|Draft actions)$/,
      });
      await user.click(add);
      // Beside attachments the draft's own actions stand behind one row.
      if (add.getAttribute("aria-label") !== "Draft actions") {
        await user.click(await screen.findByRole("menuitem", { name: "Draft" }));
      }
      return [
        await screen.findByRole("menuitem", { name: "Copy prompt link" }),
        screen.getByRole("menuitem", { name: "Copy prompt link with Project and model" }),
      ] as const;
    };

    // The Code thread's composer, empty.
    const [alone, withProject] = await openMenu();
    expect(alone).toHaveAttribute("aria-disabled", "true");
    expect(withProject).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Escape}");

    await send({ kind: "new-thread", mode: "chat", prompt: "Share me" });
    await waitFor(async () => expect(await firstMessage()).toHaveValue("Share me"));
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const [aloneNow] = await openMenu();
    expect(aloneNow).not.toHaveAttribute("aria-disabled", "true");
    await user.click(aloneNow);
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("octant://chat/new?prompt=Share%20me"),
    );

    // Words of only hidden characters make no link, and Copy says why.
    writeText.mockClear();
    const composer = await firstMessage();
    await user.clear(composer);
    await user.type(composer, "\u200B");
    const [aloneHidden] = await openMenu();
    await user.click(aloneHidden);
    expect(await screen.findByText("This prompt has only hidden characters.")).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("says the prompt is too long when only the link with Project and model would be too long", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge, { providerClient: twoModelProvider() });
    await codeThreadReady();
    await act(async () => vi.dynamicImportSettled());
    // "octant://chat/new?prompt=" and these words make exactly the longest link.
    const words = "a".repeat(16_384 - "octant://chat/new?prompt=".length);
    await send({
      kind: "new-thread",
      mode: "chat",
      prompt: words,
      provider: "openai-compatible",
      model: "gpt-mini",
    });
    await waitFor(async () => expect(await firstMessage()).toHaveValue(words));
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    await user.click(await screen.findByRole("button", { name: "Draft actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Copy prompt link with Project and model" }),
    );

    expect(await screen.findByText("This prompt is too long for a link.")).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("puts a linked prompt into a Code, Work or Chat thread's composer, asks before replacing its words, and sends nothing", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    const codeApi = renderWith(hostBridge);
    await codeThreadReady();
    composerThreadDrafts.write("code", String(codeThreadId), {
      text: "My own words",
      caretIndex: 12,
      stagedDropped: false,
    });

    await send({
      kind: "thread",
      mode: "code",
      threadId: String(codeThreadId),
      prompt: "Linked follow-up",
    });

    const question = await screen.findByText(
      "This thread's composer already holds words. Replace them with the linked prompt?",
    );
    expect(composerThreadDrafts.read("code", String(codeThreadId))?.text).toBe("My own words");
    const card = question.closest(".toast");
    if (!(card instanceof HTMLElement)) throw new Error("Missing question");
    await user.click(within(card).getByRole("button", { name: "Replace" }));
    expect(composerThreadDrafts.read("code", String(codeThreadId))?.text).toBe("Linked follow-up");

    await send({
      kind: "thread",
      mode: "chat",
      threadId: String(oldChatThreadId),
      prompt: "Chat follow-up",
    });
    await waitFor(() =>
      expect(composerThreadDrafts.read("chat", String(oldChatThreadId))?.text).toBe(
        "Chat follow-up",
      ),
    );
    expect(codeApi.execute.mock.calls.some(([command]) => command.kind.startsWith("send"))).toBe(
      false,
    );
  });

  it("keeps a thread composer's staged review findings when a link replaces its words", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();
    // A staged review finding always arrives with its words, so the stored
    // draft is never findings alone.
    const references = [
      {
        threadId: String(codeThreadId),
        checkoutId: "00000000-0000-4000-8000-000000000998",
        findingId: "00000000-0000-4000-8000-000000000999",
        version: 1,
        anchorDigest: "a".repeat(64),
      },
    ] as unknown as NonNullable<
      Parameters<typeof composerThreadDrafts.write>[2]["reviewFindingReferences"]
    >;
    composerThreadDrafts.write("code", String(codeThreadId), {
      text: "Selected review finding",
      caretIndex: 0,
      stagedDropped: false,
      reviewFindingReferences: references,
    });

    await send({
      kind: "thread",
      mode: "code",
      threadId: String(codeThreadId),
      prompt: "Fix these",
    });
    const question = await screen.findByText(
      "This thread's composer already holds words. Replace them with the linked prompt?",
    );
    const card = question.closest(".toast");
    if (!(card instanceof HTMLElement)) throw new Error("Missing question");
    await user.click(within(card).getByRole("button", { name: "Replace" }));

    expect(composerThreadDrafts.read("code", String(codeThreadId))).toMatchObject({
      text: "Fix these",
      reviewFindingReferences: references,
    });
  });

  it("keeps a Work Project's conversation out of the sidebar and the palette", async () => {
    const user = userEvent.setup();
    const thread = {
      id: workThreadId,
      projectId: workProjectId,
      title: "Draft brief",
      lifecycle: "active",
      providerInstanceId: "90000000-0000-4000-8000-000000000001",
      modelId: "gpt-5",
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
      version: 1,
      createdAt: "2026-07-26T09:30:00.000Z",
      updatedAt: "2026-07-26T09:30:00.000Z",
    };
    const conversation = decodeWorkThread({
      ...thread,
      id: "20000000-0000-4000-8000-0000000000c1",
      title: "Whole Project conversation",
    });
    render(
      <App
        contextClient={contextClient()}
        workThreadClient={
          {
            bootstrap: vi.fn(async () => ({
              threads: [decodeWorkThread(thread), conversation],
              projectConversationIds: [conversation.id],
            })),
            execute: vi.fn(),
          } as never
        }
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={workProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(workShellBootstrap())}
      />,
    );
    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    expect((await sidebar.findAllByRole("button", { name: /Draft brief/ }))[0]).toBeVisible();
    expect(sidebar.queryByText("Whole Project conversation")).toBeNull();

    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("Draft brief");
    expect((await screen.findAllByRole("option", { name: /Draft brief/ }))[0]).toBeVisible();
    const query = screen.getByRole("combobox", { name: "Search threads, Projects and commands" });
    await user.clear(query);
    await user.type(query, "Whole Project conversation");
    await waitFor(() => expect(screen.queryByRole("option", { name: /Draft brief/ })).toBeNull());
    // Only the offer to search the messages repeats the words.
    expect(screen.queryByRole("option", { name: /^Whole Project conversation/ })).toBeNull();
  });

  it("puts a linked prompt into a Work thread's composer and sends nothing", async () => {
    const { hostBridge, send } = linkBridge();
    const workThread = decodeWorkThread({
      id: workThreadId,
      projectId: workProjectId,
      title: "Draft brief",
      lifecycle: "active",
      providerInstanceId: "90000000-0000-4000-8000-000000000001" as never,
      modelId: "gpt-5" as never,
      bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
      workingDirectory: "." as never,
      version: 1,
      createdAt: "2026-07-26T09:30:00.000Z" as never,
      updatedAt: "2026-07-26T09:30:00.000Z" as never,
    });
    const workThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [workThread] })),
      execute: vi.fn(),
    };
    const workTurnClient = {
      startFirstTurn: vi.fn(),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: workThreadId, turns: [] })),
    };
    render(
      <App
        contextClient={contextClient()}
        workThreadClient={workThreadClient as never}
        workTurnClient={workTurnClient as never}
        hostBridge={hostBridge}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={workProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(workShellBootstrap())}
      />,
    );
    await waitFor(() => expect(workThreadClient.bootstrap).toHaveBeenCalled());

    await send({
      kind: "thread",
      mode: "work",
      threadId: String(workThreadId),
      prompt: "Work follow-up",
    });

    await waitFor(() =>
      expect(composerThreadDrafts.read("work", String(workThreadId))?.text).toBe("Work follow-up"),
    );
    expect(await screen.findByText("Read it before you send.")).toBeInTheDocument();
    expect(workThreadClient.execute).not.toHaveBeenCalled();
    expect(workTurnClient.startFirstTurn).not.toHaveBeenCalled();
  });

  it("opens the thread that links a pull request with the linked prompt in its composer", async () => {
    const { hostBridge, send } = linkBridge();
    const codeApi = codesRecordingCreates();
    const codeBootstrap = await codeApi.bootstrap();
    const runtime = [
      {
        threadId: codeThreadId,
        executing: false,
        pullRequestSummaries: {
          items: [
            decodeThreadBoardPullRequestSummary({
              identity: {
                projectId,
                repositoryOwner: "Ogard-Labs",
                repositoryName: "octant",
                number: 12,
              },
              title: "Links into threads",
              state: "open",
              checks: "failing",
              review: "pending",
              mergeability: "mergeable",
              freshness: "fresh",
              readyToMerge: false,
            }),
          ],
          hiddenCount: 0,
        },
      },
    ];
    vi.mocked(codeApi.bootstrap).mockResolvedValue({ ...codeBootstrap, runtime } as never);
    const navigation = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({ ...navigation, runtime } as never);
    renderWith(hostBridge, { codeApi });
    await codeThreadReady();

    await send({
      kind: "pull-request",
      repo: { host: "github.com", owner: "Ogard-Labs", name: "octant" },
      number: 12,
      prompt: "Address the review",
    });

    await waitFor(() =>
      expect(composerThreadDrafts.read("code", String(codeThreadId))?.text).toBe(
        "Address the review",
      ),
    );
  });

  it("opens a Code draft holding the prompt and the pull request's URL when no thread links it", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge, { projectClient: repositoryProjects() });
    await codeThreadReady();

    await send({
      kind: "pull-request",
      repo: { host: "github.com", owner: "Ogard-Labs", name: "octant" },
      number: 77,
      prompt: "Review this",
    });

    await waitFor(async () =>
      expect(await firstMessage()).toHaveValue(
        "Review this\n\nhttps://github.com/Ogard-Labs/octant/pull/77",
      ),
    );
  });

  it("starts a draft holding the pull request's address when no Project uses its repository and the link has no prompt", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await codeThreadReady();

    await send({
      kind: "pull-request",
      repo: { host: "github.com", owner: "someone", name: "elsewhere" },
      number: 12,
    });
    const notice = await screen.findByText(/No Project here uses someone\/elsewhere/);
    const card = notice.closest(".toast");
    if (!(card instanceof HTMLElement)) throw new Error("Missing notice");
    await user.click(within(card).getByRole("button", { name: "Start without a Project" }));

    await waitFor(async () =>
      expect(await firstMessage()).toHaveValue("https://github.com/someone/elsewhere/pull/12"),
    );
  });

  it("opens a linked pull request without a prompt in the side panel beside the open thread", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge, { projectClient: repositoryProjects() });
    await codeThreadReady();

    await send({
      kind: "pull-request",
      repo: { host: "github.com", owner: "Ogard-Labs", name: "octant" },
      number: 77,
    });

    const panel = await screen.findByRole("complementary", { name: "Side panel" });
    await waitFor(() => expect(panel).toHaveTextContent(/#77/));
    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();
  });
});
