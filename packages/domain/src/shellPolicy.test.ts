import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeLayoutNodeId,
  decodePaneId,
  decodeWindowId,
  decodeWorkspaceOperation,
  decodeWorkspaceTab,
  decodeWorkspaceTabId,
  type PaneId,
  type ShellSettings,
  type WindowWorkspace,
  type WorkspaceLayoutNode,
  type WorkspacePane,
  type WorkspaceTab,
} from "@octant/contracts/shell";
import type { CheckoutEnvironmentObservation } from "@octant/contracts";
import {
  decodeCheckoutEnvironmentObservation,
  decodeNavigatorAssistantModelRef,
  decodeThreadId,
} from "@octant/contracts";
import { decodeProjectId } from "@octant/contracts/projects";
import { describe, expect, it } from "vitest";
import {
  MAX_LAYOUT_DEPTH,
  MAX_WORKSPACE_PANES,
  ShellPolicyRejected,
  WorkspaceContextRejected,
  activePaneContext,
  admissionSet,
  applyResolvedWorkspaceOperation,
  applyWorkspaceOperation,
  recordPaneContext,
  windowAdmitsProject,
  buildCompactIdentity,
  defaultEnvironmentPresentationState,
  defaultShellSettings,
  nextMessageSuggestionsOn,
  defaultWindowWorkspace,
  deriveFolderlessThreadEnvironmentProjection,
  deriveCheckoutEnvironmentProjection,
  deriveFolderEnvironmentProjection,
  filterEnvironmentSections,
  normalizeEnvironmentPresentationState,
  removeEnvironmentPresentation,
  replaceEnvironmentPresentation,
  browserTransferRemembered,
  replaceShellSettings,
  resolveFirstRunOnboarding,
  resolveSurfaceDescriptors,
  resolveWorkspaceContext,
  sameWorkspaceSurface,
  validateWorkspace,
  workspaceWelcomeTitle,
} from "./shellPolicy";
import { defaultOctantHarnessSettings } from "./octantHarnessPolicy";

const ids = {
  window: decodeWindowId("00000000-0000-4000-8000-000000000001"),
  tabA: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000101"),
  tabB: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000102"),
  tabC: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000103"),
  paneA: decodePaneId("00000000-0000-4000-8000-000000000201"),
  paneB: decodePaneId("00000000-0000-4000-8000-000000000202"),
  nodeA: decodeLayoutNodeId("00000000-0000-4000-8000-000000000301"),
  nodeB: decodeLayoutNodeId("00000000-0000-4000-8000-000000000302"),
  splitA: decodeLayoutNodeId("00000000-0000-4000-8000-000000000401"),
  splitB: decodeLayoutNodeId("00000000-0000-4000-8000-000000000402"),
  nodeC: decodeLayoutNodeId("00000000-0000-4000-8000-000000000303"),
  paneC: decodePaneId("00000000-0000-4000-8000-000000000203"),
  project: decodeProjectId("00000000-0000-4000-8000-000000000501"),
  thread: decodeThreadId("00000000-0000-4000-8000-000000000601"),
  checkoutThread: decodeThreadId("00000000-0000-4000-8000-000000000602"),
};

const welcomeSurface = (id = ids.tabA, mode: ThreadRoute = "code") =>
  decodeWorkspaceTab({ kind: "welcome", id, mode, title: `Surface ${id.slice(-3)}` });

const settingsSurface = (id = ids.tabA) =>
  decodeWorkspaceTab({ kind: "settings", id, title: "Settings" });

const overviewSurface = (id = ids.tabA, title = "Overview") =>
  decodeWorkspaceTab({
    kind: "thread",
    id,
    threadId: ids.checkoutThread,
    mode: "code",
    title,
  });

function onlyPane(layout: WorkspaceLayoutNode) {
  expect(layout.kind).toBe("pane");
  if (layout.kind !== "pane") throw new Error("expected pane");
  return layout;
}

function codePane(workspace: WindowWorkspace) {
  return onlyPane(workspace.layouts.code);
}

function withCodeSurface(workspace: WindowWorkspace, surface: WorkspaceTab): WindowWorkspace {
  const code = codePane(workspace);
  return {
    ...workspace,
    layouts: { ...workspace.layouts, code: { ...code, surface } },
  };
}

describe("Code surface mode authority", () => {
  it("accepts Code surfaces only in the Code layout", () => {
    const codeSurface = overviewSurface();
    const workspace = defaultWindowWorkspace(ids.window);
    expect(validateWorkspace(withCodeSurface(workspace, codeSurface))).toBeDefined();

    const chat = onlyPane(workspace.layouts.chat);
    expect(() =>
      validateWorkspace({
        ...workspace,
        layouts: { ...workspace.layouts, chat: { ...chat, surface: codeSurface } },
      }),
    ).toThrow(ShellPolicyRejected);
  });
});

function firstPaneId(layout: WorkspaceLayoutNode): PaneId {
  return layout.kind === "pane" ? layout.paneId : firstPaneId(layout.first);
}

