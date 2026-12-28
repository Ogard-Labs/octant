// @vitest-environment jsdom
import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type {
  MobileInboxRow,
  MobileRemoteTransport,
  RemoteSessionStanding,
} from "@octant/client-runtime";
import { MobileInboxFailure } from "@octant/client-runtime";
import type { ThreadShortcutActions } from "../navigation/keyboardShortcuts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { recentThreadTestSession } from "./thread/recentThreadViews.test-support";
import { ThreadScreen } from "./ThreadScreen";

vi.mock("expo-clipboard", () => ({ setStringAsync: async () => true }));

// Everything between the screen's session and the cached file is real: the
// host's health, the clip list, the byte ranges and the playback copy.
const { context, cachedFiles, nothing, kept, transcriptCalls, header, workReads, scrolls } =
  vi.hoisted(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });
    return {
      context: {
        current: undefined as unknown,
        standing: undefined as RemoteSessionStanding | undefined,
        lastStanding: undefined as RemoteSessionStanding | undefined,
        shortcuts: {} as ThreadShortcutActions,
        recent: undefined as ReturnType<typeof recentThreadTestSession> | undefined,
        folderlessTail: vi.fn(),
        noteToolsOff: vi.fn(),
        /** The composer's own press of Send, and the words it holds. */
        composer: {} as {
          readonly value?: string;
          readonly onChangeText?: (value: string) => void;
          readonly onSubmit?: () => void;
        },
        /** Why the phone will not keep a message for later. */
        outboxRefusal: undefined as string | undefined,
        seedDraft: undefined as ((text: string, started: undefined) => void) | undefined,
        streamFrame: undefined as ((view: unknown) => void) | undefined,
        appListeners: new Set<(state: string) => void>(),
        said: [] as Array<string>,
      },
      cachedFiles: new Map<string, number>(),
      nothing: () => null,
      kept: {
        pages: new Map<string, unknown>(),
        noted: [] as Array<unknown>,
      },
      transcriptCalls: [] as Array<Record<string, unknown>>,
      header: {
        actions: [] as ReadonlyArray<{ readonly testID?: string; readonly onPress: () => void }>,
      },
      workReads: {
        count: 0,
        turns: [] as Array<unknown>,
        marked: false,
        // Where the reads stand in the live feed; undefined for a computer without one.
        liveCursor: undefined as undefined | number,
      },
      // What the list was told to do, with the turns it had been given by then.
      scrolls: [] as Array<unknown>,
    };
  });
