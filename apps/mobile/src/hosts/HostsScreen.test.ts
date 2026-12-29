// @vitest-environment jsdom
import { act, createElement, useState, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppState, Platform, type AppStateStatus } from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import {
  diagnoseConnectionFailure,
  ListenerUnreachable,
  markCarriedByRelay,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { messageTime } from "../ui/turnTime";
import { createOfflineMobileDemo } from "../demo/offlineMobileDemo";
import { withHostUpdates } from "../demo/fixtures/hostUpdates";
import type { MobileMockScenario } from "../dev/mobileMockScenarioId";
import { decodeHostUpdateRequest } from "@octant/contracts/host-update";
import { createInMemoryMobileHostRegistryStorage } from "./HostRegistry";
import { HostsScreen, type SettingsPage } from "./HostsScreen";
import { createEntranceStore } from "./entranceStore";

const { context, none, ownerAlertsProps, removeComputer, copied } = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    context: {
      session: undefined as unknown,
      navigation: undefined as
        | import("../appearance/AppearanceStore").NavigationPreferences
        | undefined,
      registrations: [] as ReadonlyArray<{ readonly hostId: string; readonly completion?: false }>,
      notificationSources: [] as ReadonlyArray<{
        readonly transport: MobileRemoteTransport;
        readonly label: string;
        readonly views: {
          readonly filters: ReadonlyArray<{ readonly id: string; readonly name: string }>;
        };
      }>,
      preferences: {} as Partial<import("../appearance/AppearanceStore").AppearancePreferences>,
      setGeneral: vi.fn(),
      permission: "granted" as "granted" | "denied" | "undetermined",
      sampleAppearance: undefined as boolean | undefined,
      wide: false,
    },
    none: () => null,
    ownerAlertsProps: { refreshKeys: [] as Array<unknown> },
    removeComputer: vi.fn(async () => ({ localCredentialRemoved: true })),
    copied: [] as Array<string>,
  };
});

vi.mock("expo-clipboard", () => ({
  setStringAsync: async (text: string) => {
    copied.push(text);
    return true;
  },
}));
vi.mock("expo-constants", () => ({ default: { expoConfig: { version: "0.9.4" } } }));
vi.mock("expo-web-browser", () => ({}));

vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
// The bar's search field, as a plain field: the system's own is not drawn here.
vi.mock("../navigation/ScreenHeader", () => ({
  ScreenHeader: (props: {
    readonly title: string;
    readonly search?: { readonly onChangeText: (text: string) => void };
  }) =>
    createElement(
      "header",
      null,
      createElement("h1", { "data-testid": "title" }, props.title),
      props.search === undefined
        ? null
        : createElement("input", {
            "data-testid": "search",
            onChange: (event: { readonly target: { readonly value: string } }) =>
              props.search?.onChangeText(event.target.value),
          }),
    ),
}));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => context.session,
}));
vi.mock("../inbox/useThreadViews", () => ({
  useThreadViews: () => ({
    focus: { ready: true, active: "personal", decisionsOnly: false },
    collections: [],
    sources: context.notificationSources,
  }),
}));
const currentLists = new Map<MobileRemoteTransport, number>();
const refreshComputer = vi.fn(async (_hostId: string) => undefined);
vi.mock("../inbox/MobileThreadsContext", () => ({
  useMobileThreads: () => ({ currentLists, refreshComputer }),
}));
vi.mock("../session/mobileSessionLifecycle", () => ({
  createMobileHostRemover: () => removeComputer,
}));
vi.mock("../share/mobileShareStaging", () => ({ mobileShareStagingFs: {} }));
vi.mock("../share/shareStagingStore", () => ({ clearAllStagedShares: async () => undefined }));
vi.mock("../settings/useWideScreenSettings", () => ({ useWideScreenSettings: () => context.wide }));
vi.mock("../appearance/AppearanceBackgroundPanel", () => ({
  AppearanceBackgroundPanel: (props: { readonly sample?: boolean }) => {
    context.sampleAppearance = props.sample;
    return createElement("section", { "data-testid": "appearance" });
  },
}));
vi.mock("../appearance/AppearanceContext", () => ({
  useAppearance: () => ({
    preferences: {
      threadArrangement: "status",
      threadDensity: "comfortable",
      ...context.preferences,
      navigation: context.navigation,
    },
    setGeneral: context.setGeneral,
    setThreadArrangement: () => undefined,
    setThreadDensity: () => undefined,
    setHiddenActivity: () => undefined,
    setNavigation: (next: typeof context.navigation) => {
      context.navigation = next;
    },
  }),
}));
vi.mock("../approvals/DeviceRevokePanel", () => ({ DeviceRevokePanel: none }));
const enableNotifications = vi.hoisted(() =>
  vi.fn(async (_options: { readonly transport: { readonly hostId: string } }) => ({
    status: "registered",
  })),
);
const forgetNotifications = vi.hoisted(() =>
  vi.fn(async (_input: Record<string, unknown>) => ({ localCleared: true })),
);
vi.mock("../notifications/enablePhoneNotifications", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../notifications/enablePhoneNotifications")),
  enablePhoneNotifications: enableNotifications,
  forgetPhoneNotificationsForHost: forgetNotifications,
}));
vi.mock("../notifications/liveStatusPreferences", () => {
  const preferences = { get: async (hostId: string) => ({ hostId, threadTitles: false }) };
  return { mobileLiveStatusPreferences: () => preferences };
});
vi.mock("../notifications/mobileNotificationPort", () => ({
  mobileNotificationPort: {
    available: true,
    platform: "ios",
    getStatus: async () => context.permission,
  },
}));
const listRegistrations = vi.hoisted(() => vi.fn(async () => context.registrations));
const declineNotifications = vi.hoisted(() => vi.fn(async () => undefined));
const markHostRemoving = vi.hoisted(() => vi.fn((_hostId: string) => undefined));
const clearHostRemoving = vi.hoisted(() => vi.fn((_hostId: string) => undefined));
const markHostPaired = vi.hoisted(() => vi.fn((_hostId: string) => undefined));
vi.mock("../notifications/mobilePushRegistrationBook", () => {
  const book = {
    list: listRegistrations,
    declined: async () => false,
    decline: declineNotifications,
    markHostRemoving,
    clearHostRemoving,
    markHostPaired,
  };
  return { mobilePushRegistrationBook: () => book };
});
vi.mock("../notifications/PushNotificationsPanel", () => ({
  PushNotificationsPanel: (props: { readonly hostLabel: string }) =>
    createElement("section", { "data-testid": "notifications" }, props.hostLabel),
  unavailableCopy: () => "Notifications are unavailable in this build.",
}));
vi.mock("../security/deviceIntegrityPort", () => ({
  createUnavailableDeviceIntegrityPort: () => ({}),
}));
vi.mock("../security/deviceProtection", () => ({
  mobileKeyStorageProtection: {},
  mobileScreenshotPrivacy: {},
}));
vi.mock("../security/expoBiometricAuthenticator", () => ({
  createExpoBiometricAuthenticator: () => ({}),
}));
vi.mock("../security/PrivacySecurityPanel", () => ({ PrivacySecurityPanel: none }));
vi.mock("./AccessActivityPanel", () => ({ AccessActivityPanel: none }));
vi.mock("./ConnectorSignInPanel", () => ({ ConnectorSignInPanel: none }));
vi.mock("./DesktopSettingsPanel", () => ({ DesktopSettingsPanel: none }));
vi.mock("./expoOwnerUnlockPorts", () => ({
  createExpoPhoneUnlockKey: () => ({
    ensure: async () => ({ publicKey: "pub", fingerprint: "fp" }),
    existing: async () => undefined,
    signer: async () => undefined,
    forget: async () => undefined,
  }),
}));
vi.mock("./GuestHubPanel", () => ({
  GuestHubRefusals: none,
}));
vi.mock("./NewDevicesPanel", () => ({ NewDevicesPanel: none }));
vi.mock("./OwnerAlertsPanel", () => ({
  OwnerAlertsPanel: (props: { readonly refreshKey?: unknown }) => {
    ownerAlertsProps.refreshKeys.push(props.refreshKey);
    return null;
  },
}));
vi.mock("./PairingPanel", () => ({
  PairingPanel: (props: {
    readonly onPaired: (paired: { readonly hostId: string; readonly label: string }) => void;
  }) =>
    createElement("div", {
      "data-testid": "pair-direct",
      onClick: () =>
        props.onPaired({ hostId: "11111111-1111-4111-8111-111111111111", label: "Studio Mac" }),
    }),
}));
vi.mock("./RemoveHostPanel", () => ({
  RemoveHostPanel: (props: { readonly onRemove: () => void }) =>
    createElement("button", { "data-testid": "remove", onClick: props.onRemove }),
}));

