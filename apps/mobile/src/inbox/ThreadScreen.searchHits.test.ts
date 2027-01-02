// @vitest-environment jsdom
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  act,
  createElement,
  forwardRef,
  Fragment,
  useImperativeHandle,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { AccessibilityInfo } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import {
  createReadingPositions,
  readingKey,
  type ReadingPositions,
} from "./thread/readingPositions";
import { ThreadScreen, type ThreadInspectorHost } from "./ThreadScreen";
import { ThreadSheetProvider } from "./thread/ThreadSheetProvider";
import { STAGE_BAR_HEIGHT } from "../navigation/columns";
import type { StageBarControls } from "../navigation/StageHeaderBar";
import { CATCH_UP_HEIGHT } from "./thread/ThreadCatchUp";
import type { TranscriptListProps, TranscriptListRef } from "./thread/transcriptListShape";

vi.mock("expo-clipboard", () => ({ setStringAsync: async () => true }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("expo-linear-gradient", () => ({
  LinearGradient: () => createElement("i", { "data-testid": "mock-fade" }),
}));
vi.mock("../ui/useReduceMotion", () => ({ useReduceMotion: () => harness.reduceMotion }));
vi.mock("../appearance/AppearanceContext", () => ({
  useOptionalAppearance: () => ({ preferences: { picture: harness.picture } }),
}));

const harness = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    scrollToEndCalls: 0,
    subagentsUnanswered: undefined as "reading" | "failed" | undefined,
    restored: [] as Array<{ key: string; viewOffset?: number }>,
    anchor: undefined as { key: string; offset: number } | undefined,
    changes: false,
    checkoutKind: "existing-worktree",
    headerActions: [] as ReadonlyArray<string | undefined>,
    startFind: undefined as (() => void) | undefined,
    searchable: false,
    hideOldest: false,
    loadEarlier: vi.fn(),
    openPull: vi.fn(),
    projectNameOf: undefined as undefined | ((projectId: string) => string | undefined),
    health: "ready",
    pairing: 0,
    readingPositions: undefined as ReadingPositions | undefined,
    openModel: undefined as (() => void) | undefined,
    unavailable: undefined as string | undefined,
    jumpToLatest: vi.fn(),
    checking: false,
    restricted: false,
    modelsLoaded: true,
    rows: [] as ReadonlyArray<MobileInboxRow>,
    hitOffset: 0,
    list: { paddingTop: undefined as unknown, indicatorTop: undefined as number | undefined },
    headerSubtitle: undefined as string | undefined,
    picture: "plain",
    finishedInPlace: false,
    scrollToIndexCalls: [] as Array<number>,
    scrollAnimated: undefined as boolean | undefined,
    onToggleInspector: undefined as undefined | (() => void),
    onOpenBrowserView: undefined as undefined | (() => void),
    latestComposerValue: "",
    composerOpen: undefined as boolean | undefined,
    composerHint: undefined as string | undefined,
    onComposerKeyboard: undefined as undefined | ((open: boolean) => void),
    latestComposerOnChange: undefined as undefined | ((value: string) => void),
    latestComposerOnChooseFileMention: undefined as undefined | ((path: string) => void),
    latestComposerOnSubmit: undefined as undefined | (() => void),
    sentWorkMentions: [] as Array<ReadonlyArray<string> | undefined>,
    sentCodeMentions: [] as Array<ReadonlyArray<string> | undefined>,
    running: false,
    /** Holds a file on its way to the computer. */
    setUploading: undefined as undefined | ((uploading: boolean) => void),
    toolsChanged: false,
    codeHeld: false,
    /** Whether the computer has answered with its thread list on this connection. */
    listRead: true,
    reduceMotion: true,
    pendingAttachments: [{ id: "att-1", displayName: "spec.pdf" }],
    threadChangedCount: 0,
    fromMemory: false,
    codeHasLater: false,
    shownSurface: "chat" as string,
  };
});

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...actual,
    useWindowDimensions: () => ({ width: 1180, height: 820, scale: 2, fontScale: 1 }),
  };
});

vi.mock("@legendapp/list/react-native", () => ({
  LegendList: forwardRef(function MockLegendList(
    props: {
      readonly data: ReadonlyArray<{ readonly key: string; readonly node: ReactNode }>;
      readonly ListHeaderComponent?: ReactNode;
      readonly ListFooterComponent?: ReactNode;
      readonly onScroll?: () => void;
    },
    ref,
  ) {
    useImperativeHandle(ref, () => ({
      getState: () => ({ isWithinMaintainScrollAtEndThreshold: false }),
      anchorVisibleContent: () => harness.anchor,
      scrollToKey: (target: { key: string; viewOffset?: number }) => harness.restored.push(target),
      scrollToEnd: () => {
        harness.scrollToEndCalls += 1;
      },
      scrollToIndex: (opts: {
        readonly index: number;
        readonly viewOffset?: number;
        readonly animated?: boolean;
      }) => {
        harness.scrollAnimated = opts.animated;
        harness.hitOffset = opts.viewOffset ?? 0;
        harness.scrollToIndexCalls.push(opts.index);
      },
    }));
    harness.shownSurface = "chat";
    return createElement(
      "div",
      { "data-testid": "mock-legend-list", onScroll: props.onScroll },
      props.ListHeaderComponent,
      props.ListFooterComponent,
    );
  }),
}));

// The real list, and the room the screen asks it to keep at its head.
vi.mock("./thread/TranscriptList", async () => {
  const actual =
    await vi.importActual<typeof import("./thread/TranscriptList")>("./thread/TranscriptList");
  const { StyleSheet } = await import("react-native");
  return {
    TranscriptList: forwardRef<TranscriptListRef, TranscriptListProps>(
      function MeasuredTranscriptList(props, ref) {
        harness.list = {
          paddingTop: StyleSheet.flatten(props.contentContainerStyle)?.paddingTop,
          indicatorTop: props.scrollIndicatorInsets?.top,
        };
        return createElement(actual.TranscriptList, { ...props, ref });
      },
    ),
  };
});

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock("../navigation/ScreenHeader", () => ({
  ScreenHeader: (props: {
    readonly subtitle?: string;
    readonly actions?: ReadonlyArray<{ readonly testID?: string; readonly onPress: () => void }>;
  }) => {
    harness.headerSubtitle = props.subtitle;
    harness.headerActions = props.actions?.map((action) => action.testID) ?? [];
    harness.startFind = props.actions?.find(
      (action) => action.testID === "mobile-thread-find",
    )?.onPress;
    harness.onToggleInspector = props.actions?.find(
      (action) => action.testID === "mobile-thread-inspector-toggle",
    )?.onPress;
    return null;
  },
}));

const stableFixtures = vi.hoisted(() => ({
  transport: { hostId: "h1", authenticatedFetch: vi.fn() },
  standing: { accessLevel: "full" as const, actsAsHostPerson: true },
  checkoutThread: {
    id: "10000000-0000-4000-8000-000000000003",
    projectId: "proj-1",
    checkoutId: "chk-1",
    version: 1,
    providerInstanceId: "p",
    modelId: "m",
    executionPolicy: "approval-gated",
  },
}));

vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({
    environment: { kind: "live", offlineDemo: false },
    transportForHost: () => stableFixtures.transport,
    hosts: [
      {
        hostId: "h1",
        label: "Mac",
        origin: "https://mac.local",
        hostKeyFingerprint: "fp",
        keyId: String(harness.pairing),
      },
    ],
    health: [{ hostId: "h1", kind: harness.health }],
    hub: { supervisorForOrigin: () => undefined },
    fullAccessWarnings: { acknowledged: async () => true, acknowledge: async () => undefined },
  }),
}));

vi.mock("./MobileThreadsContext", async () => {
  const { createThreadDrafts } = await import("./threadDrafts");
  const drafts = createThreadDrafts();
  return {
    useMobileThreads: () => ({
      rows: harness.rows,
      currentLists: new Map(harness.listRead ? [[stableFixtures.transport, Date.now()]] : []),
      drafts,
      readingPositions: harness.readingPositions,
      lastStanding: () => ({ accessLevel: "full", actsAsHostPerson: true }),
      noteStanding: () => undefined,
      projectName: () => "Octant",
      projectFor: (hostId: string, projectId: string) => ({ name: `${projectId} on ${hostId}` }),
    }),
  };
});

vi.mock("../outbox/OutboxContext", () => ({
  useOutbox: () => ({
    waitingFor: () => [],
    unsaved: false,
    keep: () => undefined,
    remove: () => undefined,
    tryAgain: () => undefined,
  }),
}));

vi.mock("../share/ShareContext", () => ({
  useMobileShare: () => ({
    handoffVersion: 0,
    takeThreadHandoff: () => undefined,
    completeStagedShare: () => undefined,
    releaseStagedShare: () => undefined,
  }),
}));

vi.mock("../session/usePlacementHostModels", () => ({
  usePlacementHostModels: () => ({
    loaded: harness.modelsLoaded,
    options: harness.modelsLoaded
      ? [
          { id: "p::m", label: "Balanced", providerLabel: "Home", providerInstanceId: "p" },
          { id: "q::f", label: "Fast", providerLabel: "Studio", providerInstanceId: "q" },
        ]
      : [],
    providerDirectory: [],
  }),
}));

vi.mock("./useRemoteSessionStanding", () => ({
  useRemoteSessionStanding: () =>
    harness.checking || harness.restricted
      ? { checking: harness.checking, actsAsHostPerson: false, accessLevel: "read-only" }
      : stableFixtures.standing,
}));

vi.mock("../voice/useVoiceDictation", () => ({
  useVoiceDictation: () => undefined,
}));

vi.mock("./thread/useThreadReplyDetail", () => ({
  useThreadReplyDetail: () => ({
    level: "low",
    own: undefined,
    defaultLevel: undefined,
    choose: async () => false,
  }),
}));

// The hook keeps its lists between renders, and the inspector follows them.
vi.mock("../agents/useThreadSubagents", () => {
  const read = {
    subagents: [],
    liveTasks: [],
    refused: false,
    truncated: false,
    refresh: () => undefined,
  };
  return { useThreadSubagents: () => ({ ...read, unanswered: harness.subagentsUnanswered }) };
});

vi.mock("./thread/useTurnControl", () => ({
  useTurnControl: (input: { readonly setPrompt: (next: string) => void }) => ({
    queue: harness.running ? { items: [], paused: false } : undefined,
    pending: false,
    stop: undefined,
    queueMessage: async () => input.setPrompt(""),
    editQueued: () => undefined,
    removeQueued: async () => undefined,
    sendQueuedNow: async () => undefined,
  }),
}));

vi.mock("./thread/useThreadTurnActions", () => ({
  useThreadTurnActions: () => ({
    actionsFor: () => [],
    notice: undefined,
    sheet: { visible: false, onClose: () => undefined, onConfirm: () => undefined },
  }),
}));

vi.mock("./thread/useFolderlessThread", () => ({
  useFolderlessThread: () => ({
    view: {
      thread: {
        id: "10000000-0000-4000-8000-000000000001",
        version: 1,
        providerInstanceId: "p",
        modelId: "m",
      },
      turns: [
        {
          id: "turn-1",
          userMessageRef: { contentId: "m1" },
          createdAt: "2026-11-27T10:00:00Z",
          attempts: [],
        },
        {
          id: "turn-2",
          userMessageRef: { contentId: "m2" },
          createdAt: "2026-11-27T10:01:00Z",
          attempts: [],
        },
      ],
      attachments: [],
      citations: [],
      workItems: [],
      messages: [
        { contentId: "m1", role: "user", body: "first" },
        { contentId: "m2", role: "user", body: "second" },
      ],
      lastSequence: 2,
    },
    activeAttempt: undefined,
    retryableAttempt: undefined,
    pendingAttachments: harness.pendingAttachments,
    attach: async () => undefined,
    pasteImage: async () => undefined,
    receiveStagedAttachments: () => undefined,
    attachmentsSent: () => undefined,
    refresh: async () => undefined,
    send: async () => undefined,
    stop: async () => undefined,
    retry: async () => undefined,
    modelOptionId: undefined,
    setModelOptionId: () => undefined,
    modelOptionValues: {},
    setModelOptionValue: () => undefined,
    choiceWaits: false,
    reconnecting: false,
    completeWorkItem: () => undefined,
    cancelWorkItem: () => undefined,
    completeFollowUp: () => undefined,
  }),
}));

vi.mock("./thread/useFolderThread", () => ({
  useFolderThread: (input: {
    readonly fileMentionPaths?: ReadonlyArray<string>;
    readonly setPrompt: (next: string) => void;
    readonly ui: { readonly setUploading?: (uploading: boolean) => void };
  }) => ({
    toolsChanged: harness.toolsChanged,
    thread: {
      id: "10000000-0000-4000-8000-000000000002",
      projectId: "proj-1",
      version: 1,
      providerInstanceId: "p",
      modelId: "m",
    },
    turns: [
      {
        turnId: "work-1",
        prompt: "one",
        status: "completed",
        acceptedAt: "2026-11-27T10:00:00Z",
        toolSteps: [],
      },
      {
        turnId: "work-2",
        prompt: "two",
        status: "completed",
        acceptedAt: "2026-11-27T10:01:00Z",
        toolSteps: [],
      },
    ],
    live: harness.running,
    refresh: async () => {
      harness.setUploading = input.ui.setUploading;
    },
    sendFollowUp: async () => {
      harness.sentWorkMentions.push(input.fileMentionPaths);
      input.setPrompt("");
    },
    pendingAttachments: harness.pendingAttachments,
    attach: async () => undefined,
    pasteImage: async () => undefined,
    receiveStagedAttachments: () => undefined,
    attachmentsSent: () => undefined,
  }),
}));

