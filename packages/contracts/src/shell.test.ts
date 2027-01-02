import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIDEBAR_ROW_LAYOUTS,
  DefaultFolder,
  MAX_SIDEBAR_WIDTH,
  MAX_SPLIT_RATIO,
  MIN_SIDEBAR_WIDTH,
  MIN_SPLIT_RATIO,
  decodeEnvironmentCompactIdentity,
  decodeEnvironmentPresentationState,
  decodeEnvironmentTabPresentation,
  decodeShellBootstrap,
  decodeShellCommand,
  decodeShellCommandResult,
  decodeShellFailure,
  decodeReplyDetailReading,
  decodeShellSettings,
  decodeShellSettingsReplaced,
  decodeShellSettingsReplacement,
  decodeWindowWorkspace,
  decodeWorkspaceContextKey,
  decodeWorkspaceLayoutReplaced,
  decodeWorkspaceSurfaceCatalog,
  decodeWorkspaceTab,
  isOpenInApplicationOrder,
  knownOpenInApplications,
  MAX_THREAD_REPLY_DETAILS,
  ShellSettings,
  SidebarDestinationCustomization,
} from "./shell";
import { decodeHostAnswer } from "./hostAnswer";
import { MAX_AVATAR_IMAGE_CHARACTERS } from "./userProfile";

const ids = {
  window: "11111111-1111-4111-8111-111111111111",
  chatNode: "22222222-2222-4222-8222-222222222222",
  chatPane: "33333333-3333-4333-8333-333333333333",
  chatTab: "44444444-4444-4444-8444-444444444444",
  workNode: "55555555-5555-4555-8555-555555555555",
  workPane: "66666666-6666-4666-8666-666666666666",
  workTab: "77777777-7777-4777-8777-777777777777",
  codeSplit: "88888888-8888-4888-8888-888888888888",
  codeNodeA: "99999999-9999-4999-8999-999999999999",
  codePaneA: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  codeTabA: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  codeNodeB: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  codePaneB: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  codeTabB: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  newNode: "12121212-1212-4212-8212-121212121212",
  newPane: "13131313-1313-4313-8313-131313131313",
  newTab: "14141414-1414-4414-8414-141414141414",
  newPaneNode: "15151515-1515-4515-8515-151515151515",
  project: "16161616-1616-4616-8616-161616161616",
  thread: "17171717-1717-4717-8717-171717171717",
} as const;

const settings = {
  textThreadsEnabled: true,
  folderThreadsEnabled: false,
  sidebarWidth: 280,
  contextSidebarWidth: 360,
  lastContextSurface: "project-memory",
  sidebarMaterial: "system",
  workspaceMaterial: "opaque",
  modeSwitcherPresentation: "dropdown",
  projectViewSwitcherPresentation: "dropdown",
  transcriptTextSize: "medium",
  transcriptWidth: "medium",
  usageBars: "smooth",
  replyDetail: "low",
  threadReplyDetail: [],
  showThreadProviderIcons: true,
  showThreadStats: true,
  homeCards: { order: [], visibility: [] },
  sidebarRowProperties: {
    projects: { project: false, branch: true, pullRequest: true, lastUpdated: true, status: true },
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
    vibrancyMode: "off",
  },
  sidebarDestinations: { order: [], visibility: [] },
  sidebarPinnedProjects: [],
  sidebarMoreEnabled: true,
  sidebarCountTiles: true,
  threadFoldersEnabled: false,
  threadFoldersAgentProposalsEnabled: true,
  threadFoldersAutoFileEnabled: false,
  spendCeilingShown: false,
  sidebarSearchPresentation: "icon",
  sidebarUsagePresentation: "ring",
  sidebarCollapsedPresentation: "rail",
  environmentPresentationByMode: { chat: "hidden", work: "floating", code: "floating" },
  firstRunOnboarding: "pending",
  automaticUpdateChecks: true,
  quitShortcutNeedsSecondPress: true,
  marketplaceFetchesEnabled: true,
  completedThreadArchiveAfterDays: 7,
  putAwayThreadsWhenDone: true,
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
  pickComponentPropertyReads: 32,
  pickComponentDepth: 8,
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
  navigatorAssistant: {},
  voice: {},
  imageGeneration: { customSources: [] },
  videoGeneration: {},
  computerUse: { enabled: true, automaticUpdates: true },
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
  pairedDeviceLifetime: "30-days" as const,
  userProfile: { accent: "indigo", avatar: { kind: "initials" } },
} as const;

const pane = (nodeId: string, paneId: string, surface: object) => ({
  kind: "pane",
  nodeId,
  paneId,
  surface,
});

const workspace = {
  windowId: ids.window,
  activeMode: "code",
  layouts: {
    chat: pane(ids.chatNode, ids.chatPane, {
      kind: "welcome",
      id: ids.chatTab,
      mode: "chat",
      title: "Chat",
    }),
    work: pane(ids.workNode, ids.workPane, {
      kind: "welcome",
      id: ids.workTab,
      mode: "work",
      title: "Work",
    }),
    code: {
      kind: "split",
      nodeId: ids.codeSplit,
      orientation: "horizontal",
      ratio: 0.5,
      first: pane(ids.codeNodeA, ids.codePaneA, {
        kind: "welcome",
        id: ids.codeTabA,
        mode: "code",
        title: "Code",
      }),
      second: pane(ids.codeNodeB, ids.codePaneB, {
        kind: "settings",
        id: ids.codeTabB,
        title: "Settings",
      }),
    },
  },
  activePaneIds: {
    chat: ids.chatPane,
    work: ids.workPane,
    code: ids.codePaneA,
  },
  contextByMode: {
    chat: { host: "local", mode: "chat", projectId: null, boundRoot: null },
    work: { host: "local", mode: "work", projectId: null, boundRoot: null },
    code: { host: "local", mode: "code", projectId: null, boundRoot: null },
  },
  focusedPaneId: ids.codePaneA,
  version: 7,
} as const;

const presentationState = {
  byTab: [{ tabId: ids.codeTabA, presentation: "hidden" }],
  byMode: { chat: "hidden", work: "floating", code: "floating" },
} as const;

describe("default folder paths", () => {
  it("preserves native absolute local paths from both Windows and POSIX hosts", () => {
    const decode = Schema.decodeUnknownSync(DefaultFolder);
    for (const path of ["/home/ada/Octant", String.raw`C:\Users\Ada\Octant`])
      expect(decode(path)).toBe(path);
  });

  it("refuses relative drives, network/device namespaces and embedded NUL", () => {
    const decode = Schema.decodeUnknownSync(DefaultFolder);
    for (const path of [
      "C:relative",
      String.raw`\relative`,
      String.raw`\\server\share`,
      String.raw`\\.\pipe\host`,
      String.raw`C:\Users\Ada` + "\0private",
    ])
      expect(() => decode(path)).toThrow();
  });
});