let container: HTMLDivElement;
let root: Root;
const system = Platform.OS;

beforeEach(() => {
  context.navigation = undefined;
  context.wide = false;
  context.registrations = [];
  context.notificationSources = [];
  context.preferences = {};
  context.permission = "granted";
  context.sampleAppearance = undefined;
  context.setGeneral.mockClear();
  enableNotifications.mockClear();
  forgetNotifications.mockClear();
  markHostRemoving.mockClear();
  clearHostRemoving.mockClear();
  markHostPaired.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  ownerAlertsProps.refreshKeys.length = 0;
  currentLists.clear();
  refreshComputer.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Platform.OS = system;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function sampleSession(leaveDemo?: () => void) {
  return {
    environment: {
      kind: "mock",
      scenarioId: "full",
      label: "Offline demo",
      offlineDemo: leaveDemo !== undefined,
      ...(leaveDemo === undefined ? {} : { leaveDemo }),
    },
    hosts: [],
    health: [],
    transports: [],
    transportForHost: () => undefined,
    refreshHosts: async () => undefined,
    resumeHost: () => undefined,
    guestHubStore: { load: async () => undefined },
    entrances: createEntranceStore(createInMemoryMobileHostRegistryStorage()),
    placementHostId: undefined,
    setPlacementHostId: () => undefined,
  };
}

async function show(
  entryMode: "manage" | "add",
  more: Partial<Parameters<typeof HostsScreen>[0]> = {},
) {
  await act(async () => {
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(HostsScreen, {
          entryMode,
          onPaired: () => undefined,
          newDevicesRefreshKey: 0,
          ...more,
        }),
      ),
    );
  });
}

const studio = { hostId: "11111111-1111-4111-8111-111111111111", label: "Studio Mac" };
const laptop = { hostId: "22222222-2222-4222-8222-222222222222", label: "Travel MacBook" };
/** A phone paired with two computers, both answering. */
function pairedSession() {
  const hosts = [studio, laptop].map((host) => ({
    ...host,
    origin: `https://${host.hostId}.example.test`,
  }));
  const transports = hosts.map(({ hostId }) => ({
    hostId,
    authenticatedFetch: vi.fn(async () => Response.json({ hostId, deliveries: [] })),
  }));
  return {
    ...sampleSession(),
    environment: { kind: "live" },
    transports,
    transportForHost: (id: string) => transports.find((t) => t.hostId === id),
    hosts,
    health: hosts.map((host) => ({ hostId: host.hostId, kind: "ready" })),
    hub: { bridgeForOrigin: () => undefined },
    deviceKeyStore: { findByOrigin: async () => undefined },
  };
}

const seen = (testId: string) =>
  container.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? undefined;

it("leaves the demo from its Add computer page the way Leave demo does", async () => {
  const leaveDemo = vi.fn();
  context.session = sampleSession(leaveDemo);
  await show("add");

  const leave = seen("mobile-hosts-leave-demo");
  expect(leave?.textContent).toBe("Leave demo and connect");
  await act(async () => leave?.click());
  expect(leaveDemo).toHaveBeenCalledTimes(1);
});

it("offers no way out of a development sample, which has no demo to leave", async () => {
  context.session = sampleSession();
  await show("add");

  expect(seen("mobile-hosts-mock-notice")).toBeDefined();
  expect(seen("mobile-hosts-leave-demo")).toBeUndefined();
});

it("describes the demo in Settings in the person's words", async () => {
  context.session = sampleSession(() => undefined);
  await show("manage");

  const notice = seen("mobile-hosts-mock-notice")?.textContent ?? "";
  expect(notice).not.toMatch(/listener|host/i);
  expect(notice).toContain("this device");
});

function demoSession(demo: MobileMockScenario) {
  const session = sampleSession(() => undefined);
  return {
    ...session,
    environment: { ...session.environment, updateRequests: demo.updateRequests },
    hosts: demo.hosts,
    health: demo.health,
    transports: demo.transports,
    transportForHost: (id: string) => demo.transports.find((t) => t.hostId === id),
  };
}

