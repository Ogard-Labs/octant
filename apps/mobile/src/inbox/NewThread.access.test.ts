// @vitest-environment jsdom
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import * as Clipboard from "expo-clipboard";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { HomeScreen } from "./HomeScreen";
import { MobileThreadsProvider } from "./MobileThreadsContext";
import { NewThreadProvider, useNewThread } from "./NewThreadContext";
import { NewThreadScreen } from "./NewThreadScreen";
import { liveThreadDrafts } from "./threadDrafts";

const {
  listInbox,
  createFolderlessThread,
  createFolder,
  createCheckout,
  checkoutProjects,
  models,
  phone,
} = vi.hoisted(() => ({
  listInbox: vi.fn(),
  createFolderlessThread: vi.fn(),
  createFolder: vi.fn(),
  createCheckout: vi.fn(),
  checkoutProjects: vi.fn(async (): Promise<ReadonlyArray<unknown>> => []),
  models: { options: [] as ReadonlyArray<unknown> },
  /** What the phone keeps through a restart. */
  phone: { secure: new Map<string, string>(), files: new Map<string, string>() },
}));
// The phone's key store and files outlive a restart; the modules that read them do not.
vi.mock("../hosts/expoSecureStorage", () => ({
  createExpoSecureStringStorage: () => ({
    getItem: async (key: string) => phone.secure.get(key) ?? null,
    setItem: async (key: string, value: string) => void phone.secure.set(key, value),
    deleteItem: async (key: string) => void phone.secure.delete(key),
  }),
}));
vi.mock("../outbox/sealedFile", () => ({
  sealedFile: (name: string) => ({
    read: () => phone.files.get(name) ?? null,
    write: (sealed: string) => void phone.files.set(name, sealed),
    remove: () => void phone.files.delete(name),
  }),
}));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("./useThreadViews", async (importOriginal) => {
  const { useMobileThreads } = await import("./MobileThreadsContext");
  return {
    ...(await importOriginal<typeof import("./useThreadViews")>()),
    useThreadViews: () => ({ focus: { rows: useMobileThreads().rows } }),
  };
});
vi.mock("../outbox/OutboxContext", () => ({
  OutboxProvider: (props: { readonly children: unknown }) => props.children,
  useOutbox: () => ({ waitingFor: () => [] }),
  useOutboxIfAny: () => undefined,
}));
vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  listAllHostsMobileInbox: listInbox,
  fetchMobileFolderProjects: async () => [],
  fetchMobileCheckoutProjects: checkoutProjects,
  createMobileTextThreadWithFirstTurn: createFolderlessThread,
  createMobileFolderThreadWithFirstTurn: createFolder,
  createMobileCheckoutThreadWithFirstTurn: createCheckout,
}));
const dimensions = vi.hoisted(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 }));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
  useWindowDimensions: () => dimensions,
}));
vi.mock("@react-navigation/native", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});
vi.mock("../appearance/AppearanceContext", () => ({
  useAppearance: () => ({ preferences: { threadDensity: "comfortable" } }),
}));
const keyboard = vi.hoisted(() => ({ height: 0 }));
vi.mock("../ui/KeyboardRoom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ui/KeyboardRoom")>()),
  useKeyboardHeight: () => keyboard.height,
}));
vi.mock("../navigation/ScreenHeader", () => ({
  ScreenHeader: ({ subtitle }: { readonly subtitle?: string }) =>
    subtitle ? createElement("span", { "data-testid": "destination" }, subtitle) : null,
}));
vi.mock("../ui/CountTile", () => ({ CountTile: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassSurface")),
}));
vi.mock("../session/MobileSessionContext", () => ({ useMobileSession: () => session }));
vi.mock("../session/usePlacementHostModels", () => ({
  usePlacementHostModels: () => models,
}));
vi.mock("../voice/useVoiceDictation", () => ({ useVoiceDictation: () => undefined }));
// The pickers are the system's own; nothing here picks a file.
vi.mock("./thread/pickAttachment", () => ({
  pickAttachment: async () => ({ status: "canceled" }),
  pasteClipboardImage: async () => ({ status: "empty" }),
  discardPickedCopy: () => undefined,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

// A draft survives a restart within the same test. Each test gets a fresh phone.
afterEach(() => {
  keyboard.height = 0;
  dimensions.fontScale = 1;
  liveThreadDrafts.keepOnly(() => false);
  phone.files.clear();
  phone.secure.clear();
});

const hostA = "11111111-1111-4111-8111-111111111111";
const hostB = "22222222-2222-4222-8222-222222222222";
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
};
const permitted: MobileRemoteTransport = {
  hostId: hostA,
  // It names no thread Leave no trace, without which no new draft is kept.
  authenticatedFetch: vi.fn(async ({ path }: { readonly path: string }) =>
    path === "/api/person-memory"
      ? Response.json({ kind: "person-memory", untracedThreads: [] })
      : Response.json({ ...standing, accessLevel: "full" }),
  ),
};
const watching: MobileRemoteTransport = {
  hostId: hostB,
  authenticatedFetch: vi.fn(async () =>
    Response.json({ ...standing, actsAsHostPerson: false, accessLevel: "read-only" }),
  ),
};
const hosts = [
  { hostId: hostA, label: "Studio", hostKeyFingerprint: "key-a", keyId: "device-key" },
  { hostId: hostB, label: "Laptop", hostKeyFingerprint: "key-b", keyId: "device-key" },
];
const session = {
  environment: { kind: "live", offlineDemo: false },
  hosts,
  hostsLoaded: true,
  health: hosts.map((host) => ({ ...host, kind: "ready" })),
  placementHostId: hostA,
  inboxHostFilter: "all",
  setInboxHostFilter: vi.fn(),
  refreshHosts: vi.fn(),
  transport: permitted,
  transports: [permitted, watching],
  transportForHost: (id: string) => session.transports.find((transport) => transport.hostId === id),
};

const existing: MobileInboxRow = {
  hostId: hostB,
  mode: "work",
  threadId: "44444444-4444-4444-8444-444444444444",
  title: "Existing thread",
  status: "active",
  freshness: "2026-11-23T07:00:00.000Z",
};

/** New, as the bar offers it: off while the computer takes no thread from this phone. */
function NewButton() {
  const { openNewThread, accessReason } = useNewThread();
  return createElement(
    "button",
    { "data-testid": "new", disabled: accessReason !== undefined, onClick: openNewThread },
    "New",
  );
}

/** New thread as the navigation shows it: its page, once New has asked for it. */
function Opens(props: {
  readonly onOpenThread: (row: MobileInboxRow) => void;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return createElement(SafeAreaProvider, {
    initialMetrics: {
      frame: { x: 0, y: 0, width: 390, height: 844 },
      insets: { top: 47, right: 0, bottom: 34, left: 0 },
    },
    children: createElement(NewThreadProvider, {
      onOpenPage: () => setOpen(true),
      onOpenThread: props.onOpenThread,
      children: [props.children, open ? createElement(NewThreadScreen, { key: "page" }) : null],
    }),
  });
}

it("keeps existing threads openable while the placement host refuses new threads", async () => {
  const opened = vi.fn();
  const noop = () => undefined;
  const home = () =>
    createElement(MobileThreadsProvider, {
      children: createElement(Opens, {
        onOpenThread: opened,
        children: [
          createElement(NewButton, { key: "new" }),
          createElement(HomeScreen, {
            key: "home",
            onAddWorkspace: noop,
            onOpenCounted: noop,
            onOpenSettings: noop,
            onOpenThread: opened,
            onOpenThreads: noop,
            onOpenTodos: noop,
            onOpenArtifacts: noop,
            onOpenAutomations: noop,
            onOpenWorkspace: noop,
            onOpenConnect: noop,
            onScanToPair: noop,
          }),
        ],
      }),
    });
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = async () =>
    act(async () =>
      root.render(createElement(ThemeProvider, { preference: "light", children: home() })),
    );
  const element = (testId: string) =>
    container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const page = () => container.querySelector('[data-testid="mobile-new-thread-screen"]');
  listInbox.mockResolvedValue({ rows: [existing], failures: [] });
  try {
    await render();
    expect(element("new")?.hasAttribute("disabled")).toBe(false);

    const reading = Promise.withResolvers<Response>();
    vi.mocked(watching.authenticatedFetch).mockImplementationOnce(() => reading.promise);
    session.placementHostId = hostB;
    await render();
    expect(element("new")?.hasAttribute("disabled")).toBe(true);
    expect(container.textContent).toContain("confirm this phone’s access");
    await act(async () => {
      reading.resolve(
        Response.json({ ...standing, actsAsHostPerson: false, accessLevel: "read-only" }),
      );
    });
    expect(container.textContent).toContain("Watching only");
    expect(element("new")?.hasAttribute("disabled")).toBe(true);
    await act(async () => element("new")?.click());
    expect(page()).toBeNull();
    await act(async () => element(`mobile-home-thread-row-work-${existing.threadId}`)?.click());
    expect(opened).toHaveBeenCalledWith(existing);

    // The page was open when the computer new threads go to changed.
    session.placementHostId = hostA;
    await render();
    await act(async () => element("new")?.click());
    expect(element("mobile-composer-insert")).not.toBeNull();
    session.placementHostId = hostB;
    await render();
    expect(page()?.textContent).toContain("Watching only");
    expect(element("mobile-composer-insert")).toBeNull();
    const input = () => page()?.querySelector('[data-testid="mobile-composer-input"]');
    expect(input()?.hasAttribute("readonly")).toBe(true);
    expect(createFolderlessThread).not.toHaveBeenCalled();
    expect(createFolder).not.toHaveBeenCalled();
    expect(createCheckout).not.toHaveBeenCalled();
    const refresh = page()?.querySelector<HTMLElement>(
      '[data-testid="mobile-home-composer-refresh-host"]',
    );
    vi.mocked(watching.authenticatedFetch).mockResolvedValueOnce(
      Response.json({ ...standing, actsAsHostPerson: false, accessLevel: "approve-and-steer" }),
    );
    await act(async () => refresh?.click());
    expect(input()?.hasAttribute("readonly")).toBe(false);
    expect(element("mobile-composer-insert")).toBeNull();
  } finally {
    act(() => root.unmount());
    session.placementHostId = hostA;
  }
});

function renderNewThread(root: ReturnType<typeof createRoot>) {
  return act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(MobileThreadsProvider, {
          children: createElement(Opens, {
            onOpenThread: () => undefined,
            children: createElement(NewButton, { key: "new" }),
          }),
        }),
      }),
    ),
  );
}