describe("shell bootstrap contracts", () => {
  it("accepts an optional choice of local usage history readers, each at most once", () => {
    expect(decodeShellSettings(settings).disabledUsageHistoryDrivers).toBeUndefined();
    for (const drivers of [[], ["codex", "claude", "opencode", "pi", "oh-my-pi"]]) {
      expect(
        decodeShellSettings({ ...settings, disabledUsageHistoryDrivers: drivers })
          .disabledUsageHistoryDrivers,
      ).toEqual(drivers);
    }
    for (const drivers of [["codex", "codex"], ["other"], "claude"]) {
      expect(() =>
        decodeShellSettings({ ...settings, disabledUsageHistoryDrivers: drivers }),
      ).toThrow();
    }
  });

  it("reads an older settings record's cache rule as the choice it meant", () => {
    // Written before the three-way choice existed: only the switch is there,
    // and it decodes unchanged so `resolveClaudeQuietCompaction` can read it.
    const older = decodeShellSettings({ ...settings, claudeCacheCompaction: true });
    expect(older.claudeCacheCompaction).toBe(true);
    expect(older.claudeQuietCompaction).toBeUndefined();
    expect(
      decodeShellSettings({ ...settings, claudeQuietCompaction: "when-you-return" })
        .claudeQuietCompaction,
    ).toBe("when-you-return");
    expect(() => decodeShellSettings({ ...settings, claudeQuietCompaction: "always" })).toThrow();
  });

  it("reads a settings record with no account choices as every account using the default", () => {
    const older = decodeShellSettings(settings);
    expect(older.accountCompaction).toBeUndefined();
    expect(older).toEqual(decodeShellSettings({ ...settings }));
    const account = "11111111-1111-4111-8111-111111111111";
    // An account's own choice keeps `null` (never) apart from no choice at all.
    const chosen = decodeShellSettings({
      ...settings,
      accountCompaction: {
        [account]: { autoCompactIdleMinutes: null, backgroundCompaction: true },
      },
    });
    expect(chosen.accountCompaction).toEqual({
      [account]: { autoCompactIdleMinutes: null, backgroundCompaction: true },
    });
    expect(() =>
      decodeShellSettings({
        ...settings,
        accountCompaction: { [account]: { autoCompactRuntimeWindowPercent: 10 } },
      }),
    ).toThrow();
    expect(() =>
      decodeShellSettings({ ...settings, accountCompaction: { "not-an-account": {} } }),
    ).toThrow();
  });

  it("defaults the picker's property reads to 32 and depth to 8 and refuses values outside their range", () => {
    const { pickComponentPropertyReads: _reads, pickComponentDepth: _depth, ...saved } = settings;
    expect(decodeShellSettings(saved)).toMatchObject({
      pickComponentPropertyReads: 32,
      pickComponentDepth: 8,
    });
    expect(
      decodeShellSettings({
        ...settings,
        pickComponentPropertyReads: 1_024,
        pickComponentDepth: 64,
      }),
    ).toMatchObject({ pickComponentPropertyReads: 1_024, pickComponentDepth: 64 });
    for (const value of [0, 1_025, 2.5])
      expect(() =>
        decodeShellSettings({ ...settings, pickComponentPropertyReads: value }),
      ).toThrow();
    for (const value of [0, 65, 2.5])
      expect(() => decodeShellSettings({ ...settings, pickComponentDepth: value })).toThrow();
  });

  it("keeps a 120 second thread wait limit for a store saved before the setting, and lets a person choose up to an hour", () => {
    const { siblingThreadWaitLimitSeconds: _omitted, ...saved } = settings;
    expect(decodeShellSettings(saved).siblingThreadWaitLimitSeconds).toBe(120);
    expect(
      decodeShellSettings({ ...settings, siblingThreadWaitLimitSeconds: 3_600 })
        .siblingThreadWaitLimitSeconds,
    ).toBe(3_600);
    for (const value of [0, 3_601, 1.5])
      expect(() =>
        decodeShellSettings({ ...settings, siblingThreadWaitLimitSeconds: value }),
      ).toThrow();
  });

  it("decodes the host's settings when they name an Open in application this client does not know", () => {
    const saved = { ...settings, openInApplications: ["future-editor", "zed", "vscode"] };
    expect(decodeShellSettings(saved).openInApplications).toEqual([
      "future-editor",
      "zed",
      "vscode",
    ]);
    expect(knownOpenInApplications(decodeShellSettings(saved).openInApplications)).toEqual([
      "zed",
      "vscode",
    ]);
  });
  it("keeps an Open in application this client does not know when settings are read, changed and written back", () => {
    const read = decodeShellSettings({ ...settings, openInApplications: ["future-editor", "zed"] });
    const written = decodeShellSettingsReplacement({
      expectedVersion: 1,
      settings: { ...read, transcriptTextSize: "large" },
    });
    expect(written.settings.openInApplications).toEqual(["future-editor", "zed"]);
    expect(isOpenInApplicationOrder(written.settings.openInApplications)).toBe(false);
    expect(isOpenInApplicationOrder(["zed", "vscode"])).toBe(true);
  });
  it("keeps 200 Browser captures a thread for a store saved before the setting, and lets a person choose 1 to 500", () => {
    const { browserCapturesPerThread: _omitted, ...saved } = settings;
    expect(decodeShellSettings(saved).browserCapturesPerThread).toBe(200);
    expect(
      decodeShellSettings({ ...settings, browserCapturesPerThread: 500 }).browserCapturesPerThread,
    ).toBe(500);
    for (const value of [0, 501, 1.5]) {
      expect(() => decodeShellSettings({ ...settings, browserCapturesPerThread: value })).toThrow();
    }
  });

  it("reads a store saved before the settle rules as having none, so each takes its default", () => {
    expect(decodeShellSettings(settings).threadSettleRules).toBeUndefined();
    expect(
      decodeShellSettings({ ...settings, threadSettleRules: { whenPullRequestMerges: false } })
        .threadSettleRules,
    ).toEqual({ whenPullRequestMerges: false });
  });

  it("keeps tool-call records for a store saved before the setting, until a person turns them off", () => {
    const { keepToolCallRecords: _omitted, ...saved } = settings;
    expect(decodeShellSettings(saved).keepToolCallRecords).toBe(true);
    expect(
      decodeShellSettings({ ...settings, keepToolCallRecords: false }).keepToolCallRecords,
    ).toBe(false);
  });

  it("lets a runtime start 256 turns of its own by default, and refuses a count outside 1 to 4,096", () => {
    const { runtimeTurnsPerTurn: _omitted, ...saved } = settings;
    expect(decodeShellSettings(saved).runtimeTurnsPerTurn).toBe(256);
    expect(
      decodeShellSettings({ ...settings, runtimeTurnsPerTurn: 4_096 }).runtimeTurnsPerTurn,
    ).toBe(4_096);
    for (const value of [0, 4_097]) {
      expect(() => decodeShellSettings({ ...settings, runtimeTurnsPerTurn: value })).toThrow();
    }
  });

  it("keeps 64 tool steps a turn below Full access and no limit at Full access for a store saved before the settings", () => {
    const {
      toolStepsPerTurn: _steps,
      fullAccessToolStepsPerTurn: _fullAccessSteps,
      ...saved
    } = settings;
    expect(decodeShellSettings(saved).toolStepsPerTurn).toBe(64);
    // Zero is how the setting says off: no step limit at Full access.
    expect(decodeShellSettings(saved).fullAccessToolStepsPerTurn).toBe(0);
    const chosen = decodeShellSettings({
      ...settings,
      toolStepsPerTurn: 512,
      fullAccessToolStepsPerTurn: 4_096,
    });
    expect(chosen.toolStepsPerTurn).toBe(512);
    expect(chosen.fullAccessToolStepsPerTurn).toBe(4_096);
    for (const value of [0, 4_097, 1.5]) {
      expect(() => decodeShellSettings({ ...settings, toolStepsPerTurn: value })).toThrow();
    }
    for (const value of [-1, 4_097, 1.5]) {
      expect(() =>
        decodeShellSettings({ ...settings, fullAccessToolStepsPerTurn: value }),
      ).toThrow();
    }
  });

  it("reads Medium as the transcript size of a new install", () => {
    const { transcriptTextSize: _omitted, ...withoutTranscriptTextSize } = settings;
    expect(decodeShellSettings(withoutTranscriptTextSize).transcriptTextSize).toBe("medium");
  });

  it("reads settings saved before the Browser transfer limits as the former fixed limits", () => {
    const {
      browserTransferFileLimitMegabytes: _megabytes,
      browserHeldDownloadLimit: _held,
      ...before
    } = settings;
    expect(decodeShellSettings(before)).toMatchObject({
      browserTransferFileLimitMegabytes: 25,
      browserHeldDownloadLimit: 5,
    });
    expect(
      decodeShellSettings({
        ...settings,
        browserTransferFileLimitMegabytes: 1024,
        browserHeldDownloadLimit: 50,
      }),
    ).toMatchObject({ browserTransferFileLimitMegabytes: 1024, browserHeldDownloadLimit: 50 });
    expect(() =>
      decodeShellSettings({ ...settings, browserTransferFileLimitMegabytes: 1025 }),
    ).toThrow();
    expect(() => decodeShellSettings({ ...settings, browserHeldDownloadLimit: 0 })).toThrow();
  });

  it("reads settings saved before the files-per-upload setting as the former five, and holds it to 1 through 50", () => {
    const { browserUploadFileCountLimit: _count, ...before } = settings;
    expect(decodeShellSettings(before).browserUploadFileCountLimit).toBe(5);
    expect(
      decodeShellSettings({ ...settings, browserUploadFileCountLimit: 50 })
        .browserUploadFileCountLimit,
    ).toBe(50);
    expect(() => decodeShellSettings({ ...settings, browserUploadFileCountLimit: 0 })).toThrow();
    expect(() => decodeShellSettings({ ...settings, browserUploadFileCountLimit: 51 })).toThrow();
  });

  it("draws the usage bars smooth unless someone chose the pixelated cells", () => {
    const { usageBars: _omitted, ...withoutUsageBars } = settings;
    expect(decodeShellSettings(withoutUsageBars).usageBars).toBe("smooth");
    expect(decodeShellSettings({ ...settings, usageBars: "pixelated" }).usageBars).toBe(
      "pixelated",
    );
    expect(() => decodeShellSettings({ ...settings, usageBars: "dotted" })).toThrow();
  });

  it("reads settings saved before reply detail existed at the quiet low level", () => {
    const { replyDetail: _omitted, ...withoutReplyDetail } = settings;
    expect(decodeShellSettings(withoutReplyDetail).replyDetail).toBe("low");
    expect(decodeShellSettings({ ...settings, replyDetail: "high" }).replyDetail).toBe("high");
    expect(() => decodeShellSettings({ ...settings, replyDetail: "verbose" })).toThrow();
  });

  it("keeps the two quiet levels below Low", () => {
    expect(decodeShellSettings({ ...settings, replyDetail: "answers" }).replyDetail).toBe(
      "answers",
    );
    expect(
      decodeShellSettings({
        ...settings,
        threadReplyDetail: [{ mode: "code", threadId: "thread-1", level: "failures" }],
      }).threadReplyDetail,
    ).toEqual([{ mode: "code", threadId: "thread-1", level: "failures" }]);
  });

  it("an unknown level from another host version reads as Low", () => {
    expect(
      decodeReplyDetailReading({
        defaultLevel: "quietest",
        threads: [
          { mode: "work", threadId: "thread-1", level: "someday" },
          { mode: "chat", threadId: "thread-2", level: "answers" },
        ],
      }),
    ).toEqual({
      defaultLevel: "low",
      threads: [
        { mode: "work", threadId: "thread-1", level: "low" },
        { mode: "chat", threadId: "thread-2", level: "answers" },
      ],
    });
  });

  it("reads settings saved before per-thread reply detail as every thread following the default", () => {
    const { threadReplyDetail: _omitted, ...withoutThreadLevels } = settings;
    expect(decodeShellSettings(withoutThreadLevels).threadReplyDetail).toEqual([]);
    const chosen = [{ mode: "work", threadId: "thread-1", level: "high" }] as const;
    expect(
      decodeShellSettings({ ...settings, threadReplyDetail: chosen }).threadReplyDetail,
    ).toEqual(chosen);
  });

  it("refuses two levels for one thread and more threads than the bound", () => {
    const entry = { mode: "chat", threadId: "thread-1", level: "low" } as const;
    expect(() =>
      decodeShellSettings({
        ...settings,
        threadReplyDetail: [entry, { ...entry, level: "high" }],
      }),
    ).toThrow();
    expect(() =>
      decodeShellSettings({
        ...settings,
        threadReplyDetail: Array.from({ length: MAX_THREAD_REPLY_DETAILS + 1 }, (_, index) => ({
          ...entry,
          threadId: `thread-${index}`,
        })),
      }),
    ).toThrow();
  });

  it("keeps mobile filters and hidden details in one computer's settings and journal", () => {
    const filter = { name: "Team", projectIds: [ids.project], mode: "coordinators" };
    const hidden = { projects: ["branch", "pullRequest"], activity: ["computer", "age"] };
    const mobileThreadViews = { filters: [filter], hidden };
    const replace = (views: unknown) =>
      decodeShellSettingsReplacement({
        expectedVersion: 1,
        settings: { ...settings, mobileThreadViews: views },
      });
    expect(decodeShellSettings(settings).mobileThreadViews).toBeUndefined();
    const identified = { ...filter, id: "cc123456-0000-4111-8111-111111111111" };
    expect(
      replace({ filters: [identified], hidden }).settings.mobileThreadViews?.filters[0],
    ).toEqual(identified);
    expect(() =>
      replace({ filters: [identified, { ...identified, name: "Second" }], hidden }),
    ).toThrow();
    expect(() =>
      replace({ filters: [{ ...identified, id: "My private view" }], hidden }),
    ).toThrow();
    const saved = replace(mobileThreadViews);
    expect(
      decodeShellSettingsReplaced({ settings: saved.settings }).settings.mobileThreadViews,
    ).toEqual(mobileThreadViews);

    for (const invalid of [
      { ...filter, name: "  " },
      { ...filter, name: "\u200b" },
      { ...filter, name: "Team\u2028B" },
      { ...filter, name: "Team\nB" },
      { ...filter, name: "x".repeat(81) },
      { ...filter, name: "-----BEGIN PRIVATE KEY-----" },
      { ...filter, projectIds: [""] },
      { ...filter, projectIds: ["sk-proj-abcdefghijklmnop"] },
      { ...filter, projectIds: [ids.project, ids.project] },
      { ...filter, projectIds: [`computer:${ids.project}`] },
      { ...filter, hostId: "other" },
      { ...filter, mode: "unknown" },
    ]) {
      expect(() => replace({ filters: [invalid], hidden })).toThrow();
    }
    expect(() => replace({ filters: [filter, { ...filter, name: "team" }], hidden })).toThrow();
    for (const activity of [["age", "age"], ["title"]]) {
      expect(() => replace({ filters: [], hidden: { ...hidden, activity } })).toThrow();
    }
  });

  it("reads the paired device's reply detail answer and nothing beyond it", () => {
    const reading = {
      defaultLevel: "medium",
      threads: [{ mode: "code", threadId: "thread-1", level: "high" }],
    };
    expect(decodeReplyDetailReading(reading)).toEqual(reading);
    expect(() => decodeReplyDetailReading({ ...reading, streamReplies: false })).toThrow();
  });

  it("shows the thread stats line unless someone turned it off", () => {
    const { showThreadStats: _omitted, ...withoutThreadStats } = settings;
    expect(decodeShellSettings(withoutThreadStats).showThreadStats).toBe(true);
    expect(decodeShellSettings({ ...settings, showThreadStats: false }).showThreadStats).toBe(
      false,
    );
    expect(() => decodeShellSettings({ ...settings, showThreadStats: "off" })).toThrow();
  });

  it("keeps every provider's own telemetry off for a store saved before the switch, until a person turns it on", () => {
    const { providerTelemetry: _omitted, ...withoutSwitch } = settings;
    expect(decodeShellSettings(withoutSwitch).providerTelemetry).toBe(false);
    expect(decodeShellSettings({ ...settings, providerTelemetry: true }).providerTelemetry).toBe(
      true,
    );
  });

  it("reads a store from before the stalled-turn limit at thirty minutes, and keeps Off and a bounded choice", () => {
    const { stalledTurnLimitMinutes: _omitted, ...withoutLimit } = settings;
    expect(decodeShellSettings(withoutLimit).stalledTurnLimitMinutes).toBe(30);
    expect(
      decodeShellSettings({ ...settings, stalledTurnLimitMinutes: null }).stalledTurnLimitMinutes,
    ).toBeNull();
    expect(
      decodeShellSettings({ ...settings, stalledTurnLimitMinutes: 120 }).stalledTurnLimitMinutes,
    ).toBe(120);
    expect(() => decodeShellSettings({ ...settings, stalledTurnLimitMinutes: 4 })).toThrow();
    expect(() => decodeShellSettings({ ...settings, stalledTurnLimitMinutes: 481 })).toThrow();
  });

  it("reads a store from before the Shield brake, follow-up and shown-command settings at their former fixed values", () => {
    const {
      shieldDenialsInARow: _row,
      shieldDenialsPerThread: _thread,
      followUpLatenessLimitHours: _lateness,
      toolingCommandConfirmMinutes: _confirm,
      ...before
    } = settings;
    const decoded = decodeShellSettings(before);
    expect(decoded.shieldDenialsInARow).toBe(3);
    expect(decoded.shieldDenialsPerThread).toBe(20);
    expect(decoded.followUpLatenessLimitHours).toBe(24);
    expect(decoded.toolingCommandConfirmMinutes).toBe(10);
    expect(decodeShellSettings({ ...settings, shieldDenialsInARow: 6 }).shieldDenialsInARow).toBe(
      6,
    );
    expect(() => decodeShellSettings({ ...settings, shieldDenialsInARow: 0 })).toThrow();
    expect(() => decodeShellSettings({ ...settings, followUpLatenessLimitHours: 721 })).toThrow();
  });

  it("reads a store from before the longest tool-call pause at two hours, and keeps Off and a bounded choice", () => {
    const { providerToolCallPauseLimitMinutes: _omitted, ...withoutLimit } = settings;
    expect(decodeShellSettings(withoutLimit).providerToolCallPauseLimitMinutes).toBe(120);
    const decode = (providerToolCallPauseLimitMinutes: number | null) =>
      decodeShellSettings({ ...settings, providerToolCallPauseLimitMinutes })
        .providerToolCallPauseLimitMinutes;
    expect(decode(null)).toBeNull();
    expect(decode(480)).toBe(480);
    expect(() => decode(4)).toThrow();
    expect(() => decode(1441)).toThrow();
  });

  it("decodes a store from before the start-screen cards to the registry defaults", () => {
    const { homeCards: _predatesTheCards, ...predatesTheCards } = settings;
    expect(decodeShellSettings(predatesTheCards).homeCards).toEqual({ order: [], visibility: [] });
  });

  it("round-trips the activity cards' shared range, source and pinned ranges", () => {
    const activity = {
      sharedRange: { kind: "last-month" },
      source: "octant",
      pins: [
        { card: "runs", range: { kind: "last-24-hours" } },
        {
          card: "prs-merged",
          range: { kind: "custom", startDate: "2026-08-01", endDate: "2026-08-14" },
        },
      ],
    };
    const customized = {
      ...settings,
      homeCards: {
        order: ["activity-runs", "activity-prs-merged"],
        visibility: [{ id: "activity-prs-merged", visible: false }],
        activity,
      },
    };
    const decoded = decodeShellSettings(customized);
    expect(decoded.homeCards.order).toEqual(["activity-runs", "activity-prs-merged"]);
    expect(decoded.homeCards.visibility).toEqual([{ id: "activity-prs-merged", visible: false }]);
    expect(decoded.homeCards.activity).toEqual(activity);
  });

  it("decodes a legacy store that never recorded activity choices without inventing them", () => {
    expect(decodeShellSettings(settings).homeCards.activity).toBeUndefined();
  });

  it("refuses a second pin on the same activity card", () => {
    expect(() =>
      decodeShellSettings({
        ...settings,
        homeCards: {
          order: [],
          visibility: [],
          activity: {
            sharedRange: { kind: "this-week" },
            source: "github",
            pins: [
              { card: "runs", range: { kind: "today" } },
              { card: "runs", range: { kind: "total" } },
            ],
          },
        },
      }),
    ).toThrow();
  });

  it("decodes a store that never recorded the update-check preference to checks off", () => {
    const { automaticUpdateChecks: _omitted, ...withoutUpdateChecks } = settings;
    expect(decodeShellSettings(withoutUpdateChecks).automaticUpdateChecks).toBe(false);
    expect(
      decodeShellSettings({ ...settings, automaticUpdateChecks: true }).automaticUpdateChecks,
    ).toBe(true);
  });

  it("an older settings document decodes with workflows off and default limits", () => {
    const {
      browserPageToolsEnabled: _pageTools,
      cloudMachineProvisioningEnabled: _cloud,
      botsEnabled: _bots,
      workflowsEnabled: _switch,
      workflowRunsActiveLimit: _runs,
      workflowStepsPerRunLimit: _steps,
      workflowAgentTurnsPerRunLimit: _turns,
      workflowScriptSeconds: _seconds,
      ...older
    } = settings;
    const decoded = decodeShellSettings(older);
    expect(decoded).toMatchObject({
      browserPageToolsEnabled: false,
      cloudMachineProvisioningEnabled: false,
      botsEnabled: false,
      workflowsEnabled: false,
      workflowRunsActiveLimit: 8,
      workflowStepsPerRunLimit: 200,
      workflowAgentTurnsPerRunLimit: 25,
      workflowScriptSeconds: 30,
    });
    expect(() => decodeShellSettings({ ...settings, workflowStepsPerRunLimit: 1_001 })).toThrow();
    expect(() => decodeShellSettings({ ...settings, workflowScriptSeconds: 0 })).toThrow();
  });

  it("leaves Octant Harness unsettled in an older document, and fills in only its limits", () => {
    expect(decodeShellSettings(settings).octantHarness).toBeUndefined();
    expect(
      decodeShellSettings({ ...settings, octantHarness: { enabled: true } }).octantHarness,
    ).toEqual({
      enabled: true,
      modelSilenceSeconds: 120,
      requestTries: 5,
      commandSeconds: 120,
      commandOutputKilobytes: 32,
    });
    for (const past of [
      { modelSilenceSeconds: 29 },
      { modelSilenceSeconds: 1_801 },
      { requestTries: 0 },
      { requestTries: 11 },
      { commandSeconds: 601 },
      { commandOutputKilobytes: 49 },
    ]) {
      expect(() =>
        decodeShellSettings({ ...settings, octantHarness: { enabled: true, ...past } }),
      ).toThrow();
    }
  });

  it("decodes a store that never recorded the quit-shortcut choice to needing a second press", () => {
    const { quitShortcutNeedsSecondPress: _omitted, ...withoutQuitChoice } = {
      ...settings,
      quitShortcutNeedsSecondPress: false,
    };
    expect(decodeShellSettings(withoutQuitChoice).quitShortcutNeedsSecondPress).toBe(true);
    expect(
      decodeShellSettings({ ...settings, quitShortcutNeedsSecondPress: false })
        .quitShortcutNeedsSecondPress,
    ).toBe(false);
  });

  it("keeps a start-screen card order and choice, and refuses a card named twice", () => {
    const homeCards = {
      order: ["pull-requests", "working-now"],
      visibility: [{ id: "ci-failures", visible: false }],
    };
    expect(decodeShellSettings({ ...settings, homeCards }).homeCards).toEqual(homeCards);
    expect(() =>
      decodeShellSettings({ ...settings, homeCards: { order: ["a", "a"], visibility: [] } }),
    ).toThrow();
    expect(() =>
      decodeShellSettings({
        ...settings,
        homeCards: {
          order: [],
          visibility: [
            { id: "a", visible: true },
            { id: "a", visible: false },
          ],
        },
      }),
    ).toThrow();
    expect(() =>
      decodeShellSettings({ ...settings, homeCards: { order: ["Not An Id"], visibility: [] } }),
    ).toThrow();
  });

  it("keeps Home's sections in their columns, tells hidden from never arranged, and refuses one placed twice", () => {
    const withSections = (sections: unknown) =>
      decodeShellSettings({ ...settings, homeCards: { order: [], visibility: [], sections } })
        .homeCards.sections;
    const sections = [
      { id: "finished", column: "main" },
      { id: "plugin:00000000-0000-4000-8000-000000000081:standup-notes", column: "side" },
    ];
    expect(decodeShellSettings(settings).homeCards.sections).toBeUndefined();
    expect(withSections(sections)).toEqual(sections);
    expect(withSections(null)).toBeNull();
    expect(withSections([])).toEqual([]);
    expect(() => withSections([sections[0], sections[0]])).toThrow();
    expect(() => withSections([{ id: "finished", column: "middle" }])).toThrow();
  });

  it("keeps a section's width, reads one without it as written before widths, and refuses another width", () => {
    const withSections = (sections: unknown) =>
      decodeShellSettings({ ...settings, homeCards: { order: [], visibility: [], sections } })
        .homeCards.sections;
    const sections = [
      { id: "needs-you", column: "main", width: "full" },
      { id: "working-now", column: "main", width: "half" },
      { id: "finished", column: "main", width: "quarter" },
      { id: "recent-work", column: "main" },
    ];
    expect(withSections(sections)).toEqual(sections);
    expect(() => withSections([{ id: "finished", column: "main", width: "third" }])).toThrow();
  });

  it("lets a client drop what a newer host says of a section rather than lose the settings", () => {
    // What a client from before widths does with them.
    const sections = [{ id: "needs-you", column: "main", later: "half" }];
    const answer = { ...settings, homeCards: { order: [], visibility: [], sections } };
    expect(decodeHostAnswer(ShellSettings)(answer).homeCards.sections).toEqual([
      { id: "needs-you", column: "main" },
    ]);
  });

  it("decodes a store written before the board to no board, and a null board as the default board", () => {
    expect(decodeShellSettings(settings).homeCards.board).toBeUndefined();
    expect(
      decodeShellSettings({ ...settings, homeCards: { order: [], visibility: [], board: null } })
        .homeCards.board,
    ).toBeNull();
  });

  it("keeps a board's order and sizes through a round trip, including a plugin's widget and an id of a form no widget uses yet", () => {
    const board = [
      { id: "needs-you", size: "wide" },
      { id: "working-now", size: "small" },
      { id: "plugin:00000000-0000-4000-8000-000000000081:standup-notes", size: "large" },
      { id: "mine:7f3c2a90-5b1e-4d2a-9c8e-0a1b2c3d4e5f", size: "small" },
    ];
    const decoded = decodeShellSettings({
      ...settings,
      homeCards: { order: [], visibility: [], board },
    });
    expect(decoded.homeCards.board).toEqual(board);
    expect(decodeShellSettings(JSON.parse(JSON.stringify(decoded))).homeCards.board).toEqual(board);
    // An empty board is the person's own choice, not the default board.
    expect(
      decodeShellSettings({ ...settings, homeCards: { order: [], visibility: [], board: [] } })
        .homeCards.board,
    ).toEqual([]);
  });

  it("refuses a board that places one widget twice, names an unknown size, holds more than 32 tiles, misnames an id or carries an unknown field", () => {
    const decodeBoard = (board: unknown) =>
      decodeShellSettings({ ...settings, homeCards: { order: [], visibility: [], board } })
        .homeCards.board;
    const tiles = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ id: `widget-${index}`, size: "small" }));
    expect(decodeBoard(tiles(32))).toHaveLength(32);
    expect(() => decodeBoard(tiles(33))).toThrow();
    expect(() =>
      decodeBoard([
        { id: "usage", size: "small" },
        { id: "usage", size: "wide" },
      ]),
    ).toThrow();
    expect(() => decodeBoard([{ id: "usage", size: "huge" }])).toThrow();
    for (const id of ["Needs You", "plugin::standup", "a:b:c:d", ":usage", `w${"x".repeat(128)}`]) {
      expect(() => decodeBoard([{ id, size: "small" }])).toThrow();
    }
    expect(() => decodeBoard([{ id: "usage", size: "small", column: 2 }])).toThrow();
  });

  it("preserves an explicit choice to wait for finished replies", () => {
    expect(decodeShellSettings({ ...settings, streamReplies: false }).streamReplies).toBe(false);
    expect(decodeShellSettings(settings).streamReplies).toBeUndefined();
    expect(() => decodeShellSettings({ ...settings, streamReplies: "no" })).toThrow();
  });
  it("accepts only supported mode-switcher presentations", () => {
    expect(decodeShellSettings({ ...settings, modeSwitcherPresentation: "buttons" })).toMatchObject(
      { modeSwitcherPresentation: "buttons" },
    );
    expect(decodeShellSettings(settings).modeSwitcherPresentation).toBe("dropdown");
    expect(() => decodeShellSettings({ ...settings, modeSwitcherPresentation: "tabs" })).toThrow();
    const { projectViewSwitcherPresentation: _omitted, ...withoutProjectViewSwitcher } = settings;
    expect(decodeShellSettings(withoutProjectViewSwitcher).projectViewSwitcherPresentation).toBe(
      "dropdown",
    );
    expect(
      decodeShellSettings({ ...settings, projectViewSwitcherPresentation: "inline" })
        .projectViewSwitcherPresentation,
    ).toBe("inline");
    expect(() =>
      decodeShellSettings({ ...settings, projectViewSwitcherPresentation: "tabs" }),
    ).toThrow();
    expect(() => decodeShellSettings({ ...settings, future: true })).toThrow();
  });

  it("defaults first-run onboarding to pending and rejects fabricated states", () => {
    const { firstRunOnboarding: _omitted, ...withoutOnboarding } = settings;

    // A clean host has never written the field, so its absence must decode as
    // a real first run rather than as a silently completed one (BOOT-01).
    expect(decodeShellSettings(withoutOnboarding).firstRunOnboarding).toBe("pending");
    expect(decodeShellSettings({ ...settings, firstRunOnboarding: "skipped" })).toMatchObject({
      firstRunOnboarding: "skipped",
    });
    expect(() => decodeShellSettings({ ...settings, firstRunOnboarding: "dismissed" })).toThrow();
  });

  it("defaults workspace translucency to opaque and rejects unsupported materials", () => {
    const { workspaceMaterial: _omitted, ...withoutWorkspaceMaterial } = { ...settings } as {
      workspaceMaterial?: unknown;
    } & typeof settings;

    // A store persisted before this setting shipped must decode to the
    // workspace's prior always-solid look, never to
    // translucent.
    expect(decodeShellSettings(withoutWorkspaceMaterial).workspaceMaterial).toBe("opaque");
    expect(
      decodeShellSettings({ ...settings, workspaceMaterial: "system" }).workspaceMaterial,
    ).toBe("system");
    expect(() => decodeShellSettings({ ...settings, workspaceMaterial: "translucent" })).toThrow();
  });

  it("decodes a store without the Navigator section to both roles absent", () => {
    const { navigatorAssistant: _omitted, ...withoutNavigatorAssistant } = settings;

    // A store persisted before Navigator shipped must decode as honestly
    // unconfigured, never as some invented default model.
    const decoded = decodeShellSettings(withoutNavigatorAssistant).navigatorAssistant;
    expect(decoded.defaultProvider).toBeUndefined();
    expect(decoded.visionReviewer).toBeUndefined();

    const configured = decodeShellSettings({
      ...settings,
      navigatorAssistant: {
        defaultProvider: {
          providerInstanceId: "00000000-0000-4000-8000-00000000a001",
          modelId: "gpt-test",
        },
      },
    });
    expect(configured.navigatorAssistant.defaultProvider?.modelId).toBe("gpt-test");
    expect(configured.navigatorAssistant.visionReviewer).toBeUndefined();
    expect(() =>
      decodeShellSettings({
        ...settings,
        navigatorAssistant: { defaultProvider: { modelId: "gpt-test" } },
      }),
    ).toThrow();
    expect(() =>
      decodeShellSettings({ ...settings, navigatorAssistant: { fallback: "any" } }),
    ).toThrow();
  });

  it("decodes a store without the Voice section to no speech endpoints", () => {
    const { voice: _omitted, ...withoutVoice } = settings;

    // A store persisted before voice shipped never chose an endpoint, so it
    // must decode as unconfigured rather than guessing one from a chat model.
    const decoded = decodeShellSettings(withoutVoice).voice;
    expect(decoded.transcription).toBeUndefined();
    expect(decoded.synthesis).toBeUndefined();

    const configured = decodeShellSettings({
      ...settings,
      voice: {
        transcription: {
          providerInstanceId: "00000000-0000-4000-8000-00000000c001",
          modelId: "whisper-1",
        },
      },
    });
    expect(configured.voice.transcription?.modelId).toBe("whisper-1");
    expect(configured.voice.synthesis).toBeUndefined();
    expect(() =>
      decodeShellSettings({ ...settings, voice: { synthesis: { modelId: "tts-1" } } }),
    ).toThrow();
  });

  it("decodes a store without the profile section to an empty profile", () => {
    const { userProfile: _omitted, ...withoutProfile } = settings;

    // A store persisted before profiles shipped was never asked who is using
    // it, so it must decode to no name and no address rather than to a name
    // guessed from the OS account.
    const decoded = decodeShellSettings(withoutProfile).userProfile;
    expect(decoded.displayName).toBeUndefined();
    expect(decoded.email).toBeUndefined();
    expect(decoded.accent).toBe("indigo");
    expect(decoded.avatar).toEqual({ kind: "initials" });
  });

  it("rejects a profile that cannot be honoured", () => {
    const withProfile = (userProfile: unknown) => () =>
      decodeShellSettings({ ...settings, userProfile });

    expect(
      decodeShellSettings({
        ...settings,
        userProfile: { displayName: "Ada Lovelace", email: "ada@example.com", accent: "teal" },
      }).userProfile,
    ).toMatchObject({ displayName: "Ada Lovelace", accent: "teal" });

    expect(withProfile({ email: "not-an-address" })).toThrow();
    expect(withProfile({ accent: "chartreuse" })).toThrow();
    expect(withProfile({ displayName: "   " })).toThrow();
    // An avatar has to be a picture the surface can actually draw offline: a
    // remote URL would make the profile depend on a network the host may not
    // have, and an oversized image would grow every replay of these settings.
    expect(
      withProfile({ avatar: { kind: "image", source: "upload", dataUrl: "https://x/y.png" } }),
    ).toThrow();
    expect(
      withProfile({
        avatar: {
          kind: "image",
          source: "upload",
          dataUrl: `data:image/png;base64,${"A".repeat(MAX_AVATAR_IMAGE_CHARACTERS)}`,
        },
      }),
    ).toThrow();
    expect(
      withProfile({ avatar: { kind: "gravatar-link", url: "https://gravatar.com/x" } }),
    ).toThrow();
  });

  it.each(["context", "project-memory", "code-environment"] as const)(
    "accepts bounded contextual layout for the real %s surface",
    (lastContextSurface) => {
      const contextualSettings = {
        ...settings,
        contextSidebarWidth: 360,
        lastContextSurface,
      } as const;

      expect(decodeShellSettings(contextualSettings)).toEqual(contextualSettings);
    },
  );

  it("rejects out-of-range contextual layout and fabricated surface identities", () => {
    const contextualSettings = { ...settings, contextSidebarWidth: 360 } as const;

    expect(() =>
      decodeShellSettings({ ...contextualSettings, contextSidebarWidth: 279 }),
    ).toThrow();
    expect(() =>
      decodeShellSettings({ ...contextualSettings, contextSidebarWidth: 961 }),
    ).toThrow();
    expect(() =>
      decodeShellSettings({ ...contextualSettings, lastContextSurface: "browser" }),
    ).toThrow();
  });

  it("decodes a valid bootstrap with recursive pane and split layouts", () => {
    const bootstrap = decodeShellBootstrap({
      settings,
      workspace,
      availableSurfaces: {
        chat: [{ kind: "thread", label: "Thread", available: true }],
        work: [{ kind: "thread", label: "Thread", available: true }],
        code: [{ kind: "thread", label: "Thread", available: true }],
      },
      environmentPresentation: presentationState,
      connectionStatus: "connected",
      settingsVersion: 3,
      workspaceVersion: 7,
      presentationVersion: 1,
    });

    expect(bootstrap.workspace.layouts.code.kind).toBe("split");
    expect(bootstrap.settings.sidebarWidth).toBe(280);
    expect(bootstrap.environmentPresentation.byMode.code).toBe("floating");
  });

  it("rejects invalid UUIDs and excess properties", () => {
    expect(() => decodeWindowWorkspace({ ...workspace, windowId: "not-a-uuid" })).toThrow();
    expect(() => decodeWindowWorkspace({ ...workspace, privateValue: true })).toThrow();
    expect(() =>
      decodeWindowWorkspace({
        ...workspace,
        layouts: {
          ...workspace.layouts,
          chat: { ...workspace.layouts.chat, extra: true },
        },
      }),
    ).toThrow();
  });

  it("defaults stowed Project layouts for persisted workspaces and bounds new entries", () => {
    expect(decodeWindowWorkspace(workspace).stowedLayouts).toEqual([]);

    const stowed = {
      context: { host: "local", mode: "code", projectId: ids.project, boundRoot: "/home/repo" },
      layout: pane(ids.newPaneNode, ids.newPane, {
        kind: "welcome",
        id: ids.newTab,
        mode: "code",
        title: "Code",
      }),
      activePaneId: ids.newPane,
    } as const;
    const decoded = decodeWindowWorkspace({ ...workspace, stowedLayouts: [stowed] });
    expect(decoded.stowedLayouts).toHaveLength(1);
    expect(decoded.stowedLayouts[0]?.context.projectId).toBe(ids.project);

    expect(() =>
      decodeWindowWorkspace({ ...workspace, stowedLayouts: Array(13).fill(stowed) }),
    ).toThrow();
    expect(() =>
      decodeWindowWorkspace({ ...workspace, stowedLayouts: [{ ...stowed, extra: true }] }),
    ).toThrow();
  });

  it("rejects out-of-range sidebar widths and split ratios", () => {
    for (const sidebarWidth of [MIN_SIDEBAR_WIDTH - 1, MAX_SIDEBAR_WIDTH + 1]) {
      expect(() =>
        decodeShellBootstrap({
          settings: { ...settings, sidebarWidth },
          workspace,
          environmentPresentation: presentationState,
          connectionStatus: "connected",
          settingsVersion: 3,
          workspaceVersion: 7,
          presentationVersion: 1,
        }),
      ).toThrow();
    }

    for (const ratio of [MIN_SPLIT_RATIO - 0.01, MAX_SPLIT_RATIO + 0.01]) {
      expect(() =>
        decodeWindowWorkspace({
          ...workspace,
          layouts: {
            ...workspace.layouts,
            code: { ...workspace.layouts.code, ratio },
          },
        }),
      ).toThrow();
    }
  });
});