it("keeps the public demo, other samples and live-only sections on the sample page", async () => {
  const demo = createOfflineMobileDemo();
  const fixture = withHostUpdates(demo);
  for (const [scenario, hostId, section] of [
    [demo, studio.hostId, undefined],
    [demo, studio.hostId, "updates"],
    [fixture, laptop.hostId, "updates"],
    [fixture, studio.hostId, "notifications"],
    [fixture, studio.hostId, "access"],
  ] as const) {
    context.session = demoSession(scenario);
    await show("manage", { page: { kind: "computer", hostId, section }, onOpenPage: vi.fn() });
    expect(seen(`mobile-settings-computer-${hostId}`)).toBeDefined();
    expect(seen("mobile-computer-updates")).toBeUndefined();
    expect(seen(`mobile-host-updates-${hostId}`)).toBeUndefined();
  }
});

it.each(["web", "android"] as const)(
  "opens only Updates from Settings and follows each interrupted Linux request across sleep on %s",
  followInterruptedUpdates,
);

async function followInterruptedUpdates(os: "web" | "android") {
  Platform.OS = os;
  vi.useFakeTimers();
  const network = vi.fn(() => {
    throw new Error("Unexpected live request");
  });
  vi.stubGlobal("fetch", network);
  listRegistrations.mockClear();
  const listeners = new Set<(state: AppStateStatus) => void>();
  let currentState: AppStateStatus = "active";
  vi.spyOn(AppState, "currentState", "get").mockImplementation(() => currentState);
  vi.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  });
  const change = (state: AppStateStatus) =>
    act(async () => {
      currentState = state;
      listeners.forEach((listener) => listener(state));
    });
  const demo = withHostUpdates(createOfflineMobileDemo());
  const session = demoSession(demo);
  const connection = demo.connection;
  if (!connection) throw new Error("Missing simulated connection");
  const { subscribe, health: readHealth, resume } = connection;
  const transport = session.transportForHost(studio.hostId);
  const store = transport && demo.updateRequests?.get(transport);
  if (!transport || !store) throw new Error("Missing simulated Linux host");
  const fetch = vi.spyOn(transport, "authenticatedFetch");
  const requests = () =>
    fetch.mock.calls.flatMap(([request]) =>
      request.path === "/api/host-control/update"
        ? [decodeHostUpdateRequest(JSON.parse(String(request.body)))]
        : [],
    );
  function Settings() {
    const [page, onOpenPage] = useState<SettingsPage>();
    const health = useSyncExternalStore(subscribe, readHealth);
    context.session = { ...session, health, resumeHost: resume };
    return createElement(HostsScreen, {
      entryMode: "manage",
      onPaired: () => undefined,
      newDevicesRefreshKey: 0,
      page,
      onOpenPage,
    });
  }
  const tap = async (name: string, times = 1) => {
    const control = seen("mobile-" + name);
    expect(control, name).toBeDefined();
    await act(async () => {
      for (let i = 0; i < times; i++) control?.click();
    });
  };
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(Settings))));
  expect(seen("mobile-fleet-updates")).toBeUndefined();
  await tap(`host-${studio.hostId}`);
  expect(seen("title")?.textContent).toBe("Linux Studio");
  expect(container.querySelectorAll('[data-testid^="mobile-computer-"]')).toHaveLength(1);
  expect(seen("mobile-computer-updates")?.getAttribute("aria-label")).toBe(
    "Updates for Linux Studio",
  );
  expect(seen("remove")).toBeUndefined();
  await tap("computer-updates");
  expect(seen("title")?.textContent).toBe("Updates");
  const panel = () => seen(`mobile-host-updates-${studio.hostId}`);
  const expectStatus = (message: string) => {
    const region = panel()?.querySelector('[aria-live="polite"]');
    expect(region?.textContent).toBe(message);
    if (os === "android")
      expect(region?.getAttribute("aria-label")).toBe(`Linux Studio. ${message}`);
  };

  for (const [target, result, running] of [
    ["2.0.0", "Rolled back to 1.0.0. Data restored.", "1.0.0"],
    ["2.0.1", "Updated to 2.0.1.", "2.0.1"],
  ] as const) {
    fetch.mockClear();
    await tap(`host-updates-check-${studio.hostId}`);
    expect(panel()?.textContent).toContain(`Update to ${target}`);
    await tap(`host-updates-apply-${studio.hostId}`, 2);
    const waiting =
      "Waiting for the computer to confirm this update. Checking again automatically.";
    expectStatus(waiting);
    const saved = await store.read(studio.hostId);
    expect(saved).toMatchObject({ targetVersion: target, hostKeyFingerprint: "mock-fingerprint" });
    if (os === "android") {
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expectStatus("The paired session changed. Check update status again.");
      const paused = requests();
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(requests()).toEqual(paused);
    }
    const beforeRetry = requests().length;
    await tap(`host-updates-retry-${studio.hostId}`);
    expect(requests().slice(beforeRetry)).toEqual([{ action: "inspect" }]);
    expectStatus(waiting);
    await change("background");
    const before = fetch.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(fetch).toHaveBeenCalledTimes(before);
    expect(panel()?.textContent).toBe("");
    await change("active");
    expectStatus(`Reconnect to check the update to ${target}. No new update will start.`);
    expect(seen(`mobile-host-reconnect-${studio.hostId}`)?.getAttribute("aria-label")).toBe(
      "Reconnect to Linux Studio",
    );
    expect(seen(`mobile-host-updates-apply-${studio.hostId}`)).toBeUndefined();
    expect(await store.read(studio.hostId)).toEqual(saved);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(fetch).toHaveBeenCalledTimes(before);
    await tap(`host-reconnect-${studio.hostId}`);
    expectStatus(`Updating to ${target}…`);
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expectStatus(`Installing to ${target}…`);
    expect(await store.read(studio.hostId)).toEqual(saved);
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expectStatus(result);
    expect(panel()?.textContent).toContain(`Octant ${running} ·`);
    expect(await store.read(studio.hostId)).toBeUndefined();
    expect(requests().filter((r) => r.action !== "inspect")).toEqual([
      expect.objectContaining({ action: "prepare", requestId: saved?.requestId }),
      expect.objectContaining({
        action: "start",
        requestId: saved?.requestId,
        targetVersion: target,
      }),
      { action: "status", requestId: saved?.requestId },
      { action: "status", requestId: saved?.requestId },
      { action: "status", requestId: saved?.requestId },
    ]);
  }
  expect(listRegistrations).not.toHaveBeenCalled();
  expect(ownerAlertsProps.refreshKeys).toEqual([]);
  expect(network).not.toHaveBeenCalled();
}

