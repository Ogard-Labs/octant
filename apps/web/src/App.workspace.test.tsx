import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  paneBoundary,
  showRightUtilityDock,
  findHeaderTools,
  paneHeaderButton,
  environmentButton,
  panelTabs,
  toolTab,
  reopenTool,
  openAddToolMenu,
  openFromPanelAdd,
  emptyFolderThreads,
  codeHomeShellBootstrap,
  composeButton,
  findComposeButton,
  pickNewThreadProject,
} from "./App.render.test-support";
import { noNavigatorProposals } from "./navigator/navigatorConversation.test-fixture";
import {
  decodeThreadWithFolderGrant,
  decodeThreadWithCheckout,
  decodeThreadId,
  decodeCheckoutThreadFollowUpView,
  decodeCheckoutThreadNavigation,
  decodeCodeCheckoutIdentity,
  decodeCheckoutConversationTurn,
  decodeFolderThreadTranscript,
  decodeFolderThreadTranscriptWindow,
  decodeFolderlessThreadView,
  decodeWorkspaceOperation,
  decodeThreadBoardPullRequestSummary,
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestView,
  decodeProviderInstanceId,
  decodeProviderModelId,
  LOCAL_HOST_ID,
  type ShellBootstrap,
  type ProjectBootstrap,
} from "@octant/contracts";
import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas";
import type { NavigatorAssistantClient } from "@octant/client-runtime/navigator-assistant-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasCreateRequest, CanvasCreateResult } from "@octant/contracts/canvas-cards";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { applyWorkspaceOperation } from "@octant/domain/shell-policy";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { type ThreadWithoutFolder } from "@octant/contracts/folderless-threads";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import type { ZenClient } from "@octant/client-runtime/zen-client";
import { DEFAULT_ZEN_APPEARANCE, DEFAULT_ZEN_VIEWPORT } from "@octant/contracts/zen";
import { PANEL_TOOL_OPENED_EVENT } from "./shell/environmentCardHost";
import type { MenuBarTask, OctantHostBridge } from "./shell/hostBridge";
import { openNextWaitingThread } from "./shell/nextWaitingNavigation";
import { App } from "./App";
import { createLazyCanvasClient } from "./app/lazyCanvasClient";
import { RENDERER_OVERLAY_SELECTOR } from "./browser/rendererOverlaySelector";
import { clearInteractionMarks, readInteractionMarks } from "./polling/interactionTrace";
import {
  filesClosePromptSnapshot,
  filesCloseScope,
  registerFilesCloseEntry,
} from "./checkout/filesCloseGuard";
import { createCheckoutThreadReadCursorStore } from "./checkout/checkoutThreadControllerState";
import { composerThreadDrafts } from "./composer/composerThreadDraftStore";
import { chooseFromPlus } from "./composer/plusMenuTestSupport";
import { newTaskTypedScope, newThreadDraftScope } from "./composer/useNewTaskPrompt";
import { readLastModelChoice } from "./providers/modelChoiceMemory";
import { setProjectDeveloperControls } from "./projects/projectDeveloperControls";
import { composerTextWasTyped } from "@octant/client-runtime/typed-composer-text";
import {
  threadUtilityDockKey,
  writeBottomPanelToolPresentation,
  writeUtilityDockPresentation,
} from "./shell/rightUtilityDockSelection";
import { writeThreadArrangement } from "./shell/activityViewModel";
import { writeBottomPanelPresentation } from "./shell/useShellPresentation";
import {
  archivedFolderlessThread,
  bindingReceipt,
  bootstrap,
  folderlessShellBootstrap,
  openMoreDestination,
  chats,
  client,
  checkoutShellBootstrap,
  codes,
  codesRecordingCreates,
  checkoutThreadId,
  contextClient,
  createdFolderlessThreadId,
  credentialHostOperations,
  deferred,
  hostClient,
  observedProvider,
  oldFolderlessThreadId,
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
  providersWithToolModel,
  readyEnvironment,
  windowId,
  folderDraftShellBootstrap,
  folderProjectId,
  folderProjects,
  workShellBootstrap,
  folderThreadId,
  backFromLaunchHome,
} from "./App.test-fixtures";
import { resetBrowserCardActivityForTests } from "./threadActivity/browserCardActivity";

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
        threadUtilityDockKey("code", String(checkoutThreadId)),
        { tabs: [{ id: "terminal", surface: "terminal" }], active: "terminal" },
      ],
    ]),
  );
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