describe("shell command contracts", () => {
  const operations = [
    {
      kind: "open-surface",
      mode: "code",
      paneId: ids.codePaneA,
      surface: { kind: "settings", id: ids.newTab, title: "Settings" },
    },
    {
      kind: "switch-project-surface",
      mode: "code",
      surface: {
        kind: "project",
        id: ids.newTab,
        projectId: ids.project,
        mode: "code",
        title: "Octant",
      },
    },
    {
      kind: "replace-pane-surface",
      mode: "code",
      paneId: ids.codePaneA,
      surface: { kind: "settings", id: ids.newTab, title: "Settings" },
    },
    {
      kind: "split-pane",
      mode: "code",
      targetPaneId: ids.codePaneA,
      surface: { kind: "settings", id: ids.newTab, title: "Settings" },
      splitNodeId: ids.newNode,
      newPaneNodeId: ids.newPaneNode,
      newPaneId: ids.newPane,
      orientation: "vertical",
      placement: "after",
      ratio: 0.5,
    },
    { kind: "close-pane", mode: "code", paneId: ids.codePaneA },
    { kind: "resize-split", mode: "code", splitNodeId: ids.codeSplit, ratio: 0.6 },
    { kind: "focus-pane", mode: "code", paneId: ids.codePaneA },
    { kind: "unfocus-pane", mode: "code" },
    { kind: "reset-mode", mode: "code" },
    { kind: "set-active-mode", mode: "chat" },
    {
      kind: "set-side-chat-sidecar",
      mode: "work",
      paneId: ids.workPane,
      sidecarThreadId: ids.thread,
    },
  ] as const;

  it("decodes complete settings replacement", () => {
    expect(
      decodeShellCommand({
        kind: "replace-settings",
        windowId: ids.window,
        expectedVersion: 3,
        settings,
      }),
    ).toMatchObject({ kind: "replace-settings", windowId: ids.window, settings });
    expect(() =>
      decodeShellCommand({ kind: "replace-settings", expectedVersion: 3, settings }),
    ).toThrow();
  });

  it("keeps new settings replacement commands strict", () => {
    const { contextSidebarWidth: _contextSidebarWidth, ...missingContextSidebarWidth } = settings;
    const { lastContextSurface: _lastContextSurface, ...missingLastContextSurface } = settings;
    const {
      modeSwitcherPresentation: _modeSwitcherPresentation,
      ...missingModeSwitcherPresentation
    } = settings;

    for (const incompleteSettings of [
      missingContextSidebarWidth,
      missingLastContextSurface,
      missingModeSwitcherPresentation,
    ]) {
      expect(() =>
        decodeShellCommand({
          kind: "replace-settings",
          windowId: ids.window,
          expectedVersion: 3,
          settings: incompleteSettings,
        }),
      ).toThrow();
    }
  });

  it.each(operations)("decodes workspace operation $kind", (operation) => {
    expect(
      decodeShellCommand({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 7,
        operation,
      }),
    ).toMatchObject({ kind: "apply-workspace-operation", operation: { kind: operation.kind } });
  });

  it("keeps atomic split-pane operations strict and bounded", () => {
    const operation = operations.find((candidate) => candidate.kind === "split-pane");
    expect(operation).toBeDefined();

    expect(() =>
      decodeShellCommand({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 7,
        operation: { ...operation, extra: true },
      }),
    ).toThrow();
    expect(() =>
      decodeShellCommand({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 7,
        operation: { ...operation, ratio: 0.1 },
      }),
    ).toThrow();
  });

  it("requires and decodes a separate layout node ID for a split's new pane", () => {
    const operation = {
      kind: "split-pane",
      mode: "code",
      targetPaneId: ids.codePaneA,
      surface: { kind: "settings", id: ids.newTab, title: "Settings" },
      splitNodeId: ids.newNode,
      newPaneNodeId: ids.newPaneNode,
      newPaneId: ids.newPane,
      orientation: "vertical",
      placement: "after",
      ratio: 0.5,
    } as const;

    expect(
      decodeShellCommand({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 7,
        operation,
      }),
    ).toMatchObject({ operation: { newPaneNodeId: ids.newPaneNode } });

    const { newPaneNodeId: _, ...missingNewPaneNodeId } = operation;
    expect(() =>
      decodeShellCommand({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 7,
        operation: missingNewPaneNodeId,
      }),
    ).toThrow();
  });

  it("rejects excess command properties", () => {
    expect(() =>
      decodeShellCommand({
        kind: "replace-settings",
        windowId: ids.window,
        expectedVersion: 3,
        settings,
        extra: true,
      }),
    ).toThrow();
  });
});