function codeLayoutWithPanes(paneCount: number): WorkspaceLayoutNode {
  const panes: ReadonlyArray<WorkspacePane> = Array.from({ length: paneCount }, (_, index) => {
    const tabId = decodeWorkspaceTabId(
      `a3000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );
    return {
      kind: "pane",
      nodeId: decodeLayoutNodeId(`a1000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
      paneId: decodePaneId(`a2000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
      surface: welcomeSurface(tabId),
    };
  });
  const join = (nodes: ReadonlyArray<WorkspaceLayoutNode>): WorkspaceLayoutNode =>
    nodes.length === 1
      ? nodes[0]!
      : {
          kind: "split",
          nodeId: decodeLayoutNodeId(
            `a4000000-0000-4000-8000-${String(nodes.length).padStart(12, "0")}`,
          ),
          orientation: "horizontal",
          ratio: 0.5,
          first: nodes[0]!,
          second: join(nodes.slice(1)),
        };
  return join(panes);
}

describe("shell settings policy", () => {
  it("provides defaults and clamps replacement widths without mutating current settings", () => {
    const current = defaultShellSettings();
    const replacement: ShellSettings = {
      ...current,
      textThreadsEnabled: false,
      folderThreadsEnabled: false,
      sidebarWidth: 999,
      contextSidebarWidth: 999,
      lastContextSurface: "code-environment",
      modeSwitcherPresentation: "dropdown",
    };

    expect(current).toEqual({
      textThreadsEnabled: true,
      folderThreadsEnabled: true,
      sidebarWidth: 280,
      contextSidebarWidth: 640,
      lastContextSurface: null,
      sidebarMaterial: "system",
      workspaceMaterial: "opaque",
      modeSwitcherPresentation: "buttons",
      projectViewSwitcherPresentation: "inline",
      pickComponentPropertyReads: 32,
      pickComponentDepth: 8,
      transcriptTextSize: "medium",
      transcriptWidth: "medium",
      usageBars: "smooth",
      replyDetail: "low",
      threadReplyDetail: [],
      showThreadProviderIcons: true,
      showThreadStats: true,
      homeCards: { order: [], visibility: [] },
      // Each view starts with its defaults; the Appearance switches only take
      // facts away when someone asks.
      sidebarRowProperties: {
        projects: {
          project: false,
          branch: true,
          pullRequest: true,
          lastUpdated: true,
          status: true,
        },
        activity: {
          project: true,
          branch: false,
          pullRequest: false,
          lastUpdated: true,
          status: true,
        },
      },
      openInApplications: ["vscode", "cursor", "zed", "finder", "terminal", "ghostty", "xcode"],
      sidebarBackground: {
        kind: "none",
        overlayColor: "#1a1a1c",
        overlayOpacity: 100,
        vibrancyMode: "subtle",
      },
      // Sidebar destinations start untouched: default rows, workspace
      // destinations in the account menu.
      sidebarDestinations: { order: [], visibility: [] },
      sidebarPinnedProjects: [],
      // The More row is part of the sidebar until the person turns it off.
      sidebarMoreEnabled: true,
      sidebarCountTiles: true,
      threadFoldersEnabled: false,
      threadFoldersAgentProposalsEnabled: true,
      threadFoldersAutoFileEnabled: false,
      spendCeilingShown: false,
      sidebarSearchPresentation: "icon",
      sidebarUsagePresentation: "ring",
      sidebarCollapsedPresentation: "always",
      environmentPresentationByMode: { chat: "hidden", work: "floating", code: "floating" },
      firstRunOnboarding: "pending",
      // Automatic update checks start off: an unrecorded preference decodes
      // to no update traffic, so the switch is a real opt-in.
      automaticUpdateChecks: false,
      quitShortcutNeedsSecondPress: true,
      marketplaceFetchesEnabled: true,
      // A completed thread rests a week before the host archives it.
      completedThreadArchiveAfterDays: 7,
      putAwayThreadsWhenDone: true,
      // A new store settles a thread after a week without activity; a store
      // saved before the rule has no such field and never does.
      threadSettleRules: { afterInactiveDays: 7 },
      autoCompactOctantWindowPercent: 85,
      autoCompactRuntimeWindowPercent: null,
      autoCompactIdleMinutes: null,
      autoCompactLimitPercent: null,
      stalledTurnLimitMinutes: 30,
      fullAccessStalledTurnLimitMinutes: null,
      providerToolCallPauseLimitMinutes: 120,
      backgroundSessionIdleLimitMinutes: 120,
      providerTelemetry: false,
      providerSelfUpdate: false,
      providerCredentialPassThrough: {},
      threadWakeupsWaitingLimit: 8,
      threadWakeupsRunMissedOnReturn: true,
      messageWakesPerHour: 30,
      messageWakeRounds: 10,
      coordinatorsPerProject: 4,
      pullRequestWatchWakeLimit: 10,
      pullRequestWatchDays: 3,
      autoFixAttemptsPerFailure: 3,
      threadMessagesPerTurn: 3,
      siblingThreadReadsPerTurn: 8,
      siblingThreadWaitsPerTurn: 4,
      browserWaitLimitMinutes: 10,
      browserRecordingFrameRate: 30,
      browserRecordingSizeLimitMegabytes: 50,
      childRunWaitLimitSeconds: 120,
      siblingThreadWaitLimitSeconds: 120,
      shieldDenialsInARow: 3,
      shieldDenialsPerThread: 20,
      followUpLatenessLimitHours: 24,
      toolingCommandConfirmMinutes: 10,
      browserPageToolsEnabled: false,
      cloudMachineProvisioningEnabled: false,
      botsEnabled: false,
      workflowsEnabled: false,
      workflowRunsActiveLimit: 8,
      workflowStepsPerRunLimit: 200,
      workflowAgentTurnsPerRunLimit: 25,
      workflowScriptSeconds: 30,
      agentRoutinesStartActiveAtFullAccess: true,
      agentInThreadRoutinesWaitForCard: false,
      // Navigator starts honestly unconfigured: no default model, no reviewer.
      navigatorAssistant: {},
      // Voice starts unconfigured: no transcription or synthesis endpoint.
      voice: {},
      // Image generation starts with no custom OpenAI-compatible sources.
      imageGeneration: { customSources: [] },
      // Video names no profile for Full access, so the first ready one is used.
      videoGeneration: {},
      // The Computer-use driver keeps itself current unless the person turns that off.
      computerUse: { enabled: true, automaticUpdates: true },
      // The host has not been told who is using it, so the profile carries no
      // name and no address — only the accent the initials avatar falls back to.
      userProfile: { accent: "indigo", avatar: { kind: "initials" } },
      standaloneSkillActivations: {},
      skillFolders: { providers: [], folders: [] },
      // Nothing has been answered "always allow" yet.
      rememberedBrowserOrigins: [],
      rememberedBrowserProfileSites: [],
      agentBrowserDownloads: false,
      browserCapturesPerThread: 200,
      keepToolCallRecords: true,
      toolStepsPerTurn: 64,
      fullAccessToolStepsPerTurn: 0,
      runtimeTurnsPerTurn: 256,
      browserTransferFileLimitMegabytes: 25,
      browserHeldDownloadLimit: 5,
      browserUploadFileCountLimit: 5,
      rememberedBrowserTransfers: [],
      rememberedComputerUseApps: [],
      rememberedDesktopFileTransfers: [],
      persistentBrowserOwner: false,
      pairedDeviceLifetime: "30-days",
    });
    expect(replaceShellSettings(current, replacement)).toEqual({
      ...replacement,
      sidebarWidth: 420,
      contextSidebarWidth: 960,
      environmentPresentationByMode: { chat: "hidden", work: "floating", code: "floating" },
      standaloneSkillActivations: {},
      skillFolders: { providers: [], folders: [] },
      rememberedBrowserOrigins: [],
      rememberedBrowserProfileSites: [],
      agentBrowserDownloads: false,
      browserCapturesPerThread: 200,
      keepToolCallRecords: true,
      toolStepsPerTurn: 64,
      fullAccessToolStepsPerTurn: 0,
      runtimeTurnsPerTurn: 256,
      browserTransferFileLimitMegabytes: 25,
      browserHeldDownloadLimit: 5,
      browserUploadFileCountLimit: 5,
      rememberedBrowserTransfers: [],
      rememberedComputerUseApps: [],
      rememberedDesktopFileTransfers: [],
      persistentBrowserOwner: false,
    });
    expect(current.textThreadsEnabled).toBe(true);
    expect(replaceShellSettings(current, { ...replacement, sidebarWidth: 1 }).sidebarWidth).toBe(
      220,
    );
    expect(
      replaceShellSettings(current, { ...replacement, contextSidebarWidth: 1 }).contextSidebarWidth,
    ).toBe(280);
    expect(replaceShellSettings(current, replacement).lastContextSurface).toBe("code-environment");
    expect(replaceShellSettings(current, replacement).modeSwitcherPresentation).toBe("dropdown");
    expect(
      replaceShellSettings(current, { ...replacement, lastContextSurface: null })
        .lastContextSurface,
    ).toBeNull();
    expect(
      replaceShellSettings(current, { ...replacement, workspaceMaterial: "system" })
        .workspaceMaterial,
    ).toBe("system");
  });

  it("preserves usage history opt-outs across older windows until explicitly cleared", () => {
    const current: ShellSettings = {
      ...defaultShellSettings(),
      disabledUsageHistoryDrivers: ["pi"],
    };
    const older = { ...defaultShellSettings(), showThreadStats: false };
    const kept = replaceShellSettings(current, older);
    expect(kept).toMatchObject({ disabledUsageHistoryDrivers: ["pi"], showThreadStats: false });
    expect(
      replaceShellSettings(kept, { ...older, disabledUsageHistoryDrivers: [] })
        .disabledUsageHistoryDrivers,
    ).toEqual([]);
  });

  it("preserves Navigator's avatar and color independently when older clients omit them", () => {
    const current: ShellSettings = {
      ...defaultShellSettings(),
      navigatorAssistant: { avatar: "iris", avatarColor: "teal" },
    };
    const defaultProvider = decodeNavigatorAssistantModelRef({
      providerInstanceId: "00000000-0000-4000-8000-00000000b001",
      modelId: "chat-model",
    });
    const kept = replaceShellSettings(current, {
      ...current,
      navigatorAssistant: { defaultProvider },
    });
    expect(kept.navigatorAssistant).toEqual({
      defaultProvider,
      avatar: "iris",
      avatarColor: "teal",
    });
    const robot = replaceShellSettings(kept, {
      ...kept,
      navigatorAssistant: { defaultProvider, avatar: null },
    });
    expect(robot.navigatorAssistant).toEqual({
      defaultProvider,
      avatar: null,
      avatarColor: "teal",
    });
    const automatic = replaceShellSettings(kept, {
      ...kept,
      navigatorAssistant: { defaultProvider, avatarColor: null },
    });
    expect(automatic.navigatorAssistant).toEqual({
      defaultProvider,
      avatar: "iris",
      avatarColor: null,
    });
  });

  it("keeps mobile views omitted by an older client and honours an explicit reset", () => {
    const mobileThreadViews = {
      filters: [{ name: "Work", projectIds: [ids.project], mode: "work" }],
      hidden: { projects: ["age"], activity: ["provider"] },
    } as const;
    const current = { ...defaultShellSettings(), mobileThreadViews };
    const older = { ...defaultShellSettings(), showThreadStats: false };
    const kept = replaceShellSettings(current, older);
    expect(kept).toMatchObject({ mobileThreadViews, showThreadStats: false });
    const reset = { filters: [], hidden: { projects: [], activity: [] } };
    expect(
      replaceShellSettings(kept, { ...older, mobileThreadViews: reset }).mobileThreadViews,
    ).toEqual(reset);
  });

  it("keeps Octant Harness as it is when an older client saves settings without it", () => {
    const octantHarness = { ...defaultOctantHarnessSettings(true), requestTries: 8 };
    const current = { ...defaultShellSettings(), octantHarness };
    const older = { ...defaultShellSettings(), showThreadStats: false };

    expect(replaceShellSettings(current, older)).toMatchObject({
      octantHarness,
      showThreadStats: false,
    });
    const off = defaultOctantHarnessSettings(false);
    expect(replaceShellSettings(current, { ...older, octantHarness: off }).octantHarness).toEqual(
      off,
    );
    expect(defaultShellSettings().octantHarness).toBeUndefined();
  });

  it("remembers a Browser upload or download for its site, folder and profile, and for no other profile", () => {
    const transfer = {
      direction: "upload",
      origin: "https://example.com",
      workspaceRoot: "/projects/brief",
    } as const;
    const personal = { kind: "personal" } as const;
    const project = {
      kind: "project",
      projectId: "30000000-0000-4000-8000-000000000001",
    } as never;
    const inPersonal = [{ ...transfer, profile: personal }];

    expect(browserTransferRemembered(inPersonal, { ...transfer, profile: personal })).toBe(true);
    expect(browserTransferRemembered(inPersonal, { ...transfer, profile: project })).toBe(false);
    // An answer given on a Private page says so, and stays there.
    const onPrivate = { ...transfer, privatePage: true } as const;
    expect(browserTransferRemembered(inPersonal, onPrivate)).toBe(false);
    expect(browserTransferRemembered([onPrivate], { ...transfer, profile: personal })).toBe(false);
    expect(browserTransferRemembered([onPrivate], onPrivate)).toBe(true);
    // An answer remembered before the page was recorded names neither. It
    // was given for the site and the folder on any page, and still covers
    // that: the same site and folder, in any profile and on a Private page.
    expect(browserTransferRemembered([transfer], { ...transfer, profile: personal })).toBe(true);
    expect(browserTransferRemembered([transfer], { ...transfer, profile: project })).toBe(true);
    expect(browserTransferRemembered([transfer], onPrivate)).toBe(true);
    expect(
      browserTransferRemembered([transfer], { ...onPrivate, origin: "https://other.example" }),
    ).toBe(false);
    expect(
      browserTransferRemembered(inPersonal, {
        ...transfer,
        profile: personal,
        workspaceRoot: "/projects/other",
      }),
    ).toBe(false);
  });

  it("lets Settings forget a remembered transfer and never widen one to every page", () => {
    const settings = defaultShellSettings();
    const entry = {
      direction: "upload",
      origin: "https://example.com",
      workspaceRoot: "/projects/brief",
      profile: { kind: "personal" },
    } as const;
    const current: ShellSettings = { ...settings, rememberedBrowserTransfers: [entry] };

    expect(
      replaceShellSettings(current, { ...current, rememberedBrowserTransfers: [] })
        .rememberedBrowserTransfers,
    ).toEqual([]);
    const { profile: _profile, ...anyPage } = entry;
    expect(() =>
      replaceShellSettings(current, { ...current, rememberedBrowserTransfers: [anyPage] }),
    ).toThrow();
  });

  it("lets Settings forget a remembered Computer use app and refuses adding or altering one", () => {
    const settings = defaultShellSettings();
    const entry = {
      projectId: "30000000-0000-4000-8000-000000000001" as never,
      appId: "com.apple.Preview",
      grantedBy: {
        kind: "local-user" as const,
        actorId: "00000000-0000-4000-8000-000000000002" as never,
      },
      grantedAt: "2026-11-19T12:00:00.000Z" as never,
    };
    const current: ShellSettings = { ...settings, rememberedComputerUseApps: [entry] };

    expect(
      replaceShellSettings(current, { ...current, rememberedComputerUseApps: [] })
        .rememberedComputerUseApps,
    ).toEqual([]);
    expect(() =>
      replaceShellSettings(settings, { ...settings, rememberedComputerUseApps: [entry] }),
    ).toThrow();
    expect(() =>
      replaceShellSettings(current, {
        ...current,
        rememberedComputerUseApps: [{ ...entry, appId: "com.apple.Mail" }],
      }),
    ).toThrow();
  });

  it("lets Settings forget a remembered desktop file answer and refuses adding or altering one", () => {
    const settings = defaultShellSettings();
    const entry = {
      projectId: "30000000-0000-4000-8000-000000000001" as never,
      grantedBy: {
        kind: "local-user" as const,
        actorId: "00000000-0000-4000-8000-000000000002" as never,
      },
      grantedAt: "2026-11-19T12:00:00.000Z" as never,
    };
    const current: ShellSettings = { ...settings, rememberedDesktopFileTransfers: [entry] };

    expect(
      replaceShellSettings(current, { ...current, rememberedDesktopFileTransfers: [] })
        .rememberedDesktopFileTransfers,
    ).toEqual([]);
    expect(() =>
      replaceShellSettings(settings, { ...settings, rememberedDesktopFileTransfers: [entry] }),
    ).toThrow();
    expect(() =>
      replaceShellSettings(current, {
        ...current,
        rememberedDesktopFileTransfers: [
          { ...entry, projectId: "30000000-0000-4000-8000-000000000002" as never },
        ],
      }),
    ).toThrow();
  });

  it("resolves first-run onboarding once and never reopens it", () => {
    const pending = defaultShellSettings();
    const completed: ShellSettings = { ...pending, firstRunOnboarding: "completed" };

    expect(
      replaceShellSettings(pending, { ...pending, firstRunOnboarding: "completed" })
        .firstRunOnboarding,
    ).toBe("completed");
    expect(
      replaceShellSettings(pending, { ...pending, firstRunOnboarding: "skipped" })
        .firstRunOnboarding,
    ).toBe("skipped");

    // A renderer that replays or forges a pending document must not make first
    // run reappear on the next launch, and skipping must not upgrade to
    // completed.
    expect(
      replaceShellSettings(completed, { ...completed, firstRunOnboarding: "pending" })
        .firstRunOnboarding,
    ).toBe("completed");
    expect(
      replaceShellSettings({ ...pending, firstRunOnboarding: "skipped" }, completed)
        .firstRunOnboarding,
    ).toBe("skipped");
    expect(resolveFirstRunOnboarding("pending", "pending")).toBe("pending");
  });
});

describe("workspace validation", () => {
  it("updates only a saved welcome pane’s own built-in titles for display", () => {
    expect(workspaceWelcomeTitle("chat", "Welcome to Chat")).toBe("New thread");
    expect(workspaceWelcomeTitle("work", "Welcome to Work")).toBe("New thread");
    expect(workspaceWelcomeTitle("code", "Welcome to Code")).toBe("New thread");
    expect(workspaceWelcomeTitle("code", "New task")).toBe("New thread");
    expect(workspaceWelcomeTitle("chat", "New task")).toBe("New task");
    expect(workspaceWelcomeTitle("work", "Welcome to Chat")).toBe("Welcome to Chat");
    expect(workspaceWelcomeTitle("code", "New task list")).toBe("New task list");
  });

  it("builds independent single-pane welcome layouts for every mode with Chat active", () => {
    const workspace = defaultWindowWorkspace(ids.window);

    expect(workspace.activeMode).toBe("chat");
    expect(workspace.activePaneIds).toEqual({
      chat: onlyPane(workspace.layouts.chat).paneId,
      work: onlyPane(workspace.layouts.work).paneId,
      code: onlyPane(workspace.layouts.code).paneId,
    });
    expect(workspace.focusedPaneId).toBeUndefined();
    expect(workspace.version).toBe(0);
    expect(
      Object.entries(workspace.layouts).map(([mode, layout]) => [mode, onlyPane(layout).surface]),
    ).toEqual([
      ["chat", expect.objectContaining({ kind: "welcome", mode: "chat", title: "New thread" })],
      ["work", expect.objectContaining({ kind: "welcome", mode: "work", title: "New thread" })],
      ["code", expect.objectContaining({ kind: "welcome", mode: "code", title: "New thread" })],
    ]);
    expect(() => validateWorkspace(workspace)).not.toThrow();
  });

  it("rejects duplicate identities, unreachable focus and active panes, and limits", () => {
    const base = defaultWindowWorkspace(ids.window);
    const code = codePane(base);
    const expectRejected = (workspace: WindowWorkspace) =>
      expect(() => validateWorkspace(workspace)).toThrow(ShellPolicyRejected);

    expectRejected({ ...base, layouts: { ...base.layouts, work: base.layouts.chat } });
    expectRejected({ ...base, focusedPaneId: ids.paneA });
    expectRejected({ ...base, focusedPaneId: onlyPane(base.layouts.code).paneId });
    expectRejected({
      ...base,
      activePaneIds: { ...base.activePaneIds, code: onlyPane(base.layouts.chat).paneId },
    });

    let deep: WorkspaceLayoutNode = code;
    for (let depth = 1; depth <= MAX_LAYOUT_DEPTH; depth += 1) {
      deep = {
        kind: "split",
        nodeId: decodeLayoutNodeId(`10000000-0000-4000-8000-${String(depth).padStart(12, "0")}`),
        orientation: "horizontal",
        ratio: 0.5,
        first: deep,
        second: {
          ...code,
          nodeId: decodeLayoutNodeId(`20000000-0000-4000-8000-${String(depth).padStart(12, "0")}`),
          paneId: decodePaneId(`30000000-0000-4000-8000-${String(depth).padStart(12, "0")}`),
          surface: welcomeSurface(
            decodeWorkspaceTabId(`40000000-0000-4000-8000-${String(depth).padStart(12, "0")}`),
          ),
        },
      };
    }
    expectRejected({ ...base, layouts: { ...base.layouts, code: deep } });

    expectRejected({
      ...base,
      layouts: { ...base.layouts, code: codeLayoutWithPanes(MAX_WORKSPACE_PANES + 1) },
      activePaneIds: {
        ...base.activePaneIds,
        code: firstPaneId(codeLayoutWithPanes(MAX_WORKSPACE_PANES + 1)),
      },
    });
  });

  it("rejects welcome surfaces whose mode differs from the enclosing layout", () => {
    const base = defaultWindowWorkspace(ids.window);
    const chat = onlyPane(base.layouts.chat);

    expect(() =>
      validateWorkspace({
        ...base,
        layouts: { ...base.layouts, chat: { ...chat, surface: welcomeSurface(ids.tabA) } },
      }),
    ).toThrow(ShellPolicyRejected);
  });

  it("rejects text thread surfaces outside Chat layouts and accepts them in Chat", () => {
    const base = defaultWindowWorkspace(ids.window);
    const chat = onlyPane(base.layouts.chat);
    const code = onlyPane(base.layouts.code);
    const folderlessThreadSurface = decodeWorkspaceTab({
      kind: "thread",
      id: ids.tabA,
      threadId: ids.thread,
      mode: "chat",
      title: "Planning",
    });

    expect(
      validateWorkspace({
        ...base,
        layouts: { ...base.layouts, chat: { ...chat, surface: folderlessThreadSurface } },
      }),
    ).toMatchObject({
      layouts: { chat: { surface: folderlessThreadSurface } },
    });
    expect(() =>
      validateWorkspace({
        ...base,
        layouts: { ...base.layouts, code: { ...code, surface: folderlessThreadSurface } },
      }),
    ).toThrow(ShellPolicyRejected);
  });

  it("rejects Project surfaces whose mode differs from the enclosing layout", () => {
    const base = defaultWindowWorkspace(ids.window);
    const chat = onlyPane(base.layouts.chat);
    const mismatched = decodeWorkspaceTab({
      kind: "project",
      id: ids.tabA,
      projectId: ids.project,
      mode: "code",
      title: "Code Project",
    });

    expect(() =>
      validateWorkspace({
        ...base,
        layouts: { ...base.layouts, chat: { ...chat, surface: mismatched } },
      }),
    ).toThrow(ShellPolicyRejected);
  });

  it("accepts a layout exactly at depth 6", () => {
    const base = defaultWindowWorkspace(ids.window);
    const code = codeLayoutWithPanes(MAX_LAYOUT_DEPTH);
    const workspace = {
      ...base,
      layouts: { ...base.layouts, code },
      activePaneIds: { ...base.activePaneIds, code: firstPaneId(code) },
    };

    expect(validateWorkspace(workspace)).toBe(workspace);
  });

  it("accepts exactly 8 panes across the workspace", () => {
    const base = defaultWindowWorkspace(ids.window);
    const code = codeLayoutWithPanes(MAX_WORKSPACE_PANES - 2);
    const workspace = {
      ...base,
      layouts: { ...base.layouts, code },
      activePaneIds: { ...base.activePaneIds, code: firstPaneId(code) },
    };

    expect(validateWorkspace(workspace)).toBe(workspace);
  });
});

describe("workspace surface identity", () => {
  it("treats two welcome placeholders as distinct so a split may hold several", () => {
    expect(sameWorkspaceSurface(welcomeSurface(ids.tabA), welcomeSurface(ids.tabB))).toBe(false);
  });

  it("recognizes the same thread under a freshly minted surface id", () => {
    expect(
      sameWorkspaceSurface(
        overviewSurface(ids.tabA, "One title"),
        overviewSurface(ids.tabB, "Another"),
      ),
    ).toBe(true);
  });

  it("opens one pull request tab per pull request a thread worked on, apart from its own", () => {
    const tab = (id: typeof ids.tabA, number?: number) =>
      decodeWorkspaceTab({
        kind: "code-pr",
        id,
        threadId: ids.checkoutThread,
        mode: "code",
        title: "Pull request",
        ...(number === undefined
          ? {}
          : {
              pullRequest: {
                projectId: "00000000-0000-4000-8000-000000000001",
                repositoryOwner: "acme",
                repositoryName: "app",
                number,
              },
            }),
      });
    expect(sameWorkspaceSurface(tab(ids.tabA, 7), tab(ids.tabB, 7))).toBe(true);
    expect(sameWorkspaceSurface(tab(ids.tabA, 7), tab(ids.tabB, 8))).toBe(false);
    expect(sameWorkspaceSurface(tab(ids.tabA), tab(ids.tabB, 7))).toBe(false);
    expect(sameWorkspaceSurface(tab(ids.tabA), tab(ids.tabB))).toBe(true);
    const standalone = (id: typeof ids.tabA, number: number) =>
      decodeWorkspaceTab({
        kind: "code-pr",
        id,
        mode: "code",
        title: `#${String(number)}`,
        pullRequest: {
          projectId: "00000000-0000-4000-8000-000000000001",
          repositoryOwner: "acme",
          repositoryName: "app",
          number,
        },
      });
    expect(sameWorkspaceSurface(standalone(ids.tabA, 7), standalone(ids.tabB, 7))).toBe(true);
    expect(sameWorkspaceSurface(standalone(ids.tabA, 7), standalone(ids.tabB, 8))).toBe(false);
    expect(sameWorkspaceSurface(standalone(ids.tabA, 7), tab(ids.tabB, 7))).toBe(false);
  });

  it("keeps two files of one thread distinct by path and two terminals by identity", () => {
    const file = (id: typeof ids.tabA, relativePath: string) =>
      decodeWorkspaceTab({
        kind: "code-file",
        id,
        threadId: ids.checkoutThread,
        mode: "code",
        title: relativePath,
        relativePath,
      });
    expect(sameWorkspaceSurface(file(ids.tabA, "src/a.ts"), file(ids.tabB, "src/a.ts"))).toBe(true);
    expect(sameWorkspaceSurface(file(ids.tabA, "src/a.ts"), file(ids.tabB, "src/b.ts"))).toBe(
      false,
    );

    const terminal = (id: typeof ids.tabA, terminalId?: string) =>
      decodeWorkspaceTab({
        kind: "code-terminal",
        id,
        threadId: ids.checkoutThread,
        mode: "code",
        title: "Terminal",
        ...(terminalId === undefined ? {} : { terminalId }),
      });
    const shellA = "00000000-0000-4000-8000-00000000e001";
    const shellB = "00000000-0000-4000-8000-00000000e002";
    expect(sameWorkspaceSurface(terminal(ids.tabA, shellA), terminal(ids.tabB, shellA))).toBe(true);
    expect(sameWorkspaceSurface(terminal(ids.tabA, shellA), terminal(ids.tabB, shellB))).toBe(
      false,
    );
  });
});