it("lists the computers and the topics on its first page, with no computer's panels on it", async () => {
  context.session = pairedSession();
  const onOpenPage = vi.fn();
  await show("manage", {
    onAddComputer: () => undefined,
    onOpenPage,
    onOpenUsage: () => undefined,
  });

  expect(seen(`mobile-host-${studio.hostId}`)?.textContent).toContain("Studio Mac");
  expect(container.textContent).toContain("Choose one for its connection");
  expect(seen(`mobile-host-${laptop.hostId}`)?.textContent).toContain("Travel MacBook");
  for (const id of ["add-computer", "usage", "appearance", "privacy"])
    expect(seen(`mobile-settings-${id}`)).toBeDefined();
  // What is each computer's own, or a topic's, waits on its page.
  expect(seen("notifications")).toBeUndefined();
  expect(seen("appearance")).toBeUndefined();

  await act(async () => seen(`mobile-host-${laptop.hostId}`)?.click());
  expect(onOpenPage).toHaveBeenCalledWith({ kind: "computer", hostId: laptop.hostId });
  await act(async () => seen("mobile-settings-appearance")?.click());
  expect(onOpenPage).toHaveBeenLastCalledWith({ kind: "appearance" });
});

it("offers Octant Connect beside pairing and as a topic, and nowhere in a sample workspace", async () => {
  const connect = {
    status: async (): Promise<object> => ({}),
    subscribe: () => () => undefined,
  };
  const onOpenPage = vi.fn();
  const computers = { current: () => [], subscribe: () => () => undefined };
  context.session = { ...pairedSession(), connect, computers };
  await show("add", { onOpenPage });
  expect(seen("pair-direct")).toBeDefined();
  await act(async () => seen("mobile-pair-connect")?.click());
  expect(onOpenPage).toHaveBeenLastCalledWith({ kind: "connect" });
  await show("manage", { onOpenPage });
  await act(async () => seen("mobile-settings-connect")?.click());
  expect(onOpenPage).toHaveBeenCalledTimes(2);
  await show("manage", { page: { kind: "connect" } });
  expect(seen("title")?.textContent).toBe("Octant Connect");
  expect(seen("mobile-connect-email")).toBeDefined();
  const waits = async () => ({ signedIn: { standing: { kind: "waiting" } } });
  context.session = { ...pairedSession(), connect: { ...connect, status: waits }, computers };
  await show("manage", { onOpenPage });
  expect(seen("mobile-settings-connect")?.textContent).toContain("not accepted yet");

  context.session = sampleSession();
  await show("manage", { onOpenPage });
  expect(seen("mobile-settings-connect")).toBeUndefined();
});

/** Two computers that can send notifications to this phone, which was never asked about them. */
function sendingSession() {
  context.permission = "undetermined";
  const session = pairedSession();
  const push = { status: "available", platforms: { ios: true, android: true } };
  const transports = session.transports.map(({ hostId }) => ({
    hostId,
    authenticatedFetch: vi.fn(async () => Response.json(push)),
  }));
  return { ...session, transports };
}
const askedFor = () => enableNotifications.mock.calls.map(([{ transport }]) => transport.hostId);
const settled = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

it("goes from pairing with a code to notifications for that computer, with no account", async () => {
  context.session = { ...sendingSession(), connect: undefined };
  const onPaired = vi.fn();
  await show("add", { onPaired });
  await act(async () => seen("pair-direct")?.click());
  await settled();
  expect(onPaired).not.toHaveBeenCalled();
  expect(seen("pair-direct")).toBeUndefined();
  const question = seen("mobile-notifications-question")?.textContent;
  expect(question).toContain("Paired with Studio Mac.");
  expect(question).toContain("For Studio Mac.");
  expect(askedFor()).toEqual([]);
  await act(async () => seen("mobile-notifications-turn-on")?.click());
  await settled();
  expect(markHostPaired).toHaveBeenCalledWith(studio.hostId);
  expect(askedFor()).toEqual([studio.hostId]);
  expect(onPaired).toHaveBeenCalledOnce();
});