vi.mock("./thread/useCheckoutThread", () => ({
  useCheckoutThread: (input: { readonly fileMentionPaths?: ReadonlyArray<string> }) => ({
    fromMemory: harness.fromMemory,
    policy: "full-access",
    thread: stableFixtures.checkoutThread,
    checkoutKind: harness.checkoutKind,
    earlier: harness.loadEarlier.mock.calls.length > 0 && harness.hideOldest ? "loading" : "idle",
    loadEarlier: harness.loadEarlier,
    conversation: {
      hasEarlier: harness.hideOldest,
      hasLater: harness.codeHasLater,
      turns: [
        {
          operationId: "op-1",
          prompt: "one",
          reply: "",
          status: "completed",
          startedAt: "2026-11-27T10:00:00Z",
          updatedAt: "2026-11-27T10:00:05Z",
          routines: [],
          toolCalls: [],
        },
        {
          operationId: "op-2",
          prompt: "two",
          reply: "",
          status: "completed",
          startedAt: "2026-11-27T10:01:00Z",
          updatedAt: "2026-11-27T10:01:05Z",
          routines: [],
          toolCalls: [],
        },
      ],
    },
    turns: [],
    live: harness.codeHeld,
    runningTurn: harness.codeHeld ? { operationId: "op-2", status: "waiting" } : undefined,
    rereads: false,
    looksForNewTurn: false,
    noticeTurnStartedElsewhere: async () => undefined,
    refresh: async () => undefined,
    jumpToLatest: harness.jumpToLatest,
    sendFollowUp: async () => {
      harness.sentCodeMentions.push(input.fileMentionPaths);
    },
    threadModel: undefined,
    pendingAttachments: harness.pendingAttachments,
    attach: async () => undefined,
    pasteImage: async () => undefined,
    receiveStagedAttachments: () => undefined,
    attachmentsSent: () => undefined,
  }),
}));

vi.mock("./thread/ThreadTranscript", () => ({
  useThreadTranscriptRows: (input: { readonly focus?: { readonly turnId: string } }) =>
    [
      {
        key: "r0",
        findText: harness.searchable ? ["Check the older version"] : undefined,
        mark: { status: "completed" },
        focused:
          input.focus?.turnId === "turn-1" ||
          input.focus?.turnId === "work-1" ||
          input.focus?.turnId === "op-1",
        node: null,
      },
      {
        key: "r1",
        findText: harness.searchable ? ["Check the current version"] : undefined,
        mark: { status: "completed", ...(harness.finishedInPlace ? { files: 1 } : {}) },
        focused:
          input.focus?.turnId === "turn-2" ||
          input.focus?.turnId === "work-2" ||
          input.focus?.turnId === "op-2",
        node: null,
      },
      ...(harness.changes
        ? [
            { key: "r2", mark: { status: "failed" }, focused: false, node: null },
            { key: "r3", mark: { status: "completed", files: 2 }, focused: false, node: null },
          ]
        : []),
    ].slice(harness.hideOldest ? 1 : 0),
}));

vi.mock("../ui/FloatingComposer", () => ({
  FloatingComposer: (props: {
    readonly onPressModel?: () => void;
    readonly modelUnavailable?: string;
    readonly value?: string;
    readonly onKeyboardChange?: (open: boolean) => void;
    readonly onChangeText?: (value: string) => void;
    readonly onChooseFileMention?: (path: string) => void;
    readonly onSubmit?: () => void;
    readonly editable?: boolean;
    readonly footerHint?: string;
  }) => {
    harness.composerOpen = props.editable;
    harness.composerHint = props.footerHint;
    harness.onComposerKeyboard = props.onKeyboardChange;
    harness.openModel = props.onPressModel;
    harness.unavailable = props.modelUnavailable;
    harness.latestComposerValue = props.value ?? "";
    harness.latestComposerOnChange = props.onChangeText;
    harness.latestComposerOnChooseFileMention = props.onChooseFileMention;
    harness.latestComposerOnSubmit = props.onSubmit;
    return null;
  },
}));

vi.mock("../panes/ThreadPanesSheet", () => ({
  ThreadPanesContent: (props: { readonly onOpenView: (view: "browser") => void }) => {
    harness.onOpenBrowserView = () => props.onOpenView("browser");
    return null;
  },
  ThreadPanesSheet: (props: { readonly onOpenView: (view: "browser") => void }) => {
    harness.onOpenBrowserView = () => props.onOpenView("browser");
    return null;
  },
}));

vi.mock("../surfaces/BrowserSurfacePanel", () => ({
  BrowserSurfacePanel: () => {
    harness.shownSurface = "browser";
    return createElement("div", { "data-testid": "mock-browser-surface" });
  },
}));
vi.mock("../surfaces/BrowserApprovalCard", () => ({ BrowserApprovalCard: () => null }));
vi.mock("../surfaces/ExtensionToolApprovalCard", () => ({ ExtensionToolApprovalCard: () => null }));
vi.mock("../surfaces/ThreadSecretCard", () => ({ ThreadSecretCards: () => null }));
vi.mock("../surfaces/CredentialRequestCards", () => ({
  CredentialRequestCards: () => null,
  CommandCredentialCards: () => null,
}));
vi.mock("../surfaces/AgentProposalCards", () => ({
  MemoryProposalCard: () => null,
  RoutineProposalCard: () => null,
}));
vi.mock("../surfaces/NativeHarnessSessionPanel", () => ({ NativeHarnessSessionPanel: () => null }));
vi.mock("../surfaces/ServiceOfferCard", () => ({ ServiceOfferCard: () => null }));
vi.mock("../surfaces/WorkRequestCards", () => ({ WorkRequestCards: () => null }));
vi.mock("../surfaces/CodeApprovalCards", () => ({ CodeApprovalCards: () => null }));
vi.mock("../security/expoBiometricAuthenticator", () => ({
  createExpoBiometricAuthenticator: () => ({
    hasDeviceCredential: async () => true,
    authenticate: async () => "confirmed",
  }),
}));
vi.mock("../surfaces/InlineThreadPlan", () => ({
  InlineThreadPlan: () => null,
  useMobileThreadPlan: () => ({
    plan: null,
    setOverride: () => undefined,
    reload: async () => undefined,
  }),
}));
vi.mock("../surfaces/ThreadMoveRequestCards", () => ({ ThreadMoveRequestCards: () => null }));
vi.mock("../surfaces/AndroidEmulatorSurfacePanel", () => ({
  AndroidEmulatorSurfacePanel: () => null,
}));
vi.mock("../surfaces/PendingQuestionCards", () => ({ PendingQuestionCards: () => null }));
vi.mock("../review/CoordinatorProposalsPanel", () => ({
  CoordinatorProposalsPanel: (props: { readonly projectNameOf?: typeof harness.projectNameOf }) => {
    harness.projectNameOf = props.projectNameOf;
    return null;
  },
}));
vi.mock("../review/PullRequestReviewPanel", () => ({ PullRequestReviewPanel: () => null }));
vi.mock("../review/ThreadRoutinesPanel", () => ({ ThreadRoutinesPanel: () => null }));
vi.mock("../surfaces/CanvasHtmlImportSheet", () => ({ CanvasHtmlImportSheet: () => null }));
vi.mock("../canvas/CanvasLibrarySheet", () => ({
  CanvasLibrarySheet: (props: {
    readonly opening?: { readonly canvasId: string };
    readonly visible: boolean;
    readonly onClose: () => void;
  }) =>
    props.visible
      ? createElement(
          "button",
          { "data-testid": "opened-artifact", onClick: props.onClose },
          props.opening?.canvasId,
        )
      : null,
}));
vi.mock("../surfaces/ProjectToolSheets", () => ({
  ProjectPageSheet: () => null,
  ProjectTerminalSheet: () => null,
}));
vi.mock("../surfaces/ThreadVideoClips", () => ({ ThreadVideoClips: () => null }));
vi.mock("../surfaces/ThreadImageArtifacts", () => ({ ThreadImageArtifacts: () => null }));
vi.mock("../agents/SubagentsSheet", () => ({
  SubagentsPill: () => null,
  SubagentsSheet: () => null,
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  GlassSurface: (props: { readonly children?: ReactNode }) => props.children ?? null,
}));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: {
    readonly children: ReactNode;
    readonly title: string;
    readonly visible: boolean;
    readonly onClose: () => void;
  }) =>
    props.visible && props.title === "Model"
      ? createElement(
          "div",
          null,
          createElement("button", { id: "close-model", onClick: props.onClose }),
          props.children,
        )
      : null,
}));
vi.mock("../ui/RewindSheet", () => ({ RewindSheet: () => null }));
vi.mock("../ui/AttachSourceSheet", () => ({ AttachSourceSheet: () => null }));
vi.mock("../ui/KeyboardRoom", () => ({
  useKeyboardHeight: () => 0,
  KeyboardRoom: (props: { readonly children: ReactNode }) =>
    createElement("div", null, props.children),
}));