it("keeps the computer menu in New thread while the chosen computer is out of reach", async () => {
  const offline = "33333333-3333-4333-8333-333333333333";
  const container = document.createElement("div");
  const root = createRoot(container);
  const menu = () =>
    container.querySelector<HTMLElement>('[data-testid="mobile-home-composer-host-label"]');
  session.hosts = [
    ...hosts,
    { hostId: offline, label: "Mini", hostKeyFingerprint: "key-m", keyId: "device-key" },
  ];
  listInbox.mockResolvedValue({ rows: [], failures: [] });
  try {
    await renderNewThread(root);
    await act(async () => container.querySelector<HTMLElement>('[data-testid="new"]')?.click());
    session.placementHostId = offline;
    await renderNewThread(root);
    // A menu, not a plain label: the person can still choose a reachable computer.
    expect(menu()?.getAttribute("role")).toBe("button");
  } finally {
    act(() => root.unmount());
    session.placementHostId = hostA;
    session.hosts = hosts;
  }
});

it("makes room for both destination controls while typing with larger text", async () => {
  listInbox.mockResolvedValue({ rows: [], failures: [] });
  const container = document.createElement("div");
  const root = createRoot(container);
  const element = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const previousEnvironment = session.environment;
  session.environment = { kind: "mock", offlineDemo: true };
  checkoutProjects.mockResolvedValue([{ projectId: "atlas", name: "Atlas", root: "/repo/atlas" }]);
  const question = "What would you like to do?";
  try {
    keyboard.height = 310;
    await renderNewThread(root);
    await act(async () => element("new")?.click());
    expect(container.textContent).toContain(question);
    dimensions.fontScale = 2;
    await renderNewThread(root);
    expect(container.textContent).not.toContain(question);
    expect(element("mobile-home-composer-project-label")?.textContent).toContain("Choose project");
    expect(element("mobile-home-composer-context")?.textContent).toContain("Without a folder");
    expect(element("mobile-home-composer-host-label")?.textContent).toContain("Studio");
    expect(element("mobile-composer-input")).not.toBeNull();
    keyboard.height = 0;
    await renderNewThread(root);
    expect(container.textContent).toContain(question);
  } finally {
    act(() => root.unmount());
    session.environment = previousEnvironment;
    checkoutProjects.mockResolvedValue([]);
  }
});