/** The checkout thread's Browser with a live page, as the host reads it. */
function liveBrowserSnapshot(contextId: string) {
  return {
    status: "running",
    threadId: checkoutThreadId,
    context: {
      contextId,
      threadId: checkoutThreadId,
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

describe("App", () => {
  it("keeps the draft composer's chosen Project after a visit to Settings", async () => {
    const user = userEvent.setup();
    const projectApi = projects({ ...projectBootstrap(), availability: [] });
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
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
        folderlessThreadClient={chats()}
        checkoutThreadClient={await projectConversationCodes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    // Read again at each use: the list is drawn anew as the window's first reads land.
    const row = () => sidebar.getByRole("button", { name: /Older chat/ });
    await user.click(await sidebar.findByRole("button", { name: /Older chat/ }));
    await screen.findByRole("region", { name: "Workspace pane: Older chat" });
    // The thread's composer loads on demand and takes focus on mount. Under CI
    // load it came after Settings had given focus back, and took it.
    await act(() => vi.dynamicImportSettled());
    await screen.findByRole("textbox", { name: "Message" }, { timeout: 10_000 });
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
    // The background is drawn for what is on screen, and the panes are not: a
    // start screen under Settings would leave its own background behind it.
    const panes = () => document.querySelector("main.workspace");
    expect(panes()).toHaveAttribute("hidden");

    // Escape gives focus back to the control whose menu opened it.
    await leaveSettings(user);
    expect(settings()).toBeNull();
    expect(panes()).not.toHaveAttribute("hidden");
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
        folderlessThreadClient={chats()}
        checkoutThreadClient={await projectConversationCodes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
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
        folderlessThreadClient={chats()}
        checkoutThreadClient={await projectConversationCodes()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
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
          checkoutThreadClient={codesRecordingCreates()}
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
      // The draft itself, back on its page, without the list of Projects.
      expect(screen.queryByRole("dialog", { name: "Start a thread in" })).not.toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole("textbox", { name: "First message" })).toHaveFocus(),
      );
      expect(screen.queryByRole("region", { name: "Home" })).toBeNull();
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
        shellClient={client(checkoutShellBootstrap())}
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
    const shell = checkoutShellBootstrap();
    const key = `octant.thread.checkout.project-destination.${projectId}`;
    localStorage.removeItem(key);
    // A host seen for the first time reads as read; the thread moved after.
    createCheckoutThreadReadCursorStore().seedBaseline(0);
    try {
      render(
        <App
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          checkoutThreadClient={codeApi}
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
      // The initial checkout thread composer loads on demand and takes focus on mount.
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
            kind: THREAD_COMMAND.checkout.openProjectConversation,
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
        folderlessThreadClient={chats()}
        checkoutThreadClient={await projectConversationCodes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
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

  it("asks before it archives a Project of another kind than the thread in front", async () => {
    const user = userEvent.setup();
    const base = projectBootstrap();
    const papers = {
      ...base.active[0]!,
      id: "20000000-0000-4000-8000-0000000000aa",
      type: "work",
      name: "Board papers",
      binding: { canonicalRoot: "/Users/example/board-papers" },
      bindingRevisionId: "30000000-0000-4000-8000-0000000000aa",
    } as unknown as ProjectBootstrap["active"][number];
    writeThreadArrangement("projects", undefined, globalThis, "all");
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...base, active: [...base.active, papers] })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    const list = await screen.findByRole("navigation", { name: "Projects" });
    await user.click(
      await within(list).findByRole("button", { name: "Project actions for Board papers" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Archive Project" }));
    expect(await screen.findByRole("dialog", { name: "Archive Board papers?" })).toBeVisible();
  });

  it("pins a Project to the rail from its card, and the tile opens its conversation", async () => {
    const user = userEvent.setup();
    const codeApi = await projectConversationCodes();
    const shell = checkoutShellBootstrap();
    const shellApi = client({
      ...shell,
      settings: { ...shell.settings, sidebarCollapsedPresentation: "always" },
    });
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );
    const rail = await screen.findByRole("navigation", { name: "Destinations" });
    await user.click(within(rail).getByRole("button", { name: "Projects" }));
    expect(within(rail).queryByRole("button", { name: /^Octant/ })).toBeNull();

    await user.click(await screen.findByRole("button", { name: "Pin Octant to rail" }));
    expect(await screen.findByRole("button", { name: "Unpin Octant from rail" })).toBeVisible();
    await waitFor(() =>
      expect(shellApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "replace-settings",
          settings: expect.objectContaining({ sidebarPinnedProjects: [projectId] }),
        }),
      ),
    );
    // Pinning leaves the person on the Projects page.
    expect(codeApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.checkout.openProjectConversation }),
    );

    await user.click(await within(rail).findByRole("button", { name: /^Octant/ }));
    const work = await screen.findByRole("region", { name: "Project work" });
    // The Project's own coordinator is the one here: nothing in its
    // conversation starts another.
    expect(within(work).queryByRole("button", { name: "New coordinator" })).toBeNull();
  });

  it.each([false, true])(
    "lists a Project conversation's routine workers in the thread list only with Show workers on (%s)",
    async (sidebar) => {
      const codeApi = await projectConversationCodes();
      render(
        <App
          folderlessThreadClient={chats()}
          checkoutThreadClient={{
            ...codeApi,
            bootstrap: async () => {
              const bootstrap = await codeApi.bootstrap();
              return {
                ...bootstrap,
                runtime: [
                  {
                    threadId: checkoutThreadId,
                    executing: true,
                  },
                ],
                settings: {
                  ...bootstrap.settings,
                  coordinatorWorkerListing: { sidebar, board: false },
                },
              };
            },
            navigation: async () => {
              const nav = await codeApi.navigation();
              return {
                ...nav,
                runtime: [
                  {
                    threadId: checkoutThreadId,
                    executing: true,
                  },
                ],
              };
            },
          }}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(checkoutShellBootstrap())}
        />,
      );
      const list = await screen.findByRole("navigation", { name: "Projects" });
      await within(list).findByRole("button", { name: /Older chat/ });
      const worker = () => within(list).queryByRole("button", { name: /Fix updater retries/ });
      if (sidebar) await waitFor(() => expect(worker()).toBeVisible());
      else expect(worker()).toBeNull();
    },
  );

  it("keeps an awaiting Project conversation worker reachable in Activity Needs you even with Show workers off", async () => {
    const codeApi = await projectConversationCodes();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={{
          ...codeApi,
          bootstrap: async () => {
            const bootstrap = await codeApi.bootstrap();
            return {
              ...bootstrap,
              settings: {
                ...bootstrap.settings,
                coordinatorWorkerListing: { sidebar: false, board: false },
              },
            };
          },
        }}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    const list = await screen.findByRole("navigation", { name: "Projects" });
    const worker = await within(list).findByRole("button", { name: /Fix updater retries/ });
    expect(worker).toBeVisible();
    expect(worker).toHaveAccessibleName(/Octant/);
    expect(worker).toHaveAccessibleName(/Coordinator: Project conversation/);
    expect(worker).toHaveAccessibleName(/Needs you: input/);
  });

  it("opens an untouched Work Project conversation explicitly from its Projects shortcut without creating a thread on render", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("octant.sidebar.activity-view.v1.work", "off");
    window.localStorage.setItem("octant.sidebar.activity-view.v1.all", "off");
    const conversation = decodeThreadWithFolderGrant({
      id: folderThreadId,
      projectId: folderProjectId,
      title: "Strategy Docs",
      lifecycle: "active",
      providerInstanceId: "90000000-0000-4000-8000-000000000001" as never,
      modelId: "gpt-5" as never,
      bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
      workingDirectory: "." as never,
      version: 1,
      createdAt: "2026-07-26T09:30:00.000Z" as never,
      updatedAt: "2026-07-26T09:30:00.000Z" as never,
    });
    let openedConversation = false;
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({
        threads: openedConversation ? [conversation] : [],
        ...(openedConversation ? { projectConversationIds: [conversation.id] } : {}),
      })),
      navigation: vi.fn(async () => ({
        threads: openedConversation ? [conversation] : [],
        ...(openedConversation ? { projectConversationIds: [conversation.id] } : {}),
      })),
      thread: vi.fn(async () => ({
        thread: conversation,
        turns: [],
        permissions: [],
        questions: [],
      })),
      execute: vi.fn(async (command: { readonly kind: string }) => {
        if (command.kind === THREAD_COMMAND.folder.openProjectConversation) {
          openedConversation = true;
          return { kind: "work-project-conversation-opened", thread: conversation };
        }
        return { kind: "ok" };
      }),
    };
    const folderTurnClient = {
      startFirstTurn: vi.fn(),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: folderThreadId, turns: [] })),
    };

    try {
      render(
        <App
          folderThreadClient={folderThreadClient as never}
          folderTurnClient={folderTurnClient as never}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={folderProjects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(workShellBootstrap())}
        />,
      );

      const list = await screen.findByRole("navigation", { name: "Projects" });
      const shortcut = await within(list).findByRole("button", { name: /Project conversation/ });
      expect(shortcut).toHaveAttribute(
        "data-project-conversation-shortcut",
        String(folderProjectId),
      );
      // Rendering the sidebar must never create, mutate, or run a thread.
      expect(folderThreadClient.execute).not.toHaveBeenCalled();
      expect(folderTurnClient.startFirstTurn).not.toHaveBeenCalled();

      // Opening the Work Project opens Overview without creating or opening its conversation.
      await user.click(
        within(list).getByRole("button", { name: "Project actions for Strategy Docs" }),
      );
      await user.click(await screen.findByRole("menuitem", { name: "Open Project" }));
      expect(await screen.findByRole("region", { name: "Project overview" })).toBeVisible();
      expect(folderThreadClient.execute).not.toHaveBeenCalled();
      expect(folderTurnClient.startFirstTurn).not.toHaveBeenCalled();

      // Clicking the shortcut explicitly opens the permanent Project conversation pane even though Work defaults to Overview.
      await user.click(shortcut);
      await waitFor(() =>
        expect(folderThreadClient.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: THREAD_COMMAND.folder.openProjectConversation,
            projectId: folderProjectId,
          }),
        ),
      );
      expect(
        await screen.findByRole("region", { name: "Workspace pane: Strategy Docs" }),
      ).toBeVisible();
      expect(screen.queryByText(/Could not open Strategy Docs/i)).toBeNull();
      expect(folderTurnClient.startFirstTurn).not.toHaveBeenCalled();
    } finally {
      window.localStorage.removeItem("octant.sidebar.activity-view.v1.work");
      window.localStorage.removeItem("octant.sidebar.activity-view.v1.all");
    }
  });

  it("keeps rail-pinned Code Project openable, active draft intact, and board worker preference preserved when toggling sidebar filters", async () => {
    const user = userEvent.setup();
    const codeApi = await projectConversationCodes();
    const shellApi = client({
      ...checkoutShellBootstrap(),
      settings: {
        ...checkoutShellBootstrap().settings,
        sidebarCollapsedPresentation: "always",
        sidebarPinnedProjects: [projectId],
      },
    });
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={{
          ...codeApi,
          bootstrap: async () => {
            const bootstrap = await codeApi.bootstrap();
            return {
              ...bootstrap,
              settings: {
                ...bootstrap.settings,
                coordinatorWorkerListing: { sidebar: false, board: true },
              },
            };
          },
        }}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shellApi}
      />,
    );

    const list = await screen.findByRole("navigation", { name: "Projects" });
    // Used Project conversation appears in Activity under Octant.
    const convRow = await within(list).findByRole("button", {
      name: /Project conversation, Octant/,
    });
    expect(convRow).toBeVisible();

    // Type an unsent draft in the active thread composer.
    const composer = await screen.findByRole("textbox", { name: /Follow-up message|Message/ });
    await user.type(composer, "Keep this draft safe");

    // Hide Project conversations and toggle inline Show workers in sidebar via the filter menu.
    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    const filterButton = within(sidebar).getByRole("button", {
      name: /^(Project view filters|Thread list view)/,
    });
    await user.click(filterButton);
    await user.click(
      await screen.findByRole("menuitemcheckbox", { name: "Project conversations" }),
    );
    await waitFor(() =>
      expect(
        within(list).queryByRole("button", { name: /Project conversation, Octant/ }),
      ).toBeNull(),
    );

    // Active pane draft stays intact after hiding Project conversations.
    expect(composer).toHaveValue("Keep this draft safe");

    // Inline Show workers in sidebar updates only sidebar without discarding board: true!
    // The filter menu stays open after toggling a checkbox item; click directly if still open.
    if (screen.queryByRole("menuitemcheckbox", { name: "Show workers in sidebar" }) === null) {
      await user.click(filterButton);
    }
    await user.click(
      await screen.findByRole("menuitemcheckbox", { name: "Show workers in sidebar" }),
    );
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.checkout.updateSettings,
          coordinatorWorkerListing: { sidebar: true, board: true },
        }),
      ),
    );

    // Rail-pinned Code Project still opens its permanent conversation directly even while sidebar hides it!
    const rail = await screen.findByRole("navigation", { name: "Destinations" });
    await user.click(within(rail).getByRole("button", { name: /^Octant/ }));
    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.checkout.openProjectConversation,
          projectId,
        }),
      ),
    );
  });

  it("pins and unpins a used Code Project conversation in Activity across reload and filter hide/restore independently of the icon rail", async () => {
    const user = userEvent.setup();
    const baseApi = await projectConversationCodes();
    const initialBoot = await baseApi.bootstrap();
    const initialNav = await baseApi.navigation();
    const conversationId = "00000000-0000-4000-8000-000000000891";
    let storedThreads = [...initialBoot.threads];
    const execute = vi.fn<CheckoutThreadClient["execute"]>(async (command, signal) => {
      if (command.kind === THREAD_COMMAND.checkout.pin && command.threadId === conversationId) {
        const current = storedThreads.find((row) => String(row.id) === conversationId);
        if (current === undefined) throw new Error("Missing conversation thread");
        const { pinned: _old, ...rest } = current;
        const updated = {
          ...rest,
          ...(command.pinned ? { pinned: true as const } : {}),
          version: (current.version + 1) as typeof current.version,
        };
        storedThreads = storedThreads.map((row) =>
          String(row.id) === conversationId ? updated : row,
        );
        return { kind: "thread-updated", thread: updated };
      }
      return baseApi.execute(command, signal);
    });
    const codeApi: CheckoutThreadClient = {
      ...baseApi,
      bootstrap: async () => ({ ...initialBoot, threads: storedThreads }),
      navigation: async () => ({ ...initialNav, threads: storedThreads }),
      thread: async (id) => {
        const view = await baseApi.thread(id);
        const stored = storedThreads.find((row) => row.id === id);
        return stored === undefined ? view : { ...view, thread: stored };
      },
      execute,
    };
    const shellApi = client(checkoutShellBootstrap());
    const renderApp = () =>
      render(
        <App
          folderlessThreadClient={chats()}
          checkoutThreadClient={codeApi}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={shellApi}
        />,
      );

    const firstMount = renderApp();
    try {
      const list = await screen.findByRole("navigation", { name: "Projects" });
      // Starts unpinned in Activity (no Pinned section yet).
      const convRow = await within(list).findByRole("button", {
        name: /Project conversation, Octant/,
      });
      expect(within(list).queryByRole("region", { name: /Pinned/ })).toBeNull();
      const convWrapper = convRow.closest(".activity-nav__row");
      expect(convWrapper).not.toBeNull();

      // 1. Pin via real command flow.
      await user.click(
        within(convWrapper as HTMLElement).getByRole("button", { name: "Pin thread" }),
      );
      await waitFor(() =>
        expect(execute).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: THREAD_COMMAND.checkout.pin,
            threadId: conversationId,
            pinned: true,
          }),
        ),
      );
      await waitFor(() => {
        const pinnedGroup = within(list).getByRole("region", { name: /Pinned/ });
        expect(
          within(pinnedGroup).getByRole("button", { name: /Project conversation, Octant/ }),
        ).toBeVisible();
      });

      // Rail pins were never modified by pinning the conversation in Activity.
      expect(shellApi.execute).not.toHaveBeenCalledWith(
        expect.objectContaining({
          settings: expect.objectContaining({ sidebarPinnedProjects: expect.anything() }),
        }),
      );

      // 2. Reload (unmount & fresh mount against persisted state) keeps the pin.
      firstMount.unmount();
      const secondMount = renderApp();
      try {
        const reloadedList = await screen.findByRole("navigation", { name: "Projects" });
        await waitFor(() => {
          const pinnedGroup = within(reloadedList).getByRole("region", { name: /Pinned/ });
          expect(
            within(pinnedGroup).getByRole("button", { name: /Project conversation, Octant/ }),
          ).toBeVisible();
        });

        // 3. Hide via sidebar filter and restore: Activity pin stays intact.
        const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
        const filterButton = within(sidebar).getByRole("button", {
          name: /^(Project view filters|Thread list view)/,
        });
        await user.click(filterButton);
        await user.click(
          await screen.findByRole("menuitemcheckbox", { name: "Project conversations" }),
        );
        await waitFor(() =>
          expect(
            within(reloadedList).queryByRole("button", { name: /Project conversation, Octant/ }),
          ).toBeNull(),
        );
        if (screen.queryByRole("menuitemcheckbox", { name: "Project conversations" }) === null) {
          await user.click(filterButton);
        }
        await user.click(
          await screen.findByRole("menuitemcheckbox", { name: "Project conversations" }),
        );
        await user.keyboard("{Escape}");
        await waitFor(() => {
          const pinnedGroup = within(reloadedList).getByRole("region", { name: /Pinned/ });
          expect(
            within(pinnedGroup).getByRole("button", { name: /Project conversation, Octant/ }),
          ).toBeVisible();
        });

        // 4. Unpin via real command flow moves the conversation back out of Pinned.
        const pinnedConv = within(
          within(reloadedList).getByRole("region", { name: /Pinned/ }),
        ).getByRole("button", { name: /Project conversation, Octant/ });
        const pinnedWrapper = pinnedConv.closest(".activity-nav__row");
        expect(pinnedWrapper).not.toBeNull();
        await user.click(
          within(pinnedWrapper as HTMLElement).getByRole("button", { name: "Unpin thread" }),
        );
        await waitFor(() =>
          expect(execute).toHaveBeenCalledWith(
            expect.objectContaining({
              kind: THREAD_COMMAND.checkout.pin,
              threadId: conversationId,
              pinned: false,
            }),
          ),
        );
        await waitFor(() => {
          expect(within(reloadedList).queryByRole("region", { name: /Pinned/ })).toBeNull();
          expect(
            within(reloadedList).getByRole("button", { name: /Project conversation, Octant/ }),
          ).toBeVisible();
        });
      } finally {
        secondMount.unmount();
      }
    } finally {
      window.localStorage.removeItem("octant.sidebar.coordinator-visibility.v1");
    }
  });

  it("recovers from an unavailable default Project conversation only when explicitly retried", async () => {
    const user = userEvent.setup();
    const codeApi = await projectConversationCodes();
    let available = false;
    const openConversation = vi.fn();
    const execute: CheckoutThreadClient["execute"] = async (command, signal) => {
      if (command.kind === THREAD_COMMAND.checkout.openProjectConversation) {
        openConversation();
        if (!available) throw new Error("Project checkout is unavailable.");
      }
      return codeApi.execute(command, signal);
    };
    const key = `octant.thread.checkout.project-destination.${projectId}`;
    localStorage.removeItem(key);
    try {
      render(
        <App
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          checkoutThreadClient={{ ...codeApi, execute }}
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
    const shellApi = client(checkoutShellBootstrap());

    render(
      <App
        checkoutThreadClient={codes()}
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
        shellClient={client(checkoutShellBootstrap())}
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

  it("floats Environment over the thread when the person opens a tool beside it", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
    // A tool beside the thread takes the room: the card floats over the thread.
    await openFromPanelAdd(user, "Files");
    const files = await screen.findByRole("region", { name: "Files" });
    expect(shell).toHaveClass("shell--wide-context-open");
    expect(screen.getByRole("region", { name: "Environment" })).toBe(card);
    await waitFor(() => expect(card).toHaveAttribute("data-placement", "over"));
    expect(card).toBeVisible();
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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

    // The card is the thread's own: hiding the panel leaves it, and a card the
    // person closed does not come back with the panel.
    await user.click(screen.getByRole("button", { name: "Hide side panel" }));
    expect(screen.getByRole("region", { name: "Environment" })).toBeVisible();
    expect(shell).not.toHaveClass("shell--wide-context-open");
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();
    await waitFor(() => expect(paneHeaderButton("Show side panel")).toHaveFocus());
    await user.click(environmentButton());
    await user.click(paneHeaderButton("Show side panel"));
    expect(await screen.findByRole("region", { name: "Files" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
    await user.click(paneHeaderButton("Hide side panel"));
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
          checkoutThreadClient={codes()}
          contextClient={contextClient()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(checkoutShellBootstrap())}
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
          threadId: checkoutThreadId,
          executing: false,
          ...(awaitingInput
            ? { awaitingInput: true as const, awaitingKind: "user-input" as const }
            : {}),
        },
      ];
      const codeApi: CheckoutThreadClient = {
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
          threadId === checkoutThreadId
            ? decodeCheckoutThreadFollowUpView({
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
          checkoutThreadClient={codeApi}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projectApi}
          projectWindowCapability={projectWindowCapability}
          shellClient={client(checkoutShellBootstrap())}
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
        threadId: checkoutThreadId,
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
          threadId: checkoutThreadId,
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
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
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

  it("routes menu-bar search, provider setup and Inbox through the window's own controls", async () => {
    const user = userEvent.setup();
    let select: (target: MenuBarTask) => void = () => undefined;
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
      subscribeMenuBarTask: (listener) => {
        select = listener;
        return () => undefined;
      },
    };
    render(
      <App
        hostBridge={hostBridge}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        providerClient={providers()}
        shellClient={client(bootstrap())}
      />,
    );
    await screen.findByRole("complementary", { name: "Octant sidebar" });

    act(() => select({ destination: "search-threads" }));
    const dialog = await screen.findByRole("dialog", { name: "Search threads" });
    const query = within(dialog).getByRole("combobox", { name: "Search threads" });
    await waitFor(() => expect(query).toHaveFocus());
    act(() => select({ destination: "providers" }));
    expect(query).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Settings" })).toBeNull();

    act(() => select({ destination: "providers" }));
    expect(await screen.findByRole("tab", { name: "Providers & Models" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    act(() => select({ destination: "inbox" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Settings" })).toBeNull();
  });

  it("opens the menu-bar chat without raising the workspace, then expands the same Navigator", async () => {
    let select: (task: MenuBarTask) => void = () => undefined;
    const showMenuBarWindow = vi.fn(async () => {});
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
      showMenuBarWindow,
      subscribeMenuBarTask: (listener) => {
        select = listener;
        return () => undefined;
      },
    };
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const child = frame.contentWindow;
    if (!child) throw new Error("Missing Navigator panel");
    const close = vi.spyOn(child, "close").mockImplementation(() => {});
    const popup = vi.spyOn(window, "open").mockReturnValueOnce(child).mockReturnValue(null);
    try {
      const { navigatorAssistantClient } = zenWindow();
      render(
        <App
          hostBridge={hostBridge}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          navigatorAssistantClient={navigatorAssistantClient}
          providerClient={providers()}
          shellClient={client(bootstrap())}
        />,
      );
      await screen.findByRole("complementary", { name: "Octant sidebar" });
      act(() => select({ destination: "quick-navigator" }));
      const panel = within(child.document.body);
      const expand = await panel.findByRole("button", { name: "Open in Octant" });
      expect(popup).toHaveBeenCalledExactlyOnceWith("", "octant-navigator-quick-chat", "popup=yes");
      expect(showMenuBarWindow).not.toHaveBeenCalled();
      expect(screen.queryByRole("heading", { name: "Navigator" })).toBeNull();
      fireEvent.click(expand);
      expect(await screen.findByRole("heading", { name: "Navigator" })).toBeVisible();
      expect(close).toHaveBeenCalledOnce();
      expect(showMenuBarWindow).toHaveBeenCalledOnce();
      act(() => select({ destination: "quick-navigator" }));
      expect(showMenuBarWindow).toHaveBeenCalledTimes(2);
    } finally {
      popup.mockRestore();
      close.mockRestore();
      frame.remove();
    }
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
    const shellApi = client(folderlessShellBootstrap());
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
      shellClient: client(folderlessShellBootstrap()),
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

  it("opens the exact checkout thread carried by an Electron Project-window target", async () => {
    const shellApi = client(bootstrap());
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      initialProjectTarget: {
        kind: "project-thread",
        projectId: String(projectId),
        mode: "code",
        threadId: String(checkoutThreadId),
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
        checkoutThreadClient={codes()}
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
            command.operation.surface.kind === "thread" &&
            String(command.operation.surface.threadId) === String(checkoutThreadId),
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
        threadId: String(checkoutThreadId),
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
        checkoutThreadClient={codes()}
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
          command.operation.surface.kind === "thread" &&
          String(command.operation.surface.threadId) === String(checkoutThreadId),
      ),
    ).toBe(false);
  });

  it("does not report usable interaction while Chat navigation is ready but the workspace is still loading", async () => {
    const shell = deferred<ShellBootstrap>();
    const value = folderDraftShellBootstrap();
    const folderlessApi = chats();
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
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={shellApi}
      />,
    );
    try {
      await waitFor(() => expect(folderlessApi.navigation).toHaveResolvedTimes(1));
      await act(painted);
      expect(folderlessApi.bootstrap).not.toHaveBeenCalled();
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
    const readyCheckoutThreadBootstrap = await codeApi.bootstrap();
    const readyCheckoutThread = await codeApi.thread(checkoutThreadId);
    const checkoutThreadBootstrap =
      deferred<Awaited<ReturnType<CheckoutThreadClient["bootstrap"]>>>();
    const checkoutThread = deferred<Awaited<ReturnType<CheckoutThreadClient["thread"]>>>();
    codeApi.bootstrap = vi.fn(() => checkoutThreadBootstrap.promise);
    codeApi.thread = vi.fn(() => checkoutThread.promise);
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
        checkoutThreadClient={codeApi}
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
    // New thread stands beside Search, outside the window drag region.
    const searchToggle = within(sidebar).getByRole("button", { name: "Search threads" });
    expect(searchToggle).toBeVisible();
    expect(searchToggle).toHaveClass("window-no-drag");
    const create = within(sidebar).getByRole("button", { name: "New thread" });
    expect(create).toBeVisible();
    expect(create).not.toHaveAttribute("aria-haspopup");
    expect(searchToggle.closest(".sidebar__primary-actions")).toContainElement(create);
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
      checkoutThreadBootstrap.resolve(readyCheckoutThreadBootstrap);
      checkoutThread.resolve(readyCheckoutThread);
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

  it("lists an archived text thread the host search reports in the Archived group", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    vi.mocked(folderlessApi.search).mockResolvedValue([archivedFolderlessThread()]);
    render(
      <App
        folderlessThreadClient={folderlessApi}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );

    await openThreadSearchFromPalette(user);
    await user.type(screen.getByRole("combobox", { name: "Search threads" }), "Retired");

    // The Chat bootstrap is deliberately active-only, so the Archived group can
    // only ever be filled by the host's own lifecycle-spanning thread search.
    const archived = await screen.findByRole("group", { name: "Archived" });
    expect(within(archived).getByRole("option", { name: /Retired chat/ })).toBeVisible();
    expect(folderlessApi.search).toHaveBeenCalledWith("Retired");
  });

  it("never reports a loading or unavailable archived listing as an empty Archived group", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    const pending = deferred<ReadonlyArray<ThreadWithoutFolder>>();
    vi.mocked(folderlessApi.search).mockReturnValue(pending.promise);
    render(
      <App
        folderlessThreadClient={folderlessApi}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        folderThreadClient={emptyFolderThreads()}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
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
    const bound = checkoutShellBootstrap();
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
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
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
            surface: expect.objectContaining({ threadId: checkoutThreadId }),
          }),
        }),
      ),
    );
  });

  it("opens the Canvas itself, in its thread's mode and Project, from a Canvas search hit", async () => {
    const user = userEvent.setup();
    const canvasId = "00000000-0000-4000-8000-0000000009c1";
    const shellApi = client(checkoutShellBootstrap());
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
              threadId: checkoutThreadId,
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
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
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
    expect(hit).toHaveTextContent("Artifact");
    await user.click(hit);

    await waitFor(() =>
      expect(JSON.stringify(vi.mocked(shellApi.execute).mock.calls)).toContain(canvasId),
    );
    expect(JSON.stringify(vi.mocked(shellApi.execute).mock.calls)).toContain("Launch plan");
  });

  it.each(["chat", "work", "code"] as const)(
    "navigates from a different thread to the owning %s thread, reveals the target turn, and selects the saved visual without opening a standalone Canvas",
    async (targetMode) => {
      const user = userEvent.setup();
      const targetCodeThreadId = decodeThreadId("00000000-0000-4000-8000-0000000009e1");
      const earlierTurnId = "00000000-0000-4000-8000-0000000009d0";
      const targetTurnId = "00000000-0000-4000-8000-0000000009d1";
      const otherCanvasId = "00000000-0000-4000-8000-0000000009c1";
      const targetCanvasId = "00000000-0000-4000-8000-0000000009c2";
      const nowIso = "2026-11-15T10:00:00.000Z";
      const earlierIso = "2026-11-15T09:50:00.000Z";

      const targetThreadId =
        targetMode === "chat"
          ? oldFolderlessThreadId
          : targetMode === "work"
            ? folderThreadId
            : targetCodeThreadId;
      const targetTitle =
        targetMode === "chat"
          ? "Older chat"
          : targetMode === "work"
            ? "Draft brief"
            : "Budget review";
      const targetReplyText = `Budget reply in ${targetMode}`;

      // Start on a DIFFERENT thread ("Controller foundation", checkoutThreadId) in every case.
      const shellApi = client(checkoutShellBootstrap());
      const baseCodes = codes();
      const baseBootstrap = await baseCodes.bootstrap();
      const startingCodeThread = baseBootstrap.threads[0];
      if (startingCodeThread === undefined) throw new Error("Expected starting checkout thread");
      const destinationCodeThread = decodeThreadWithCheckout({
        ...startingCodeThread,
        id: targetCodeThreadId,
        title: "Budget review",
      });
      const baseView = await baseCodes.thread(checkoutThreadId);
      const codeTurnPromptId = "60000000-0000-4000-8000-0000000009a1";
      const codeTurnReplyId = "60000000-0000-4000-8000-0000000009a2";
      const checkoutApi: CheckoutThreadClient = {
        ...baseCodes,
        bootstrap: vi.fn(async () => ({
          ...baseBootstrap,
          threads: [startingCodeThread, destinationCodeThread],
        })),
        navigation: vi.fn(async () =>
          decodeCheckoutThreadNavigation({
            threads: [startingCodeThread, destinationCodeThread],
            activity: [],
          }),
        ),
        thread: vi.fn(async (requestedId) =>
          String(requestedId) === String(targetCodeThreadId)
            ? { ...baseView, thread: destinationCodeThread }
            : baseView,
        ),
        conversation: vi.fn(async (requestedId) => {
          if (String(requestedId) !== String(targetCodeThreadId)) {
            return {
              version: 3 as const,
              threadId: requestedId,
              turns: [],
              nextCursor: 0,
              hasMore: false,
            };
          }
          return {
            version: 3 as const,
            threadId: requestedId,
            turns: [
              decodeCheckoutConversationTurn({
                operationId: earlierTurnId,
                checkoutId: startingCodeThread.checkoutId,
                providerInstanceId: "50000000-0000-4000-8000-000000000001",
                modelId: "model-a",
                sessionId: "80000000-0000-4000-8000-000000000051",
                prompt: {
                  contentId: "60000000-0000-4000-8000-0000000009a0",
                  digest: "a".repeat(64),
                  byteLength: 14,
                },
                assistant: [],
                status: "completed",
                startedAt: earlierIso,
                updatedAt: earlierIso,
              }),
              decodeCheckoutConversationTurn({
                operationId: targetTurnId,
                checkoutId: startingCodeThread.checkoutId,
                providerInstanceId: "50000000-0000-4000-8000-000000000001",
                modelId: "model-a",
                sessionId: "80000000-0000-4000-8000-000000000052",
                prompt: {
                  contentId: codeTurnPromptId,
                  digest: "b".repeat(64),
                  byteLength: 14,
                },
                assistant: [
                  {
                    contentId: codeTurnReplyId,
                    digest: "c".repeat(64),
                    byteLength: targetReplyText.length,
                  },
                ],
                status: "completed",
                startedAt: nowIso,
                updatedAt: nowIso,
              }),
            ],
            nextCursor: 2,
            hasMore: false,
          };
        }),
        operationContent: vi.fn(async (_threadId, _operationId, contentId) =>
          new TextEncoder().encode(
            String(contentId) === codeTurnReplyId ? targetReplyText : "Show monthly 60",
          ),
        ),
      };

      const baseChats = chats();
      const chatUserRef1 = "60000000-0000-4000-8000-0000000009b0";
      const chatUserRef2 = "60000000-0000-4000-8000-0000000009b1";
      const chatReplyRef2 = "60000000-0000-4000-8000-0000000009b2";
      const folderlessApi = {
        ...baseChats,
        thread: vi.fn(async () => {
          const baseThread = (await baseChats.bootstrap()).threads[0]!;
          return decodeFolderlessThreadView({
            thread: baseThread,
            lastSequence: 2,
            turns: [
              {
                id: earlierTurnId,
                threadId: oldFolderlessThreadId,
                sequence: 1,
                userMessageRef: {
                  contentId: chatUserRef1,
                  digest: "a".repeat(64),
                  byteLength: 12,
                },
                attachmentIds: [],
                attempts: [],
                createdAt: earlierIso,
              },
              {
                id: targetTurnId,
                threadId: oldFolderlessThreadId,
                sequence: 2,
                userMessageRef: {
                  contentId: chatUserRef2,
                  digest: "b".repeat(64),
                  byteLength: 15,
                },
                attachmentIds: [],
                attempts: [
                  {
                    id: "70000000-0000-4000-8000-0000000009b1",
                    turnId: targetTurnId,
                    threadId: oldFolderlessThreadId,
                    providerInstanceId: "10000000-0000-4000-8000-000000000001",
                    providerSessionId: "20000000-0000-4000-8000-000000000001",
                    modelId: "model-a",
                    contextManifestId: "30000000-0000-4000-8000-000000000001",
                    outcome: "completed",
                    responseRefs: [
                      {
                        contentId: chatReplyRef2,
                        digest: "c".repeat(64),
                        byteLength: targetReplyText.length,
                      },
                    ],
                    citationIds: [],
                    createdAt: nowIso,
                    updatedAt: nowIso,
                  },
                ],
                createdAt: nowIso,
              },
            ],
            contents: [
              {
                contentId: chatUserRef1,
                role: "user",
                body: "Earlier note",
                digest: "a".repeat(64),
                byteLength: 12,
              },
              {
                contentId: chatUserRef2,
                role: "user",
                body: "Show monthly 60",
                digest: "b".repeat(64),
                byteLength: 15,
              },
              {
                contentId: chatReplyRef2,
                role: "assistant",
                body: targetReplyText,
                digest: "c".repeat(64),
                byteLength: targetReplyText.length,
              },
            ],
            attachments: [],
            citations: [],
            workItems: [],
            workListVersion: 0,
            followUpVersion: 0,
          });
        }),
      };

      const workThread = decodeThreadWithFolderGrant({
        id: folderThreadId,
        projectId: folderProjectId,
        title: "Draft brief",
        lifecycle: "active",
        providerInstanceId: "50000000-0000-4000-8000-000000000001" as never,
        modelId: "model-a" as never,
        bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
        workingDirectory: "." as never,
        version: 1,
        createdAt: earlierIso as never,
        updatedAt: nowIso as never,
      });
      const workTurns = [
        {
          requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
          threadId: folderThreadId,
          turnId: earlierTurnId,
          projectId: folderProjectId,
          authority: {
            hostId: "local",
            projectId: folderProjectId,
            bindingRevisionId: "30000000-0000-4000-8000-000000000001",
            workingDirectory: ".",
            confinementPosture: "project-root-confined",
            providerInstanceId: "50000000-0000-4000-8000-000000000001",
            modelId: "model-a",
          },
          status: "completed",
          prompt: "Earlier note",
          transcript: [
            { role: "user", text: "Earlier note" },
            { role: "assistant", text: "Earlier reply" },
          ],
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
          acceptedAt: earlierIso,
          updatedAt: earlierIso,
        },
        {
          requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
          threadId: folderThreadId,
          turnId: targetTurnId,
          projectId: folderProjectId,
          authority: {
            hostId: "local",
            projectId: folderProjectId,
            bindingRevisionId: "30000000-0000-4000-8000-000000000001",
            workingDirectory: ".",
            confinementPosture: "project-root-confined",
            providerInstanceId: "50000000-0000-4000-8000-000000000001",
            modelId: "model-a",
          },
          status: "completed",
          prompt: "Show monthly 60",
          transcript: [
            { role: "user", text: "Show monthly 60" },
            { role: "assistant", text: targetReplyText },
          ],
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
          acceptedAt: nowIso,
          updatedAt: nowIso,
        },
      ];
      const folderThreadClient = {
        bootstrap: vi.fn(async () => ({ threads: [workThread] })),
        navigation: vi.fn(async () => ({ threads: [workThread], activity: [], runtime: [] })),
        execute: vi.fn(),
      };
      const folderTurnClient = {
        startFirstTurn: vi.fn(),
        lookupFirstTurn: vi.fn(),
        cancelFirstTurn: vi.fn(),
        transcript: vi.fn(async () =>
          decodeFolderThreadTranscript({ threadId: folderThreadId, turns: workTurns }),
        ),
        transcriptWindow: vi.fn(async () =>
          decodeFolderThreadTranscriptWindow({
            version: 1,
            threadId: folderThreadId,
            turns: workTurns,
            liveCursor: 0,
            hasEarlier: false,
            hasLater: false,
          }),
        ),
      };

      const makeVisualCard = (cardCanvasId: string, cardTitle: string) => ({
        schemaVersion: 1 as const,
        kind: "canvas-reference-card" as const,
        cardId: cardCanvasId,
        canvasId: cardCanvasId,
        versionId: "20000000-0000-4000-8000-000000000003",
        title: cardTitle,
        presentation: "inline" as const,
        scope: {
          hostId: "local",
          mode: targetMode,
          workspace:
            targetMode === "chat"
              ? { kind: "chat-virtual" as const, projectId: null }
              : targetMode === "work"
                ? {
                    kind: "work-root" as const,
                    projectId: folderProjectId,
                    rootId: "33333333-3333-4333-8333-333333333333",
                  }
                : {
                    kind: "code-checkout" as const,
                    projectId,
                    checkoutId: "40000000-0000-4000-8000-000000000001",
                  },
        },
        originThreadId: targetThreadId,
        visualTurnId: targetTurnId,
        canvasCreatedAt: nowIso,
        status: "ready" as const,
        authority: {
          filesystem: false,
          shell: false,
          git: false,
          network: false,
          tools: true,
          subagents: false,
          executionPolicy: "plan" as const,
          permissionPersistence: "current-session" as const,
        },
        actorId: "99999999-9999-4999-8999-999999999999",
        providerInstanceId: "50000000-0000-4000-8000-000000000001",
        modelId: "model-a",
        createdAt: nowIso,
        actionCount: 0,
      });

      const canvasApi = {
        ...createLazyCanvasClient({
          baseUrl: "http://127.0.0.1:13773",
          fetch: globalThis.fetch,
          windowCapability: projectWindowCapability,
        }),
        threadReferenceCards: vi.fn(async (scope: { readonly threadId: string }) => ({
          cards:
            scope.threadId === String(targetThreadId)
              ? [
                  makeVisualCard(otherCanvasId, "Earlier visual"),
                  makeVisualCard(targetCanvasId, "Budget visual"),
                ]
              : [],
        })),
        get: vi.fn(async (requestedCanvasId: string) => {
          const title =
            String(requestedCanvasId) === targetCanvasId ? "Budget visual" : "Earlier visual";
          return {
            kind: "ready" as const,
            version: {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              canvasId: requestedCanvasId,
              versionId: "20000000-0000-4000-8000-000000000003",
              sequence: 1,
              definition: {
                schemaVersion: CANVAS_SCHEMA_VERSION,
                title,
                presentation: "inline" as const,
                blocks: [
                  {
                    blockId: "inline-visual",
                    schemaVersion: 32,
                    kind: "design" as const,
                    title,
                    size: "document" as const,
                    theme: "workspace" as const,
                    runsScript: true,
                    frames: [
                      {
                        frameId: "page",
                        title,
                        customSize: { width: 728, height: 480 },
                        html: `<p>${title} Monthly 60</p>`,
                      },
                    ],
                  },
                ],
                provenance: {
                  actor: {
                    kind: "agent" as const,
                    actorId: "99999999-9999-4999-8999-999999999999",
                  },
                  originThreadId: targetThreadId,
                  originMode: targetMode,
                  createdAt: nowIso,
                },
              },
              createdBy: {
                kind: "agent" as const,
                actorId: "99999999-9999-4999-8999-999999999999",
              },
              createdAt: nowIso,
            },
          };
        }),
        runDesign: vi.fn(async () => ({
          kind: "ready" as const,
          url: "http://127.0.0.1:13773/api/canvas/design-page?ticket=t",
        })),
      } as unknown as CanvasClient;

      const baseProjects = projectBootstrap();
      const combinedProjects = projects({
        active: [
          ...baseProjects.active,
          {
            id: folderProjectId,
            type: "work",
            name: "Strategy Docs",
            lifecycle: "active",
            pinned: true,
            rank: "1/1" as ProjectBootstrap["active"][number]["rank"],
            version: 1 as ProjectBootstrap["active"][number]["version"],
            createdAt: earlierIso as ProjectBootstrap["active"][number]["createdAt"],
            updatedAt: nowIso as ProjectBootstrap["active"][number]["updatedAt"],
            binding: { canonicalRoot: "/Users/example/Documents/strategy-docs" },
            bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
          } as ProjectBootstrap["active"][number],
        ],
        archived: [],
        availability: [
          ...baseProjects.availability,
          {
            projectId: folderProjectId,
            status: "available",
            observedAt: nowIso as never,
          } as ProjectBootstrap["availability"][number],
        ],
        memory: [],
      });

      const baseHit = {
        threadId: targetThreadId,
        field: "canvas" as const,
        canvasId: targetCanvasId as never,
        canvasTitle: "Budget visual",
        title: targetTitle,
        lifecycle: "active" as const,
        updatedAt: nowIso as never,
        snippet: "Monthly 60",
      };
      const searchHit =
        targetMode === "chat"
          ? { ...baseHit, mode: "chat" as const, turnId: targetTurnId as never }
          : targetMode === "work"
            ? {
                ...baseHit,
                mode: "work" as const,
                projectId: folderProjectId,
                turnId: targetTurnId as never,
              }
            : {
                ...baseHit,
                mode: "code" as const,
                projectId,
                operationId: targetTurnId as never,
              };
      const threadSearchClient = {
        search: vi.fn(async () => ({
          status: "ready" as const,
          search: {
            query: "Monthly 60",
            scope: "all" as const,
            truncated: false,
            unavailable: [],
            hits: [searchHit],
          },
        })),
        findInThread: vi.fn(async () => ({
          status: "ready" as const,
          find: {
            query: "Monthly 60",
            scope: targetMode,
            truncated: false,
            unavailable: [],
            hits: [
              {
                ...searchHit,
                canvasId: otherCanvasId as never,
                canvasTitle: "Earlier visual",
              },
              searchHit,
            ],
          },
        })),
      };

      render(
        <App
          canvasClient={canvasApi}
          checkoutThreadClient={checkoutApi}
          folderThreadClient={folderThreadClient as never}
          folderTurnClient={folderTurnClient as never}
          folderlessThreadClient={folderlessApi}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={combinedProjects}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={shellApi}
          threadSearchClient={threadSearchClient}
        />,
      );

      // Verify we start in a DIFFERENT thread ("Controller foundation"), not the target thread.
      expect(
        await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
      ).toBeVisible();

      await openThreadSearchFromPalette(user);
      await user.type(screen.getByRole("combobox", { name: "Search threads" }), "Monthly 60");
      const hit = await screen.findByRole("option", { name: /Monthly 60/ });
      await user.click(hit);

      // Workspace navigates to the target thread and reveals the target turn.
      const targetPane = await screen.findByRole("region", {
        name: `Workspace pane: ${targetTitle}`,
      });
      expect(targetPane).toBeVisible();
      expect(await within(targetPane).findByText(targetReplyText)).toBeVisible();

      // Find bar is seeded with the search query and selects the exact saved visual identity.
      await waitFor(
        () => {
          const targetVisual = targetPane.querySelector(
            `[data-transcript-canvas="${targetCanvasId}"]`,
          );
          const otherVisual = targetPane.querySelector(
            `[data-transcript-canvas="${otherCanvasId}"]`,
          );
          expect(targetVisual).not.toBeNull();
          expect(targetVisual).toHaveAttribute("data-find-visual", "current");
          expect(otherVisual).not.toHaveAttribute("data-find-visual", "current");
        },
        { timeout: 10_000 },
      );

      // Routing a visual hit with a turn/operation ID never opens a standalone Canvas surface.
      expect(JSON.stringify(vi.mocked(shellApi.execute).mock.calls)).not.toContain(
        '"kind":"canvas"',
      );
    },
    20_000,
  );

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
              threadId: checkoutThreadId,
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
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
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
    const bound = checkoutShellBootstrap();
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
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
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
            surface: expect.objectContaining({ threadId: checkoutThreadId }),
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
    const restored = checkoutShellBootstrap();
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
    expect(screen.getByLabelText("How long approvals last")).toHaveTextContent(
      "Up to the whole session",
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
    const initial = checkoutShellBootstrap();
    const firstPane = initial.workspace.layouts.code;
    if (firstPane.kind !== "pane") throw new Error("Expected the checkout thread pane.");
    const secondPaneId = "00000000-0000-4000-8000-000000000912" as never;
    const secondThreadId = "30000000-0000-4000-8000-000000000913" as never;
    const split = applyWorkspaceOperation(initial.workspace, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: firstPane.paneId,
      surface: {
        kind: "thread",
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
        checkoutThreadClient={codes()}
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
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
    const shell = checkoutShellBootstrap();
    render(
      <App
        checkoutThreadClient={codes()}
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
    const folderlessApi = chats();
    const create = vi.fn(async (_request: CanvasCreateRequest): Promise<CanvasCreateResult> => ({
      kind: "denied",
      denialCode: "mode-mismatch",
      message: "This test stops before the artifact opens.",
    }));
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
        folderlessThreadClient={folderlessApi}
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
    expect(folderlessApi.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.text.create, title: "New document" }),
    );
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      kind: "canvas-create",
      intent: "template",
      templateId: "quick-start-document",
      title: "Untitled document",
      mode: "chat",
      originThreadId: createdFolderlessThreadId,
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
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
      threadId: checkoutThreadId,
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
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
      threadId: checkoutThreadId,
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
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
    const initial = checkoutShellBootstrap();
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
        checkoutThreadClient={codes()}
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
    const initial = checkoutShellBootstrap();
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
        checkoutThreadClient={codes()}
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
          threadUtilityDockKey("code", String(checkoutThreadId)),
          {
            tabs: [{ id: "terminal", surface: "terminal" }],
            active: "terminal",
          },
        ],
      ]),
    });
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
    const initial = checkoutShellBootstrap();
    const layout = initial.workspace.layouts.code;
    if (layout.kind !== "pane") throw new Error("Expected Code pane");
    const otherId = decodeThreadId("00000000-0000-4000-8000-000000000817");
    const original = await codeApi.thread(checkoutThreadId);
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
          kind: "thread",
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
        [checkoutThreadId, otherId].map((id) => [
          threadUtilityDockKey("code", String(id)),
          { tabs: [{ id: "environment", surface: "environment" }], active: "environment" },
        ]),
      ),
    });
    render(
      <App
        checkoutThreadClient={codeApi}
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
    const initial = checkoutShellBootstrap();
    const layout = initial.workspace.layouts.code;
    if (layout.kind !== "pane") throw new Error("Expected Code pane");
    const otherId = decodeThreadId("00000000-0000-4000-8000-000000000807");
    const original = await codeApi.thread(checkoutThreadId);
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
          kind: "thread",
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
        [checkoutThreadId, otherId].map((id) => [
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
        String(command.threadId) === String(checkoutThreadId) &&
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
        checkoutThreadClient={codeApi}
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
    expect(starts()[0]?.[0].threadId).toBe(checkoutThreadId);
  });

  it("does not close another thread's dock tab when its Files prompt outlives a thread switch", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const codeApi = codes();
    const initial = checkoutShellBootstrap();
    const layout = initial.workspace.layouts.code;
    if (layout.kind !== "pane") throw new Error("Expected Code pane");
    const otherId = decodeThreadId("00000000-0000-4000-8000-000000000807");
    const original = await codeApi.thread(checkoutThreadId);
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
          kind: "thread",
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
        [checkoutThreadId, otherId].map((id) => [
          threadUtilityDockKey("code", String(id)),
          { tabs: [{ id: "files", surface: "files" }], active: "files" },
        ]),
      ),
    });
    render(
      <App
        checkoutThreadClient={codeApi}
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
      scope: filesCloseScope(undefined, String(checkoutThreadId)),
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
          threadUtilityDockKey("code", String(checkoutThreadId)),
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
          checkoutThreadClient={codes()}
          contextClient={contextClient()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(checkoutShellBootstrap())}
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

      // The card is built anew as it finds its place beside the thread, so an
      // element kept from an earlier look may have left the page. Every look
      // here is a fresh one, and the press follows its look at once.
      const pip = () => screen.getByRole("group", { name: "Browser preview" });
      await waitFor(() => {
        expect(within(pip()).getByText("Live dashboard")).toBeVisible();
        expect(pip().querySelector("img")).toHaveAttribute("src", "data:image/jpeg;base64,AQID");
      });

      // Reopen in side panel from the PiP card.
      fireEvent.click(within(pip()).getByRole("button", { name: "Open in side panel" }));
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

  it("floats the Browser's card only while the side panel is hidden, whatever tool the panel shows", async () => {
    window.localStorage.clear();
    resetBrowserCardActivityForTests();
    const user = userEvent.setup();
    const browserClient = {
      inspectThread: vi.fn(async () => liveBrowserSnapshot("30000000-0000-4000-8000-000000000097")),
      listApprovals: vi.fn(async () => []),
      listCaptures: vi.fn(async () => ({ captures: [], recording: null })),
    };
    try {
      render(
        <App
          browserAutomationClient={browserClient as never}
          checkoutThreadClient={codes()}
          contextClient={contextClient()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(checkoutShellBootstrap())}
        />,
      );

      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
      const dock = await screen.findByRole("complementary", { name: "Side panel" });
      await openQuickDockTool(user, dock, "Browser");
      await waitFor(() => expect(toolTab("Browser")).toHaveAttribute("aria-selected", "true"));
      await openQuickDockTool(user, dock, "Files");
      await waitFor(() => expect(toolTab("Files")).toHaveAttribute("aria-selected", "true"));
      // The Browser is a tab away, so the thread keeps its own room.
      expect(screen.queryByRole("group", { name: "Browser preview" })).toBeNull();

      await user.click(paneHeaderButton("Hide side panel"));
      expect(await screen.findByRole("group", { name: "Browser preview" })).toBeVisible();
      await user.click(paneHeaderButton("Show side panel"));
      await waitFor(() =>
        expect(screen.queryByRole("group", { name: "Browser preview" })).toBeNull(),
      );

      // Minimizing the Browser hides the panel with the other tool in it.
      fireEvent.contextMenu(toolTab("Browser").closest(".side-panel-tab")!);
      await user.click(
        await screen.findByRole("menuitem", { name: "Minimize to picture-in-picture" }),
      );
      expect(await screen.findByRole("group", { name: "Browser preview" })).toBeVisible();
      expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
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
          checkoutThreadClient={codes()}
          contextClient={contextClient()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(checkoutShellBootstrap())}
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
    const initial = checkoutShellBootstrap();
    const firstPane = initial.workspace.layouts.code;
    if (firstPane.kind !== "pane") throw new Error("Expected the checkout thread pane.");
    const secondPaneId = "00000000-0000-4000-8000-000000000912" as never;
    const secondThreadId = "30000000-0000-4000-8000-000000000913" as never;
    const split = applyWorkspaceOperation(initial.workspace, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: firstPane.paneId,
      surface: {
        kind: "thread",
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
        checkoutThreadClient={codes()}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await openFromPanelAdd(user, "Files");
    await user.click(environmentButton());
    const card = await screen.findByRole("region", { name: "Environment" });
    expect(screen.getByRole("region", { name: "Files" })).toBeVisible();

    // Environment is a card over the thread, never a tab: its menu has
    // nothing to arrange and only closes it, and the panel stays as it is.
    await user.pointer({ target: environmentButton(), keys: "[MouseRight]" });
    const close = await screen.findByRole("menuitem", { name: "Close Environment" });
    expect(screen.queryByRole("menuitem", { name: "Move to bottom panel" })).toBeNull();
    await user.click(close);
    await waitFor(() => expect(card).not.toBeInTheDocument());
    expect(environmentButton()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
  });

  it("opens each tool as a tab and shows the one in front, with Environment a card apart from them", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        const view = await api.thread(checkoutThreadId);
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
          checkoutThreadClient={api}
          contextClient={contextClient()}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
    const { thread } = await api.thread(checkoutThreadId);
    const prompt = "Update the parser";
    const turn = decodeCheckoutConversationTurn({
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
      threadId: checkoutThreadId,
      turns: [turn],
      nextCursor: 1,
      hasMore: false,
    });
    vi.mocked(api.operationContent).mockResolvedValue(new TextEncoder().encode(prompt));
    render(
      <App
        checkoutThreadClient={api}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
        checkoutThreadClient={codes()}
        contextClient={contextClient()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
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
    const codeApi: CheckoutThreadClient = {
      ...base,
      execute: vi.fn<CheckoutThreadClient["execute"]>(async (command) => {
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
        if (command.kind === THREAD_COMMAND.checkout.create) {
          createdThread = command.thread;
          return { kind: "thread-created", thread: command.thread };
        }
        throw new Error(`Unexpected ${command.kind}`);
      }),
      thread: vi.fn(async (threadId) => {
        const view = await base.thread(checkoutThreadId);
        if (createdThread !== undefined && String(threadId) === String(createdThread.id)) {
          return { ...view, thread: createdThread };
        }
        return view;
      }),
    };
    const initial = checkoutShellBootstrap();
    const firstPane = initial.workspace.layouts.code;
    if (firstPane.kind !== "pane") throw new Error("Expected the checkout thread pane.");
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
        checkoutThreadClient={codeApi}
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
    const initial = checkoutShellBootstrap();
    const firstPane = initial.workspace.layouts.code;
    if (firstPane.kind !== "pane") throw new Error("Expected the checkout thread pane.");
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
        checkoutThreadClient={codes()}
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

  it("opens a document a checkout turn wrote beside the transcript once, and not again after it is closed", async () => {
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
        threadId: checkoutThreadId,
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
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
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
      checkoutThreadId,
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
        threadId: checkoutThreadId,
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
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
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

  it("opens Review beside the active checkout thread from Environment's Changes row", async () => {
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
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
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
    // Where Environment covers the panel, as it does on a page, this closes it.
    const panelToolOpened = vi.fn();
    window.addEventListener(PANEL_TOOL_OPENED_EVENT, panelToolOpened, { once: true });
    await user.click(await screen.findByRole("button", { name: /^Changes, .*Open Review$/ }));
    expect(panelToolOpened).toHaveBeenCalledOnce();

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
        checkoutThreadClient={codes()}
        isNarrow
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutShellBootstrap())}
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
        folderlessThreadClient={chats()}
        checkoutThreadClient={codeApi}
        hostBridge={hostBridge}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectsWithArchivedCodeProject()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    return codeApi;
  }

  const firstMessage = () => screen.findByRole("textbox", { name: "First message" });

  it("opens a checkout draft in the link's Project with the prompt in the composer and sends nothing", async () => {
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
      codeApi.execute.mock.calls.some(
        ([command]) => command.kind === THREAD_COMMAND.checkout.create,
      ),
    ).toBe(false);
  });

  /** Octant and a second checkout Project, both using one repository, both available. */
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
        folderlessThreadClient={chats()}
        checkoutThreadClient={codeApi}
        hostBridge={hostBridge}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={options.projectClient ?? projectsWithArchivedCodeProject()}
        projectWindowCapability={projectWindowCapability}
        providerClient={options.providerClient ?? providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    return codeApi;
  }

  const checkoutThreadReady = async () => {
    // The pane starts importing the checkout only after the shell has booted.
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await act(() => vi.dynamicImportSettled());
    return screen.findByRole("region", { name: "Thread conversation" }, { timeout: 5000 });
  };

  it("opens folder and folderless drafts from their links and sends nothing", async () => {
    const { hostBridge, send } = linkBridge();
    const codeApi = renderWith(hostBridge);
    await checkoutThreadReady();

    await send({ kind: "new-thread", mode: "chat", prompt: "Plan the offsite" });
    await waitFor(async () => expect(await firstMessage()).toHaveValue("Plan the offsite"));

    await send({ kind: "new-thread", mode: "work", prompt: "Draft the memo" });
    await waitFor(async () => expect(await firstMessage()).toHaveValue("Draft the memo"));
    expect(
      codeApi.execute.mock.calls.some(
        ([command]) => command.kind === THREAD_COMMAND.checkout.create,
      ),
    ).toBe(false);
  });

  it("opens the draft in the Project whose repository the link names", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge, { projectClient: repositoryProjects() });
    await checkoutThreadReady();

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
    const checkoutThreadBootstrap = await codeApi.bootstrap();
    const activity = [{ threadId: checkoutThreadId, lastSequence: 40 }];
    vi.mocked(codeApi.bootstrap).mockResolvedValue({
      ...checkoutThreadBootstrap,
      activity,
    } as never);
    const navigation = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({ ...navigation, activity } as never);
    renderWith(hostBridge, { projectClient: repositoryProjects({ second: true }), codeApi });
    await checkoutThreadReady();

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
    await checkoutThreadReady();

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
    await checkoutThreadReady();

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
    await checkoutThreadReady();

    await send({ kind: "new-thread", mode: "chat", prompt: "Summarise this" });

    const notice = await screen.findByText("Read it before you send.");
    expect(notice.closest(".toast")).toHaveTextContent("Prompt from a link");
  });

  it("warns how many hidden characters a linked prompt held", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge);
    await checkoutThreadReady();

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
    await checkoutThreadReady();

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
    await checkoutThreadReady();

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
    await checkoutThreadReady();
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
    await checkoutThreadReady();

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
    await checkoutThreadReady();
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
    await checkoutThreadReady();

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
          kind: THREAD_COMMAND.checkout.create,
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
          kind: THREAD_COMMAND.checkout.create,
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
    await checkoutThreadReady();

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
    await checkoutThreadReady();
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
    await checkoutThreadReady();
    await act(async () => vi.dynamicImportSettled());
    const openMenu = async () => {
      const add = await screen.findByRole("button", {
        name: /^(Add attachment or thread action|Draft actions)$/,
      });
      await user.click(add);
      // Beside attachments the draft's own actions stand behind one row.
      if (add.getAttribute("aria-label") !== "Draft actions") {
        fireEvent.click(await screen.findByRole("menuitem", { name: "Draft" }));
      }
      return [
        await screen.findByRole("menuitem", { name: "Copy prompt link" }),
        screen.getByRole("menuitem", { name: "Copy prompt link with Project and model" }),
      ] as const;
    };

    // The checkout thread's composer, empty.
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
    fireEvent.click(aloneNow);
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("octant://chat/new?prompt=Share%20me"),
    );

    // Words of only hidden characters make no link, and Copy says why.
    writeText.mockClear();
    const composer = await firstMessage();
    await user.clear(composer);
    await user.type(composer, "\u200B");
    const [aloneHidden] = await openMenu();
    fireEvent.click(aloneHidden);
    expect(await screen.findByText("This prompt has only hidden characters.")).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("says the prompt is too long when only the link with Project and model would be too long", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge, { providerClient: twoModelProvider() });
    await checkoutThreadReady();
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

    await chooseFromPlus(user, "Copy prompt link with Project and model");

    expect(await screen.findByText("This prompt is too long for a link.")).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("puts a linked prompt into a checkout, folder or text thread's composer, asks before replacing its words, and sends nothing", async () => {
    const user = userEvent.setup();
    const { hostBridge, send } = linkBridge();
    const codeApi = renderWith(hostBridge);
    await checkoutThreadReady();
    composerThreadDrafts.write("code", String(checkoutThreadId), {
      text: "My own words",
      caretIndex: 12,
      stagedDropped: false,
    });

    await send({
      kind: "thread",
      mode: "code",
      threadId: String(checkoutThreadId),
      prompt: "Linked follow-up",
    });

    const question = await screen.findByText(
      "This thread's composer already holds words. Replace them with the linked prompt?",
    );
    expect(composerThreadDrafts.read("code", String(checkoutThreadId))?.text).toBe("My own words");
    const card = question.closest(".toast");
    if (!(card instanceof HTMLElement)) throw new Error("Missing question");
    await user.click(within(card).getByRole("button", { name: "Replace" }));
    expect(composerThreadDrafts.read("code", String(checkoutThreadId))?.text).toBe(
      "Linked follow-up",
    );

    await send({
      kind: "thread",
      mode: "chat",
      threadId: String(oldFolderlessThreadId),
      prompt: "Chat follow-up",
    });
    await waitFor(() =>
      expect(composerThreadDrafts.read("chat", String(oldFolderlessThreadId))?.text).toBe(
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
    await checkoutThreadReady();
    // A staged review finding always arrives with its words, so the stored
    // draft is never findings alone.
    const references = [
      {
        threadId: String(checkoutThreadId),
        checkoutId: "00000000-0000-4000-8000-000000000998",
        findingId: "00000000-0000-4000-8000-000000000999",
        version: 1,
        anchorDigest: "a".repeat(64),
      },
    ] as unknown as NonNullable<
      Parameters<typeof composerThreadDrafts.write>[2]["reviewFindingReferences"]
    >;
    composerThreadDrafts.write("code", String(checkoutThreadId), {
      text: "Selected review finding",
      caretIndex: 0,
      stagedDropped: false,
      reviewFindingReferences: references,
    });

    await send({
      kind: "thread",
      mode: "code",
      threadId: String(checkoutThreadId),
      prompt: "Fix these",
    });
    const question = await screen.findByText(
      "This thread's composer already holds words. Replace them with the linked prompt?",
    );
    const card = question.closest(".toast");
    if (!(card instanceof HTMLElement)) throw new Error("Missing question");
    await user.click(within(card).getByRole("button", { name: "Replace" }));

    expect(composerThreadDrafts.read("code", String(checkoutThreadId))).toMatchObject({
      text: "Fix these",
      reviewFindingReferences: references,
    });
  });

  it("keeps a folder Project's conversation out of the sidebar and the palette", async () => {
    const user = userEvent.setup();
    const thread = {
      id: folderThreadId,
      projectId: folderProjectId,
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
    const conversation = decodeThreadWithFolderGrant({
      ...thread,
      id: "20000000-0000-4000-8000-0000000000c1",
      title: "Whole Project conversation",
    });
    render(
      <App
        contextClient={contextClient()}
        folderThreadClient={
          {
            bootstrap: vi.fn(async () => ({
              threads: [decodeThreadWithFolderGrant(thread), conversation],
              projectConversationIds: [conversation.id],
            })),
            execute: vi.fn(),
          } as never
        }
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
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

  it("puts a linked prompt into a folder thread's composer and sends nothing", async () => {
    const { hostBridge, send } = linkBridge();
    const folderThread = decodeThreadWithFolderGrant({
      id: folderThreadId,
      projectId: folderProjectId,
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
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread] })),
      execute: vi.fn(),
    };
    const folderTurnClient = {
      startFirstTurn: vi.fn(),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: folderThreadId, turns: [] })),
    };
    render(
      <App
        contextClient={contextClient()}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
        hostBridge={hostBridge}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(workShellBootstrap())}
      />,
    );
    await waitFor(() => expect(folderThreadClient.bootstrap).toHaveBeenCalled());

    await send({
      kind: "thread",
      mode: "work",
      threadId: String(folderThreadId),
      prompt: "Work follow-up",
    });

    await waitFor(() =>
      expect(composerThreadDrafts.read("work", String(folderThreadId))?.text).toBe(
        "Work follow-up",
      ),
    );
    expect(await screen.findByText("Read it before you send.")).toBeInTheDocument();
    expect(folderThreadClient.execute).not.toHaveBeenCalled();
    expect(folderTurnClient.startFirstTurn).not.toHaveBeenCalled();
  });

  it("opens the thread that links a pull request with the linked prompt in its composer", async () => {
    const { hostBridge, send } = linkBridge();
    const codeApi = codesRecordingCreates();
    const checkoutThreadBootstrap = await codeApi.bootstrap();
    const runtime = [
      {
        threadId: checkoutThreadId,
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
    vi.mocked(codeApi.bootstrap).mockResolvedValue({
      ...checkoutThreadBootstrap,
      runtime,
    } as never);
    const navigation = await codeApi.navigation();
    vi.mocked(codeApi.navigation).mockResolvedValue({ ...navigation, runtime } as never);
    renderWith(hostBridge, { codeApi });
    await checkoutThreadReady();

    await send({
      kind: "pull-request",
      repo: { host: "github.com", owner: "Ogard-Labs", name: "octant" },
      number: 12,
      prompt: "Address the review",
    });

    await waitFor(() =>
      expect(composerThreadDrafts.read("code", String(checkoutThreadId))?.text).toBe(
        "Address the review",
      ),
    );
  });

  it("opens a checkout draft holding the prompt and the pull request's URL when no thread links it", async () => {
    const { hostBridge, send } = linkBridge();
    renderWith(hostBridge, { projectClient: repositoryProjects() });
    await checkoutThreadReady();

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
    await checkoutThreadReady();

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
    await checkoutThreadReady();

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