describe("Thread workspace tabs", () => {
  it.each(["chat", "work", "code"] as const)("uses one strict thread tab for %s", (mode) => {
    const tab = { kind: "thread", id: ids.newTab, threadId: ids.thread, mode, title: "Hello" };
    expect(decodeWorkspaceTab(tab)).toEqual(tab);
    expect(() => decodeWorkspaceTab({ ...tab, transcript: "shadow state" })).toThrow();
    expect(() => decodeWorkspaceTab({ ...tab, canonicalPath: "/private/repo" })).toThrow();
    expect(() => decodeWorkspaceTab({ ...tab, mode: "unknown" })).toThrow();
    if (mode === "chat") expect(() => decodeWorkspaceTab({ ...tab, hostId: ids.thread })).toThrow();
  });
});

describe("Code workspace tabs", () => {
  it.each([
    { kind: "code-file", threadId: ids.thread, relativePath: "src/index.ts" },
    { kind: "code-terminal", threadId: ids.thread },
    { kind: "code-test", threadId: ids.thread },
    { kind: "code-git", threadId: ids.thread },
    { kind: "code-pr", threadId: ids.thread },
    { kind: "code-local-review", threadId: ids.thread },
    {
      kind: "apple-workbench",
      threadId: ids.thread,
      projectPath: "Fixture/Fixture.xcodeproj",
    },
    {
      kind: "apple-workbench",
      threadId: ids.thread,
      projectPath: "Fixture/Fixture.xcodeproj",
      pane: "device",
    },
  ] as const)("decodes a strict $kind tab scoped to Code", (specific) => {
    const codeTab = {
      ...specific,
      id: ids.newTab,
      mode: "code",
      title: "Code surface",
    } as const;

    expect(decodeWorkspaceTab(codeTab)).toMatchObject(codeTab);
    expect(() => decodeWorkspaceTab({ ...codeTab, canonicalPath: "/private/repo" })).toThrow();
    expect(() => decodeWorkspaceTab({ ...codeTab, mode: "chat" })).toThrow();
  });

  it("decodes a standalone pull request tab without a threadId when pullRequest is given", () => {
    const standalone = {
      kind: "code-pr",
      id: ids.newTab,
      mode: "code",
      title: "#3101",
      pullRequest: {
        projectId: "00000000-0000-4000-8000-000000000001",
        repositoryOwner: "Ogard-Labs",
        repositoryName: "octant",
        number: 3101,
      },
    } as const;
    expect(decodeWorkspaceTab(standalone)).toMatchObject(standalone);
  });
});