it("goes from signing in to the same question, for every computer that came with it", async () => {
  const listeners = new Set<() => void>();
  let standing: object = { kind: "waiting", code: "1234 5607" };
  const connect = {
    status: async () => ({
      signedIn: {
        address: "https://connect.example.com",
        email: "me@example.com",
        ended: false,
        standing,
      },
    }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    account: async () => ({ status: "refused", kind: "unreachable" }),
  };
  const none: ReadonlyArray<never> = [];
  const computers = {
    current: () => none,
    subscribe: () => () => undefined,
    sync: async () => undefined,
  };
  context.session = { ...sendingSession(), connect, computers };
  const onConnected = vi.fn();
  await show("manage", { page: { kind: "connect" }, onConnected });
  standing = { kind: "in" };
  await act(async () => {
    for (const listener of listeners) listener();
  });
  await settled();
  // Signing in turned nothing on by itself.
  expect(askedFor()).toEqual([]);
  await act(async () => seen("mobile-connect-done")?.click());
  await settled();
  expect(seen("mobile-notifications-question")?.textContent).toContain(
    "For Studio Mac, Travel MacBook.",
  );
  await act(async () => seen("mobile-notifications-turn-on")?.click());
  await settled();
  expect(askedFor()).toEqual([studio.hostId, laptop.hostId]);
  expect(onConnected).toHaveBeenCalledOnce();
});

it("shows recovery guidance without a transport after an incompatible handshake", async () => {
  const session = pairedSession();
  const detail = "Update this Octant client first.";
  context.session = {
    ...session,
    health: [{ hostId: laptop.hostId, kind: "incompatible", detail }],
    transportForHost: () => undefined,
  };
  await show("manage", { onOpenPage: vi.fn() });
  await act(async () => seen("mobile-fleet-updates")?.click());
  expect(container.textContent).toContain(detail);
  await show("manage", { page: { kind: "computer", hostId: laptop.hostId } });
  expect(container.textContent).toContain(detail);
  await show("manage", {
    page: { kind: "computer", hostId: laptop.hostId, section: "updates" },
  });
  expect(container.textContent.split(detail)).toHaveLength(2);
  expect(seen(`mobile-host-updates-check-${laptop.hostId}`)).toBeUndefined();
  for (const transport of session.transports)
    expect(transport.authenticatedFetch).not.toHaveBeenCalled();
});

it("says when a connection is not a direct one", async () => {
  const session = pairedSession();
  const facts = markCarriedByRelay({ hostId: laptop.hostId });
  context.session = {
    ...session,
    hub: { bridgeForOrigin: () => ({ connection: () => ({ session: () => facts }) }) },
  };
  const page = { page: { kind: "computer", hostId: laptop.hostId } } as const;
  await show("manage", page);
  await act(async () => Promise.resolve());
  expect(seen("mobile-computer-connection")?.textContent).toBe(
    "ReadyLast contact unknown · Through a relay",
  );
  await show("manage", { page: { ...page.page, section: "connection" } });
  expect(container.textContent).toContain("Ready · Through a relay");
});

it("keeps wide controls in reach on the cover and prioritizes them when unfolded", async () => {
  context.session = pairedSession();
  const onOpenPage = vi.fn();
  await show("manage", { onOpenPage });
  expect(seen("mobile-settings-keyboard")).toBeUndefined();
  await show("manage", { page: { kind: "general" }, onOpenPage });
  await act(async () => seen("mobile-settings-keyboard")?.click());
  expect(onOpenPage).toHaveBeenLastCalledWith({ kind: "keyboard" });
  await show("manage", { page: { kind: "keyboard" } });
  expect(seen("mobile-shortcut-tab-home")?.textContent).toContain("Overview");
  expect(seen("mobile-shortcut-toggle-inspector")?.textContent).toContain("Views and panes");
  await show("manage", { page: { kind: "navigation" } });
  expect(seen("mobile-phone-hide-settings")).toBeDefined();
  expect(seen("mobile-sidebar-automatic")).toBeUndefined();
  await act(async () => seen("mobile-navigation-wide")?.click());
  expect(seen("mobile-sidebar-automatic")).toBeDefined();
  context.wide = true;
  await show("manage", { onOpenPage });
  expect(seen("mobile-settings-keyboard")).toBeDefined();
  await show("manage", { page: { kind: "navigation" } });
  expect(seen("mobile-sidebar-automatic")).toBeDefined();
  expect(seen("mobile-phone-hide-settings")).toBeDefined();
  context.wide = false;
});

it("previews the drag and only saves the new position when the handle is released", async () => {
  context.session = pairedSession();
  await show("manage", { page: { kind: "navigation" } });
  const grip = seen("mobile-phone-drag-threads");
  expect(grip).toBeDefined();
  const point = (type: string, y: number) =>
    act(async () => {
      grip?.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientY: y, buttons: type === "mouseup" ? 0 : 1 }),
      );
    });
  await point("mousedown", 40);
  await point("mousemove", 140);
  expect(context.navigation).toBeUndefined();
  await point("mouseup", 140);
  expect(context.navigation).toEqual({ phone: ["inbox", "prs", "threads", "settings"] });
});

it("edits phone tabs independently of the right rail and resets both without losing sidebar width", async () => {
  context.session = pairedSession();
  context.navigation = { sidebarWidth: 420 };
  const onOpenPage = vi.fn();
  await show("manage", { onOpenPage });
  await act(async () => seen("mobile-settings-navigation")?.click());
  expect(onOpenPage).toHaveBeenCalledWith({ kind: "navigation" });
  const open = () => show("manage", { page: { kind: "navigation" } });
  await open();
  for (const id of [
    "phone-hide-settings",
    "phone-show-activity",
    "phone-reorder-activity",
    "phone-up-activity",
    "rail-show-todos",
  ]) {
    await act(async () => seen(`mobile-${id}`)?.click());
    await open();
  }
  expect(context.navigation).toEqual({
    phone: ["threads", "inbox", "activity", "prs"],
    rail: ["threads", "inbox", "prs", "settings", "todos"],
    sidebarWidth: 420,
  });
  await act(async () => seen("mobile-navigation-reset")?.click());
  expect(context.navigation).toEqual({ sidebarWidth: 420 });
});

it("shows one computer's own settings on that computer's page, under its name", async () => {
  context.session = pairedSession();
  context.registrations = [{ hostId: laptop.hostId }];
  const page = { kind: "computer", hostId: laptop.hostId } as const;
  const onOpenPage = vi.fn();
  await show("manage", { page, onOpenPage });

  expect(seen("title")?.textContent).toBe("Travel MacBook");
  // Its first page says how it is and lists the rest; no panel stands open on it.
  expect(seen("mobile-computer-connection")?.textContent).toContain("Ready");
  expect(seen("mobile-computer-notifications")?.textContent).toBe("NotificationsOn");
  expect(seen("notifications")).toBeUndefined();
  await act(async () => seen("mobile-computer-notifications")?.click());
  expect(onOpenPage).toHaveBeenLastCalledWith({ ...page, section: "notifications" });
  await act(async () => seen("mobile-computer-connection")?.click());
  expect(onOpenPage).toHaveBeenLastCalledWith({ ...page, section: "connection" });
  await show("manage", { page: { ...page, section: "notifications" }, onOpenPage });
  expect(seen("title")?.textContent).toBe("Notifications");
  expect(seen("notifications")?.textContent).toBe("Travel MacBook");
  expect(seen(`mobile-host-${studio.hostId}`)).toBeUndefined();
  // A page is not searched; the first page is.
  expect(seen("search")).toBeUndefined();
});

