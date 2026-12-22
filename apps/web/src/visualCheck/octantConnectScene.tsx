import type { OctantHostBridge } from "../shell/hostBridge";
import { SettingsView } from "../shell/SettingsView";
import { CONNECT_WIRE_VERSION } from "@octant/contracts/octant-connect";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { useState } from "react";

const HOST = "55555555-5555-4555-8555-555555555555";
const FINGERPRINT = "ab".repeat(32);
const PHONE = "33333333-3333-4333-8333-333333333333";
const noop = () => {};
const never = async () => await new Promise<never>(() => {});

const entry = (
  id: number,
  change: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => ({
  entryId: `0000000${id}-0000-4000-8000-000000000000`,
  role: "device",
  current: false,
  signedInAt: "2026-01-01T00:00:00.000Z",
  signedInBy: "email",
  lastUsedAt: new Date(Date.now() - 4 * 60_000).toISOString(),
  ...change,
});

const ANSWERS: Readonly<Record<string, () => unknown>> = {
  "connect-status": () => ({
    signedIn: {
      address: "https://octant.example.com",
      email: "ada@example.com",
      entryId: "00000001-0000-4000-8000-000000000000",
      name: "Ada's laptop",
      role: "desktop",
      contact: "connected",
      provider: { name: "Google" },
    },
    listed: true,
    reachable: true,
    remoteAccess: "on",
    devices: [
      { deviceId: PHONE, label: "Ada's phone", allowed: true },
      { deviceId: HOST, label: "Ada's tablet", allowed: false },
    ],
    profile: { kind: "in-step" },
  }),
  "connect-account": () => ({
    status: "ok",
    email: "ada@example.com",
    providerLinks: [],
    entries: [
      entry(1, {
        name: "Ada's laptop",
        platform: "macos",
        role: "desktop",
        current: true,
        computer: {
          hostId: PHONE,
          identityFingerprint: FINGERPRINT,
          online: true,
          reachable: true,
        },
      }),
      entry(2, {
        name: "Workshop",
        platform: "linux",
        role: "computer",
        computer: {
          hostId: HOST,
          identityFingerprint: FINGERPRINT,
          online: true,
          reachable: false,
        },
      }),
      entry(3, { name: "Ada's phone", platform: "ios" }),
    ],
  }),
};

/** A sign-in that ended: the form again, with the address it had. */
const ENDED: typeof ANSWERS = {
  "connect-status": () => ({
    signedIn: {
      address: "https://octant.example.com",
      email: "ada@example.com",
      entryId: "00000001-0000-4000-8000-000000000000",
      name: "Ada's laptop",
      role: "desktop",
      contact: "ended",
    },
    listed: true,
    reachable: false,
    remoteAccess: "on",
    devices: [],
    profile: { kind: "off" },
  }),
  "connect-look": () => ({
    status: "ok",
    about: {
      service: "octant-connect",
      wireVersion: CONNECT_WIRE_VERSION,
      address: "https://octant.example.com",
      email: true,
      provider: { name: "Google" },
    },
  }),
};

/** The parts of the desktop's bridge that say this window may sign the computer in. */
const bridge = (answers: typeof ANSWERS): Partial<OctantHostBridge> => ({
  getPrivateListenerStatus: never,
  enablePrivateListener: never,
  restartPrivateListener: never,
  disablePrivateListener: never,
  mintRemotePairingTicket: never,
  listRemotePairingRequests: never,
  approveRemotePairingRequest: never,
  denyRemotePairingRequest: never,
  getRemoteDeviceInventory: never,
  renameRemoteDevice: never,
  revokeRemoteDevice: never,
  revokeAllRemoteDevices: never,
  hubAdministrationRequest: async (operation: string) => ({
    status: 200,
    body: answers[operation]?.(),
  }),
});

export function OctantConnectScene(props: { readonly ended?: boolean }) {
  const [hostBridge] = useState(() => bridge(props.ended === true ? ENDED : ANSWERS));
  return (
    <SettingsView
      hostBridge={hostBridge as OctantHostBridge}
      initialDeepLink={{ section: "octant-connect" }}
      nativeBoundsAvailable
      onResetLayout={noop}
      onResetNativeBounds={noop}
      onSearchChange={noop}
      onSettingsChange={noop}
      search=""
      settings={defaultShellSettings()}
      sidebarVibrancySupported
    />
  );
}