describe("Project workspace tabs", () => {
  it("decodes a strict mode-scoped Project tab", () => {
    const projectTab = {
      kind: "project",
      id: ids.newTab,
      projectId: ids.project,
      mode: "code",
      title: "Octant",
    } as const;

    expect(
      decodeShellCommand({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 7,
        operation: {
          kind: "open-surface",
          mode: "code",
          paneId: ids.codePaneA,
          surface: projectTab,
        },
      }),
    ).toMatchObject({ operation: { surface: projectTab } });
    expect(() =>
      decodeShellCommand({
        kind: "apply-workspace-operation",
        windowId: ids.window,
        expectedVersion: 7,
        operation: {
          kind: "open-surface",
          mode: "code",
          paneId: ids.codePaneA,
          surface: { ...projectTab, root: "/tmp/octant" },
        },
      }),
    ).toThrow();
  });
});

describe("shell results, events, and failures", () => {
  it("decodes both command result tags", () => {
    expect(
      decodeShellCommandResult({ kind: "settings-replaced", settings, version: 4 }),
    ).toMatchObject({ kind: "settings-replaced" });
    expect(
      decodeShellCommandResult({ kind: "workspace-replaced", workspace, version: 8 }),
    ).toMatchObject({ kind: "workspace-replaced" });
  });

  it("decodes both replacement event payloads", () => {
    expect(decodeShellSettingsReplaced({ settings })).toEqual({ settings });
    expect(decodeWorkspaceLayoutReplaced({ workspace })).toEqual({
      workspace: { ...workspace, stowedLayouts: [] },
    });
  });

  it.each([
    { category: "invalid", message: "Invalid command" },
    { category: "unsupported", message: "Unsupported command" },
    { category: "conflict", message: "Version conflict", expectedVersion: 7, actualVersion: 8 },
    { category: "unavailable", message: "Storage unavailable" },
    { category: "recovery-required", message: "Recovery required" },
    {
      category: "cross-context",
      message: "Different Project",
      offerNewWindow: true,
    },
  ] as const)("decodes $category failures", (failure) => {
    expect(decodeShellFailure(failure)).toMatchObject(failure);
  });

  it("rejects a cross-context failure without an explicit new-window offer", () => {
    expect(() =>
      decodeShellFailure({ category: "cross-context", message: "Different Project" }),
    ).toThrow();
  });
});