describe("the room panes in a row or column share", () => {
  const id = (kind: number, n: number) =>
    `b${kind}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const pane = (n: number) => decodePaneId(id(2, n));
  const base = defaultWindowWorkspace(ids.window);
  const start = codePane(base).paneId;
  const beside = (
    workspace: WindowWorkspace,
    n: number,
    targetPaneId: PaneId,
    more: { readonly orientation?: "vertical"; readonly ratio?: number } = {},
  ) =>
    applyWorkspaceOperation(
      workspace,
      decodeWorkspaceOperation({
        kind: "split-pane",
        mode: "code",
        targetPaneId,
        surface: welcomeSurface(decodeWorkspaceTabId(id(3, n))),
        splitNodeId: id(4, n),
        newPaneNodeId: id(1, n),
        newPaneId: pane(n),
        orientation: "horizontal",
        placement: "after",
        ...more,
      }),
    );
  /** Each pane's part of the window in percent, in reading order. */
  const shares = (workspace: WindowWorkspace) => {
    const walk = (node: WorkspaceLayoutNode, whole: number): ReadonlyArray<number> =>
      node.kind === "pane"
        ? [Math.round(whole)]
        : [...walk(node.first, whole * node.ratio), ...walk(node.second, whole * (1 - node.ratio))];
    return walk(workspace.layouts.code, 100);
  };

  it("is equal as panes are opened one after another, wherever they are opened", () => {
    const two = beside(base, 1, start);
    const three = beside(two, 2, pane(1));
    expect([two, three, beside(three, 3, start)].map(shares)).toEqual([
      [50, 50],
      [33, 33, 33],
      [25, 25, 25, 25],
    ]);
  });

  it("stays as somebody dragged it, and as an operation that names a share asks", () => {
    const dragged = applyWorkspaceOperation(beside(base, 1, start), {
      kind: "resize-split",
      mode: "code",
      splitNodeId: decodeLayoutNodeId(id(4, 1)),
      ratio: 0.7,
    });
    expect(shares(beside(dragged, 2, pane(1)))).toEqual([70, 15, 15]);
    expect(shares(beside(beside(base, 1, start), 2, pane(1), { ratio: 0.5 }))).toEqual([
      50, 25, 25,
    ]);
  });

  it("goes to all the others when one closes or moves away", () => {
    const three = beside(beside(base, 1, start), 2, pane(1));
    expect(
      shares(applyWorkspaceOperation(three, { kind: "close-pane", mode: "code", paneId: pane(1) })),
    ).toEqual([50, 50]);
  });

  it("counts panes that stand over each other as one", () => {
    const stacked = beside(beside(base, 1, start), 2, pane(1), { orientation: "vertical" });
    expect(shares(stacked)).toEqual([50, 25, 25]);
    expect(shares(beside(stacked, 3, start))).toEqual([33, 33, 17, 17]);
  });
});

describe("workspace operations", () => {
  it("rejects opening a welcome surface into a different mode layout", () => {
    const base = defaultWindowWorkspace(ids.window);

    expect(() =>
      applyWorkspaceOperation(base, {
        kind: "open-surface",
        mode: "chat",
        paneId: onlyPane(base.layouts.chat).paneId,
        surface: welcomeSurface(ids.tabA),
      }),
    ).toThrow(ShellPolicyRejected);
  });

  it("opening a surface replaces the target pane's content instead of adding a view", () => {
    const base = defaultWindowWorkspace(ids.window);
    const paneId = codePane(base).paneId;
    const opened = applyWorkspaceOperation(
      base,
      decodeWorkspaceOperation({
        kind: "open-surface",
        mode: "code",
        paneId,
        surface: overviewSurface(ids.tabA),
      }),
    );

    expect(opened.layouts.code.kind).toBe("pane");
    expect(codePane(opened).surface).toMatchObject({ kind: "thread", id: ids.tabA });
    expect(opened.activePaneIds.code).toBe(paneId);
    expect(opened.version).toBe(base.version + 1);
  });

  it("opening a surface already visible in another pane activates that pane instead of duplicating it", () => {
    const base = defaultWindowWorkspace(ids.window);
    const paneId = codePane(base).paneId;
    const opened = applyWorkspaceOperation(base, {
      kind: "open-surface",
      mode: "code",
      paneId,
      surface: overviewSurface(ids.tabA),
    });
    const split = applyWorkspaceOperation(opened, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: paneId,
      surface: settingsSurface(ids.tabB),
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5,
    });
    expect(split.activePaneIds.code).toBe(ids.paneB);

    // A second open of the same thread carries a freshly minted surface id;
    // the workspace must find the existing view rather than mint another.
    const reopened = applyWorkspaceOperation(split, {
      kind: "open-surface",
      mode: "code",
      paneId: ids.paneB,
      surface: overviewSurface(ids.tabC),
    });
    expect(reopened.activePaneIds.code).toBe(paneId);
    expect(reopened.layouts.code).toEqual(split.layouts.code);
  });

  it("moves the zoom to the pane showing the opened surface while a pane is focused", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const paneId = codePane(base).paneId;
    const opened = applyWorkspaceOperation(base, {
      kind: "open-surface",
      mode: "code",
      paneId,
      surface: overviewSurface(ids.tabA),
    });
    const split = applyWorkspaceOperation(opened, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: paneId,
      surface: settingsSurface(ids.tabB),
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5,
    });
    const zoomed = applyWorkspaceOperation(split, {
      kind: "focus-pane",
      mode: "code",
      paneId: ids.paneB,
    });
    expect(zoomed.focusedPaneId).toBe(ids.paneB);

    const reopened = applyWorkspaceOperation(zoomed, {
      kind: "open-surface",
      mode: "code",
      paneId: ids.paneB,
      surface: overviewSurface(ids.tabC),
    });
    expect(reopened.focusedPaneId).toBe(paneId);
    expect(reopened.activePaneIds.code).toBe(paneId);
  });

  it("splits a pane on each edge and places the new surface in the new pane", () => {
    for (const [orientation, placement] of [
      ["horizontal", "before"],
      ["horizontal", "after"],
      ["vertical", "before"],
      ["vertical", "after"],
    ] as const) {
      const base = defaultWindowWorkspace(ids.window);
      const paneId = codePane(base).paneId;
      const split = applyWorkspaceOperation(
        base,
        decodeWorkspaceOperation({
          kind: "split-pane",
          mode: "code",
          targetPaneId: paneId,
          surface: overviewSurface(ids.tabA),
          splitNodeId: ids.splitA,
          newPaneNodeId: ids.nodeB,
          newPaneId: ids.paneB,
          orientation,
          placement,
          ratio: 0.7,
        }),
      );

      expect(split.layouts.code).toMatchObject({
        kind: "split",
        nodeId: ids.splitA,
        orientation,
        ratio: 0.7,
        [placement === "before" ? "first" : "second"]: {
          kind: "pane",
          paneId: ids.paneB,
          surface: { id: ids.tabA },
        },
        [placement === "before" ? "second" : "first"]: { kind: "pane", paneId },
      });
      expect(split.activePaneIds.code).toBe(ids.paneB);
    }
  });

  it("moves an already-visible surface into an edge drop instead of duplicating it", () => {
    const base = defaultWindowWorkspace(ids.window);
    const paneId = codePane(base).paneId;
    const opened = applyWorkspaceOperation(base, {
      kind: "open-surface",
      mode: "code",
      paneId,
      surface: overviewSurface(ids.tabA),
    });
    const split = applyWorkspaceOperation(opened, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: paneId,
      surface: settingsSurface(ids.tabB),
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5,
    });

    // Drag the overview (visible in the first pane) onto the settings pane's
    // edge: its old pane collapses and the surviving surface keeps its id.
    const moved = applyWorkspaceOperation(split, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: ids.paneB,
      surface: overviewSurface(ids.tabC),
      splitNodeId: ids.splitB,
      newPaneNodeId: ids.nodeC,
      newPaneId: ids.paneC,
      orientation: "vertical",
      placement: "before",
      ratio: 0.5,
    });

    expect(moved.layouts.code).toMatchObject({
      kind: "split",
      nodeId: ids.splitB,
      first: { kind: "pane", paneId: ids.paneC, surface: { kind: "thread", id: ids.tabA } },
      second: { kind: "pane", paneId: ids.paneB, surface: { kind: "settings" } },
    });
  });

  it("refuses to split a pane off itself", () => {
    const base = defaultWindowWorkspace(ids.window);
    const paneId = codePane(base).paneId;
    const opened = applyWorkspaceOperation(base, {
      kind: "open-surface",
      mode: "code",
      paneId,
      surface: overviewSurface(ids.tabA),
    });

    expect(() =>
      applyWorkspaceOperation(opened, {
        kind: "split-pane",
        mode: "code",
        targetPaneId: paneId,
        surface: overviewSurface(ids.tabB),
        splitNodeId: ids.splitA,
        newPaneNodeId: ids.nodeB,
        newPaneId: ids.paneB,
        orientation: "horizontal",
        placement: "after",
        ratio: 0.5,
      }),
    ).toThrow(ShellPolicyRejected);
  });

  it("a center drop replaces the pane's surface, collapsing the source pane of a visible surface", () => {
    const base = defaultWindowWorkspace(ids.window);
    const paneId = codePane(base).paneId;
    const opened = applyWorkspaceOperation(base, {
      kind: "open-surface",
      mode: "code",
      paneId,
      surface: overviewSurface(ids.tabA),
    });
    const split = applyWorkspaceOperation(opened, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: paneId,
      surface: settingsSurface(ids.tabB),
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5,
    });

    const replaced = applyWorkspaceOperation(split, {
      kind: "replace-pane-surface",
      mode: "code",
      paneId: ids.paneB,
      surface: overviewSurface(ids.tabC),
    });

    // Two panes held overview and settings; dropping the overview on the
    // settings pane's center leaves one pane showing the overview.
    expect(replaced.layouts.code).toMatchObject({
      kind: "pane",
      paneId: ids.paneB,
      surface: { kind: "thread", id: ids.tabA },
    });
    expect(replaced.activePaneIds.code).toBe(ids.paneB);
  });

  it("closing a pane collapses its split and closing the last pane resets to welcome", () => {
    const base = defaultWindowWorkspace(ids.window);
    const paneId = codePane(base).paneId;
    const split = applyWorkspaceOperation(base, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: paneId,
      surface: overviewSurface(ids.tabA),
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5,
    });

    const collapsed = applyWorkspaceOperation(split, {
      kind: "close-pane",
      mode: "code",
      paneId,
    });
    expect(collapsed.layouts.code).toMatchObject({ kind: "pane", paneId: ids.paneB });
    expect(collapsed.activePaneIds.code).toBe(ids.paneB);

    const emptied = applyWorkspaceOperation(collapsed, {
      kind: "close-pane",
      mode: "code",
      paneId: ids.paneB,
    });
    expect(codePane(emptied).surface).toMatchObject({ kind: "welcome", mode: "code" });
  });

  it("an open that asks for the whole window leaves its pane as the mode's only pane", () => {
    const base = applyWorkspaceOperation(defaultWindowWorkspace(ids.window), {
      kind: "set-active-mode",
      mode: "code",
    });
    const paneId = codePane(base).paneId;
    const split = applyWorkspaceOperation(base, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: paneId,
      surface: overviewSurface(ids.tabA),
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5,
    });
    const draft = decodeWorkspaceTab({
      kind: "draft-thread",
      id: ids.tabC,
      mode: "code",
      title: "New Code thread",
    });

    // The same open without the request keeps the split, as every open does.
    const beside = applyWorkspaceOperation(split, {
      kind: "open-surface",
      mode: "code",
      paneId: ids.paneB,
      surface: draft,
    });
    expect(beside.layouts.code.kind).toBe("split");

    const alone = applyWorkspaceOperation(split, {
      kind: "open-surface",
      mode: "code",
      paneId: ids.paneB,
      surface: draft,
      alone: true,
    });
    expect(alone.layouts.code).toMatchObject({
      kind: "pane",
      paneId: ids.paneB,
      surface: { kind: "draft-thread", id: ids.tabC },
    });
    expect(alone.activePaneIds.code).toBe(ids.paneB);

    // A zoom on one pane of the split ends with the split.
    const zoomed = applyWorkspaceOperation(split, {
      kind: "focus-pane",
      mode: "code",
      paneId,
    });
    const aloneFromZoom = applyWorkspaceOperation(zoomed, {
      kind: "open-surface",
      mode: "code",
      paneId,
      surface: draft,
      alone: true,
    });
    expect(aloneFromZoom.layouts.code).toMatchObject({ kind: "pane", paneId });
    expect(aloneFromZoom.focusedPaneId).toBeUndefined();
  });

  it("clamps resize ratios to the supported range", () => {
    const base = defaultWindowWorkspace(ids.window);
    const paneId = codePane(base).paneId;
    const split = applyWorkspaceOperation(base, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: paneId,
      surface: overviewSurface(ids.tabA),
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5,
    });

    const resized = applyWorkspaceOperation(split, {
      kind: "resize-split",
      mode: "code",
      splitNodeId: ids.splitA,
      ratio: 9,
    });
    expect(resized.layouts.code).toMatchObject({ ratio: 0.8 });
  });

  it("focuses only reachable active-mode panes, unfocuses, resets, and switches modes", () => {
    const base = { ...defaultWindowWorkspace(ids.window), activeMode: "code" as const };
    const codePaneId = codePane(base).paneId;
    const focused = applyWorkspaceOperation(
      base,
      decodeWorkspaceOperation({ kind: "focus-pane", mode: "code", paneId: codePaneId }),
    );
    expect(focused.focusedPaneId).toBe(codePaneId);
    expect(focused.activePaneIds.code).toBe(codePaneId);

    expect(() =>
      applyWorkspaceOperation(
        focused,
        decodeWorkspaceOperation({
          kind: "focus-pane",
          mode: "chat",
          paneId: onlyPane(base.layouts.chat).paneId,
        }),
      ),
    ).toThrow(ShellPolicyRejected);

    const unfocused = applyWorkspaceOperation(
      focused,
      decodeWorkspaceOperation({ kind: "unfocus-pane", mode: "code" }),
    );
    expect(unfocused.focusedPaneId).toBeUndefined();

    const switched = applyWorkspaceOperation(
      focused,
      decodeWorkspaceOperation({ kind: "set-active-mode", mode: "chat" }),
    );
    expect(switched.activeMode).toBe("chat");
    expect(switched.focusedPaneId).toBeUndefined();

    const changedChat = applyWorkspaceOperation(
      switched,
      decodeWorkspaceOperation({
        kind: "open-surface",
        mode: "chat",
        paneId: onlyPane(switched.layouts.chat).paneId,
        surface: { kind: "settings", id: ids.tabC, title: "Settings" },
      }),
    );
    const reset = applyWorkspaceOperation(
      changedChat,
      decodeWorkspaceOperation({ kind: "reset-mode", mode: "chat" }),
    );
    expect(onlyPane(reset.layouts.chat).surface).toMatchObject({ kind: "welcome", mode: "chat" });
    expect(reset.layouts.code).toBe(changedChat.layouts.code);
  });

  it("rejects malformed references, duplicate identities, and colliding splits", () => {
    const base = defaultWindowWorkspace(ids.window);
    const paneId = codePane(base).paneId;
    const existingSurface = codePane(base).surface;
    const rejectOp = (operation: Parameters<typeof applyWorkspaceOperation>[1]) =>
      expect(() => applyWorkspaceOperation(base, operation)).toThrow(ShellPolicyRejected);

    rejectOp({
      kind: "open-surface",
      mode: "code",
      paneId: ids.paneA,
      surface: overviewSurface(ids.tabA),
    });
    rejectOp({
      kind: "open-surface",
      mode: "code",
      paneId,
      surface: overviewSurface(existingSurface.id),
    });
    rejectOp({ kind: "close-pane", mode: "code", paneId: ids.paneA });
    rejectOp({
      kind: "split-pane",
      mode: "code",
      targetPaneId: paneId,
      surface: overviewSurface(ids.tabA),
      splitNodeId: codePane(base).nodeId,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "vertical",
      placement: "after",
      ratio: 0.5,
    });
    rejectOp({
      kind: "split-pane",
      mode: "code",
      targetPaneId: paneId,
      surface: overviewSurface(ids.tabA),
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: paneId,
      orientation: "vertical",
      placement: "after",
      ratio: 0.5,
    });
  });
});

describe("workspace context validation", () => {
  it("rejects Browser and Files surfaces when the mode context has no bound root", () => {
    const base = defaultWindowWorkspace(ids.window);
    const browserSurface = decodeWorkspaceTab({
      kind: "browser",
      id: ids.tabA,
      mode: "code",
      title: "Browser",
    });
    expect(() => validateWorkspace(withCodeSurface(base, browserSurface))).toThrow(
      ShellPolicyRejected,
    );
  });

  it("accepts Browser and Files surfaces when the mode context binds a root", () => {
    const base = defaultWindowWorkspace(ids.window);
    const browserSurface = decodeWorkspaceTab({
      kind: "browser",
      id: ids.tabA,
      mode: "code",
      title: "Browser",
    });
    const bound: WindowWorkspace = {
      ...withCodeSurface(base, browserSurface),
      contextByMode: {
        chat: base.contextByMode.chat,
        work: base.contextByMode.work,
        code: {
          host: base.contextByMode.code.host,
          mode: "code",
          projectId: ids.project,
          boundRoot: "/home/repo",
        },
      },
    };
    expect(validateWorkspace(bound)).toBeDefined();
  });

  it("accepts a Project surface whose Project differs from the mode context (authority enforced at server boundary)", () => {
    const base = defaultWindowWorkspace(ids.window);
    const projectSurface = decodeWorkspaceTab({
      kind: "project",
      id: ids.tabA,
      projectId: ids.project,
      mode: "code",
      title: "Project",
    });
    const otherProject = decodeProjectId("00000000-0000-4000-8000-000000000502");
    // validateWorkspace is structural; cross-Project authority is enforced by
    // resolveWorkspaceContext at the server boundary so cross-context opens can
    // surface the cross-context failure with an Open-in-new-window offer.
    expect(() =>
      validateWorkspace({
        ...withCodeSurface(base, projectSurface),
        contextByMode: {
          chat: base.contextByMode.chat,
          work: base.contextByMode.work,
          code: {
            host: base.contextByMode.code.host,
            mode: "code",
            projectId: otherProject,
            boundRoot: "/home/other",
          },
        },
      } satisfies WindowWorkspace),
    ).not.toThrow();
  });
});

describe("set-side-chat-sidecar", () => {
  const sidecarThreadId = decodeThreadId("00000000-0000-4000-8000-000000000201");
  const sourceThreadId = "00000000-0000-4000-8000-000000000101";

  function workspaceWithSideChat(sidecar?: string) {
    const base = defaultWindowWorkspace(ids.window);
    const work = onlyPane(base.layouts.work);
    const surface = decodeWorkspaceTab({
      kind: "side-chat",
      id: ids.tabA,
      mode: "work",
      title: "Side Chat about Release notes",
      sourceThreadId,
      ...(sidecar === undefined ? {} : { sidecarThreadId: sidecar }),
    });
    return applyWorkspaceOperation(
      base,
      decodeWorkspaceOperation({
        kind: "open-surface",
        mode: "work",
        paneId: work.paneId,
        surface,
      }),
    );
  }

  it("records the sidecar a Side Chat pane was showing so a restart can reopen it", () => {
    const opened = workspaceWithSideChat();
    const work = onlyPane(opened.layouts.work);
    const recorded = applyWorkspaceOperation(
      opened,
      decodeWorkspaceOperation({
        kind: "set-side-chat-sidecar",
        mode: "work",
        paneId: work.paneId,
        sidecarThreadId,
      }),
    );
    const surface = onlyPane(recorded.layouts.work).surface;
    expect(surface.kind).toBe("side-chat");
    if (surface.kind !== "side-chat") throw new Error("expected a Side Chat surface");
    expect(String(surface.sidecarThreadId)).toBe(String(sidecarThreadId));
  });

  it("is a no-op when the pane already names that sidecar", () => {
    const opened = workspaceWithSideChat(String(sidecarThreadId));
    const work = onlyPane(opened.layouts.work);
    const recorded = applyWorkspaceOperation(
      opened,
      decodeWorkspaceOperation({
        kind: "set-side-chat-sidecar",
        mode: "work",
        paneId: work.paneId,
        sidecarThreadId,
      }),
    );
    const surface = onlyPane(recorded.layouts.work).surface;
    if (surface.kind !== "side-chat") throw new Error("expected a Side Chat surface");
    expect(String(surface.sidecarThreadId)).toBe(String(sidecarThreadId));
  });

  it("refuses to swap a Side Chat pane onto a different sidecar", () => {
    const opened = workspaceWithSideChat("00000000-0000-4000-8000-000000000202");
    const work = onlyPane(opened.layouts.work);
    expect(() =>
      applyWorkspaceOperation(
        opened,
        decodeWorkspaceOperation({
          kind: "set-side-chat-sidecar",
          mode: "work",
          paneId: work.paneId,
          sidecarThreadId,
        }),
      ),
    ).toThrow(ShellPolicyRejected);
  });

  it("rejects the operation for a pane that does not show Side Chat", () => {
    const base = defaultWindowWorkspace(ids.window);
    const work = onlyPane(base.layouts.work);
    expect(() =>
      applyWorkspaceOperation(
        base,
        decodeWorkspaceOperation({
          kind: "set-side-chat-sidecar",
          mode: "work",
          paneId: work.paneId,
          sidecarThreadId,
        }),
      ),
    ).toThrow(ShellPolicyRejected);
  });
});

describe("workspace surface descriptors", () => {
  it("exposes Thread and Side Chat in every mode without a bound root", () => {
    const chat = resolveSurfaceDescriptors({
      host: baseHost(),
      mode: "chat",
      projectId: null,
      boundRoot: null,
    });
    expect(chat.map((d) => d.kind)).toContain("thread");
    expect(chat.map((d) => d.kind)).toContain("side-chat");
    expect(chat.find((d) => d.kind === "browser")?.available).toBe(false);
    expect(chat.find((d) => d.kind === "files")?.available).toBe(false);
    expect(chat.some((d) => d.kind === "terminal")).toBe(false);
  });

  it("enables Browser and Files once a root is bound; Terminal/Diff/Git-Review are thread-scoped, not launcher surfaces", () => {
    const code = resolveSurfaceDescriptors({
      host: baseHost(),
      mode: "code",
      projectId: ids.project,
      boundRoot: "/home/repo",
    });
    expect(code.find((d) => d.kind === "browser")?.available).toBe(true);
    expect(code.find((d) => d.kind === "files")?.available).toBe(true);
    // terminal, diff, and git-review require an active checkout thread context and
    // are opened within a checkout thread via code surface controls, so they are
    // not advertised in the surface catalog.
    expect(code.some((d) => d.kind === "terminal")).toBe(false);
    expect(code.some((d) => d.kind === "diff")).toBe(false);
    expect(code.some((d) => d.kind === "git-review")).toBe(false);
  });

  it("never exposes Terminal, Diff, or Git/Review in any mode catalog", () => {
    const work = resolveSurfaceDescriptors({
      host: baseHost(),
      mode: "work",
      projectId: ids.project,
      boundRoot: "/home/folder",
    });
    expect(work.some((d) => d.kind === "terminal")).toBe(false);
    expect(work.some((d) => d.kind === "diff")).toBe(false);
    expect(work.some((d) => d.kind === "git-review")).toBe(false);
    const code = resolveSurfaceDescriptors({
      host: baseHost(),
      mode: "code",
      projectId: ids.project,
      boundRoot: "/home/repo",
    });
    expect(code.some((d) => d.kind === "terminal")).toBe(false);
    expect(code.some((d) => d.kind === "diff")).toBe(false);
    expect(code.some((d) => d.kind === "git-review")).toBe(false);
  });
});

describe("workspace context resolution", () => {
  const host = baseHost();
  const projectSurface = decodeWorkspaceTab({
    kind: "project",
    id: ids.tabA,
    projectId: ids.project,
    mode: "code",
    title: "Project",
  });
  const otherProject = decodeProjectId("00000000-0000-4000-8000-000000000502");

  it("anchors an unfiled context to the opened Project surface", () => {
    const base = defaultWindowWorkspace(ids.window);
    const code = codePane(base);
    const resolved = resolveWorkspaceContext(
      withCodeSurface(base, projectSurface),
      { kind: "open-surface", mode: "code", paneId: code.paneId, surface: projectSurface },
      {
        tabContext: (tab) =>
          tab.kind === "project"
            ? { host, mode: "code", projectId: tab.projectId, boundRoot: "/home/repo" }
            : undefined,
      },
    );
    expect(resolved.contextByMode.code.projectId).toBe(ids.project);
    expect(resolved.contextByMode.code.boundRoot).toBe("/home/repo");
  });

  it("opens a moved thread's erased pane as its tombstone without binding a Project, and still refuses any other missing thread", () => {
    const base = defaultWindowWorkspace(ids.window);
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: base.contextByMode.work,
        code: { host, mode: "code", projectId: otherProject, boundRoot: "/home/other" },
      },
    };
    const departedId = decodeThreadId("00000000-0000-4000-8000-000000000601");
    const missingId = decodeThreadId("00000000-0000-4000-8000-000000000602");
    const surface = (threadId: typeof departedId) =>
      decodeWorkspaceTab({
        kind: "thread",
        id: ids.tabA,
        threadId,
        mode: "code",
        title: "Moved thread",
      });
    const terminal = decodeWorkspaceTab({
      kind: "code-terminal",
      id: ids.tabA,
      threadId: departedId,
      mode: "code",
      title: "Terminal",
    });
    const resolves = {
      // Both records are gone; only one moved away.
      tabContext: () => undefined,
      departedThread: (tab: WorkspaceTab) =>
        "threadId" in tab && String(tab.threadId) === String(departedId),
    };
    const paneId = codePane(base).paneId;

    for (const kind of ["open-surface", "switch-project-surface"] as const) {
      const operation =
        kind === "open-surface"
          ? { kind, mode: "code" as const, paneId, surface: surface(departedId) }
          : { kind, mode: "code" as const, surface: surface(departedId) };
      const resolved = resolveWorkspaceContext(anchored, operation, resolves);
      expect(resolved.contextByMode.code, kind).toEqual(anchored.contextByMode.code);
    }
    expect(() =>
      resolveWorkspaceContext(
        anchored,
        { kind: "open-surface", mode: "code", paneId, surface: surface(missingId) },
        resolves,
      ),
    ).toThrow(WorkspaceContextRejected);
    // Only the thread's own pane opens as a tombstone, never its other surfaces.
    expect(() =>
      resolveWorkspaceContext(
        anchored,
        { kind: "open-surface", mode: "code", paneId, surface: terminal },
        resolves,
      ),
    ).toThrow(WorkspaceContextRejected);
  });

  it("opens another Project's surface in its own pane and keeps the window's lead", () => {
    const base = defaultWindowWorkspace(ids.window);
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: base.contextByMode.work,
        code: { host, mode: "code", projectId: otherProject, boundRoot: "/home/other" },
      },
    };
    const operation = decodeWorkspaceOperation({
      kind: "open-surface",
      mode: "code",
      paneId: codePane(base).paneId,
      surface: projectSurface,
    });
    const resolves = {
      tabContext: (tab: WorkspaceTab) =>
        tab.kind === "project"
          ? { host, mode: "code" as const, projectId: tab.projectId, boundRoot: "/home/repo" }
          : undefined,
    };
    const resolved = resolveWorkspaceContext(anchored, operation, resolves);
    expect(resolved.contextByMode.code).toEqual(anchored.contextByMode.code);
    const placed = recordPaneContext(
      applyWorkspaceOperation(resolved, operation),
      operation,
      resolves,
    );
    expect(codePane(placed).context).toEqual({
      host,
      mode: "code",
      projectId: ids.project,
      boundRoot: "/home/repo",
    });
    expect(placed.contextByMode.code.projectId).toBe(otherProject);
    expect(admissionSet(placed, "code")).toEqual([otherProject, ids.project]);
  });

  it("admits an edge-dropped Project while its pane is open and no longer once it closes", () => {
    const base = defaultWindowWorkspace(ids.window);
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: base.contextByMode.work,
        code: { host, mode: "code", projectId: otherProject, boundRoot: "/home/other" },
      },
    };
    // A sidebar drag lands as split-pane without passing through open-surface,
    // so the dropped surface's Project must still come from the resolver.
    const operation = decodeWorkspaceOperation({
      kind: "split-pane",
      mode: "code",
      targetPaneId: codePane(base).paneId,
      surface: projectSurface,
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5,
    });
    const resolves = {
      tabContext: (tab: WorkspaceTab) =>
        tab.kind === "project"
          ? { host, mode: "code" as const, projectId: tab.projectId, boundRoot: "/home/repo" }
          : undefined,
    };
    const split = recordPaneContext(
      applyWorkspaceOperation(resolveWorkspaceContext(anchored, operation, resolves), operation),
      operation,
      resolves,
    );
    const third = decodeProjectId("00000000-0000-4000-8000-000000000503");
    expect(windowAdmitsProject(split, "code", otherProject)).toBe(true);
    expect(windowAdmitsProject(split, "code", ids.project)).toBe(true);
    expect(windowAdmitsProject(split, "code", third)).toBe(false);
    // The Code layout's Project reaches nothing in the Work layout.
    expect(windowAdmitsProject(split, "work", ids.project)).toBe(false);

    const closed = applyWorkspaceOperation(split, {
      kind: "close-pane",
      mode: "code",
      paneId: ids.paneB,
    });
    expect(windowAdmitsProject(closed, "code", ids.project)).toBe(false);
    expect(windowAdmitsProject(closed, "code", otherProject)).toBe(true);

    // A thread on the Zen desk in front adds its own Project, in its own mode.
    const withDesk = {
      ...closed,
      deskThreads: () => [{ mode: "code" as const, threadId: "desk-thread", projectId: third }],
    };
    expect(windowAdmitsProject(withDesk, "code", third)).toBe(true);
    expect(windowAdmitsProject(withDesk, "work", third)).toBe(false);
    expect(windowAdmitsProject(withDesk, "code", ids.project)).toBe(false);
  });

  it("switches the mode context and replaces its layout for an explicit Project switch", () => {
    const base = defaultWindowWorkspace(ids.window);
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        ...base.contextByMode,
        code: { host, mode: "code", projectId: otherProject, boundRoot: "/home/other" },
      },
    };
    const operation = decodeWorkspaceOperation({
      kind: "switch-project-surface",
      mode: "code",
      surface: projectSurface,
    });
    const resolved = resolveWorkspaceContext(anchored, operation, {
      tabContext: (candidate) =>
        candidate.kind === "project"
          ? { host, mode: "code", projectId: candidate.projectId, boundRoot: "/home/repo" }
          : undefined,
    });
    const switched = applyWorkspaceOperation(resolved, operation);

    expect(switched.contextByMode.code).toEqual({
      host,
      mode: "code",
      projectId: ids.project,
      boundRoot: "/home/repo",
    });
    expect(codePane(switched).surface).toEqual(projectSurface);
  });

  it("opens a text thread outside any Project by switching back to the no-Project context", () => {
    const base = defaultWindowWorkspace(ids.window);
    const chat = onlyPane(base.layouts.chat);
    const outgoingSurface = decodeWorkspaceTab({
      kind: "thread",
      id: ids.tabB,
      threadId: ids.thread,
      mode: "chat",
      title: "Bound Project thread",
    });
    const targetSurface = decodeWorkspaceTab({
      kind: "thread",
      id: ids.tabC,
      threadId: decodeThreadId("00000000-0000-4000-8000-000000000611"),
      mode: "chat",
      title: "Unfiled thread",
    });
    const anchored: WindowWorkspace = {
      ...base,
      layouts: { ...base.layouts, chat: { ...chat, surface: outgoingSurface } },
      contextByMode: {
        ...base.contextByMode,
        chat: { host, mode: "chat", projectId: ids.project, boundRoot: null },
      },
    };
    const operation = decodeWorkspaceOperation({
      kind: "switch-project-surface",
      mode: "chat",
      surface: targetSurface,
    });

    const resolved = resolveWorkspaceContext(anchored, operation, {
      tabContext: (candidate) =>
        candidate.kind === "thread"
          ? { host, mode: "chat", projectId: null, boundRoot: null }
          : undefined,
    });
    const switched = applyWorkspaceOperation(resolved, operation);

    expect(switched.contextByMode.chat).toEqual({
      host,
      mode: "chat",
      projectId: null,
      boundRoot: null,
    });
    expect(switched.stowedLayouts[0]?.context.projectId).toBe(ids.project);
    expect(onlyPane(switched.layouts.chat).surface).toEqual(targetSurface);
  });

  it("still refuses Work and Code switches to a surface with no Project", () => {
    const base = defaultWindowWorkspace(ids.window);
    for (const mode of ["work", "code"] as const) {
      const surface = decodeWorkspaceTab({
        kind: "thread",
        id: mode === "work" ? ids.tabB : ids.tabC,
        ...(mode === "work"
          ? { threadId: decodeThreadId("00000000-0000-4000-8000-000000000603") }
          : { threadId: ids.checkoutThread }),
        mode,
        title: `${mode} thread`,
      });
      const operation = decodeWorkspaceOperation({
        kind: "switch-project-surface",
        mode,
        surface,
      });

      expect(() =>
        resolveWorkspaceContext(
          {
            ...base,
            contextByMode: {
              ...base.contextByMode,
              [mode]:
                mode === "work"
                  ? { host, mode, projectId: ids.project, boundRoot: "/home/folder" }
                  : { host, mode, projectId: ids.project, boundRoot: "/home/repo" },
            },
          },
          operation,
          {
            tabContext: (candidate) =>
              candidate.kind === "thread"
                ? { host, mode, projectId: null, boundRoot: null }
                : undefined,
          },
        ),
      ).toThrow(WorkspaceContextRejected);
    }
  });

  it("stows the outgoing Project layout and restores it when switching back", () => {
    const base = defaultWindowWorkspace(ids.window);
    const code = codePane(base);
    const threadSurfaceA1 = decodeWorkspaceTab({
      kind: "thread",
      id: ids.tabB,
      threadId: ids.checkoutThread,
      mode: "code",
      title: "A first",
    });
    const threadSurfaceA2 = decodeWorkspaceTab({
      kind: "code-file",
      id: ids.tabC,
      threadId: ids.checkoutThread,
      mode: "code",
      title: "src/a.ts",
      relativePath: "src/a.ts",
    });
    const splitLayout: WorkspaceLayoutNode = {
      kind: "split",
      nodeId: ids.splitA,
      orientation: "horizontal",
      ratio: 0.5,
      first: { ...code, nodeId: ids.nodeA, paneId: ids.paneA, surface: threadSurfaceA1 },
      second: { ...code, nodeId: ids.nodeB, paneId: ids.paneB, surface: threadSurfaceA2 },
    };
    const anchored: WindowWorkspace = {
      ...base,
      layouts: { ...base.layouts, code: splitLayout },
      activePaneIds: { ...base.activePaneIds, code: ids.paneB },
      contextByMode: {
        ...base.contextByMode,
        code: { host, mode: "code", projectId: otherProject, boundRoot: "/home/other" },
      },
    };
    const switchToB = decodeWorkspaceOperation({
      kind: "switch-project-surface",
      mode: "code",
      surface: projectSurface,
    });
    const resolverB = {
      tabContext: (candidate: typeof projectSurface) =>
        candidate.kind === "project"
          ? { host, mode: "code" as const, projectId: candidate.projectId, boundRoot: "/home/repo" }
          : undefined,
    };
    const inB = applyWorkspaceOperation(
      resolveWorkspaceContext(anchored, switchToB, resolverB),
      switchToB,
    );
    expect(codePane(inB).surface).toEqual(projectSurface);
    expect(inB.stowedLayouts).toHaveLength(1);
    expect(inB.stowedLayouts[0]?.context.projectId).toBe(otherProject);
    expect(inB.stowedLayouts[0]?.layout).toEqual(splitLayout);
    expect(inB.stowedLayouts[0]?.activePaneId).toBe(ids.paneB);

    const returnSurface = decodeWorkspaceTab({
      kind: "project",
      id: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000104"),
      projectId: otherProject,
      mode: "code",
      title: "Project A",
    });
    const switchToA = decodeWorkspaceOperation({
      kind: "switch-project-surface",
      mode: "code",
      surface: returnSurface,
    });
    const resolverA = {
      tabContext: (candidate: typeof returnSurface) =>
        candidate.kind === "project"
          ? {
              host,
              mode: "code" as const,
              projectId: candidate.projectId,
              boundRoot: "/home/other",
            }
          : undefined,
    };
    const backInA = applyWorkspaceOperation(
      resolveWorkspaceContext(inB, switchToA, resolverA),
      switchToA,
    );

    expect(backInA.contextByMode.code).toEqual({
      host,
      mode: "code",
      projectId: otherProject,
      boundRoot: "/home/other",
    });
    expect(backInA.layouts.code).toMatchObject({ kind: "split" });
    const restoredFirst = onlyPane(
      backInA.layouts.code.kind === "split" ? backInA.layouts.code.first : backInA.layouts.code,
    );
    expect(restoredFirst.surface).toEqual(threadSurfaceA1);
    // The Project surface replaces the restored active pane's content: a pane
    // holds one surface, so returning to a Project shows its overview where
    // the last-active surface was rather than growing the layout.
    const restoredSecond = onlyPane(
      backInA.layouts.code.kind === "split" ? backInA.layouts.code.second : backInA.layouts.code,
    );
    expect(restoredSecond.surface).toEqual(returnSurface);
    expect(backInA.activePaneIds.code).toBe(ids.paneB);
    expect(backInA.stowedLayouts).toHaveLength(1);
    expect(backInA.stowedLayouts[0]?.context.projectId).toBe(ids.project);
  });

  it("does not stow a welcome-only outgoing layout", () => {
    const base = defaultWindowWorkspace(ids.window);
    const operation = decodeWorkspaceOperation({
      kind: "switch-project-surface",
      mode: "code",
      surface: projectSurface,
    });
    const switched = applyWorkspaceOperation(
      resolveWorkspaceContext(base, operation, {
        tabContext: (candidate) =>
          candidate.kind === "project"
            ? {
                host,
                mode: "code" as const,
                projectId: candidate.projectId,
                boundRoot: "/home/repo",
              }
            : undefined,
      }),
      operation,
    );
    expect(switched.stowedLayouts).toEqual([]);
    expect(codePane(switched).surface).toEqual(projectSurface);
  });

  it("rejects stowed layouts beyond the bounded count or with duplicate contexts", () => {
    const base = defaultWindowWorkspace(ids.window);
    const code = codePane(base);
    const entry = (index: number) => ({
      context: {
        host,
        mode: "code" as const,
        projectId: decodeProjectId(`b1000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
        boundRoot: `/home/repo-${index}`,
      },
      layout: { ...code, surface: welcomeSurface(ids.tabA) },
      activePaneId: code.paneId,
    });
    const within = { ...base, stowedLayouts: Array.from({ length: 12 }, (_, i) => entry(i)) };
    expect(() => validateWorkspace(within)).not.toThrow();
    const beyond = { ...base, stowedLayouts: Array.from({ length: 13 }, (_, i) => entry(i)) };
    expect(() => validateWorkspace(beyond)).toThrow(ShellPolicyRejected);
    const duplicate = { ...base, stowedLayouts: [entry(1), entry(1)] };
    expect(() => validateWorkspace(duplicate)).toThrow(ShellPolicyRejected);
  });

  it("records the Project the host resolves for a surface, never the one the surface names", () => {
    const base = defaultWindowWorkspace(ids.window);
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        ...base.contextByMode,
        code: { host, mode: "code", projectId: otherProject, boundRoot: "/home/other" },
      },
    };
    const resolvedProject = decodeProjectId("00000000-0000-4000-8000-000000000503");
    // The surface claims ids.project; the host's record of it says otherwise.
    const operation = decodeWorkspaceOperation({
      kind: "open-surface",
      mode: "code",
      paneId: codePane(base).paneId,
      surface: projectSurface,
    });
    const resolves = {
      tabContext: () => ({
        host,
        mode: "code" as const,
        projectId: resolvedProject,
        boundRoot: "/home/third",
      }),
    };
    const placed = recordPaneContext(
      applyWorkspaceOperation(resolveWorkspaceContext(anchored, operation, resolves), operation),
      operation,
      resolves,
    );
    expect(codePane(placed).context?.projectId).toBe(resolvedProject);
    expect(windowAdmitsProject(placed, "code", ids.project)).toBe(false);
  });

  it("rejects Browser and Files surfaces when no root is bound", () => {
    const base = defaultWindowWorkspace(ids.window);
    const browserSurface = decodeWorkspaceTab({
      kind: "browser",
      id: ids.tabA,
      mode: "code",
      title: "Browser",
    });
    expect(() =>
      resolveWorkspaceContext(
        base,
        {
          kind: "open-surface",
          mode: "code",
          paneId: codePane(base).paneId,
          surface: browserSurface,
        },
        { tabContext: () => undefined },
      ),
    ).toThrow(WorkspaceContextRejected);
  });

  it("rejects a cross-host surface with a new-window offer", () => {
    const base = defaultWindowWorkspace(ids.window);
    const remoteHost = "remote-host";
    const folderlessThreadSurface = decodeWorkspaceTab({
      kind: "thread",
      id: ids.tabA,
      threadId: ids.thread,
      mode: "chat",
      title: "Thread",
    });
    expect(() =>
      resolveWorkspaceContext(
        base,
        {
          kind: "open-surface",
          mode: "chat",
          paneId: onlyPane(base.layouts.chat).paneId,
          surface: folderlessThreadSurface,
        },
        {
          tabContext: () => ({
            host: remoteHost as never,
            mode: "chat",
            projectId: null,
            boundRoot: null,
          }),
        },
      ),
    ).toThrow(WorkspaceContextRejected);
  });

  it("rebinds the context when the same Project relinks to a new canonical root", () => {
    const base = defaultWindowWorkspace(ids.window);
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: base.contextByMode.work,
        code: { host, mode: "code", projectId: ids.project, boundRoot: "/home/old-root" },
      },
    };
    const resolved = resolveWorkspaceContext(
      anchored,
      {
        kind: "open-surface",
        mode: "code",
        paneId: codePane(base).paneId,
        surface: projectSurface,
      },
      {
        tabContext: (tab) =>
          tab.kind === "project"
            ? { host, mode: "code", projectId: tab.projectId, boundRoot: "/home/new-root" }
            : undefined,
      },
    );
    expect(resolved.contextByMode.code.boundRoot).toBe("/home/new-root");
    expect(resolved.contextByMode.code.projectId).toBe(ids.project);
  });

  it("rejects a thread surface whose Project context cannot be resolved", () => {
    const base = defaultWindowWorkspace(ids.window);
    const folderlessThreadSurface = decodeWorkspaceTab({
      kind: "thread",
      id: ids.tabA,
      threadId: ids.thread,
      mode: "chat",
      title: "Thread",
    });
    expect(() =>
      resolveWorkspaceContext(
        base,
        {
          kind: "open-surface",
          mode: "chat",
          paneId: onlyPane(base.layouts.chat).paneId,
          surface: folderlessThreadSurface,
        },
        { tabContext: () => undefined },
      ),
    ).toThrow(WorkspaceContextRejected);
  });

  it.each(["code", "work"] as const)(
    "refuses to open a %s thread surface whose Project cannot be resolved",
    (mode) => {
      const base = defaultWindowWorkspace(ids.window);
      const layout = onlyPane(base.layouts[mode]);
      const unresolvableSurface = decodeWorkspaceTab(
        mode === "code"
          ? {
              kind: "thread",
              id: ids.tabA,
              threadId: ids.checkoutThread,
              mode,
              title: "Issue 204",
              hostId: base.contextByMode.code.host,
            }
          : {
              kind: "thread",
              id: ids.tabA,
              threadId: decodeThreadId("00000000-0000-4000-8000-000000000603"),
              mode,
              title: "Quarterly brief",
              hostId: base.contextByMode.work.host,
            },
      );

      expect(() =>
        resolveWorkspaceContext(
          base,
          { kind: "open-surface", mode, paneId: layout.paneId, surface: unresolvableSurface },
          { tabContext: () => undefined },
        ),
      ).toThrow(WorkspaceContextRejected);
    },
  );

  it("anchors an unbound context to the opened preview surface's Project", () => {
    const base = defaultWindowWorkspace(ids.window);
    const previewSurface = decodeWorkspaceTab({
      kind: "preview",
      id: ids.tabA,
      mode: "work",
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId: ids.project,
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
    });
    const resolved = resolveWorkspaceContext(
      base,
      {
        kind: "open-surface",
        mode: "work",
        paneId: onlyPane(base.layouts.work).paneId,
        surface: previewSurface,
      },
      { tabContext: () => undefined },
    );
    expect(resolved.contextByMode.work.projectId).toBe(ids.project);
  });

  it("allows a same-Project preview surface to coexist with the bound context", () => {
    const base = defaultWindowWorkspace(ids.window);
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: {
          host: base.contextByMode.work.host,
          mode: "work",
          projectId: ids.project,
          boundRoot: "/home/folder",
        },
        code: base.contextByMode.code,
      },
    };
    const previewSurface = decodeWorkspaceTab({
      kind: "preview",
      id: ids.tabA,
      mode: "work",
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId: ids.project,
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
    });
    const resolved = resolveWorkspaceContext(
      anchored,
      {
        kind: "open-surface",
        mode: "work",
        paneId: onlyPane(base.layouts.work).paneId,
        surface: previewSurface,
      },
      { tabContext: () => undefined },
    );
    expect(resolved.contextByMode.work.projectId).toBe(ids.project);
  });

  it("rejects a cross-Project preview surface before layout mutation", () => {
    const base = defaultWindowWorkspace(ids.window);
    const anchored: WindowWorkspace = {
      ...base,
      contextByMode: {
        chat: base.contextByMode.chat,
        work: {
          host: base.contextByMode.work.host,
          mode: "work",
          projectId: otherProject,
          boundRoot: "/home/other",
        },
        code: base.contextByMode.code,
      },
    };
    const previewSurface = decodeWorkspaceTab({
      kind: "preview",
      id: ids.tabA,
      mode: "work",
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId: ids.project,
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
    });
    expect(() =>
      resolveWorkspaceContext(
        anchored,
        {
          kind: "open-surface",
          mode: "work",
          paneId: onlyPane(base.layouts.work).paneId,
          surface: previewSurface,
        },
        { tabContext: () => undefined },
      ),
    ).toThrow(WorkspaceContextRejected);
  });

  it("rejects a preview surface whose mode does not match the operation mode", () => {
    const base = defaultWindowWorkspace(ids.window);
    const previewSurface = decodeWorkspaceTab({
      kind: "preview",
      id: ids.tabA,
      mode: "work",
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId: ids.project,
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
    });
    expect(() =>
      resolveWorkspaceContext(
        base,
        {
          kind: "open-surface",
          mode: "code",
          paneId: onlyPane(base.layouts.code).paneId,
          surface: previewSurface,
        },
        { tabContext: () => undefined },
      ),
    ).toThrow(WorkspaceContextRejected);
  });

  it("validateWorkspace rejects a preview surface in a context with no bound Project", () => {
    const base = defaultWindowWorkspace(ids.window);
    const previewSurface = decodeWorkspaceTab({
      kind: "preview",
      id: ids.tabA,
      mode: "work",
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId: ids.project,
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
    });
    const withPreview: WindowWorkspace = {
      ...base,
      layouts: {
        ...base.layouts,
        work: { ...onlyPane(base.layouts.work), surface: previewSurface },
      },
    };
    expect(() => validateWorkspace(withPreview)).toThrow(ShellPolicyRejected);
  });
});