const ROWS: Readonly<Record<ThreadRoute, MobileInboxRow>> = {
  chat: {
    hostId: "h1",
    mode: "chat",
    threadId: "10000000-0000-4000-8000-000000000001",
    title: "Text example",
    status: "active",
    freshness: "",
  },
  work: {
    hostId: "h1",
    mode: "work",
    threadId: "10000000-0000-4000-8000-000000000002",
    title: "Folder example",
    status: "active",
    freshness: "",
  },
  code: {
    hostId: "h1",
    mode: "code",
    threadId: "10000000-0000-4000-8000-000000000003",
    title: "Checkout example",
    status: "active",
    freshness: "",
  },
};

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  harness.rows = [];
  harness.subagentsUnanswered = undefined;
  harness.restored = [];
  harness.pairing += 1;
  harness.readingPositions = createReadingPositions();
  harness.health = "ready";
  harness.modelsLoaded = true;
  harness.checking = false;
  harness.restricted = false;
  harness.jumpToLatest.mockClear();
  harness.changes = false;
  harness.finishedInPlace = false;
  harness.headerSubtitle = undefined;
  harness.picture = "plain";
  harness.checkoutKind = "existing-worktree";
  harness.headerActions = [];
  harness.startFind = undefined;
  harness.searchable = false;
  harness.hideOldest = false;
  harness.openPull.mockClear();
  harness.loadEarlier.mockClear();
  harness.anchor = undefined;
  harness.hitOffset = 0;
  harness.scrollToEndCalls = 0;
  harness.scrollToIndexCalls = [];
  harness.onToggleInspector = undefined;
  harness.onOpenBrowserView = undefined;
  harness.latestComposerValue = "";
  harness.latestComposerOnChange = undefined;
  harness.latestComposerOnChooseFileMention = undefined;
  harness.latestComposerOnSubmit = undefined;
  harness.sentWorkMentions = [];
  harness.sentCodeMentions = [];
  harness.running = false;
  harness.toolsChanged = false;
  harness.codeHeld = false;
  harness.listRead = true;
  harness.setUploading = undefined;
  harness.reduceMotion = true;
  stableFixtures.checkoutThread.executionPolicy = "approval-gated";
  harness.scrollAnimated = undefined;
  harness.fromMemory = false;
  harness.codeHasLater = false;
  harness.shownSurface = "chat";
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
});

it("keeps the Chat search and account across a fold only while the same live sheet remains open", async () => {
  const render = (wide: boolean, row = ROWS.chat) =>
    act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(ThreadSheetProvider, {
            wide,
            children: createElement(ThreadScreen, {
              key: `${wide ? "pad" : "phone"}:${row.threadId}`,
              selected: row,
              onOpenThread: () => undefined,
            }),
          }),
        }),
      );
    });
  const search = () =>
    container.querySelector<HTMLInputElement>('[data-testid="mobile-model-search"]');
  const type = async (text: string) => {
    const input = search();
    if (!input) throw new Error("Missing model search");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  await render(false);
  act(() => harness.openModel?.());
  await act(async () =>
    container.querySelector<HTMLElement>('[data-testid="mobile-model-provider-q"]')?.click(),
  );
  await type("Fast");
  harness.modelsLoaded = false;
  // The workbench can briefly mount its last stage before it takes the phone's thread.
  await render(true, ROWS.work);
  expect(search()).toBeNull();
  harness.checking = true;
  await render(true);
  harness.checking = false;
  await render(true);
  harness.modelsLoaded = true;
  await render(true);
  expect(search()?.value).toBe("Fast");
  await type("");
  expect(container.textContent).toContain("Fast");
  expect(container.textContent).not.toContain("Balanced");
  await render(false);
  expect(search()).not.toBeNull();
  await type("old search");
  act(() => container.querySelector<HTMLElement>("#close-model")?.click());
  await render(true);
  expect(search()).toBeNull();
  act(() => harness.openModel?.());
  expect(search()?.value).toBe("");
  await render(true, ROWS.work);
  await render(true);
  expect(search()).toBeNull();
  act(() => harness.openModel?.());
  harness.restricted = true;
  await render(false);
  harness.restricted = false;
  await render(true);
  expect(search()).toBeNull();
  act(() => harness.openModel?.());
  harness.pairing += 1;
  await render(false);
  expect(search()).toBeNull();
  act(() => harness.openModel?.());
  harness.health = "stale";
  await render(false);
  harness.health = "ready";
  await render(true);
  expect(search()).toBeNull();
});

it("names the Project of a proposed worker as the thread's own computer does", async () => {
  await renderThread({ mode: "code" });
  expect(harness.projectNameOf?.("proj-2")).toBe("proj-2 on h1");
});

it("explains earlier Code pages and keeps one explicit way to jump to the latest turn", async () => {
  harness.codeHasLater = true;
  await renderThread({ mode: "code" });
  expect(harness.unavailable).toContain("earlier page");
  const actions = container.querySelectorAll<HTMLElement>(
    '[data-testid="mobile-thread-resume-action"]',
  );
  expect(actions).toHaveLength(1);
  expect(actions[0]?.textContent).toBe("Jump to latest");
  expect(harness.jumpToLatest).not.toHaveBeenCalled();
  act(() => actions[0]?.click());
  expect(harness.jumpToLatest).toHaveBeenCalledOnce();
  harness.codeHasLater = false;
  harness.rows = [{ ...ROWS.code, live: "working" }];
  await renderThread({ mode: "code" });
  expect(harness.unavailable).toContain("turn to finish");
});

async function renderThread(props: {
  readonly mode: ThreadRoute;
  readonly stageBar?: StageBarControls;
  readonly onOpenThread?: (row: MobileInboxRow) => void;
  readonly focusTurnId?: string;
  readonly focusVisualId?: string;
  readonly focusNonce?: number;
}) {
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(ThreadScreen, {
          selected: ROWS[props.mode],
          onOpenThread: props.onOpenThread ?? (() => undefined),
          onOpenPullRequest: harness.openPull,
          stageBar: props.stageBar,
          focusTurnId: props.focusTurnId,
          focusVisualId: props.focusVisualId,
          focusNonce: props.focusNonce,
        }),
      }),
    );
  });
}