describe("workspace context and surface catalog", () => {
  it("decodes a workspace context key binding host, mode, Project, and root", () => {
    const key = decodeWorkspaceContextKey({
      host: "local",
      mode: "code",
      projectId: ids.project,
      boundRoot: "/home/octant",
    });
    expect(key.host).toBe("local");
    expect(key.boundRoot).toBe("/home/octant");
  });

  it("rejects a context key with an empty host or bound root", () => {
    expect(() =>
      decodeWorkspaceContextKey({ host: "  ", mode: "chat", projectId: null, boundRoot: null }),
    ).toThrow();
    expect(() =>
      decodeWorkspaceContextKey({
        host: "local",
        mode: "code",
        projectId: null,
        boundRoot: "  ",
      }),
    ).toThrow();
  });

  it("decodes a surface catalog with available and unavailable descriptors", () => {
    const catalog = decodeWorkspaceSurfaceCatalog({
      chat: [
        { kind: "thread", label: "Thread", available: true },
        { kind: "browser", label: "Browser", available: false, unavailableReason: "No Project" },
      ],
      work: [],
      code: [],
    });
    expect(catalog.chat[0]?.kind).toBe("thread");
    expect(catalog.chat[1]?.available).toBe(false);
  });

  it("decodes Browser, Files, and Side Chat tabs in their permitted modes", () => {
    expect(
      decodeWorkspaceTab({
        kind: "browser",
        id: ids.newTab,
        mode: "work",
        title: "Browser",
        threadId: "00000000-0000-4000-8000-000000000777",
      }).kind,
    ).toBe("browser");
    expect(
      decodeWorkspaceTab({ kind: "files", id: ids.newTab, mode: "code", title: "Files" }).kind,
    ).toBe("files");
    expect(
      decodeWorkspaceTab({
        kind: "side-chat",
        id: ids.newTab,
        mode: "chat",
        title: "Side Chat about Release notes",
        sourceThreadId: "00000000-0000-4000-8000-000000000101",
      }).kind,
    ).toBe("side-chat");
  });

  it("keeps the sidecar identity on a Side Chat tab so a restart can reopen it", () => {
    const tab = decodeWorkspaceTab({
      kind: "side-chat",
      id: ids.newTab,
      mode: "work",
      title: "Side Chat about Release notes",
      sourceThreadId: "00000000-0000-4000-8000-000000000101",
      sidecarThreadId: "00000000-0000-4000-8000-000000000201",
    });
    if (tab.kind !== "side-chat") throw new Error("expected a Side Chat tab");
    expect(String(tab.sourceThreadId)).toBe("00000000-0000-4000-8000-000000000101");
    expect(String(tab.sidecarThreadId)).toBe("00000000-0000-4000-8000-000000000201");
  });

  it("rejects a Side Chat tab that names no source thread", () => {
    expect(() =>
      decodeWorkspaceTab({ kind: "side-chat", id: ids.newTab, mode: "chat", title: "Side Chat" }),
    ).toThrow();
  });

  it("rejects Browser and Files tabs in Chat mode", () => {
    expect(() =>
      decodeWorkspaceTab({ kind: "browser", id: ids.newTab, mode: "chat", title: "Browser" }),
    ).toThrow();
    expect(() =>
      decodeWorkspaceTab({ kind: "files", id: ids.newTab, mode: "chat", title: "Files" }),
    ).toThrow();
  });

  it("decodes a preview tab carrying opaque identity and bounded viewer state", () => {
    const previewTab = {
      kind: "preview",
      id: ids.newTab,
      mode: "work",
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId: ids.project,
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
      viewerState: {
        targetId: "11111111-2222-4333-8444-555555555555",
        sourceVersion: {
          contentSha256: "a".repeat(64),
          byteSize: 1024,
          observedAt: "2026-07-22T00:00:00.000Z",
        },
        page: 3,
        zoom: 1.5,
      },
    } as const;
    const decoded = decodeWorkspaceTab(previewTab);
    expect(decoded.kind).toBe("preview");
    if (decoded.kind !== "preview") throw new Error("unreachable");
    expect(decoded.targetId).toBe(previewTab.targetId);
    expect(decoded.opaqueRef).toBe(previewTab.opaqueRef);
    expect(decoded.viewerState?.page).toBe(3);
    expect(decoded.checkoutThreadId).toBeUndefined();
  });

  it("decodes a preview tab without optional viewer state and with a checkout thread binding", () => {
    const previewTab = {
      kind: "preview",
      id: ids.newTab,
      mode: "code",
      title: "main.ts",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId: ids.project,
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "main.ts",
      checkoutThreadId: ids.thread,
    } as const;
    const decoded = decodeWorkspaceTab(previewTab);
    expect(decoded.kind).toBe("preview");
    if (decoded.kind !== "preview") throw new Error("unreachable");
    expect(decoded.viewerState).toBeUndefined();
    expect(decoded.checkoutThreadId).toBe(ids.thread);
  });

  it("rejects a preview tab that leaks a host path through opaqueRef or displayName", () => {
    const base = {
      kind: "preview",
      id: ids.newTab,
      mode: "work",
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId: ids.project,
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
    } as const;
    expect(() => decodeWorkspaceTab({ ...base, opaqueRef: "/etc/passwd" })).toThrow();
    expect(() => decodeWorkspaceTab({ ...base, opaqueRef: "file:opaque" })).toThrow();
    expect(() => decodeWorkspaceTab({ ...base, displayName: "etc/passwd" })).toThrow();
    expect(() => decodeWorkspaceTab({ ...base, targetKind: "unknown" })).toThrow();
    expect(() => decodeWorkspaceTab({ ...base, extra: true })).toThrow();
  });
});

