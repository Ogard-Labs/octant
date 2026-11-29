// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { HostsScreen } from "./HostsScreen";

const { context, none } = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return { context: { session: undefined as unknown }, none: () => null };
});

vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../navigation/ScreenHeader", () => ({ ScreenHeader: none }));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => context.session,
}));
vi.mock("../session/mobileSessionLifecycle", () => ({ createMobileHostRemover: () => none }));
vi.mock("../share/mobileShareStaging", () => ({ mobileShareStagingFs: {} }));
vi.mock("../share/shareStagingStore", () => ({ clearAllStagedShares: async () => undefined }));
vi.mock("../appearance/AppearanceBackgroundPanel", () => ({ AppearanceBackgroundPanel: none }));
vi.mock("../approvals/DeviceRevokePanel", () => ({ DeviceRevokePanel: none }));
vi.mock("../notifications/enablePhoneNotifications", () => ({
  forgetPhoneNotificationsForHost: async () => ({ localCleared: true }),
}));
vi.mock("../notifications/liveStatusPreferences", () => ({
  mobileLiveStatusPreferences: () => ({}),
}));
vi.mock("../notifications/mobileNotificationPort", () => ({ mobileNotificationPort: {} }));
vi.mock("../notifications/mobilePushRegistrationBook", () => ({
  mobilePushRegistrationBook: () => ({}),
}));
vi.mock("../notifications/PushNotificationsPanel", () => ({ PushNotificationsPanel: none }));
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
vi.mock("./expoOwnerUnlockPorts", () => ({ createExpoPhoneUnlockKey: () => undefined }));
vi.mock("./GuestHubPanel", () => ({ GuestHubPanel: none, GuestHubRefusals: none }));
vi.mock("./NewDevicesPanel", () => ({ NewDevicesPanel: none }));
vi.mock("./OwnerAlertsPanel", () => ({ OwnerAlertsPanel: none }));
vi.mock("./OwnerMovesPanel", () => ({ OwnerMovesPanel: none }));
vi.mock("./PairingPanel", () => ({ PairingPanel: none }));
vi.mock("./RemoveHostPanel", () => ({ RemoveHostPanel: none }));
vi.mock("./RelayChoicePanel", () => ({ RelayChoicePanel: none }));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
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
    relayChoices: {},
    placementHostId: undefined,
    setPlacementHostId: () => undefined,
  };
}

async function show(entryMode: "manage" | "add") {
  await act(async () => {
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(HostsScreen, {
          entryMode,
          onPaired: () => undefined,
          newDevicesRefreshKey: 0,
        }),
      ),
    );
  });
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
  expect(notice).toContain("this phone");
});
