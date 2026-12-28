// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { DeviceRevokePanel } from "./DeviceRevokePanel";

const mocked = vi.hoisted(() => ({
  fetchRemoteOwnDeviceMetadata: vi.fn(),
  remoteRotateDeviceKey: vi.fn(),
  remoteSignOut: vi.fn(),
  remoteRevokeSelf: vi.fn(),
}));

vi.mock("@octant/client-runtime", async () => {
  const actual =
    await vi.importActual<typeof import("@octant/client-runtime")>("@octant/client-runtime");
  return {
    ...actual,
    fetchRemoteOwnDeviceMetadata: mocked.fetchRemoteOwnDeviceMetadata,
    remoteRotateDeviceKey: mocked.remoteRotateDeviceKey,
    remoteSignOut: mocked.remoteSignOut,
    remoteRevokeSelf: mocked.remoteRevokeSelf,
  };
});
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots: Root[] = [];
afterEach(async () => {
  vi.clearAllMocks();
  for (const root of roots.splice(0)) {
    await act(async () => {
      root.unmount();
    });
  }
  document.body.innerHTML = "";
});

describe("mobile own-device self-service controls", () => {
  it("shows own-device metadata, rotates the device key after biometric confirmation, and signs out", async () => {
    mocked.fetchRemoteOwnDeviceMetadata.mockResolvedValue({
      deviceId: "33333333-3333-4333-8333-333333333333",
      deviceLabel: "Henrik's iPhone",
      origin: "https://studio.local:8443",
      credentialGeneration: 2,
      createdAt: "2026-12-01T10:00:00.000Z",
      expiresAt: "2027-12-01T10:00:00.000Z",
      lastSeenAt: "2026-12-10T10:00:00.000Z",
      state: "active",
      accessLevel: "read-only",
    });
    const hasDeviceCredential = vi.fn(async () => true);
    const authenticate = vi.fn(async () => "confirmed" as const);
    mocked.remoteRotateDeviceKey.mockResolvedValue({
      keyId: "key-next",
      credentialGeneration: 3,
      rotatedAt: "2026-12-12T10:00:00.000Z",
    });
    mocked.remoteSignOut.mockResolvedValue({
      result: "signed-out",
      occurredAt: "2026-12-12T10:01:00.000Z",
    });

    const onRotated = vi.fn();
    const onSignedOut = vi.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(DeviceRevokePanel, {
            computer: "Studio Mac",
            authenticator: { hasDeviceCredential, authenticate },
            bridge: {} as never,
            onRevoked: vi.fn(),
            onRotated,
            onSignedOut,
          }),
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Henrik's iPhone");
    expect(container.textContent).toContain("Studio Mac · Read only · Pairing expires");
    expect(container.textContent).not.toContain("studio.local");
    expect(container.textContent).toContain("key gen 2");

    const rotateBtn = container.querySelector('[data-testid="mobile-device-rotate-key"]');
    expect(rotateBtn).toBeTruthy();
    await act(async () => {
      (rotateBtn as HTMLElement).click();
    });
    expect(authenticate).toHaveBeenCalledTimes(1);
    expect(mocked.remoteRotateDeviceKey).toHaveBeenCalledTimes(1);
    expect(onRotated).toHaveBeenCalledWith({
      keyId: "key-next",
      credentialGeneration: 3,
      rotatedAt: "2026-12-12T10:00:00.000Z",
    });

    const signOutBtn = container.querySelector('[data-testid="mobile-device-sign-out"]');
    expect(signOutBtn).toBeTruthy();
    await act(async () => {
      (signOutBtn as HTMLElement).click();
    });
    expect(mocked.remoteSignOut).toHaveBeenCalledTimes(1);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });
});