function baseHost() {
  return defaultWindowWorkspace(ids.window).contextByMode.chat.host;
}

describe("environment presentation policy", () => {
  it("defaults to hidden chat and floating work and code", () => {
    const state = defaultEnvironmentPresentationState();
    expect(state.byMode).toEqual({ chat: "hidden", work: "floating", code: "floating" });
    expect(state.byTab).toEqual([]);
  });

  it("replaces an existing tab override instead of duplicating", () => {
    const base = replaceEnvironmentPresentation(defaultEnvironmentPresentationState(), {
      tabId: ids.tabA,
      presentation: "floating",
    });
    const updated = replaceEnvironmentPresentation(base, {
      tabId: ids.tabA,
      presentation: "hidden",
    });
    expect(updated.byTab).toEqual([{ tabId: ids.tabA, presentation: "hidden" }]);
  });

  it("removes a tab override", () => {
    const withOverride = replaceEnvironmentPresentation(defaultEnvironmentPresentationState(), {
      tabId: ids.tabA,
      presentation: "floating",
    });
    const removed = removeEnvironmentPresentation(withOverride, ids.tabA);
    expect(removed.byTab).toEqual([]);
  });

  it("normalizes a full presentation state by keeping the first entry per tab", () => {
    const normalized = normalizeEnvironmentPresentationState({
      byTab: [
        { tabId: ids.tabA, presentation: "floating" },
        { tabId: ids.tabA, presentation: "hidden" },
        { tabId: ids.tabB, presentation: "hidden" },
      ],
      byMode: { chat: "hidden", work: "floating", code: "floating" },
    });
    expect(normalized.byTab).toEqual([
      { tabId: ids.tabA, presentation: "floating" },
      { tabId: ids.tabB, presentation: "hidden" },
    ]);
    expect(normalized.byMode).toEqual({ chat: "hidden", work: "floating", code: "floating" });
  });

  it("includes environment presentation defaults in default shell settings", () => {
    expect(defaultShellSettings().environmentPresentationByMode).toEqual({
      chat: "hidden",
      work: "floating",
      code: "floating",
    });
  });
});

