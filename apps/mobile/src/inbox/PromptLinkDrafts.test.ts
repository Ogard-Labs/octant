// @vitest-environment jsdom
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileCheckoutCreationFailure, type MobileRemoteTransport } from "@octant/client-runtime";
import { decodeCodeDeliveryTarget } from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import type { MobilePromptLinkTarget } from "../notifications/deepLinks";
import { MobileThreadsProvider } from "./MobileThreadsContext";
import { NewThreadProvider, useNewThread, useNewThreadPage } from "./NewThreadContext";
import { liveThreadDrafts } from "./threadDrafts";

const projectAId = "20000000-0000-4000-8000-000000000021";
const projectBId = "20000000-0000-4000-8000-000000000022";
const projectEnterpriseId = "20000000-0000-4000-8000-000000000023";

const {
  listInbox,
  checkoutProjects,
  folderProjects,
  modelsState,
  discardPickedCopy,
  pasteImage,
  attachControls,
  modelPickerControls,
  createTextMock,
  createCheckoutMock,
  createFolderMock,
  createScratchMock,
  uploadAttachmentsMock,
} = vi.hoisted(() => ({
  listInbox: vi.fn(async () => ({ rows: [] })),
  checkoutProjects: vi.fn(async () => [
    {
      projectId: "20000000-0000-4000-8000-000000000021",
      name: "Alpha",
      connectedRepository: "ogard-labs/alpha",
    },
    {
      projectId: "20000000-0000-4000-8000-000000000024",
      name: "ogard-labs/beta",
    },
    {
      projectId: "20000000-0000-4000-8000-000000000025",
      name: "ogard-labs/unconnected",
    },
    {
      projectId: "20000000-0000-4000-8000-000000000022",
      name: "Beta",
      connectedRepository: "ogard-labs/beta",
    },
    {
      projectId: "20000000-0000-4000-8000-000000000023",
      name: "Beta Enterprise",
      connectedRepository: "ogard-labs/beta",
      connectedRepositoryHost: "github.example.com",
    },
  ]),
  folderProjects: vi.fn(async () => []),
  modelsState: {
    value: {
      options: [
        {
          id: "10000000-0000-4000-8000-000000000001::gpt-5",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "gpt-5",
          label: "GPT-5",
          detail: "OpenAI",
          driverKind: "codex",
          attachmentModalities: ["image"],
          settings: [
            {
              id: "reasoningEffort",
              displayName: "Reasoning effort",
              kind: "selection" as const,
              values: ["low", "high"],
            },
          ],
        },
        {
          id: "10000000-0000-4000-8000-000000000002::sonnet",
          providerInstanceId: "10000000-0000-4000-8000-000000000002",
          modelId: "sonnet",
          label: "Sonnet",
          detail: "Anthropic",
          driverKind: "claude",
          attachmentModalities: ["image"],
          settings: [
            {
              id: "reasoningEffort",
              displayName: "Reasoning effort",
              kind: "selection" as const,
              values: ["medium", "high"],
            },
          ],
        },
      ],
      providerDirectory: [],
      loading: false,
      loaded: true,
      error: undefined,
      refresh: async () => undefined,
    },
  },
  discardPickedCopy: vi.fn(),
  pasteImage: vi.fn(async () => ({
    status: "picked" as const,
    displayName: "diagram.png",
    mediaType: "image/png",
    bytes: new Uint8Array([1, 2, 3]),
  })),
  attachControls: {
    onPasteImage: undefined as (() => void) | undefined,
  },
  modelPickerControls: {
    onChangeValue: undefined as ((optionId: string, value: string | undefined) => void) | undefined,
    values: {} as Record<string, string>,
  },
  createTextMock: vi.fn(),
  createCheckoutMock: vi.fn(),
  createFolderMock: vi.fn(),
  createScratchMock: vi.fn().mockResolvedValue({
    status: "created",
    project: { projectId: "scratch", root: "/tmp/scratch", origin: "scratch" },
  }),
  uploadAttachmentsMock: vi.fn(
    async (_input: { readonly items: ReadonlyArray<{ readonly displayName: string }> }) => ({
      status: "ok" as const,
      uploaded: [{ id: "att-1" }],
    }),
  ),
}));

vi.mock("../outbox/OutboxContext", () => ({
  OutboxProvider: (props: { readonly children: unknown }) => props.children,
  useOutbox: () => ({ waitingFor: () => [] }),
  useOutboxIfAny: () => undefined,
}));
vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  listAllHostsMobileInbox: listInbox,
  fetchMobileFolderProjects: folderProjects,
  fetchMobileCheckoutProjects: checkoutProjects,
  createMobileTextThreadWithFirstTurn: createTextMock,
  createMobileScratchProject: createScratchMock,
  createMobileFolderThreadWithFirstTurn: createFolderMock,
  createMobileCheckoutThreadWithFirstTurn: createCheckoutMock,
}));
vi.mock("./thread/uploadThreadAttachment", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./thread/uploadThreadAttachment")>()),
  uploadStagedThreadAttachments: uploadAttachmentsMock,
}));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));
vi.mock("../session/usePlacementHostModels", () => ({
  usePlacementHostModels: () => modelsState.value,
}));
vi.mock("../ui/AttachSourceSheet", () => ({
  AttachSourceSheet: (props: { readonly onPasteImage?: () => void }) => {
    attachControls.onPasteImage = props.onPasteImage;
    return null;
  },
}));
vi.mock("../ui/ModelPickerSheet", () => ({
  ModelPickerSheet: (props: {
    readonly onChangeValue?: (optionId: string, value: string | undefined) => void;
    readonly values?: Record<string, string>;
  }) => {
    modelPickerControls.onChangeValue = props.onChangeValue;
    modelPickerControls.values = props.values ?? {};
    return null;
  },
}));
vi.mock("../voice/useVoiceDictation", () => ({ useVoiceDictation: () => undefined }));
vi.mock("./thread/pickAttachment", () => ({
  pickAttachment: async () => ({
    status: "picked",
    uri: "file:///tmp/attached-photo.png",
    fileName: "attached-photo.png",
    mediaType: "image/png",
  }),
  pasteClipboardImage: pasteImage,
  discardPickedCopy,
}));