it.each(["plain-folder", "remote-root", "existing-worktree", "managed-worktree"])(
  "keeps Files and offers Changes only on a verified checkout (%s)",
  async (kind) => {
    harness.checkoutKind = kind;
    await renderThread({ mode: "code" });
    expect(harness.headerActions).toContain("mobile-thread-files-open");
    expect(harness.headerActions.includes("mobile-thread-changes-open")).toBe(
      kind === "existing-worktree" || kind === "managed-worktree",
    );
  },
);

it.each(["chat", "work", "code"] as const)(
  "offers moving and sharing the selected %s thread, and only reads one that moved",
  async (mode) => {
    const send = stableFixtures.transport.authenticatedFetch;
    let result: object = { status: "available", computers: [] };
    send.mockImplementation(async (request: { readonly path: string }) =>
      request.path === "/api/thread-move-requests/transfer"
        ? Response.json(result)
        : new Response("", { status: 404 }),
    );
    try {
      await renderThread({ mode });
      expect(harness.headerActions).toEqual(
        expect.arrayContaining([
          "mobile-move-open",
          "mobile-share-as-link-open",
          "mobile-share-visitor-open",
        ]),
      );
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          body: JSON.stringify({ kind: "inspect", threadId: ROWS[mode].threadId }),
        }),
      );
      expect(control("mobile-thread-move")).toBeNull();
      await act(async () => root.render(null));
      result = {
        status: "complete",
        name: "Devbox",
        destination: "88888888-8888-4888-8888-888888888888",
        destinationThreadId: "99999999-9999-4999-8999-999999999999",
      };
      await renderThread({ mode });
      expect(control("mobile-thread-move")?.textContent).toContain("Moved to Devbox");
      expect(control("mobile-thread-move")?.textContent).toContain("This copy is read-only.");
      // Held by the move, not by a computer that has yet to answer.
      expect(harness.composerOpen).toBe(false);
      expect(harness.composerHint).toBe("Continue this thread on Devbox.");
      expect(container.textContent).not.toContain("Reconnecting");
    } finally {
      send.mockReset();
    }
  },
);

it("offers neither moving nor sharing to a phone the computer's person did not pair", async () => {
  harness.restricted = true;
  await renderThread({ mode: "code" });
  expect(harness.headerActions).toContain("mobile-thread-details-open");
  expect(harness.headerActions).not.toContain("mobile-move-open");
  expect(harness.headerActions).not.toContain("mobile-share-visitor-open");
});

const control = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);

it("opens a visual without its original turn directly in Artifacts once per search", async () => {
  const search = { mode: "code", focusVisualId: "saved-chart", focusNonce: 1 } as const;
  await renderThread(search);
  expect(control("opened-artifact")?.textContent).toBe("saved-chart");
  act(() => control("opened-artifact")?.click());
  await renderThread(search);
  expect(control("opened-artifact")).toBeNull();
  await renderThread({ ...search, focusNonce: 2, focusTurnId: "op-2" });
  expect(control("opened-artifact")).toBeNull();
  await renderThread({ ...search, focusNonce: 3 });
  expect(control("opened-artifact")?.textContent).toBe("saved-chart");
});

it("restores the earlier row and opens the first unread and changed-file turns directly", async () => {
  await renderThread({ mode: "work" });
  expect(control("mobile-thread-catch-up")).toBeNull();
  harness.anchor = { key: "r0", offset: 23 };
  await act(async () => control("mock-legend-list")?.dispatchEvent(new Event("scroll")));
  await act(async () => root.render(null));
  harness.changes = true;
  await renderThread({ mode: "work" });
  expect(harness.restored).toMatchObject([{ key: "r0", viewOffset: -23 }]);
  expect(control("mobile-thread-catch-up")?.textContent).toContain("2 files changed");
  await act(async () => control("mobile-thread-first-unread")?.click());
  await act(async () => control("mobile-thread-catch-up-files")?.click());
  expect(harness.scrollToIndexCalls).toEqual([2, 3]);
  await act(async () => control("mobile-thread-jump-to-latest")?.click());
  expect(harness.scrollToEndCalls).toBe(1);
  expect(control("mobile-thread-catch-up")).toBeNull();
});

it("keeps the old end as a boundary and defers to an explicit search or notification", async () => {
  await renderThread({ mode: "code" });
  await act(async () => root.render(null));
  harness.changes = true;
  await renderThread({ mode: "code", focusTurnId: "op-1" });
  expect(harness.restored).toEqual([]);
  expect(control("mobile-thread-catch-up")).toBeNull();
  await act(async () => root.render(null));
  await renderThread({ mode: "code" });
  expect(harness.restored).toMatchObject([{ key: "r1", viewPosition: 1 }]);
  expect(control("mobile-thread-first-unread")).not.toBeNull();
  await act(async () => {
    const { threadEntryFocus } = await import("../notifications/threadEntryFocus");
    threadEntryFocus.note(ROWS.code, "composer");
  });
  expect(control("mobile-thread-catch-up")).toBeNull();
});

it("drops current question and check shortcuts when the computer goes stale", async () => {
  await renderThread({ mode: "code" });
  await act(async () => root.render(null));
  harness.rows = [
    {
      ...ROWS.code,
      waitingAsk: { question: true, label: "Question" },
      pullRequests: {
        number: 8,
        count: 1,
        state: "open",
        checks: "failing",
        projectId: "proj-1",
        repositoryOwner: "studio",
        repositoryName: "notes",
      },
    },
  ];
  await renderThread({ mode: "code" });
  expect(control("mobile-thread-catch-up")?.textContent).toContain("Question waiting");
  expect(control("mobile-thread-catch-up")?.textContent).toContain("Checks failing");
  await act(async () => control("mobile-thread-catch-up-checks")?.click());
  expect(harness.openPull).toHaveBeenCalledWith({
    hostId: "h1",
    target: { projectId: "proj-1", repositoryOwner: "studio", repositoryName: "notes", number: 8 },
  });
  harness.health = "stale";
  await renderThread({ mode: "code" });
  expect(control("mobile-thread-catch-up")).toBeNull();
});

it.each([true, false])(
  "handles a late reading position while respecting explicit focus (%s)",
  async (focused) => {
    const host = { hostId: "h1", hostKeyFingerprint: "fp", keyId: String(harness.pairing) };
    const thread = readingKey(host, ROWS.code);
    const positions = createReadingPositions(50, {
      load: async () =>
        JSON.stringify([{ thread, position: { rowKey: "r0", offset: 21, oldest: "r0" } }]),
      keep: async () => undefined,
    });
    harness.readingPositions = positions;
    harness.hideOldest = true;
    await renderThread({ mode: "code" });
    if (focused) await renderThread({ mode: "code", focusTurnId: "op-2" });
    await act(async () => {
      positions.setPairings([host]);
      await positions.restoring();
    });
    if (focused) {
      expect(harness.loadEarlier).not.toHaveBeenCalled();
      expect(harness.scrollToIndexCalls).toEqual([0]);
      expect(harness.restored).toEqual([]);
    } else {
      expect(harness.loadEarlier).toHaveBeenCalledOnce();
      harness.hideOldest = false;
      await renderThread({ mode: "code" });
      expect(harness.restored).toMatchObject([{ key: "r0", viewOffset: -21 }]);
    }
  },
);

