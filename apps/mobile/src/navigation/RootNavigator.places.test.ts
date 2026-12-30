// @vitest-environment jsdom
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppState, type AppStateStatus } from "react-native";
import { AppVaultGate } from "../security/AppVaultGate";
import type { UnlockLocation } from "./unlockLocation";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { SHELL_SETTINGS_PATH } from "@octant/contracts";
import { MOVE_PHONE_PATH } from "@octant/contracts/thread-move-requests";
import type {
  MobileInboxRow,
  MobileRemoteTransport,
  MobileTranscriptSearch,
} from "@octant/client-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SafeAreaInsetsContext, SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "../../design-system/theme";
import type { MobileSessionContextValue } from "../session/MobileSessionContext";
import type { NativeKeyboardScopeProps } from "../ui/NativeKeyboardScope";
import { DEEP_LINK_HOST_NOT_PAIRED } from "./deepLinkNavigation";
import { liveThreadDrafts } from "../inbox/threadDrafts";
import { threadEntryFocus } from "../notifications/threadEntryFocus";
import { livePlaceListState } from "./placeListState";
import { RootNavigator, type RootNavigatorProps } from "./RootNavigator";
import { SIDEBAR_ROW } from "../ui/sidebarRow";

const context = vi.hoisted(() => {
  Object.assign(globalThis, {
    __DEV__: true,
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  return {
    session: undefined as unknown,
    navigation:
      undefined as import("../appearance/AppearanceStore").AppearancePreferences["navigation"],
    rows: [] as ReadonlyArray<unknown>,
    older: new Map<string, ReadonlyArray<MobileInboxRow>>(),
    projects: [] as ReadonlyArray<{ readonly projectId: string; readonly name: string }>,
    shortcut: undefined as NativeKeyboardScopeProps["onShortcut"],
    accessReason: undefined as string | undefined,
    sheetOpen: false,
    detailsOpened: 0,
    /** The computer new threads go to, and the thread it answers a send with. */
    placement: undefined as unknown,
    created: undefined as unknown,
  };
});

const transcriptSearch = vi.hoisted(() =>
  vi.fn<(t: MobileRemoteTransport, query: string) => Promise<MobileTranscriptSearch>>(),
);
vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  searchMobileTranscripts: transcriptSearch,
  listAllHostsMobileInbox: async (
    transports: ReadonlyArray<MobileRemoteTransport>,
    options: { readonly onHost?: (answer: unknown) => void },
  ) => {
    for (const { hostId } of transports) {
      const older = context.older.get(hostId);
      options.onHost?.({
        hostId,
        modes: "all",
        rows: context.rows.filter((row) => (row as MobileInboxRow).hostId === hostId),
        ...(older === undefined ? {} : { olderSettled: { count: older.length, before: "cursor" } }),
      });
    }
    return { rows: context.rows, failures: [] };
  },
  readMobileThreadPage: async ({ hostId }: MobileRemoteTransport) => {
    const rows = context.older.get(hostId);
    context.older.delete(hostId);
    return { rows };
  },
  readMobileHostInbox: async ({ hostId }: MobileRemoteTransport) => ({
    hostId,
    modes: "all",
    rows: context.rows.filter((row) => (row as MobileInboxRow).hostId === hostId),
  }),
  fetchMobileFolderProjects: async () => [],
  fetchMobileCheckoutProjects: async () => context.projects,
}));
vi.mock("../inbox/MobileThreadsContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../inbox/MobileThreadsContext")>()),
  mobileDraftsReady: () => true,
}));
vi.mock("../ui/NativeKeyboardScope", () => ({
  NativeKeyboardScope: (props: NativeKeyboardScopeProps) => {
    if (props.shortcutsEnabled) context.shortcut = props.onShortcut;
    return props.children;
  },
}));
// The virtualized list measures what is on screen, which jsdom cannot; here it
// draws every row, so what the lists hold can be read.
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    readonly data: ReadonlyArray<unknown>;
    readonly renderItem: (info: { readonly item: unknown; readonly index: number }) => ReactNode;
    readonly keyExtractor: (item: unknown, index: number) => string;
    readonly ListHeaderComponent?: ReactNode;
    readonly ListFooterComponent?: ReactNode;
    readonly testID?: string;
  }) =>
    createElement(
      "div",
      { "data-testid": props.testID },
      props.ListHeaderComponent,
      props.data.map((item, index) =>
        createElement(
          Fragment,
          { key: props.keyExtractor(item, index) },
          props.renderItem({ item, index }),
        ),
      ),
      props.ListFooterComponent,
    ),
}));
// Its native views have no browser build the test can load.
vi.mock("react-native-screens", () => ({}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassSurface")),
  ScreenCanvas: (props: { readonly children: unknown }) => props.children,
}));
vi.mock("../appearance/AppearanceContext", () => ({
  useAppearance: () => ({
    setNavigation: (next: typeof context.navigation) => {
      context.navigation = next;
    },
    preferences: {
      effect: "none",
      picture: "plain",
      threadArrangement: "status",
      navigation: context.navigation,
    },
  }),
}));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => context.session as MobileSessionContextValue,
}));
vi.mock("../inbox/usePlacement", () => ({
  usePlacement: () => ({
    placementTransport: context.placement,
    placementAccessReason: context.accessReason,
    createFolderlessThread: async () => context.created,
    staleGate: { allowProductMutations: true },
    models: { options: [] },
    modelLabel: "Host models",
    refreshPlacement: () => undefined,
    setModelOptionId: () => undefined,
    modelOptionValues: {},
    setModelOptionValue: () => undefined,
  }),
}));
vi.mock("../voice/useVoiceDictation", () => ({ useVoiceDictation: () => undefined }));
// The pickers are the system's own; nothing here picks a file.
vi.mock("../inbox/thread/pickAttachment", () => ({
  pickAttachment: async () => ({ status: "canceled" }),
  pasteClipboardImage: async () => ({ status: "empty" }),
  discardPickedCopy: () => undefined,
}));
vi.mock("../notifications/usePhoneNotificationRotation", () => ({
  usePhoneNotificationRotation: () => undefined,
}));
vi.mock("../notifications/mobileNotificationPort", () => ({ mobileNotificationPort: {} }));
vi.mock("../notifications/mobilePushRegistrationBook", () => ({
  mobilePushRegistrationBook: () => ({ onTurnedOn: () => () => undefined }),
}));
vi.mock("../hosts/HostsScreen", () => ({
  HostsScreen: (props: {
    readonly notice?: string;
    readonly page?: { readonly kind: string };
    readonly onOpenPage?: (page: { readonly kind: "navigation" }) => void;
  }) =>
    createElement(
      "div",
      { "data-testid": "settings", "data-page": props.page?.kind },
      props.notice,
      props.page?.kind === "navigation"
        ? createElement("div", { "data-testid": "navigation-settings" })
        : createElement("button", {
            "data-testid": "edit-navigation",
            onClick: () => props.onOpenPage?.({ kind: "navigation" }),
          }),
    ),
}));
vi.mock("../todos/TodosScreen", () => ({
  TodosScreen: () => createElement("div", { "data-testid": "todos" }),
}));
vi.mock("../inbox/ThreadRowActionsSheet", () => ({
  ThreadRowActionsSheet: (props: { readonly snoozeOnly?: boolean; readonly row: MobileInboxRow }) =>
    props.snoozeOnly
      ? createElement("div", { "data-testid": "snooze-times" }, props.row.title)
      : null,
}));
vi.mock("../inbox/CheckoutSheet", () => ({ CheckoutSheet: () => null }));
vi.mock("../ui/ModelPickerSheet", () => ({ ModelPickerSheet: () => null }));
vi.mock("../inbox/NewThreadScreen", async () => {
  const { useNewThreadPage } = await import("../inbox/NewThreadContext");
  return {
    // The page as the navigation sees it: where it stands, and a send.
    NewThreadScreen: (props: { readonly stageBar?: unknown }) => {
      const page = useNewThreadPage();
      return createElement(
        "div",
        { "data-testid": props.stageBar === undefined ? "new-thread-page" : "new-thread-stage" },
        createElement("button", { "data-testid": "new-thread-send", onClick: page.onSubmit }),
      );
    },
  };
});
vi.mock("../inbox/ThreadScreen", async () => {
  const { DecisionReviewBar } = await import("../inbox/NextThreadBar");
  // The real bar, so an open thread on the workbench hands More its actions.
  const { StageHeaderBar } =
    await vi.importActual<typeof import("./StageHeaderBar")>("./StageHeaderBar");
  return {
    ThreadScreen: (props: {
      readonly inspectorHost?: import("../inbox/ThreadScreen").ThreadInspectorHost | undefined;
      readonly focusTurnId?: string;
      readonly focusMessage?: { readonly role: string };
      readonly focusDesign?: { readonly canvasId: string; readonly blockId: string };
      readonly selected?: MobileInboxRow;
      readonly decisionReview?: import("../inbox/NextThreadBar").DecisionReviewControl | undefined;
      readonly stageBar?: import("./StageHeaderBar").StageBarControls;
    }) =>
      createElement(
        "div",
        null,
        props.stageBar === undefined
          ? null
          : createElement(StageHeaderBar, {
              controls: props.stageBar,
              title: props.selected?.title ?? "",
              actions: [
                {
                  label: "Details",
                  icon: "ellipsis-horizontal",
                  onPress: () => {
                    context.detailsOpened += 1;
                  },
                  testID: "mobile-thread-details-open",
                },
              ],
            }),
        createElement(
          "div",
          {
            "data-testid": "thread",
            "data-turn": props.focusTurnId,
            "data-role": props.focusMessage?.role,
            "data-design": props.focusDesign && props.focusDesign.blockId,
            "data-host": props.selected?.hostId,
            "data-title": props.selected?.title,
          },
          props.selected?.threadId,
        ),
        props.inspectorHost &&
          createElement("button", {
            "data-testid": "request-review",
            onClick: () => props.inspectorHost?.setOpen(true),
          }),
        props.decisionReview && createElement(DecisionReviewBar, props.decisionReview),
      ),
  };
});
vi.mock("../ui/CountTile", () => ({
  CountTile: (props: {
    readonly testID: string;
    readonly count: number;
    readonly onPress: () => void;
  }) =>
    createElement(
      "button",
      { "data-testid": props.testID, onClick: props.onPress },
      String(props.count),
    ),
}));

const studio = "11111111-1111-4111-8111-111111111111";
const laptop = "22222222-2222-4222-8222-222222222222";
const row = (threadId: string, fields: Partial<MobileInboxRow> = {}): MobileInboxRow => ({
  hostId: studio,
  mode: "code",
  threadId,
  title: threadId,
  status: "active",
  freshness: "2026-11-25T08:00:00.000Z",
  ...fields,
});
const pairedDevice = (hostId: string) =>
  Response.json({
    deviceId: laptop,
    deviceLabel: "Phone",
    origin: "https://mac.example.test",
    credentialGeneration: 1,
    createdAt: "2026-08-03T00:00:00.000Z",
    expiresAt: "2026-09-03T00:00:00.000Z",
    lastSeenAt: "2026-08-03T07:00:00.000Z",
    state: "active",
    actsAsHostPerson: hostId === studio,
  });