// The folder thread's two reads; the computer answers them only while it can be reached.
vi.mock("@octant/client-runtime", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@octant/client-runtime")),
  loadMobileFolderlessTail: context.folderlessTail,
  loadMobileFolderThread: async (transport: MobileRemoteTransport) => {
    await transport.authenticatedFetch({ method: "GET", path: "/thread" });
    return {
      id: "e4000000-0000-4000-8000-000000000002",
      projectId: "project-1",
      version: 1,
      lifecycle: "active",
      completionConfirmed: workReads.marked,
    };
  },
  loadMobileFolderTurns: async (
    transport: MobileRemoteTransport,
    _threadId: string,
    options?: { readonly limit?: number },
  ) => {
    await transport.authenticatedFetch({ method: "GET", path: "/transcript" });
    if (options?.limit === undefined) workReads.count += 1;
    const { turns, liveCursor } = workReads;
    return { turns, hasEarlier: false, ...(liveCursor === undefined ? {} : { liveCursor }) };
  },
  // The live feed is there and says nothing: a turn that thinks.
  followMobileFolderTurns: async (input: {
    readonly signal: AbortSignal;
    readonly onHeard: () => void;
  }) => {
    const beat = setInterval(input.onHeard, 5_000);
    input.onHeard();
    await new Promise<void>((resolve) => input.signal.addEventListener("abort", () => resolve()));
    clearInterval(beat);
    return { status: "closed" };
  },
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  Directory: class {},
  File: class {
    readonly uri: string;
    constructor(directory: string, name: string) {
      this.uri = `${directory}/${name}`;
    }
    get exists() {
      return cachedFiles.has(this.uri);
    }
    create() {
      cachedFiles.set(this.uri, 0);
    }
    open() {
      return {
        writeBytesSync: (bytes: Uint8Array) =>
          cachedFiles.set(this.uri, (cachedFiles.get(this.uri) ?? 0) + bytes.length),
        close: () => undefined,
      };
    }
    delete() {
      cachedFiles.delete(this.uri);
    }
  },
}));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  Platform: { OS: "ios", select: (choices: Record<string, unknown>) => choices.ios },
  AppState: {
    currentState: "active",
    addEventListener: (_event: string, listener: (state: string) => void) => {
      context.appListeners.add(listener);
      return { remove: () => context.appListeners.delete(listener) };
    },
  },
  AccessibilityInfo: {
    announceForAccessibility: (words: string) => void context.said.push(words),
    isReduceMotionEnabled: async () => false,
    isScreenReaderEnabled: async () => false,
    addEventListener: () => ({ remove: () => undefined }),
  },
}));
vi.mock("expo", () => ({
  useEvent: () => ({ status: "readyToPlay" }),
  requireOptionalNativeModule: () => null,
}));
vi.mock("expo-video", () => ({
  useVideoPlayer: (uri: string) => ({ status: "readyToPlay", uri }),
  VideoView: ({ player }: { readonly player: { readonly uri: string } }) =>
    createElement("div", { "data-testid": "video-playing", "data-uri": player.uri }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  initialWindowMetrics: null,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("../session/MobileSessionContext", () => ({ useMobileSession: () => context.current }));
vi.mock("./MobileThreadsContext", async () => {
  const { createThreadDrafts } = await import("./threadDrafts");
  const drafts = createThreadDrafts();
  const { createReadingPositions } = await import("./thread/readingPositions");
  const readingPositions = createReadingPositions();
  const keptPages = {
    noteThreadPage: async (...args: unknown[]) => void kept.noted.push(args),
    notePullRequestPage: async () => undefined,
    pullRequestPage: async () => undefined,
    forgetPullRequestPage: async () => undefined,
    whenLoaded: async () => undefined,
    pullRequestRows: () => [],
    threadPage: async (hostId: string, mode: string, threadId: string) =>
      kept.pages.get(`${hostId}:${mode}:${threadId}`),
  };
  return {
    useMobileThreads: () => ({
      rows: [],
      refresh: async () => undefined,
      drafts,
      readingPositions,
      keptPages,
      recentViews: context.recent?.views,
      lastStanding: () => context.lastStanding ?? context.standing,
      noteStanding: () => undefined,
      noteToolsOff: context.noteToolsOff,
      knownToolsOff: () => false,
      projectName: () => undefined,
    }),
  };
});
vi.mock("../outbox/OutboxContext", () => ({
  useOutbox: () => ({
    waitingFor: () => [],
    unsaved: false,
    keep: () => context.outboxRefusal,
    remove: () => undefined,
    tryAgain: () => undefined,
  }),
}));
vi.mock("../session/usePlacementHostModels", () => ({
  usePlacementHostModels: () => ({ options: [], providerDirectory: [] }),
}));
vi.mock("./useRemoteSessionStanding", () => ({
  useRemoteSessionStanding: () =>
    context.standing ?? { actsAsHostPerson: true, accessLevel: "full" },
}));
vi.mock("./thread/folderlessEventLoop", () => ({
  runFolderlessEventLoop: async (input: { readonly onView: (view: unknown) => void }) => {
    context.streamFrame = input.onView;
  },
}));
vi.mock("../navigation/keyboardShortcuts", () => ({
  useThreadKeyboardShortcuts: (actions: ThreadShortcutActions) => {
    context.shortcuts = actions;
  },
}));
vi.mock("../voice/useVoiceDictation", () => ({ useVoiceDictation: () => undefined }));
vi.mock("../surfaces/CodeApprovalCards", () => ({ CodeApprovalCards: nothing }));
vi.mock("../surfaces/AgentProposalCards", () => ({
  MemoryProposalCard: nothing,
  RoutineProposalCard: nothing,
}));
vi.mock("../surfaces/BrowserSurfacePanel", () => ({ BrowserSurfacePanel: nothing }));
vi.mock("../surfaces/NativeHarnessSessionPanel", () => ({
  NativeHarnessSessionPanel: (props: { readonly onSeedDraft: typeof context.seedDraft }) => {
    context.seedDraft = props.onSeedDraft;
    return null;
  },
}));
vi.mock("../surfaces/BrowserApprovalCard", () => ({ BrowserApprovalCard: nothing }));
vi.mock("../surfaces/ExtensionToolApprovalCard", () => ({ ExtensionToolApprovalCard: nothing }));
vi.mock("../surfaces/ThreadSecretCard", () => ({ ThreadSecretCards: nothing }));
vi.mock("../surfaces/CredentialRequestCards", () => ({
  CredentialRequestCards: nothing,
  CommandCredentialCards: nothing,
}));
vi.mock("../surfaces/ServiceOfferCard", () => ({ ServiceOfferCard: nothing }));
vi.mock("../surfaces/WorkRequestCards", () => ({ WorkRequestCards: nothing }));
vi.mock("../security/expoBiometricAuthenticator", () => ({
  createExpoBiometricAuthenticator: () => ({
    hasDeviceCredential: async () => true,
    authenticate: async () => "confirmed",
  }),
}));
vi.mock("../surfaces/InlineThreadPlan", () => ({
  InlineThreadPlan: nothing,
  useMobileThreadPlan: () => ({
    plan: null,
    setOverride: () => undefined,
    reload: async () => undefined,
  }),
}));
vi.mock("../surfaces/ThreadMoveRequestCards", () => ({ ThreadMoveRequestCards: nothing }));
vi.mock("../surfaces/AndroidEmulatorSurfacePanel", () => ({
  AndroidEmulatorSurfacePanel: nothing,
}));
vi.mock("../review/PullRequestReviewPanel", () => ({ PullRequestReviewPanel: nothing }));
vi.mock("../review/CoordinatorProposalsPanel", () => ({ CoordinatorProposalsPanel: nothing }));
vi.mock("../review/ThreadRoutinesPanel", () => ({ ThreadRoutinesPanel: nothing }));
vi.mock("../ui/AttachSourceSheet", () => ({ AttachSourceSheet: nothing }));
vi.mock("../ui/FloatingComposer", () => ({
  FloatingComposer: (props: {
    readonly editable: boolean;
    readonly busy?: boolean;
    readonly queues?: boolean;
    readonly keepsOpen?: boolean;
    readonly sendHeld?: boolean;
    readonly footerHint?: string;
    readonly value?: string;
    readonly onChangeText?: (value: string) => void;
    readonly onSubmit?: () => void;
  }) => {
    context.composer = props;
    return createElement(
      "div",
      {
        "data-testid": "composer",
        "data-editable": props.editable,
        // A running turn closes the field unless its queue, or the wait for it, holds it open.
        "data-busy-closed": props.busy === true && !props.queues && !props.keepsOpen,
        "data-send-held": props.sendHeld === true,
      },
      props.footerHint,
    );
  },
}));
vi.mock("../ui/IconButton", () => ({ IconButton: nothing }));
// The list's own windowing needs a laid-out screen; here it draws every part.
vi.mock("@legendapp/list/react-native", async () => {
  const { createElement: element, Fragment, useImperativeHandle } = await import("react");
  return {
    LegendList: (props: {
      readonly ref?: import("react").Ref<unknown>;
      readonly ListHeaderComponent?: ReactNode;
      readonly ListFooterComponent?: ReactNode;
    }) => {
      useImperativeHandle(props.ref, () => ({
        scrollToEnd: async () => void scrolls.push(transcriptCalls.at(-1)?.folderTurns),
        getState: () => ({ isWithinMaintainScrollAtEndThreshold: true }),
      }));
      return element(
        "div",
        { "data-testid": "transcript-list" },
        element(Fragment, null, props.ListHeaderComponent, props.ListFooterComponent),
      );
    },
  };
});
vi.mock("../navigation/ScreenHeader", () => ({
  ScreenHeader: (props: { readonly actions?: typeof header.actions }) => {
    header.actions = props.actions ?? [];
    return null;
  },
}));
vi.mock("../ui/NativeChrome", () => ({
  ListNote: nothing,
  ListRow: nothing,
  ListSection: nothing,
}));
vi.mock("../ui/ModelPickerSheet", () => ({ ModelPickerSheet: nothing }));
vi.mock("../ui/RewindSheet", () => ({ RewindSheet: nothing }));
vi.mock("../panes/ThreadPanesSheet", () => ({
  ThreadPanesContent: nothing,
  ThreadPanesSheet: nothing,
}));
vi.mock("../surfaces/CanvasHtmlImportSheet", () => ({ CanvasHtmlImportSheet: nothing }));
vi.mock("../surfaces/ProjectToolSheets", () => ({
  ProjectPageSheet: nothing,
  ProjectTerminalSheet: nothing,
}));
vi.mock("./thread/DefaultLevelsPanel", () => ({ DefaultLevelsPanel: nothing }));
vi.mock("./thread/ThreadLevelPanel", () => ({ ThreadLevelPanel: nothing }));
vi.mock("./thread/ThreadTranscript", () => ({
  ThreadTranscript: nothing,
  useThreadTranscriptRows: (input: Record<string, unknown>) => {
    transcriptCalls.push(input);
    return [];
  },
}));
vi.mock("./thread/pickAttachment", () => ({ pickAttachment: async () => undefined }));

const hostId = "11111111-1111-4111-8111-111111111111";
const threadId = "e4000000-0000-4000-8000-000000000002";
const row: MobileInboxRow = {
  hostId,
  mode: "work",
  threadId,
  title: "A paper boat",
  status: "settled",
  freshness: "2026-12-13T10:00:00.000Z",
} as MobileInboxRow;
const savedTurns = [{ turnId: "turn-saved" }];

function session(
  transport: MobileRemoteTransport | undefined,
  health = transport === undefined ? "unavailable" : "ready",
) {
  return {
    environment: { kind: "live" },
    hosts: [
      {
        ...context.recent?.pairing,
        hostId,
        label: "Studio",
        origin: "https://mac.example.test",
        credentialGeneration: 1,
      },
    ],
    health: [{ hostId, kind: health }],
    hub: { supervisorForOrigin: () => undefined },
    fullAccessWarnings: {},
    transportForHost: () => transport,
  };
}

const screen = (selected: MobileInboxRow, onScreen = true) =>
  createElement(ThemeProvider, {
    preference: "light",
    children: createElement(ThreadScreen, {
      selected,
      onScreen,
      onOpenThread: () => undefined,
      onOpenPullRequest: () => undefined,
    }),
  });

async function openScreen(
  transport: MobileRemoteTransport | undefined,
  options: {
    readonly selected?: MobileInboxRow;
    readonly health?: string;
    readonly onScreen?: boolean;
  } = {},
) {
  const node = document.createElement("div");
  const root = createRoot(node);
  const selected = options.selected ?? row;
  const reach = async (health: string, onScreen = options.onScreen) => {
    context.current = session(transport, health);
    await act(async () => root.render(screen(selected, onScreen)));
    await act(async () => vi.advanceTimersByTimeAsync(0));
  };
  context.current = session(transport, options.health);
  await act(async () => root.render(screen(selected, options.onScreen)));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  return { node, root, reach };
}

/** The computer's transport, which answers nothing while the computer is away. */
function computer() {
  const state = { away: true };
  const transport = {
    hostId,
    authenticatedFetch: async () => {
      if (state.away) throw new TypeError("Network request failed");
      return new Response("{}", { status: 404 });
    },
  } as unknown as MobileRemoteTransport;
  return { state, transport };
}

function keepWorkPage() {
  kept.pages.set(`${hostId}:work:${threadId}`, {
    page: { mode: "work", turns: savedTurns },
    savedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  context.recent = undefined;
  context.standing = undefined;
  context.lastStanding = undefined;
  context.folderlessTail.mockReset();
  context.noteToolsOff.mockReset();
  context.outboxRefusal = undefined;
  context.appListeners.clear();
  context.said.length = 0;
  cachedFiles.clear();
  kept.pages.clear();
  kept.noted.length = 0;
  transcriptCalls.length = 0;
  header.actions = [];
  workReads.count = 0;
  workReads.marked = false;
  workReads.liveCursor = undefined;
  scrolls.length = 0;
  workReads.turns = [{ turnId: "turn-live", status: "completed" }];
});
afterEach(() => vi.useRealTimers());

const textThreadRow: MobileInboxRow = { ...row, mode: "chat", status: "active" };
const toolsOffView = {
  thread: { id: threadId, toolsOff: true, modelId: "fixed-model", providerInstanceId: "provider" },
  turns: [{ id: "first", attempts: [{ outcome: "failed" }] }],
  lastSequence: 1,
};

it("keeps Tools off history at Full without a composer or thread actions", async () => {
  context.standing = { actsAsHostPerson: true, accessLevel: "full" };
  context.folderlessTail.mockResolvedValue({ view: toolsOffView, hasEarlier: true });
  const { transport, state } = computer();
  state.away = false;
  const { node, root, reach } = await openScreen(transport, { selected: textThreadRow });
  try {
    expect(node.textContent).toContain("Tools off");
    expect(node.textContent).toContain("Read only");
    expect(node.textContent).toContain("on your computer");
    expect(node.textContent).toContain("fixed-model");
    expect(context.noteToolsOff).toHaveBeenCalledWith(hostId, threadId);
    expect(node.querySelector('[data-testid="composer"]')).toBeNull();
    expect(node.querySelector('[data-testid="mobile-thread-resume-action"]')).toBeNull();
    expect(header.actions).toEqual([]);
    expect(context.shortcuts.send).toBeUndefined();
    expect(context.shortcuts.stopTurn).toBeUndefined();
    expect(context.shortcuts.toggleInspector).toBeUndefined();
    const transcript = transcriptCalls.at(-1);
    expect(transcript?.textState).toMatchObject({ view: toolsOffView });
    expect(transcript?.earlier).toMatchObject({ state: "idle" });
    expect(transcript?.allowProductMutations).toBe(false);
    expect(transcript?.onContinueOnDesktop).toBeUndefined();
    expect(transcript?.onOpenCitedFile).toBeUndefined();
    const actions = transcript?.turnActionsFor;
    expect(typeof actions === "function" ? actions() : undefined).toEqual([]);
    // A new standing outranks a view already on screen.
    context.standing = { actsAsHostPerson: false, accessLevel: "read-only" };
    await reach("ready");
    expect(node.textContent).toContain("This conversation is unavailable.");
    expect(node.textContent).not.toContain("fixed-model");
    expect(transcriptCalls.at(-1)?.textState).toMatchObject({ view: undefined });
    expect(transcriptCalls.at(-1)?.earlier).toBeUndefined();
  } finally {
    act(() => root.unmount());
  }
});

it("keeps a saved Tools off page out of the offline composer even with an older list", async () => {
  context.standing = { actsAsHostPerson: true, accessLevel: "full" };
  kept.pages.set(`${hostId}:chat:${threadId}`, {
    page: { mode: "chat", view: toolsOffView },
    savedAt: new Date().toISOString(),
  });
  const { node, root } = await openScreen(undefined, { selected: textThreadRow });
  try {
    expect(transcriptCalls.at(-1)?.textState).toMatchObject({ view: toolsOffView });
    expect(context.noteToolsOff).toHaveBeenCalledWith(hostId, threadId);
    expect(node.textContent).toContain("Tools off");
    expect(node.textContent).not.toContain("Read-only until");
    expect(node.querySelector('[data-testid="composer"]')).toBeNull();
    expect(context.shortcuts.send).toBeUndefined();
  } finally {
    act(() => root.unmount());
  }
});

it.each([true, false])("honors Tools off offline without a saved page (%s)", async (off) => {
  context.standing = { actsAsHostPerson: true, accessLevel: "full" };
  const { node, root } = await openScreen(undefined, {
    selected: off ? { ...textThreadRow, toolsOff: true } : textThreadRow,
  });
  try {
    const composer = node.querySelector('[data-testid="composer"]');
    if (off) {
      expect(composer).toBeNull();
      expect(node.textContent).toContain("Tools off");
      expect(context.shortcuts.send).toBeUndefined();
    } else {
      expect(composer?.getAttribute("data-editable")).toBe("true");
      expect(context.shortcuts.send).toBeTypeOf("function");
    }
  } finally {
    act(() => root.unmount());
  }
});

it("shows the last read transcript page read-only when the computer cannot be reached", async () => {
  kept.pages.set(`${hostId}:work:${threadId}`, {
    page: { mode: "work", turns: savedTurns },
    savedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
  });
  const { node, root, reach } = await openScreen(undefined);
  try {
    const notice = node.querySelector('[data-testid="mobile-thread-saved-page"]');
    expect(notice?.textContent).toMatch(
      /^Saved .*Last loaded page only\. Read-only until it answers\.$/,
    );
    // Outside the scrolling transcript, which opens at its newest turn.
    expect(notice?.closest('[data-testid="transcript-list"]')).toBeNull();
    // One strip says it, and names the computer.
    const strips = node.querySelectorAll('[data-testid="mobile-thread-connection-status"]');
    expect(strips).toHaveLength(1);
    expect(strips[0]?.textContent).toContain("Studio");
    const last = transcriptCalls.at(-1);
    expect(last?.folderTurns).toEqual(savedTurns);
    expect(last?.allowProductMutations).toBe(false);
    const turnActionsFor = last?.turnActionsFor;
    expect(typeof turnActionsFor === "function" ? turnActionsFor() : undefined).toEqual([]);
    expect(last?.onOpenReview).toBeUndefined();
    // The same answer each time, so drawing the screen again builds no turn again.
    await reach("unavailable");
    expect(transcriptCalls.at(-1)).not.toBe(last);
    expect(transcriptCalls.at(-1)?.turnActionsFor).toBe(turnActionsFor);
  } finally {
    act(() => root.unmount());
  }
});

it("leaves a usage-limit stop to the pill only while the pill is drawn", async () => {
  context.standing = { actsAsHostPerson: true, accessLevel: "full" };
  const { transport, state } = computer();
  state.away = false;
  workReads.turns = [
    {
      turnId: "turn-live",
      status: "waiting",
      updatedAt: "2026-12-13T10:00:00.000Z",
      failure: { usageLimit: { kind: "temporary" } },
    },
  ];
  const { root, reach } = await openScreen(transport);
  try {
    expect(transcriptCalls.at(-1)?.stopInPill).toBe("turn-live");
    state.away = true;
    await reach("unavailable");
    expect(transcriptCalls.at(-1)?.stopInPill).toBeUndefined();
  } finally {
    act(() => root.unmount());
  }
});

it("says a usage-limit stop in a Tools off transcript with no status pill", async () => {
  context.standing = { actsAsHostPerson: true, accessLevel: "full" };
  const held = { id: "a-held", outcome: "waiting", usageLimit: { kind: "temporary" } };
  const view = (thread: object) => ({
    thread,
    turns: [{ id: "turn-held", attempts: [held] }],
    workItems: [],
  });
  const { transport, state } = computer();
  state.away = false;
  const named = async (thread: object) => {
    context.folderlessTail.mockResolvedValue({ view: view(thread), hasEarlier: false });
    const { root } = await openScreen(transport, { selected: textThreadRow });
    act(() => root.unmount());
    return transcriptCalls.at(-1)?.stopInPill;
  };
  expect(await named(toolsOffView.thread)).toBeUndefined();
  expect(await named({ ...toolsOffView.thread, toolsOff: false })).toBe("a-held");
});

it("shows no saved page notice when nothing was saved for the thread", async () => {
  const { node, root } = await openScreen(undefined);
  try {
    expect(node.querySelector('[data-testid="mobile-thread-saved-page"]')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

const codeRow = {
  ...row,
  mode: "code",
  pullRequests: {
    number: 7,
    state: "open",
    projectId: "project-1",
    repositoryOwner: "octant",
    repositoryName: "octant",
  },
} as MobileInboxRow;
const offered = () => header.actions.map((action) => action.testID);

it("lets a person reopen an old folder thread bookmark missing from the list after a live read", async () => {
  workReads.marked = true;
  const commands: unknown[] = [];
  const { root, reach } = await openScreen({
    hostId,
    authenticatedFetch: async ({ path, body }) => {
      if (path !== "/api/work/threads/commands") return new Response("{}", { status: 404 });
      commands.push(JSON.parse(String(body)));
      workReads.marked = false;
      return Response.json({
        kind: "thread-updated",
        thread: {
          id: threadId,
          projectId: "20000000-0000-4000-8000-000000000001",
          title: row.title,
          lifecycle: "active",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          version: 2,
          createdAt: row.freshness,
          updatedAt: row.freshness,
        },
      });
    },
  });
  const reopen = () => header.actions.find((action) => action.testID === "mobile-thread-reopen");
  try {
    expect(reopen()).toBeDefined();
    context.standing = { actsAsHostPerson: false, accessLevel: "read-only" };
    await reach("ready");
    expect(reopen()).toBeUndefined();
    context.standing = { actsAsHostPerson: true, accessLevel: "full" };
    await reach("ready");
    await act(async () => reopen()?.onPress());
    expect(commands).toEqual([
      { kind: WIRE_THREAD_COMMAND.folder.reopen, threadId, expectedVersion: 1 },
    ]);
    expect(reopen()).toBeUndefined();
  } finally {
    act(() => root.unmount());
  }
});

it("offers only what works without the computer while a saved page is shown", async () => {
  kept.pages.set(`${hostId}:code:${threadId}`, {
    page: { mode: "code", conversation: { turns: [], hasLater: false } },
    savedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
  });
  const { transport } = computer();
  const { node, root, reach } = await openScreen(transport, {
    selected: codeRow,
    health: "unavailable",
  });
  try {
    expect(node.querySelector('[data-testid="mobile-thread-saved-page"]')).not.toBeNull();
    expect(offered()).toEqual(["mobile-thread-pull-request-open"]);

    await reach("ready");
    // This fixture has no live checkout read yet, even though connectivity returned.
    expect(offered()).not.toContain("mobile-thread-changes-open");
    expect(offered()).toContain("mobile-thread-files-open");
    expect(offered()).toContain("mobile-thread-details-open");
  } finally {
    act(() => root.unmount());
  }
});

it("reads the thread again once when its computer returns to a saved page", async () => {
  keepWorkPage();
  const { state, transport } = computer();
  const { node, root, reach } = await openScreen(transport, { health: "unavailable" });
  try {
    expect(node.querySelector('[data-testid="mobile-thread-saved-page"]')).not.toBeNull();
    expect(workReads.count).toBe(0);

    state.away = false;
    scrolls.length = 0;
    await reach("ready");
    // The reader was at the newest turn, and stays there once the live page is drawn.
    expect(scrolls.at(-1)).toEqual(workReads.turns);

    expect(node.querySelector('[data-testid="mobile-thread-saved-page"]')).toBeNull();
    expect(transcriptCalls.at(-1)?.folderTurns).toEqual(workReads.turns);
    expect(node.textContent).not.toContain("Could not load");
    await reach("ready");
    expect(workReads.count).toBe(1);
  } finally {
    act(() => root.unmount());
  }
});

async function leaveFolderThread() {
  context.recent = recentThreadTestSession(hostId);
  const { state, transport } = computer();
  state.away = false;
  const first = await openScreen(transport);
  act(() => first.root.unmount());
  kept.noted.length = 0;
  transcriptCalls.length = 0;
  return { state, transport };
}

it("offers no Send, Stop or turn actions on a held transcript until the computer answers", async () => {
  const { transport } = await leaveFolderThread();
  const held = workReads.turns;
  workReads.turns = [{ turnId: "new", status: "completed" }];
  const gate = Promise.withResolvers<void>();
  const slow: MobileRemoteTransport = {
    hostId,
    authenticatedFetch: async (input) => {
      if (input.path === "/transcript") await gate.promise;
      return transport.authenticatedFetch(input);
    },
  };
  const { node, root } = await openScreen(slow);
  try {
    expect(transcriptCalls[0]?.folderTurns).toBe(held);
    const shown = transcriptCalls.at(-1);
    expect(shown?.allowProductMutations).toBe(false);
    expect(shown?.awaitingLiveRead).toBe(true);
    expect(context.shortcuts.toggleInspector).toBeUndefined();
    const actions = shown?.turnActionsFor as () => unknown;
    expect(actions()).toEqual([]);
    expect(shown?.onContinueOnDesktop).toBeUndefined();
    expect(context.shortcuts.send).toBeUndefined();
    expect(context.shortcuts.stopTurn).toBeUndefined();
    // The next message can be written meanwhile, in the field the live page keeps.
    const field = node.querySelector('[data-testid="composer"]');
    expect(field?.getAttribute("data-editable")).toBe("true");
    expect(field?.getAttribute("data-send-held")).toBe("true");
    expect(node.querySelector('[data-testid="mobile-thread-skeleton"]')).toBeNull();
    expect(kept.noted).toEqual([]);
    const list = node.querySelector('[data-testid="transcript-list"]');
    await act(async () => gate.resolve());
    expect(node.querySelector('[data-testid="transcript-list"]')).toBe(list);
    expect(transcriptCalls.at(-1)?.awaitingLiveRead).toBe(false);
    expect(transcriptCalls.at(-1)?.folderTurns).toEqual(workReads.turns);
    expect(transcriptCalls.at(-1)?.allowProductMutations).toBe(true);
    expect(node.querySelector('[data-testid="composer"]')).toBe(field);
    expect(field?.getAttribute("data-send-held")).toBe("false");
    expect(workReads.count).toBe(2);
  } finally {
    act(() => root.unmount());
  }
});

it("keeps the transcript read-only on a transient failure and refreshes quietly", async () => {
  const { state, transport } = await leaveFolderThread();
  state.away = true;
  const { node, root } = await openScreen(transport);
  try {
    expect(transcriptCalls.at(-1)?.folderTurns).toEqual(workReads.turns);
    expect(node.textContent).not.toContain("Could not load");
    expect(context.shortcuts.send).toBeUndefined();
    state.away = false;
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(transcriptCalls.at(-1)?.allowProductMutations).toBe(true);
    expect(workReads.count).toBe(2);
  } finally {
    act(() => root.unmount());
  }
});

it("holds Send and says it is reconnecting while a reachable computer leaves the session unanswered", async () => {
  const { transport } = await leaveFolderThread();
  // Nothing is allowed until it answers, though it last gave this phone full access.
  context.standing = { actsAsHostPerson: false, accessLevel: "read-only" };
  context.lastStanding = { actsAsHostPerson: true, accessLevel: "full" };
  const { node, root } = await openScreen(transport);
  try {
    const field = node.querySelector('[data-testid="composer"]');
    expect(field?.getAttribute("data-editable")).toBe("true");
    expect(field?.getAttribute("data-send-held")).toBe("true");
    expect(node.textContent).not.toContain("Watching only");
    expect(
      node.querySelector('[data-testid="mobile-thread-connection-status"]')?.textContent,
    ).toContain("Reconnecting");
  } finally {
    act(() => root.unmount());
  }
});

it("says it only watches once the computer has answered that it does", async () => {
  const { transport } = await leaveFolderThread();
  context.standing = { actsAsHostPerson: false, accessLevel: "read-only" };
  const { node, root } = await openScreen(transport);
  try {
    expect(node.querySelector('[data-testid="composer"]')?.getAttribute("data-editable")).toBe(
      "false",
    );
    expect(node.textContent).toContain("Watching only");
    expect(node.querySelector('[data-testid="mobile-thread-connection-status"]')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it("shows only the saved page and its timestamp when a recently read computer is out of reach", async () => {
  const { state, transport } = await leaveFolderThread();
  state.away = true;
  keepWorkPage();
  const { node, root } = await openScreen(transport, { health: "unavailable" });
  try {
    expect(transcriptCalls.some((call) => call.folderTurns === workReads.turns)).toBe(false);
    expect(transcriptCalls.at(-1)?.folderTurns).toBe(savedTurns);
    expect(transcriptCalls.at(-1)?.awaitingLiveRead).toBe(false);
    expect(node.querySelector('[data-testid="mobile-thread-saved-page"]')?.textContent).toContain(
      "Saved",
    );
    expect(kept.noted).toEqual([]);
  } finally {
    act(() => root.unmount());
  }
});

it("opens a reachable thread live after a vault remount without drawing a saved page", async () => {
  const { transport } = await leaveFolderThread();
  keepWorkPage();
  context.recent = recentThreadTestSession(hostId);
  const { node, root } = await openScreen(transport);
  try {
    expect(transcriptCalls[0]?.folderTurns).toBeUndefined();
    expect(transcriptCalls.some((call) => call.folderTurns === savedTurns)).toBe(false);
    expect(transcriptCalls.at(-1)?.folderTurns).toEqual(workReads.turns);
    expect(node.querySelector('[data-testid="mobile-thread-saved-page"]')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it("discards a held transcript when its live read is refused", async () => {
  await leaveFolderThread();
  const refused: MobileRemoteTransport = {
    hostId,
    authenticatedFetch: async () => {
      throw new MobileInboxFailure("rejected", "Access refused.");
    },
  };
  const { root, node } = await openScreen(refused);
  try {
    expect(transcriptCalls[0]?.folderTurns).toEqual(workReads.turns);
    expect(transcriptCalls.at(-1)?.folderTurns).toBeUndefined();
    expect(node.textContent).toContain("Access refused.");
    expect(transcriptCalls.at(-1)?.awaitingLiveRead).toBe(true);
    expect(context.shortcuts.stopTurn).toBeUndefined();
    expect(context.shortcuts.toggleInspector).toBeUndefined();
    expect(context.shortcuts.send).toBeUndefined();
    expect(kept.noted).toEqual([]);
  } finally {
    act(() => root.unmount());
  }
  const recent = context.recent;
  expect(recent?.views.read(recent.pairing, row)).toBeUndefined();
});

it("never carries a live view over to a replacement pairing with the same thread id", async () => {
  const recent = recentThreadTestSession(hostId);
  context.recent = recent;
  const { state, transport } = computer();
  state.away = false;
  const { root, reach } = await openScreen(transport);
  const replacement = { ...recent.pairing, keyId: "replacement" };
  context.recent = { ...recent, pairing: replacement };
  recent.views.setPairings([replacement]);
  recent.views.noteUntraced(hostId, { status: "read", threads: new Set() });
  transcriptCalls.length = 0;
  state.away = true;
  await reach("ready");
  act(() => root.unmount());
  expect(transcriptCalls.every((call) => call.folderTurns === undefined)).toBe(true);
  expect(recent.views.read(replacement, row)).toBeUndefined();
});

it("cannot put a thread removed by a complete list back in memory on leaving", async () => {
  const { transport } = await leaveFolderThread();
  const { root } = await openScreen(transport);
  const recent = context.recent;
  act(() => recent?.views.forgetThreadsNotListed(hostId, new Set()));
  act(() => root.unmount());
  expect(recent?.views.read(recent.pairing, row)).toBeUndefined();
});

it("does not redisplay a withdrawn memory page when the same computer returns", async () => {
  const { state, transport } = await leaveFolderThread();
  state.away = true;
  const { root, reach } = await openScreen(transport);
  try {
    expect(transcriptCalls.at(-1)?.folderTurns).toBe(workReads.turns);
    await reach("unavailable");
    act(() =>
      context.recent?.views.noteUntraced(hostId, {
        status: "read",
        threads: new Set([`work:${threadId}`]),
      }),
    );
    transcriptCalls.length = 0;
    await reach("ready");
    expect(transcriptCalls.every((call) => call.folderTurns === undefined)).toBe(true);
  } finally {
    act(() => root.unmount());
  }
});

it.each(["transient", "refused"])(
  "restarts a quiet reopen after losing reach with the same transport (%s)",
  async (failure) => {
    await leaveFolderThread();
    let status = "transient";
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async () => {
        if (status === "transient") throw new TypeError("Network request failed");
        if (status === "refused") throw new MobileInboxFailure("rejected", "Access refused.");
        return new Response("{}");
      },
    };
    const { node, root, reach } = await openScreen(transport);
    try {
      await reach("unavailable");
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      status = failure;
      await reach("ready");
      if (failure === "refused") {
        expect(node.textContent).toContain("Access refused.");
        expect(transcriptCalls.at(-1)?.folderTurns).toBeUndefined();
        expect(context.shortcuts.send).toBeUndefined();
        return;
      }
      expect(node.textContent).not.toContain("Could not load");
      expect(transcriptCalls.at(-1)?.folderTurns).toBe(workReads.turns);
      expect(context.shortcuts.send).toBeUndefined();
      status = "ok";
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(transcriptCalls.at(-1)?.allowProductMutations).toBe(true);
    } finally {
      act(() => root.unmount());
    }
  },
);

it("offers no earlier transcript page after a refused reopen", async () => {
  context.recent = recentThreadTestSession(hostId);
  context.standing = { actsAsHostPerson: true, accessLevel: "full" };
  const { transport, state } = computer();
  state.away = false;
  context.folderlessTail.mockResolvedValueOnce({ view: toolsOffView, hasEarlier: true });
  const first = await openScreen(transport, { selected: textThreadRow });
  act(() => first.root.unmount());
  transcriptCalls.length = 0;
  context.folderlessTail.mockRejectedValueOnce(
    new MobileInboxFailure("rejected", "Access refused."),
  );
  const { root, node } = await openScreen(transport, { selected: textThreadRow });
  try {
    expect(transcriptCalls[0]?.textState).toMatchObject({ view: toolsOffView });
    expect(transcriptCalls.at(-1)?.textState).toMatchObject({ view: undefined });
    expect(transcriptCalls.at(-1)?.earlier).toBeUndefined();
    expect(node.textContent).toContain("Access refused.");
  } finally {
    act(() => root.unmount());
  }
});

const runningTurn = {
  turnId: "turn-running",
  requestId: "request-running",
  threadId,
  status: "running",
  acceptedAt: "2026-12-13T10:00:00.000Z",
  updatedAt: "2026-12-13T10:00:00.000Z",
  toolSteps: [],
};
const returnToApp = () =>
  act(async () => {
    for (const state of ["background", "active"])
      for (const listener of context.appListeners) listener(state);
  });
const composerField = (node: Element) => node.querySelector('[data-testid="composer"]');
const strip = (node: Element, id: string) => node.querySelector(`[data-testid="${id}"]`);

/** A reachable computer whose queue answers when, and as, the test says. */
function computerWithQueue() {
  const queue = Promise.withResolvers<Response>();
  const posted: Array<string> = [];
  const { state, transport } = computer();
  state.away = false;
  return {
    posted,
    queue,
    transport: {
      hostId,
      authenticatedFetch: async (input) => {
        if (input.method === "POST") posted.push(input.path);
        return input.path === "/api/thread-message-queue"
          ? (await queue.promise).clone()
          : transport.authenticatedFetch(input);
      },
    } satisfies MobileRemoteTransport,
  };
}

it("reviews a move from the composer without steering or queuing it behind a running turn", async () => {
  await leaveFolderThread();
  workReads.turns = [runningTurn];
  const destination = "88888888-8888-4888-8888-888888888888";
  const commands: unknown[] = [];
  const posts: string[] = [];
  const { root } = await openScreen({
    hostId,
    authenticatedFetch: async ({ method, path, body }) => {
      if (method === "POST") posts.push(path);
      if (path === "/api/thread-message-queue")
        return Response.json({
          status: "ready",
          snapshot: { scope: { mode: "work", threadId }, version: 1, paused: false, items: [] },
        });
      if (path === "/api/thread-move-requests/transfer") {
        const command = JSON.parse(String(body));
        commands.push(command);
        return Response.json(
          command.kind === "inspect"
            ? { status: "available", computers: [{ name: "Office Mac", memberId: destination }] }
            : { status: "refused", message: "Finish the turn before moving." },
        );
      }
      return new Response("{}", { status: 404 });
    },
  });
  const draft = 'Hi need to reboot this mac, please move this thread to @"Office Mac" and continue';
  try {
    posts.length = 0;
    commands.length = 0;
    await act(async () => context.composer.onChangeText?.(draft));
    await act(async () => context.composer.onSubmit?.());
    expect(commands).toEqual([
      { kind: "inspect", threadId },
      { kind: "preview", threadId, destination },
    ]);
    expect(posts).not.toContain("/api/thread-message-queue/commands");
    expect(posts).not.toContain("/api/work/turns");
    expect(context.composer.value).toBe(draft);
  } finally {
    await act(async () => context.composer.onChangeText?.(""));
    act(() => root.unmount());
  }
});

it("leaves the field open, and sends nothing, until a running turn's queue has answered", async () => {
  await leaveFolderThread();
  workReads.turns = [runningTurn];
  const { posted, queue, transport } = computerWithQueue();
  const { node, root } = await openScreen(transport);
  try {
    expect(transcriptCalls.at(-1)?.awaitingLiveRead).toBe(false);
    const field = composerField(node);
    expect(field?.getAttribute("data-editable")).toBe("true");
    expect(field?.getAttribute("data-busy-closed")).toBe("false");
    expect(field?.getAttribute("data-send-held")).toBe("true");
    await act(async () => context.composer.onChangeText?.("And the docs"));
    await act(async () => context.composer.onSubmit?.());
    await act(async () => context.shortcuts.send?.());
    expect(posted.filter((path) => path === "/api/work/turns")).toEqual([]);

    await act(async () =>
      queue.resolve(
        Response.json({
          status: "ready",
          snapshot: { scope: { mode: "work", threadId }, version: 1, paused: false, items: [] },
        }),
      ),
    );
    expect(field?.getAttribute("data-busy-closed")).toBe("false");
    expect(field?.getAttribute("data-send-held")).toBe("false");
    await act(async () => context.composer.onSubmit?.());
    expect(posted.filter((path) => path === "/api/work/turns")).toEqual([]);
    expect(posted).toContain("/api/thread-message-queue/commands");
  } finally {
    await act(async () => context.composer.onChangeText?.(""));
    act(() => root.unmount());
  }
});

it("uses only the queue for a follow-up in a folder thread and Send now while an approval waits", async () => {
  await leaveFolderThread();
  workReads.turns = [runningTurn];
  const messageId = "60000000-0000-4000-8000-000000000005";
  const snapshot = {
    scope: { mode: "work", threadId },
    version: 1,
    paused: false,
    items: [
      {
        messageId,
        status: "queued",
        revision: 0,
        createdAt: runningTurn.acceptedAt,
        payload: { mode: "work", prompt: "Check the tests" },
      },
    ],
  };
  const posted: Array<unknown> = [];
  const { node, root } = await openScreen({
    hostId,
    authenticatedFetch: async ({ method, path, body }) => {
      if (method === "POST") posted.push(JSON.parse(String(body)));
      if (path === "/api/thread-message-queue") return Response.json({ status: "ready", snapshot });
      if (path === "/api/work/requests") {
        return Response.json({
          requests: [
            {
              requestId: "11111111-1111-4111-8111-111111111111",
              projectId: "22222222-2222-4222-8222-222222222222",
              threadId,
              providerInstanceId: "33333333-3333-4333-8333-333333333333",
              providerSessionId: "55555555-5555-4555-8555-555555555555",
              providerRequestId: "provider-req-1",
              detail: {
                kind: "approval",
                action: "write-file",
                description: "Save brief.md.",
                answers: { reason: true },
              },
              status: "pending",
              requestedAt: runningTurn.acceptedAt,
              version: 1,
            },
          ],
        });
      }
      return new Response("{}", { status: 403 });
    },
  });
  try {
    const sendNow = node.querySelector<HTMLElement>(
      `[data-testid="mobile-thread-queue-send-now-${messageId}"]`,
    );
    expect(sendNow).not.toBeNull();
    // Opening the screen also uses POST to read the workspace and overview.
    // From here every request must be a queue command, including on refusal.
    posted.length = 0;
    await act(async () => sendNow?.click());
    await act(async () => context.composer.onChangeText?.("And the docs"));
    await act(async () => context.composer.onSubmit?.());
    expect(posted).toMatchObject([
      { kind: "send-now", messageId, expectedVersion: 1 },
      { kind: "enqueue", payload: { mode: "work", prompt: "And the docs" } },
    ]);
    // The host refused both commands, so the original queue and draft stay.
    expect(node.textContent).toContain("Check the tests");
    expect(context.composer.value).toBe("And the docs");
  } finally {
    await act(async () => context.composer.onChangeText?.(""));
    act(() => root.unmount());
  }
});

it("reads a running folder turn again and again only while its live frames do not come", async () => {
  const { state, transport } = computer();
  state.away = false;
  workReads.turns = [{ turnId: "turn-live", requestId: "request-live", status: "running" }];
  const withoutFeed = await openScreen(transport, { health: "ready" });
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(workReads.count).toBeGreaterThan(3);
  await act(async () => withoutFeed.root.unmount());

  workReads.count = 0;
  workReads.liveCursor = 4;
  const { root } = await openScreen(transport, { health: "ready" });
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(workReads.count).toBe(1);
  await act(async () => root.unmount());
});

it("reads a running turn of a computer without the live feed only while its screen is in front", async () => {
  const { state, transport } = computer();
  state.away = false;
  workReads.turns = [{ turnId: "turn-live", requestId: "request-live", status: "running" }];
  const { root, reach } = await openScreen(transport, { health: "ready" });
  await reach("ready", false);
  const read = workReads.count;
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(workReads.count).toBe(read);
  await reach("ready", true);
  await act(async () => vi.advanceTimersByTimeAsync(5_000));
  expect(workReads.count).toBeGreaterThan(read);
  await act(async () => root.unmount());
});

it("closes the field for a running turn once the computer says its queue is not for this phone", async () => {
  await leaveFolderThread();
  workReads.turns = [runningTurn];
  const { queue, transport } = computerWithQueue();
  const { node, root } = await openScreen(transport);
  try {
    await act(async () => queue.resolve(new Response("{}", { status: 403 })));
    expect(composerField(node)?.getAttribute("data-editable")).toBe("false");
  } finally {
    act(() => root.unmount());
  }
});

it("takes a failed first read's words off the page once a quiet read lands", async () => {
  const { state, transport } = computer();
  const { node, root } = await openScreen(transport, { health: "ready" });
  try {
    expect(node.textContent).toContain("Could not load the thread.");
    state.away = false;
    await returnToApp();
    expect(transcriptCalls.at(-1)?.folderTurns).toEqual(workReads.turns);
    expect(node.textContent).not.toContain("Could not load the thread.");
  } finally {
    act(() => root.unmount());
  }
});

it("opens the page again once a computer that refused it answers for it", async () => {
  await leaveFolderThread();
  let refuses = true;
  const { state, transport } = computer();
  state.away = false;
  const { node, root } = await openScreen({
    hostId,
    authenticatedFetch: async (input) => {
      if (refuses) throw new MobileInboxFailure("rejected", "Access refused.");
      return transport.authenticatedFetch(input);
    },
  });
  try {
    expect(node.textContent).toContain("Access refused.");
    refuses = false;
    await returnToApp();
    expect(node.textContent).not.toContain("Access refused.");
    expect(transcriptCalls.at(-1)?.awaitingLiveRead).toBe(false);
    expect(composerField(node)?.getAttribute("data-editable")).toBe("true");
  } finally {
    act(() => root.unmount());
  }
});

it("takes back why a message was not kept for later once it is", async () => {
  context.lastStanding = { actsAsHostPerson: true, accessLevel: "full" };
  const { node, root } = await openScreen(undefined);
  try {
    await act(async () => context.composer.onChangeText?.("Send this when it is back"));
    context.outboxRefusal = "The phone keeps no more messages.";
    await act(async () => context.composer.onSubmit?.());
    expect(node.textContent).toContain("The phone keeps no more messages.");
    context.outboxRefusal = undefined;
    await act(async () => context.composer.onSubmit?.());
    expect(context.composer.value).toBe("");
    expect(node.textContent).not.toContain("The phone keeps no more messages.");
  } finally {
    act(() => root.unmount());
  }
});

it("keeps an unsent suggestion after the words already written, on screen or after leaving", async () => {
  const { transport, state } = computer();
  state.away = false;
  const first = await openScreen(transport);
  await act(async () => context.composer.onChangeText?.("Check the tests"));
  await act(async () => context.seedDraft?.("Then the docs", undefined));
  expect(context.composer.value).toBe("Check the tests\n\nThen the docs");
  act(() => first.root.unmount());
  // The computer answers for the suggestion once the person has left.
  context.seedDraft?.("And the changelog", undefined);
  const { root } = await openScreen(transport);
  try {
    expect(context.composer.value).toBe("Check the tests\n\nThen the docs\n\nAnd the changelog");
  } finally {
    await act(async () => context.composer.onChangeText?.(""));
    act(() => root.unmount());
  }
});

it("lists a thread's images and Canvases as a turn starts or ends, and not with every frame", async () => {
  const view = (lastSequence: number, outcome: string) => ({
    thread: { id: threadId, version: 1, modelId: "model", providerInstanceId: "provider" },
    turns: [
      { id: "turn", createdAt: "2026-12-13T10:00:00.000Z", attempts: [{ id: "a", outcome }] },
    ],
    workItems: [],
    messages: [],
    lastSequence,
  });
  context.folderlessTail.mockResolvedValue({ view: view(1, "streaming"), hasEarlier: false });
  const reads: Array<string> = [];
  const { transport, state } = computer();
  state.away = false;
  const { root } = await openScreen(
    {
      hostId,
      authenticatedFetch: async (input) => {
        reads.push(input.path);
        return transport.authenticatedFetch(input);
      },
    },
    { selected: textThreadRow },
  );
  const lists = () =>
    ["/api/image/jobs", "/api/canvas/thread-reference-cards"].map(
      (list) => reads.filter((path) => path.split("?")[0] === list).length,
    );
  try {
    const opened = lists();
    expect(Math.min(...opened)).toBeGreaterThan(0);
    for (const sequence of [2, 3, 4])
      await act(async () => context.streamFrame?.(view(sequence, "streaming")));
    expect(lists()).toEqual(opened);
    await act(async () => context.streamFrame?.(view(5, "completed")));
    expect(lists()).toEqual(opened.map((count) => count + 1));
  } finally {
    act(() => root.unmount());
  }
});

it("says a lost connection once, and nothing while another page covers the thread", async () => {
  const { transport, state } = computer();
  state.away = false;
  const { node, root, reach } = await openScreen(transport);
  try {
    expect(context.said).toEqual([]);
    await reach("unavailable", false);
    expect(strip(node, "mobile-thread-connection-status")).not.toBeNull();
    await reach("unavailable");
    expect(context.said).toEqual([]);
    await reach("ready");
    await reach("unavailable");
    await reach("unavailable", false);
    await reach("unavailable");
    expect(context.said).toHaveLength(1);
    expect(context.said[0]).toContain("Studio");
  } finally {
    act(() => root.unmount());
  }
});
