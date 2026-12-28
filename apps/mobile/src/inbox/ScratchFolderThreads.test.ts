// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { MobileThreadsProvider } from "./MobileThreadsContext";
import { NewThreadProvider, NO_PROJECT_OPTION_ID, useNewThreadPage } from "./NewThreadContext";
import { PromoteScratchProjectSheet } from "./PromoteScratchProjectSheet";
import { arrangeMobileThreads } from "./threadArrangement";
import { ThreadRowActionsSheet } from "./ThreadRowActionsSheet";

const {
  listInbox,
  folderProjects,
  createScratch,
  createFolderlessThread,
  createCheckout,
  createFolder,
  promoteScratch,
  fetchProjectSummary,
  models,
} = vi.hoisted(() => ({
  listInbox: vi.fn(),
  folderProjects: vi.fn(),
  createScratch: vi.fn(),
  createFolderlessThread: vi.fn(),
  createCheckout: vi.fn(),
  createFolder: vi.fn(),
  promoteScratch: vi.fn(),
  fetchProjectSummary: vi.fn(),
  models: {
    options: [
      {
        id: "10000000-0000-4000-8000-000000000001::gpt-5",
        providerInstanceId: "10000000-0000-4000-8000-000000000001",
        modelId: "gpt-5",
        label: "GPT-5",
        driverKind: "openai",
      },
    ],
  },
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
  fetchMobileCheckoutProjects: async () => [],
  createMobileScratchProject: createScratch,
  createMobileTextThreadWithFirstTurn: createFolderlessThread,
  createMobileCheckoutThreadWithFirstTurn: createCheckout,
  createMobileFolderThreadWithFirstTurn: createFolder,
  promoteMobileScratchProject: promoteScratch,
  fetchMobileProjectSummary: fetchProjectSummary,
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
  usePlacementHostModels: () => models,
}));
vi.mock("../voice/useVoiceDictation", () => ({ useVoiceDictation: () => undefined }));
vi.mock("./thread/pickAttachment", () => ({
  pickAttachment: async () => ({ status: "canceled" }),
  pasteClipboardImage: async () => ({ status: "empty" }),
  discardPickedCopy: () => undefined,
}));

const hostId = "11111111-1111-4111-8111-111111111111";
const scratchProjectId = "20000000-0000-4000-8000-000000000010";
const regularProjectId = "20000000-0000-4000-8000-000000000011";
const sessionStanding = vi.hoisted(() => ({
  value: {
    deviceId: "33333333-3333-4333-8333-333333333333",
    deviceLabel: "Phone",
    origin: "https://mac.example.test",
    credentialGeneration: 1,
    createdAt: "2026-11-23T00:00:00.000Z",
    expiresAt: "2026-12-23T00:00:00.000Z",
    lastSeenAt: "2026-11-23T07:00:00.000Z",
    state: "active",
    actsAsHostPerson: true,
    accessLevel: "full" as "full" | "approve-and-steer" | "read-only",
  },
}));
const hostTransport: MobileRemoteTransport = {
  hostId,
  authenticatedFetch: vi.fn(async () => Response.json(sessionStanding.value)),
};
const mockHosts = [{ hostId, label: "Mac", hostKeyFingerprint: "fp", keyId: "k" }];
const mockHealth = [{ hostId, label: "Mac", kind: "ready" }];
const mockSession = {
  environment: { kind: "live", offlineDemo: false },
  hosts: mockHosts,
  hostsLoaded: true,
  health: mockHealth,
  placementHostId: hostId,
  inboxHostFilter: "all",
  setInboxHostFilter: vi.fn(),
  setPlacementHostId: vi.fn(),
  refreshHosts: vi.fn(),
  transport: hostTransport,
  transports: [hostTransport],
  transportForHost: () => hostTransport,
};
// The sheet's actions go to the list, which this test does not mount.
vi.mock("./useThreadRowAction", () => ({
  useThreadRowAction: () => ({ busy: false, run: () => undefined }),
  useRowWatchOnly: () => false,
}));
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
  vi.clearAllMocks();
  mockSession.environment = { kind: "live", offlineDemo: false };
  sessionStanding.value = {
    ...sessionStanding.value,
    actsAsHostPerson: true,
    accessLevel: "full",
  };
});