it("starts in the chosen repository through the shared picker with no mode switch", async () => {
  const opened = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const element = (testId: string) =>
    container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const made: MobileInboxRow = { ...existing, hostId: hostA, mode: "code", title: "Fix search" };
  models.options = [
    {
      id: "option",
      providerInstanceId: "55555555-5555-4555-8555-555555555555",
      modelId: "model",
      label: "Model",
      detail: "Account",
      attachmentModalities: [],
    },
  ];
  checkoutProjects.mockResolvedValue([
    {
      projectId: "66666666-6666-4666-8666-666666666666",
      name: "Octant",
      root: "/repos/octant",
      newThreadWorkspace: "managed-worktree",
    },
  ]);
  listInbox.mockResolvedValue({ rows: [], failures: [] });
  createCheckout.mockResolvedValue(made);
  try {
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(MobileThreadsProvider, {
            children: createElement(Opens, {
              onOpenThread: opened,
              children: createElement(NewButton, { key: "new" }),
            }),
          }),
        }),
      ),
    );
    await act(async () => element("new")?.click());
    expect(element("mobile-home-composer-mode-code")).toBeNull();
    expect(element("mobile-home-composer-mode-work")).toBeNull();
    expect(element("mobile-home-composer-mode-chat")).toBeNull();
    expect(element("mobile-home-composer-project-label")?.textContent).toContain("No Project");
    expect(element("mobile-new-thread-workspace")).toBeNull();
    await act(async () => element("mobile-home-composer-project-label")?.click());
    await act(async () =>
      document
        .querySelector<HTMLElement>(
          '[data-testid="mobile-home-composer-project-label-66666666-6666-4666-8666-666666666666"]',
        )
        ?.click(),
    );
    expect(element("mobile-new-thread-workspace")?.textContent).toContain("New worktree");
    expect(element("mobile-new-thread-outcome")).toBeNull();
    expect(element("mobile-new-thread-options")?.textContent).toContain("Options");
    await act(async () => element("mobile-new-thread-options")?.click());
    expect(document.querySelector('[data-testid="mobile-new-thread-check"]')).not.toBeNull();

    const input = element("mobile-composer-input") as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        input,
        "Fix search",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => element("mobile-composer-send")?.click());

    expect(createCheckout).toHaveBeenCalledTimes(1);
    const sent = createCheckout.mock.calls[0]?.[0] as {
      readonly workspace?: string;
      readonly outcomeKind?: string;
      readonly reviewCheckout: (proposal: object) => Promise<object | undefined>;
    };
    expect(sent.workspace).toBeUndefined();
    expect(sent.outcomeKind).toBeUndefined();
    await expect(
      sent.reviewCheckout({
        branchIntent: "mobile-60000000",
        remoteName: "origin",
        proposedBaseRepository: "octocat/octant",
        proposedBaseBranch: "main",
        workspace: "managed-worktree",
        boundRoot: "/repos/octant",
      }),
    ).resolves.toMatchObject({
      branchIntent: "mobile-60000000",
      proposedBaseRepository: "octocat/octant",
    });
    expect(element("mobile-checkout-confirm")).toBeNull();
    expect(opened).toHaveBeenCalledWith(made);
  } finally {
    act(() => root.unmount());
    container.remove();
    models.options = [];
    checkoutProjects.mockResolvedValue([]);
  }
});

