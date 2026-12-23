// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppState, type AppStateStatus } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import type { BottomSheetProps } from "../ui/BottomSheet";
import { AppVaultGate } from "./AppVaultGate";
import { PrivacySecurityPanel } from "./PrivacySecurityPanel";
import { createUnavailableDeviceIntegrityPort } from "./deviceIntegrityPort";
import { createUnavailableKeyStorageProtectionPort } from "./keyStorageProtectionPort";
import { createUnavailableScreenshotPrivacyPort } from "./screenshotPrivacyPort";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: BottomSheetProps) => (props.visible ? props.children : null),
}));
const storage = vi.hoisted(() => ({
  getItem: vi.fn<() => Promise<string | null>>(),
  setItem: vi.fn<(key: string, value: string) => Promise<void>>(),
}));
vi.mock("../hosts/expoSecureStorage", () => ({ createExpoSecureStringStorage: () => storage }));

let root: Root | undefined;
const container = document.createElement("div");
const authenticate = vi.fn(async () => "confirmed" as const);
const menu = () => container.querySelector<HTMLElement>('[data-testid="mobile-lock-delay"]');

async function launch() {
  if (root) await act(async () => root?.unmount());
  root = createRoot(container);
  const settings = createElement(PrivacySecurityPanel, {
    hostHealth: "ready",
    integrity: createUnavailableDeviceIntegrityPort(),
    keyStorage: createUnavailableKeyStorageProtectionPort(),
    screenshotPrivacy: createUnavailableScreenshotPrivacyPort(),
  });
  const gate = createElement(AppVaultGate, {
    authenticator: { hasDeviceCredential: async () => true, authenticate },
    children: settings,
  });
  await act(async () =>
    root?.render(createElement(ThemeProvider, { preference: "light", children: gate })),
  );
}

async function transition(next: AppStateStatus) {
  vi.spyOn(AppState, "currentState", "get").mockReturnValue(next);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function switchApps(ms: number) {
  await transition("background");
  expect(menu()).toBeNull();
  vi.setSystemTime(Date.now() + ms);
  await transition("active");
}

async function select(seconds: number) {
  await act(async () => menu()?.click());
  const option = container.querySelector<HTMLElement>(
    `[data-testid="mobile-lock-delay-${seconds}"]`,
  );
  expect(option).not.toBeNull();
  await act(async () => option?.click());
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("uses the selected delay on the next switch and remembers it across a fresh unlock", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  let saved: string | null = null;
  storage.getItem.mockImplementation(async () => saved);
  storage.setItem.mockImplementation(async (_key, value) => {
    saved = value;
  });
  await launch();
  expect(menu()?.textContent).toContain("30 seconds");
  await select(60);
  expect(menu()?.textContent).toContain("1 minute");
  await switchApps(59_999);
  expect(authenticate).toHaveBeenCalledOnce();
  await switchApps(60_000);
  expect(authenticate).toHaveBeenCalledTimes(2);
  await launch();
  expect(authenticate).toHaveBeenCalledTimes(3);
  expect(menu()?.textContent).toContain("1 minute");
  await select(0);
  await transition("inactive");
  await transition("active");
  expect(authenticate).toHaveBeenCalledTimes(3);
  await switchApps(0);
  expect(authenticate).toHaveBeenCalledTimes(4);
  expect(menu()?.textContent).toContain("Immediately");
});

it.each([15, 300])("requires a fresh unlock at exactly %i seconds", async (seconds) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  storage.getItem.mockResolvedValueOnce(null);
  storage.setItem.mockResolvedValueOnce(undefined);
  await launch();
  await select(seconds);
  await switchApps(seconds * 1000 - 1);
  expect(authenticate).toHaveBeenCalledOnce();
  await switchApps(seconds * 1000);
  expect(authenticate).toHaveBeenCalledTimes(2);
});

it("waits for the saved choice before granting any grace", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const read = Promise.withResolvers<string>();
  storage.getItem.mockReturnValueOnce(read.promise);
  await launch();
  await switchApps(1);
  expect(authenticate).toHaveBeenCalledTimes(2);
  await act(async () => read.resolve("15"));
  await switchApps(1);
  expect(authenticate).toHaveBeenCalledTimes(2);
  expect(menu()?.textContent).toContain("15 seconds");
});

it("requires an unlock if the stored delay is invalid or unreadable", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  storage.getItem.mockResolvedValueOnce("999999").mockRejectedValueOnce(new Error("unavailable"));
  await launch();
  await switchApps(1);
  expect(authenticate).toHaveBeenCalledTimes(2);
  await launch();
  await switchApps(1);
  expect(authenticate).toHaveBeenCalledTimes(4);
  expect(menu()?.textContent).toContain("Immediately");
});

it("never extends the window while saving or after a failed write", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  storage.getItem.mockResolvedValueOnce("0");
  const write = Promise.withResolvers<void>();
  storage.setItem.mockReturnValueOnce(write.promise);
  await launch();
  await select(300);
  await switchApps(5);
  expect(authenticate).toHaveBeenCalledTimes(2);
  await act(async () => write.reject(new Error("unavailable")));
  expect(container.textContent).toContain("Could not save");
  expect(menu()?.textContent).toContain("Immediately");
  await switchApps(5);
  expect(authenticate).toHaveBeenCalledTimes(3);
});
