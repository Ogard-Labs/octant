// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RemoteDeviceKeyStore, RemoteSessionBridge } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import type { MobileHostRegistry } from "./HostRegistry";
import { MOBILE_COPY } from "../copy";
import { PairedNotificationsStep, PairingPanel } from "./PairingPanel";

const pairing = vi.hoisted(() => ({
  finish: vi.fn(async () => true),
}));
vi.mock("@octant/client-runtime", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@octant/client-runtime");
  const approval = {
    hostId: "host-1",
    origin: "https://computer.example",
    deviceKeyId: "key-1",
    credentialGeneration: 1,
  };
  return {
    ...actual,
    readPairingFragment: (text: string) =>
      text.includes("#") ? { ticketId: "t", ticketProof: "p" } : undefined,
    createRemotePairingClient: () => ({
      requestHostHello: async () => ({}),
      claimPairing: async () => ({
        ticketId: "t",
        origin: "https://computer.example",
        hostDisplayName: "Studio Mac",
        hostKeyFingerprint: "fp",
      }),
      pollPairingStatus: async () => ({ kind: "approved", approval }),
    }),
  };
});
vi.mock("../session/mobileSessionLifecycle", () => ({
  finishLiveMobilePairing: pairing.finish,
}));

const system = vi.hoisted(() => ({
  openSettings: vi.fn(async () => undefined),
  permission: { granted: false, canAskAgain: true },
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...web,
    Linking: { ...(web.Linking as object), openSettings: system.openSettings },
  };
});
vi.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [system.permission, async () => system.permission],
}));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-constants", () => ({ default: { expoConfig: { version: "0.1.0" } } }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: ReactNode }) =>
    props.visible ? props.children : null,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  GlassSurface: (props: { readonly children: ReactNode }) => props.children,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots: Root[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
  system.openSettings.mockClear();
  system.permission = { granted: false, canAskAgain: true };
});

function show(props: { readonly openScanner?: boolean } = {}): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(PairingPanel, {
          registry: {} as MobileHostRegistry,
          deviceKeyStore: {} as RemoteDeviceKeyStore,
          bridge: {} as RemoteSessionBridge,
          ...props,
        }),
      ),
    ),
  );
  return host;
}

function find(host: HTMLElement, testID: string): HTMLElement | null {
  return host.querySelector(`[data-testid="${testID}"]`);
}

async function press(host: HTMLElement, testID: string) {
  const target = find(host, testID);
  if (target === null) throw new Error(`${testID} is not on screen`);
  await act(async () => target.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

async function type(host: HTMLElement, testID: string, value: string) {
  const field = find(host, testID);
  if (!(field instanceof HTMLInputElement)) throw new Error(`${testID} is not a field`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function disabled(host: HTMLElement, testID: string): boolean {
  return find(host, testID)?.getAttribute("aria-disabled") === "true";
}

describe("pairing a phone by code or link", () => {
  it("keeps Start pairing disabled until the code field has text", async () => {
    const host = show();
    await press(host, "mobile-pairing-enter-code");
    expect(disabled(host, "mobile-pairing-start")).toBe(true);
    await type(host, "mobile-pairing-code", "   ");
    expect(disabled(host, "mobile-pairing-start")).toBe(true);
    await type(host, "mobile-pairing-code", "octant-pair-1.sample");
    expect(disabled(host, "mobile-pairing-start")).toBe(false);
  });

  it("keeps the typed code and its open field after the computer refuses it", async () => {
    const host = show();
    await press(host, "mobile-pairing-enter-code");
    await type(host, "mobile-pairing-code", "not a pairing code");
    await press(host, "mobile-pairing-start");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(find(host, "mobile-pairing-failed")).not.toBeNull();
    const field = find(host, "mobile-pairing-code");
    expect(field instanceof HTMLInputElement ? field.value : undefined).toBe("not a pairing code");
    expect(disabled(host, "mobile-pairing-start")).toBe(false);
  });

  it("refuses a pairing link without its ticket before contacting the computer, keeping the link", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const host = show();
    await press(host, "mobile-pairing-use-link");
    expect(disabled(host, "mobile-pairing-start")).toBe(true);
    await type(host, "mobile-pairing-link", "https://computer.example/");
    await press(host, "mobile-pairing-start");
    expect(find(host, "mobile-pairing-failed")?.textContent).toContain("incomplete");
    const field = find(host, "mobile-pairing-link");
    expect(field instanceof HTMLInputElement ? field.value : undefined).toBe(
      "https://computer.example/",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("the camera sheet", () => {
  it("offers Paste a code instead, which closes the sheet and opens the code field", async () => {
    const host = show({ openScanner: true });
    expect(find(host, "mobile-pairing-code")).toBeNull();
    await press(host, "mobile-pairing-scanner-paste");
    expect(find(host, "mobile-pairing-scanner-paste")).toBeNull();
    expect(find(host, "mobile-pairing-code")).not.toBeNull();
  });

  it("offers Open Settings when camera access is denied", async () => {
    system.permission = { granted: false, canAskAgain: false };
    const host = show({ openScanner: true });
    expect(find(host, "mobile-pairing-scanner-allow")).toBeNull();
    await press(host, "mobile-pairing-scanner-settings");
    expect(system.openSettings).toHaveBeenCalledTimes(1);
    expect(find(host, "mobile-pairing-scanner-paste")).not.toBeNull();
  });
});

describe("the notifications step right after pairing", () => {
  it("connects to the newly paired computer before the step is shown, and navigates only on Continue", async () => {
    const approved = vi.fn();
    const paired = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(PairingPanel, {
            registry: {} as MobileHostRegistry,
            deviceKeyStore: {} as RemoteDeviceKeyStore,
            bridge: {} as RemoteSessionBridge,
            onApproved: approved,
            onPaired: paired,
            notificationStep: (computer) =>
              createElement("span", { "data-testid": "step-content" }, computer.hostId),
          }),
        ),
      ),
    );
    await press(host, "mobile-pairing-use-link");
    await type(host, "mobile-pairing-link", "https://computer.example/#ticket");
    await press(host, "mobile-pairing-start");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await press(host, "mobile-pairing-poll");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(find(host, "step-content")?.textContent).toBe("host-1");
    // How to scan a code no longer applies once the computer is paired.
    expect(host.textContent).not.toContain(MOBILE_COPY.pairWhere);
    expect(approved).toHaveBeenCalledTimes(1);
    expect(paired).not.toHaveBeenCalled();
    await press(host, "mobile-pairing-notifications-continue");
    expect(paired).toHaveBeenCalledTimes(1);
  });

  it("offers the computer's notification choice and carries on only when the person does", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const done = vi.fn();
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(PairedNotificationsStep, {
            label: "Studio Mac",
            onDone: done,
            children: createElement(
              "span",
              { "data-testid": "step-content" },
              "Turn on notifications",
            ),
          }),
        ),
      ),
    );
    expect(find(host, "mobile-pairing-notifications")?.textContent).toContain("Studio Mac");
    expect(find(host, "step-content")?.textContent).toBe("Turn on notifications");
    expect(done).not.toHaveBeenCalled();
    await press(host, "mobile-pairing-notifications-continue");
    expect(done).toHaveBeenCalledTimes(1);
  });
});