const hostId = "11111111-1111-4111-8111-111111111111";
const standing = {
  deviceId: "33333333-3333-4333-8333-333333333333",
  deviceLabel: "Phone",
  origin: "https://mac.example.test",
  credentialGeneration: 1,
  createdAt: "2026-11-23T00:00:00.000Z",
  expiresAt: "2026-12-23T00:00:00.000Z",
  lastSeenAt: "2026-11-23T07:00:00.000Z",
  state: "active",
  actsAsHostPerson: true,
  accessLevel: "full" as const,
};
const hostTransport: MobileRemoteTransport = {
  hostId,
  authenticatedFetch: vi.fn(async () => Response.json(standing)),
};
const mockSession = {
  environment: { kind: "live" },
  hosts: [{ hostId, label: "Mac", hostKeyFingerprint: "fp", keyId: "k" }],
  hostsLoaded: true,
  health: [{ hostId, label: "Mac", kind: "ready" }],
  placementHostId: hostId,
  inboxHostFilter: "all",
  setInboxHostFilter: vi.fn(),
  setPlacementHostId: vi.fn(),
  refreshHosts: vi.fn(),
  transport: hostTransport,
  transports: [hostTransport],
  transportForHost: (): MobileRemoteTransport | undefined => hostTransport,
};
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => mockSession,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

const roots: Root[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
  // The New thread message is kept for the next page, as on the phone; each test starts without one.
  liveThreadDrafts.keepOnly(() => false);
  vi.clearAllMocks();
});

function Probe(props: {
  readonly onPage: (page: ReturnType<typeof useNewThreadPage>) => void;
  readonly onActions?: (actions: ReturnType<typeof useNewThread>) => void;
}) {
  props.onPage(useNewThreadPage());
  props.onActions?.(useNewThread());
  return null;
}

async function mount(children: ReactNode): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(
        SafeAreaProvider,
        {
          initialMetrics: {
            frame: { x: 0, y: 0, width: 390, height: 844 },
            insets: { top: 0, left: 0, right: 0, bottom: 0 },
          },
        },
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(MobileThreadsProvider, { children }),
        }),
      ),
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return container;
}

