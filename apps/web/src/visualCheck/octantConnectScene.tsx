import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ReplicaStoreSettingsClient } from "@octant/client-runtime/replica-store-settings-client";
import { decodeReplicaStoreSettingsView } from "@octant/contracts/replica-store-settings";
import { settingId } from "../settings/registry";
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

const PAGES = {
  terms: "https://octant.example.com/terms",
  privacy: "https://octant.example.com/privacy",
};

/** New terms that nobody has accepted, on an account that somebody asked to have deleted. */
const LEAVING: typeof ANSWERS = {
  ...ANSWERS,
  "connect-status": () => {
    const status = ANSWERS["connect-status"]?.() as Readonly<Record<string, unknown>>;
    return {
      ...status,
      asking: [],
      signedIn: {
        ...(status["signedIn"] as Readonly<Record<string, unknown>>),
        goesAt: ago(-5 * 24 * 60 * 60_000),
        terms: { ...PAGES, from: "2026-10-01" },
      },
    };
  },
  "connect-command": () => ({
    status: "ok",
    connect: LEAVING["connect-status"]?.(),
    leaving: "now",
  }),
  "connect-library": () => ({ ...LIBRARY, standing: "off", computers: [] }),
};

/** Nobody signed in, where Octant comes with a service of its own. */
const SIGNED_OUT: typeof ANSWERS = {
  "connect-status": () => ({
    standing: { kind: "unknown" },
    asking: [],
    reachable: true,
    remoteAccess: "on",
    profile: { kind: "off" },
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
    terms: { ...PAGES, from: "2026-10-01" },
  }),
};

const LIBRARY = {
  offered: true,
  address: "https://octant.example.com",
  lookedAt: ago(60_000),
  waiting: 0,
  space: { bytes: 214 * 1024 ** 2, mostBytes: 1024 ** 3 },
  code: { kind: "none" },
  computers: [
    {
      member: "ab".repeat(32),
      entryId: entryId(1),
      own: true,
      standing: "in-step",
      sentAt: ago(3 * 60_000),
    },
    { member: "bc".repeat(32), entryId: entryId(4), standing: "in-step", sentAt: ago(9_000_000) },
    { member: "cd".repeat(32), entryId: entryId(2), standing: "none" },
  ],
  earlier: 0,
};
const CODE = "7KQM-42XH-9TBC-RD5W-V8NE-3JZP-60GY";
const MB = 1024 ** 2;
const kept = (id: number, versions: number, megabytes: number, title?: string) => ({
  canvasId: `0000000${id}-0000-4000-8000-000000000000`,
  ...(title === undefined ? {} : { title }),
  versions,
  mark: "m",
  bytes: Math.round(megabytes * MB),
});
/** What takes the room, the largest first, with a title too long for its row. */
const ROOM = {
  artifacts: [
    kept(1, 14, 388.2, "Product film for the autumn launch"),
    kept(2, 1, 214, "Interview with the first customers"),
    kept(3, 32, 141.6, "Brand book"),
    kept(4, 9, 96.4, "What we learned from a year of weekly releases, and what to do otherwise"),
    kept(5, 3, 71, "Launch review"),
    kept(6, 118, 38.5, "Roadmap"),
    kept(7, 2, 12.1),
    { ...kept(8, 5, 4.3), isPurged: true },
    kept(9, 6, 0.9, "Weekly numbers"),
  ],
  ownBytes: 2 * MB,
  goingBytes: 6 * MB,
  shutBytes: 0,
};
const library = (now: Readonly<Record<string, unknown>>): typeof ANSWERS => ({
  ...ANSWERS,
  "connect-library": () => ({ ...LIBRARY, ...now }),
  "connect-library-command": () => ({
    status: "ok",
    library: { ...LIBRARY, ...now },
    count: { versions: 1_204, bytes: 38 * MB },
    code: CODE,
    room: ROOM,
  }),
});
/** Artifacts kept in step through Octant Connect, and a computer where nothing is sent yet. */
const SYNCING = library({ standing: "in-step" });
const NOT_SYNCING = library({
  standing: "off",
  computers: [],
  space: { ...LIBRARY.space, bytes: 0 },
  // It opens on Octant Connect by itself, since something happened there.
  deleted: { at: ago(26 * 60 * 60_000), on: "Studio" },
});

/** Another computer asked this one to sign in, and the sign-in is not finished yet. */
const SIGNING_IN: typeof ANSWERS = {
  ...ANSWERS,
  status: () => ({
    hub: { enabled: false },
    spoke: { membership: "none" },
    provision: {
      hub: { enabled: false, offers: [] },
      direct: { enabled: true, offers: [] },
      targets: [{ memberId: "studio", name: "Studio" }],
      spoke: { offering: false, autoApply: [], proposals: [] },
    },
    signIn: {
      hub: [],
      targets: [],
      spoke: {
        accepting: true,
        direct: true,
        requests: [
          {
            from: "Studio",
            requestId: "99999999-9999-4999-8999-999999999999",
            state: "accepted",
            kind: "codex-subscription",
            guidance: "Open a terminal on this computer and run codex login.",
            expiresAt: ago(-10 * 60_000),
          },
        ],
      },
    },
  }),
  "sign-in-check": () => ({ status: "pending" }),
};

const NEARLY_FULL = {
  ...library({
    standing: "in-step",
    space: { bytes: 975 * MB, mostBytes: 1024 * MB, level: "low" },
  }),
  ...standing({ kind: "in" }),
};

const STATES = {
  in: ANSWERS,
  waiting: WAITING,
  "started-over": STARTED_OVER,
  ended: ENDED,
  "signed-out": SIGNED_OUT,
  leaving: LEAVING,
  syncing: SYNCING,
  "not-syncing": NOT_SYNCING,
  "signing-in": SIGNING_IN,
  "nearly-full": NEARLY_FULL,
};

const SYNC_STATES: ReadonlySet<string> = new Set(["syncing", "not-syncing", "nearly-full"]);
/** Those looked at in the section itself, which stands on another tab than the list. */
const SECTION_STATES: ReadonlySet<string> = new Set(["ended", "signed-out", "leaving"]);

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
        onOpenRoom={noop}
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

const NO_STORE: ReplicaStoreSettingsClient = {
  read: async () =>
    decodeReplicaStoreSettingsView({
      kind: "replica-store-settings-view",
      store: { kind: "none" },
      syncOn: false,
      version: 0,
      hostId: "local",
      mode: THREAD_ROUTE.folder,
      credentialStore: "available",
      replicaMember: false,
    }),
  execute: never,
};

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
  const isSync = props.state !== undefined && SYNC_STATES.has(props.state);
  const isSection = props.state !== undefined && SECTION_STATES.has(props.state);
  return (
    <HostFederationStackContext.Provider value={stack}>
      <SettingsView
        {...(isSync ? { replicaStoreSettingsClient: NO_STORE } : {})}
        hostBridge={hostBridge as OctantHostBridge}
        initialDeepLink={{
          section: "remote-access",
          ...(isSection ? { setting: settingId("connect-address") } : {}),
          ...(props.state === "signing-in" ? { setting: settingId("direct-setup-offers") } : {}),
          ...(isSync ? { setting: settingId("sync-store") } : {}),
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