it("brings back an unsent New thread message for the same computer after a restart, and starts nothing until Send", async () => {
  listInbox.mockResolvedValue({ rows: [], failures: [] });
  for (const create of [createFolderlessThread, createFolder, createCheckout]) create.mockClear();
  /** The app started afresh: none of the modules of the last run are left. */
  async function launch() {
    vi.resetModules();
    const react = await import("react");
    const { createRoot: createFreshRoot } = await import("react-dom/client");
    const { ThemeProvider: Theme } = await import("../../design-system");
    const { MobileThreadsProvider: Threads } = await import("./MobileThreadsContext");
    const { NewThreadProvider: Provider } = await import("./NewThreadContext");
    const { NewThreadScreen: Screen } = await import("./NewThreadScreen");
    const { SafeAreaProvider: Safe } = await import("react-native-safe-area-context");
    const container = document.createElement("div");
    document.body.append(container);
    const root = createFreshRoot(container);
    await react.act(async () =>
      root.render(
        react.createElement(Theme, {
          preference: "light",
          children: react.createElement(Threads, {
            children: react.createElement(Safe, {
              initialMetrics: {
                frame: { x: 0, y: 0, width: 390, height: 844 },
                insets: { top: 47, right: 0, bottom: 34, left: 0 },
              },
              children: react.createElement(Provider, {
                onOpenPage: () => undefined,
                onOpenThread: () => undefined,
                children: react.createElement(Screen),
              }),
            }),
          }),
        }),
      ),
    );
    const element = (testId: string) =>
      container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    return {
      element,
      act: react.act,
      quit: () => react.act(() => root.unmount()),
    };
  }
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const first = await launch();
  expect(first.element("mobile-home-composer-project-label")?.textContent).toContain("No Project");
  const typed = first.element("mobile-composer-input") as HTMLTextAreaElement;
  await first.act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      typed,
      "Plan the offsite",
    );
    typed.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await vi.waitFor(() => expect(phone.files.has("drafts.v1.sealed")).toBe(true), {
    timeout: 20_000,
  });
  await first.quit();
  expect([...phone.files.values()].join("")).not.toContain("offsite");

  const later = await launch();
  await vi.waitFor(
    async () => {
      await later.act(async () => wait(20));
      const input = later.element("mobile-composer-input") as HTMLTextAreaElement;
      expect(input.value).toBe("Plan the offsite");
    },
    { timeout: 20_000 },
  );
  expect(later.element("mobile-home-composer-project-label")?.textContent).toContain("No Project");
  expect(createFolderlessThread).not.toHaveBeenCalled();
  expect(createFolder).not.toHaveBeenCalled();
  expect(createCheckout).not.toHaveBeenCalled();
  await later.quit();
}, 60_000);