describe("prompt links in NewThreadContext", () => {
  it("keeps the current draft's files out of a pull request start", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let actions: ReturnType<typeof useNewThread> | undefined;
    await mount(
      createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
          onActions: (next) => {
            actions = next;
          },
        }),
      }),
    );
    await act(async () => {
      page?.onChangePrompt("Compare these train times");
      attachControls.onPasteImage?.();
    });
    const held = page?.attachments.held;
    expect(held).toHaveLength(1);
    await act(async () =>
      actions?.startCheckoutThreadFromPullRequest({
        hostId,
        projectId: projectAId,
        repositoryOwner: "example",
        repositoryName: "alpha",
        number: 42,
        title: "Review the patch",
        headBranch: "changes",
        baseBranch: "main",
      }),
    );
    expect(page?.attachments.held).toEqual([]);
    expect(page?.savedDrafts[0]?.attachmentCount).toBe(1);
    await act(async () => page?.savedDrafts[0]?.onRestore());
    expect(page?.prompt).toBe("Compare these train times");
    expect(page?.attachments.held).toEqual(held);
    expect(uploadAttachmentsMock).not.toHaveBeenCalled();
  });

  it("refreshes Projects after adding a folder on the selected computer without sending the draft", async () => {
    checkoutProjects.mockResolvedValueOnce([
      { projectId: projectAId, name: "Alpha", connectedRepository: "ogard-labs/alpha" },
    ]);
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let actions: ReturnType<typeof useNewThread> | undefined;
    await mount(
      createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
          onActions: (next) => {
            actions = next;
          },
        }),
      }),
    );
    expect(page?.projects.some((p) => p.id === projectBId)).toBe(false);
    await act(async () => page?.onChangePrompt("Keep this in the first draft"));
    await act(async () =>
      actions?.startCheckoutThreadFromProject({ hostId, projectId: projectBId }),
    );
    expect(page?.selectedHostId).toBe(hostId);
    expect(page?.selectedProjectId).toBe(projectBId);
    expect(page?.projects.some((p) => p.id === projectBId)).toBe(true);
    expect(page?.sourceIssue).toBeUndefined();
    expect(page?.prompt).toBe("");
    expect(createCheckoutMock).not.toHaveBeenCalled();
  });

  it("starts a checkout thread from an issue in its repository's Project, and only while it is named", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let actions: ReturnType<typeof useNewThread> | undefined;
    await mount(
      createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
          onActions: (next) => {
            actions = next;
          },
        }),
      }),
    );
    const issue = {
      issueContext: { owner: "ogard-labs", name: "beta", number: 412 },
    } as never;
    const start = () =>
      act(async () =>
        actions?.startCheckoutThreadFromIssue({
          hostId,
          reference: "Ogard-Labs/beta#412",
          title: "Sync stops after sleep",
          issue,
          repository: "Ogard-Labs/beta",
        }),
      );
    await start();
    expect(page?.mode).toBe("code");
    expect(page?.prompt).toBe("Work on Ogard-Labs/beta#412: Sync stops after sleep");
    expect(page?.selectedProjectId).toBe(projectBId);
    expect(page?.sourceLabel).toBe("Issue Ogard-Labs/beta#412");
    expect(page?.sourceIssue).toEqual({
      hostId,
      issue: { forge: "github", owner: "ogard-labs", name: "beta", number: 412 },
    });
    expect(createCheckoutMock).not.toHaveBeenCalled();
    createCheckoutMock.mockResolvedValueOnce({ mode: "code", threadId: "first", hostId });
    await act(async () => page?.onSubmit());
    expect(createCheckoutMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        issue,
        project: expect.objectContaining({ projectId: projectBId }),
      }),
    );
    // The issue went with that thread; the next one starts without it.
    expect(page?.sourceLabel).toBeUndefined();
    await start();
    await act(async () => page?.onRemoveSource());
    expect(page?.sourceLabel).toBeUndefined();
    createCheckoutMock.mockResolvedValueOnce({ mode: "code", threadId: "second", hostId });
    await act(async () => page?.onSubmit());
    expect(createCheckoutMock).toHaveBeenCalledTimes(2);
    expect(createCheckoutMock.mock.calls[1]?.[0]).not.toHaveProperty("issue");
  });

  async function mountCheckoutDraft() {
    let page: ReturnType<typeof useNewThreadPage>;
    let actions: ReturnType<typeof useNewThread>;
    let triggerLink: (link: MobilePromptLinkTarget) => void;
    let rerender: () => void;
    const retry = {
      threadId: "trip",
      operationId: "first",
      sessionId: "session",
      deliveryTarget: decodeCodeDeliveryTarget({
        branchIntent: "main",
        remoteName: "origin",
        proposedBaseRepository: "example/trip",
        proposedBaseBranch: "main",
        outcomeKind: "local-implementation",
        confirmedAt: "2026-12-12T12:00:00.000Z",
      }),
    } as const;
    function Harness() {
      const [, update] = useState(0);
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      rerender = () => update((value) => value + 1);
      triggerLink = setLink;
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => setLink(undefined),
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
          onActions: (next) => {
            actions = next;
          },
        }),
      });
    }
    await mount(createElement(Harness));
    return {
      get page() {
        return page;
      },
      reopen: () => act(async () => actions.openNewThread()),
      link: (link: MobilePromptLinkTarget) => act(async () => triggerLink(link)),
      rerender: () => act(async () => rerender()),
      retry,
      async loseReply() {
        createCheckoutMock.mockRejectedValueOnce(
          new MobileCheckoutCreationFailure("unavailable", "Offline", retry),
        );
        await act(async () => page.onSubmit());
        expect(page.error).toBe("Offline");
      },
      async send() {
        createCheckoutMock.mockResolvedValueOnce({ mode: "code", threadId: "trip", hostId });
        await act(async () => page.onSubmit());
      },
    };
  }

  it("reconciles the same scratch thread after a transport reconnects", async () => {
    const original = mockSession.transportForHost;
    try {
      const draft = await mountCheckoutDraft();
      await act(async () => draft.page.onChangePrompt("Plan a trip"));
      await draft.loseReply();
      const next = { ...hostTransport };
      mockSession.transportForHost = () => next;
      await draft.rerender();
      await draft.send();
      expect(createScratchMock).toHaveBeenCalledTimes(1);
      expect(createCheckoutMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          transport: next,
          retry: expect.objectContaining(draft.retry),
        }),
      );
    } finally {
      mockSession.transportForHost = original;
    }
  });

  it("keeps a displaced first send while its paired computer is offline", async () => {
    const original = mockSession.transportForHost;
    try {
      const draft = await mountCheckoutDraft();
      await act(async () => draft.page.onChangePrompt("Plan a trip"));
      await draft.loseReply();
      mockSession.transportForHost = () => undefined;
      await draft.rerender();
      await draft.link({ mode: "work", prompt: "Plan a menu", removedHiddenChars: 0 });
      await act(async () => draft.page.pendingPromptLink?.onReplace());
      mockSession.transportForHost = original;
      await draft.rerender();
      await act(async () => draft.page.savedDrafts[0]?.onRestore());
      await draft.send();
      expect(createScratchMock).toHaveBeenCalledTimes(1);
      expect(createCheckoutMock.mock.calls[1]?.[0]).toMatchObject({
        prompt: "Plan a trip",
        retry: draft.retry,
      });
    } finally {
      mockSession.transportForHost = original;
    }
  });

  it("keeps the original checkout when the Project default changes during a retry", async () => {
    const original = mockSession.transportForHost;
    try {
      const draft = await mountCheckoutDraft();
      await draft.link({
        mode: "code",
        prompt: "Check the release",
        projectId: projectAId,
        removedHiddenChars: 0,
      });
      expect(draft.page.checkout?.workspace).toBe("current-checkout");
      await draft.loseReply();
      expect(createCheckoutMock.mock.calls[0]?.[0]).not.toHaveProperty("workspace");
      const projects = await checkoutProjects();
      checkoutProjects.mockResolvedValueOnce(
        projects.map((project) => ({ ...project, newThreadWorkspace: "managed-worktree" })),
      );
      const next = { ...hostTransport };
      mockSession.transportForHost = () => next;
      await draft.rerender();
      expect(draft.page.checkout?.workspace).toBe("current-checkout");
      await draft.send();
      expect(createCheckoutMock.mock.calls[1]?.[0]).toMatchObject({
        workspace: "current-checkout",
        retry: draft.retry,
      });
    } finally {
      mockSession.transportForHost = original;
    }
  });

  it("reopens a scratch send with its original model, folder and operation", async () => {
    const draft = await mountCheckoutDraft();
    await draft.link({
      mode: "work",
      prompt: "Plan a trip",
      model: "sonnet",
      removedHiddenChars: 0,
    });
    await act(async () => modelPickerControls.onChangeValue?.("reasoningEffort", "high"));
    await draft.loseReply();
    await draft.reopen();
    expect(draft.page.modelLabel).toBe("Sonnet · High");
    expect(draft.page.projectLabel).toBe("No Project");
    expect(createCheckoutMock).toHaveBeenCalledTimes(1);
    await draft.send();
    expect(createScratchMock).toHaveBeenCalledTimes(1);
    expect(createCheckoutMock.mock.calls[1]?.[0]).toMatchObject({
      prompt: "Plan a trip",
      project: createCheckoutMock.mock.calls[0]?.[0].project,
      modelId: "sonnet",
      modelOptionValues: { reasoningEffort: "high" },
      retry: draft.retry,
    });
    await draft.reopen();
    expect(draft.page.modelLabel).toBe("GPT-5");
    await act(async () => draft.page.onChangePrompt("Plan a trip"));
    await draft.send();
    expect(createScratchMock).toHaveBeenCalledTimes(2);
    expect(createCheckoutMock.mock.calls[2]?.[0]).not.toHaveProperty("retry");
  });

  it("keeps the pending operation when the same link reopens with model hints", async () => {
    const draft = await mountCheckoutDraft();
    const link = {
      mode: "work",
      prompt: "Plan a trip",
      model: "sonnet",
      removedHiddenChars: 0,
    } as const;
    await draft.link(link);
    await draft.loseReply();
    await draft.link(link);
    expect(draft.page.pendingPromptLink).toBeDefined();
    await act(async () => draft.page.pendingPromptLink?.onKeep());
    await draft.send();
    expect(createScratchMock).toHaveBeenCalledTimes(1);
    expect(createCheckoutMock.mock.calls[1]?.[0]).toMatchObject({
      modelId: "sonnet",
      retry: draft.retry,
    });
  });

  it("restores the scratch operation only to the draft displaced by a link", async () => {
    const draft = await mountCheckoutDraft();
    await act(async () => {
      draft.page.onChangePrompt("Plan a trip");
      modelPickerControls.onChangeValue?.("reasoningEffort", "high");
      attachControls.onPasteImage?.();
    });
    createScratchMock.mockResolvedValueOnce({
      status: "created",
      project: { projectId: "trip", root: "/tmp/trip", origin: "scratch" },
    });
    await draft.loseReply();
    await draft.link({ mode: "work", prompt: "Plan a menu", removedHiddenChars: 0 });
    await act(async () => draft.page.pendingPromptLink?.onReplace());
    await act(async () => modelPickerControls.onChangeValue?.("reasoningEffort", "low"));
    await draft.send();
    expect(createCheckoutMock.mock.calls[1]?.[0]).toMatchObject({
      prompt: "Plan a menu",
      project: { projectId: "scratch" },
    });
    expect(createCheckoutMock.mock.calls[1]?.[0]).not.toHaveProperty("retry");
    await act(async () => draft.page.savedDrafts[0]?.onRestore());
    expect(draft.page.modelLabel).toBe("GPT-5 · High");
    expect(draft.page.projectLabel).toBe("No Project");
    expect(draft.page.attachments.held).toHaveLength(1);
    await draft.send();
    expect(draft.page.attachments.held).toHaveLength(0);
    expect(uploadAttachmentsMock).not.toHaveBeenCalled();
    expect(createScratchMock).toHaveBeenCalledTimes(2);
    expect(createCheckoutMock.mock.calls[2]?.[0]).toMatchObject({
      prompt: "Plan a trip",
      project: { projectId: "trip", root: "/tmp/trip" },
      modelOptionValues: { reasoningEffort: "high" },
      retry: draft.retry,
    });
  });

  it("restores the original Project, branch and checkout for a checkout retry", async () => {
    const draft = await mountCheckoutDraft();
    await draft.link({
      mode: "code",
      prompt: "Review the release",
      projectId: projectAId,
      branch: "main",
      removedHiddenChars: 0,
    });
    await act(async () => {
      draft.page.checkout?.onSelectWorkspace("managed-worktree");
      draft.page.coordinator?.onToggle(true);
    });
    await draft.loseReply();
    await draft.link({
      mode: "code",
      prompt: "Check beta",
      projectId: projectBId,
      removedHiddenChars: 0,
    });
    await act(async () => draft.page.pendingPromptLink?.onReplace());
    await act(async () => draft.page.checkout?.onSelectWorkspace("current-checkout"));
    await act(async () => draft.page.savedDrafts[0]?.onRestore());
    await draft.reopen();
    expect(draft.page.linkedBranch).toBe("main");
    expect(draft.page.selectedProjectId).toBe(projectAId);
    await draft.send();
    expect(createScratchMock).not.toHaveBeenCalled();
    expect(createCheckoutMock.mock.calls[1]?.[0]).toMatchObject({
      project: { projectId: projectAId },
      workspace: "managed-worktree",
      coordinator: true,
      retry: draft.retry,
    });
  });

  it("checks current phone access before reconciling a reopened scratch send", async () => {
    const draft = await mountCheckoutDraft();
    await act(async () => draft.page.onChangePrompt("Plan a trip"));
    await draft.loseReply();
    vi.mocked(hostTransport.authenticatedFetch).mockResolvedValueOnce(
      Response.json({ ...standing, accessLevel: "read-only" }),
    );
    await act(async () => draft.page.onRefreshHost());
    await draft.reopen();
    expect(draft.page.editable).toBe(false);
    await act(async () => draft.page.onSubmit());
    expect(createScratchMock).toHaveBeenCalledTimes(1);
    expect(createCheckoutMock).toHaveBeenCalledTimes(1);
    expect(createFolderMock).not.toHaveBeenCalled();
    expect(createTextMock).not.toHaveBeenCalled();
  });

  it.each([
    "edit",
    "clear and retype",
    "discard",
    "change project",
    "change model settings",
    "add a file",
    "pair again",
  ])(
    "starts a new request when the person reopens an unanswered draft and chooses to %s",
    async (change) => {
      const hosts = mockSession.hosts;
      try {
        const draft = await mountCheckoutDraft();
        await act(async () => draft.page.onChangePrompt("Plan a trip"));
        await draft.loseReply();
        await draft.reopen();
        if (change === "edit") await act(async () => draft.page.onChangePrompt("Plan a menu"));
        if (change === "clear and retype") {
          await act(async () => draft.page.onChangePrompt(""));
          await act(async () => draft.page.onChangePrompt("Plan a trip"));
        }
        if (change === "discard") {
          await draft.link({ mode: "work", prompt: "Plan a menu", removedHiddenChars: 0 });
          await act(async () => draft.page.pendingPromptLink?.onReplace());
          await act(async () => draft.page.savedDrafts[0]?.onDiscard());
          expect(draft.page.savedDrafts).toHaveLength(0);
          await act(async () => draft.page.onChangePrompt("Plan a trip"));
        }
        if (change === "change project") {
          await act(async () => draft.page.onSelectProject(projectAId));
        }
        if (change === "change model settings") {
          await act(async () => modelPickerControls.onChangeValue?.("reasoningEffort", "high"));
        }
        if (change === "add a file") await act(async () => attachControls.onPasteImage?.());
        if (change === "pair again") {
          mockSession.hosts = hosts.map((host) => ({ ...host, keyId: "another" }));
          await draft.rerender();
        }
        await draft.send();
        expect(createScratchMock).toHaveBeenCalledTimes(change === "change project" ? 1 : 2);
        expect(createCheckoutMock.mock.calls[1]?.[0]).not.toHaveProperty("retry");
        if (change === "change project") {
          expect(createCheckoutMock.mock.calls[1]?.[0].project.projectId).toBe(projectAId);
        }
      } finally {
        mockSession.hosts = hosts;
      }
    },
  );

  it.each(["scratch", "project", "older-host"])(
    "uploads a first photo to the confirmed %s thread",
    async (target) => {
      let page: ReturnType<typeof useNewThreadPage> | undefined;
      const opened = vi.fn();
      const mode = target === "older-host" ? "work" : "code";
      if (mode === "work") {
        createScratchMock.mockImplementationOnce(async () => ({
          status: "created",
          project: { projectId: "scratch", origin: "scratch", bindingRevisionId: "binding" },
        }));
      }
      const create = mode === "work" ? createFolderMock : createCheckoutMock;
      create.mockImplementationOnce(async ({ attach }) => {
        expect(await attach("trip")).toEqual(["att-1"]);
        return { mode, threadId: "trip", hostId };
      });
      await mount(
        createElement(NewThreadProvider, {
          onOpenPage: () => undefined,
          onOpenThread: opened,
          children: createElement(Probe, {
            onPage: (value) => {
              page = value;
            },
          }),
        }),
      );
      await act(async () => {
        page?.onChangePrompt("Plan a trip");
        attachControls.onPasteImage?.();
      });
      if (target === "project") await act(async () => page?.onSelectProject(projectAId));
      expect(page?.attachments.onPressAttach).toBeDefined();
      expect(page?.attachments.held).toHaveLength(1);
      expect(uploadAttachmentsMock).not.toHaveBeenCalled();
      await act(async () => page?.onSubmit());
      if (target === "project") expect(createScratchMock).not.toHaveBeenCalled();
      else
        expect(createScratchMock).toHaveBeenCalledWith(hostTransport, {
          projectType: "code",
          title: "Plan a trip",
        });
      expect(uploadAttachmentsMock).toHaveBeenCalledWith(
        expect.objectContaining({ mode, threadId: "trip" }),
      );
      expect(opened).toHaveBeenCalledWith(expect.objectContaining({ mode, threadId: "trip" }));
      expect(page?.attachments.held).toHaveLength(0);
    },
  );

  it("asks before replacing an open draft, retains the displaced draft, and isolates staged attachments", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;
    const onPromptLinkOpened = vi.fn();

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      triggerLink = setLink;
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => {
          onPromptLinkOpened();
          setLink(undefined);
        },
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));
    expect(page).toBeDefined();

    // The unbound draft can carry a first-message attachment.
    await act(async () => {
      page?.onChangePrompt("My unsent local draft");
      attachControls.onPasteImage?.();
    });
    expect(page?.prompt).toBe("My unsent local draft");
    expect(page?.attachments.held).toHaveLength(1);

    // Incoming prompt link must NOT silently discard the unsent draft or its attachment.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Linked prompt from URL",
        removedHiddenChars: 1,
        projectId: projectBId,
      });
    });
    expect(onPromptLinkOpened).toHaveBeenCalledTimes(1);
    expect(page?.prompt).toBe("My unsent local draft");
    expect(page?.attachments.held).toHaveLength(1);
    expect(page?.pendingPromptLink?.prompt).toBe("Linked prompt from URL");

    // Keeping current draft leaves everything untouched.
    await act(async () => {
      page?.pendingPromptLink?.onKeep();
    });
    expect(page?.pendingPromptLink).toBeUndefined();
    expect(page?.prompt).toBe("My unsent local draft");
    expect(page?.attachments.held).toHaveLength(1);
    expect(page?.savedDrafts).toHaveLength(0);

    // Re-opening link and confirming replacement moves the displaced draft + attachment into savedDrafts
    // and leaves the incoming linked prompt with zero inherited attachments.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Linked prompt from URL",
        removedHiddenChars: 1,
        projectId: projectBId,
      });
    });
    await act(async () => {
      page?.pendingPromptLink?.onReplace();
    });
    expect(page?.prompt).toBe("Linked prompt from URL");
    expect(page?.mode).toBe("code");
    expect(page?.attachments.held).toHaveLength(0);
    expect(page?.savedDrafts).toHaveLength(1);
    expect(page?.savedDrafts[0]?.prompt).toBe("My unsent local draft");
    expect(page?.savedDrafts[0]?.attachmentCount).toBe(1);
    expect(page?.draftNotice).toContain("Removed 1 hidden character");

    // Restoring the saved draft brings back both its text and attachment, retaining the linked prompt.
    await act(async () => {
      page?.savedDrafts[0]?.onRestore();
    });
    expect(page?.prompt).toBe("My unsent local draft");
    expect(page?.projectLabel).toBe("No Project");
    expect(page?.attachments.held).toHaveLength(1);
    expect(page?.savedDrafts[0]?.prompt).toBe("Linked prompt from URL");
  });

  it("consumes prompt-link project and model hints once so later reloads never reapply old selections", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;
    let forceRender: (() => void) | undefined;

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      const [, setTick] = useState(0);
      triggerLink = setLink;
      forceRender = () => setTick((n) => n + 1);
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => setLink(undefined),
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));

    // Open a checkout prompt link selecting Beta project and Sonnet model on an empty composer.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Audit beta",
        removedHiddenChars: 0,
        projectId: projectBId,
        provider: "claude",
        model: "sonnet",
      });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(page?.selectedProjectId).toBe(projectBId);
    expect(page?.modelLabel).toBe("Sonnet");

    // User switches to Alpha project.
    await act(async () => {
      page?.onSelectProject(projectAId);
    });
    expect(page?.selectedProjectId).toBe(projectAId);

    // Simulate a subsequent models array reload (new reference): Alpha must NOT revert to Beta!
    modelsState.value = {
      ...modelsState.value,
      options: [...modelsState.value.options],
    };
    await act(async () => {
      forceRender?.();
    });
    expect(page?.selectedProjectId).toBe(projectAId);
  });

  it("scopes linked models to the linked draft only and reverts to the usual model on restore or new thread", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let actions: ReturnType<typeof useNewThread> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      triggerLink = setLink;
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => setLink(undefined),
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
          onActions: (next) => {
            actions = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));
    expect(page?.modelLabel).toBe("GPT-5");

    // Existing draft on GPT-5 gets replaced by a link asking for Sonnet.
    await act(async () => {
      page?.onChangePrompt("Original GPT-5 draft");
    });
    await act(async () => {
      triggerLink?.({
        mode: "chat",
        prompt: "Linked Sonnet draft",
        removedHiddenChars: 0,
        provider: "claude",
        model: "sonnet",
      });
    });
    await act(async () => {
      page?.pendingPromptLink?.onReplace();
    });
    expect(page?.modelLabel).toBe("Sonnet");

    // Restoring the displaced draft immediately reverts to the remembered GPT-5 model.
    await act(async () => {
      page?.savedDrafts[0]?.onRestore();
    });
    expect(page?.prompt).toBe("Original GPT-5 draft");
    expect(page?.modelLabel).toBe("GPT-5");

    // Restoring the linked draft brings Sonnet back, and openNewThread clears the draft-only override.
    await act(async () => {
      page?.savedDrafts[0]?.onRestore();
    });
    expect(page?.modelLabel).toBe("Sonnet");
    await act(async () => {
      actions?.openNewThread();
    });
    expect(page?.modelLabel).toBe("GPT-5");
  });

  it("guards draft restore and replace during in-flight thread creation and uploads only the submitted attachments", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;
    let releaseCreate: (() => void) | undefined;
    let capturedAttach: ((threadId: string) => Promise<ReadonlyArray<string>>) | undefined;

    createTextMock.mockImplementation(
      async (input: { readonly attach?: (threadId: string) => Promise<ReadonlyArray<string>> }) => {
        capturedAttach = input.attach;
        await new Promise<void>((resolve) => {
          releaseCreate = resolve;
        });
        if (capturedAttach !== undefined) {
          await capturedAttach("40000000-0000-4000-8000-000000000001");
        }
        return {
          hostId,
          threadId: "40000000-0000-4000-8000-000000000001",
          mode: "chat" as const,
          title: "Started",
          updatedAt: "2026-12-12T12:00:00.000Z",
        };
      },
    );

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      triggerLink = setLink;
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => setLink(undefined),
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));

    // Draft 1 has attachment "draft1.png"; displace it via a linked prompt so draft 1 sits in savedDrafts.
    pasteImage.mockResolvedValueOnce({
      status: "picked",
      displayName: "draft1.png",
      mediaType: "image/png",
      bytes: new Uint8Array([1, 1, 1]),
    });
    await act(async () => {
      page?.onChangePrompt("Draft one");
      attachControls.onPasteImage?.();
    });
    await act(async () => {
      triggerLink?.({ mode: "chat", prompt: "Draft two", removedHiddenChars: 0 });
    });
    await act(async () => {
      page?.pendingPromptLink?.onReplace();
    });
    expect(page?.savedDrafts).toHaveLength(1);

    // Attach "draft2.png" to Draft two and start creating the thread (in-flight).
    pasteImage.mockResolvedValueOnce({
      status: "picked",
      displayName: "draft2.png",
      mediaType: "image/png",
      bytes: new Uint8Array([2, 2, 2]),
    });
    await act(async () => {
      attachControls.onPasteImage?.();
    });
    expect(page?.attachments.held.map((f) => f.displayName)).toEqual(["draft2.png"]);

    await act(async () => {
      page?.onSubmit();
      await Promise.resolve();
    });
    expect(page?.creating).toBe(true);

    // Attempting to restore Draft one while creation is pending must be ignored.
    await act(async () => {
      page?.savedDrafts[0]?.onRestore();
    });
    expect(page?.prompt).toBe("Draft two");

    // Release delayed thread creation and confirm ONLY draft2.png was uploaded.
    await act(async () => {
      releaseCreate?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(uploadAttachmentsMock).toHaveBeenCalledTimes(1);
    const uploadedItems = uploadAttachmentsMock.mock.calls[0]?.[0]?.items ?? [];
    expect(uploadedItems.map((item) => item.displayName)).toEqual(["draft2.png"]);
  });

  it("applies a valid branch hint to the checkout and warns on an invalid branch", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;
    let observedBaseBranch: string | undefined;

    createCheckoutMock.mockImplementation(
      async (input: {
        readonly reviewCheckout: (proposal: {
          readonly branchIntent: string;
          readonly remoteName: string;
          readonly proposedBaseRepository: string;
          readonly proposedBaseBranch: string;
        }) => Promise<{ readonly proposedBaseBranch: string } | undefined>;
      }) => {
        const confirmed = await input.reviewCheckout({
          branchIntent: "feat/check",
          remoteName: "origin",
          proposedBaseRepository: "Ogard-Labs/alpha",
          proposedBaseBranch: "main",
        });
        observedBaseBranch = confirmed?.proposedBaseBranch;
        return {
          hostId,
          threadId: "40000000-0000-4000-8000-000000000002",
          mode: "code" as const,
          title: "Implement search",
          updatedAt: "2026-12-12T12:00:00.000Z",
        };
      },
    );

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      triggerLink = setLink;
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => setLink(undefined),
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));

    // Invalid branch shows notice without overriding base branch.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Check branch",
        removedHiddenChars: 0,
        projectId: projectAId,
        branch: "bad..branch",
      });
    });
    expect(page?.draftNotice).toContain("branch Octant can't use");
    expect(page?.linkedBranch).toBeUndefined();

    // Valid branch is exposed visibly on the page and overrides proposedBaseBranch when starting checkout thread.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Check release",
        removedHiddenChars: 0,
        projectId: projectAId,
        branch: "release/v2",
      });
    });
    await act(async () => {
      page?.pendingPromptLink?.onReplace();
    });
    expect(page?.linkedBranch).toBe("release/v2");
    await act(async () => {
      page?.onSubmit();
      await Promise.resolve();
    });
    expect(observedBaseBranch).toBe("release/v2");

    // Clearing the shown branch reverts to the host-derived base branch.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Check default",
        removedHiddenChars: 0,
        projectId: projectAId,
        branch: "release/v3",
      });
    });
    expect(page?.linkedBranch).toBe("release/v3");
    await act(async () => {
      page?.onClearLinkedBranch?.();
    });
    expect(page?.linkedBranch).toBeUndefined();
    await act(async () => {
      page?.onSubmit();
      await Promise.resolve();
    });
    expect(observedBaseBranch).toBe("main");
  });

  it("invalidates a saved checkout retry when clearing a linked base branch after a failed start", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;
    const seenRetries: Array<unknown> = [];
    let observedBaseBranch: string | undefined;

    createCheckoutMock
      .mockImplementationOnce(async (input: { readonly retry?: unknown }) => {
        seenRetries.push(input.retry);
        throw new MobileCheckoutCreationFailure("unavailable", "Could not start the thread.", {
          clientRequestId: "req-1",
          worktreeRoot: "/tmp/wt",
          deliveryTarget: {
            branchIntent: "feat/check",
            remoteName: "origin",
            proposedBaseRepository: "Ogard-Labs/alpha",
            proposedBaseBranch: "release/v4",
            outcomeKind: "local-implementation",
            confirmedAt: "2026-12-12T12:00:00.000Z",
          },
        } as never);
      })
      .mockImplementationOnce(
        async (input: {
          readonly retry?: unknown;
          readonly reviewCheckout: (proposal: {
            readonly branchIntent: string;
            readonly remoteName: string;
            readonly proposedBaseRepository: string;
            readonly proposedBaseBranch: string;
          }) => Promise<{ readonly proposedBaseBranch: string } | undefined>;
        }) => {
          seenRetries.push(input.retry);
          const confirmed = await input.reviewCheckout({
            branchIntent: "feat/check",
            remoteName: "origin",
            proposedBaseRepository: "Ogard-Labs/alpha",
            proposedBaseBranch: "main",
          });
          observedBaseBranch = confirmed?.proposedBaseBranch;
          return {
            hostId,
            threadId: "40000000-0000-4000-8000-000000000004",
            mode: "code" as const,
            title: "Implement search",
            updatedAt: "2026-12-12T12:00:00.000Z",
          };
        },
      );

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      triggerLink = setLink;
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => setLink(undefined),
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Start on release v4",
        removedHiddenChars: 0,
        projectId: projectAId,
        branch: "release/v4",
      });
    });
    expect(page?.linkedBranch).toBe("release/v4");

    // First submission fails and stores a retry carrying release/v4.
    await act(async () => {
      page?.onSubmit();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(page?.error).toBe("Could not start the thread.");

    // Clearing the linked branch must drop the stale retry so the next submit re-confirms main.
    await act(async () => {
      page?.onClearLinkedBranch?.();
    });
    expect(page?.linkedBranch).toBeUndefined();

    await act(async () => {
      page?.onSubmit();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(seenRetries).toEqual([undefined, undefined]);
    expect(observedBaseBranch).toBe("main");
  });

  it("keeps linked model option values draft-local and sends them on the linked draft without leaking to ordinary drafts", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let actions: ReturnType<typeof useNewThread> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;
    const sentPayloads: Array<Record<string, unknown>> = [];

    createTextMock.mockImplementation(async (input: Record<string, unknown>) => {
      sentPayloads.push(input);
      return {
        hostId,
        threadId: "40000000-0000-4000-8000-000000000003",
        mode: "chat" as const,
        title: "Summarize notes",
        updatedAt: "2026-12-12T12:00:00.000Z",
      };
    });

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      triggerLink = setLink;
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => setLink(undefined),
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
          onActions: (next) => {
            actions = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));
    expect(page?.modelLabel).toBe("GPT-5");
    expect(modelPickerControls.values).toEqual({});

    // Open a linked folderless draft choosing Sonnet and raise its reasoning effort to high.
    await act(async () => {
      triggerLink?.({
        mode: "chat",
        prompt: "Deep linked analysis",
        removedHiddenChars: 0,
        provider: "claude",
        model: "sonnet",
      });
    });
    expect(page?.modelLabel).toBe("Sonnet");
    await act(async () => {
      modelPickerControls.onChangeValue?.("reasoningEffort", "high");
    });
    expect(modelPickerControls.values).toEqual({ reasoningEffort: "high" });
    expect(page?.modelLabel).toBe("Sonnet · High");

    // Sending the linked draft carries its draft-local option values to createMobileTextThreadWithFirstTurn.
    await act(async () => {
      page?.onSubmit();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(sentPayloads[0]).toMatchObject({
      providerInstanceId: "10000000-0000-4000-8000-000000000002",
      modelId: "sonnet",
      modelOptionValues: { reasoningEffort: "high" },
    });

    // Starting a normal draft afterward uses the untouched usual model.
    createCheckoutMock.mockResolvedValueOnce({ mode: "code", hostId, threadId: "new" });
    await act(async () => {
      actions?.openNewThread();
      page?.onChangePrompt("Ordinary follow-up");
    });
    expect(page?.modelLabel).toBe("GPT-5");
    expect(modelPickerControls.values).toEqual({});
    await act(async () => {
      page?.onSubmit();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(createCheckoutMock).toHaveBeenCalledWith(expect.objectContaining({ modelId: "gpt-5" }));
    expect(createCheckoutMock.mock.calls[0]?.[0].modelOptionValues).toBeUndefined();
  });

  it("applies prompt-link hints for prompt-less links on an empty composer and when prompt text already matches", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      triggerLink = setLink;
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => setLink(undefined),
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));
    expect(page?.projectLabel).toBe("No Project");
    expect(page?.prompt).toBe("");
    expect(page?.modelLabel).toBe("GPT-5");

    // A prompt-less link on an empty composer still applies its model hint.
    await act(async () => {
      triggerLink?.({
        mode: "chat",
        prompt: "",
        removedHiddenChars: 0,
        provider: "claude",
        model: "sonnet",
      });
    });
    expect(page?.modelLabel).toBe("Sonnet");

    // Same prompt text with a checkout with a different Project hint must update the Project.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Audit build",
        removedHiddenChars: 0,
        projectId: projectAId,
      });
    });
    expect(page?.selectedProjectId).toBe(projectAId);
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Audit build",
        removedHiddenChars: 0,
        projectId: projectBId,
      });
    });
    expect(page?.pendingPromptLink).toBeUndefined();
    expect(page?.selectedProjectId).toBe(projectBId);
  });

  it("matches repository link hints by forge host and warns when no Project matches", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      triggerLink = setLink;
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => setLink(undefined),
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));

    // Host-qualified enterprise repo selects the matching enterprise Project, not github.com's Beta.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Inspect enterprise build",
        removedHiddenChars: 0,
        repo: "github.example.com/ogard-labs/beta",
      });
    });
    expect(page?.selectedProjectId).toBe(projectEnterpriseId);
    expect(page?.draftNotice).toBeUndefined();

    // Unqualified owner/name defaults to github.com and selects the connected Beta Project,
    // never an earlier unconnected Project whose display name happens to match.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Inspect enterprise build",
        removedHiddenChars: 0,
        repo: "ogard-labs/beta",
      });
    });
    expect(page?.selectedProjectId).toBe(projectBId);

    // An unconnected Project whose display name equals the hint must not match or hide the warning.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Inspect enterprise build",
        removedHiddenChars: 0,
        repo: "ogard-labs/unconnected",
      });
    });
    expect(page?.selectedProjectId).toBe(projectBId);
    expect(page?.draftNotice).toContain("no Project connected to that repository");

    // Explicit github.com host matches the default-host Project too.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Inspect enterprise build",
        removedHiddenChars: 0,
        repo: "github.com/ogard-labs/alpha",
      });
    });
    expect(page?.selectedProjectId).toBe(projectAId);

    // Unmatched host warns clearly instead of silently keeping an unrelated Project.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Inspect enterprise build",
        removedHiddenChars: 0,
        repo: "git.other.example/ogard-labs/beta",
      });
    });
    expect(page?.draftNotice).toContain("no Project connected to that repository");
  });
});