const transport = (hostId: string): MobileRemoteTransport => ({
  hostId,
  authenticatedFetch: async () => Response.json({}),
});
const session = {
  environment: { kind: "live" },
  hosts: [
    { hostId: studio, label: "Studio" },
    { hostId: laptop, label: "Laptop" },
  ],
  hostsLoaded: true,
  hostsError: undefined,
  health: [],
  transport: transport(studio),
  transports: [transport(studio), transport(laptop)],
  transportForHost: () => undefined,
  inboxHostFilter: "all",
  setInboxHostFilter: () => undefined,
};

let root: Root;
let container: HTMLElement;

async function settle(): Promise<void> {
  for (let turn = 0; turn < 3; turn += 1)
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
}
const device = {
  hasDeviceCredential: async () => true,
  authenticate: async () => "confirmed" as const,
};

async function render(
  props: RootNavigatorProps = {},
  rightInset = 0,
  leftInset = 0,
): Promise<void> {
  const screens = createElement(RootNavigator, props);
  const navigator = props.unlockLocation
    ? createElement(AppVaultGate, { authenticator: device, children: screens })
    : screens;
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(SafeAreaProvider, {
          initialMetrics: {
            frame: { x: 0, y: 0, width: 390, height: 844 },
            insets: { top: 47, right: 0, bottom: 34, left: 0 },
          },
          // The browser provider measures zero in jsdom, even with initial metrics.
          children:
            rightInset || leftInset
              ? createElement(SafeAreaInsetsContext.Provider, {
                  value: { top: 0, right: rightInset, bottom: 20, left: leftInset },
                  children: navigator,
                })
              : navigator,
        }),
      }),
    ),
  );
  await settle();
}
/** The element of that name a person can see: places kept in the background are not shown. */
function seen(testId: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)].find(
    (element) => {
      for (let node: HTMLElement | null = element; node !== null; node = node.parentElement)
        if (
          node.style.display === "none" ||
          node.getAttribute("aria-hidden") === "true" ||
          getComputedStyle(node).display === "none"
        )
          return false;
      return true;
    },
  );
}
/** The room left empty under a page, from its own view out to the window. */
function roomUnder(testId: string): number {
  let room = 0;
  for (let node = seen(testId)?.parentElement; node; node = node.parentElement)
    room += parseFloat(getComputedStyle(node).paddingBottom) || 0;
  return room;
}
/** How far down the window a control is centred, from the drawn styles. */
function centreOf(testId: string): number {
  const own = seen(testId);
  if (own === undefined) throw new Error(`${testId} is not shown`);
  const px = (value: string) => parseFloat(value) || 0;
  const tall = (style: CSSStyleDeclaration) => Math.max(px(style.height), px(style.minHeight));
  let centre = tall(getComputedStyle(own)) / 2;
  for (let node = own; node.parentElement; node = node.parentElement) {
    const around = getComputedStyle(node.parentElement);
    const row = around.flexDirection === "row";
    if (row && around.alignItems === "center" && tall(around) > 0) {
      centre = (tall(around) + px(around.paddingTop)) / 2;
      continue;
    }
    centre += px(around.paddingTop);
    for (let above = row ? null : node.previousElementSibling; above;) {
      const style = getComputedStyle(above);
      if (style.position !== "absolute" && style.display !== "none") centre += tall(style);
      above = above.previousElementSibling;
    }
  }
  return centre;
}
async function press(testId: string): Promise<void> {
  const element = seen(testId);
  if (element === undefined) throw new Error(`${testId} is not shown`);
  await act(async () => element.click());
  await settle();
}
/** What a place keeps in its bar's menu rather than as a button. */
async function pressInMenu(testId: string, group = "page"): Promise<void> {
  await press("mobile-header-more");
  await press(`mobile-header-more-${group}-${testId}`);
}
// Changing the width also updates mounted screens when a test restores it.
async function resize(width: number): Promise<void> {
  await act(async () => {
    Object.defineProperty(document.documentElement, "clientWidth", {
      configurable: true,
      value: width,
    });
    window.dispatchEvent(new Event("resize"));
  });
  await settle();
}
async function typeInSearch(field: HTMLElement | undefined, query: string) {
  if (!(field instanceof HTMLInputElement)) throw new Error("the search field is not shown");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, query);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function back(): Promise<void> {
  const button = [...container.querySelectorAll<HTMLElement>("[aria-label]")].filter((element) =>
    /back$/i.test(element.getAttribute("aria-label") ?? ""),
  );
  // The header answers on the next frame.
  await act(async () => {
    button.at(-1)?.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  await settle();
}

beforeEach(() => {
  transcriptSearch.mockReset().mockResolvedValue({ status: "ready", hits: [], truncated: false });
  context.session = session;
  context.navigation = undefined;
  context.projects = [];
  context.shortcut = undefined;
  context.accessReason = undefined;
  context.placement = undefined;
  context.created = undefined;
  context.older.clear();
  context.rows = [
    row("code", { live: "working" }),
    row("work", { mode: "work" }),
    row("chat", { mode: "chat", hostId: laptop }),
    row("waiting", { live: "needs-input", waitingAsk: { label: "Approval" } }),
  ];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  vi.restoreAllMocks();
  act(() => root.unmount());
  document.body.replaceChildren();
});

describe("the phone's navigation", () => {
  it("shows messages from a fast computer while another is still searching, then retries just that computer", async () => {
    const slow = Promise.withResolvers<MobileTranscriptSearch>();
    transcriptSearch.mockImplementation(async ({ hostId }) =>
      hostId === laptop
        ? slow.promise
        : {
            status: "ready",
            truncated: false,
            hits: [
              {
                hostId: studio,
                mode: "code",
                threadId: "code",
                turnId: "turn",
                title: "Session",
                snippet: "quartz clock",
              },
            ],
          },
    );
    await render();
    await pressInMenu("mobile-threads-go-to");
    await typeInSearch(seen("mobile-go-to-input"), "quartz");
    expect(seen("mobile-search-progress")?.textContent).toContain("Searching");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    const result = seen("mobile-go-to-message-" + studio + ":code:code:turn");
    expect(result?.textContent).toContain("quartz clock");
    expect(result?.textContent).toContain("Studio");
    expect(seen("mobile-search-progress")?.textContent).toContain("1 of 2");
    await act(async () => slow.resolve({ status: "unavailable", message: "Not available" }));
    transcriptSearch.mockResolvedValue({ status: "ready", hits: [], truncated: false });
    await press("mobile-search-retry-" + laptop);
    expect(transcriptSearch.mock.calls.map(([t]) => t.hostId)).toEqual([studio, laptop, laptop]);
    expect(seen("mobile-search-retry-" + laptop)).toBeUndefined();
    await typeInSearch(seen("mobile-go-to-input"), "different");
    expect(seen("mobile-go-to-message-" + studio + ":code:code:turn")).toBeUndefined();
  });

  it("keeps earlier matches when another computer reconnects and returns a full page", async () => {
    context.session = { ...session, transports: session.transports.slice(1) };
    transcriptSearch.mockImplementation(async ({ hostId }) => ({
      status: "ready",
      truncated: false,
      hits: Array.from({ length: hostId === studio ? 8 : 1 }, (_, index) => ({
        hostId,
        mode: "code",
        threadId: "code",
        turnId: String(index),
        title: "Result",
        snippet: "quartz clock",
      })),
    }));
    await render();
    await pressInMenu("mobile-threads-go-to");
    await typeInSearch(seen("mobile-go-to-input"), "quartz");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    const first = "mobile-go-to-message-" + laptop + ":code:code:0";
    expect(seen(first)).toBeDefined();
    context.session = session;
    await render();
    expect(seen(first)).toBeDefined();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(transcriptSearch.mock.calls.map(([t]) => t.hostId)).toEqual([laptop, studio]);
    expect(seen(first)).toBeDefined();
    expect(seen("mobile-go-to-message-" + studio + ":code:code:0")).toBeDefined();
    expect(seen("mobile-search-progress")?.textContent).toContain("Narrow your search");
  });

  it("opens Go to anything by touch and shortcut without replacing the phone's thread search", async () => {
    context.accessReason = "Read-only";
    livePlaceListState.threads.keep({ search: "work" });
    try {
      await render();
      await pressInMenu("mobile-threads-go-to");
      expect(seen("mobile-go-to-input")).toHaveProperty("value", "work");
      await typeInSearch(seen("mobile-go-to-input"), "");
      expect(seen("mobile-go-to-action-new-thread")).toBeUndefined();
      expect(seen("mobile-go-to-action-sidebar")).toBeUndefined();
      expect(seen("mobile-go-to-action-overview")).toBeUndefined();
      await typeInSearch(seen("mobile-go-to-input"), "settings");
      await press("mobile-go-to-action-settings");
      expect(seen("settings")).toBeDefined();
      await act(async () => context.shortcut?.("quick-open"));
      await typeInSearch(seen("mobile-go-to-input"), "code");
      await press(`mobile-go-to-thread-${studio}:code:code`);
      expect(seen("thread")?.textContent).toBe("code");
      await act(async () => context.shortcut?.("search"));
      await settle();
      expect(seen("mobile-threads-active-query")?.textContent).toContain("work");
    } finally {
      act(() => livePlaceListState.threads.keep({ search: "" }));
    }
  });

  it("focuses the phone's thread search when the search shortcut is pressed", async () => {
    await render();
    // The browser only mounts the native bar's stand-in after its button is pressed.
    const button = container.querySelector<HTMLElement>('[aria-label="Search"]');
    await act(async () => button?.click());
    const field = container.querySelector<HTMLInputElement>('[placeholder="Search threads"]');
    if (!field) throw new Error("The thread search is missing");
    await act(async () => field.blur());
    await act(async () => context.shortcut?.("search"));
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(document.activeElement).toBe(field);
  });

  it("keeps a search open across a fold and opens the first result on the new layout", async () => {
    const previous = document.documentElement.clientWidth;
    try {
      await resize(1024);
      await render();
      await press("mobile-stage-more");
      await press("mobile-stage-more-app-go-to");
      await typeInSearch(seen("mobile-go-to-input"), "waiting");
      await resize(390);
      const input = seen("mobile-go-to-input");
      if (!(input instanceof HTMLInputElement)) throw new Error("The search was lost");
      expect(input.value).toBe("waiting");
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      await settle();
      expect(seen("thread")?.textContent).toBe("waiting");
    } finally {
      await resize(previous);
    }
  });

  it.each([390, 1024])(
    "opens the thread list and the notification choices from the activity widget at %i points",
    async (width) => {
      const previous = document.documentElement.clientWidth;
      context.rows = [row("resting")];
      try {
        await resize(width);
        await render({ pendingQuickAction: "inbox" });
        await render({ pendingQuickAction: "threads" });
        expect(seen("mobile-home-thread-row-code-resting")).toBeDefined();
        await render({ pendingQuickAction: "notifications" });
        // The page stands over the Settings list on a phone, alone in the pane beside it.
        const pages = [...container.querySelectorAll('[data-testid="settings"]')];
        expect(pages.at(-1)?.getAttribute("data-page")).toBe("notifications");
      } finally {
        await resize(previous);
      }
    },
  );

  it.each([390, 1024])(
    "offers only Projects from the Project shortcut at %i points",
    async (width) => {
      const previous = document.documentElement.clientWidth;
      const reset = livePlaceListState.threads.read();
      context.projects = [{ projectId: "notes", name: "Team notes" }];
      context.rows = [row("notes", { projectId: "notes" })];
      try {
        await resize(width);
        await render({ pendingQuickAction: "projects" });
        expect(seen("mobile-go-to-action-activity")).toBeUndefined();
        expect(seen(`mobile-go-to-thread-${studio}:code:notes`)).toBeUndefined();
        await typeInSearch(seen("mobile-go-to-input"), "notes studio");
        expect(seen("mobile-go-to-filter")).toBeUndefined();
        expect(seen("mobile-search-progress")).toBeUndefined();
        expect(transcriptSearch).not.toHaveBeenCalled();
        await press(`mobile-go-to-project-${studio}:notes`);
        expect(livePlaceListState.threads.read().project).toEqual({
          hostId: studio,
          projectId: "notes",
        });
        await act(async () => context.shortcut?.("quick-open"));
        expect(seen("mobile-go-to-action-activity")).toBeDefined();
      } finally {
        act(() => livePlaceListState.threads.keep(reset));
        await resize(previous);
      }
    },
  );

  it.each([390, 669])("opens a Project on its computer in Threads at %i points", async (width) => {
    const previous = document.documentElement.clientWidth;
    const reset = livePlaceListState.threads.read();
    const chooseHost = vi.fn();
    context.session = {
      ...session,
      setInboxHostFilter: chooseHost,
      health: [
        { hostId: studio, kind: "ready" },
        { hostId: laptop, kind: "ready" },
      ],
    };
    context.projects = [{ projectId: "notes", name: "Team notes" }];
    context.rows = [
      row("first", { projectId: "notes" }),
      row("second", { hostId: laptop, projectId: "notes" }),
    ];
    livePlaceListState.threads.keep({ search: "old", collectionId: "elsewhere" });
    try {
      await resize(width);
      await render();
      await press("mobile-tab-inbox");
      await act(async () => context.shortcut?.("quick-open"));
      await typeInSearch(seen("mobile-go-to-input"), "notes laptop");
      await press(`mobile-go-to-project-${laptop}:notes`);
      expect(chooseHost).toHaveBeenCalledWith(laptop);
      const list = seen("mobile-threads");
      expect(list?.textContent).toContain("Team notes");
      expect(
        list?.querySelector('[data-testid="mobile-home-thread-row-code-second"]'),
      ).toBeTruthy();
      expect(list?.querySelector('[data-testid="mobile-home-thread-row-code-first"]')).toBeNull();
      await press("mobile-threads-project-overview");
      expect(seen("mobile-project-overview")).toBeDefined();
      expect(seen("mobile-briefing")).toBeDefined();
    } finally {
      act(() => livePlaceListState.threads.keep({ ...reset, collectionId: undefined }));
      await resize(previous);
    }
  });

  it("opens on Threads, with Inbox, Pull requests and Settings beside it in the bar, while Bots stays hidden until its work lands", async () => {
    await render();
    const tabs = [...container.querySelectorAll('[role="tab"]')].map((tab) =>
      tab.getAttribute("aria-label"),
    );
    expect(tabs).toEqual(["Threads", "Inbox", "Pull requests", "Settings"]);
    // The thread list is the first thing shown, with To-dos in its bar.
    expect(seen("mobile-threads")).toBeDefined();
  });

  it("toggles threads without opening them, drops folded rows and exits on leaving the list", async () => {
    const { folded } = livePlaceListState.threads.read();
    context.session = {
      ...session,
      hosts: session.hosts.map((host) => ({ ...host, keyId: "selection" })),
      transports: session.hosts.map(({ hostId }): MobileRemoteTransport => ({
        hostId,
        authenticatedFetch: async ({ path }) =>
          path === "/api/remote/auth/device" ? pairedDevice(hostId) : Response.json({}),
      })),
    };
    try {
      context.rows = [
        row("first", { version: 2 }),
        row("other", { version: 4, hostId: laptop, live: "working" }),
      ];
      await render();
      await press("mobile-header-more");
      await press("mobile-header-more-page-mobile-thread-select");
      const count = () => seen("mobile-selection-count")?.textContent;
      expect(count()).toBe("0 selected");
      await press("mobile-home-thread-row-code-first");
      expect(count()).toBe("1 selected");
      expect(seen("thread")).toBeUndefined();
      await press("mobile-home-thread-row-code-first");
      expect(count()).toBe("0 selected");
      await press("mobile-selection-all");
      expect(count()).toBe("2 selected");
      expect(seen("mobile-selection-put-away")).toBeUndefined();
      await press("mobile-home-group-working-toggle");
      expect(count()).toBe("1 selected");
      expect(seen("mobile-selection-put-away")).toBeDefined();
      await press("mobile-home-group-working-toggle");
      expect(count()).toBe("1 selected");
      await press("mobile-tab-inbox");
      await press("mobile-tab-threads");
      expect(count()).toBeUndefined();
    } finally {
      act(() => livePlaceListState.threads.keep({ folded }));
    }
  });

  it("keeps the iPad's open thread separate from the selection across computers", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      context.rows = [row("same", { version: 1 }), row("same", { hostId: laptop, version: 2 })];
      await render();
      await press("mobile-home-thread-row-code-same");
      const open = seen("thread")?.dataset.host;
      await press("mobile-sidebar-title");
      await press("mobile-sidebar-title-list-select");
      expect(seen("mobile-selection-count")?.textContent).toBe("0 selected");
      await press("mobile-home-thread-row-code-same");
      expect(seen("mobile-selection-count")?.textContent).toBe("1 selected");
      await press("mobile-selection-all");
      expect(seen("mobile-selection-count")?.textContent).toBe("2 selected");
      await press("mobile-selection-done");
      expect(seen("mobile-selection-count")).toBeUndefined();
      expect(seen("thread")?.dataset.host).toBe(open);
    } finally {
      await resize(width);
    }
  });

  it("keeps the shelves that hold something below the main list on phone and unfolded, and uses one list when short", async () => {
    const { clientWidth, clientHeight } = document.documentElement;
    const { folded } = livePlaceListState.threads.read();
    const size = async (width: number, height: number) => {
      Object.defineProperty(document.documentElement, "clientHeight", {
        configurable: true,
        value: height,
      });
      await resize(width);
    };
    try {
      context.rows = [row("first"), row("second"), row("busy", { live: "working" })];
      livePlaceListState.threads.keep({ folded: new Set(["snoozed", "settled"]) });
      await size(390, 844);
      await render();
      const foot = () => seen("mobile-threads-shelves");
      const busy = () => seen("mobile-home-thread-row-code-busy");
      const main = () => seen("mobile-home-thread-list");
      expect(foot()?.contains(busy()!)).toBe(true);
      expect(main()?.contains(seen("mobile-home-thread-row-code-first")!)).toBe(true);
      expect(foot()?.textContent).toContain("Working1");
      expect(seen("mobile-home-group-snoozed-toggle")).toBeUndefined();
      expect(seen("mobile-home-group-settled-toggle")).toBeUndefined();
      await press("mobile-home-group-working-toggle");
      expect(busy()).toBeUndefined();
      await size(1000, 704);
      expect(foot()?.textContent).toContain("Working1");
      expect(busy()).toBeUndefined();
      await press("mobile-home-group-working-toggle");
      expect(foot()?.contains(busy()!)).toBe(true);
      await size(844, 390);
      expect(foot()).toBeUndefined();
      expect(main()?.contains(busy()!)).toBe(true);
    } finally {
      act(() => livePlaceListState.threads.keep({ folded }));
      await size(clientWidth, clientHeight);
    }
  });

  it("tells Projects of one name apart by their computer in the sidebar's menu", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      context.projects = [{ projectId: "notes", name: "Team notes" }];
      context.rows = [row("first", { projectId: "notes" })];
      await render();
      await press("mobile-sidebar-title");
      const named = [studio, laptop].map(
        (hostId) => seen(`mobile-sidebar-title-projects-${hostId}:notes`)?.textContent,
      );
      expect(named.every((name) => name?.startsWith("Team notes · "))).toBe(true);
      expect(new Set(named).size).toBe(2);
    } finally {
      await resize(width);
    }
  });

  it("keeps hidden places reachable and carries promoted pages and their selection across a fold", async () => {
    const original = document.documentElement.clientWidth;
    context.navigation = {
      phone: ["todos", "activity", "threads"],
      rail: ["activity", "todos", "inbox"],
    };
    try {
      await render();
      const tabs = () =>
        [...container.querySelectorAll('[role="tab"]')].map((tab) =>
          tab.getAttribute("aria-label"),
        );
      expect(tabs()).toEqual(["To-dos", "Overview", "Threads", "More"]);
      await press("mobile-tab-more");
      await press("mobile-more-places-settings");
      expect(seen("settings")).toBeDefined();
      await press("mobile-tab-activity");
      expect(seen("mobile-activity")).toBeDefined();
      await resize(951);
      expect(seen("mobile-tab-activity")?.getAttribute("aria-selected")).toBe("true");
      await press("mobile-tab-todos");
      expect(seen("todos")).toBeDefined();
      await resize(390);
      expect(seen("mobile-tab-todos")?.getAttribute("aria-selected")).toBe("true");
      expect(seen("todos")).toBeDefined();
      await resize(669);
      await press("mobile-stage-more");
      await press("mobile-stage-more-app-settings");
      expect(seen("settings")).toBeDefined();
      await press("edit-navigation");
      await resize(390);
      expect(seen("navigation-settings")).toBeDefined();
      expect(seen("mobile-tab-more")?.getAttribute("aria-selected")).toBe("true");
    } finally {
      await resize(original);
    }
  });

  it("remembers a completed sidebar drag and restores its width after a narrow window", async () => {
    const original = document.documentElement.clientWidth;
    await resize(951);
    try {
      await render();
      const grip = seen("mobile-sidebar-resize");
      if (!grip) throw new Error("The sidebar has no resize handle");
      const move = (type: string, clientX: number) =>
        act(async () => {
          grip.dispatchEvent(
            new MouseEvent(type, { bubbles: true, clientX, buttons: type === "mouseup" ? 0 : 1 }),
          );
        });
      await move("mousedown", 280);
      await move("mousemove", 396);
      expect(context.navigation).toBeUndefined();
      await move("mouseup", 396);
      expect(context.navigation).toEqual({ sidebarWidth: 420 });
      await resize(744);
      expect(seen("mobile-sidebar-resize")?.getAttribute("aria-valuenow")).toBe("320");
      await resize(951);
      expect(seen("mobile-sidebar-resize")?.getAttribute("aria-valuenow")).toBe("420");
    } finally {
      await resize(original);
    }
  });

  it("reserves the left cutout outside usable sidebar width on unfolded iPhone Duo", async () => {
    const original = document.documentElement.clientWidth;
    await resize(951);
    try {
      await render({}, 0, 84);
      const grip = seen("mobile-sidebar-resize");
      expect(grip?.getAttribute("aria-valuenow")).toBe("304");
      const sidebar = seen("mobile-pad-sidebar");
      expect(sidebar).toBeDefined();
      expect(getComputedStyle(sidebar!).paddingLeft).toBe("84px");
      expect(getComputedStyle(sidebar!.parentElement!).width).toBe("388px");
      // The mark starts the sidebar's one line on the list's own edge.
      const line = seen("mobile-sidebar-brand")?.parentElement;
      expect(line && getComputedStyle(line).paddingLeft).toBe(`${String(SIDEBAR_ROW.edge)}px`);
    } finally {
      await resize(original);
    }
  });

  it("heads the list, the open thread and the controls on one line, also under the demo's label", async () => {
    const original = document.documentElement.clientWidth;
    await resize(1200);
    try {
      await render();
      await press("mobile-home-thread-row-code-code");
      const heads = () =>
        ["mobile-sidebar-brand", "mobile-sidebar-toggle", "mobile-new-thread"].map(centreOf);
      const [line] = heads();
      expect(heads()).toEqual([line, line, line]);
      // Selecting threads puts its own line where the list's was.
      await press("mobile-sidebar-title");
      await press("mobile-sidebar-title-list-select");
      expect(centreOf("mobile-selection-done")).toBe(line);
      await press("mobile-selection-done");
      await render({ stageBanner: createElement("div", null, "Offline demo") });
      const [lowered] = heads();
      expect(lowered).toBeGreaterThan(line ?? 0);
      expect(heads()).toEqual([lowered, lowered, lowered]);
    } finally {
      await resize(original);
    }
  });

  it("gives a conversation the whole stage and restores its sidebar without remounting it", async () => {
    const original = document.documentElement.clientWidth;
    await resize(951);
    try {
      await render();
      await press("mobile-home-thread-row-code-code");
      const thread = seen("thread");
      expect(thread).toBeDefined();
      await press("mobile-stage-more");
      await press("mobile-stage-more-app-conversation");
      expect(seen("mobile-pad-controls")).toBeUndefined();
      expect(seen("mobile-sidebar-resize")).toBeUndefined();
      expect(seen("thread")).toBe(thread);
      await press("mobile-conversation-exit");
      expect(seen("mobile-pad-controls")).toBeDefined();
      expect(seen("mobile-sidebar-resize")).toBeDefined();
      expect(seen("thread")).toBe(thread);
    } finally {
      await resize(original);
    }
  });

  it("leaves Conversation only to show a requested review on a tablet", async () => {
    const original = document.documentElement.clientWidth;
    await resize(1200);
    try {
      await render();
      await press("mobile-home-thread-row-code-code");
      await press("mobile-stage-more");
      await press("mobile-stage-more-app-conversation");
      expect(seen("mobile-conversation-exit")).toBeDefined();
      await press("request-review");
      expect(seen("mobile-conversation-exit")).toBeUndefined();
      expect(seen("mobile-pad-controls")).toBeDefined();
    } finally {
      await resize(original);
    }
  });

  it("lists every kind on paired computers without asking which kind to show", async () => {
    await render();
    await press("mobile-tab-threads");
    for (const name of ["code-code", "work-work", "chat-chat"])
      expect(seen(`mobile-home-thread-row-${name}`)).toBeDefined();
    expect(seen("mobile-threads-mode")).toBeUndefined();
    expect(seen("mobile-threads-role")).toBeUndefined();
  });

  it("can narrow the shared list to coordinators across Project kinds", async () => {
    context.rows = [
      row("code", { coordinator: true }),
      row("work", { mode: "work", coordinator: true }),
      row("other"),
    ];
    await render();
    await press("mobile-tab-threads");
    await press("mobile-threads-role");
    expect(seen("mobile-threads-role-code")).toBeUndefined();
    await press("mobile-threads-role-coordinators");
    expect(seen("mobile-home-thread-row-code-code")).toBeDefined();
    expect(seen("mobile-home-thread-row-work-work")).toBeDefined();
    expect(seen("mobile-home-thread-row-code-other")).toBeUndefined();
  });

  it("offers to save a selected Project on its own computer even when browsing all computers", async () => {
    context.session = { ...session, environment: { kind: "mock", offlineDemo: true } };
    livePlaceListState.threads.keep({ project: { hostId: laptop, projectId: "notes" } });
    try {
      await render();
      await press("mobile-thread-views-open");
      expect(seen("mobile-view-computer")?.textContent).toBe("Laptop");
    } finally {
      act(() => livePlaceListState.threads.keep({ project: "all" }));
    }
  });

  it("reaches a saved view's first match on an older page and follows edits by ID", async () => {
    let mode = "work";
    const paired: MobileRemoteTransport = {
      hostId: studio,
      authenticatedFetch: async ({ path }) => {
        if (path === "/api/remote/auth/device") return pairedDevice(studio);
        if (path !== SHELL_SETTINGS_PATH) return Response.json({});
        return Response.json({
          version: 4,
          settings: {
            ...defaultShellSettings(),
            mobileThreadViews: {
              filters: [{ id: laptop, name: "Focus", mode, projectIds: [] }],
              hidden: { projects: [], activity: [] },
            },
          },
        });
      },
    };
    context.session = {
      ...session,
      inboxHostFilter: studio,
      transports: [paired, transport(laptop)],
      hosts: session.hosts.map((h) => ({ ...h, keyId: "restored-view" })),
      health: session.hosts.map((h) => ({ hostId: h.hostId, kind: "ready" })),
    };
    context.rows = [row("code", { completedAt: "2026-01-03T00:00:00.000Z" })];
    context.older.set(studio, [
      row("work", { mode: "work", completedAt: "2026-01-02T00:00:00.000Z" }),
    ]);
    context.older.set(laptop, [row("other", { mode: "work", hostId: laptop })]);
    const previous = livePlaceListState.threads.read();
    livePlaceListState.threads.keep({
      saved: { hostId: studio, id: laptop, name: "Earlier name" },
    });
    try {
      await render();
      expect(seen("mobile-threads-show-older-settled")?.textContent).toBe("Show older settled");
      await press("mobile-threads-show-older-settled");
      expect([...context.older.keys()]).toEqual([laptop]);
      expect(seen("mobile-threads-show-older-settled")).toBeUndefined();
      expect(seen("mobile-home-thread-row-work-work")).toBeDefined();
      expect(seen("mobile-home-thread-row-code-code")).toBeUndefined();
      mode = "code";
      await press("mobile-thread-views-open");
      await press("mobile-sheet-close");
      expect(seen("mobile-home-thread-row-work-work")).toBeUndefined();
      expect(seen("mobile-home-thread-row-code-code")).toBeDefined();
      await press("mobile-home-thread-row-code-code");
      expect(seen("thread")?.textContent).toBe("code");
    } finally {
      act(() => livePlaceListState.threads.keep({ saved: undefined, folded: previous.folded }));
    }
  });

  it("keeps saved filters through an outage, clears them on denial and skips restricted computers", async () => {
    const reads: string[] = [];
    let failure = 0;
    const paired = session.hosts.map(({ hostId }): MobileRemoteTransport => ({
      hostId,
      authenticatedFetch: async ({ path }) => {
        if (path === "/api/remote/auth/device") return pairedDevice(hostId);
        if (path !== SHELL_SETTINGS_PATH) return Response.json({});
        reads.push(hostId);
        if (failure) return new Response(null, { status: failure });
        return Response.json({
          version: 4,
          settings: {
            ...defaultShellSettings(),
            mobileThreadViews: {
              filters: [{ name: "Daily", mode: "code", projectIds: ["notes"] }],
              hidden: { projects: [], activity: ["mode"] },
            },
          },
        });
      },
    }));
    context.session = {
      ...session,
      transports: paired,
      hosts: session.hosts.map((h) => ({ ...h, keyId: "paired-views" })),
      health: session.hosts.map((h) => ({ ...h, kind: "ready" })),
    };
    await render();
    expect(reads).toEqual([studio]);
    failure = 503;
    await press("mobile-thread-views-open");
    expect(reads).toEqual([studio, studio]);
    expect(seen("mobile-thread-views")?.textContent).toContain("Daily");
    await press("mobile-sheet-close");
    failure = 401;
    await press("mobile-thread-views-open");
    expect(seen("mobile-thread-views")?.textContent).toContain("Reload views");
    expect(seen("mobile-thread-views")?.textContent).not.toContain("Daily");
  });

  it("shows Threads as a list beside the open thread on a window as wide as an iPad", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render();
      await press("mobile-tab-threads");
      expect(seen("mobile-place-columns")).toBeDefined();
      await press("mobile-home-thread-row-code-code");
      expect(seen("thread")?.textContent).toBe("code");
      expect(seen("mobile-home-thread-row-work-work")).toBeDefined();
    } finally {
      await resize(width);
    }
  });

  it("leaves the landscape cutout to the controls and one gutter around the overview", async () => {
    const width = document.documentElement.clientWidth;
    await resize(952);
    try {
      await render({}, 84, 62);
      await press("mobile-sidebar-brand");
      const controls = seen("mobile-pad-controls");
      expect(controls && getComputedStyle(controls).paddingRight).toBe("84px");
      const gutters = () => {
        const columns = seen("mobile-place-columns");
        const tiles = seen("mobile-home-count-tiles");
        expect(columns?.contains(tiles ?? null)).toBe(true);
        let right = 0;
        let left = 0;
        for (let node = tiles; node && node !== columns; node = node.parentElement ?? undefined) {
          const style = getComputedStyle(node);
          right += parseFloat(style.paddingRight) || 0;
          left += parseFloat(style.paddingLeft) || 0;
        }
        return { left, right };
      };
      // The sidebar stands over the left cutout; once it is closed the stage keeps clear of it.
      const sidebar = seen("mobile-pad-sidebar");
      expect(sidebar && getComputedStyle(sidebar).paddingLeft).toBe("62px");
      expect(gutters()).toEqual({ left: 16, right: 16 });
      await press("mobile-sidebar-toggle");
      expect(seen("mobile-pad-sidebar")).toBeUndefined();
      expect(gutters()).toEqual({ left: 62 + 16, right: 16 });
    } finally {
      await resize(width);
    }
  });

  it("stands the controls in iPhone Duo's side strip and gives the stage their column", async () => {
    const width = document.documentElement.clientWidth;
    await resize(951);
    try {
      await render({}, 84);
      const controls = seen("mobile-pad-controls");
      expect(controls && getComputedStyle(controls).width).toBe("84px");
      expect(controls && getComputedStyle(controls).paddingRight).toBe("12px");
      // Beside the strip, not beside a second column, a wider sidebar still fits.
      expect(seen("mobile-sidebar-resize")?.getAttribute("aria-valuemax")).toBe("480");
    } finally {
      await resize(width);
    }
  });

  it("keeps an iPad's sidebar to the list and puts New, More, the places and Settings in the trailing column", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render();
      const inside = (parent: string, child: string) =>
        seen(parent)?.querySelector(`[data-testid="${child}"]`) ?? null;
      for (const control of [
        "mobile-new-thread",
        "mobile-stage-more",
        "mobile-tab-bar",
        "mobile-home-settings",
      ]) {
        expect(inside("mobile-pad-controls", control), control).not.toBeNull();
        expect(inside("mobile-pad-sidebar", control), control).toBeNull();
      }
      // Home is the stage itself while no thread is open, so it has no button.
      expect(inside("mobile-pad-controls", "mobile-tab-home")).toBeNull();
      await press("mobile-home-thread-row-code-code");
      await press("mobile-stage-more");
      // The open thread's own actions lead, and To-dos is reached from every place.
      expect(seen("mobile-stage-more-app-todos")).toBeDefined();
      await press("mobile-stage-more-page-mobile-thread-details-open");
      expect(context.detailsOpened).toBe(1);
      // The mark closes the thread and shows the overview again.
      await press("mobile-sidebar-brand");
      expect(seen("mobile-stage-overview")).toBeDefined();
    } finally {
      await resize(width);
    }
  });

  it("keeps Archived out of the sidebar list and opens it from the Threads title menu", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render();
      expect(seen("mobile-threads-open-archived")).toBeUndefined();
      expect(seen("mobile-pad-sidebar")?.textContent).not.toContain("Archived");
      await press("mobile-sidebar-title");
      await press("mobile-sidebar-title-archive-archived");
      expect(seen("mobile-archived-threads")).toBeDefined();
      // Its back button names the place it returns to, not the stage's route.
      const backLabels = [...container.querySelectorAll<HTMLElement>("[aria-label]")]
        .map((element) => element.getAttribute("aria-label") ?? "")
        .filter((label) => /back$/i.test(label));
      expect(backLabels).toEqual(["Threads, back"]);
    } finally {
      await resize(width);
    }
  });

  it("keeps the open thread as the window widens to an iPad's and narrows again", async () => {
    const width = document.documentElement.clientWidth;
    try {
      await render();
      await press("mobile-home-thread-row-code-code");
      expect(seen("thread")?.textContent).toBe("code");
      await resize(1024);
      // The workbench opens on the thread the phone had open, not its overview.
      expect(seen("mobile-stage-overview")).toBeUndefined();
      expect(seen("thread")?.textContent).toBe("code");
      // A page opened over the stage stays on top as the window narrows, with
      // the thread under it.
      await press("mobile-home-settings");
      expect(seen("settings")).toBeDefined();
      await resize(390);
      expect(seen("settings")).toBeDefined();
      await back();
      expect(seen("thread")?.textContent).toBe("code");
    } finally {
      await resize(width);
    }
  });

  it("filters an iPad's sidebar list as the person types in its search field", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render();
      expect(seen("mobile-home-thread-row-code-code")).toBeDefined();
      expect(seen("mobile-sidebar-search")).toBeUndefined();
      await press("mobile-sidebar-search-open");
      await act(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 80));
      });
      expect(document.activeElement).toBe(seen("mobile-sidebar-search"));
      expect(seen("mobile-go-to-input")).toBeUndefined();
      await typeInSearch(seen("mobile-sidebar-search"), "work");
      // The overview in the stage lists recent threads too, so look in the sidebar.
      const sidebar = (row: string) =>
        seen("mobile-pad-sidebar")?.querySelector(`[data-testid="${row}"]`) ?? null;
      const match = sidebar("mobile-home-thread-row-work-work");
      expect(match).not.toBeNull();
      expect(sidebar("mobile-home-thread-row-code-code")).toBeNull();
      // Wider results come after the match, which stays where it was.
      const wider = sidebar("mobile-threads-search-everywhere");
      expect(wider && match?.compareDocumentPosition(wider)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      await press("mobile-threads-search-everywhere");
      expect(seen("mobile-go-to-input")).toHaveProperty("value", "work");
      await typeInSearch(seen("mobile-go-to-input"), "code");
      await press("mobile-go-to-filter");
      expect(seen("mobile-sidebar-search")).toHaveProperty("value", "code");
      expect(sidebar("mobile-home-thread-row-work-work")).toBeNull();
      expect(sidebar("mobile-home-thread-row-code-code")).not.toBeNull();
    } finally {
      // The place keeps its search for the app's life, and the next test with it.
      act(() => livePlaceListState.threads.keep({ search: "" }));
      await resize(width);
    }
  });

  it("puts the sidebar's search keyboard away once a row opens its thread", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render();
      const field = () => seen("mobile-sidebar-search");
      for (const [place, thread] of [
        ["threads", "code"],
        ["inbox", "waiting"],
      ]) {
        await press(`mobile-tab-${place}`);
        await press("mobile-sidebar-search-open");
        await act(async () => {
          await new Promise<void>((resolve) => setTimeout(resolve, 80));
        });
        expect(document.activeElement).toBe(field());
        await press(`mobile-home-thread-row-code-${thread}`);
        expect(seen("thread")?.textContent).toBe(thread);
        expect(document.activeElement).not.toBe(field());
      }
    } finally {
      await resize(width);
    }
  });

  it("carries the words typed in the sidebar's Inbox into Go to anything", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render();
      await press("mobile-tab-inbox");
      await press("mobile-sidebar-search-open");
      await typeInSearch(seen("mobile-sidebar-search"), "invoice");
      await press("mobile-stage-more");
      await press("mobile-stage-more-app-go-to");
      expect(seen("mobile-go-to-input")).toHaveProperty("value", "invoice");
    } finally {
      act(() => livePlaceListState.inbox.keep({ search: "" }));
      await resize(width);
    }
  });

  it("counts a thread on the badge, Overview and Activity as its snooze runs out, with no word from its computer", async () => {
    const width = document.documentElement.clientWidth;
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-17T10:00:00.000Z") });
    await resize(1024);
    try {
      context.session = {
        ...session,
        health: session.hosts.map(({ hostId }) => ({ hostId, kind: "ready" })),
      };
      const snooze = { at: "2026-12-17T09:00:00.000Z", until: "2026-12-17T10:05:00.000Z" };
      context.rows = [row("held", { status: "waiting", snooze })];
      // The app coming forward reads the clock at once.
      const lookAt = async (time: string) => {
        vi.setSystemTime(time);
        await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
        await settle();
      };
      await render();
      const badge = () => seen("mobile-tab-inbox")?.getAttribute("aria-label");
      const counted = () => seen("mobile-counted-threads")?.querySelector('[role="button"]');
      const asleep = badge();
      expect(seen("mobile-tile-attention")?.textContent).toBe("0");
      await lookAt("2026-12-17T10:05:00.000Z");
      expect(seen("mobile-tile-attention")?.textContent).toBe("1");
      expect(badge()).not.toBe(asleep);
      await lookAt("2026-12-17T10:00:00.000Z");
      await press("mobile-tile-attention");
      expect(counted()).toBeNull();
      await lookAt("2026-12-17T10:05:00.000Z");
      expect(counted()?.textContent).toContain("held");
      await lookAt("2026-12-17T10:00:00.000Z");
      await press("mobile-stage-more");
      await press("mobile-stage-more-app-activity");
      expect(seen("mobile-activity-asking")?.textContent).toBe("0");
      await lookAt("2026-12-17T10:05:00.000Z");
      expect(seen("mobile-activity-asking")?.textContent).toBe("1");
    } finally {
      vi.useRealTimers();
      await resize(width);
    }
  });

  it("opens a wide layout on the thread that waits, and leaves the overview up once asked for", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render();
      expect(seen("thread")?.textContent).toBe("waiting");
      await press("mobile-sidebar-brand");
      expect(seen("mobile-stage-overview")).toBeDefined();
      await press("mobile-tab-inbox");
      await press("mobile-tab-threads");
      expect(seen("mobile-stage-overview")).toBeDefined();
      expect(seen("thread")).toBeUndefined();
    } finally {
      await resize(width);
    }
  });

  it("opens the waiting thread as a phone unfolds from its list", async () => {
    const width = document.documentElement.clientWidth;
    try {
      await render();
      expect(seen("thread")).toBeUndefined();
      await resize(951);
      expect(seen("thread")?.textContent).toBe("waiting");
    } finally {
      await resize(width);
    }
  });

  it("keeps the overview the person chose across an unlock and a fold, until they open a thread", async () => {
    const width = document.documentElement.clientWidth;
    const unlockLocation = { current: undefined as UnlockLocation | undefined };
    await resize(1024);
    try {
      await render({ unlockLocation });
      await press("mobile-sidebar-brand");
      await transition("background");
      await transition("active");
      expect(seen("mobile-stage-overview")).toBeDefined();
      expect(seen("thread")).toBeUndefined();
      await resize(390);
      await press("mobile-tab-inbox");
      await press("mobile-tab-threads");
      await resize(1024);
      expect(seen("mobile-stage-overview")).toBeDefined();
      expect(seen("thread")).toBeUndefined();
      await resize(390);
      await press("mobile-home-thread-row-code-code");
      await back();
      await resize(1024);
      expect(seen("thread")?.textContent).toBe("waiting");
    } finally {
      await resize(width);
    }
  });

  it("opens nothing behind the Snooze picker on a wide layout", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render({ pendingDeepLinkRow: { ...row("waiting"), entryFocus: "snooze" } });
      await render();
      expect(seen("thread")).toBeUndefined();
      expect(seen("mobile-stage-overview")).toBeDefined();
    } finally {
      await resize(width);
    }
  });

  it("leaves a sidebar the person opened over the stage as the first thread opens under it", async () => {
    const width = document.documentElement.clientWidth;
    await resize(669);
    try {
      context.session = {
        ...session,
        transports: [],
        health: [{ hostId: studio, kind: "connecting" }],
      };
      await render();
      expect(seen("thread")).toBeUndefined();
      await press("mobile-sidebar-toggle");
      expect(seen("mobile-pad-sidebar")).toBeDefined();
      context.session = session;
      await render();
      expect(seen("thread")?.textContent).toBe("waiting");
      expect(seen("mobile-pad-sidebar")).toBeDefined();
    } finally {
      await resize(width);
    }
  });

  it("selects among what a search in the sidebar found", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render();
      await press("mobile-sidebar-search-open");
      await typeInSearch(seen("mobile-sidebar-search"), "work");
      expect(seen("mobile-home-thread-row-code-code")).toBeUndefined();
      await press("mobile-sidebar-title");
      await press("mobile-sidebar-title-list-select");
      await press("mobile-selection-all");
      expect(seen("mobile-selection-count")?.textContent).toBe("1 selected");
    } finally {
      act(() => livePlaceListState.threads.keep({ search: "" }));
      await resize(width);
    }
  });

  it("opens a followed link on a wide layout, not the thread that waits", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render({ pendingDeepLinkRow: row("code") });
      expect(seen("thread")?.textContent).toBe("code");
    } finally {
      await resize(width);
    }
  });

  it("keeps the list beside the open thread on an iPad mini held upright", async () => {
    const width = document.documentElement.clientWidth;
    await resize(744);
    try {
      await render();
      expect(seen("mobile-sidebar-scrim")).toBeUndefined();
      await press("mobile-home-thread-row-code-code");
      expect(seen("thread")?.textContent).toBe("code");
      expect(seen("mobile-pad-sidebar")).toBeDefined();
      expect(seen("mobile-home-thread-row-work-work")).toBeDefined();
    } finally {
      await resize(width);
    }
  });

  it("opens a narrow window with no drawer over it, slides the sidebar in when a place is chosen, and steps it aside once a thread opens", async () => {
    const width = document.documentElement.clientWidth;
    // A foldable's inner screen held upright.
    await resize(669);
    try {
      await render();
      expect(seen("thread")?.textContent).toBe("waiting");
      expect(seen("mobile-sidebar-scrim")).toBeUndefined();
      expect(seen("mobile-pad-sidebar")).toBeUndefined();
      await press("mobile-tab-threads");
      expect(seen("mobile-sidebar-scrim")).toBeDefined();
      await press("mobile-home-thread-row-code-code");
      expect(seen("thread")?.textContent).toBe("code");
      // The slide out ends before the dimmed stage leaves.
      await act(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 400));
      });
      expect(seen("mobile-sidebar-scrim")).toBeUndefined();
    } finally {
      await resize(width);
    }
  });

  // The list has it wherever the list is in sight; a narrow window's overview has it instead.
  it.each([
    [390, "mobile-threads"],
    [669, "mobile-stage-overview"],
    [1024, "mobile-pad-sidebar"],
  ])("shows a thread waiting to move to a computer once, on a %ipx screen", async (size, place) => {
    const width = document.documentElement.clientWidth;
    const card = {
      requestId: "33333333-3333-4333-8333-333333333333",
      source: "Studio",
      destination: "Laptop",
      threadId: "44444444-4444-4444-8444-444444444444",
      mode: "work",
      title: "Quarterly report",
      expiresAt: "2026-12-17T10:05:00.000Z",
    };
    context.session = {
      ...session,
      transports: [
        transport(studio),
        {
          hostId: laptop,
          authenticatedFetch: async ({ path }: { readonly path: string }) =>
            Response.json(path === MOVE_PHONE_PATH ? [card] : {}),
        },
      ],
    };
    // Nothing waits, so the wide layouts open on their overview.
    context.rows = [row("code")];
    await resize(size);
    try {
      await render();
      expect(seen(place)?.textContent).toContain("Quarterly report");
      const offered = [...container.querySelectorAll('[aria-label="Approve move"]')];
      expect(
        offered.filter((offer) => offer.closest('[aria-hidden="true"]') === null),
      ).toHaveLength(1);
    } finally {
      await resize(width);
    }
  });

  it("runs an opened list to the bottom of a phone, and keeps a reply field clear of its edge", async () => {
    await render({}, 62, 62);
    expect(seen("mobile-threads-open-archived")).toBeUndefined();
    await pressInMenu("mobile-threads-open-archived", "page-2");
    expect(seen("mobile-archived-threads")).toBeDefined();
    expect(roomUnder("mobile-archived-threads")).toBe(0);
    await back();
    await press("mobile-home-thread-row-code-code");
    expect(seen("thread")).toBeDefined();
    expect(roomUnder("thread")).toBe(20);
    await back();
    await press("mobile-new-thread");
    expect(seen("new-thread-page")).toBeDefined();
    expect(roomUnder("new-thread-page")).toBe(20);
  });

  it("runs the wide layout's lists to the bottom, and keeps a reply field clear of its edge", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render({}, 62, 62);
      await press("mobile-sidebar-brand");
      expect(seen("mobile-stage-overview")).toBeDefined();
      expect(roomUnder("mobile-stage-overview")).toBe(0);
      await press("mobile-sidebar-title");
      await press("mobile-sidebar-title-archive-archived");
      expect(seen("mobile-archived-threads")).toBeDefined();
      expect(roomUnder("mobile-archived-threads")).toBe(0);
      await press("mobile-home-thread-row-code-code");
      expect(seen("thread")).toBeDefined();
      expect(roomUnder("thread")).toBe(20);
    } finally {
      await resize(width);
    }
  });

  it("opens New thread as a page from every place, and Back returns to the place", async () => {
    await render();
    for (const place of ["threads", "inbox", "settings"]) {
      await press(`mobile-tab-${place}`);
      // A press on the tab already shown returns its stack to the top on the next frame.
      await act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      });
      await press("mobile-new-thread");
      expect(seen("new-thread-page"), place).toBeDefined();
      // The page ends in the reply field, with no tabs or New under it.
      expect(seen("mobile-tab-bar"), place).toBeUndefined();
      expect(seen("mobile-new-thread"), place).toBeUndefined();
      await back();
      expect(seen("new-thread-page"), place).toBeUndefined();
    }
    expect(seen("settings")).toBeDefined();
  });

  it("opens an unsent draft from a shortcut and creates the thread only on Send", async () => {
    context.placement = transport(studio);
    context.created = row("from shortcut", { mode: "chat" });
    await render({ pendingQuickAction: "new-thread" });
    expect(seen("new-thread-page")).toBeDefined();
    expect(seen("thread")).toBeUndefined();
    await press("new-thread-send");
    expect(seen("thread")?.textContent).toBe("from shortcut");
  });

  it("puts the thread a send makes in the New thread page's place, so Back returns to the list", async () => {
    context.placement = transport(studio);
    context.created = row("made", { mode: "chat" });
    await render();
    await press("mobile-new-thread");
    await press("new-thread-send");
    expect(seen("thread")?.textContent).toBe("made");
    expect(seen("new-thread-page")).toBeUndefined();
    await back();
    expect(seen("mobile-home-thread-row-code-code")).toBeDefined();
    expect(seen("thread")).toBeUndefined();
  });

  it("shows New thread on the workbench's stage beside the list, where the thread it makes then opens", async () => {
    context.placement = transport(studio);
    context.created = row("made", { mode: "chat" });
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await render();
      await press("mobile-new-thread");
      expect(seen("new-thread-stage")).toBeDefined();
      expect(seen("mobile-home-thread-row-work-work")).toBeDefined();
      await press("new-thread-send");
      expect(seen("thread")?.textContent).toBe("made");
      expect(seen("new-thread-stage")).toBeUndefined();
    } finally {
      await resize(width);
    }
  });

  it("offers the way back from a search that finds nothing, and a wider one with its words", async () => {
    const slow = Promise.withResolvers<MobileTranscriptSearch>();
    transcriptSearch.mockReturnValueOnce(slow.promise);
    livePlaceListState.threads.keep({ search: "nothing like it" });
    try {
      await render();
      await act(async () => {
        await vi.waitFor(() => expect(transcriptSearch).toHaveBeenCalledTimes(2));
      });
      expect(seen("mobile-home-thread-row-code-code")).toBeUndefined();
      await press("mobile-threads-search-everywhere");
      expect(seen("mobile-go-to-input")).toHaveProperty("value", "nothing like it");
      await press("mobile-go-to-filter");
      expect(seen("mobile-search-progress")?.textContent).toContain("1 of 2");
      expect(seen("mobile-threads-clear-search")).toBeUndefined();
      await act(async () => slow.resolve({ status: "ready", hits: [], truncated: false }));
      await press("mobile-threads-clear-search");
      expect(seen("mobile-home-thread-row-code-code")).toBeDefined();
    } finally {
      act(() => livePlaceListState.threads.keep({ search: "" }));
    }
  });

  it("says that nothing matches, with the way back, above the older settled threads still held back", async () => {
    context.older.set(studio, [row("old", { completedAt: "2026-01-02T00:00:00.000Z" })]);
    const { folded } = livePlaceListState.threads.read();
    livePlaceListState.threads.keep({ search: "nothing like it", folded: new Set(["settled"]) });
    try {
      await render();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
      });
      const clear = seen("mobile-threads-clear-search");
      const older = seen("mobile-threads-show-older-settled");
      expect(seen("mobile-threads")?.textContent).toContain("No threads match.");
      expect(older && clear?.compareDocumentPosition(older)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      await press("mobile-threads-clear-search");
      expect(seen("mobile-home-thread-row-code-code")).toBeDefined();
      expect(seen("mobile-home-group-settled-toggle")?.getAttribute("aria-label")).toBe(
        "Settled, 1",
      );
      expect(seen("mobile-threads-show-older-settled")).toBeUndefined();
      await press("mobile-home-group-settled-toggle");
      expect(seen("mobile-threads-show-older-settled")).toBeDefined();
      await press("mobile-threads-show-older-settled");
      expect(seen("mobile-home-thread-row-code-old")).toBeDefined();
      expect(seen("mobile-home-group-settled-toggle")?.getAttribute("aria-label")).toBe(
        "Settled, 1",
      );
    } finally {
      act(() => livePlaceListState.threads.keep({ search: "", folded }));
    }
  });

  it("offers a choice of computer only while there is one to make", async () => {
    await render();
    expect(seen("mobile-threads-filter-host")).toBeDefined();
    context.session = { ...session, hosts: session.hosts.slice(0, 1) };
    await render();
    expect(seen("mobile-threads-filter-host")).toBeUndefined();
    // A filter left on a computer that is gone is cleared from its pill.
    context.session = {
      ...session,
      hosts: session.hosts.slice(0, 1),
      inboxHostFilter: laptop,
    };
    await render();
    expect(seen("mobile-threads-filter-host")).toBeDefined();
  });

  it("names a recent notification's thread before what happened to it", async () => {
    context.session = {
      ...session,
      transports: [
        {
          hostId: studio,
          authenticatedFetch: async ({ path }: { readonly path: string }) =>
            Response.json(
              path === "/api/remote/auth/push-deliveries"
                ? {
                    hostId: studio,
                    deliveries: [
                      {
                        threadId: "work",
                        kind: "completion",
                        outcome: "delivered",
                        recordedAt: "2026-11-28T11:50:00.000Z",
                      },
                    ],
                  }
                : { status: "unavailable", reason: "off" },
            ),
        },
      ],
    };
    await render();
    await press("mobile-tab-inbox");
    expect(seen("mobile-recent-notification-work")?.getAttribute("aria-label")).toMatch(
      /^work, .+ · Studio, .+ ago$/,
    );
  });

  it("puts the tabs away in a thread, and Back returns to them and the list it was opened from", async () => {
    await render();
    await press("mobile-tab-inbox");
    await press("mobile-home-thread-row-code-waiting");
    expect(seen("thread")?.textContent).toBe("waiting");
    expect(seen("mobile-tab-bar")).toBeUndefined();
    await back();
    expect(seen("mobile-inbox")).toBeDefined();
    expect(seen("mobile-tab-bar")).toBeDefined();
  });

  it("marks a finished turn unread until its thread is opened, with what it does while open", async () => {
    context.rows = [row("turn", { lastSequence: 4 })];
    await render();
    // What the computer had already finished when the phone first saw it is read.
    expect(seen("mobile-thread-row-unread-code-turn")).toBeUndefined();
    context.rows = [row("turn", { lastSequence: 9 })];
    // A return within ten seconds of a read reads nothing, so time passes.
    const later = (ms: number) => {
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now + ms);
    };
    later(11_000);
    await press("mobile-tab-inbox");
    await press("mobile-tab-threads");
    expect(seen("mobile-thread-row-unread-code-turn")).toBeDefined();
    await press("mobile-home-thread-row-code-turn");
    context.rows = [row("turn", { lastSequence: 15 })];
    later(22_000);
    await back();
    expect(seen("mobile-home-thread-row-code-turn")).toBeDefined();
    expect(seen("mobile-thread-row-unread-code-turn")).toBeUndefined();
  });

  it("keeps the threads it read when no computer can be reached, and drops a removed computer's", async () => {
    await render();
    await press("mobile-tab-threads");
    context.session = { ...session, transports: [], transport: undefined };
    await render();
    expect(seen("mobile-home-thread-row-code-code")).toBeDefined();
    expect(seen("mobile-home-thread-row-chat-chat")).toBeDefined();
    context.session = {
      ...session,
      hosts: session.hosts.filter((host) => host.hostId === studio),
      transports: [],
      transport: undefined,
    };
    await render();
    expect(seen("mobile-home-thread-row-code-code")).toBeDefined();
    expect(seen("mobile-home-thread-row-chat-chat")).toBeUndefined();
    context.session = {
      ...session,
      health: [{ hostId: studio, kind: "unauthorized" }],
      transports: [],
      transport: undefined,
    };
    await render();
    expect(seen("mobile-home-thread-row-code-code")).toBeUndefined();
  });

  it("keeps each place where the person left it", async () => {
    await render();
    await pressInMenu("mobile-threads-open-todos", "page-1");
    expect(seen("todos")).toBeDefined();
    await press("mobile-tab-inbox");
    expect(seen("mobile-inbox")).toBeDefined();
    await press("mobile-tab-threads");
    expect(seen("todos")).toBeDefined();
  });

  it("wears on Inbox the threads that wait for the person, as the Inbox counts them", async () => {
    context.rows = [
      row("asks", { live: "needs-input", waitingAsk: { label: "Approval" } }),
      row("asks-too", { live: "needs-input", hostId: laptop }),
      row("runs", { live: "working" }),
    ];
    await render();
    expect(seen("mobile-tab-inbox-count")?.textContent).toBe("2");
  });

  it.each([390, 669])(
    "keeps a widget scoped to one computer and never widens a missing view at %i points",
    async (width) => {
      const previous = document.documentElement.clientWidth;
      const paired: MobileRemoteTransport = {
        hostId: studio,
        authenticatedFetch: async ({ path }) => {
          if (path === "/api/remote/auth/device") return pairedDevice(studio);
          if (path !== SHELL_SETTINGS_PATH) return Response.json({});
          return Response.json({
            version: 4,
            settings: {
              ...defaultShellSettings(),
              mobileThreadViews: {
                filters: [{ id: laptop, name: "Release", mode: "code", projectIds: ["notes"] }],
                hidden: { projects: [], activity: [] },
              },
            },
          });
        },
      };
      context.session = {
        ...session,
        transports: [paired, transport(laptop)],
        hosts: session.hosts.map((h) => ({ ...h, keyId: "widgets" })),
        health: session.hosts.map((h) => ({ hostId: h.hostId, kind: "ready" })),
      };
      context.rows = [
        row("right", { projectId: "notes", live: "working" }),
        row("wrong", { hostId: laptop, projectId: "notes", live: "working" }),
        row("other", { projectId: "other", live: "working" }),
      ];
      try {
        await resize(width);
        await render({ pendingQuickAction: { viewId: studio + ":" + laptop } });
        expect(seen("mobile-activity-working")?.textContent).toBe("1");
        expect(seen("mobile-activity")?.textContent).toContain("right");
        expect(seen("mobile-activity")?.textContent).not.toContain("wrong");
        await render({ pendingQuickAction: { viewId: "collection:removed" } });
        expect(seen("mobile-activity")?.textContent).toContain("View unavailable");
        expect(seen("mobile-activity-working")).toBeUndefined();
      } finally {
        await resize(previous);
      }
    },
  );

  it("opens activity from a grouped alert and drills into exactly one computer and status", async () => {
    context.session = {
      ...session,
      health: [
        { hostId: studio, kind: "ready" },
        { hostId: laptop, kind: "ready" },
      ],
    };
    context.rows = [
      row("a", { live: "working" }),
      row("b", { hostId: laptop, live: "working" }),
      row("c", { hostId: laptop, latestTurnFailed: true }),
    ];
    await render({ pendingQuickAction: "activity" });
    expect(seen("mobile-activity-working")?.textContent).toBe("2");
    expect(seen("mobile-activity-host-" + laptop)).toBeUndefined();
    await press("mobile-activity-computers");
    await press("mobile-activity-host-" + laptop);
    expect(seen("mobile-activity-working")?.textContent).toBe("1");
    await press("mobile-activity-working");
    expect(seen("mobile-home-thread-row-code-a")).toBeUndefined();
    expect(seen("mobile-home-thread-row-code-c")).toBeUndefined();
    await press("mobile-home-thread-row-code-b");
    expect(seen("thread")?.textContent).toBe("b");
    await back();
    expect(seen("mobile-activity-working")?.textContent).toBe("1");
  });

  it("can skip decisions across computers and return to Activity with both still waiting", async () => {
    context.session = {
      ...session,
      health: [
        { hostId: studio, kind: "ready" },
        { hostId: laptop, kind: "ready" },
      ],
    };
    context.rows = [
      row("first", { live: "needs-input", freshness: "2026-11-25T09:00:00.000Z" }),
      row("second", { hostId: laptop, live: "needs-input" }),
    ];
    await render({ pendingQuickAction: "activity" });
    await press("mobile-activity-review");
    expect(seen("thread")?.textContent).toBe("first");
    expect(seen("mobile-decision-next")?.textContent).toContain("1 of 2");
    await press("mobile-decision-next");
    expect(seen("thread")?.textContent).toBe("second");
    expect(seen("mobile-decision-next")?.textContent).toContain("Leave for later");
    await press("mobile-decision-next");
    expect(seen("mobile-activity-asking")?.textContent).toBe("2");
  });

  it("only delivers Follow up after the computer and session are available", async () => {
    const note = vi.spyOn(threadEntryFocus, "note");
    const request = { ...row("follow-up"), entryFocus: "composer" as const };
    context.session = { ...session, hostsLoaded: false };
    await render({ pendingDeepLinkRow: request });
    expect(note).not.toHaveBeenCalled();
    context.session = session;
    await render({ pendingDeepLinkRow: request });
    expect(note).toHaveBeenCalledWith(row("follow-up"), "composer");
    expect(seen("thread")?.textContent).toBe("follow-up");
  });

  it("waits for a cold connection and lets the person cancel Snooze without opening a thread", async () => {
    context.session = {
      ...session,
      transports: [],
      health: [{ hostId: studio, kind: "connecting" }],
    };
    const request = { ...row("code"), entryFocus: "snooze" as const };
    await render({ pendingDeepLinkRow: request });
    expect(seen("mobile-link-notice")?.textContent).toContain("Checking");
    await press("mobile-link-notice-dismiss");
    context.session = { ...session, health: [{ hostId: studio, kind: "ready" }] };
    await render();
    expect(seen("mobile-link-notice")).toBeUndefined();
    expect(seen("thread")).toBeUndefined();
    expect(seen("snooze-times")).toBeUndefined();
  });

  it("keeps read-only notifications out of the Snooze picker", async () => {
    context.session = { ...session, health: [{ hostId: studio, kind: "ready" }] };
    await render({ pendingDeepLinkRow: { ...row("code"), entryFocus: "snooze" } });
    expect(seen("snooze-times")).toBeUndefined();
    expect(seen("mobile-link-notice")?.textContent).toContain("read-only");
  });

  it("opens Snooze on the current row without opening the thread and refuses a stale action", async () => {
    const request = { ...row("same"), entryFocus: "snooze" as const };
    const paired: MobileRemoteTransport = {
      hostId: studio,
      authenticatedFetch: async ({ path }) =>
        path === "/api/remote/auth/device" ? pairedDevice(studio) : Response.json({}),
    };
    context.session = {
      ...session,
      hosts: [{ hostId: studio, label: "Studio", keyId: "snooze" }],
      transports: [paired],
      health: [{ hostId: studio, kind: "ready" }],
    };
    context.rows = [
      row("same", { mode: "work", title: "Wrong thread" }),
      row("same", { title: "Current title", version: 3 }),
    ];
    await render({ pendingDeepLinkRow: request });
    expect(seen("snooze-times")?.textContent).toBe("Current title");
    expect(seen("thread")).toBeUndefined();
    context.rows = [row("needs-input", { live: "needs-input" })];
    await render({ pendingDeepLinkRow: { ...request, threadId: "needs-input" } });
    expect(seen("snooze-times")).toBeUndefined();
    expect(seen("mobile-link-notice")?.textContent).toContain("waiting");
    expect(seen("thread")).toBeUndefined();
  });

  it.each(["open", "dismiss", "open-with-draft"])(
    "waits for %s before answering an offer from the paired computer",
    async (kind) => {
      const requestId = "33333333-3333-4333-8333-333333333333";
      const target = {
        mode: "work",
        threadId: laptop,
        turnId: studio,
        message: { role: "assistant" },
      };
      const draftKey = ["key", studio, "work", laptop].join(":");
      const answers: unknown[] = [];
      const paired: MobileRemoteTransport = {
        hostId: studio,
        authenticatedFetch: async (input) => {
          if (input.path !== "/api/threads/continue-on-phone") return Response.json({});
          if (input.method === "GET")
            return Response.json({
              requestId,
              destination: "turn",
              title: "Review",
              hasDraft: true,
            });
          answers.push(JSON.parse(String(input.body)));
          return Response.json({ title: "Review", target, draftText: "Unsent" });
        },
      };
      context.session = {
        ...session,
        hosts: [{ hostId: studio, label: "Studio", hostKeyFingerprint: "key" }],
        health: [{ hostId: studio, kind: "ready" }],
        transports: [paired],
        transportForHost: () => paired,
      };
      await render();
      expect(liveThreadDrafts.read(draftKey)).toBe("");
      expect(seen("mobile-phone-continuation")?.textContent).toContain("Studio");
      expect(answers).toEqual([]);
      expect(seen("thread")).toBeUndefined();
      await press("mobile-phone-continuation-" + kind);
      expect(answers).toEqual([{ kind, requestId }]);
      expect(seen("mobile-phone-continuation")).toBeUndefined();
      expect(liveThreadDrafts.read(draftKey)).toBe(kind === "open-with-draft" ? "Unsent" : "");
      liveThreadDrafts.keep(draftKey, "");
      if (kind !== "dismiss") {
        expect(seen("thread")?.dataset.role).toBe("assistant");
        expect(seen("thread")?.textContent).toBe(laptop);
        expect(seen("thread")?.dataset.host).toBe(studio);
        expect(seen("thread")?.dataset.turn).toBe(studio);
      } else expect(seen("thread")).toBeUndefined();
    },
  );

  it("opens a design the computer sent on its thread, and offers no draft with it", async () => {
    const requestId = "33333333-3333-4333-8333-333333333333";
    const target = {
      mode: "work",
      threadId: laptop,
      canvas: { canvasId: studio, blockId: "site" },
    };
    const answers: unknown[] = [];
    const paired: MobileRemoteTransport = {
      hostId: studio,
      authenticatedFetch: async (input) => {
        if (input.path !== "/api/threads/continue-on-phone") return Response.json({});
        if (input.method === "GET")
          return Response.json({ requestId, destination: "design", title: "Review" });
        answers.push(JSON.parse(String(input.body)));
        return Response.json({ title: "Review", target });
      },
    };
    context.session = {
      ...session,
      hosts: [{ hostId: studio, label: "Studio", hostKeyFingerprint: "key" }],
      health: [{ hostId: studio, kind: "ready" }],
      transports: [paired],
      transportForHost: () => paired,
    };
    await render();
    expect(seen("mobile-phone-continuation")?.textContent).toContain("Design");
    expect(seen("mobile-phone-continuation-open-with-draft")).toBeUndefined();
    await press("mobile-phone-continuation-open");
    expect(answers).toEqual([{ kind: "open", requestId }]);
    expect(seen("thread")?.textContent).toBe(laptop);
    expect(seen("thread")?.dataset.design).toBe("site");
  });

  async function transition(next: AppStateStatus) {
    vi.spyOn(AppState, "currentState", "get").mockReturnValue(next);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();
  }

  it.each([390, 1024])(
    "keeps the screen across a screenshot and returns to the thread after unlocking at %i points",
    async (width) => {
      const original = document.documentElement.clientWidth;
      const unlockLocation = { current: undefined as UnlockLocation | undefined };
      const prompt = vi.spyOn(device, "authenticate");
      try {
        await resize(width);
        await render({ unlockLocation });
        await press("mobile-home-thread-row-code-code");
        const thread = seen("thread");
        expect(thread?.textContent).toBe("code");
        await transition("inactive");
        expect(seen("thread")).toBe(thread);
        await transition("active");
        await transition("active");
        expect(seen("thread")).toBe(thread);
        expect(prompt).toHaveBeenCalledOnce();
        await transition("background");
        expect(seen("thread")).toBeUndefined();
        await transition("active");
        expect(prompt).toHaveBeenCalledOnce();
        expect(seen("thread")?.textContent).toBe("code");
        await transition("background");
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30_000);
        context.rows = [row("code", { title: "Updated title" })];
        await transition("active");
        expect(prompt).toHaveBeenCalledTimes(2);
        expect(seen("thread")?.textContent).toBe("code");
        expect(seen("thread")?.dataset.host).toBe(studio);
        expect(seen("thread")?.dataset.title).toBe("Updated title");
        if (width === 390) {
          await back();
          expect(seen("mobile-threads")).toBeDefined();
        }
      } finally {
        await resize(original);
      }
    },
  );

  it("returns to a Settings topic after unlocking and keeps Back in Settings", async () => {
    const unlockLocation = { current: undefined as UnlockLocation | undefined };
    await render({ unlockLocation });
    await press("mobile-tab-settings");
    await press("edit-navigation");
    await transition("background");
    await transition("active");
    expect(seen("navigation-settings")).toBeDefined();
    await back();
    expect(seen("settings")).toBeDefined();
    expect(seen("navigation-settings")).toBeUndefined();
  });

  it("waits for the paired list and drops the old thread when its pairing changed", async () => {
    const unlockLocation = { current: undefined as UnlockLocation | undefined };
    await render({ unlockLocation });
    await press("mobile-home-thread-row-code-code");
    await transition("background");
    context.session = { ...session, hosts: [], hostsLoaded: false };
    await transition("active");
    expect(seen("thread")).toBeUndefined();
    context.session = { ...session, hosts: [{ hostId: studio, label: "Studio", keyId: "new" }] };
    await render({ unlockLocation });
    expect(seen("thread")).toBeUndefined();
    expect(seen("mobile-threads")).toBeDefined();
  });

  it("keeps the quick action when the paired list arrives after unlock", async () => {
    const unlockLocation = { current: undefined as UnlockLocation | undefined };
    await render({ unlockLocation });
    await press("mobile-home-thread-row-code-code");
    await transition("background");
    context.session = { ...session, hosts: [], hostsLoaded: false };
    const consumed = vi.fn();
    const props = {
      unlockLocation,
      pendingQuickAction: "inbox" as const,
      onDeepLinkConsumed: consumed,
    };
    await render(props);
    await transition("active");
    expect(consumed).not.toHaveBeenCalled();
    context.session = session;
    await render(props);
    expect(consumed).toHaveBeenCalledOnce();
    await render({ unlockLocation });
    expect(seen("mobile-inbox")).toBeDefined();
    expect(seen("thread")).toBeUndefined();
  });

  it("opens a notification received while locked instead of the previous thread", async () => {
    const unlockLocation = { current: undefined as UnlockLocation | undefined };
    await render({ unlockLocation });
    await press("mobile-home-thread-row-code-code");
    await transition("background");
    await render({ unlockLocation, pendingDeepLinkRow: row("other") });
    await transition("active");
    expect(seen("thread")?.textContent).toBe("other");
    await back();
    expect(seen("mobile-threads")).toBeDefined();
  });

  it("opens a tapped thread notification on that thread, and Back returns to its list", async () => {
    const consumed = vi.fn();
    await render({ pendingDeepLinkRow: row("linked"), onDeepLinkConsumed: consumed });
    expect(seen("thread")?.textContent).toBe("linked");
    expect(consumed).toHaveBeenCalledOnce();
    await back();
    expect(seen("mobile-threads")).toBeDefined();
  });

  it("tells the computer that an ended snooze was seen, whether a link or a row opened its thread", async () => {
    const width = document.documentElement.clientWidth;
    const linked = "60000000-0000-4000-8000-000000000001";
    const listed = "60000000-0000-4000-8000-000000000002";
    const at = "2026-01-01T08:00:00.000Z";
    const woken: string[] = [];
    const answering = (hostId: string): MobileRemoteTransport => ({
      hostId,
      authenticatedFetch: async ({ path, body }) => {
        if (path === "/api/remote/auth/device") return pairedDevice(studio);
        if (path !== "/api/chat/commands") return Response.json({});
        const { kind, threadId } = JSON.parse(String(body)) as Record<string, string>;
        woken.push(`${kind} ${threadId}`);
        context.rows = (context.rows as ReadonlyArray<MobileInboxRow>).map((entry) =>
          entry.threadId === threadId ? row(threadId, { mode: "chat", version: 5 }) : entry,
        );
        return Response.json({}, { status: 409 });
      },
    });
    context.session = {
      ...session,
      hosts: session.hosts.map((host) => ({ ...host, keyId: "seen" })),
      health: session.hosts.map(({ hostId }) => ({ hostId, kind: "ready" })),
      transports: session.hosts.map(({ hostId }) => answering(hostId)),
    };
    const ended = { mode: "chat", version: 4, snooze: { at, until: "2026-01-01T09:00:00.000Z" } };
    context.rows = [linked, listed].map((id) => row(id, ended as Partial<MobileInboxRow>));
    try {
      await render({ pendingDeepLinkRow: row(linked, { mode: "chat" }) });
      expect(seen("thread")?.textContent).toBe(linked);
      expect(woken).toEqual([`wake-chat-thread ${linked}`]);
      await resize(1024);
      await press(`mobile-home-thread-row-chat-${listed}`);
      expect(seen("thread")?.textContent).toBe(listed);
      expect(woken).toEqual([`wake-chat-thread ${linked}`, `wake-chat-thread ${listed}`]);
    } finally {
      await resize(width);
    }
  });

  it("leaves the person on the screen they were on when a link is refused, with the reason", async () => {
    await render();
    await press("mobile-tab-inbox");
    await render({
      pendingDeepLinkRow: row("elsewhere", { hostId: "33333333-3333-4333-8333-333333333333" }),
    });
    expect(seen("mobile-inbox")).toBeDefined();
    expect(seen("thread")).toBeUndefined();
    expect(seen("mobile-link-notice")?.textContent).toContain(DEEP_LINK_HOST_NOT_PAIRED);
    await press("mobile-link-notice-dismiss");
    expect(seen("mobile-link-notice")).toBeUndefined();
  });

  it("opens where the code is typed while a sign-in to Octant Connect waits for one", async () => {
    const session = context.session as object;
    context.session = {
      ...session,
      connect: { status: async () => ({ signIn: { requestId: "waiting" } }) },
    };
    await render();
    expect(container.querySelector('[data-testid="settings"][data-page="connect"]')).not.toBeNull();
    await back();
    expect(seen("mobile-threads")).toBeDefined();
    context.session = session;
  });

  it("opens where the code is shown while a phone without computers waits to be accepted", async () => {
    const session = context.session as object;
    const waiting = { signedIn: { standing: { kind: "waiting", code: "4180 5207" } } };
    context.session = {
      ...session,
      hosts: [],
      health: [],
      connect: { status: async () => waiting },
    };
    await render();
    expect(container.querySelector('[data-testid="settings"][data-page="connect"]')).not.toBeNull();
    context.session = session;
  });

  it("returns a phone without computers to its sign-in after unlocking, and opens it once", async () => {
    const session = context.session as object;
    const unlockLocation = { current: undefined as UnlockLocation | undefined };
    const connectPage = () =>
      container.querySelectorAll('[data-testid="settings"][data-page="connect"]').length;
    let status: object = {};
    context.session = {
      ...session,
      hosts: [],
      health: [],
      connect: { status: async () => status },
    };
    // The address is still being typed, so the sign-in itself has nothing to reopen for.
    unlockLocation.current = {
      stack: {
        place: "threads",
        pages: [{ name: "settingsTopic", params: { page: { kind: "connect" } } }],
      },
      pairings: [],
    };
    await render({ unlockLocation });
    expect(connectPage()).toBe(1);
    status = { signIn: { requestId: "waiting" } };
    await transition("background");
    await transition("active");
    expect(connectPage()).toBe(1);
    await back();
    expect(connectPage()).toBe(0);
    context.session = session;
  });

  it("leaves a phone that has computers where it was while it waits to be accepted", async () => {
    const session = context.session as object;
    const waiting = { signedIn: { standing: { kind: "waiting", code: "4180 5207" } } };
    context.session = { ...session, connect: { status: async () => waiting } };
    await render();
    expect(container.querySelector('[data-testid="settings"]')).toBeNull();
    context.session = session;
  });

  it("opens the Computers link in the Settings place, and Back returns to the threads", async () => {
    await render({ pendingComputersLink: { hostId: studio } as never });
    expect(seen("settings")).toBeDefined();
    await back();
    expect(seen("mobile-threads")).toBeDefined();
  });

  it("says on the phone's Settings page that the linked computer is not paired", async () => {
    await render({ pendingComputersLink: { hostId: "gone" } as never });
    expect(seen("settings")?.textContent).toContain(DEEP_LINK_HOST_NOT_PAIRED);
  });

  it("opens Usage from the usage widget, over the Settings list", async () => {
    await render({ pendingQuickAction: "usage" });
    expect(seen("mobile-usage")).toBeDefined();
    await back();
    expect(seen("settings")).toBeDefined();
  });
});
