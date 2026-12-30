import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeHostId } from "@octant/contracts/host";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { decodeUserProfile } from "@octant/contracts/user-profile";
import { readPairingCode } from "@octant/domain";
import { generate } from "lean-qr";
import type {
  PairedComputersBridge,
  PrivateListenerPublicStatus,
  RemoteAccessAdministrationBridge,
  RemoteDeviceInventoryEntry,
  RemotePendingPairingRequest,
} from "../shell/hostBridge";
import {
  THIS_ENTRY,
  connectAdds,
  connectHub,
  connectStack,
  connectStatus,
  signedInAs,
} from "../connect/connectHub.test-support";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { SettingsLinkedSetting, SettingsLinkedWhole } from "../settings/primitives";
import { ComputersSettingsWith } from "./computersSettings.test-support";
import { HostFederationStackContext } from "./useHostFederationLifecycle";

/** The page opens on its list; how others reach this computer stands on the next tab. */
function openTab(name: "Devices" | "Connections" | "Sync & activity") {
  fireEvent.click(screen.getByRole("tab", { name }));
}

/** The form starts on the certificate this computer makes; a pasted one is a choice. */
async function choosePastedCertificate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox", { name: "Certificate" }));
  await user.click(await screen.findByRole("option", { name: "My own certificate" }));
}

const ticketId = "11111111-1111-4111-8111-111111111111";
const deviceId = "22222222-2222-4222-8222-222222222222";
const off: PrivateListenerPublicStatus = {
  enabled: false,
  state: "disabled",
  hostname: null,
  port: null,
  origin: null,
  exposureClass: null,
  certificateFingerprint: null,
  certificateReady: false,
  certificateSource: null,
  tlsPin: null,
};
const listening: PrivateListenerPublicStatus = {
  enabled: true,
  state: "ready",
  hostname: "mac.tailnet.ts.net",
  port: 13774,
  origin: "https://mac.tailnet.ts.net:13774",
  exposureClass: "tailscale",
  certificateFingerprint: "f".repeat(64),
  certificateReady: true,
  certificateSource: "pasted",
  tlsPin: null,
};
const tlsPin = `sha256-${"Q".repeat(42)}A`;
const selfMade: PrivateListenerPublicStatus = {
  ...listening,
  hostname: "100.101.102.103",
  port: 8443,
  origin: "https://100.101.102.103:8443",
  certificateSource: "self-made",
  tlsPin,
};
const canonicalProof = `${"p".repeat(42)}A`;
const pending: RemotePendingPairingRequest = {
  kind: "pending",
  ticketId,
  hostId: "33333333-3333-4333-8333-333333333333",
  deviceLabel: "Safari on iPad",
  deviceKeyFingerprint: "a".repeat(64),
  origin: "https://mac.tailnet.ts.net:13774",
  sourceClass: "tailscale",
  comparisonCode: "482913",
  claimedAt: "2026-08-01T10:00:00.000Z",
  expiresAt: "2026-08-01T10:05:00.000Z",
};
const device: RemoteDeviceInventoryEntry = {
  hostId: pending.hostId,
  deviceId,
  deviceKeyFingerprint: "b".repeat(64),
  deviceLabel: "Living room laptop",
  origin: pending.origin,
  protocolFloor: 1,
  credentialGeneration: 1,
  createdAt: "2026-08-01T10:00:00.000Z",
  expiresAt: "2026-10-30T10:00:00.000Z",
  lastSeenAt: "2026-08-01T10:00:00.000Z",
  state: "active",
};

function bridge(
  status: PrivateListenerPublicStatus,
  overrides: Partial<RemoteAccessAdministrationBridge> = {},
): RemoteAccessAdministrationBridge & { readonly calls: () => ReadonlyArray<string> } {
  const calls: string[] = [];
  const record =
    <T,>(name: string, value: T) =>
    async () => {
      calls.push(name);
      return value;
    };
  return {
    calls: () => calls,
    getPrivateListenerStatus: record("status", status),
    enablePrivateListener: vi.fn(async () => {
      calls.push("enable");
      return listening;
    }),
    restartPrivateListener: vi.fn(async () => {
      calls.push("restart");
      return listening;
    }),
    disablePrivateListener: record("disable", off),
    mintRemotePairingTicket: vi.fn(async (sourceClass) => {
      calls.push("mint");
      return {
        ticketId,
        ticketProof: "proof-".padEnd(43, "x"),
        expiresAt: Date.parse("2026-08-01T10:05:00.000Z"),
        sourceClass,
      };
    }),
    listRemotePairingRequests: record("pending", [pending]),
    approveRemotePairingRequest: vi.fn(async () => {
      calls.push("approve");
      return { decision: "approved" as const, device };
    }),
    denyRemotePairingRequest: vi.fn(async () => {
      calls.push("deny");
      return { decision: "denied" as const };
    }),
    getRemoteDeviceInventory: record("inventory", [device]),
    renameRemoteDevice: vi.fn(async (_id, deviceLabel) => {
      calls.push("rename");
      return { ...device, deviceLabel };
    }),
    revokeRemoteDevice: vi.fn(async () => {
      calls.push("revoke");
      return { commandId: ticketId, result: "applied" as const, occurredAt: pending.claimedAt };
    }),
    revokeAllRemoteDevices: vi.fn(async () => {
      calls.push("revoke-all");
      return { commandId: ticketId, result: "applied" as const, occurredAt: pending.claimedAt };
    }),
    ...overrides,
  };
}

const PHONE = "44444444-4444-4444-8444-444444444444";
const STUDIO = "55555555-5555-4555-8555-555555555555";
const STUDIO_HOST = "66666666-6666-4666-8666-666666666666";
const NOW = Date.parse("2026-08-01T10:01:00.000Z");
const connectEntry = (entryId: string, name: string, platform: string, extra = {}) => ({
  entryId,
  name,
  platform,
  role: "device",
  current: false,
  signedInAt: "2026-08-01T09:00:00.000Z",
  signedInBy: "email",
  lastUsedAt: "2026-08-01T10:00:00.000Z",
  ...extra,
});