it("searches the previous page on request and closes at the same line with the draft intact", async () => {
  harness.searchable = true;
  harness.hideOldest = true;
  await renderThread({ mode: "code" });
  await act(async () => harness.latestComposerOnChange?.("Check the unsent note"));
  harness.anchor = { key: "r1", offset: 21 };
  await act(async () => harness.startFind?.());
  const input = control("mobile-find-thread-input");
  expect(input).toBeInstanceOf(HTMLInputElement);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "version",
    );
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(harness.loadEarlier).not.toHaveBeenCalled();
  expect(container.textContent).toContain("1 of 1");
  await act(async () => control("mobile-find-thread-earlier")?.click());
  expect(harness.loadEarlier).toHaveBeenCalledOnce();
  harness.hideOldest = false;
  await renderThread({ mode: "code" });
  expect(container.textContent).toContain("1 of 2");
  expect(harness.restored.at(-1)?.key).toBe("r0");
  await act(async () => control("mobile-find-thread-next")?.click());
  expect(harness.restored.at(-1)?.key).toBe("r1");
  await act(async () => control("mobile-find-thread-previous")?.click());
  expect(harness.restored.at(-1)?.key).toBe("r0");
  await act(async () => control("mobile-find-thread-close")?.click());
  expect(control("mobile-find-thread-input")).toBeNull();
  expect(harness.restored.at(-1)).toMatchObject({ key: "r1", viewOffset: -21 });
  expect(harness.latestComposerValue).toBe("Check the unsent note");
});

it("restores a row loaded above the original window without treating that page as new", async () => {
  harness.hideOldest = true;
  await renderThread({ mode: "code" });
  harness.anchor = { key: "r1", offset: 12 };
  await act(async () => control("mock-legend-list")?.dispatchEvent(new Event("scroll")));
  harness.hideOldest = false;
  await renderThread({ mode: "code" });
  harness.anchor = { key: "r0", offset: 42 };
  await act(async () => control("mock-legend-list")?.dispatchEvent(new Event("scroll")));
  await act(async () => root.render(null));
  harness.hideOldest = true;
  await renderThread({ mode: "code" });
  expect(harness.loadEarlier).toHaveBeenCalledOnce();
  harness.hideOldest = false;
  await renderThread({ mode: "code" });
  expect(harness.restored).toMatchObject([{ key: "r0", viewOffset: -42 }]);
  expect(control("mobile-thread-catch-up")).toBeNull();
});

it("falls back to latest when a rewind removed the old row without inventing unread turns", async () => {
  harness.changes = true;
  await renderThread({ mode: "work" });
  await act(async () => root.render(null));
  harness.changes = false;
  await renderThread({ mode: "work" });
  expect(harness.scrollToEndCalls).toBe(1);
  expect(control("mobile-thread-catch-up")).toBeNull();
});

it("offers a named icon to return to the newest reply while reading earlier turns", async () => {
  await renderThread({ mode: "chat" });
  const jump = () =>
    container.querySelector<HTMLElement>('[data-testid="mobile-thread-jump-to-latest"]');
  expect(jump()).toBeNull();
  await act(async () => {
    container.querySelector('[data-testid="mock-legend-list"]')?.dispatchEvent(new Event("scroll"));
  });
  expect(jump()?.getAttribute("aria-label")).toBe("Jump to latest");
  expect(jump()?.textContent).not.toContain("Jump to latest");
  await act(async () => jump()?.click());
  expect(harness.scrollToEndCalls).toBe(1);
  expect(jump()).toBeNull();
});

it("follows a sent message to the newest turn, and leaves the reader in place for a queued one", async () => {
  const write = (words: string) => act(async () => harness.latestComposerOnChange?.(words));
  const send = () => act(async () => harness.latestComposerOnSubmit?.());
  const scrollUp = () =>
    act(async () => control("mock-legend-list")?.dispatchEvent(new Event("scroll")));
  await renderThread({ mode: "work" });
  await scrollUp();
  await write("Send this now");
  await send();
  expect(harness.latestComposerValue).toBe("");
  expect(harness.scrollToEndCalls).toBe(1);
  expect(control("mobile-thread-jump-to-latest")).toBeNull();

  harness.running = true;
  await renderThread({ mode: "work" });
  await scrollUp();
  await write("Run this after");
  await send();
  expect(harness.latestComposerValue).toBe("");
  expect(harness.scrollToEndCalls).toBe(1);
  expect(control("mobile-thread-jump-to-latest")).not.toBeNull();
});

it("holds Continue with updated tools, as it holds Send, while a file is on its way", async () => {
  harness.toolsChanged = true;
  await renderThread({ mode: "work" });
  const goOn = () => control("mobile-thread-resume-action");
  expect(goOn()?.textContent).toContain("Continue with updated tools");
  await act(async () => harness.setUploading?.(true));
  await act(async () => goOn()?.click());
  expect(harness.sentWorkMentions).toHaveLength(0);
  await act(async () => harness.setUploading?.(false));
  await act(async () => goOn()?.click());
  expect(harness.sentWorkMentions).toHaveLength(1);
});

it("offers Continue with updated tools only between turns", async () => {
  harness.toolsChanged = true;
  harness.running = true;
  await renderThread({ mode: "work" });
  expect(control("mobile-thread-resume-action")).toBeNull();
  harness.running = false;
  await renderThread({ mode: "work" });
  expect(control("mobile-thread-resume-action")?.textContent).toContain(
    "Continue with updated tools",
  );
});

it("says what a held checkout turn waits for only once the thread list says whether that is the person", async () => {
  const said = vi.spyOn(AccessibilityInfo, "announceForAccessibility");
  try {
    const asks: MobileInboxRow = {
      ...ROWS.code,
      waitingAsk: { label: "Run bun test" },
    };
    harness.rows = [ROWS.code];
    await renderThread({ mode: "code" });
    harness.codeHeld = true;
    harness.listRead = false;
    await renderThread({ mode: "code" });
    expect(said).not.toHaveBeenCalled();
    harness.listRead = true;
    harness.rows = [asks];
    await renderThread({ mode: "code" });
    expect(said.mock.calls).toEqual([["Needs you · Run bun test"]]);
    // Read again after a reconnect, the same wait is not said twice.
    harness.listRead = false;
    await renderThread({ mode: "code" });
    harness.listRead = true;
    await renderThread({ mode: "code" });
    expect(said).toHaveBeenCalledOnce();
  } finally {
    said.mockRestore();
  }
});

it.each([true, false])(
  "scrolls to a search hit with motion only while the person has not asked for less (%s)",
  async (reduceMotion) => {
    harness.reduceMotion = reduceMotion;
    await renderThread({ mode: "chat", focusTurnId: "turn-1" });
    expect(harness.scrollToIndexCalls).toEqual([0]);
    expect(harness.scrollAnimated).toBe(!reduceMotion);
  },
);