it("checks thread sync and the last thread alert only for this connection, without showing private details", async () => {
  const session = pairedSession();
  context.session = session;
  const computer = session.transportForHost(laptop.hostId);
  if (computer === undefined) throw new Error("Missing computer");
  const readAt = new Date("2026-11-28T12:00:00Z");
  currentLists.set(computer, readAt.getTime());
  computer.authenticatedFetch.mockResolvedValueOnce(
    Response.json({
      hostId: laptop.hostId,
      deliveries: [
        {
          threadId: "private-thread",
          kind: "failure",
          outcome: "failed",
          recordedAt: readAt.toISOString(),
        },
      ],
    }),
  );
  const page = { kind: "computer", hostId: laptop.hostId, section: "connection" } as const;
  await show("manage", { page });

  const health = seen(`mobile-computer-health-${laptop.hostId}`);
  expect(health?.textContent).toContain("PairingConfirmed");
  expect(health?.textContent).toContain("ConnectionReady");
  expect(health?.textContent).toContain(
    `Thread syncUpdated ${messageTime(readAt.toISOString(), new Date())}`,
  );
  expect(health?.textContent).toContain("Last thread notificationFailed");
  expect(health?.textContent).not.toMatch(/private-thread|example\.test|22222222/);
  expect(computer.authenticatedFetch).toHaveBeenCalledWith({
    method: "GET",
    path: "/api/remote/auth/push-deliveries",
  });
  expect(session.transportForHost(studio.hostId)?.authenticatedFetch).not.toHaveBeenCalled();

  currentLists.clear();
  await act(async () => seen("mobile-health-refresh")?.click());
  expect(refreshComputer).toHaveBeenCalledWith(laptop.hostId);
  expect(health?.textContent).toContain("No confirmed update");
  expect(health?.textContent).toContain("None in the last 7 days");
});

it("ignores the previous connection's sync and delayed delivery receipt after reconnecting", async () => {
  const before = pairedSession();
  const previous = before.transportForHost(laptop.hostId);
  if (previous === undefined) throw new Error("Missing computer");
  currentLists.set(previous, Date.now());
  const pending = Promise.withResolvers<Response>();
  previous.authenticatedFetch.mockReturnValueOnce(pending.promise);
  context.session = before;
  const page = { kind: "computer", hostId: laptop.hostId, section: "connection" } as const;
  await show("manage", { page });
  const after = pairedSession();
  after
    .transportForHost(laptop.hostId)
    ?.authenticatedFetch.mockResolvedValueOnce(
      Response.json({ hostId: studio.hostId, deliveries: [] }),
    );
  context.session = after;
  await show("manage", { page });
  await act(async () => pending.resolve(Response.json({ hostId: laptop.hostId, deliveries: [] })));
  const health = seen(`mobile-computer-health-${laptop.hostId}`);
  expect(health?.textContent).toContain("No confirmed update");
  expect(health?.textContent).toContain("Last thread notificationUnavailable");
  expect(health?.textContent).not.toContain("None in the last 7 days");
});

it("keeps a computer's updates open while it is away, since it restarts into a new version", async () => {
  context.session = {
    ...pairedSession(),
    health: [{ hostId: laptop.hostId, kind: "unavailable" }],
    transportForHost: () => undefined,
  };
  const page = { kind: "computer", hostId: laptop.hostId } as const;
  await show("manage", { page, onOpenPage: () => undefined });
  expect(seen("mobile-computer-updates")?.textContent).toBe("Updates");
  expect(seen("mobile-computer-connectors")).toBeUndefined();
  await show("manage", { page: { ...page, section: "updates" } });
  expect(seen("title")?.textContent).toBe("Updates");
  // The way back stands beside what is being followed.
  expect(seen("mobile-computer-connection")).toBeDefined();
  await vi.waitFor(() =>
    expect(seen(`mobile-host-updates-${laptop.hostId}`)?.textContent).toBe(
      "Connect to this computer to check or manage updates.",
    ),
  );
});

it("offers pairing again and leaves private checks unavailable when the computer refuses this phone", async () => {
  const session = pairedSession();
  context.session = { ...session, health: [{ hostId: laptop.hostId, kind: "unauthorized" }] };
  const onAddComputer = vi.fn();
  const page = { kind: "computer", hostId: laptop.hostId } as const;
  const onOpenPage = () => undefined;
  await show("manage", { page: { ...page, section: "connection" }, onAddComputer });
  const health = seen(`mobile-computer-health-${laptop.hostId}`);
  expect(health?.textContent).toContain("PairingRefused");
  expect(health?.textContent).toContain("Thread syncUnavailable");
  expect(health?.textContent).toContain("Last thread notificationUnavailable");
  expect(session.transportForHost(laptop.hostId)?.authenticatedFetch).not.toHaveBeenCalled();
  // What only a connected computer can answer is not offered, and an open page says why.
  await show("manage", { page, onAddComputer, onOpenPage });
  expect(seen("mobile-computer-connection")?.textContent).toContain("Pair this phone again");
  expect(seen("mobile-computer-notifications")).toBeUndefined();
  await show("manage", { page: { ...page, section: "notifications" }, onAddComputer });
  expect(seen("notifications")).toBeUndefined();
  expect(seen("mobile-health-pair-again")?.getAttribute("aria-label")).toBe(
    "Pair again with Travel MacBook",
  );
  await act(async () => seen("mobile-health-pair-again")?.click());
  expect(onAddComputer).toHaveBeenCalledOnce();
});

it("keeps a confirmed contact across failed reconnects, never across pairings", async () => {
  const session = pairedSession();
  const computer = session.transportForHost(laptop.hostId);
  if (!computer) throw new Error("Missing computer");
  const resumeHost = vi.fn();
  const page = { kind: "computer", hostId: laptop.hostId } as const;
  const read = new Date("2026-11-28T12:00:00Z");
  currentLists.set(computer, read.getTime());
  context.session = session;
  await show("manage", { page });
  const contact = `Last contact ${messageTime(read.toISOString(), new Date())}`;
  expect(seen("mobile-computer-connection")?.textContent).toContain(contact);
  currentLists.delete(computer);
  const away = {
    ...session,
    resumeHost,
    transports: [],
    transportForHost: () => undefined,
    health: [{ hostId: laptop.hostId, kind: "unavailable" }],
  };
  context.session = away;
  await show("manage", { page });
  expect(seen("mobile-computer-connection")?.textContent).toContain("awake");
  await act(async () => seen(`mobile-host-reconnect-${laptop.hostId}`)?.click());
  expect(resumeHost).toHaveBeenCalledOnce();
  expect(seen("mobile-computer-connection")?.textContent).toContain(contact);
  context.session = { ...away, hosts: pairedSession().hosts };
  await show("manage", { page });
  expect(seen("mobile-computer-connection")?.textContent).toContain("Last contact unknown");
});

