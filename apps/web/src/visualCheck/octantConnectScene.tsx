import type { OctantHostBridge } from "../shell/hostBridge";
import { SettingsView } from "../shell/SettingsView";
import ConnectInWindow from "../connect/ConnectInWindow";
import { connectAdds, connectStack } from "../connect/connectHub.test-support";
import { HostFederationStackContext } from "../host/useHostFederationLifecycle";
import { CONNECT_WIRE_VERSION } from "@octant/contracts/octant-connect";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { useState } from "react";
import { listening } from "./accessLevelScenes";

const HOST = "55555555-5555-4555-8555-555555555555";
const FINGERPRINT = "ab".repeat(32);
const LAPTOP_HOST = "33333333-3333-4333-8333-333333333333";
const STUDIO_HOST = "66666666-6666-4666-8666-666666666666";
const noop = () => {};
const never = async () => await new Promise<never>(() => {});

const entry = (
  id: number,
  change: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => ({
  entryId: entryId(id),
  role: "device",
  current: false,
  signedInAt: "2026-01-01T00:00:00.000Z",
  signedInBy: "email",
  lastUsedAt: ago(4 * 60_000),
  ...change,
});

const entryId = (id: number) => `0000000${id}-0000-4000-8000-000000000000`;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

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
    standing: { kind: "in" },
    asking: [
      {
        joinId: "77777777-7777-4777-8777-777777777777",
        entryId: entryId(5),
        // Until it is accepted, the host says what it is and not the name it has.
        name: "iPhone or iPad",
        platform: "ios",
        computer: false,
        askedAt: ago(2 * 60_000),
      },
    ],
    reachable: true,
    remoteAccess: "on",
    profile: { kind: "in-step" },
  }),
  "connect-account": () => ({
    status: "ok",
    email: "ada@example.com",
    providerLinks: [],
    accepted: [1, 2, 3, 4].map((id) => ({
      entryId: entryId(id),
      at: "2026-01-01T00:00:00.000Z",
      by: entryId(1),
    })),
    passkeys: [
      {
        passkeyId: "88888888-8888-4888-8888-888888888888",
        addedOn: "Studio",
        addedBy: "ef".repeat(32),
        addedAt: "2026-01-01T00:00:00.000Z",
        lastUsedAt: ago(3 * 24 * 60 * 60_000),
      },
    ],
    removedHere: [],
    leftBehind: [
      {
        member: "cd".repeat(32),
        computer: false,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        name: "Old phone",
      },
    ],
    entries: [
      entry(1, {
        name: "Ada's laptop",
        platform: "macos",
        role: "desktop",
        current: true,
        computer: {
          hostId: LAPTOP_HOST,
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
          reachable: true,
        },
      }),
      entry(4, {
        name: "Studio",
        platform: "macos",
        role: "desktop",
        computer: {
          hostId: STUDIO_HOST,
          identityFingerprint: FINGERPRINT,
          online: false,
          reachable: true,
        },
      }),
      entry(3, { name: "Ada's phone", platform: "ios" }),
      entry(5, { name: "iPhone or iPad", platform: "ios" }),
    ],
  }),
};

/** Another state of the same signed-in computer, for what being accepted asks of its person. */
const standing = (now: Readonly<Record<string, unknown>>): typeof ANSWERS => ({
  "connect-status": () => ({
    ...(ANSWERS["connect-status"]?.() as Readonly<Record<string, unknown>>),
    asking: [],
    standing: now,
  }),
});
const WAITING = standing({ kind: "waiting", code: "4829 1536" });
const STARTED_OVER = standing({ kind: "replaced", at: ago(65 * 60_000), kept: false });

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
    standing: { kind: "unknown" },
    asking: [],
    reachable: true,
    remoteAccess: "on",
    profile: { kind: "off" },
  }),
  "connect-look": () => ({
    status: "ok",
    passkeys: true,
    about: {
      service: "octant-connect",
      wireVersion: CONNECT_WIRE_VERSION,
      address: "https://octant.example.com",
      email: true,
      provider: { name: "Google" },
    },
  }),
};

const STATES = { in: ANSWERS, waiting: WAITING, "started-over": STARTED_OVER, ended: ENDED };

/** What the window asks on any page: about a new device, or about another list in place of its own. */
export function OctantConnectQuestionScene(props: { readonly state?: keyof typeof STATES }) {
  const [hub] = useState(() => ({
    hubAdministrationRequest: answering(STATES[props.state ?? "in"]),
  }));
  return (
    <div className="toast-stack">
      <ConnectInWindow
        addComputerThroughConnect={undefined}
        hub={hub}
        onOpenSettings={noop}
        stack={undefined}
      />
    </div>
  );
}

const answering = (answers: typeof ANSWERS) => async (operation: string) => ({
  status: 200,
  body: answers[operation]?.(),
});

/** The parts of the desktop's bridge that say this window may sign the computer in. */
const bridge = (answers: typeof ANSWERS): Partial<OctantHostBridge> => ({
  addComputerThroughConnect: connectAdds({ name: "Workshop", identityFingerprint: FINGERPRINT }),
  // A page still waiting for these draws its list with neither a row nor a word.
  getPrivateListenerStatus: async () => listening,
  enablePrivateListener: never,
  restartPrivateListener: never,
  disablePrivateListener: never,
  mintRemotePairingTicket: never,
  listRemotePairingRequests: async () => [],
  approveRemotePairingRequest: never,
  denyRemotePairingRequest: never,
  getRemoteDeviceInventory: async () => [],
  renameRemoteDevice: never,
  revokeRemoteDevice: never,
  revokeAllRemoteDevices: never,
  hubAdministrationRequest: answering(answers),
});

export function OctantConnectScene(props: { readonly state?: keyof typeof STATES }) {
  const [hostBridge] = useState(() => bridge(STATES[props.state ?? "in"]));
  const [stack] = useState(connectStack);
  return (
    <HostFederationStackContext.Provider value={stack}>
      <SettingsView
        hostBridge={hostBridge as OctantHostBridge}
        initialDeepLink={{
          section: "remote-access",
          ...(props.state === "ended" ? { setting: "connect-address" } : {}),
        }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
      />
    </HostFederationStackContext.Provider>
  );
}
