// @vitest-environment jsdom
import { act, createElement, forwardRef, useImperativeHandle, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadScreen } from "./ThreadScreen";

const harness = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    scrollToEndCalls: 0,
    scrollToIndexCalls: [] as Array<number>,
    onToggleInspector: undefined as undefined | (() => void),
    onOpenBrowserView: undefined as undefined | (() => void),
    latestComposerValue: "",
    latestComposerOnChange: undefined as undefined | ((value: string) => void),
    pendingAttachments: [{ id: "att-1", displayName: "spec.pdf" }],
    threadChangedCount: 0,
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
    },
    ref,
  ) {
    useImperativeHandle(ref, () => ({
      scrollToEnd: () => {
        harness.scrollToEndCalls += 1;
      },
      scrollToIndex: (opts: { readonly index: number }) => {
        harness.scrollToIndexCalls.push(opts.index);
      },
    }));
    harness.shownSurface = "chat";
    return createElement("div", { "data-testid": "mock-legend-list" }, props.ListHeaderComponent);
  }),
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock("../navigation/ScreenHeader", () => ({
  ScreenHeader: (props: {
    readonly actions?: ReadonlyArray<{ readonly testID?: string; readonly onPress: () => void }>;
  }) => {
    harness.onToggleInspector = props.actions?.find(
      (action) => action.testID === "mobile-thread-inspector-toggle",
    )?.onPress;
    return null;
  },
}));

vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({
    environment: { kind: "live", offlineDemo: false },
    transportForHost: () => ({ hostId: "h1", authenticatedFetch: vi.fn() }),
    hosts: [{ hostId: "h1", label: "Mac", origin: "https://mac.local", hostKeyFingerprint: "fp" }],
    health: [{ hostId: "h1", kind: "ready" }],
    hub: { supervisorForOrigin: () => undefined },
    fullAccessWarnings: { acknowledged: async () => true, acknowledge: async () => undefined },
  }),
}));