it.each([
  { kind: "live", initial: "No Project", spoken: "Projects, No Project" },
  { kind: "mock", initial: "Choose project", spoken: "Choose project" },
])("keeps the Project until the draft is empty ($kind)", async ({ kind, initial, spoken }) => {
  listInbox.mockResolvedValue({ rows: [], failures: [] });
  const container = document.createElement("div");
  const root = createRoot(container);
  const element = (testId: string) =>
    container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const pressNew = () => act(async () => element("new")?.click());
  const picker = () => element("mobile-home-composer-project-label");
  checkoutProjects.mockResolvedValue([{ projectId: "atlas", name: "Atlas", root: "/repo/atlas" }]);
  const type = (words: string) =>
    act(async () => {
      const input = element("mobile-composer-input") as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        input,
        words,
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const previousEnvironment = session.environment;
  session.environment = { kind, offlineDemo: kind === "mock" };
  try {
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(MobileThreadsProvider, {
            children: createElement(Opens, {
              onOpenThread: () => undefined,
              children: createElement(NewButton, { key: "new" }),
            }),
          }),
        }),
      ),
    );
    await pressNew();
    expect(picker()?.getAttribute("aria-label")).toBe(spoken);
    expect(picker()?.textContent).toContain(initial);
    if (kind === "mock") {
      expect(element("mobile-home-composer-context")?.textContent).toContain("Without a folder");
    }
    await act(async () => picker()?.click());
    if (kind === "mock") expect(document.body.textContent).toContain("Without a folder");
    const atlas = document.querySelector<HTMLElement>(
      '[data-testid="mobile-home-composer-project-label-atlas"]',
    );
    expect(atlas).not.toBeNull();
    expect(element("destination")).toBeNull();
    keyboard.height = 310;
    await act(async () => atlas?.click());
    await type("Sort the scans");
    expect(element("destination")?.textContent).toBe("Atlas · Studio");
    await pressNew();
    expect((element("mobile-composer-input") as HTMLTextAreaElement).value).toBe("Sort the scans");
    expect(picker()?.textContent).toContain("Atlas");
    expect(picker()?.getAttribute("aria-label")).toBe("Projects, Atlas");

    keyboard.height = 0;
    await type("");
    await pressNew();
    expect(element("destination")).toBeNull();
    expect(picker()?.textContent).toContain(initial);
    expect(picker()?.getAttribute("aria-label")).toBe(spoken);
  } finally {
    act(() => root.unmount());
    session.environment = previousEnvironment;
    checkoutProjects.mockResolvedValue([]);
  }
});

it("copies a prompt link from the + menu, with no file to take, and adds nothing to the page while typing", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const element = (testId: string) =>
    document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  listInbox.mockResolvedValue({ rows: [], failures: [] });
  try {
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(MobileThreadsProvider, {
            children: createElement(Opens, {
              onOpenThread: () => undefined,
              children: createElement(NewButton, { key: "new" }),
            }),
          }),
        }),
      ),
    );
    await act(async () => element("new")?.click());
    const controls = () =>
      [...container.querySelectorAll("[data-testid]")].map((node) =>
        node.getAttribute("data-testid"),
      );
    // No model here takes a file, and the link is still offered; off with nothing to link to.
    const copy = () => element("mobile-attach-prompt-link");
    await act(async () => element("mobile-composer-attach")?.click());
    expect(copy()?.getAttribute("aria-disabled")).toBe("true");
    expect(element("mobile-attach-file")).toBeNull();
    await act(async () => element("mobile-sheet-close")?.click());

    const before = controls();
    const input = element("mobile-composer-input") as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        input,
        "Plan a trip",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(controls()).toEqual(before);

    await act(async () => element("mobile-composer-attach")?.click());
    await act(async () => copy()?.click());
    await vi.waitFor(() =>
      expect(element("mobile-new-thread-prompt-link-notice")?.textContent).toBe(
        "Prompt link copied",
      ),
    );
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(expect.stringContaining("Plan+a+trip"));
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
