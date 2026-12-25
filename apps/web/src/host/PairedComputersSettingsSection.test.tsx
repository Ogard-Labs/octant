import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RemotePairingClient } from "@octant/client-runtime";
import {
  createClientHostRegistry,
  createInMemoryClientHostRegistryStorage,
} from "@octant/client-runtime/host-federation-registry";
import { createHostFederationLifecycle } from "@octant/client-runtime/host-federation-lifecycle";
import { createHostReadModelCache } from "@octant/client-runtime/host-federation-merged-reads";
import { createHostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { createInMemoryDeviceKeyStore } from "@octant/client-runtime/remote-pairing-client";
import { ALL_ENVIRONMENTS } from "@octant/client-runtime/environment-selection";
import { decodeHostId } from "@octant/contracts/host";
import type { DiscoverComputersOutcome, PairedComputersBridge } from "../shell/hostBridge";
import { EnvironmentFilter } from "../shell/EnvironmentFilter";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { MoveLinkReview } from "./MoveLinkReview";
import {
  PairedComputersParts,
  PairedComputersSettingsSection,
  type PairedComputerOnConnect,
} from "./PairedComputersSettingsSection";
import { HostFederationStackContext, type HostFederationStack } from "./useHostFederationLifecycle";

const studio = { origin: "https://100.101.102.103:8443", displayName: "Studio Mac" };
const HOST_ID = "11111111-1111-4111-8111-111111111111";
const ticket = { ticketId: "3f6c1d2e-8a4b-4c5d-9e6f-7a8b9c0d1e2f", ticketProof: "proof" };

function bridgeWith(overrides: Partial<PairedComputersBridge> = {}): PairedComputersBridge {
  return {
    pairWithPairingCode: vi.fn(async () => ({
      status: "verified" as const,
      computer: studio,
      ticket,
      pin: "sha256-pinned",
    })),
    listPairedComputers: vi.fn(async () => []),
    forgetPairedComputer: vi.fn(async () => ({ status: "forgotten" as const })),
    settlePairedComputer: vi.fn(async () => ({ status: "settled" as const })),
    requestPairedComputer: vi.fn(async () => ({
      status: "refused" as const,
      message: "unused in this test",
    })),
    ...overrides,
  };
}

/** This window's federation stack over in-memory storage, with a bridge that is ready as soon as it is resumed. */
function federationStack(options: { onForget?: (origin: string) => Promise<void> } = {}) {
  const storage = createInMemoryClientHostRegistryStorage();
  const registry = createClientHostRegistry(storage);
  const deviceKeyStore = createInMemoryDeviceKeyStore();
  const transports = createHostFederationTransports({
    registry,
    deviceKeyStore,
    factory: {
      createRemoteBridge: (registration) => {
        const listeners = new Set<(state: never) => void>();
        const state = {
          kind: "ready",
          hostId: registration.hostId,
          displayName: registration.displayName,
        } as const;
        return {
          getState: () => state,
          subscribe: (listener: (next: never) => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          resume: vi.fn(),
          connect: vi.fn(),
          reconnect: vi.fn(),
          disconnect: vi.fn(),
          connection: () => undefined,
          forgetDeviceKey: vi.fn(),
          stageDeviceKeyRotation: vi.fn(),
        } as never;
      },
    },
  });
  const cache = createHostReadModelCache();
  const lifecycle = createHostFederationLifecycle({
    registry,
    transports,
    deviceKeyStore,
    cache,
    onHostCleared: async (_hostId, origin) => {
      if (origin !== undefined) await options.onForget?.(origin);
    },
  });
  const stack: HostFederationStack = {
    lifecycle,
    transports,
    registry,
    storage,
    deviceKeyStore,
    cache,
  };
  return { stack, cache };
}

/** The pairing client of a host that approves as soon as it is asked. */
function approvingClient(
  deviceKeyStore: HostFederationStack["deviceKeyStore"],
): RemotePairingClient {
  const claim = {
    ticketId: ticket.ticketId,
    hostId: HOST_ID,
    hostDisplayName: studio.displayName,
    hostKeyFingerprint: "a".repeat(64),
    origin: studio.origin,
    comparisonCode: "123-456",
    deviceKeyFingerprint: "b".repeat(64),
    deviceKeyId: "key-1",
    deviceLabel: "Octant desktop",
    sourceClass: "tailscale",
    claimedAt: "2026-10-17T10:00:00.000Z",
    expiresAt: "2026-10-17T10:05:00.000Z",
  } as never;
  return {
    requestHostHello: async () =>
      ({
        displayName: studio.displayName,
        hostId: HOST_ID,
        hostKeyFingerprint: "a".repeat(64),
        remoteOrigin: studio.origin,
      }) as never,
    claimPairing: async () => claim,
    pollPairingStatus: async () => {
      void deviceKeyStore;
      return {
        kind: "approved" as const,
        approval: {
          ticketId: ticket.ticketId,
          hostId: HOST_ID,
          deviceId: "device-1",
          credentialGeneration: 1,
          deviceKeyId: "key-1",
          origin: studio.origin,
          hostKeyFingerprint: "a".repeat(64),
          listenerTrust: { current: { kind: "pinned" as const, pin: "sha256-pinned" } },
        },
      } as never;
    },
    removeDeviceKey: vi.fn(async () => {}),
  };
}

function renderSection(
  bridge: PairedComputersBridge,
  stack: HostFederationStack | undefined,
  pairingClient?: RemotePairingClient,
  onConnect: (hostId: string) => PairedComputerOnConnect | undefined = () => undefined,
  masked = false,
) {
  return render(
    <SettingsDisplayMaskContext value={{ enabled: masked }}>
      <HostFederationStackContext.Provider value={stack}>
        <PairedComputersParts
          bridge={bridge}
          {...(pairingClient === undefined ? {} : { pairingClient })}
        >
          {({ feedback, pairing, pairingFeedback, rows }) => (
            <>
              {rows(onConnect)}
              {feedback}
              {pairing}
              {pairingFeedback}
            </>
          )}
        </PairedComputersParts>
      </HostFederationStackContext.Provider>
    </SettingsDisplayMaskContext>,
  );
}

describe("pairing this desktop app with another computer", () => {
  it("claims the ticket main handed back, and the computer joins the Computer filter once approved", async () => {
    const { stack } = federationStack();
    await stack.lifecycle.sync();
    const listPairedComputers = vi
      .fn<PairedComputersBridge["listPairedComputers"]>()
      .mockResolvedValueOnce([])
      .mockResolvedValue([studio]);
    const bridge = bridgeWith({ listPairedComputers });
    renderSection(bridge, stack, approvingClient(stack.deviceKeyStore));

    // The code lets a device in, so Settings never keeps it as unsaved text.
    expect(screen.getByLabelText("Pairing code")).toHaveAttribute("data-secret");
    await userEvent.type(screen.getByLabelText("Pairing code"), "octant-pair-1.abc");
    await userEvent.click(screen.getByRole("button", { name: "Pair" }));
    expect(bridge.pairWithPairingCode).toHaveBeenCalledWith("octant-pair-1.abc");

    await userEvent.click(await screen.findByRole("button", { name: "Ask Studio Mac to approve" }));
    expect(await screen.findByText("Paired Studio Mac.")).toBeTruthy();

    const registered = await stack.registry.get(HOST_ID);
    expect(registered).toMatchObject({
      kind: "remote",
      displayName: "Studio Mac",
      origin: studio.origin,
      credential: { listenerTrust: { current: { kind: "pinned", pin: "sha256-pinned" } } },
    });
    expect(stack.lifecycle.toHostIdentities().map((host) => host.displayName)).toContain(
      "Studio Mac",
    );
    const environments = render(
      <EnvironmentFilter
        hostStates={stack.lifecycle.toFederatedHostStates()}
        onSelectionChange={vi.fn()}
        selection={ALL_ENVIRONMENTS}
      />,
    );
    await userEvent.click(within(environments.container).getByRole("button"));
    expect(await screen.findByRole("menuitemcheckbox", { name: /Studio Mac/ })).toBeTruthy();
    expect(bridge.forgetPairedComputer).not.toHaveBeenCalled();
  });

  it("places the pairing details below the instructions and shows the comparison code while waiting", async () => {
    const { stack } = federationStack();
    await stack.lifecycle.sync();
    const client = approvingClient(stack.deviceKeyStore);
    renderSection(bridgeWith(), stack, {
      ...client,
      pollPairingStatus: async (input) => ({ kind: "pending", claim: input.claim }),
    });

    await userEvent.type(screen.getByLabelText("Pairing code"), "octant-pair-1.abc");
    await userEvent.click(screen.getByRole("button", { name: "Pair" }));
    const row = await screen.findByRole("group", { name: "Pairing Studio Mac setting" });
    render(
      <style>{readFileSync(resolve(import.meta.dirname, "../styles/settings.css"), "utf8")}</style>,
    );
    expect(row).toHaveStyle({ gridTemplateColumns: "minmax(0, 1fr)" });
    expect(row.querySelector(".setrow-control")).toHaveStyle({ gridColumn: "1", gridRow: "auto" });
    await userEvent.click(await screen.findByRole("button", { name: "Ask Studio Mac to approve" }));

    expect(await screen.findByText("123-456")).toBeTruthy();
    expect(
      screen.getByText(/Approve there only if it shows the same comparison code/),
    ).toBeTruthy();
  });

  it("abandons the pairing, and forgets no computer, when the person cancels before the other computer approves", async () => {
    const { stack } = federationStack();
    await stack.lifecycle.sync();
    const client = approvingClient(stack.deviceKeyStore);
    const bridge = bridgeWith();
    renderSection(bridge, stack, {
      ...client,
      pollPairingStatus: async (input) => ({ kind: "pending", claim: input.claim }),
    });

    await userEvent.type(screen.getByLabelText("Pairing code"), "octant-pair-1.abc");
    await userEvent.click(screen.getByRole("button", { name: "Pair" }));
    await userEvent.click(await screen.findByRole("button", { name: "Ask Studio Mac to approve" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(bridge.settlePairedComputer).toHaveBeenCalledWith(studio.origin, "abandoned"),
    );
    expect(bridge.forgetPairedComputer).not.toHaveBeenCalled();
    expect(await stack.registry.get(HOST_ID)).toBeUndefined();
  });

  it("shows the refusal the desktop app gives and keeps the code for a second look", async () => {
    const message =
      "This isn't the computer you paired with: its security key has changed. Octant stopped before sending anything. If its key was replaced on purpose, pair again from that computer.";
    const { stack } = federationStack();
    await stack.lifecycle.sync();
    const bridge = bridgeWith({
      pairWithPairingCode: vi.fn(async () => ({ status: "refused" as const, message })),
    });
    renderSection(bridge, stack);

    await userEvent.type(screen.getByLabelText("Pairing code"), "octant-pair-1.abc");
    await userEvent.click(screen.getByRole("button", { name: "Pair" }));

    expect(await screen.findByText(message)).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByLabelText("Pairing code") as HTMLInputElement).value).toBe(
        "octant-pair-1.abc",
      ),
    );
    // The refusal is the code field's own line, and goes once the code is edited.
    const field = screen.getByLabelText("Pairing code");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(message);
    await userEvent.type(field, "x");
    expect(screen.queryByText(message)).toBeNull();
    expect(field).not.toHaveAttribute("aria-invalid");
  });
});

describe("finding computers on Tailscale", () => {
  const laptop = { origin: "https://100.64.0.7:13774", displayName: "Laptop" };
  const searched = (
    overrides: Partial<Extract<DiscoverComputersOutcome, { status: "searched" }>> = {},
  ): DiscoverComputersOutcome => ({
    status: "searched",
    computers: [],
    asked: 0,
    alreadyPaired: 0,
    leftOut: 0,
    ...overrides,
  });
  async function find(
    outcome: DiscoverComputersOutcome,
    overrides: Partial<PairedComputersBridge> = {},
  ) {
    const { stack } = federationStack();
    await stack.lifecycle.sync();
    const bridge = bridgeWith({
      discoverComputers: vi.fn(async () => outcome),
      ...overrides,
    });
    renderSection(bridge, stack, approvingClient(stack.deviceKeyStore));
    expect(bridge.discoverComputers).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Find computers" }));
    return bridge;
  }

  it("lists what it found, and choosing one asks for that computer's code without pairing", async () => {
    const bridge = await find(searched({ computers: [laptop, studio], asked: 4 }));

    const row = await screen.findByRole("group", { name: "Studio Mac setting" });
    expect(row).toHaveTextContent(studio.origin);
    expect(screen.getByText("Found 2 computers.")).toBeTruthy();
    await userEvent.click(within(row).getByRole("button", { name: "Pair with Studio Mac…" }));

    expect(screen.getByLabelText("Pairing code")).toHaveFocus();
    expect(
      screen.getByText(
        "Paste the pairing code made on Studio Mac in Settings › Computers & devices.",
        {
          exact: false,
        },
      ),
    ).toBeTruthy();
    expect(bridge.pairWithPairingCode).not.toHaveBeenCalled();
  });

  it("takes a computer off the found list once it is paired, and keeps the others", async () => {
    // The person chooses the laptop, then pastes the code of the other one:
    // the one that was paired leaves the list, not the one chosen.
    await find(searched({ computers: [laptop, studio], asked: 2 }), {
      listPairedComputers: vi
        .fn<PairedComputersBridge["listPairedComputers"]>()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValue([
          {
            origin: "https://192.168.1.20:8443",
            displayName: "Studio Mac",
            routeOrder: ["https://192.168.1.20:8443", studio.origin],
          },
        ]),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Pair with Laptop…" }));

    await userEvent.type(screen.getByLabelText("Pairing code"), "octant-pair-1.abc");
    await userEvent.click(screen.getByRole("button", { name: "Pair" }));
    const ask = await screen.findByRole("button", { name: "Ask Studio Mac to approve" });
    expect(screen.getByRole("button", { name: "Pair with Laptop…" })).toBeDisabled();
    await userEvent.click(ask);

    expect(await screen.findByText("Paired Studio Mac.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pair with Studio Mac…" })).toBeNull();
    expect(screen.getByRole("button", { name: "Pair with Laptop…" })).toBeEnabled();
    expect(screen.getByText("Pair with another computer")).toBeTruthy();
  });

  it.each<[string, DiscoverComputersOutcome, RegExp]>([
    ["nothing online", searched(), /No other computers of yours are online/],
    ["no answer", searched({ asked: 5 }), /asked 5 computers and none answered/],
    ["only paired ones", searched({ alreadyPaired: 1 }), /No new computers\. Already paired: 1/],
    ["more than one look asks", searched({ asked: 64, leftOut: 3 }), /limit for one look: 3/],
    ["no Tailscale", { status: "unavailable", reason: "no-tailscale" }, /isn't installed/],
    ["Tailscale off", { status: "unavailable", reason: "not-connected" }, /isn't connected/],
    ["an unknown answer", { status: "unavailable", reason: "unreadable" }, /Update Tailscale/],
  ])("says so in one line when there is %s", async (_case, outcome, line) => {
    await find(outcome);

    expect(await screen.findByText(line)).toBeTruthy();
  });

  it("says when the look itself failed, and can look again", async () => {
    const discoverComputers = vi
      .fn<NonNullable<PairedComputersBridge["discoverComputers"]>>()
      .mockRejectedValueOnce(new Error("Octant returned an invalid answer."))
      .mockResolvedValue(searched({ computers: [studio], asked: 1 }));
    renderSection(bridgeWith({ discoverComputers }), federationStack().stack);

    await userEvent.click(screen.getByRole("button", { name: "Find computers" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Find computers" }));

    expect(await screen.findByRole("group", { name: "Studio Mac setting" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers no search where the app cannot look", () => {
    renderSection(bridgeWith(), federationStack().stack);

    expect(screen.queryByRole("button", { name: "Find computers" })).toBeNull();
  });
});

describe("pairing from the move destination picker", () => {
  async function openReview(bridge: PairedComputersBridge) {
    const { stack } = federationStack();
    await stack.lifecycle.sync();
    const onReady = vi.fn();
    const request = vi.fn(async () => ({ status: 403, body: {} }));
    render(
      <HostFederationStackContext.Provider value={stack}>
        <MoveLinkReview
          hub={{ hubAdministrationRequest: request }}
          pairedComputers={bridge}
          pairingClient={approvingClient(stack.deviceKeyStore)}
          available={[]}
          onReady={onReady}
        />
      </HostFederationStackContext.Provider>,
    );
    expect(screen.queryByLabelText("Pairing code")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Pair another computer…" }));
    await userEvent.type(await screen.findByLabelText("Pairing code"), "octant-pair-1.abc");
    await userEvent.click(screen.getByRole("button", { name: "Pair" }));
    return { stack, onReady, request };
  }

  it("pairs the first computer here and waits for a separate move permission review", async () => {
    const bridge = bridgeWith({ localEnvironment: vi.fn(async () => true) });
    const { onReady, request } = await openReview(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Ask Studio Mac to approve" }));
    expect(await screen.findByRole("button", { name: "Allow moves to Studio Mac…" })).toBeVisible();
    expect(screen.queryByLabelText("Pairing code")).toBeNull();
    expect(bridge.settlePairedComputer).toHaveBeenCalledWith(studio.origin, "approved");
    expect(bridge.localEnvironment).not.toHaveBeenCalled();
    expect(bridge.listPairedComputers).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
  });

  it("abandons only the staged pin if the picker closes while checking the code", async () => {
    let complete: () => void = () => {};
    const waiting = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const bridge = bridgeWith({
      pairWithPairingCode: async () => {
        await waiting;
        return { status: "verified", computer: studio, ticket, pin: "sha256-pinned" };
      },
    });
    const { stack, onReady, request } = await openReview(bridge);
    await userEvent.click(screen.getByRole("button", { name: "Back to computers" }));
    complete();
    await waitFor(() =>
      expect(bridge.settlePairedComputer).toHaveBeenCalledWith(studio.origin, "abandoned"),
    );
    expect(bridge.forgetPairedComputer).not.toHaveBeenCalled();
    expect(await stack.registry.get(HOST_ID)).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
  });
});

describe("forgetting a paired computer", () => {
  async function pairedStack(onForget?: (origin: string) => Promise<void>) {
    const built = federationStack(onForget === undefined ? {} : { onForget });
    await built.stack.registry.upsertRemote({
      hostId: decodeHostId(HOST_ID),
      kind: "remote",
      displayName: studio.displayName,
      origin: studio.origin,
      enabled: true,
      credential: {
        keyId: "key-1",
        credentialGeneration: 1,
        hostKeyFingerprint: "a".repeat(64),
        deviceId: "device-1",
      },
    });
    await built.stack.lifecycle.sync();
    return built.stack;
  }

  it("keeps pairing available offline and opens the existing session after this computer reconnects", async () => {
    const stack = await pairedStack();
    const ready = stack.lifecycle.list();
    const offline = ready.map((item) => ({
      ...item,
      state: "unavailable" as const,
      actions: { ...item.actions, canReconnect: true },
    }));
    const list = vi.spyOn(stack.lifecycle, "list").mockReturnValue(offline);
    const reconnect = vi.spyOn(stack.lifecycle, "reconnect").mockImplementation(async () => {
      list.mockReturnValue(ready);
      return { ok: true, hostId: decodeHostId(HOST_ID) };
    });
    const open = vi.fn();
    const bridge = bridgeWith({ listPairedComputers: async () => [studio] });
    render(
      <HostFederationStackContext.Provider value={stack}>
        <PairedComputersSettingsSection bridge={bridge} onOpenComputer={open} />
      </HostFederationStackContext.Provider>,
    );
    expect(screen.getByLabelText("Pairing code")).toBeEnabled();
    await userEvent.click(await screen.findByRole("button", { name: "Reconnect to Studio Mac" }));
    expect(reconnect).toHaveBeenCalledWith(HOST_ID);
    await userEvent.click(await screen.findByRole("button", { name: "Open Studio Mac" }));
    expect(open).toHaveBeenCalledWith(HOST_ID);
    expect(bridge.pairWithPairingCode).not.toHaveBeenCalled();
  });

  it("sets the next launch to use paired computers only without disconnecting a running host", async () => {
    const localEnvironment = vi.fn(async (value?: boolean) => value ?? true);
    const bridge = bridgeWith({ localEnvironment });
    renderSection(bridge, undefined);
    const toggle = await screen.findByRole("switch", { name: "Local environment" });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(localEnvironment).toHaveBeenLastCalledWith(false);
    expect(toggle).not.toBeChecked();
    expect(bridge.requestPairedComputer).not.toHaveBeenCalled();
  });

  it("asks first, and forgets nothing when the person keeps it", async () => {
    const stack = await pairedStack();
    const bridge = bridgeWith({ listPairedComputers: vi.fn(async () => [studio]) });
    renderSection(bridge, stack);

    await userEvent.click(await screen.findByRole("button", { name: "Forget Studio Mac" }));
    expect(screen.getByRole("dialog", { name: "Forget Studio Mac?" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(bridge.forgetPairedComputer).not.toHaveBeenCalled();
    expect(await stack.registry.get(HOST_ID)).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says that a listed computer is paired, and ends this app's access only after asking", async () => {
    const stack = await pairedStack();
    const revoke = vi.spyOn(stack.lifecycle, "revoke").mockResolvedValue(undefined as never);
    renderSection(bridgeWith({ listPairedComputers: async () => [studio] }), stack);

    const row = await screen.findByRole("group", { name: "Studio Mac setting" });
    expect(within(row).getByText(/^Paired · https:/)).toBeVisible();
    await userEvent.click(
      await within(row).findByRole("button", { name: "Revoke access to Studio Mac" }),
    );
    const question = screen.getByRole("dialog", { name: "Revoke access to Studio Mac?" });
    expect(revoke).not.toHaveBeenCalled();
    await userEvent.click(within(question).getByRole("button", { name: "Revoke access" }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith(HOST_ID));
  });

  it("leaves signing out to Octant Connect for a computer that is on it too", async () => {
    const stack = await pairedStack();
    renderSection(
      bridgeWith({ listPairedComputers: async () => [studio] }),
      stack,
      undefined,
      (hostId) =>
        hostId === HOST_ID
          ? {
              note: "macOS",
              more: "Accepted on this computer 1 December 2026",
              controls: <button type="button">Sign out Studio Mac</button>,
            }
          : undefined,
    );

    const row = await screen.findByRole("group", { name: "Studio Mac setting" });
    expect(await within(row).findByText(/^Paired · macOS · https:/)).toBeVisible();
    expect(within(row).getByRole("button", { name: "Sign out Studio Mac" })).toBeVisible();
    expect(within(row).queryByRole("button", { name: /Revoke|Forget/ })).toBeNull();
  });

  it("removes the computer from this window and from the desktop on confirm", async () => {
    const forgotten = new Set<string>();
    const stack = await pairedStack(async (origin) => void forgotten.add(origin));
    const listPairedComputers = vi
      .fn<PairedComputersBridge["listPairedComputers"]>()
      .mockResolvedValueOnce([studio])
      .mockResolvedValue([]);
    const bridge = bridgeWith({ listPairedComputers });
    renderSection(bridge, stack);

    await userEvent.click(await screen.findByRole("button", { name: "Forget Studio Mac" }));
    await userEvent.click(screen.getByRole("button", { name: "Forget computer" }));

    expect(await screen.findByText("Forgot Studio Mac.")).toBeTruthy();
    expect(await stack.registry.get(HOST_ID)).toBeUndefined();
    expect(stack.lifecycle.toHostIdentities().map((host) => host.displayName)).not.toContain(
      "Studio Mac",
    );
    expect(forgotten).toEqual(new Set([studio.origin]));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Forget Studio Mac" })).toBeNull(),
    );
  });

  it("forgets a computer that has a pin here but no record in this window", async () => {
    const { stack } = federationStack();
    await stack.lifecycle.sync();
    const listPairedComputers = vi
      .fn<PairedComputersBridge["listPairedComputers"]>()
      .mockResolvedValueOnce([studio])
      .mockResolvedValueOnce([studio])
      .mockResolvedValue([]);
    const bridge = bridgeWith({ listPairedComputers });
    renderSection(bridge, stack);
    expect(await screen.findByText(/Not connected in this window/)).toBeTruthy();

    await userEvent.click(await screen.findByRole("button", { name: "Forget Studio Mac" }));
    await userEvent.click(screen.getByRole("button", { name: "Forget computer" }));

    expect(bridge.forgetPairedComputer).toHaveBeenCalledWith(studio.origin);
    expect(await screen.findByText("Forgot Studio Mac.")).toBeTruthy();
  });

  it("shows the refusal the desktop app gives", async () => {
    const { stack } = federationStack();
    await stack.lifecycle.sync();
    const bridge = bridgeWith({
      listPairedComputers: vi.fn(async () => [studio]),
      forgetPairedComputer: vi.fn(async () => ({ status: "refused" as const, message: "Nope." })),
    });
    renderSection(bridge, stack);

    await userEvent.click(await screen.findByRole("button", { name: "Forget Studio Mac" }));
    await userEvent.click(screen.getByRole("button", { name: "Forget computer" }));

    expect(await screen.findByText("Nope.")).toBeTruthy();
  });

  it("shows the ordered paths to one computer and can restore automatic selection", async () => {
    const lan = "https://192.168.1.20:8443";
    const automatic = [lan, studio.origin];
    let routeOrder: ReadonlyArray<string> = automatic;
    const change = vi.fn(async (_origin: string, value: ReadonlyArray<string> | "automatic") => {
      routeOrder = value === "automatic" ? automatic : value;
      return true;
    });
    const bridge = bridgeWith({
      listPairedComputers: async () => [
        { ...studio, routeOrder, manualRouteOrder: routeOrder !== automatic, offlineRoutes: [lan] },
      ],
      setPairedComputerRouteOrder: change,
    });
    renderSection(bridge, undefined);
    await userEvent.click(await screen.findByLabelText("More about Studio Mac"));
    expect(await screen.findByText("Offline")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Move " + studio.origin + " up" }));
    expect(change).toHaveBeenCalledWith(studio.origin, [studio.origin, lan]);
    await userEvent.click(
      await screen.findByRole("button", { name: "Use automatic order for Studio Mac" }),
    );
    expect(change).toHaveBeenLastCalledWith(studio.origin, "automatic");
    expect(await screen.findByText("Automatic · LAN first")).toBeVisible();
    expect(bridge.requestPairedComputer).not.toHaveBeenCalled();
  });

  it("numbers a computer and its routes under a display mask, through its question and what came of it", async () => {
    const lan = "https://192.168.1.20:8443";
    const change = vi.fn(async () => true);
    const listPairedComputers = vi
      .fn<PairedComputersBridge["listPairedComputers"]>()
      .mockResolvedValue([{ ...studio, routeOrder: [lan, studio.origin] }]);
    const bridge = bridgeWith({ listPairedComputers, setPairedComputerRouteOrder: change });
    renderSection(bridge, undefined, undefined, undefined, true);
    await userEvent.click(await screen.findByLabelText("More about Paired computer 1"));
    // The routes keep their numbers when their order changes, and the real ones are saved.
    await userEvent.click(await screen.findByRole("button", { name: "Move Route 2 up" }));
    expect(change).toHaveBeenCalledWith(studio.origin, [studio.origin, lan]);

    await userEvent.click(screen.getByRole("button", { name: "Forget Paired computer 1" }));
    expect(screen.getByRole("dialog", { name: "Forget Paired computer 1?" })).toBeVisible();
    expect(document.body.textContent).not.toMatch(/Studio Mac|100\.101|192\.168/);
    listPairedComputers.mockResolvedValue([]);
    await userEvent.click(screen.getByRole("button", { name: "Forget computer" }));
    expect(await screen.findByText("Forgot Paired computer 1.")).toBeVisible();
  });
});