vi.mock("./MobileThreadsContext", async () => {
  const { createThreadDrafts } = await import("./threadDrafts");
  const drafts = createThreadDrafts();
  return {
    useMobileThreads: () => ({
      drafts,
      lastStanding: () => ({ accessLevel: "full", actsAsHostPerson: true }),
      noteStanding: () => undefined,
      projectName: () => "Octant",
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
  usePlacementHostModels: () => ({ options: [], providerDirectory: [] }),
}));

vi.mock("./useRemoteSessionStanding", () => ({
  useRemoteSessionStanding: () => ({ accessLevel: "full", actsAsHostPerson: true }),
}));

vi.mock("../voice/useVoiceDictation", () => ({
  useVoiceDictation: () => undefined,
}));

vi.mock("./thread/useThreadReplyDetail", () => ({
  useThreadReplyDetail: () => "low",
}));

vi.mock("../agents/useThreadSubagents", () => ({
  useThreadSubagents: () => ({
    subagents: [],
    liveTasks: [],
    truncated: false,
    refresh: () => undefined,
  }),
}));

vi.mock("./thread/useTurnControl", () => ({
  useTurnControl: () => ({
    queue: undefined,
    pending: false,
    stop: undefined,
    queueMessage: async () => undefined,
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

vi.mock("./thread/useChatThread", () => ({
  useChatThread: () => ({
    view: {
      thread: { id: "t-chat", version: 1, providerInstanceId: "p", modelId: "m" },
      turns: [
        { id: "turn-1", userMessageRef: { contentId: "m1" }, createdAt: "2026-11-27T10:00:00Z" },
        { id: "turn-2", userMessageRef: { contentId: "m2" }, createdAt: "2026-11-27T10:01:00Z" },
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

vi.mock("./thread/useWorkThread", () => ({
  useWorkThread: () => ({
    thread: {
      id: "t-work",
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
    live: false,
    refresh: async () => undefined,
    sendFollowUp: async () => undefined,
    pendingAttachments: harness.pendingAttachments,
    attach: async () => undefined,
    pasteImage: async () => undefined,
    receiveStagedAttachments: () => undefined,
    attachmentsSent: () => undefined,
  }),
}));

vi.mock("./thread/useCodeThread", () => ({
  useCodeThread: () => ({
    policy: "full-access",
    thread: {
      id: "t-code",
      projectId: "proj-1",
      checkoutId: "chk-1",
      version: 1,
      providerInstanceId: "p",
      modelId: "m",
    },
    conversation: {
      hasEarlier: false,
      hasLater: harness.codeHasLater,
      turns: [
        {
          operationId: "op-1",
          prompt: "one",
          assistant: [],
          status: "completed",
          startedAt: "2026-11-27T10:00:00Z",
          updatedAt: "2026-11-27T10:00:05Z",
          routines: [],
          toolCalls: [],
        },
        {
          operationId: "op-2",
          prompt: "two",
          assistant: [],
          status: "completed",
          startedAt: "2026-11-27T10:01:00Z",
          updatedAt: "2026-11-27T10:01:05Z",
          routines: [],
          toolCalls: [],
        },
      ],
    },
    turns: [],
    live: false,
    rereads: false,
    looksForNewTurn: false,
    noticeTurnStartedElsewhere: async () => undefined,
    refresh: async () => undefined,
    jumpToLatest: async () => undefined,
    sendFollowUp: async () => undefined,
    threadModel: undefined,
    pendingAttachments: harness.pendingAttachments,
    attach: async () => undefined,
    pasteImage: async () => undefined,
    receiveStagedAttachments: () => undefined,
    attachmentsSent: () => undefined,
  }),
}));

vi.mock("./thread/ThreadTranscript", () => ({
  useThreadTranscriptRows: (input: { readonly focus?: { readonly turnId: string } }) => [
    {
      key: "r0",
      focused:
        input.focus?.turnId === "turn-1" ||
        input.focus?.turnId === "work-1" ||
        input.focus?.turnId === "op-1",
      node: null,
    },
    {
      key: "r1",
      focused:
        input.focus?.turnId === "turn-2" ||
        input.focus?.turnId === "work-2" ||
        input.focus?.turnId === "op-2",
      node: null,
    },
  ],
}));

vi.mock("../ui/FloatingComposer", () => ({
  FloatingComposer: (props: {
    readonly value?: string;
    readonly onChangeText?: (value: string) => void;
  }) => {
    harness.latestComposerValue = props.value ?? "";
    harness.latestComposerOnChange = props.onChangeText;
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
vi.mock("../surfaces/AgentProposalCards", () => ({
  MemoryProposalCard: () => null,
  RoutineProposalCard: () => null,
}));
vi.mock("../surfaces/NativeHarnessSessionPanel", () => ({ NativeHarnessSessionPanel: () => null }));
vi.mock("../surfaces/ServiceOfferCard", () => ({ ServiceOfferCard: () => null }));
vi.mock("../surfaces/WorkRequestCards", () => ({ WorkRequestCards: () => null }));
vi.mock("../surfaces/PendingQuestionCards", () => ({ PendingQuestionCards: () => null }));
vi.mock("../review/CoordinatorProposalsPanel", () => ({ CoordinatorProposalsPanel: () => null }));
vi.mock("../review/PullRequestReviewPanel", () => ({ PullRequestReviewPanel: () => null }));
vi.mock("../review/ThreadRoutinesPanel", () => ({ ThreadRoutinesPanel: () => null }));
vi.mock("../surfaces/CanvasHtmlImportSheet", () => ({ CanvasHtmlImportSheet: () => null }));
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
vi.mock("../ui/BottomSheet", () => ({ BottomSheet: () => null }));
vi.mock("../ui/RewindSheet", () => ({ RewindSheet: () => null }));
vi.mock("../ui/AttachSourceSheet", () => ({ AttachSourceSheet: () => null }));
vi.mock("../ui/ModelPickerSheet", () => ({ ModelPickerSheet: () => null }));
vi.mock("../ui/KeyboardRoom", () => ({
  KeyboardRoom: (props: { readonly children: ReactNode }) =>
    createElement("div", null, props.children),
}));

const ROWS: Readonly<Record<"chat" | "work" | "code", MobileInboxRow>> = {
  chat: {
    hostId: "h1",
    mode: "chat",
    threadId: "t-chat",
    title: "Chat thread",
    status: "active",
    freshness: "",
  },
  work: {
    hostId: "h1",
    mode: "work",
    threadId: "t-work",
    title: "Work thread",
    status: "active",
    freshness: "",
  },
  code: {
    hostId: "h1",
    mode: "code",
    threadId: "t-code",
    title: "Code thread",
    status: "active",
    freshness: "",
  },
};

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  harness.scrollToEndCalls = 0;
  harness.scrollToIndexCalls = [];
  harness.onToggleInspector = undefined;
  harness.onOpenBrowserView = undefined;
  harness.latestComposerValue = "";
  harness.latestComposerOnChange = undefined;
  harness.codeHasLater = false;
  harness.shownSurface = "chat";
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
});

async function renderThread(props: {
  readonly mode: "chat" | "work" | "code";
  readonly focusTurnId?: string;
  readonly focusNonce?: number;
}) {
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(ThreadScreen, {
          selected: ROWS[props.mode],
          onOpenThread: () => undefined,
          focusTurnId: props.focusTurnId,
          focusNonce: props.focusNonce,
        }),
      }),
    );
  });
}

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
});