describe("environment capability sections", () => {
  it("exposes only virtual context sections for chat", () => {
    const sections = filterEnvironmentSections("chat", { hasBoundRoot: false });
    const sectionIds = sections.map((s) => s.id);
    expect(sectionIds).toContain("project-context");
    expect(sectionIds).toContain("memory");
    expect(sectionIds).not.toContain("git");
    expect(sectionIds).not.toContain("confined-root");
    expect(sections.every((s) => s.available)).toBe(true);
  });

  it("marks confined-root sections unavailable for work without a bound root", () => {
    const sections = filterEnvironmentSections("work", { hasBoundRoot: false });
    const confinedRoot = sections.find((s) => s.id === "confined-root");
    expect(confinedRoot?.available).toBe(false);
    expect(confinedRoot?.unavailableReason).toBeDefined();
  });

  it("marks confined-root sections available for work with a bound root", () => {
    const sections = filterEnvironmentSections("work", { hasBoundRoot: true });
    expect(sections.find((s) => s.id === "confined-root")?.available).toBe(true);
  });

  it("exposes code git sections only with a bound root", () => {
    const available = filterEnvironmentSections("code", { hasBoundRoot: true });
    expect(available.find((s) => s.id === "git")?.available).toBe(true);
    const unavailable = filterEnvironmentSections("code", { hasBoundRoot: false });
    expect(unavailable.find((s) => s.id === "git")?.available).toBe(false);
    expect(unavailable.find((s) => s.id === "git")?.unavailableReason).toBeDefined();
  });

  it("always exposes notepad and project instructions for code", () => {
    const sections = filterEnvironmentSections("code", { hasBoundRoot: false });
    expect(sections.find((s) => s.id === "notepad")?.available).toBe(true);
    expect(sections.find((s) => s.id === "project-instructions")?.available).toBe(true);
  });

  it("fails closed when authoritative text thread context is unavailable", () => {
    const sections = filterEnvironmentSections("chat", {
      hasBoundRoot: false,
      hasAuthoritativeContext: false,
      hasProjectMemory: false,
    });
    expect(sections.map((candidate) => candidate.id)).toEqual([
      "project-context",
      "memory",
      "attachments",
      "sources",
      "recap",
    ]);
    expect(sections.every((candidate) => !candidate.available)).toBe(true);
    expect(sections.every((candidate) => candidate.unavailableReason !== undefined)).toBe(true);
  });
});