it("a failed connection names the stage that stopped it, shows next steps and copies the report", async () => {
  const session = pairedSession();
  const resumeHost = vi.fn();
  const diagnosis = diagnoseConnectionFailure(new ListenerUnreachable("address"), "direct", {
    origin: `https://${laptop.hostId}.example.test`,
  });
  context.session = {
    ...session,
    resumeHost,
    health: [
      { hostId: studio.hostId, kind: "ready" },
      {
        hostId: laptop.hostId,
        kind: "unavailable",
        detail: "Could not reach https://private.example.test",
        diagnosis,
      },
    ],
  };
  copied.length = 0;
  await show("manage", { onOpenPage: vi.fn() });
  expect(container.textContent).not.toContain("private.example.test");
  await show("manage", { page: { kind: "computer", hostId: laptop.hostId } });
  expect(container.textContent).not.toContain("private.example.test");

  const panel = seen(`mobile-host-diagnosis-${laptop.hostId}`);
  expect(panel?.textContent).toContain("Stopped at: Finding the address");
  expect(panel?.textContent).toContain("turn on Tailscale");
  await act(async () => seen("mobile-copy-connection-report")?.click());
  expect(copied).toHaveLength(1);
  expect(copied[0]).toContain("address: failed (name-unresolved)");
  expect(copied[0]).toContain("App version: 0.9.4");
  expect(copied[0]).not.toContain(laptop.hostId);
  await act(async () => seen(`mobile-host-reconnect-${laptop.hostId}`)?.click());
  expect(resumeHost).toHaveBeenCalledWith(`https://${laptop.hostId}.example.test`);
});

it("says on a removed computer's page that this phone could not delete its key for it", async () => {
  const session = pairedSession();
  context.session = {
    ...session,
    refreshHosts: async () => {
      context.session = { ...session, hosts: session.hosts.slice(0, 1) };
    },
  };
  removeComputer.mockResolvedValueOnce({ localCredentialRemoved: false });
  const page = { kind: "computer", hostId: laptop.hostId } as const;
  await show("manage", { page });

  await act(async () => seen("remove")?.click());
  await show("manage", { page });
  expect(markHostRemoving).toHaveBeenCalledWith(laptop.hostId);
  expect(forgetNotifications).toHaveBeenCalledWith(
    expect.objectContaining({
      hostId: laptop.hostId,
      liveStatusChoice: "forget",
      retryOnReconnect: false,
    }),
  );
  expect(markHostRemoving.mock.invocationCallOrder[0]).toBeLessThan(
    forgetNotifications.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
  );
  expect(seen(`mobile-settings-computer-${laptop.hostId}`)).toBeUndefined();
  expect(seen("mobile-host-key-not-deleted")).toBeDefined();
});