describe("environment presentation contracts", () => {
  it("decodes an environment presentation state with tab overrides", () => {
    expect(decodeEnvironmentPresentationState(presentationState)).toEqual(presentationState);
  });

  it("rejects a presentation state with duplicate tab overrides", () => {
    expect(() =>
      decodeEnvironmentPresentationState({
        byTab: [
          { tabId: ids.codeTabA, presentation: "hidden" },
          { tabId: ids.codeTabA, presentation: "floating" },
        ],
        byMode: { chat: "hidden", work: "floating", code: "floating" },
      }),
    ).toThrow();
  });

  it("rejects an invalid presentation literal", () => {
    expect(() =>
      decodeEnvironmentTabPresentation({
        tabId: ids.codeTabA,
        presentation: "dock",
      }),
    ).toThrow();
  });

  it("rejects the retired pinned presentation", () => {
    expect(() =>
      decodeEnvironmentTabPresentation({
        tabId: ids.codeTabA,
        presentation: "pinned",
      }),
    ).toThrow();
  });

  it("rejects a tab override carrying the retired pinned width", () => {
    expect(() =>
      decodeEnvironmentTabPresentation({
        tabId: ids.codeTabA,
        presentation: "floating",
        pinnedWidth: 360,
      }),
    ).toThrow();
  });

  it("decodes a compact identity with each status", () => {
    for (const status of [
      "available",
      "unavailable",
      "stale",
      "disconnected",
      "recovery",
    ] as const) {
      const identity = {
        host: "local",
        label: "Local",
        detail: "feature/name",
        status,
      };
      expect(decodeEnvironmentCompactIdentity(identity).status).toBe(status);
    }
  });

  it("rejects a compact identity with an empty detail", () => {
    expect(() =>
      decodeEnvironmentCompactIdentity({
        host: "local",
        label: "Local",
        detail: "  ",
        status: "available",
      }),
    ).toThrow();
  });

  it("decodes shell settings with explicit environment presentation defaults", () => {
    const explicit = {
      ...settings,
      environmentPresentationByMode: { chat: "floating", work: "floating", code: "hidden" },
    };
    expect(decodeShellSettings(explicit).environmentPresentationByMode).toEqual({
      chat: "floating",
      work: "floating",
      code: "hidden",
    });
  });

  it("applies default environment presentation by mode when omitted", () => {
    const { environmentPresentationByMode: _omit, ...withoutPresentation } = settings;
    const decoded = decodeShellSettings(withoutPresentation);
    expect(decoded.environmentPresentationByMode).toEqual({
      chat: "hidden",
      work: "floating",
      code: "floating",
    });
    // The re-encoded struct includes the default, so the shapes differ; verify
    // only the presentation default rather than full equality.
    expect(decoded.sidebarWidth).toBe(280);
  });

  it("keeps each view's sidebar row defaults for a store that never chose any", () => {
    const { sidebarRowProperties: _omit, ...withoutRowProperties } = settings;

    // A store that never chose decodes to each view's defaults: the Project
    // tree shows no Project name, and the list shows no branch or pull
    // request but does carry the short age.
    expect(decodeShellSettings(withoutRowProperties).sidebarRowProperties).toEqual({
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
    });
  });

  it("round-trips a sidebar row choice that differs between the two views", () => {
    const chosen = {
      ...settings,
      sidebarRowProperties: {
        projects: {
          project: false,
          branch: false,
          pullRequest: true,
          lastUpdated: true,
          status: false,
        },
        activity: {
          project: true,
          branch: true,
          pullRequest: false,
          lastUpdated: false,
          status: true,
        },
      },
    };

    expect(decodeShellSettings(chosen).sidebarRowProperties).toEqual(chosen.sidebarRowProperties);
    expect(decodeShellSettings(chosen).sidebarRowProperties.projects.branch).toBe(false);
    expect(decodeShellSettings(chosen).sidebarRowProperties.activity.branch).toBe(true);
  });

  it("rejects a sidebar row record that is incomplete, unknown, or not boolean", () => {
    const withoutUnreadProperty = {
      ...settings,
      sidebarRowProperties: {
        projects: settings.sidebarRowProperties.projects,
        activity: {
          project: true,
          branch: false,
          pullRequest: false,
          lastUpdated: false,
        },
      },
    };
    expect(() => decodeShellSettings(withoutUnreadProperty)).toThrow();

    const withRetiredProperty = {
      ...settings,
      sidebarRowProperties: {
        projects: { ...settings.sidebarRowProperties.projects, repository: true },
        activity: settings.sidebarRowProperties.activity,
      },
    };
    expect(() => decodeShellSettings(withRetiredProperty)).toThrow();

    const withNonBoolean = {
      ...settings,
      sidebarRowProperties: {
        projects: { ...settings.sidebarRowProperties.projects, status: "on" },
        activity: settings.sidebarRowProperties.activity,
      },
    };
    expect(() => decodeShellSettings(withNonBoolean)).toThrow();
  });

  it("round-trips sidebarRowLayouts and rejects missing title or duplicate fields", () => {
    const withLayouts = {
      ...settings,
      sidebarRowLayouts: {
        ...DEFAULT_SIDEBAR_ROW_LAYOUTS,
        activity: {
          lines: {
            top: [
              { kind: "field", field: "title", display: "two-lines" },
              { kind: "spacer" },
              { kind: "field", field: "time-and-status", display: "with-label" },
            ],
            middle: [{ kind: "field", field: "pull-request", display: "with-checks" }],
            bottom: [],
          },
          rowHeight: "uniform",
          hiddenDisplays: { environment: "icon-only" },
        },
      },
    };
    expect(decodeShellSettings(withLayouts).sidebarRowLayouts).toEqual(
      withLayouts.sidebarRowLayouts,
    );

    const missingTitle = {
      ...settings,
      sidebarRowLayouts: {
        ...DEFAULT_SIDEBAR_ROW_LAYOUTS,
        activity: {
          ...DEFAULT_SIDEBAR_ROW_LAYOUTS.activity,
          lines: {
            top: [{ kind: "field", field: "time-and-status" }],
            middle: [],
            bottom: [],
          },
        },
      },
    };
    expect(() => decodeShellSettings(missingTitle)).toThrow();

    const duplicateField = {
      ...settings,
      sidebarRowLayouts: {
        ...DEFAULT_SIDEBAR_ROW_LAYOUTS,
        activity: {
          ...DEFAULT_SIDEBAR_ROW_LAYOUTS.activity,
          lines: {
            top: [{ kind: "field", field: "title", display: "one-line" }],
            middle: [{ kind: "field", field: "provider" }],
            bottom: [{ kind: "field", field: "provider" }],
          },
        },
      },
    };
    expect(() => decodeShellSettings(duplicateField)).toThrow();
  });

  it("decodes a set-environment-presentation command", () => {
    const command = {
      kind: "set-environment-presentation",
      windowId: ids.window,
      expectedVersion: 1,
      presentation: presentationState,
    };
    expect(decodeShellCommand(command).kind).toBe("set-environment-presentation");
  });

  it("decodes an environment-presentation-replaced result", () => {
    const result = {
      kind: "environment-presentation-replaced",
      presentation: presentationState,
      version: 2,
    };
    expect(decodeShellCommandResult(result).kind).toBe("environment-presentation-replaced");
  });
});

describe("sidebar destination customization", () => {
  const decode = Schema.decodeUnknownSync(SidebarDestinationCustomization);

  it("decodes a customized order and per-destination visibility", () => {
    const customization = {
      order: ["inbox", "plugins"],
      visibility: [
        { id: "inbox", visibility: "hidden" },
        { id: "plugins", visibility: "shown" },
      ],
    };
    expect(decode(customization)).toEqual(customization);
  });

  it("decodes a store without the section to the untouched sidebar", () => {
    expect(decodeShellSettings(settings).sidebarDestinations).toEqual({
      order: [],
      visibility: [],
    });
  });

  it("rejects unknown destinations and duplicated entries", () => {
    expect(() => decode({ order: ["threads"], visibility: [] })).toThrow();
    expect(() => decode({ order: ["inbox", "inbox"], visibility: [] })).toThrow();
    expect(() =>
      decode({
        order: [],
        visibility: [
          { id: "inbox", visibility: "shown" },
          { id: "inbox", visibility: "hidden" },
        ],
      }),
    ).toThrow();
  });
});