function Probe(props: { readonly onPage: (page: ReturnType<typeof useNewThreadPage>) => void }) {
  props.onPage(useNewThreadPage());
  return null;
}

async function mount(children: ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(SafeAreaProvider, {
        initialMetrics: {
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 47, right: 0, bottom: 34, left: 0 },
        },
        children: createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children,
        }),
      }),
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
  return { root, container };
}

describe("phone No Project scratch folder start and Turn into project", () => {
  it("lets the offline demo send a message without requesting a private folder", async () => {
    mockSession.environment = { kind: "mock", offlineDemo: true };
    listInbox.mockResolvedValue({ rows: [], failures: [] });
    folderProjects.mockResolvedValue([]);
    const made: MobileInboxRow = {
      hostId,
      mode: "chat",
      threadId: "demo",
      title: "Demo",
      status: "active",
      freshness: "2026-11-24T12:00:00.000Z",
    };
    createFolderlessThread.mockResolvedValue(made);
    const opened = vi.fn();
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    await mount(
      createElement(MobileThreadsProvider, {
        children: createElement(NewThreadProvider, {
          onOpenPage: () => undefined,
          onOpenThread: opened,
          children: createElement(Probe, {
            onPage: (value) => {
              page = value;
            },
          }),
        }),
      }),
    );
    expect(page?.projects).toEqual([]);
    await act(async () => page?.onChangePrompt("Plan a trip"));
    await act(async () => page?.onSubmit());
    expect(createScratch).not.toHaveBeenCalled();
    expect(opened).toHaveBeenCalledWith(made);
  });

  it("hides private Projects and preserves the binding returned by an older host", async () => {
    listInbox.mockResolvedValue({ rows: [], failures: [] });
    folderProjects.mockResolvedValue([
      {
        projectId: scratchProjectId,
        name: "Old scratch",
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        origin: "scratch",
        version: 1,
      },
      {
        projectId: regularProjectId,
        name: "Atlas",
        bindingRevisionId: "30000000-0000-4000-8000-000000000002",
        version: 1,
      },
    ]);
    createScratch.mockResolvedValue({
      status: "created",
      project: {
        projectId: "20000000-0000-4000-8000-000000000099",
        name: "Plan trip",
        bindingRevisionId: "30000000-0000-4000-8000-000000000099",
        origin: "scratch",
        version: 1,
      },
    });
    const createdRow: MobileInboxRow = {
      hostId,
      mode: "work",
      threadId: "40000000-0000-4000-8000-000000000099",
      title: "Plan trip",
      status: "active",
      freshness: "2026-11-24T12:00:00.000Z",
      projectId: "20000000-0000-4000-8000-000000000099",
    };
    createFolder.mockResolvedValue(createdRow);
    const opened = vi.fn();
    let latestPage: ReturnType<typeof useNewThreadPage> | undefined;

    await mount(
      createElement(MobileThreadsProvider, {
        children: createElement(NewThreadProvider, {
          onOpenPage: () => undefined,
          onOpenThread: opened,
          children: createElement(Probe, {
            onPage: (page) => {
              latestPage = page;
            },
          }),
        }),
      }),
    );

    expect(latestPage?.projects).toEqual([
      { id: NO_PROJECT_OPTION_ID, label: "No Project" },
      { id: regularProjectId, label: "Atlas" },
    ]);

    await act(async () => {
      latestPage?.onSelectProject(NO_PROJECT_OPTION_ID);
      latestPage?.onChangePrompt("Plan trip");
    });
    await act(async () => {
      latestPage?.onSubmit();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(createScratch).toHaveBeenCalledWith(hostTransport, {
      title: "Plan trip",
      projectType: "code",
    });
    expect(createFolder).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "20000000-0000-4000-8000-000000000099",
        bindingRevisionId: "30000000-0000-4000-8000-000000000099",
        prompt: "Plan trip",
      }),
    );
    expect(opened).toHaveBeenCalledWith(createdRow);
  });

  it("starts a private thread on send, keeps the draft on refusal, and never borrows a named Project", async () => {
    listInbox.mockResolvedValue({ rows: [], failures: [] });
    folderProjects.mockResolvedValue([
      { projectId: regularProjectId, name: "Atlas", bindingRevisionId: "other" },
    ]);
    const scratch = {
      projectId: scratchProjectId,
      origin: "scratch",
      name: "Trip",
      root: "/private/trip",
    };
    createScratch
      .mockResolvedValueOnce({
        status: "refused",
        reason: "unauthorized",
        message: "Access changed.",
      })
      .mockResolvedValueOnce({ status: "created", project: scratch });
    const made: MobileInboxRow = {
      hostId,
      mode: "code",
      threadId: "40000000-0000-4000-8000-000000000099",
      title: "Plan trip",
      status: "active",
      freshness: "2026-11-24T12:00:00.000Z",
      projectId: scratchProjectId,
    };
    createCheckout.mockResolvedValue(made);
    const opened = vi.fn();
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    await mount(
      createElement(MobileThreadsProvider, {
        children: createElement(NewThreadProvider, {
          onOpenPage: () => undefined,
          onOpenThread: opened,
          children: createElement(Probe, {
            onPage: (value) => {
              page = value;
            },
          }),
        }),
      }),
    );
    expect(page?.selectedProjectId).toBe(NO_PROJECT_OPTION_ID);
    expect(page?.agentMentionScope).toEqual({ mode: "code" });
    await act(async () => page?.onChangePrompt("Plan trip"));
    await act(async () => page?.onSelectProject(regularProjectId));
    expect(page?.projectLabel).toBe("Atlas");
    expect(page?.agentMentionScope).toEqual({ mode: "work", projectId: regularProjectId });
    await act(async () => page?.onSelectProject(NO_PROJECT_OPTION_ID));
    expect(page?.modelLabel).toBe("GPT-5");
    expect(page?.checkout).toBeUndefined();
    expect(page?.terminalSession).toBeUndefined();
    expect(createScratch).not.toHaveBeenCalled();
    await act(async () => page?.onSubmit());
    expect(page?.prompt).toBe("Plan trip");
    expect(page?.error).toBe("Access changed.");
    expect(createCheckout).not.toHaveBeenCalled();
    expect(createFolder).not.toHaveBeenCalled();
    await act(async () => page?.onSubmit());
    expect(createScratch).toHaveBeenCalledWith(hostTransport, {
      title: "Plan trip",
      projectType: "code",
    });
    expect(createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        project: scratch,
        prompt: "Plan trip",
        modelId: "gpt-5",
      }),
    );
    expect(opened).toHaveBeenCalledWith(made);
  });

  it("omits No Project for restricted or non-host-person sessions", async () => {
    sessionStanding.value = {
      ...sessionStanding.value,
      actsAsHostPerson: false,
      accessLevel: "approve-and-steer",
    };
    listInbox.mockResolvedValue({ rows: [], failures: [] });
    folderProjects.mockResolvedValue([
      {
        projectId: regularProjectId,
        name: "Atlas",
        bindingRevisionId: "30000000-0000-4000-8000-000000000002",
        version: 1,
      },
    ]);
    let latestPage: ReturnType<typeof useNewThreadPage> | undefined;

    await mount(
      createElement(MobileThreadsProvider, {
        children: createElement(NewThreadProvider, {
          onOpenPage: () => undefined,
          onOpenThread: () => undefined,
          children: createElement(Probe, {
            onPage: (page) => {
              latestPage = page;
            },
          }),
        }),
      }),
    );

    expect(latestPage?.projects).toEqual([{ id: regularProjectId, label: "Atlas" }]);
    await act(async () => latestPage?.onSelectProject(NO_PROJECT_OPTION_ID));
    expect(latestPage?.selectedProjectId).toBeUndefined();
    expect(createScratch).not.toHaveBeenCalled();
  });

  it.each(["code", "work"] as const)(
    "groups %s scratch threads under No Project alongside threads without a folder",
    (mode) => {
      const scratchRow: MobileInboxRow = {
        hostId,
        mode,
        threadId: "t-scratch",
        title: "Quick draft",
        status: "active",
        freshness: "2026-11-24T11:00:00.000Z",
        projectId: scratchProjectId,
      };
      const regularRow: MobileInboxRow = {
        hostId,
        mode: "work",
        threadId: "t-atlas",
        title: "Roadmap",
        status: "active",
        freshness: "2026-11-24T10:00:00.000Z",
        projectId: regularProjectId,
      };
      const textThreadRow: MobileInboxRow = {
        hostId,
        mode: "chat",
        threadId: "t-chat",
        title: "Question",
        status: "active",
        freshness: "2026-11-24T09:00:00.000Z",
      };

      const groups = arrangeMobileThreads({
        rows: [scratchRow, regularRow, textThreadRow],
        arrangement: "projects",
        projectName: (row) => (row.projectId === regularProjectId ? "Atlas" : undefined),
        isScratchProject: (row) => row.projectId === scratchProjectId,
        now: new Date("2026-11-24T12:00:00.000Z"),
      });
      expect(groups.map((group) => [group.label, group.rows.map((row) => row.threadId)])).toEqual([
        ["Atlas", ["t-atlas"]],
        ["No Project", ["t-scratch", "t-chat"]],
      ]);
    },
  );

  it("offers Turn into project in thread row actions and promotes the scratch folder with optional Git initialization", async () => {
    const scratchRow: MobileInboxRow = {
      hostId,
      mode: "work",
      threadId: "t-scratch",
      title: "Plan trip",
      status: "active",
      freshness: "2026-11-24T11:00:00.000Z",
      projectId: scratchProjectId,
    };
    const onPromote = vi.fn();
    await mount(
      createElement(ThreadRowActionsSheet, {
        row: scratchRow,
        transport: hostTransport,
        onClose: () => undefined,
        onChanged: () => undefined,
        onPromoteScratch: onPromote,
      }),
    );
    const rowAction = document.querySelector(
      '[data-testid="mobile-thread-action-promote-scratch"]',
    );
    expect(rowAction).toBeInstanceOf(HTMLElement);
    await act(async () => {
      (rowAction as HTMLElement).click();
    });
    expect(onPromote).toHaveBeenCalledOnce();

    fetchProjectSummary.mockResolvedValue({ version: 2 });
    promoteScratch.mockResolvedValue({
      status: "promoted",
      project: {
        projectId: scratchProjectId,
        name: "Summer trip",
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        version: 3,
      },
    });
    const onPromoted = vi.fn();
    const onClose = vi.fn();
    await mount(
      createElement(PromoteScratchProjectSheet, {
        visible: true,
        onClose,
        transport: hostTransport,
        projectId: scratchProjectId,
        initialName: "Plan trip",
        expectedVersion: 1,
        onPromoted,
      }),
    );
    const nameField = document.querySelector(
      '[data-testid="mobile-promote-scratch-name"]',
    ) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(nameField), "value")?.set?.call(
        nameField,
        "Summer trip",
      );
      nameField.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const gitSwitch = document.querySelector(
      '[data-testid="mobile-promote-scratch-git"]',
    ) as HTMLElement;
    const gitInput = gitSwitch.querySelector("input");
    await act(async () => {
      (gitInput instanceof HTMLElement ? gitInput : gitSwitch).click();
    });
    const submit = document.querySelector(
      '[data-testid="mobile-promote-scratch-submit"]',
    ) as HTMLElement;
    await act(async () => {
      submit.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(promoteScratch).toHaveBeenCalledWith(hostTransport, {
      projectId: scratchProjectId,
      expectedVersion: 2,
      name: "Summer trip",
      initializeGit: true,
    });
    expect(onPromoted).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