it("finds a setting by a word for what it holds, and says when nothing matches", async () => {
  context.session = pairedSession();
  const onOpenPage = vi.fn();
  await show("manage", { onOpenPage, onOpenUsage: () => undefined });
  const type = async (text: string) => {
    const field = seen("search") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  // Notifications are each computer's own and have a page across them.
  await type("notifications");
  expect(seen(`mobile-host-${studio.hostId}`)).toBeDefined();
  expect(seen("mobile-settings-notifications")).toBeDefined();
  expect(seen("mobile-settings-appearance")).toBeUndefined();

  await type("connection health sync");
  expect(seen(`mobile-host-${laptop.hostId}`)?.textContent).toContain("Managed on this computer");
  await act(async () => seen(`mobile-host-${laptop.hostId}`)?.click());
  expect(onOpenPage).toHaveBeenLastCalledWith({
    kind: "computer",
    hostId: laptop.hostId,
    section: "connection",
  });

  for (const [word, destination] of [
    ["font", { kind: "appearance", only: "text" }],
    ["keyboard", { kind: "keyboard" }],
    ["width", { kind: "navigation", showWide: true }],
    ["battery", { kind: "general", only: "screen" }],
    ["silence", { kind: "notifications", summary: true }],
  ] as const) {
    await type(word);
    if (word === "font") expect(seen("mobile-settings-appearance")?.textContent).toContain("100%");
    await act(async () => seen(`mobile-settings-${destination.kind}`)?.click());
    expect(onOpenPage).toHaveBeenLastCalledWith(destination);
  }

  // The row says which of the page's settings was found.
  await type("dark");
  expect(seen("mobile-settings-appearance")?.textContent).toContain("Light or dark");
  await type("wallpaper");
  expect(seen("mobile-settings-appearance")?.textContent).toContain("Background");
  expect(seen("mobile-settings-appearance")?.textContent).not.toContain("Light or dark");
  await type("vibration");
  expect(seen("mobile-settings-general")).toBeDefined();
  expect(seen(`mobile-host-${studio.hostId}`)).toBeUndefined();

  await type("app lock delay");
  expect(seen("mobile-settings-privacy")).toBeDefined();
  await type("grace period");
  expect(seen("mobile-settings-privacy")).toBeDefined();

  await type("zzz");
  expect(seen("mobile-settings-search-none")?.textContent).toBe("No settings match.");
  await show("manage", { page: { kind: "general", only: "screen" } });
  expect(seen("mobile-general-screen")).toBeDefined();
  expect(seen("mobile-general-vibration")).toBeUndefined();
  await show("manage", { page: { kind: "appearance", only: "text" } });
  expect(seen("mobile-text-size-interface")).toBeDefined();
  expect(seen("title")?.textContent).toBe("Text size");
  expect(seen("appearance")).toBeUndefined();
});

it("says on the first page what each topic is set to", async () => {
  context.session = pairedSession();
  context.registrations = [{ hostId: studio.hostId }];
  context.preferences = { themePresetId: "horizon", threadArrangement: "projects" };
  await show("manage", { onOpenPage: () => undefined });
  expect(seen("mobile-settings-appearance")?.textContent).toContain("Horizon");
  expect(seen("mobile-settings-threads")?.textContent).toContain("Projects");
  expect(seen("mobile-settings-notifications")?.textContent).toContain("1 of 2");
  expect(seen("mobile-settings-about")?.textContent).toContain("0.9.4");

  context.preferences = {};
  await show("manage", { onOpenPage: () => undefined });
  expect(seen("mobile-settings-appearance")?.textContent).toContain("Default");

  // A colour source is a computer's palette, not the theme set aside for it.
  context.preferences = { themePresetId: "horizon", themeSource: "studio" };
  await show("manage", { onOpenPage: () => undefined });
  expect(seen("mobile-settings-appearance")?.textContent).not.toContain("Horizon");
});

it("opens each computer's notifications from one page, and says when the phone refuses them", async () => {
  context.session = pairedSession();
  context.registrations = [{ hostId: laptop.hostId }];
  const onOpenPage = vi.fn();
  await show("manage", { page: { kind: "notifications" }, onOpenPage });
  expect(seen("title")?.textContent).toBe("Notifications");
  expect(seen(`mobile-notifications-${studio.hostId}`)?.textContent).toContain("Off");
  expect(seen(`mobile-notifications-${laptop.hostId}`)?.textContent).toContain("On");
  expect(seen("mobile-notifications-allow")).toBeUndefined();
  await act(async () => seen(`mobile-notifications-${laptop.hostId}`)?.click());
  expect(onOpenPage).toHaveBeenCalledWith({
    kind: "computer",
    hostId: laptop.hostId,
    section: "notifications",
  });

  context.permission = "denied";
  await show("manage", { page: { kind: "notifications" }, onOpenPage, focusRefreshKey: 1 });
  expect(seen("mobile-notifications-allow")?.textContent).toContain("Allow in device settings");
  expect(seen(`mobile-notifications-${laptop.hostId}`)?.textContent).toContain("Blocked");
});

it("diagnoses silent alerts on demand with local hours and only the current pairing's profile", async () => {
  const session = pairedSession();
  context.session = session;
  context.registrations = [{ hostId: laptop.hostId, completion: false }];
  const transport = session.transportForHost(laptop.hostId);
  if (!transport) throw new Error("Missing laptop");
  const filterId = "99999999-9999-4999-8999-999999999999";
  context.notificationSources = [
    {
      transport,
      label: laptop.label,
      views: { filters: [{ id: filterId, name: "Morning review" }] },
    },
  ];
  transport.authenticatedFetch.mockResolvedValueOnce(
    Response.json({
      status: "available",
      viewProfiles: {
        updatedAt: "2026-12-28T12:00:00.000Z",
        profiles: [
          {
            filterId,
            profile: {
              completions: "grouped",
              quietHours: { start: "23:00", end: "07:00", immediateDecisions: true },
            },
          },
        ],
      },
    }),
  );
  const page = { kind: "notifications" } as const;
  await show("manage", { page });
  expect(transport.authenticatedFetch).not.toHaveBeenCalled();
  await act(async () => seen("mobile-notifications-summary")?.click());
  expect(seen("mobile-notifications-summary")?.textContent).toContain("Device permission allowed");
  expect(seen("mobile-focus-edit")?.textContent).toContain("Usual alerts");
  expect(seen(`mobile-notifications-${laptop.hostId}`)?.textContent).toContain("Off: Completions");
  const profileId = `mobile-notifications-profile-${laptop.hostId}-${filterId}`;
  expect(seen(profileId)?.textContent).toContain("Morning review");
  expect(seen(profileId)?.textContent).toContain("23:00–07:00 (Travel MacBook local time)");
  expect(seen(profileId)?.textContent).toContain("Decisions can come through");
  expect(session.transportForHost(studio.hostId)?.authenticatedFetch).not.toHaveBeenCalled();
  context.notificationSources = [];
  await show("manage", { page });
  expect(seen(profileId)).toBeUndefined();
});

it("offers the demo a look of its own, and nothing a sample cannot do", async () => {
  context.session = demoSession(createOfflineMobileDemo());
  await show("manage", { onOpenPage: () => undefined });
  for (const id of ["general", "appearance", "threads", "navigation", "about"])
    expect(seen(`mobile-settings-${id}`)).toBeDefined();
  expect(seen("mobile-settings-notifications")).toBeUndefined();
  expect(seen("mobile-settings-privacy")).toBeUndefined();

  await show("manage", { page: { kind: "appearance" } });
  expect(context.sampleAppearance).toBe(true);
  await show("manage", { page: { kind: "keyboard" } });
  expect(seen("mobile-shortcut-toggle-inspector")).toBeUndefined();
});

it("keeps the screen on and stops vibrating as the person chooses", async () => {
  context.session = pairedSession();
  await show("manage", { page: { kind: "general" } });
  const press = async (id: string) =>
    act(async () => (seen(id)?.querySelector("input") ?? (seen(id) as HTMLInputElement)).click());
  await press("mobile-general-screen");
  expect(context.setGeneral).toHaveBeenLastCalledWith({ keepScreenOn: true });
  await press("mobile-general-vibration");
  expect(context.setGeneral).toHaveBeenLastCalledWith({ vibrationOff: true });
});

it("refreshes OwnerAlertsPanel when Settings regains focus or hosts update", async () => {
  const initial = pairedSession();
  context.session = initial;
  await show("manage", { focusRefreshKey: 1 });
  const firstKey = ownerAlertsProps.refreshKeys.at(-1);
  expect(firstKey).toBeDefined();

  // Regaining focus increments focusRefreshKey.
  await show("manage", { focusRefreshKey: 2 });
  const afterFocusKey = ownerAlertsProps.refreshKeys.at(-1);
  expect(afterFocusKey).not.toBe(firstKey);

  // Refreshing hosts produces a new hosts array reference.
  context.session = { ...initial, hosts: [...initial.hosts] };
  await show("manage", { focusRefreshKey: 2 });
  const afterHostsKey = ownerAlertsProps.refreshKeys.at(-1);
  expect(afterHostsKey).not.toBe(afterFocusKey);
});

it("offers direct pairing without enrolling the phone through another computer", async () => {
  context.session = pairedSession();
  await show("add");
  expect(seen("pair-direct")).toBeTruthy();
  expect(seen("mobile-existing-invitation")).toBeFalsy();
});

it("names the computer new threads go to in one row, and only where there is a choice", async () => {
  const session = pairedSession();
  const setPlacementHostId = vi.fn();
  context.session = { ...session, placementHostId: laptop.hostId, setPlacementHostId };
  await show("manage", { onOpenPage: () => undefined });
  expect(seen("mobile-placement")?.textContent).toContain("Travel MacBook");

  context.session = { ...session, placementHostId: "a computer since removed", setPlacementHostId };
  await show("manage", { onOpenPage: () => undefined });
  expect(seen("mobile-placement")?.textContent).toContain("Choose");

  context.session = { ...session, hosts: session.hosts.slice(0, 1) };
  await show("manage", { onOpenPage: () => undefined });
  expect(seen("mobile-placement")).toBeUndefined();
});