describe("chat environment projection", () => {
  it("projects a named virtual Project without filesystem or approval sections", () => {
    const projection = deriveFolderlessThreadEnvironmentProjection({
      controllerStatus: "ready",
      hasAuthoritativeThread: true,
      projectName: "Planning",
      threadHasProject: true,
    });
    expect(projection.identity).toMatchObject({
      label: "Planning",
      detail: "No folder",
      status: "available",
    });
    expect(
      projection.sections.filter((section) => section.available).map((section) => section.id),
    ).toEqual(["project-context", "memory", "attachments", "sources", "recap"]);
    expect(projection.sections.map((section) => section.id)).not.toEqual(
      expect.arrayContaining(["git", "confined-root", "artifacts", "approvals"]),
    );
  });

  it("names a text thread in no Project No Project and keeps project memory unavailable", () => {
    const projection = deriveFolderlessThreadEnvironmentProjection({
      controllerStatus: "ready",
      hasAuthoritativeThread: true,
      threadHasProject: false,
    });
    expect(projection.identity).toMatchObject({
      label: "No Project",
      detail: "No folder",
      status: "available",
    });
    expect(projection.sections.find((section) => section.id === "memory")?.available).toBe(false);
    expect(projection.sections.find((section) => section.id === "attachments")?.available).toBe(
      true,
    );
  });

  it("fails closed when a referenced memory Project cannot be resolved", () => {
    const projection = deriveFolderlessThreadEnvironmentProjection({
      controllerStatus: "ready",
      hasAuthoritativeThread: true,
      threadHasProject: true,
    });
    expect(projection.identity).toMatchObject({
      label: "Thread",
      detail: "Project unavailable",
      status: "unavailable",
    });
    expect(projection.sections.every((section) => !section.available)).toBe(true);
  });

  it("keeps loading and disconnected context visibly fail closed", () => {
    const loading = deriveFolderlessThreadEnvironmentProjection({
      controllerStatus: "loading",
      hasAuthoritativeThread: false,
      threadHasProject: false,
    });
    expect(loading.identity).toMatchObject({ detail: "Loading context", status: "recovery" });
    expect(loading.sections.every((section) => !section.available)).toBe(true);

    const disconnected = deriveFolderlessThreadEnvironmentProjection({
      controllerStatus: "disconnected",
      hasAuthoritativeThread: false,
      threadHasProject: false,
    });
    expect(disconnected.identity).toMatchObject({
      detail: "Reconnecting",
      status: "disconnected",
    });
    expect(disconnected.sections.every((section) => !section.available)).toBe(true);
  });
});