/** This computer signed in to Octant Connect, beside a phone and a computer. */
const signedInHub = () =>
  connectHub({
    status: connectStatus({ signedIn: signedInAs() }),
    account: () => ({
      status: "ok",
      email: "ada@example.com",
      providerLinks: [],
      accepted: [THIS_ENTRY, PHONE, STUDIO].map((entryId) => ({
        entryId,
        at: "2026-08-01T09:00:00.000Z",
        by: THIS_ENTRY,
      })),
      removedHere: [],
      leftBehind: [],
      entries: [
        connectEntry(THIS_ENTRY, "Laptop", "macos", { role: "desktop", current: true }),
        connectEntry(PHONE, "Ada's phone", "ios"),
        connectEntry(STUDIO, "Studio Mac", "macos", {
          role: "computer",
          computer: {
            hostId: STUDIO_HOST,
            identityFingerprint: "ab".repeat(32),
            online: true,
            reachable: true,
          },
        }),
      ],
    }),
  }).hub;

const pairedStudio = (): PairedComputersBridge => ({
  pairWithPairingCode: vi.fn(),
  listPairedComputers: async () => [
    { origin: "https://100.64.0.2:8443", displayName: "Studio Mac" },
  ],
  forgetPairedComputer: vi.fn(),
  settlePairedComputer: vi.fn(),
  requestPairedComputer: vi.fn(),
});

const buildServer = {
  serverId: "77777777-7777-4777-8777-777777777777",
  alias: "build-box",
  user: "deploy",
  profile: "operate",
  deployCommands: [],
};

/** One of each: a paired device, a paired computer that is on Connect too, a phone there, and a server. */
async function pageWithOneOfEach(administration = bridge(listening)) {
  const stack = connectStack();
  await stack.registry.upsertRemote({
    hostId: decodeHostId(STUDIO_HOST),
    kind: "remote",
    displayName: "Studio Mac",
    origin: "https://100.64.0.2:8443",
    enabled: true,
    credential: {
      keyId: "key-1",
      credentialGeneration: 1,
      hostKeyFingerprint: "a".repeat(64),
      deviceId,
    },
  });
  await stack.lifecycle.sync();
  return (
    <HostFederationStackContext.Provider value={stack}>
      <ComputersSettingsWith
        administration={administration}
        hub={signedInHub()}
        now={() => NOW}
        pairedComputers={pairedStudio()}
        servers={{
          projectNames: new Map(),
          projects: undefined,
          servers: {
            read: async () => ({ servers: [buildServer], sshAgent: "available" }) as never,
            command: vi.fn(),
            memberInstall: vi.fn(async () => ({
              kind: "member-computers" as const,
              members: [],
            })),
          },
        }}
      />
    </HostFederationStackContext.Provider>
  );
}