describe("sidebar pinned Projects", () => {
  it("decodes a store saved before pins to no pins", () => {
    const { sidebarPinnedProjects: _pins, ...predatesPins } = settings;
    expect(decodeShellSettings(predatesPins).sidebarPinnedProjects).toEqual([]);
  });

  it("keeps pins in the order they were pinned and rejects a repeated Project", () => {
    const kept = decodeShellSettings({
      ...settings,
      sidebarPinnedProjects: [
        "22222222-2222-4222-8222-222222222222",
        "11111111-1111-4111-8111-111111111111",
      ],
    });
    expect(kept.sidebarPinnedProjects).toEqual([
      "22222222-2222-4222-8222-222222222222",
      "11111111-1111-4111-8111-111111111111",
    ]);
    expect(() =>
      decodeShellSettings({
        ...settings,
        sidebarPinnedProjects: [
          "11111111-1111-4111-8111-111111111111",
          "11111111-1111-4111-8111-111111111111",
        ],
      }),
    ).toThrow();
  });
});

describe("spend ceiling row preference", () => {
  it("decodes a store that predates it with the row hidden", () => {
    const { spendCeilingShown: _shown, ...predatesIt } = settings;
    expect(decodeShellSettings(predatesIt).spendCeilingShown).toBe(false);
  });

  it("keeps the row shown once it is turned on", () => {
    expect(decodeShellSettings({ ...settings, spendCeilingShown: true }).spendCeilingShown).toBe(
      true,
    );
  });
});

describe("opt-in sidebar thread folders preferences", () => {
  it("decodes a store that predates them with folders off, agent proposals ready, and auto-file off", () => {
    const {
      threadFoldersEnabled: _enabled,
      threadFoldersAgentProposalsEnabled: _proposals,
      threadFoldersAutoFileEnabled: _autoFile,
      ...predatesIt
    } = settings;
    const decoded = decodeShellSettings(predatesIt);
    expect(decoded.threadFoldersEnabled).toBe(false);
    expect(decoded.threadFoldersAgentProposalsEnabled).toBe(true);
    expect(decoded.threadFoldersAutoFileEnabled).toBe(false);
  });

  it("preserves explicit thread folder preference values", () => {
    const decoded = decodeShellSettings({
      ...settings,
      threadFoldersEnabled: true,
      threadFoldersAgentProposalsEnabled: false,
      threadFoldersAutoFileEnabled: true,
    });
    expect(decoded.threadFoldersEnabled).toBe(true);
    expect(decoded.threadFoldersAgentProposalsEnabled).toBe(false);
    expect(decoded.threadFoldersAutoFileEnabled).toBe(true);
  });
});

describe("sidebar count tiles and search preferences", () => {
  it("decodes a store that predates them with the tiles on and search behind an icon", () => {
    const {
      sidebarCountTiles: _tiles,
      sidebarSearchPresentation: _search,
      ...predatesThem
    } = settings;
    const decoded = decodeShellSettings(predatesThem);
    expect(decoded.sidebarCountTiles).toBe(true);
    expect(decoded.sidebarSearchPresentation).toBe("icon");
  });

  it("keeps tiles turned off and an always-shown search field", () => {
    const decoded = decodeShellSettings({
      ...settings,
      sidebarCountTiles: false,
      sidebarSearchPresentation: "field",
    });
    expect(decoded.sidebarCountTiles).toBe(false);
    expect(decoded.sidebarSearchPresentation).toBe("field");
    expect(() =>
      decodeShellSettings({ ...settings, sidebarSearchPresentation: "overlay" }),
    ).toThrow();
  });
});

describe("plan usage at the rail's foot", () => {
  it("decodes a store saved before the choice existed to the ring", () => {
    const { sidebarUsagePresentation: _usage, ...predatesIt } = settings;
    expect(decodeShellSettings(predatesIt).sidebarUsagePresentation).toBe("ring");
  });

  it("keeps a button or hidden choice and refuses an unknown one", () => {
    for (const choice of ["button", "hidden"] as const) {
      expect(
        decodeShellSettings({ ...settings, sidebarUsagePresentation: choice })
          .sidebarUsagePresentation,
      ).toBe(choice);
    }
    expect(() => decodeShellSettings({ ...settings, sidebarUsagePresentation: "bar" })).toThrow();
  });
});

describe("sidebar More row preference", () => {
  it("decodes a store that predates the More row with the row on", () => {
    const { sidebarMoreEnabled: _predatesTheRow, ...predatesTheRow } = settings;
    expect(decodeShellSettings(predatesTheRow).sidebarMoreEnabled).toBe(true);
  });

  it("keeps the More row the person turned off", () => {
    expect(decodeShellSettings({ ...settings, sidebarMoreEnabled: false }).sidebarMoreEnabled).toBe(
      false,
    );
  });
});

describe("Browser recording size limit", () => {
  it("reads a missing size limit as 50 MiB and admits only 50, 100 or 200", () => {
    const { browserRecordingSizeLimitMegabytes: _limit, ...predatesLimit } = settings;
    expect(decodeShellSettings(predatesLimit).browserRecordingSizeLimitMegabytes).toBe(50);
    expect(
      decodeShellSettings({ ...settings, browserRecordingSizeLimitMegabytes: 200 })
        .browserRecordingSizeLimitMegabytes,
    ).toBe(200);
    for (const limit of [0, 49, 300, "100"]) {
      expect(() =>
        decodeShellSettings({ ...settings, browserRecordingSizeLimitMegabytes: limit }),
      ).toThrow();
    }
  });
});

describe("Browser recording frame rate", () => {
  it("reads a missing Browser recording frame rate as 30 and refuses any rate but 30 or 60", () => {
    const { browserRecordingFrameRate: _rate, ...predatesRate } = settings;
    expect(decodeShellSettings(predatesRate).browserRecordingFrameRate).toBe(30);
    expect(
      decodeShellSettings({ ...settings, browserRecordingFrameRate: 60 }).browserRecordingFrameRate,
    ).toBe(60);
    for (const rate of [0, 24, 59, 120, "60"]) {
      expect(() => decodeShellSettings({ ...settings, browserRecordingFrameRate: rate })).toThrow();
    }
  });
});

describe("Strict-only messaging and Browser wait limits", () => {
  it("decodes a store that predates the messaging and Browser wait limits to their defaults", () => {
    const {
      threadMessagesPerTurn: _asks,
      siblingThreadReadsPerTurn: _reads,
      siblingThreadWaitsPerTurn: _waits,
      browserWaitLimitMinutes: _waitMinutes,
      ...predatesLimits
    } = settings;
    const decoded = decodeShellSettings(predatesLimits);
    expect(decoded.threadMessagesPerTurn).toBe(3);
    expect(decoded.siblingThreadReadsPerTurn).toBe(8);
    expect(decoded.siblingThreadWaitsPerTurn).toBe(4);
    expect(decoded.browserWaitLimitMinutes).toBe(10);
  });

  it("keeps custom Strict limit values within bounds and rejects out-of-range values", () => {
    const decoded = decodeShellSettings({
      ...settings,
      threadMessagesPerTurn: 5,
      siblingThreadReadsPerTurn: 16,
      siblingThreadWaitsPerTurn: 12,
      browserWaitLimitMinutes: 25,
    });
    expect(decoded.threadMessagesPerTurn).toBe(5);
    expect(decoded.siblingThreadReadsPerTurn).toBe(16);
    expect(decoded.siblingThreadWaitsPerTurn).toBe(12);
    expect(decoded.browserWaitLimitMinutes).toBe(25);
    expect(() => decodeShellSettings({ ...settings, siblingThreadReadsPerTurn: 0 })).toThrow();
    expect(() => decodeShellSettings({ ...settings, siblingThreadReadsPerTurn: 65 })).toThrow();
    expect(() => decodeShellSettings({ ...settings, siblingThreadWaitsPerTurn: 0 })).toThrow();
    expect(() => decodeShellSettings({ ...settings, siblingThreadWaitsPerTurn: 33 })).toThrow();
  });

  it("rejects Activity-only project identity fields inside the Projects sidebar row layout", () => {
    const activity = {
      lines: {
        top: [
          { kind: "field", field: "project-icon" },
          { kind: "field", field: "title", display: "one-line" },
        ],
        middle: [{ kind: "field", field: "project-name" }],
        bottom: [],
      },
      rowHeight: "fit",
    } as const;

    for (const field of ["project-icon", "project-name"] as const) {
      for (const line of ["top", "middle", "bottom"] as const) {
        const candidate = {
          ...settings,
          sidebarRowLayouts: {
            projects: {
              lines: {
                top:
                  line === "top"
                    ? [
                        { kind: "field", field: "title", display: "one-line" },
                        { kind: "field", field },
                      ]
                    : [{ kind: "field", field: "title", display: "one-line" }],
                middle: line === "middle" ? [{ kind: "field", field }] : [],
                bottom: line === "bottom" ? [{ kind: "field", field }] : [],
              },
              rowHeight: "fit",
            },
            activity,
          },
        };
        expect(() => decodeShellSettings(candidate)).toThrow();
        expect(() =>
          decodeShellSettingsReplacement({ expectedVersion: 1, settings: candidate }),
        ).toThrow();
        expect(() =>
          decodeShellCommand({
            kind: "replace-settings",
            windowId: ids.window,
            expectedVersion: 1,
            settings: candidate,
          }),
        ).toThrow();
      }
    }
  });
});