describe("environment compact identity", () => {
  it("builds a compact identity for a ready code context", () => {
    const identity = buildCompactIdentity({
      host: baseHost(),
      label: "Local",
      detail: "feature/name",
      status: "available",
    });
    expect(identity.detail).toBe("feature/name");
    expect(identity.status).toBe("available");
  });

  it("builds a compact identity for an unavailable state", () => {
    const identity = buildCompactIdentity({
      host: baseHost(),
      label: "Local",
      detail: "worktree",
      status: "unavailable",
    });
    expect(identity.status).toBe("unavailable");
  });
});

const checkoutEnvironmentProjectId = decodeProjectId("11111111-1111-4111-8111-111111111111");

function readyObservation(
  overrides: Partial<CheckoutEnvironmentObservation> = {},
): CheckoutEnvironmentObservation {
  return decodeCheckoutEnvironmentObservation({
    status: "ready",
    projectId: checkoutEnvironmentProjectId,
    projectName: "Octant",
    repositoryRoot: "/Users/example/Dev/Repos/octant",
    worktreeRoot: "/Users/example/Dev/Repos/octant/.worktrees/issue-204",
    branch: { kind: "named", name: "feature/issue-204" },
    changes: "dirty",
    observedAt: "2026-07-23T20:00:00.000Z",
    ...overrides,
  });
}

function failureObservation(
  status: "unavailable" | "failed",
  reason: string,
): CheckoutEnvironmentObservation {
  return decodeCheckoutEnvironmentObservation({
    status,
    projectId: checkoutEnvironmentProjectId,
    projectName: "Octant",
    reason,
    observedAt: "2026-07-23T20:00:00.000Z",
  });
}

describe("code environment projection", () => {
  it("projects an available identity with the branch name as detail for a ready observation", () => {
    const projection = deriveCheckoutEnvironmentProjection({
      observation: readyObservation(),
      projectName: "Octant",
      controllerStatus: "ready",
    });
    expect(projection.identity.host).toBe("local");
    expect(projection.identity.label).toBe("Octant");
    expect(projection.identity.detail).toBe("feature/issue-204");
    expect(projection.identity.status).toBe("available");
  });

  it("uses a short detached oid as detail when the branch is detached", () => {
    const projection = deriveCheckoutEnvironmentProjection({
      observation: readyObservation({ branch: { kind: "detached", oid: "a".repeat(40) } }),
      projectName: "Octant",
      controllerStatus: "ready",
    });
    expect(projection.identity.detail).toBe(`detached ${"a".repeat(12)}`);
    expect(projection.identity.status).toBe("available");
  });

  it("reports a recovery identity while the controller is loading", () => {
    const projection = deriveCheckoutEnvironmentProjection({
      observation: undefined,
      projectName: "Octant",
      controllerStatus: "loading",
    });
    expect(projection.identity.status).toBe("recovery");
    expect(projection.identity.detail).toBe("Loading environment");
  });

  it("reports a disconnected identity when the controller errors", () => {
    const projection = deriveCheckoutEnvironmentProjection({
      observation: undefined,
      projectName: "Octant",
      controllerStatus: "error",
    });
    expect(projection.identity.status).toBe("disconnected");
    expect(projection.identity.detail).toBe("Reconnecting");
  });

  it("reports an unavailable identity when no project is bound", () => {
    const projection = deriveCheckoutEnvironmentProjection({
      observation: undefined,
      projectName: "Octant",
      controllerStatus: "idle",
    });
    expect(projection.identity.status).toBe("unavailable");
    expect(projection.identity.detail).toBe("No Project");
  });

  it("reports an unavailable identity when the observation is unavailable", () => {
    const projection = deriveCheckoutEnvironmentProjection({
      observation: failureObservation(
        "unavailable",
        "Git is not initialized for this Code Project.",
      ),
      projectName: "Octant",
      controllerStatus: "ready",
    });
    expect(projection.identity.status).toBe("unavailable");
    expect(projection.identity.detail).toBe("Environment unavailable");
    expect(projection.sections.find((s) => s.id === "local-servers")?.available).toBe(false);
  });

  it("keeps folder tools available without projecting a Git checkout for a verified folder", () => {
    const projection = deriveCheckoutEnvironmentProjection({
      observation: decodeCheckoutEnvironmentObservation({
        ...failureObservation("unavailable", "This folder has no Git checkout."),
        verifiedPlainFolder: true,
        threadId: "00000000-0000-4000-8000-000000000701",
        checkoutId: "00000000-0000-4000-8000-000000000702",
        workingDirectory: ".",
        threadVersion: 7,
      }),
      projectName: "Octant",
      controllerStatus: "ready",
    });
    expect(projection.identity).toMatchObject({ status: "available", detail: "Plain folder" });
    const available = projection.sections.filter((s) => s.available).map((s) => s.id);
    expect(available).toContain("local-servers");
    expect(available).toContain("editor-handoff");
    for (const id of ["git", "changes", "checkout", "branch", "commit-readiness", "repository"]) {
      expect(available).not.toContain(id);
    }
  });

  it("reports a recovery identity when the observation failed", () => {
    const projection = deriveCheckoutEnvironmentProjection({
      observation: failureObservation("failed", "Octant could not inspect Git state."),
      projectName: "Octant",
      controllerStatus: "ready",
    });
    expect(projection.identity.status).toBe("recovery");
    expect(projection.identity.detail).toBe("Environment inspection failed");
  });

  it("exposes capability-valid code sections only when the observation is ready", () => {
    const ready = deriveCheckoutEnvironmentProjection({
      observation: readyObservation(),
      projectName: "Octant",
      controllerStatus: "ready",
    });
    const readyIds = ready.sections.filter((s) => s.available).map((s) => s.id);
    expect(readyIds).toContain("git");
    expect(readyIds).toContain("branch");
    expect(readyIds).not.toContain("confined-root");

    const notReady = deriveCheckoutEnvironmentProjection({
      observation: undefined,
      projectName: "Octant",
      controllerStatus: "loading",
    });
    const unavailableGit = notReady.sections.find((s) => s.id === "git");
    expect(unavailableGit?.available).toBe(false);
  });
});

describe("work environment projection", () => {
  it("projects confined-root identity from the bound Project root", () => {
    const projection = deriveFolderEnvironmentProjection({
      projectName: "Knowledge Base",
      boundRoot: "/Users/example/Documents/work-root",
    });
    expect(projection.identity.host).toBe("local");
    expect(projection.identity.label).toBe("Knowledge Base");
    expect(projection.identity.detail).toBe("work-root");
    expect(projection.identity.status).toBe("available");
    expect(projection.sections.find((section) => section.id === "confined-root")?.available).toBe(
      true,
    );
    expect(projection.sections.find((section) => section.id === "git")).toBeUndefined();
  });

  it("reports unavailable identity and gated sections without a bound root", () => {
    const projection = deriveFolderEnvironmentProjection({
      projectName: "Knowledge Base",
    });
    expect(projection.identity.status).toBe("unavailable");
    expect(projection.identity.detail).toBe("No folder Project");
    expect(projection.sections.find((section) => section.id === "confined-root")?.available).toBe(
      false,
    );
  });
});