describe("Settings › Computers & devices", () => {
  it("names nothing under a display mask, and calls each the same in its row, its buttons and its questions", async () => {
    const user = userEvent.setup();
    const administration = bridge(listening);
    render(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        {await pageWithOneOfEach(administration)}
      </SettingsDisplayMaskContext>,
    );
    const list = await screen.findByRole("region", { name: "Your computers and devices" });
    const row = async (name: string) =>
      within(await within(list).findByRole("group", { name: `${name} setting` }));

    const studio = await row("Paired computer 1");
    expect(await studio.findByRole("button", { name: "Sign out Paired computer 1" })).toBeVisible();
    await row("Connect device 1");
    const phone = await row("Connect device 2");
    await user.click(phone.getByRole("button", { name: "Sign out Connect device 2" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Sign out Connect device 2?" })).getByRole(
        "button",
        { name: "Cancel" },
      ),
    );
    // The computer that accepted it is called what its own row says.
    expect(phone.getByText(/^Accepted on Connect device 1, /)).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "Approve Pairing request 1" }));
    expect(await screen.findByText("Approved Pairing request 1.")).toBeVisible();
    expect(administration.approveRemotePairingRequest).toHaveBeenCalledWith(ticketId, "full");

    const laptop = await row("Paired device 1");
    await user.click(laptop.getByRole("button", { name: "Revoke Paired device 1" }));
    const revoke = await screen.findByRole("dialog", { name: "Revoke Paired device 1?" });
    const seen = [
      document.body.textContent,
      ...[...document.querySelectorAll("[aria-label]")].map((each) =>
        each.getAttribute("aria-label"),
      ),
      ...[...document.querySelectorAll("input")].map(({ value }) => value),
    ].join("\n");
    expect(seen).not.toMatch(
      /Living room laptop|Safari on iPad|Studio Mac|Ada|Laptop|build-box|ada@example|tailnet\.ts\.net|100\.64\./,
    );
    await user.click(within(revoke).getByRole("button", { name: "Revoke device" }));
    expect(administration.revokeRemoteDevice).toHaveBeenCalledWith(deviceId);
  });

  it("lists everything once, first on the page, and says whether each is paired, only listed or a server", async () => {
    render(await pageWithOneOfEach());
    const list = await screen.findByRole("region", { name: "Your computers and devices" });
    const row = async (name: string) =>
      await within(list).findByRole("group", { name: `${name} setting` });

    expect(within(await row("Living room laptop")).getByText(/^Paired · /)).toBeVisible();
    // Paired with this app and on Connect too: one row, which says it is paired.
    expect(within(await row("Studio Mac")).getByText(/^Paired · /)).toBeVisible();
    expect(within(list).getAllByRole("group", { name: "Studio Mac setting" })).toHaveLength(1);
    expect(
      within(await row("Studio Mac")).getByText(/^Accepted on Laptop, .*\.$/),
    ).toBeInTheDocument();
    // Signed in to the same account and nothing more, which is no pairing.
    expect(
      within(await row("Ada's phone")).getByText(/^Listed on Octant Connect · /),
    ).toBeVisible();
    expect(within(await row("build-box")).getByText(/^Server · /)).toBeVisible();
    expect(
      screen.getByText(/Listed on Octant Connect means only that it is signed in/),
    ).toBeVisible();

    const shown = () =>
      screen
        .getAllByRole("region")
        .map((region) => region.getAttribute("aria-labelledby"))
        .map((id) => (id === null ? undefined : document.getElementById(id)?.textContent))
        .filter((title) => title !== undefined);
    expect(shown()[0]).toBe("Your computers and devices");
    expect(shown()).not.toContain("Remote access");
    openTab("Connections");
    const ways = shown();
    expect(ways[0]).toBe("Remote access");
    expect(ways.indexOf("Octant Connect")).toBeGreaterThan(0);
    expect(ways.indexOf("Octant Connect")).toBeLessThan(ways.indexOf("Public entrance"));
  });

  it("says in the one row that another computer answers for the paired one, and offers to replace it", async () => {
    const stack = connectStack();
    const origin = "https://100.64.0.2:8443";
    // Not the key Connect names for it.
    const hostKeyFingerprint = "cd".repeat(32);
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
    const keyId = await stack.deviceKeyStore.set(pair as CryptoKeyPair, {
      origin,
      hostId: decodeStableHostId(STUDIO_HOST),
      deviceId,
    });
    const held = {
      credentialGeneration: 1,
      hostKeyFingerprint,
      deviceId,
      listenerTrust: { current: { kind: "pinned" as const, pin: "sha256-pinned" } },
    };
    await stack.deviceKeyStore.updateMetadata(keyId, held);
    await stack.registry.upsertRemote({
      hostId: decodeHostId(STUDIO_HOST),
      kind: "remote",
      displayName: "Studio Mac",
      origin,
      enabled: true,
      credential: { keyId, ...held },
    });
    await stack.lifecycle.sync();
    const addComputerThroughConnect = vi.fn(
      connectAdds({ name: "Studio Mac", identityFingerprint: "ab".repeat(32) }),
    );
    render(
      <HostFederationStackContext.Provider value={stack}>
        <ComputersSettingsWith
          administration={bridge(listening)}
          connectOptions={{ addComputerThroughConnect }}
          hub={signedInHub()}
          now={() => NOW}
          pairedComputers={pairedStudio()}
        />
      </HostFederationStackContext.Provider>,
    );
    const replace = await screen.findByRole("button", { name: "Replace Studio Mac" });
    const rows = screen.getAllByRole("group", { name: "Studio Mac setting" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContainElement(replace);
    expect(
      within(rows[0]!).getByText(/^Paired · .*Not the computer you paired with/),
    ).toBeVisible();
    await userEvent.click(replace);
    expect(await screen.findByRole("dialog", { name: "Replace Studio Mac?" })).toHaveTextContent(
      "Replace it only if you reinstalled Octant there.",
    );
    expect(addComputerThroughConnect).not.toHaveBeenCalled();
  });

  it("shows the set-up guide until something is paired, and again to a link that asks for it", async () => {
    const guide = <p>What do you want to do remotely?</p>;
    const none = bridge(listening, { getRemoteDeviceInventory: async () => [] });
    const { unmount } = render(<ComputersSettingsWith administration={none} guide={guide} />);
    expect(await screen.findByText("What do you want to do remotely?")).toBeVisible();
    expect(screen.getByText("Nothing is paired with this computer yet.")).toBeVisible();
    unmount();

    const { unmount: leave } = render(
      <ComputersSettingsWith administration={bridge(listening)} guide={guide} />,
    );
    await screen.findByRole("group", { name: "Living room laptop setting" });
    expect(screen.queryByText("What do you want to do remotely?")).toBeNull();
    leave();

    render(
      <ComputersSettingsWith
        administration={bridge(listening)}
        focusedSetting="tailscale-setup"
        guide={guide}
      />,
    );
    await screen.findByRole("group", { name: "Living room laptop setting" });
    expect(screen.getByText("What do you want to do remotely?")).toBeVisible();
  });

  it("does not call the list empty while the listener that would answer is off", async () => {
    // With no listener the host has no gateway to answer, as it refuses here.
    const host = bridge(
      { ...off, hostname: "mac.tailnet.ts.net", port: 13774 },
      {
        getRemoteDeviceInventory: async () => {
          throw new Error("Octant local device controls are unavailable.");
        },
      },
    );
    render(<ComputersSettingsWith administration={host} />);
    expect(
      await screen.findByText("Devices paired earlier show here once remote access is on."),
    ).toBeVisible();
    expect(screen.queryByText("Nothing is paired with this computer yet.")).toBeNull();
  });

  it("takes me from Connections to the pairing field without submitting a code", async () => {
    const user = userEvent.setup();
    const pairWithPairingCode = vi.fn();
    render(
      <ComputersSettingsWith
        administration={bridge(off)}
        pairedComputers={{
          pairWithPairingCode,
          listPairedComputers: async () => [],
          forgetPairedComputer: vi.fn(),
          settlePairedComputer: vi.fn(),
          requestPairedComputer: vi.fn(),
        }}
      />,
    );
    openTab("Connections");
    await user.click(await screen.findByRole("button", { name: "Add computer" }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Pairing code" })).toHaveFocus(),
    );
    expect(pairWithPairingCode).not.toHaveBeenCalled();
  });

  it("looks once for my computers on Tailscale each time I press Add computer, and never before", async () => {
    const user = userEvent.setup();
    const discoverComputers = vi.fn(async () => ({
      status: "searched" as const,
      computers: [{ origin: "https://100.64.0.2:8443", displayName: "Studio Mac" }],
      asked: 1,
      alreadyPaired: 0,
      leftOut: 0,
    }));
    render(
      <ComputersSettingsWith
        administration={bridge(off)}
        pairedComputers={{
          pairWithPairingCode: vi.fn(),
          listPairedComputers: async () => [],
          forgetPairedComputer: vi.fn(),
          settlePairedComputer: vi.fn(),
          requestPairedComputer: vi.fn(),
          discoverComputers,
        }}
      />,
    );
    openTab("Connections");
    const add = await screen.findByRole("button", { name: "Add computer" });
    expect(discoverComputers).not.toHaveBeenCalled();

    await user.click(add);
    expect(await screen.findByRole("button", { name: "Pair with Studio Mac…" })).toBeEnabled();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Pairing code" })).toHaveFocus(),
    );
    expect(discoverComputers).toHaveBeenCalledOnce();
    openTab("Connections");
    await user.click(add);
    await waitFor(() => expect(discoverComputers).toHaveBeenCalledTimes(2));
  });

  it("focuses the real listener form when the setup journey continues here", async () => {
    render(<ComputersSettingsWith administration={bridge(off)} focusedSetting="remote-listener" />);

    await waitFor(() => expect(screen.getByLabelText("Hostname")).toHaveFocus());
  });

  it("lands a link to pairing on the code of a listener that serves its own certificate", async () => {
    render(
      <ComputersSettingsWith administration={bridge(selfMade)} focusedSetting="remote-pairing" />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Create pairing code" })).toHaveFocus(),
    );
  });

  it.each([
    { link: "remote-listener", whole: undefined, row: "remote-listener" },
    { link: "remote-pairing", whole: undefined, row: "remote-listener" },
    { link: "connect-address", whole: undefined, row: "connect-address" },
    { link: "connect-devices", whole: "connect-address", row: "connect-address" },
  ])("lands a paired browser's link to $link where the page says who can set it", async (each) => {
    const { container } = render(
      <SettingsLinkedSetting.Provider value={each.link}>
        <SettingsLinkedWhole.Provider value={each.whole}>
          <ComputersSettingsWith focusedSetting={each.link} />
        </SettingsLinkedWhole.Provider>
      </SettingsLinkedSetting.Provider>,
    );
    await waitFor(() =>
      expect(container.querySelector(`[data-setting-id="${each.row}"]`)).toHaveFocus(),
    );
  });

  it("leads a paired browser to another computer's pairing page, and no other window", () => {
    const { unmount } = render(<ComputersSettingsWith />);
    expect(screen.getByRole("textbox", { name: "Computer address" })).toBeVisible();
    unmount();
    render(<ComputersSettingsWith administration={bridge(off)} />);
    expect(screen.queryByRole("textbox", { name: "Computer address" })).toBeNull();
  });

  it("states the listener prerequisite instead of a device-control failure while the listener is off", async () => {
    // The host has no remote gateway to answer a device inventory until the
    // listener exists, so its refusal here is the prerequisite the page
    // already states, not a failure to report.
    const host = bridge(off, {
      getRemoteDeviceInventory: vi.fn(async () => {
        throw new Error("Octant could not apply the local device controls.");
      }),
    });
    render(<ComputersSettingsWith administration={host} />);

    expect(
      await screen.findByText(/Turn on remote access before pairing a device/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/could not apply the local device controls/i),
    ).not.toBeInTheDocument();
  });

  it("still reports a device-control failure while the listener is on", async () => {
    const host = bridge(listening, {
      getRemoteDeviceInventory: vi.fn(async () => {
        throw new Error("Octant could not apply the local device controls.");
      }),
    });
    render(<ComputersSettingsWith administration={host} />);

    expect(
      await screen.findByText(/could not apply the local device controls/i),
    ).toBeInTheDocument();
  });

  it("offers the pause switch once the listener it reads through has started", async () => {
    const user = userEvent.setup();
    let listenerOn = false;
    const host = bridge(off, {
      // With no listener the host has no gateway to answer, as it refuses here.
      getRemoteDeviceInventory: async () => {
        if (!listenerOn) throw new Error("Octant local device controls are unavailable.");
        return [device];
      },
      enablePrivateListener: vi.fn(async () => {
        listenerOn = true;
        return listening;
      }),
      getRemoteAccessPaused: vi.fn(async () => false),
      setRemoteAccessPaused: vi.fn(async (paused: boolean) => paused),
    });
    render(<ComputersSettingsWith administration={host} />);
    openTab("Connections");

    expect(await screen.findByText(/^Remote access is off\./)).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Pause remote access" })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Hostname"), "192.168.1.20");
    await choosePastedCertificate(user);
    await user.type(screen.getByLabelText("Certificate (PEM)"), "-----BEGIN CERTIFICATE-----");
    await user.type(screen.getByLabelText("Private key (PEM)"), "-----BEGIN PRIVATE KEY-----");
    await user.click(screen.getByRole("button", { name: "Turn on…" }));
    await user.click(screen.getByRole("button", { name: "Turn on" }));

    expect(await screen.findByRole("switch", { name: "Pause remote access" })).not.toBeChecked();
  });

  it("enables a listener with the certificate this computer makes, sending no key material", async () => {
    const user = userEvent.setup();
    const host = bridge(off);
    render(<ComputersSettingsWith administration={host} />);
    openTab("Connections");

    expect(await screen.findByText(/^Remote access is off\./)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Certificate" })).toHaveTextContent(
      "Made by Octant",
    );
    expect(screen.queryByLabelText("Certificate (PEM)")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Hostname"), "100.101.102.103");
    await user.click(screen.getByRole("button", { name: "Turn on…" }));
    const confirm = screen.getByRole("dialog", { name: "Turn on remote access?" });
    expect(confirm).toHaveTextContent("Made by Octant; apps pair with a pairing code.");
    await user.click(within(confirm).getByRole("button", { name: "Turn on" }));

    await waitFor(() =>
      expect(host.enablePrivateListener).toHaveBeenCalledWith({
        hostname: "100.101.102.103",
        port: 13774,
        origin: "https://100.101.102.103:13774",
        localConfirmation: true,
      }),
    );
  });

  it("keeps asking for a pasted certificate when moving a listener that serves one", async () => {
    const host = bridge(listening);
    render(<ComputersSettingsWith administration={host} />);
    openTab("Connections");

    expect(await screen.findByText("Listening")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Certificate" })).toHaveTextContent(
      "My own certificate",
    );
    expect(screen.getByLabelText("Certificate (PEM)")).toBeInTheDocument();
  });

  it("asks for confirmation naming address, origin, and reach before enabling, and cancel changes nothing", async () => {
    const user = userEvent.setup();
    const host = bridge(off);
    render(<ComputersSettingsWith administration={host} />);
    openTab("Connections");

    expect(await screen.findByText(/^Remote access is off\./)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Hostname"), "192.168.1.20");
    await choosePastedCertificate(user);
    await user.type(screen.getByLabelText("Certificate (PEM)"), "-----BEGIN CERTIFICATE-----");
    await user.type(screen.getByLabelText("Private key (PEM)"), "-----BEGIN PRIVATE KEY-----");
    const opener = screen.getByRole("button", { name: "Turn on…" });
    await user.click(opener);
    const confirm = screen.getByRole("dialog", { name: "Turn on remote access?" });
    expect(within(confirm).getByText("192.168.1.20:13774")).toBeInTheDocument();
    expect(within(confirm).getByText("https://192.168.1.20:13774")).toBeInTheDocument();
    expect(within(confirm).getByText("Private LAN")).toBeInTheDocument();
    expect(confirm.textContent).not.toContain("PRIVATE KEY");
    await waitFor(() =>
      expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus(),
    );
    expect(host.enablePrivateListener).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(host.enablePrivateListener).not.toHaveBeenCalled();

    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(host.enablePrivateListener).not.toHaveBeenCalled();

    await user.click(opener);
    await user.click(screen.getByTestId("octant-dialog-backdrop"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
    expect(host.enablePrivateListener).not.toHaveBeenCalled();

    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(host.enablePrivateListener).toHaveBeenCalledTimes(1));
    expect(host.enablePrivateListener).toHaveBeenCalledWith({
      hostname: "192.168.1.20",
      port: 13774,
      origin: "https://192.168.1.20:13774",
      certificatePem: "-----BEGIN CERTIFICATE-----",
      privateKeyPem: "-----BEGIN PRIVATE KEY-----",
      localConfirmation: true,
    });
    expect(await screen.findByText("Listening")).toBeInTheDocument();
    expect(screen.getByLabelText("Private key (PEM)")).toHaveValue("");
  });

  it.each([
    ["192.168.1.20", "https://192.168.1.20:13774"],
    ["fd7a:115c:a1e0::7033:4105", "https://[fd7a:115c:a1e0::7033:4105]:13774"],
    ["mac.tailnet.ts.net", "https://mac.tailnet.ts.net:13774"],
  ])("builds the listener origin for %s as a valid URL authority", async (hostname, origin) => {
    const user = userEvent.setup();
    const host = bridge(off);
    render(<ComputersSettingsWith administration={host} />);
    openTab("Connections");

    expect(await screen.findByText(/^Remote access is off\./)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Hostname"), hostname);
    await choosePastedCertificate(user);
    await user.type(screen.getByLabelText("Certificate (PEM)"), "certificate");
    await user.type(screen.getByLabelText("Private key (PEM)"), "private-key");
    await user.click(screen.getByRole("button", { name: "Turn on…" }));
    await user.click(screen.getByRole("button", { name: "Turn on" }));

    await waitFor(() =>
      expect(host.enablePrivateListener).toHaveBeenCalledWith(
        expect.objectContaining({ hostname, origin }),
      ),
    );
  });

  it("lists every address the host serves and any a pasted certificate leaves out", async () => {
    const host = bridge({
      ...listening,
      hostname: "100.101.102.103",
      origin: "https://100.101.102.103:13774",
      addresses: [
        {
          address: "100.101.102.103",
          origin: "https://100.101.102.103:13774",
          addressClass: "tailscale",
          primary: true,
          serving: "served",
        },
        {
          address: "192.168.1.20",
          origin: "https://192.168.1.20:13774",
          addressClass: "lan-private",
          primary: false,
          serving: "served",
        },
        {
          address: "10.0.0.4",
          origin: "https://10.0.0.4:13774",
          addressClass: "lan-private",
          primary: false,
          serving: "not-named",
        },
      ],
    });
    render(<ComputersSettingsWith administration={host} />);
    expect(
      await screen.findByText(
        "192.168.1.20 (served), 10.0.0.4 (not served: the certificate does not name it)",
      ),
    ).toBeInTheDocument();
  });

  it("lists the addresses found now, and those found later, in the confirmation to enable", async () => {
    const user = userEvent.setup();
    const host = bridge({
      ...off,
      addresses: [
        {
          address: "100.101.102.103",
          origin: null,
          addressClass: "tailscale",
          primary: false,
          serving: "not-served",
        },
        {
          address: "192.168.1.20",
          origin: null,
          addressClass: "lan-private",
          primary: false,
          serving: "not-served",
        },
      ],
    });
    render(<ComputersSettingsWith administration={host} />);
    openTab("Connections");
    expect(await screen.findByText(/^Remote access is off\./)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Hostname"), "192.168.1.20");
    await user.click(screen.getByRole("button", { name: "Turn on…" }));
    const confirm = screen.getByRole("dialog", { name: "Turn on remote access?" });
    expect(
      within(confirm).getByText("100.101.102.103, any private address found later"),
    ).toBeInTheDocument();
  });

  it("confirms a listener move with the same host confirmation payload", async () => {
    const user = userEvent.setup();
    const host = bridge(listening);
    render(<ComputersSettingsWith administration={host} />);
    openTab("Connections");

    expect(await screen.findByText("Listening")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Hostname"), "mac.tailnet.ts.net");
    await choosePastedCertificate(user);
    await user.type(screen.getByLabelText("Certificate (PEM)"), "certificate");
    await user.type(screen.getByLabelText("Private key (PEM)"), "private-key");
    await user.click(screen.getByRole("button", { name: "Change address…" }));

    const confirm = screen.getByRole("dialog", { name: "Change the remote access address?" });
    expect(within(confirm).getByText("Tailscale")).toBeInTheDocument();
    expect(confirm.textContent).not.toContain("private-key");
    await waitFor(() =>
      expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus(),
    );

    await user.click(within(confirm).getByRole("button", { name: "Change address" }));
    await waitFor(() =>
      expect(host.restartPrivateListener).toHaveBeenCalledWith({
        hostname: "mac.tailnet.ts.net",
        port: 13774,
        origin: "https://mac.tailnet.ts.net:13774",
        certificatePem: "certificate",
        privateKeyPem: "private-key",
        localConfirmation: true,
      }),
    );
    expect(host.enablePrivateListener).not.toHaveBeenCalled();
  });

  it("keeps a listener confirmation open while its host command is pending", async () => {
    const user = userEvent.setup();
    const { promise, resolve } = Promise.withResolvers<PrivateListenerPublicStatus>();
    const host = bridge(off, { enablePrivateListener: vi.fn(() => promise) });
    render(<ComputersSettingsWith administration={host} />);
    openTab("Connections");

    expect(await screen.findByText(/^Remote access is off\./)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Hostname"), "192.168.1.20");
    await choosePastedCertificate(user);
    await user.type(screen.getByLabelText("Certificate (PEM)"), "certificate");
    await user.type(screen.getByLabelText("Private key (PEM)"), "private-key");
    await user.click(screen.getByRole("button", { name: "Turn on…" }));
    await user.click(screen.getByRole("button", { name: "Turn on" }));

    const confirm = screen.getByRole("dialog", { name: "Turn on remote access?" });
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(within(confirm).getByRole("button", { name: "Turn on" })).toBeDisabled();
    await user.keyboard("{Escape}");
    await user.click(screen.getByTestId("octant-dialog-backdrop"));
    expect(screen.getByRole("dialog", { name: "Turn on remote access?" })).toBeInTheDocument();
    expect(host.enablePrivateListener).toHaveBeenCalledTimes(1);

    resolve(listening);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("disables the listener only after saying what it costs the paired devices", async () => {
    const user = userEvent.setup();
    const phone = { ...device, deviceId: ticketId, deviceLabel: "Phone" };
    const host = bridge(listening, { getRemoteDeviceInventory: async () => [device, phone] });
    render(<ComputersSettingsWith administration={host} />);

    await screen.findByText("Phone");
    openTab("Connections");
    const disable = screen.getByRole("button", { name: "Turn off…" });
    expect(disable).toHaveAttribute("data-variant", "destructive");
    await user.click(disable);
    const confirm = screen.getByRole("dialog", { name: "Turn off remote access?" });
    expect(confirm).toHaveTextContent(
      "2 paired devices stay paired but cannot reach this computer until you turn remote access on again. Work on this computer goes on.",
    );
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(disable).toHaveFocus());
    expect(host.calls()).not.toContain("disable");

    await user.click(disable);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn off" }));
    expect(await screen.findByText(/^Remote access is off\./)).toBeInTheDocument();
    expect(host.calls().filter((call) => call === "disable")).toHaveLength(1);
  });

  it("names no number of devices when they could not be read", async () => {
    const user = userEvent.setup();
    const host = bridge(listening, {
      getRemoteDeviceInventory: async () => {
        throw new Error("Paired devices could not be read.");
      },
    });
    render(<ComputersSettingsWith administration={host} />);
    openTab("Connections");

    await user.click(await screen.findByRole("button", { name: "Turn off…" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Paired devices stay paired but cannot reach this computer until you turn remote access on again.",
    );
  });

  it("keeps paired devices after dismissal and revokes all only on explicit confirmation", async () => {
    const user = userEvent.setup();
    const host = bridge(listening);
    render(<ComputersSettingsWith administration={host} />);

    const opener = await screen.findByRole("button", { name: "Revoke all…" });
    await user.click(opener);
    const confirm = screen.getByRole("dialog", { name: "Revoke every paired device?" });
    await waitFor(() =>
      expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus(),
    );
    expect(host.revokeAllRemoteDevices).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("octant-dialog-backdrop"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(opener).toHaveFocus();
    await user.click(opener);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(host.revokeAllRemoteDevices).not.toHaveBeenCalled();

    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Revoke all devices" }));
    await waitFor(() => expect(host.revokeAllRemoteDevices).toHaveBeenCalledTimes(1));
  });

  it("approves a new device at the level picked, changes a device's level, and pauses remote access", async () => {
    const user = userEvent.setup();
    const host = bridge(listening, {
      getRemoteDeviceInventory: async () => [{ ...device, accessLevel: "full" as const }],
      setRemoteDeviceAccessLevel: vi.fn(async () => undefined),
      getRemoteAccessPaused: vi.fn(async () => false),
      setRemoteAccessPaused: vi.fn(async (paused: boolean) => paused),
    });
    render(<ComputersSettingsWith administration={host} />);

    const requests = await screen.findByRole("list", { name: "Pairing requests" });
    const picker = within(requests).getByRole("combobox", {
      name: "Access for Safari on iPad",
    });
    expect(picker).toHaveTextContent("Full");
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "Read only" }));
    await user.click(within(requests).getByRole("button", { name: "Approve Safari on iPad" }));
    await waitFor(() =>
      expect(host.approveRemotePairingRequest).toHaveBeenCalledWith(ticketId, "read-only"),
    );

    const devices = screen.getByRole("group", { name: "Living room laptop setting" });
    const level = within(devices).getByRole("combobox", { name: "Access for Living room laptop" });
    await user.click(level);
    await user.click(await screen.findByRole("option", { name: "Approve and steer" }));
    await waitFor(() =>
      expect(host.setRemoteDeviceAccessLevel).toHaveBeenCalledWith(deviceId, "approve-and-steer"),
    );

    openTab("Connections");
    const pause = screen.getByRole("switch", { name: "Pause remote access" });
    expect(pause).not.toBeChecked();
    await user.click(pause);
    await waitFor(() => expect(host.setRemoteAccessPaused).toHaveBeenCalledWith(true));
    const resume = await screen.findByRole("button", { name: "Resume remote access" });
    expect(pause).toBeChecked();
    expect(screen.getByText("Remote access is paused")).toBeVisible();
    // It is said on every tab, over whatever the tab holds.
    openTab("Devices");
    expect(screen.getByText("Remote access is paused")).toBeVisible();
    expect(
      resume.compareDocumentPosition(screen.getByText("Pair a device")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await user.click(resume);
    expect(host.setRemoteAccessPaused).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(pause).not.toBeChecked());
    expect(screen.queryByRole("button", { name: "Resume remote access" })).toBeNull();
  });

  it("lets the person choose how long a paired device stays paired, saying Never leaves only Revoke", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(
      <ComputersSettingsWith
        administration={bridge(listening)}
        onSettingsChange={onSettingsChange}
        settings={{
          pairedDeviceLifetime: "30-days",
          userProfile: decodeUserProfile({ accent: "indigo", avatar: { kind: "initials" } }),
        }}
      />,
    );
    const select = await screen.findByRole("combobox", { name: "Keep devices paired for" });
    expect(select).toHaveTextContent("30 days");
    expect(screen.getByText(/only Revoke ends a pairing/)).toBeInTheDocument();
    await user.click(select);
    for (const label of ["7 days", "90 days", "1 year"]) {
      expect(await screen.findByRole("option", { name: label })).toBeInTheDocument();
    }
    await user.click(await screen.findByRole("option", { name: "Never expires" }));
    expect(onSettingsChange).toHaveBeenCalledWith({ pairedDeviceLifetime: "never" });
  });

  it("refuses a loopback or public address before it reaches the host", async () => {
    const user = userEvent.setup();
    render(<ComputersSettingsWith administration={bridge(off)} />);
    openTab("Connections");

    await screen.findByText(/^Remote access is off\./);
    const hostname = screen.getByLabelText("Hostname");
    await user.type(hostname, "127.0.0.1");
    // Still typing: nothing is said yet.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(hostname).not.toHaveAttribute("aria-invalid");
    await choosePastedCertificate(user);
    // Left: the reason stands under the field it is about.
    expect(hostname).toHaveAttribute("aria-invalid", "true");
    expect(hostname).toHaveAccessibleDescription(/loopback address/i);
    await user.type(screen.getByLabelText("Certificate (PEM)"), "c");
    await user.type(screen.getByLabelText("Private key (PEM)"), "k");
    expect(screen.getByRole("alert")).toHaveTextContent(/loopback address/i);
    expect(screen.getByRole("button", { name: "Turn on…" })).toBeDisabled();

    await user.clear(screen.getByLabelText("Hostname"));
    await user.type(screen.getByLabelText("Hostname"), "example.com");
    expect(screen.getByRole("alert")).toHaveTextContent(/public addresses/i);
    expect(screen.getByRole("button", { name: "Turn on…" })).toBeDisabled();

    await user.clear(screen.getByLabelText("Hostname"));
    await user.type(screen.getByLabelText("Hostname"), "192.168.1.20");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Hostname")).not.toHaveAttribute("aria-invalid");
  });

  it("mints a pairing link on the listening origin, approves a claim, and revokes a device", async () => {
    const user = userEvent.setup();
    const host = bridge(listening);
    render(
      <ComputersSettingsWith
        administration={host}
        now={() => Date.parse("2026-08-01T10:01:00.000Z")}
      />,
    );

    expect(await screen.findByText("Listening")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create pairing link" }));
    const link = await screen.findByLabelText("Pairing link");
    expect(link).toHaveTextContent(
      `https://mac.tailnet.ts.net:13774/#ticketId=${ticketId}&ticketProof=proof-`,
    );
    expect(host.mintRemotePairingTicket).toHaveBeenCalledWith("lan-private");

    const requests = screen.getByRole("list", { name: "Pairing requests" });
    expect(within(requests).getByText("482 913")).toBeVisible();
    expect(within(requests).getByText(pending.origin, { exact: false })).toBeVisible();
    const fingerprint = within(requests).getByText(pending.deviceKeyFingerprint);
    expect(fingerprint).not.toBeVisible();
    await user.click(within(requests).getByText("Device key fingerprint"));
    expect(fingerprint).toBeVisible();
    await user.click(within(requests).getByRole("button", { name: "Approve Safari on iPad" }));
    await waitFor(() =>
      expect(host.approveRemotePairingRequest).toHaveBeenCalledWith(ticketId, "full"),
    );
    expect(await screen.findByText("Approved Safari on iPad.")).toBeInTheDocument();

    const devices = screen.getByRole("group", { name: "Living room laptop setting" });
    const revoke = within(devices).getByRole("button", { name: "Revoke Living room laptop" });
    expect(revoke).toHaveTextContent("Revoke…");
    await user.click(revoke);
    const revokeDialog = await screen.findByRole("dialog", { name: "Revoke Living room laptop?" });
    await user.click(within(revokeDialog).getByRole("button", { name: "Revoke device" }));
    await waitFor(() => expect(host.revokeRemoteDevice).toHaveBeenCalledWith(deviceId));
    expect(host.calls().filter((call) => call === "inventory").length).toBeGreaterThanOrEqual(3);
  });

  it("offers no browser pairing link for a listener serving its own certificate", async () => {
    const host = bridge(selfMade);
    render(<ComputersSettingsWith administration={host} />);
    expect(await screen.findByText("Listening")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create pairing link" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Pairing link")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Pairing network" })).not.toBeInTheDocument();
    expect(
      screen.getByText(/A browser can't check this computer's own certificate/),
    ).toBeInTheDocument();
    expect(host.mintRemotePairingTicket).not.toHaveBeenCalled();
  });

  it("shows a pairing code and a QR of exactly that code for a listener serving its own certificate", async () => {
    const user = userEvent.setup();
    const host = bridge(selfMade, {
      mintRemotePairingTicket: vi.fn(async (sourceClass) => ({
        ticketId,
        ticketProof: canonicalProof,
        expiresAt: Date.parse("2026-08-01T10:05:00.000Z"),
        sourceClass,
      })),
    });
    render(
      <ComputersSettingsWith
        administration={host}
        now={() => Date.parse("2026-08-01T10:01:00.000Z")}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Create pairing code" }));
    const code = (await screen.findByLabelText("Pairing code")).textContent ?? "";
    // The device claims over the listener itself, so the ticket names its network.
    expect(host.mintRemotePairingTicket).toHaveBeenCalledWith("tailscale");
    expect(readPairingCode(code)).toEqual({
      status: "read",
      contents: {
        origin: "https://100.101.102.103:8443",
        ticketId,
        ticketProof: canonicalProof,
        pin: tlsPin,
      },
    });

    const qr = screen.getByRole("img", { name: "Pairing code QR" });
    const symbol = generate(code);
    const dark: string[] = [];
    for (let y = 0; y < symbol.size; y += 1) {
      for (let x = 0; x < symbol.size; x += 1) {
        if (symbol.get(x, y)) dark.push(`${x + 4},${y + 4}`);
      }
    }
    const drawn = [
      ...(qr.querySelector("path")?.getAttribute("d") ?? "").matchAll(/M(\d+) (\d+)h1v1h-1z/g),
    ].map(([, x, y]) => `${x},${y}`);
    expect(drawn).toEqual(dark);
    expect(qr.getAttribute("viewBox")).toBe(`0 0 ${symbol.size + 8} ${symbol.size + 8}`);
    expect(screen.queryByLabelText("Pairing link")).not.toBeInTheDocument();
    expect(screen.getByText(/scan the QR code with the phone app/)).toBeInTheDocument();
    expect(screen.queryByText(/can't read pairing codes/)).not.toBeInTheDocument();
  });

  it("drops a pairing code from the page when its ticket expires", async () => {
    const user = userEvent.setup();
    const host = bridge(selfMade, {
      mintRemotePairingTicket: vi.fn(async (sourceClass) => ({
        ticketId,
        ticketProof: canonicalProof,
        expiresAt: Date.now() + 200,
        sourceClass,
      })),
    });
    render(<ComputersSettingsWith administration={host} />);
    await user.click(await screen.findByRole("button", { name: "Create pairing code" }));
    expect(await screen.findByLabelText("Pairing code")).toBeInTheDocument();

    expect(
      await screen.findByText("That pairing code expired. Create a new one."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Pairing code")).not.toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Pairing code QR" })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(canonicalProof);
  });

  it("shows a phone's request that arrives after the code is up within one refresh, without leaving the page", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      let requests: ReadonlyArray<RemotePendingPairingRequest> = [];
      const host = bridge(selfMade, {
        listRemotePairingRequests: vi.fn(async () => requests),
        mintRemotePairingTicket: vi.fn(async (sourceClass) => ({
          ticketId,
          ticketProof: canonicalProof,
          expiresAt: Date.now() + 300_000,
          sourceClass,
        })),
      });
      render(<ComputersSettingsWith administration={host} />);
      await user.click(await screen.findByRole("button", { name: "Create pairing code" }));
      expect(await screen.findByLabelText("Pairing code")).toBeInTheDocument();

      // The phone scans the code and asks to pair while the page stays open.
      requests = [pending];
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(
        within(screen.getByRole("list", { name: "Pairing requests" })).getByRole("button", {
          name: "Approve Safari on iPad",
        }),
      ).toBeInTheDocument();

      // A request that is withdrawn or answered elsewhere goes when the window is next focused.
      requests = [];
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
      });
      await waitFor(() =>
        expect(screen.queryByRole("list", { name: "Pairing requests" })).not.toBeInTheDocument(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a pairing code when the listener moves here or behind the page", async () => {
    const user = userEvent.setup();
    let current = selfMade;
    const host = bridge(selfMade, {
      getPrivateListenerStatus: vi.fn(async () => current),
      mintRemotePairingTicket: vi.fn(async (sourceClass) => ({
        ticketId,
        ticketProof: canonicalProof,
        expiresAt: Date.now() + 300_000,
        sourceClass,
      })),
      restartPrivateListener: vi.fn(async () => selfMade),
    });
    render(<ComputersSettingsWith administration={host} />);
    await user.click(await screen.findByRole("button", { name: "Create pairing code" }));
    expect(await screen.findByLabelText("Pairing code")).toBeInTheDocument();

    openTab("Connections");
    // A code names the listener's origin and pin, so moving the listener drops it.
    await user.type(screen.getByLabelText("Hostname"), "100.101.102.104");
    await choosePastedCertificate(user);
    await user.type(screen.getByLabelText("Certificate (PEM)"), "certificate");
    await user.type(screen.getByLabelText("Private key (PEM)"), "private-key");
    await user.click(screen.getByRole("button", { name: "Change address…" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Change the remote access address?" })).getByRole(
        "button",
        {
          name: "Change address",
        },
      ),
    );
    await waitFor(() => expect(host.restartPrivateListener).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByLabelText("Pairing code")).not.toBeInTheDocument());

    openTab("Devices");
    // `octant listener` replaced the key while the page was open; coming back
    // to the window re-reads the status and drops the code naming the old pin.
    await user.click(screen.getByRole("button", { name: "Create pairing code" }));
    expect(await screen.findByLabelText("Pairing code")).toBeInTheDocument();
    current = { ...selfMade, tlsPin: `sha256-${"R".repeat(42)}A` };
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(screen.queryByLabelText("Pairing code")).not.toBeInTheDocument());
    expect(
      screen.getByText(/The address changed, so that pairing code was dropped/),
    ).toBeInTheDocument();
  });

  it("mints no ticket for a listener a pairing code cannot name", async () => {
    const user = userEvent.setup();
    const host = bridge({ ...selfMade, tlsPin: `sha512-${"Q".repeat(86)}` });
    render(<ComputersSettingsWith administration={host} />);
    await user.click(await screen.findByRole("button", { name: "Create pairing code" }));
    expect(
      await screen.findByText("This pairing code needs a newer version of Octant."),
    ).toBeInTheDocument();
    expect(host.mintRemotePairingTicket).not.toHaveBeenCalled();
  });

  it("refuses to show a code the host's ticket could not make, with its copy", async () => {
    const user = userEvent.setup();
    const host = bridge(selfMade);
    render(<ComputersSettingsWith administration={host} />);
    await user.click(await screen.findByRole("button", { name: "Create pairing code" }));
    expect(
      await screen.findByText(/This pairing code is incomplete or damaged/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Pairing code")).not.toBeInTheDocument();
  });

  it("offers no pairing code for a listener serving a pasted certificate", async () => {
    render(<ComputersSettingsWith administration={bridge(listening)} />);
    expect(await screen.findByRole("button", { name: "Create pairing link" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create pairing code" })).not.toBeInTheDocument();
  });

  it("does not offer pairing while the listener is off", async () => {
    render(<ComputersSettingsWith administration={bridge(off)} />);
    expect(await screen.findByText(/^Remote access is off\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create pairing link" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create pairing code" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn off…" })).not.toBeInTheDocument();
    expect(screen.getByText(/Turn on remote access before pairing/i)).toBeInTheDocument();
  });

  it("keeps standalone computers independent even when the window supports old memberships", async () => {
    const host = bridge(listening);
    const hub = {
      hubAdministrationRequest: vi.fn(async () => ({
        status: 200,
        body: { hub: { enabled: false }, spoke: { membership: "none" } },
      })),
    };
    const { unmount } = render(<ComputersSettingsWith administration={host} />);
    openTab("Connections");
    await screen.findByText("Remote access");
    expect(screen.queryByRole("switch", { name: "Act as hub" })).not.toBeInTheDocument();
    unmount();

    render(<ComputersSettingsWith administration={host} hub={hub} />);
    openTab("Connections");
    await screen.findByRole("heading", { name: "Connections" });
    await waitFor(() => expect(hub.hubAdministrationRequest).toHaveBeenCalled());
    expect(screen.queryByRole("switch", { name: "Act as hub" })).not.toBeInTheDocument();
  });
});