it.each([true, false])(
  "folds the floating bar while reading and keeps navigation usable (another thread waiting: %s)",
  async (waiting) => {
    const onToggleSidebar = vi.fn();
    const onOpenThread = vi.fn();
    const next = { ...ROWS.work, unread: true };
    if (waiting) harness.rows = [next];
    const topInset = 24;
    await renderThread({
      mode: "chat",
      focusTurnId: "turn-1",
      onOpenThread,
      stageBar: { sidebarOpen: true, topInset, onToggleSidebar, showPageActions: () => undefined },
    });
    expect(harness.hitOffset).toBeGreaterThanOrEqual(topInset + STAGE_BAR_HEIGHT);
    const control = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const heading = () => container.querySelector('[role="heading"]')?.textContent;
    const where = "Octant · Mac";
    const kept = harness.list;
    // Next stands in the title's own row, so it takes nothing from the page.
    expect(kept.indicatorTop).toBe(STAGE_BAR_HEIGHT);
    expect(heading()).toBe(ROWS.chat.title);
    expect(container.textContent).toContain(where);
    await act(async () => harness.onComposerKeyboard?.(true));
    expect(heading()).toBe(ROWS.chat.title);
    expect(container.textContent).not.toContain(where);
    expect(control("mobile-sidebar-toggle")).not.toBeNull();
    await act(async () => harness.onComposerKeyboard?.(false));
    expect(heading()).toBe(ROWS.chat.title);
    await act(async () => {
      control("mock-legend-list")?.dispatchEvent(new Event("scroll"));
    });
    expect(heading()).toBe(ROWS.chat.title);
    expect(container.textContent).not.toContain(where);
    expect(harness.list).toEqual(kept);
    await act(async () => control("mobile-sidebar-toggle")?.click());
    expect(onToggleSidebar).toHaveBeenCalledOnce();
    if (waiting) {
      await act(async () => control("mobile-thread-next")?.click());
      expect(onOpenThread).toHaveBeenCalledWith(next);
    }
    await act(async () => control("mobile-thread-jump-to-latest")?.click());
    expect(heading()).toBe(ROWS.chat.title);
    expect(control("mobile-thread-next") !== null).toBe(waiting);
  },
);

describe("Since last visit on the stage", () => {
  const stageBar: StageBarControls = {
    sidebarOpen: true,
    topInset: 24,
    onToggleSidebar: () => undefined,
    showPageActions: () => undefined,
  };
  const top = 24 + STAGE_BAR_HEIGHT + CATCH_UP_HEIGHT;

  it("floats under the title and leaves the list where it was as the bar folds", async () => {
    await renderThread({ mode: "code", stageBar });
    const paddingTop = Number(harness.list.paddingTop);
    await act(async () => root.render(null));
    harness.rows = [{ ...ROWS.code, waitingAsk: { question: true, label: "Question" } }];
    await renderThread({ mode: "code", stageBar });
    const kept = harness.list;
    expect(control("mobile-thread-catch-up")).not.toBeNull();
    expect(container.textContent).toContain("Octant · Mac");
    expect(kept.indicatorTop).toBe(STAGE_BAR_HEIGHT + CATCH_UP_HEIGHT);
    expect(kept.paddingTop).toBe(paddingTop + CATCH_UP_HEIGHT);
    await act(async () => harness.onComposerKeyboard?.(true));
    expect(container.textContent).not.toContain("Octant · Mac");
    expect(control("mobile-thread-catch-up")).not.toBeNull();
    expect(harness.list).toEqual(kept);
  });

  it("shows a turn that finished in place from its start, clear of the bar", async () => {
    await renderThread({ mode: "work", stageBar });
    await act(async () => root.render(null));
    harness.finishedInPlace = true;
    await renderThread({ mode: "work", stageBar });
    expect(harness.restored).toMatchObject([{ key: "r1", viewPosition: 0 }]);
    expect(harness.restored[0]?.viewOffset).toBeGreaterThanOrEqual(top);
    await act(async () => control("mobile-thread-first-unread")?.click());
    expect(harness.hitOffset).toBeGreaterThanOrEqual(top);
  });
});

it("fades a phone's transcript under the bar on a plain page, and leaves a Browser view whole", async () => {
  await renderThread({ mode: "chat" });
  expect(control("mock-fade")).not.toBeNull();
  await act(async () => harness.onToggleInspector?.());
  await act(async () => harness.onOpenBrowserView?.());
  expect(harness.shownSurface).toBe("browser");
  expect(control("mock-fade")).toBeNull();
  await act(async () => root.render(null));
  harness.picture = "soft-glow";
  await renderThread({ mode: "chat" });
  expect(control("mock-legend-list")).not.toBeNull();
  expect(control("mock-fade")).toBeNull();
});

it("leads the second line with what blocks the pull request, then the Project and computer", async () => {
  harness.rows = [
    { ...ROWS.code, pullRequests: { number: 812, count: 1, state: "open", checks: "failing" } },
  ];
  await renderThread({ mode: "code" });
  expect(harness.headerSubtitle).toBe("#812 checks failing · Octant · Mac");
});