describe("panes of several Projects in one window", () => {
  const host = baseHost();
  const projectA = decodeProjectId("00000000-0000-4000-8000-000000000511");
  const projectB = decodeProjectId("00000000-0000-4000-8000-000000000512");
  const projectC = decodeProjectId("00000000-0000-4000-8000-000000000513");
  const contextOf = (projectId: typeof projectA) => ({
    host,
    mode: "code" as const,
    projectId,
    boundRoot: `/home/${String(projectId).slice(-3)}`,
  });
  const thread = (id: string, tab: typeof ids.tabA) =>
    decodeWorkspaceTab({
      kind: "thread",
      id: tab,
      threadId: decodeThreadId(id),
      mode: "code",
      title: `Thread ${id.slice(-3)}`,
    });
  const threadA = thread("00000000-0000-4000-8000-000000000621", ids.tabA);
  const threadB = thread("00000000-0000-4000-8000-000000000622", ids.tabB);
  const threadC = thread("00000000-0000-4000-8000-000000000623", ids.tabC);
  const projectOf = new Map([
    [String(threadA.id), projectA],
    [String(threadB.id), projectB],
    [String(threadC.id), projectC],
  ]);
  const resolves = {
    tabContext: (tab: WorkspaceTab) => {
      for (const candidate of [threadA, threadB, threadC]) {
        if (sameWorkspaceSurface(candidate, tab)) {
          const project = projectOf.get(String(candidate.id));
          return project === undefined ? undefined : contextOf(project);
        }
      }
      return undefined;
    },
  };
  const run = (workspace: WindowWorkspace, operation: unknown): WindowWorkspace => {
    const decoded = decodeWorkspaceOperation(operation);
    return recordPaneContext(
      applyWorkspaceOperation(resolveWorkspaceContext(workspace, decoded, resolves), decoded),
      decoded,
      resolves,
    );
  };
  const mixedAB = (): WindowWorkspace => {
    const base = defaultWindowWorkspace(ids.window);
    const inA = run(
      { ...base, contextByMode: { ...base.contextByMode, code: contextOf(projectA) } },
      { kind: "open-surface", mode: "code", paneId: codePane(base).paneId, surface: threadA },
    );
    return run(inA, {
      kind: "split-pane",
      mode: "code",
      targetPaneId: codePane(base).paneId,
      surface: threadB,
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5,
    });
  };

  it("brings a mixed layout back, with the clicked thread's pane active, when a person clicks one of its threads", () => {
    const mixed = mixedAB();
    const inC = run(mixed, {
      kind: "switch-project-surface",
      mode: "code",
      surface: { ...threadC, id: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000104") },
    });
    expect(admissionSet(inC, "code")).toEqual([projectC]);
    expect(inC.stowedLayouts[0]?.context.projectId).toBe(projectA);

    const back = run(inC, {
      kind: "switch-project-surface",
      mode: "code",
      surface: { ...threadB, id: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000105") },
    });
    expect(back.contextByMode.code.projectId).toBe(projectB);
    expect(back.activePaneIds.code).toBe(ids.paneB);
    expect([...admissionSet(back, "code")].map(String).sort()).toEqual(
      [projectA, projectB].map(String).sort(),
    );
    // The panes keep their authority across the lead's move: A's pane now
    // names A, and B's, being the lead's, names nothing of its own.
    const layout = back.layouts.code;
    if (layout.kind !== "split") throw new Error("expected the restored split");
    const panes = [layout.first, layout.second].map(onlyPane);
    expect(
      panes.find((pane) => String(pane.paneId) === String(ids.paneB))?.context,
    ).toBeUndefined();
    expect(
      panes.find((pane) => String(pane.paneId) !== String(ids.paneB))?.context?.projectId,
    ).toBe(projectA);
    expect(back.stowedLayouts[0]?.context.projectId).toBe(projectC);
  });

  it("refuses a pane whose context names another host, and a Browser tab in a pane with no bound root", () => {
    const mixed = mixedAB();
    const layout = mixed.layouts.code;
    if (layout.kind !== "split") throw new Error("expected split");
    const second = onlyPane(layout.second);
    const withSecond = (pane: WorkspacePane): WindowWorkspace => ({
      ...mixed,
      layouts: { ...mixed.layouts, code: { ...layout, second: pane } },
    });
    expect(() =>
      validateWorkspace(
        withSecond({ ...second, context: { ...contextOf(projectB), host: "remote" as never } }),
      ),
    ).toThrow(ShellPolicyRejected);
    const browser = decodeWorkspaceTab({
      kind: "browser",
      id: ids.tabB,
      threadId: "00000000-0000-4000-8000-000000000622",
      mode: "code",
      title: "Browser",
    });
    expect(() =>
      validateWorkspace(
        withSecond({
          ...second,
          surface: browser,
          context: { ...contextOf(projectB), boundRoot: null },
        }),
      ),
    ).toThrow(ShellPolicyRejected);
  });

  it("names the active pane's own Project as the mode's active one, and the lead's for a lead pane", () => {
    const mixed = mixedAB();
    expect(activePaneContext(mixed, "code").projectId).toBe(projectB);
    const leadActive = run(mixed, {
      kind: "open-surface",
      mode: "code",
      paneId: codePane(defaultWindowWorkspace(ids.window)).paneId,
      surface: threadA,
    });
    expect(activePaneContext(leadActive, "code").projectId).toBe(projectA);
  });

  it("drops a pane's own context when the pane comes to show a surface with none", () => {
    const mixed = mixedAB();
    const welcome = welcomeSurface(decodeWorkspaceTabId("00000000-0000-4000-8000-000000000106"));
    const replaced = run(mixed, {
      kind: "replace-pane-surface",
      mode: "code",
      paneId: ids.paneB,
      surface: welcome,
    });
    expect(windowAdmitsProject(replaced, "code", projectB)).toBe(false);
  });

  it("reaches nothing through a pane that came to show the welcome while still naming its Project", () => {
    const mixed = mixedAB();
    const layout = mixed.layouts.code;
    if (layout.kind !== "split") throw new Error("expected split");
    const second = onlyPane(layout.second);
    // Reconciliation swaps a lost surface for the welcome in place.
    const emptied: WindowWorkspace = {
      ...mixed,
      layouts: {
        ...mixed.layouts,
        code: {
          ...layout,
          second: {
            ...second,
            surface: welcomeSurface(decodeWorkspaceTabId("00000000-0000-4000-8000-000000000107")),
          },
        },
      },
    };
    expect(windowAdmitsProject(emptied, "code", projectB)).toBe(false);
    expect(admissionSet(emptied, "code")).toEqual([projectA]);
    expect(activePaneContext(emptied, "code").projectId).toBe(projectA);
  });

  it("keeps the old lead out of reach through a Settings pane once a mixed layout is restored under another lead", () => {
    const mixed = mixedAB();
    const layout = mixed.layouts.code;
    if (layout.kind !== "split") throw new Error("expected split");
    // The lead's pane shows Settings, which holds no Project of its own.
    const withSettings: WindowWorkspace = {
      ...mixed,
      layouts: {
        ...mixed.layouts,
        code: {
          ...layout,
          first: {
            ...onlyPane(layout.first),
            surface: settingsSurface(decodeWorkspaceTabId("00000000-0000-4000-8000-000000000108")),
          },
        },
      },
    };
    const inC = run(withSettings, {
      kind: "switch-project-surface",
      mode: "code",
      surface: { ...threadC, id: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000109") },
    });
    const back = run(inC, {
      kind: "switch-project-surface",
      mode: "code",
      surface: { ...threadB, id: decodeWorkspaceTabId("00000000-0000-4000-8000-00000000010a") },
    });
    expect(back.contextByMode.code.projectId).toBe(projectB);
    expect(windowAdmitsProject(back, "code", projectA)).toBe(false);
  });

  it("places a Browser pane of a local Project into a window led by a server Project with no bound root", () => {
    const base = defaultWindowWorkspace(ids.window);
    const serverLed: WindowWorkspace = {
      ...base,
      contextByMode: {
        ...base.contextByMode,
        code: { host, mode: "code", projectId: projectC, boundRoot: null },
      },
    };
    const browser = decodeWorkspaceTab({
      kind: "browser",
      id: "00000000-0000-4000-8000-00000000010b",
      threadId: "00000000-0000-4000-8000-000000000621",
      mode: "code",
      title: "Browser",
    });
    const local = {
      tabContext: (tab: WorkspaceTab) =>
        tab.kind === "browser" ? contextOf(projectA) : resolves.tabContext(tab),
    };
    const operation = decodeWorkspaceOperation({
      kind: "split-pane",
      mode: "code",
      targetPaneId: codePane(base).paneId,
      surface: browser,
      splitNodeId: ids.splitA,
      newPaneNodeId: ids.nodeB,
      newPaneId: ids.paneB,
      orientation: "horizontal",
      placement: "after",
      ratio: 0.5,
    });
    // Validating before the pane's own context is written held it to the
    // lead's missing root and refused it.
    expect(() => applyWorkspaceOperation(serverLed, operation)).toThrow(ShellPolicyRejected);
    const placed = applyResolvedWorkspaceOperation(
      resolveWorkspaceContext(serverLed, operation, local),
      operation,
      local,
    );
    expect(windowAdmitsProject(placed, "code", projectA)).toBe(true);
    expect(placed.contextByMode.code.projectId).toBe(projectC);
  });

  it("answers admission over a layout of a different Project in every pane in under 50 microseconds", () => {
    const base = defaultWindowWorkspace(ids.window);
    const count = MAX_WORKSPACE_PANES - 2;
    const uuid = (prefix: string, index: number) =>
      `00000000-0000-4000-${prefix}-${String(index).padStart(12, "0")}`;
    const pane = (index: number): WorkspaceLayoutNode => ({
      kind: "pane",
      nodeId: decodeLayoutNodeId(uuid("8001", index)),
      paneId: decodePaneId(uuid("8002", index)),
      surface: decodeWorkspaceTab({
        kind: "project",
        id: uuid("8003", index),
        projectId: uuid("8004", index),
        mode: "code",
        title: "Project",
      }),
      context: contextOf(decodeProjectId(uuid("8004", index))),
    });
    let layout: WorkspaceLayoutNode = pane(0);
    for (let index = 1; index < count; index += 1) {
      layout = {
        kind: "split",
        nodeId: decodeLayoutNodeId(uuid("8005", index)),
        orientation: "horizontal",
        ratio: 0.5 as never,
        first: pane(index),
        second: layout,
      };
    }
    const workspace: WindowWorkspace = {
      ...base,
      layouts: { ...base.layouts, code: layout },
      activePaneIds: { ...base.activePaneIds, code: decodePaneId(uuid("8002", 0)) },
      contextByMode: { ...base.contextByMode, code: contextOf(projectA) },
    };
    const missing = decodeProjectId(uuid("8006", 1));
    expect(admissionSet(workspace, "code")).toHaveLength(count + 1);
    // A single cold timing on a shared CI runner failed now and then with no
    // code change: one pause from the scheduler or garbage collector lands in
    // the one loop. Warm up, then take the fastest of several batches. A real
    // regression slows every batch, so the bound still catches it.
    const rounds = 1000;
    for (let round = 0; round < rounds; round += 1) windowAdmitsProject(workspace, "code", missing);
    let fastest = Number.POSITIVE_INFINITY;
    for (let batch = 0; batch < 5; batch += 1) {
      const started = performance.now();
      for (let round = 0; round < rounds; round += 1) {
        windowAdmitsProject(workspace, "code", missing);
      }
      fastest = Math.min(fastest, ((performance.now() - started) * 1000) / rounds);
    }
    expect(fastest).toBeLessThan(50);
  });
});

describe("next-message suggestions setting", () => {
  it("suggests the next message in every mode until the person changes the setting", () => {
    for (const mode of ["chat", "work", "code"] as const) {
      expect(nextMessageSuggestionsOn(undefined, mode)).toBe(true);
      expect(nextMessageSuggestionsOn(defaultShellSettings(), mode)).toBe(true);
    }
  });

  it("suggests only in the chosen modes, and nowhere once switched off", () => {
    const some = { nextMessageSuggestions: { enabled: true, modes: ["chat", "code"] as const } };
    expect(nextMessageSuggestionsOn(some, "chat")).toBe(true);
    expect(nextMessageSuggestionsOn(some, "work")).toBe(false);
    const off = {
      nextMessageSuggestions: { enabled: false, modes: ["chat", "work", "code"] as const },
    };
    expect(nextMessageSuggestionsOn(off, "chat")).toBe(false);
  });
});

describe("home card activity preservation", () => {
  const activity: NonNullable<ShellSettings["homeCards"]["activity"]> = {
    sharedRange: { kind: "last-month" },
    source: "octant",
    pins: [{ card: "runs", range: { kind: "today" } }],
  };

  it("keeps stored activity choices when an older client rewrites the document", () => {
    const current: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], activity },
    };
    const replacement: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: { order: ["activity-runs"], visibility: [] },
    };
    const next = replaceShellSettings(current, replacement);
    expect(next.homeCards.order).toEqual(["activity-runs"]);
    expect(next.homeCards.activity).toEqual(activity);
  });

  it("lets a newer client replace the activity choices", () => {
    const current: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], activity },
    };
    const replacement: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: {
        order: [],
        visibility: [],
        activity: { sharedRange: { kind: "total" }, source: "github", pins: [] },
      },
    };
    expect(replaceShellSettings(current, replacement).homeCards.activity).toEqual({
      sharedRange: { kind: "total" },
      source: "github",
      pins: [],
    });
  });

  it("leaves activity absent when neither side recorded it", () => {
    const current = defaultShellSettings();
    const replacement = defaultShellSettings();
    expect(replaceShellSettings(current, replacement).homeCards.activity).toBeUndefined();
  });

  const board: NonNullable<ShellSettings["homeCards"]["board"]> = [
    { id: "needs-you", size: "wide" },
    { id: "plugin:00000000-0000-4000-8000-000000000081:standup-notes", size: "small" },
  ];

  it("keeps the board a newer window arranged when an older client replaces the settings without it", () => {
    const current: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], board },
    };
    const replacement: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: { order: ["working-now"], visibility: [] },
    };
    const next = replaceShellSettings(current, replacement);
    expect(next.homeCards.order).toEqual(["working-now"]);
    expect(next.homeCards.board).toEqual(board);
  });

  it("lets Reset bring back the default board by writing null", () => {
    const current: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], board },
    };
    const replacement: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], board: null },
    };
    expect(replaceShellSettings(current, replacement).homeCards.board).toBeNull();
  });

  it("keeps Home's sections when a client from before them saves, and takes Reset's null and an emptied Home as written", () => {
    const sections: NonNullable<ShellSettings["homeCards"]["sections"]> = [
      { id: "pull-requests", column: "main" },
      { id: "usage", column: "side" },
    ];
    const stored = (homeCards: Partial<ShellSettings["homeCards"]>): ShellSettings => ({
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], ...homeCards },
    });
    const saved = (homeCards: Partial<ShellSettings["homeCards"]>) =>
      replaceShellSettings(stored({ sections }), stored(homeCards)).homeCards.sections;
    expect(saved({ board })).toEqual(sections);
    expect(saved({ sections: null })).toBeNull();
    expect(saved({ sections: [] })).toEqual([]);
  });

  it("keeps a section's width when a client from before widths saves the order, and takes a full line as written", () => {
    const stored = (
      sections: NonNullable<ShellSettings["homeCards"]["sections"]> | null,
    ): ShellSettings => ({
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], sections },
    });
    const saved = (sections: NonNullable<ShellSettings["homeCards"]["sections"]>) =>
      replaceShellSettings(
        stored([
          { id: "needs-you", column: "main", width: "half" },
          { id: "working-now", column: "main", width: "quarter" },
          { id: "usage", column: "side" },
        ]),
        stored(sections),
      ).homeCards.sections;
    // The older client moved Working up, Needs you to the side, and hid Plan limits.
    expect(
      saved([
        { id: "working-now", column: "main" },
        { id: "finished", column: "main" },
        { id: "needs-you", column: "side" },
      ]),
    ).toEqual([
      { id: "working-now", column: "main", width: "quarter" },
      { id: "finished", column: "main" },
      { id: "needs-you", column: "side" },
    ]);
    expect(saved([{ id: "working-now", column: "main", width: "full" }])).toEqual([
      { id: "working-now", column: "main", width: "full" },
    ]);
    // After a Reset there is no width to keep.
    const order = [{ id: "needs-you", column: "main" as const }];
    expect(replaceShellSettings(stored(null), stored(order)).homeCards.sections).toEqual(order);
  });

  it("keeps saved personal widgets when an older client replaces settings without customWidgets, and clears when empty array is written", () => {
    const customWidgets: NonNullable<ShellSettings["homeCards"]["customWidgets"]> = [
      {
        id: "custom:my-work",
        kind: "read",
        title: "Active work",
        icon: "running",
        read: "working-threads",
        sizes: ["small", "wide", "large"],
        defaultSize: "small",
      },
    ];
    const current: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], board, customWidgets },
    };
    const olderReplacement: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], board },
    };
    expect(replaceShellSettings(current, olderReplacement).homeCards.customWidgets).toEqual(
      customWidgets,
    );

    const clearedReplacement: ShellSettings = {
      ...defaultShellSettings(),
      homeCards: { order: [], visibility: [], board, customWidgets: [] },
    };
    expect(replaceShellSettings(current, clearedReplacement).homeCards.customWidgets).toEqual([]);
  });

  it("keeps saved sidebarRowLayouts when an older client rewrites the settings document", () => {
    const savedLayouts = {
      projects: {
        lines: {
          top: [{ kind: "field" as const, field: "title" as const, display: "two-lines" as const }],
          middle: [],
          bottom: [],
        },
        rowHeight: "uniform" as const,
      },
      activity: {
        lines: {
          top: [{ kind: "field" as const, field: "title" as const, display: "one-line" as const }],
          middle: [],
          bottom: [],
        },
        rowHeight: "fit" as const,
      },
    };
    const current: ShellSettings = {
      ...defaultShellSettings(),
      sidebarRowLayouts: savedLayouts,
    };
    const replacement: ShellSettings = defaultShellSettings();
    expect(replaceShellSettings(current, replacement).sidebarRowLayouts).toEqual(savedLayouts);
  });
});

describe("replacing the settle rules", () => {
  it("keeps the stored rules when a client that does not know them replaces the settings", () => {
    const current = {
      ...defaultShellSettings(),
      threadSettleRules: { whenPullRequestMerges: false },
    };
    const { threadSettleRules: _unknown, ...fromOlderClient } = current;
    expect(replaceShellSettings(current, fromOlderClient).threadSettleRules).toEqual({
      whenPullRequestMerges: false,
    });
    expect(
      replaceShellSettings(current, {
        ...fromOlderClient,
        threadSettleRules: { whenPullRequestMerges: true },
      }).threadSettleRules,
    ).toEqual({ whenPullRequestMerges: true });
  });
});