describe("iPad column search-hit invariants across Chat, Work, and Code", () => {
  for (const [mode, hitA, hitB] of [
    ["chat", "turn-1", "turn-2"],
    ["work", "work-1", "work-2"],
    ["code", "op-1", "op-2"],
  ] as const) {
    it(`scrolls to newest when the open ${mode} row is tapped and jumps back when the same search hit is tapped again`, async () => {
      await renderThread({ mode, focusTurnId: hitA, focusNonce: 1 });
      expect(harness.scrollToIndexCalls).toEqual([0]);

      // Tapping the same search hit a second time jumps to it again.
      await renderThread({ mode, focusTurnId: hitA, focusNonce: 2 });
      expect(harness.scrollToIndexCalls).toEqual([0, 0]);

      // Tapping the open thread row clears focus and scrolls to the newest turn.
      await renderThread({ mode, focusNonce: 3 });
      expect(harness.scrollToEndCalls).toBe(1);

      // Tapping the same hit again after returning to newest jumps back to it.
      await renderThread({ mode, focusTurnId: hitA, focusNonce: 4 });
      expect(harness.scrollToIndexCalls).toEqual([0, 0, 0]);

      // A second search hit jumps to its own index.
      await renderThread({ mode, focusTurnId: hitB, focusNonce: 5 });
      expect(harness.scrollToIndexCalls).toEqual([0, 0, 0, 1]);
    });
  }

  it("brings a search hit into view when the Browser view is open and preserves draft and staged files across search hits", async () => {
    await renderThread({ mode: "chat", focusTurnId: "turn-1", focusNonce: 1 });
    expect(harness.scrollToIndexCalls).toEqual([0]);

    // Write a draft while staged attachments are present.
    await act(async () => {
      harness.latestComposerOnChange?.("Keep this draft intact");
    });
    expect(harness.latestComposerValue).toBe("Keep this draft intact");
    expect(container.textContent).toContain("spec.pdf");

    // Open the iPad inspector column and switch to the Browser full view; tapping
    // the same search hit returns to the conversation and scrolls to the hit while
    // keeping draft and staged files.
    await act(async () => {
      harness.onToggleInspector?.();
    });
    await act(async () => {
      harness.onOpenBrowserView?.();
    });
    expect(harness.shownSurface).toBe("browser");

    await renderThread({ mode: "chat", focusTurnId: "turn-1", focusNonce: 2 });
    expect(harness.shownSurface).toBe("chat");
    expect(harness.scrollToIndexCalls).toEqual([0, 0]);

    // Second search hit preserves the draft and staged files.
    await renderThread({ mode: "chat", focusTurnId: "turn-2", focusNonce: 3 });
    expect(harness.scrollToIndexCalls).toEqual([0, 0, 1]);
    expect(harness.latestComposerValue).toBe("Keep this draft intact");
    expect(container.textContent).toContain("spec.pdf");
  });

  it("opens the hosted inspector column at >= 980pt without looping setContent", async () => {
    let publishCalls = 0;
    let nonNullPublishes = 0;

    function HostedInspectorHarness() {
      const [open, setOpen] = useState(false);
      const [content, setContent] = useState<ReactNode>(null);
      const inspectorHost = useMemo<ThreadInspectorHost>(
        () => ({
          open,
          setOpen,
          setContent: (next) => {
            publishCalls += 1;
            if (next !== null) nonNullPublishes += 1;
            setContent(next);
          },
        }),
        [open],
      );
      return createElement(
        "div",
        null,
        createElement(ThreadScreen, {
          selected: ROWS.code,
          onOpenThread: () => undefined,
          inspectorHost,
        }),
        open && content !== null
          ? createElement("div", { "data-testid": "hosted-inspector" }, content)
          : null,
      );
    }

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(HostedInspectorHarness),
        }),
      );
    });

    const publishesBeforeOpen = publishCalls;
    await act(async () => {
      harness.onToggleInspector?.();
    });

    expect(container.querySelector('[data-testid="hosted-inspector"]')).not.toBeNull();
    expect(nonNullPublishes).toBe(1);
    expect(publishCalls - publishesBeforeOpen).toBeLessThanOrEqual(2);

    // Typing draws the screen again and leaves the column alone; a first read
    // of the agents that failed has something new to say there.
    await act(async () => harness.latestComposerOnChange?.("a"));
    expect(nonNullPublishes).toBe(1);
    harness.subagentsUnanswered = "failed";
    await act(async () => harness.latestComposerOnChange?.("ab"));
    expect(nonNullPublishes).toBe(2);
  });

  it("heads the inspector column on the thread's own line", async () => {
    let inspector: ReactNode = null;
    const inspectorHost: ThreadInspectorHost = {
      open: true,
      setOpen: () => undefined,
      setContent: (next) => {
        inspector = next ?? inspector;
      },
    };
    const stageBar: StageBarControls = {
      sidebarOpen: true,
      topInset: 24,
      inspectorInset: 24,
      onToggleSidebar: () => undefined,
      showPageActions: () => undefined,
    };
    const thread = { selected: ROWS.code, onOpenThread: () => undefined, stageBar, inspectorHost };
    const draw = async (beside: ReactNode) =>
      act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: [
              createElement(ThreadScreen, { key: "thread", ...thread }),
              createElement(Fragment, { key: "inspector" }, beside),
            ],
          }),
        ),
      );
    await draw(null);
    await draw(inspector);
    // Each control is centred in the row that heads its column.
    const line = (testId: string) => {
      let row = container.querySelector(`[data-testid="${testId}"]`)?.parentElement;
      while (row && getComputedStyle(row).paddingTop !== "24px") row = row.parentElement;
      if (!row) throw new Error(`${testId} is not at the head of a column`);
      const { height, minHeight } = getComputedStyle(row);
      return 24 + (Math.max(parseFloat(height) || 0, parseFloat(minHeight) || 0) - 24) / 2;
    };
    expect(line("mobile-thread-inspector-close")).toBe(line("mobile-sidebar-toggle"));
  });

  it("propagates picked @file mentions to Work and Code follow-ups and omits removed mentions", async () => {
    await renderThread({ mode: "work" });
    await act(async () => {
      harness.latestComposerOnChooseFileMention?.("notes.md");
      harness.latestComposerOnChooseFileMention?.("docs/plan.md");
      harness.latestComposerOnChange?.("Review @notes.md and @docs/plan.md ");
    });
    // Removing @docs/plan.md from the draft prunes it before send.
    await act(async () => {
      harness.latestComposerOnChange?.("Review @notes.md only");
    });
    await act(async () => {
      harness.latestComposerOnSubmit?.();
    });
    expect(harness.sentWorkMentions).toEqual([["notes.md"]]);

    await renderThread({ mode: "code" });
    await act(async () => {
      harness.latestComposerOnChooseFileMention?.("src/index.ts");
      harness.latestComposerOnChange?.("Explain @src/index.ts ");
    });
    await act(async () => {
      harness.latestComposerOnSubmit?.();
    });
    expect(harness.sentCodeMentions).toEqual([["src/index.ts"]]);
  });
});

describe("an open thread's outside-content read", () => {
  const externalReads = () =>
    stableFixtures.transport.authenticatedFetch.mock.calls.filter(
      (call) =>
        (call[0] as { readonly path?: string } | undefined)?.path ===
        "/api/thread-external-content",
    ).length;
  const showing = (state: "visible" | "hidden") => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  };

  afterEach(() => {
    vi.useRealTimers();
    showing("visible");
  });

  it.each([
    ["approval-gated", true],
    ["full-access", false],
  ])("stands over the composer only while it holds a call back (%s)", async (policy, shown) => {
    const send = stableFixtures.transport.authenticatedFetch;
    send.mockImplementation(async (input: { readonly path: string }) =>
      input.path === "/api/thread-external-content"
        ? Response.json({
            threadId: "e4000000-0000-4000-8000-000000000001",
            externalContentIngested: true,
            version: 1,
            ingestionCount: 2,
            sources: [],
          })
        : new Response("{}", { status: 404 }),
    );
    stableFixtures.checkoutThread.executionPolicy = policy;
    try {
      await renderThread({ mode: "code" });
      expect(externalReads()).toBeGreaterThan(0);
      expect(control("mobile-thread-outside-content") !== null).toBe(shown);
    } finally {
      send.mockReset();
    }
  });

  it("stops while the app is in the background and reads again when it returns", async () => {
    vi.useFakeTimers();
    stableFixtures.transport.authenticatedFetch.mockClear();
    await renderThread({ mode: "chat" });
    const opened = externalReads();
    expect(opened).toBeGreaterThan(0);

    await act(async () => {
      showing("hidden");
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(externalReads()).toBe(opened);

    await act(async () => {
      showing("visible");
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(externalReads()).toBe(opened + 1);
  });
});

it.each([true, false])(
  "restores held rows without recording stale progress or overriding explicit focus (%s)",
  async (focused) => {
    const host = { hostId: "h1", hostKeyFingerprint: "fp", keyId: String(harness.pairing) };
    const thread = readingKey(host, ROWS.code);
    const positions = createReadingPositions();
    harness.readingPositions = positions;
    positions.keep(thread, { rowKey: "r0", offset: 27 });
    positions.note(thread, { key: "r1", status: "completed" });
    const keep = vi.spyOn(positions, "keep");
    const note = vi.spyOn(positions, "note");
    harness.fromMemory = true;
    const open = () => renderThread({ mode: "code", ...(focused ? { focusTurnId: "op-2" } : {}) });
    await open();
    expect(harness.restored).toMatchObject(focused ? [] : [{ key: "r0", viewOffset: -27 }]);
    if (focused) expect(harness.scrollToIndexCalls).toEqual([1]);
    harness.anchor = { key: "r1", offset: 50 };
    await act(async () => control("mock-legend-list")?.dispatchEvent(new Event("scroll")));
    expect(keep).not.toHaveBeenCalled();
    expect(note).not.toHaveBeenCalled();
    harness.fromMemory = false;
    harness.changes = true;
    await open();
    expect(harness.restored).toHaveLength(focused ? 0 : 1);
    if (!focused)
      expect(control("mobile-thread-catch-up")?.textContent).toContain("2 files changed");
  },
);
