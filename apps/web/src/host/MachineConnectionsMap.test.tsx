import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createHostFederationLifecycle } from "@octant/client-runtime/host-federation-lifecycle";
import { createHostReadModelCache } from "@octant/client-runtime/host-federation-merged-reads";
import {
  createClientHostRegistry,
  createInMemoryClientHostRegistryStorage,
} from "@octant/client-runtime/host-federation-registry";
import { createHostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { createInMemoryDeviceKeyStore } from "@octant/client-runtime/remote-pairing-client";
import { decodeComputerLinkCommand } from "@octant/contracts";
import { decodeHostId } from "@octant/contracts/host";
import type { MachineConnectionMapInput, MachineRoutesInput } from "@octant/domain";
import type { HubAdministrationBridge, HubAdministrationOperation } from "../shell/hostBridge";
import { MoveLinkReview } from "./MoveLinkReview";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { HOST_ID, ORIGIN, readyPairedBridge } from "./pairedComputerTestBridge.test-support";
import { MachineConnectionsMap } from "./MachineConnectionsMap";
import { HostFederationStackContext } from "./useHostFederationLifecycle";

const FIXTURE: MachineConnectionMapInput = {
  local: {
    hostId: "local",
    displayName: "Mac mini",
    role: "hub",
    listenerOrigin: "https://100.101.102.103:8443",
    hubMemberId: "member-hub",
  },
  registry: [
    {
      hostId: "member-lan",
      displayName: "Office Mac",
      origin: "https://192.168.1.40:8443",
      state: "ready",
    },
    {
      hostId: "member-studio",
      displayName: "Studio",
      origin: "https://100.101.102.105:8443",
      through: "hub",
      state: "ready",
    },
    {
      hostId: "member-offline",
      displayName: "Travel Laptop",
      origin: "https://travel.tailnet.ts.net:13774",
      through: "hub",
      state: "stale",
    },
  ],
  roster: [
    {
      memberId: "member-hub",
      name: "Mac mini",
      role: "hub",
      addresses: ["100.101.102.103"],
      port: 8443,
    },
    {
      memberId: "member-studio",
      name: "Studio",
      role: "spoke",
      addresses: ["100.101.102.105"],
      port: 8443,
    },
    {
      memberId: "member-offline",
      name: "Travel Laptop",
      role: "spoke",
      addresses: ["travel.tailnet.ts.net"],
      port: 13774,
    },
    {
      memberId: "member-held",
      name: "Mini PC",
      role: "spoke",
      addresses: ["100.101.102.106"],
      port: 8443,
    },
    {
      memberId: "member-unconfirmed",
      name: "Guest Box",
      role: "spoke",
      addresses: ["192.168.1.99"],
      port: 8443,
      accepted: false,
    },
  ],
  heldMemberIds: ["member-unconfirmed"],
  unconfirmedByMemberIds: ["member-held"],
};

const reachedBy = (hostId: string, displayName: string, way: MachineRoutesInput) => ({
  hostId,
  displayName,
  origin: "https://192.168.1.40:8443",
  state: "ready" as const,
  routes: {
    origins: ["https://192.168.1.40:8443", "https://100.101.102.105:8443"],
    connect: "standby" as const,
    ...way,
  },
});

/** Two computers with three paths each, one path of each in use. */
const SEVERAL_PATHS: MachineConnectionMapInput = {
  local: { hostId: "local", displayName: "Laptop", role: "standalone" },
  registry: [
    reachedBy("away", "Away Mac", { relay: "connect" }),
    reachedBy("home", "Home Mac", { activeOrigin: "https://192.168.1.40:8443" }),
  ],
  roster: [],
};

/** The same two and a third computer that is reached over one path alone. */
const SEVERAL_PATHS_AND_LAN: MachineConnectionMapInput = {
  ...SEVERAL_PATHS,
  registry: [
    ...SEVERAL_PATHS.registry,
    {
      hostId: "desk",
      displayName: "Desk PC",
      origin: "https://192.168.1.41:8443",
      state: "ready",
      routes: {
        origins: ["https://192.168.1.41:8443"],
        activeOrigin: "https://192.168.1.41:8443",
      },
    },
  ],
};

function hubBridge() {
  const calls: Array<{ readonly operation: HubAdministrationOperation; readonly body: unknown }> =
    [];
  const hub: HubAdministrationBridge = {
    hubAdministrationRequest: vi.fn(
      async (operation: HubAdministrationOperation, body?: unknown) => {
        calls.push({ operation, body });
        return { status: 200, body: {} };
      },
    ),
  };
  return { hub, calls };
}

describe("MachineConnectionsMap", () => {
  it("masks both connection layouts while keeping pair actions bound to the original peer", () => {
    const onStartDirectPairing = vi.fn();
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <MachineConnectionsMap fixture={FIXTURE} onStartDirectPairing={onStartDirectPairing} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    const local = screen.getByLabelText("Mac mini map node");
    const peer = screen.getByLabelText("Studio map node");
    fireEvent.dragStart(local);
    fireEvent.dragOver(peer);
    fireEvent.drop(peer);
    mounted.rerender(preview(true));
    const privateDetails =
      /Mac mini|Travel Laptop|Office Mac|Studio|100\.101|192\.168|travel\.tailnet/;
    expect(mounted.container.innerHTML).not.toMatch(privateDetails);
    expect(peer).toBeInTheDocument();
    const peerLabel = peer.getAttribute("aria-label")?.replace(" map node", "");
    expect(peerLabel).toMatch(/^Computer [0-9]+$/);
    expect(local.getAttribute("aria-label")).not.toEqual(peer.getAttribute("aria-label"));
    fireEvent.click(screen.getByRole("button", { name: `Pair with ${peerLabel}` }));
    expect(onStartDirectPairing).toHaveBeenCalledWith(
      expect.objectContaining({ id: "member-studio", displayName: "Studio" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(mounted.container.innerHTML).not.toMatch(privateDetails);
    mounted.rerender(preview(false));
    expect(screen.getByRole("list", { name: "Connections list" })).toHaveTextContent("Office Mac");
    expect(screen.getByRole("region", { name: "Planned computer links" })).toHaveTextContent(
      "Paste Studio",
    );
  });

  it("lets the local owner revoke a server link even after the paired device disappears", async () => {
    const user = userEvent.setup();
    const peer = {
      name: "Travel computer",
      id: "22222222-2222-4222-8222-222222222222",
      origin: "https://192.168.0.2:13774",
      pin: "c".repeat(64),
      fingerprint: "d".repeat(64),
    };
    const access = {
      incoming: "view",
      inactivityDays: 30,
      receiveSetup: true,
      autoApplySetup: ["plugin", "agent-profile"],
      offerWake: "nudge",
      useWake: "lan",
      offerPush: true,
      usePush: true,
      outgoing: false,
      projects: "all",
      sendMoves: false,
      receiveMoves: false,
    };
    const writes: unknown[] = [];
    const hub: HubAdministrationBridge = {
      hubAdministrationRequest: async (operation, body) => {
        if (operation === "status") return { status: 200, body: {} };
        if (decodeComputerLinkCommand(body).kind === "inspect")
          return {
            status: 200,
            body: {
              endpoint: null,
              links: [
                {
                  peer,
                  version: 7,
                  access: writes.length ? null : access,
                  lastUsedAt: "2026-12-01T11:30:00.000Z",
                },
              ],
              projects: [],
            },
          };
        writes.push(body);
        return { status: 200, body: { status: "saved", version: 8 } };
      },
    };
    render(<MachineConnectionsMap hub={hub} />);
    expect(await screen.findByText(/Last used/)).toHaveTextContent("30 days without use");
    expect(screen.getByRole("heading", { name: "Links saved on this computer (1)" })).toBeVisible();
    expect(screen.getByText(/Last used/)).toHaveTextContent("Automatically apply agent-profile");
    expect(screen.getByText(/Last used/)).not.toHaveTextContent("plugin");
    expect(screen.getByText(/Last used/)).toHaveTextContent("Send automation reminders");
    expect(screen.getByText(/Last used/)).toHaveTextContent("Receive Wake on LAN and reminders");
    expect(screen.getByText(/Last used/)).toHaveTextContent(
      "Send phone notifications for Travel computer",
    );
    expect(screen.getByText(/Last used/)).toHaveTextContent(
      "Use Travel computer for phone notifications",
    );
    expect(writes).toHaveLength(0);
    await user.click(
      await screen.findByRole("button", { name: "Revoke Travel computer on this computer" }),
    );
    expect(await screen.findByText(/Access revoked on this computer\./)).toHaveTextContent(
      /offline.*wake packet/i,
    );
    expect(writes).toEqual([{ kind: "revoke", id: peer.id, expectedVersion: 7 }]);
  });
  it("reorders verified paths without reconnecting to the other computer or changing access", async () => {
    const user = userEvent.setup();
    const lan = "https://192.168.0.2:13774",
      vpn = "https://100.64.0.2:13774";
    let dialled = false;
    const peer = {
      name: "Workstation",
      id: "22222222-2222-4222-8222-222222222222",
      origin: vpn,
      routes: [lan],
      pin: "c".repeat(64),
      fingerprint: "d".repeat(64),
    };
    const writes: unknown[] = [];
    const hub: HubAdministrationBridge = {
      hubAdministrationRequest: async (operation, body) => {
        if (operation === "status") return { status: 200, body: {} };
        const command = decodeComputerLinkCommand(body);
        if (command.kind === "inspect") {
          const manual = writes.length === 1;
          const link = {
            peer,
            version: 7,
            access: {
              incoming: "off",
              outgoing: true,
              projects: "all",
              sendMoves: false,
              receiveMoves: false,
            },
            ...(command.includeRouteStatus && command.includeRoutes
              ? {
                  routing: {
                    version: 3 + writes.length,
                    ssh: { name: "studio", binding: "a".repeat(64), enabled: writes.length === 3 },
                    manual,
                    paths: (manual ? [vpn, lan] : [lan, vpn]).map((origin) => ({
                      origin,
                      state: !dialled ? "untried" : origin === lan ? "unreachable" : "last-used",
                    })),
                  },
                }
              : {}),
          };
          return { status: 200, body: { endpoint: null, projects: [], links: [link] } };
        }
        writes.push(body);
        return { status: 200, body: { status: "saved", version: 3 + writes.length } };
      },
    };
    render(<MachineConnectionsMap hub={hub} />);
    const heading = await screen.findByText("Routes from this computer to Workstation");
    dialled = true;
    await user.click(heading);
    const routes = screen.getByRole("list", { name: "Routes from this computer to Workstation" });
    const rows = () => within(routes).getAllByRole("listitem");
    await vi.waitFor(() => expect(rows()[0]).toHaveTextContent(/Last attempt failed.*192.168/));
    expect(rows()[1]).toHaveTextContent(/Last used.*100.64/);
    await user.click(within(routes).getByRole("button", { name: "Move " + vpn + " up" }));
    const reset = await screen.findByRole("button", { name: "Use automatic order" });
    expect(rows()[0]).toHaveTextContent(vpn);
    await user.click(reset);
    expect(await screen.findByText("Automatic · LAN first")).toBeVisible();
    expect(rows()[0]).toHaveTextContent(lan);
    expect(writes).toEqual([
      {
        kind: "order-routes",
        id: peer.id,
        expectedVersion: 7,
        expectedOrderVersion: 3,
        order: [vpn, lan],
      },
      {
        kind: "order-routes",
        id: peer.id,
        expectedVersion: 7,
        expectedOrderVersion: 4,
        order: null,
      },
    ]);
    await user.click(screen.getByRole("button", { name: "Verify and use SSH via studio" }));
    expect(await screen.findByRole("button", { name: "Stop using SSH" })).toBeEnabled();
    expect(writes[2]).toEqual({
      kind: "ssh-route",
      id: peer.id,
      expectedVersion: 7,
      expectedOrderVersion: 5,
      binding: "a".repeat(64),
    });
    await user.click(screen.getByRole("button", { name: "Stop using SSH" }));
    await vi.waitFor(() =>
      expect(writes[3]).toMatchObject({
        kind: "ssh-route",
        expectedOrderVersion: 6,
        binding: null,
      }),
    );
  });
  it.each([
    "Settings",
    "Move",
    "phone notifications",
    "sign-in requests",
    "setup",
    "routes",
  ] as const)("reviews both computers for %s and reports a partial refusal", async (entry) => {
    const user = userEvent.setup();
    const storage = createInMemoryClientHostRegistryStorage();
    const registry = createClientHostRegistry(storage);
    const deviceKeyStore = createInMemoryDeviceKeyStore();
    const transports = createHostFederationTransports({ registry, deviceKeyStore });
    const cache = createHostReadModelCache();
    const lifecycle = createHostFederationLifecycle({
      registry,
      deviceKeyStore,
      transports,
      cache,
    });
    const id = decodeHostId("22222222-2222-4222-8222-222222222222");
    const laptop = {
      name: "Laptop",
      id: "11111111-1111-4111-8111-111111111111",
      origin: "https://192.168.0.1:13774",
      routes: entry === "routes" ? ["https://100.64.0.1:13774"] : [],
      pin: "a".repeat(64),
      fingerprint: "b".repeat(64),
    };
    const studio = {
      name: "Studio",
      id,
      origin: "https://192.168.0.2:13774",
      routes: ["https://100.64.0.2:13774"],
      pin: "c".repeat(64),
      fingerprint: "d".repeat(64),
    };
    vi.spyOn(lifecycle, "list").mockReturnValue([
      {
        hostId: id,
        kind: "remote",
        displayName: "Studio",
        origin: studio.origin,
        state: "ready",
        health: "healthy",
        actions: { canReconnect: false, canRemove: true, canRevoke: true },
      },
    ]);
    const writes: unknown[] = [];
    const localLinks: unknown[] = [];
    const hub: HubAdministrationBridge = {
      hubAdministrationRequest: async (operation, body) => {
        if (operation === "status") return { status: 200, body: {} };
        expect(operation).toBe("computer-links");
        if (body && typeof body === "object" && "kind" in body && body.kind === "inspect")
          return {
            status: 200,
            body: {
              endpoint: laptop,
              links: localLinks,
              projects: [],
              movePhones: [{ id: "22550000-0000-4000-8000-000000000002", name: "My phone" }],
            },
          };
        const command = decodeComputerLinkCommand(body);
        if (command.kind === "approve" && (command.access.useWake || command.access.usePush)) {
          localLinks.push({ peer: studio, version: 1, access: command.access });
        }
        writes.push(body);
        return { status: 200, body: { status: "saved", version: 1 } };
      },
    };
    vi.spyOn(transports, "remoteTransportFor").mockReturnValue({
      hostId: id,
      authenticatedFetch: async (input) => {
        expect(input.path).toBe("/api/remote/devices/computer-links");
        const body = JSON.parse(String(input.body));
        if (body.kind === "inspect") {
          if (entry === "Settings" && body.includeRouteStatus)
            return new Response(null, { status: 400 });
          if (entry === "routes") {
            const link = {
              peer: laptop,
              version: 4,
              access: {
                incoming: "view",
                outgoing: true,
                projects: "all",
                sendMoves: false,
                receiveMoves: false,
              },
              routing: {
                version: 2,
                manual: false,
                paths: [
                  { origin: laptop.origin, state: "untried" },
                  { origin: "https://100.64.0.1:13774", state: "standby" },
                ],
              },
            };
            return Response.json({ endpoint: studio, links: [link], projects: [] });
          }
          if (entry === "Move") {
            if (body.includeRoutes) return new Response(null, { status: 400 });
            const { routes: _routes, ...legacy } = studio;
            return Response.json({ endpoint: legacy, links: [], projects: [] });
          }
          const links =
            entry === "phone notifications"
              ? [
                  {
                    peer: {
                      ...laptop,
                      id: "33333333-3333-4333-8333-333333333333",
                      name: "Office",
                      fingerprint: "e".repeat(64),
                    },
                    version: 2,
                    access: {
                      incoming: "off",
                      outgoing: false,
                      projects: "all",
                      sendMoves: false,
                      receiveMoves: false,
                      usePush: true,
                    },
                  },
                ]
              : [];
          return Response.json({ endpoint: studio, links, projects: [] });
        }
        writes.push(body);
        return Response.json({ status: "refused", message: "Access changed." }, { status: 409 });
      },
    });
    render(
      <HostFederationStackContext.Provider
        value={{ registry, storage, deviceKeyStore, transports, cache, lifecycle }}
      >
        {entry === "Move" ? (
          <MoveLinkReview
            hub={hub}
            available={[]}
            onReady={() => {
              throw new Error("Partial link");
            }}
          />
        ) : (
          <MachineConnectionsMap hub={hub} />
        )}
      </HostFederationStackContext.Provider>,
    );
    if (entry === "Move") {
      await user.click(screen.getByRole("button", { name: "Allow moves to Studio…" }));
      expect(writes).toEqual([]);
      await user.click(await screen.findByRole("button", { name: "Approve link" }));
      expect(await screen.findByText(/Access changed/)).toBeVisible();
      for (const write of writes) expect(write).not.toHaveProperty("peer.routes");
      expect(writes).toMatchObject([
        { access: { incoming: "off", outgoing: true, sendMoves: true } },
        { access: { incoming: "off", outgoing: false, receiveMoves: true } },
      ]);
      return;
    }
    await user.click(screen.getByRole("button", { name: "List" }));
    await user.click(screen.getByRole("button", { name: "Link This computer with Studio" }));
    const approve = await screen.findByRole("button", { name: "Approve link" });
    expect(screen.getByText(/100\.64\.0\.2:13774/)).toBeVisible();
    if (entry === "routes") {
      await user.click(screen.getByLabelText("Allow memory sync"));
      await user.click(screen.getByText("Routes from Studio to Laptop"));
      await user.click(screen.getByRole("button", { name: "Move " + laptop.origin + " down" }));
      expect(await screen.findByText(/Access changed/)).toBeVisible();
      expect(screen.getByLabelText("Allow memory sync")).toBeChecked();
      expect(screen.queryByText("Manual order")).toBeNull();
      expect(writes).toEqual([
        {
          kind: "order-routes",
          id: laptop.id,
          expectedVersion: 4,
          expectedOrderVersion: 2,
          order: ["https://100.64.0.1:13774", laptop.origin],
        },
      ]);
      return;
    }
    if (entry === "sign-in requests") {
      await chooseSelectFieldOption(
        user,
        screen.getByRole("combobox", { name: "Access from Laptop to Studio" }),
        "Thread reads and actions off",
      );
      expect(approve).toBeDisabled();
      await user.click(screen.getByLabelText("Allow Laptop to ask Studio to sign in"));
      await user.click(approve);
      expect(await screen.findByText(/Access changed/)).toBeVisible();
      expect(writes).toMatchObject([
        { access: { incoming: "off", outgoing: false, requestSignIn: true } },
        { access: { incoming: "off", outgoing: false, receiveSignIn: true } },
      ]);
      expect(writes[0]).not.toHaveProperty("access.receiveSignIn");
      expect(writes[1]).not.toHaveProperty("access.requestSignIn");
      return;
    }
    if (entry === "setup") {
      await chooseSelectFieldOption(
        user,
        screen.getByRole("combobox", { name: "Access from Laptop to Studio" }),
        "Thread reads and actions off",
      );
      expect(approve).toBeDisabled();
      await user.click(screen.getByLabelText("Allow Laptop to offer setup to Studio"));
      expect(
        screen.queryByLabelText(/Automatically install untrusted plugins/),
      ).not.toBeInTheDocument();
      await user.click(screen.getByLabelText("Automatically add agent profiles from Laptop"));
      await user.click(approve);
      expect(await screen.findByText(/Access changed/)).toBeVisible();
      expect(writes).toMatchObject([
        { access: { incoming: "off", outgoing: false, offerSetup: true } },
        {
          access: {
            incoming: "off",
            outgoing: false,
            receiveSetup: true,
            autoApplySetup: ["agent-profile"],
          },
        },
      ]);
      expect(writes[0]).not.toHaveProperty("access.receiveSetup");
      expect(writes[1]).not.toHaveProperty("access.offerSetup");
      return;
    }
    if (entry === "phone notifications") {
      const viaStudio = { name: "Phone notifications from Laptop via Studio" };
      const choice = screen.getByRole("combobox", viaStudio);
      expect(choice).toHaveTextContent("Off");
      expect(
        screen.getByRole("combobox", { name: "Phone notifications from Studio via Laptop" }),
      ).toBeDisabled();
      expect(screen.getByText(/Studio already uses Office/)).toBeVisible();
      await chooseSelectFieldOption(
        user,
        screen.getByRole("combobox", { name: "Access from Laptop to Studio" }),
        "Thread reads and actions off",
      );
      expect(approve).toBeDisabled();
      await chooseSelectFieldOption(user, choice, "Send via Studio");
      expect(screen.getByText(/phone token/i)).toHaveTextContent(/Studio.*own credentials/);
      expect(screen.getByText(/phone token/i)).toHaveTextContent(/only if.*unsent/i);
      expect(writes).toEqual([]);
      await user.click(approve);
      expect(await screen.findByText(/Access changed/)).toBeVisible();
      expect(writes).toMatchObject([
        { access: { incoming: "off", outgoing: false, usePush: true } },
        { access: { incoming: "off", outgoing: false, offerPush: true } },
      ]);
      expect(writes[0]).not.toHaveProperty("access.offerPush");
      expect(writes[1]).not.toHaveProperty("access.usePush");
      const partial = await screen.findByRole("combobox", viaStudio);
      expect(partial).toHaveTextContent("Different choices");
      await chooseSelectFieldOption(user, partial, "Off");
      await user.click(screen.getByLabelText("Allow memory sync"));
      writes.length = 0;
      await user.click(screen.getByRole("button", { name: "Approve link" }));
      expect(await screen.findByText(/Access changed/)).toBeVisible();
      expect(writes).toHaveLength(2);
      for (const write of writes) {
        expect(write).toHaveProperty("access.syncMemory", true);
        expect(write).not.toHaveProperty("access.offerPush");
        expect(write).not.toHaveProperty("access.usePush");
      }
      return;
    }
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Inactivity limit on Studio" }),
      "7 days without use",
    );
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Expiry on Studio" }),
      "24 hours",
    );
    expect(writes).toEqual([]);
    await user.click(approve);
    expect(await screen.findByText(/Access changed/)).toBeVisible();
    expect(writes).toEqual([
      expect.objectContaining({
        peer: studio,
        access: expect.objectContaining({ incoming: "off", outgoing: true, sendMoves: false }),
      }),
      expect.objectContaining({
        peer: laptop,
        access: expect.objectContaining({
          incoming: "view",
          inactivityDays: 7,
          expiresAt: expect.any(String),
          outgoing: false,
          receiveMoves: false,
        }),
      }),
    ]);
    for (const write of writes) {
      expect(write).not.toHaveProperty("access.syncMemory");
      expect(write).not.toHaveProperty("access.offerUsage");
      expect(write).not.toHaveProperty("access.useUsage");
      expect(write).not.toHaveProperty("access.offerWake");
      expect(write).not.toHaveProperty("access.useWake");
      expect(write).not.toHaveProperty("access.offerPush");
      expect(write).not.toHaveProperty("access.usePush");
    }
    expect(screen.queryByText("Computers linked.")).toBeNull();
    writes.length = 0;
    await user.click(await screen.findByLabelText("Share plan limits from Studio with Laptop"));
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Access from Laptop to Studio" }),
      "Thread reads and actions off",
    );
    await user.click(screen.getByRole("button", { name: "Approve link" }));
    expect(await screen.findByText(/Access changed/)).toBeVisible();
    expect(writes).toMatchObject([
      { access: { incoming: "off", outgoing: false, useUsage: true } },
      { access: { incoming: "off", outgoing: false, offerUsage: true } },
    ]);
    expect(writes[0]).not.toHaveProperty("access.offerUsage");
    expect(writes[1]).not.toHaveProperty("access.useUsage");
    writes.length = 0;
    await user.click(await screen.findByLabelText("Allow memory sync"));
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Access from Laptop to Studio" }),
      "Thread reads and actions off",
    );
    await user.click(screen.getByRole("button", { name: "Approve link" }));
    expect(await screen.findByText(/Access changed/)).toBeVisible();
    expect(writes).toMatchObject([
      { access: { incoming: "off", outgoing: false, syncMemory: true } },
      { access: { incoming: "off", outgoing: false, syncMemory: true } },
    ]);
    writes.length = 0;
    await user.click(await screen.findByLabelText("Allow thread moves to Studio"));
    await user.click(await screen.findByLabelText("Allow thread moves to Laptop"));
    expect(screen.queryByLabelText("Send checkpoints to Laptop")).toBeNull();
    expect(screen.getByLabelText("Send checkpoints to Studio")).not.toBeChecked();
    const keep = screen.getByLabelText("Keep checkpoints from Studio");
    expect(keep).not.toBeChecked();
    await user.click(keep);
    expect(keep).toBeChecked();
    const phone = screen.getByRole("combobox", { name: "Confirm incoming moves on Laptop" });
    await chooseSelectFieldOption(user, phone, "My phone");
    expect(keep).toBeDisabled();
    expect(keep).not.toBeChecked();
    expect(screen.getByText("Checkpoints are off while phone confirmation is on.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Approve link" }));
    expect(await screen.findByText(/Access changed/)).toBeVisible();
    expect(writes).toMatchObject([
      {
        access: {
          incoming: "off",
          sendMoves: true,
          movePhone: "22550000-0000-4000-8000-000000000002",
        },
      },
      { access: { incoming: "view", receiveMoves: true } },
    ]);
    writes.length = 0;
    const reminders = { name: "Automation reminders from Studio to Laptop" };
    const choice = await screen.findByRole("combobox", reminders);
    expect(choice).toHaveTextContent("Off");
    await chooseSelectFieldOption(user, choice, "Send a reminder");
    expect(screen.getByText(/Laptop shares its next run times/)).toBeVisible();
    expect(screen.queryByText(/hardware address/)).toBeNull();
    await chooseSelectFieldOption(user, choice, "Wake on LAN and remind");
    expect(screen.getByText(/hardware address/)).toHaveTextContent(/same local network/);
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Access from Laptop to Studio" }),
      "Thread reads and actions off",
    );
    expect(writes).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Approve link" }));
    expect(await screen.findByText(/Access changed/)).toBeVisible();
    expect(writes).toMatchObject([
      { access: { incoming: "off", outgoing: false, useWake: "lan" } },
      { access: { incoming: "off", outgoing: false, offerWake: "lan" } },
    ]);
    expect(writes[0]).not.toHaveProperty("access.offerWake");
    expect(writes[1]).not.toHaveProperty("access.useWake");
    const partial = await screen.findByRole("combobox", reminders);
    expect(partial).toHaveTextContent("Different choices");
    await chooseSelectFieldOption(user, partial, "Off");
    await user.click(screen.getByLabelText("Allow memory sync"));
    writes.length = 0;
    await user.click(screen.getByRole("button", { name: "Approve link" }));
    expect(await screen.findByText(/Access changed/)).toBeVisible();
    expect(writes).toHaveLength(2);
    for (const write of writes) {
      expect(write).not.toHaveProperty("access.useWake");
      expect(write).not.toHaveProperty("access.offerWake");
    }
  });

  it("disconnects this window in Map and reconnects in List without forgetting the pairing", async () => {
    const user = userEvent.setup();
    const storage = createInMemoryClientHostRegistryStorage();
    const registry = createClientHostRegistry(storage);
    const deviceKeyStore = createInMemoryDeviceKeyStore();
    const bridge = await readyPairedBridge([]);
    const transports = createHostFederationTransports({
      registry,
      deviceKeyStore,
      factory: { createRemoteBridge: () => bridge },
    });
    const cache = createHostReadModelCache();
    const lifecycle = createHostFederationLifecycle({
      registry,
      deviceKeyStore,
      transports,
      cache,
    });
    const hostId = decodeHostId(HOST_ID);
    await registry.upsertRemote({
      hostId,
      kind: "remote",
      displayName: "Studio",
      origin: ORIGIN,
      enabled: true,
      credential: {
        keyId: "key-1",
        credentialGeneration: 1,
        hostKeyFingerprint: "a".repeat(64),
        deviceId: "device-1",
      },
    });
    await lifecycle.sync();
    const { unmount } = render(
      <HostFederationStackContext.Provider
        value={{ registry, storage, deviceKeyStore, transports, cache, lifecycle }}
      >
        <MachineConnectionsMap />
      </HostFederationStackContext.Provider>,
    );
    try {
      await waitFor(() => expect(transports.remoteTransportFor(hostId)).toBeDefined());
      const disconnect = { name: "Disconnect from Studio in this window" };
      await user.click(await screen.findByRole("button", { name: "Show details of Studio" }));
      await user.click(await screen.findByRole("button", disconnect));
      await act(() => lifecycle.sync());
      expect(transports.remoteTransportFor(hostId)).toBeUndefined();
      expect(await registry.get(hostId)).toMatchObject({ enabled: true, origin: ORIGIN });
      await user.click(screen.getByRole("button", { name: "List" }));
      const reconnect = screen.getByRole("button", { name: "Reconnect to Studio" });
      reconnect.focus();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(transports.remoteTransportFor(hostId)).toBeDefined());
      expect(screen.getByRole("button", disconnect)).toBeVisible();
    } finally {
      unmount();
      lifecycle.dispose?.();
      bridge.disconnect();
    }
  });

  it("retries only the chosen computer and explains when a new pairing is needed", async () => {
    const user = userEvent.setup();
    const storage = createInMemoryClientHostRegistryStorage();
    const registry = createClientHostRegistry(storage);
    const deviceKeyStore = createInMemoryDeviceKeyStore();
    const transports = createHostFederationTransports({ registry, deviceKeyStore });
    const cache = createHostReadModelCache();
    const lifecycle = createHostFederationLifecycle({
      registry,
      deviceKeyStore,
      transports,
      cache,
    });
    const laptop = decodeHostId("11111111-1111-4111-8111-111111111111");
    vi.spyOn(lifecycle, "list").mockReturnValue([
      {
        hostId: laptop,
        kind: "remote",
        displayName: "Laptop",
        state: "stale",
        health: "stale",
        actions: { canReconnect: true, canRemove: true, canRevoke: false },
      },
      {
        hostId: decodeHostId("22222222-2222-4222-8222-222222222222"),
        kind: "remote",
        displayName: "Studio",
        state: "unauthorized",
        health: "unauthorized",
        reasonCode: "host-changed",
        actions: { canReconnect: false, canRemove: true, canRevoke: false },
      },
    ]);
    const reconnect = vi.spyOn(lifecycle, "reconnect").mockResolvedValue({
      ok: false,
      hostId: laptop,
      reason: "Laptop is unreachable.",
    });
    render(
      <HostFederationStackContext.Provider
        value={{ registry, storage, deviceKeyStore, transports, cache, lifecycle }}
      >
        <MachineConnectionsMap />
      </HostFederationStackContext.Provider>,
    );
    expect(screen.getByText(/identity changed/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reconnect to Studio" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reconnect to Laptop" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "List" }));
    expect(reconnect).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Reconnect to Laptop" }));
    expect(reconnect).toHaveBeenCalledExactlyOnceWith(laptop);
    expect(await screen.findByText("Laptop is unreachable.")).toBeVisible();
    expect(screen.getByText(/identity changed/)).toBeVisible();
  });

  it("finds computers by name or address and preserves the selected pair between views", async () => {
    const user = userEvent.setup();
    const { hub, calls } = hubBridge();
    render(<MachineConnectionsMap fixture={FIXTURE} hub={hub} />);

    const search = screen.getByRole("searchbox", { name: "Find a computer" });
    await user.type(search, "office");
    expect(screen.queryByLabelText("Studio map node")).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select Office Mac" }));
    await user.clear(search);
    await user.type(search, "102.105");
    await user.click(screen.getByRole("button", { name: "List" }));
    const list = screen.getByRole("list", { name: "Connections list" });
    expect(list).not.toHaveTextContent("Office Mac");
    await user.click(within(list).getByRole("checkbox", { name: "Select Studio" }));
    await user.click(screen.getByRole("button", { name: "Link selected (2)" }));
    expect(screen.getByRole("region", { name: "Planned computer links" })).toHaveTextContent(
      "Office Mac ↔ Studio",
    );
    expect(calls).toEqual([]);
    await user.clear(search);
    await user.type(search, "missing host");
    expect(screen.getByText("No matching computers")).toBeVisible();
    await user.clear(search);
    await user.click(screen.getByRole("button", { name: "Map" }));
    expect(screen.getByRole("checkbox", { name: "Select Studio" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Office Mac" })).toBeChecked();
  });

  it("shows LAN, Tailscale, hub-introduced, waiting confirmation, unconfirmed, offline, and unmeasured peer labels", () => {
    render(<MachineConnectionsMap fixture={FIXTURE} />);

    const diagram = screen.getByRole("region", { name: "Computer connections diagram" });
    expect(within(diagram).getByLabelText("Mac mini map node")).toHaveTextContent(
      "Remote access · Tailscale",
    );
    const office = within(diagram).getByLabelText("Office Mac map node");
    expect(office).toHaveTextContent("Connected over LAN");
    expect(office).not.toHaveTextContent("Paired by you");
    fireEvent.click(within(office).getByRole("button", { name: "Show details of Office Mac" }));
    expect(office).toHaveTextContent("Paired by you");
    expect(office).toHaveTextContent("https://192.168.1.40:8443");
    fireEvent.click(within(office).getByRole("button", { name: "Hide details of Office Mac" }));
    expect(office).not.toHaveTextContent("Paired by you");
    const studio = within(diagram).getByLabelText("Studio map node");
    expect(studio).toHaveTextContent("Connected over Tailscale");
    fireEvent.click(within(studio).getByRole("button", { name: "Show details of Studio" }));
    expect(studio).toHaveTextContent("Introduced by the hub");
    expect(within(diagram).getByLabelText("Mini PC map node")).toHaveTextContent(
      "Waiting for that computer to confirm you",
    );
    expect(within(diagram).getByLabelText("Guest Box map node")).toHaveTextContent(
      "Unconfirmed member",
    );
    expect(within(diagram).getByLabelText("Travel Laptop map node")).toHaveTextContent(
      "Not connected",
    );

    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const list = screen.getByRole("list", { name: "Connections list" });
    expect(list).toHaveTextContent("Paired by you · LAN · Connected");
    expect(list).toHaveTextContent("Both in the hub (from roster; not a measured connection)");
  });

  it("draws one stop for each path, with a line to every computer it leads to", async () => {
    const user = userEvent.setup();
    const { container } = render(<MachineConnectionsMap fixture={SEVERAL_PATHS} />);
    const stops = screen.getByRole("list", { name: "Paths to your computers" });
    expect(
      within(stops)
        .getAllByRole("listitem")
        .map((stop) => stop.textContent),
    ).toEqual(["LAN", "TailscaleStandby", "Octant Connect"]);
    const lines = (kind: string) =>
      [...container.querySelectorAll<SVGPathElement>(`path[data-line="${kind}"]`)]
        .map(({ dataset }) =>
          [dataset.path, dataset.computer, dataset.state].filter(Boolean).join(" "),
        )
        .toSorted();
    expect(lines("trunk")).toEqual(["connect in-use", "lan in-use", "tailscale standby"]);
    expect(lines("branch")).toEqual([
      "connect away in-use",
      "connect home standby",
      "lan away offline",
      "lan home in-use",
      "tailscale away offline",
      "tailscale home standby",
    ]);
    // At rest only the lines in use are drawn; the rest wait for their card.
    const drawn = () =>
      [...container.querySelectorAll<SVGPathElement>('path[data-line][data-shown="true"]')]
        .map(({ dataset }) => [dataset.path, dataset.computer ?? "trunk"].join(" "))
        .toSorted();
    const inUse = ["connect away", "connect trunk", "lan home", "lan trunk"];
    expect(drawn()).toEqual(inUse);
    const home = screen.getByLabelText("Home Mac map node");
    fireEvent.pointerEnter(home);
    expect(drawn()).toEqual(
      [...inUse, "connect home", "tailscale home", "tailscale trunk"].toSorted(),
    );
    expect(
      container.querySelector('path[data-computer="away"][data-path="connect"]'),
    ).toHaveAttribute("data-dim", "true");
    fireEvent.pointerLeave(home);
    expect(drawn()).toEqual(inUse);
    const tailscale = within(stops).getByRole("listitem", {
      name: "Tailscale: Home Mac standby, Away Mac offline",
    });
    act(() => screen.getByRole("checkbox", { name: "Select Laptop" }).focus());
    document.documentElement.dataset.octantInput = "keyboard";
    await user.tab();
    await user.tab();
    delete document.documentElement.dataset.octantInput;
    expect(tailscale).toHaveFocus();
    expect(drawn()).toEqual(
      [...inUse, "tailscale away", "tailscale home", "tailscale trunk"].toSorted(),
    );
    act(() => tailscale.blur());
    expect(drawn()).toEqual(inUse);
    const away = screen.getByLabelText("Away Mac map node");
    expect(away).toHaveTextContent("Connected through Octant Connect");
    fireEvent.click(within(away).getByRole("button", { name: "Show details of Away Mac" }));
    expect(
      within(screen.getByRole("list", { name: "Paths to Away Mac" }))
        .getAllByRole("listitem")
        .map((way) => way.textContent),
    ).toEqual(["LANOffline", "TailscaleOffline", "Octant ConnectIn use"]);

    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.getByRole("list", { name: "Connections list" })).toHaveTextContent(
      "Paired by you · LAN · Connected · Standby: Tailscale, Octant Connect",
    );
  });

  it("draws a computer's other paths on a tap, until a second tap or a press elsewhere", async () => {
    const user = userEvent.setup();
    const { container } = render(<MachineConnectionsMap fixture={SEVERAL_PATHS} />);
    const otherPaths = () =>
      [
        ...container.querySelectorAll<SVGPathElement>(
          'path[data-line="branch"][data-shown="true"]:not([data-state="in-use"])',
        ),
      ]
        .map(({ dataset }) => `${dataset.path} ${dataset.computer}`)
        .toSorted();
    const tap = (target: Element) => user.pointer({ keys: "[TouchA]", target });
    const home = screen.getByLabelText("Home Mac map node");
    const title = screen.getByRole("heading", { name: "Connections" });
    const ofHome = ["connect home", "tailscale home"];
    expect(screen.getByText("Choose a computer to see its other paths")).toBeVisible();
    expect(otherPaths()).toEqual([]);
    await tap(home);
    expect(otherPaths()).toEqual(ofHome);
    await tap(home);
    expect(otherPaths()).toEqual([]);
    await tap(home);
    await tap(title);
    expect(otherPaths()).toEqual([]);

    // The name selects the computer as well, and the two go together.
    const selected = within(home).getByRole("checkbox", { name: "Select Home Mac" });
    await tap(home);
    await tap(within(home).getByText("Home Mac"));
    expect(selected).toBeChecked();
    expect(otherPaths()).toEqual(ofHome);
    await tap(within(home).getByText("Home Mac"));
    expect(selected).not.toBeChecked();
    expect(otherPaths()).toEqual([]);

    // The card's own button opens the details and leaves the lines to read beside them.
    await tap(home);
    await tap(within(home).getByRole("button", { name: "Show details of Home Mac" }));
    expect(screen.getByRole("list", { name: "Paths to Home Mac" })).toBeVisible();
    expect(otherPaths()).toEqual(ofHome);

    await tap(screen.getByRole("listitem", { name: /^Tailscale:/ }));
    expect(otherPaths()).toEqual(["tailscale away", "tailscale home"]);
    await user.click(title);
    expect(otherPaths()).toEqual([]);
  });

  it.each([
    [
      "tapped",
      async (home: HTMLElement) => {
        await userEvent.setup().pointer({ keys: "[TouchA]", target: home });
      },
    ],
    [
      "pointed at",
      async (home: HTMLElement) => {
        fireEvent.pointerEnter(home);
      },
    ],
    [
      "reached by keyboard",
      async (home: HTMLElement) => {
        document.documentElement.dataset.octantInput = "keyboard";
        act(() => within(home).getByRole("checkbox").focus());
        delete document.documentElement.dataset.octantInput;
      },
    ],
  ] as const)(
    "dims no line for a computer that was %s and has left the map",
    async (_way, trace) => {
      const { container, rerender } = render(<MachineConnectionsMap fixture={SEVERAL_PATHS} />);
      const lines = () =>
        [...container.querySelectorAll<SVGPathElement>('path[data-line][data-shown="true"]')]
          .map(({ dataset }) =>
            [dataset.path, dataset.computer ?? "trunk", dataset.dim === "true" && "dimmed"]
              .filter(Boolean)
              .join(" "),
          )
          .toSorted();
      const away = ["connect away", "connect trunk"];
      const ofHome = [
        "connect away dimmed",
        "connect home",
        "connect trunk",
        "lan home",
        "lan trunk",
        "tailscale home",
        "tailscale trunk",
      ];
      await trace(screen.getByLabelText("Home Mac map node"));
      expect(lines()).toEqual(ofHome);

      // Left out by the search, with the pointer and the focus where they were.
      const search = screen.getByRole("searchbox", { name: "Find a computer" });
      fireEvent.change(search, { target: { value: "away" } });
      expect(screen.queryByLabelText("Home Mac map node")).toBeNull();
      expect(lines()).toEqual(away);

      // Back on the map, it is traced again only when someone asks for it.
      fireEvent.change(search, { target: { value: "" } });
      expect(lines()).toEqual([...away, "lan home", "lan trunk"]);
      await trace(screen.getByLabelText("Home Mac map node"));
      expect(lines()).toEqual(ofHome);
      // Removed.
      rerender(
        <MachineConnectionsMap
          fixture={{ ...SEVERAL_PATHS, registry: SEVERAL_PATHS.registry.slice(0, 1) }}
        />,
      );
      expect(screen.queryByLabelText("Home Mac map node")).toBeNull();
      expect(lines()).toEqual(away);
    },
  );

  it("dims no line for a path that has left the map", async () => {
    const user = userEvent.setup();
    const { container } = render(<MachineConnectionsMap fixture={SEVERAL_PATHS_AND_LAN} />);
    const dimmed = () => container.querySelectorAll('path[data-line][data-dim="true"]').length;
    await user.pointer({
      keys: "[TouchA]",
      target: screen.getByRole("listitem", { name: /^Tailscale:/ }),
    });
    expect(dimmed()).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a computer" }), {
      target: { value: "Desk" },
    });
    expect(screen.queryByRole("listitem", { name: /^Tailscale:/ })).toBeNull();
    expect(dimmed()).toBe(0);
  });

  it("starts direct pairing when dragging this computer onto a hub-introduced member", async () => {
    const user = userEvent.setup();
    const onStartDirectPairing = vi.fn();
    render(<MachineConnectionsMap fixture={FIXTURE} onStartDirectPairing={onStartDirectPairing} />);

    const localNode = screen.getByLabelText("Mac mini map node");
    const studioNode = screen.getByLabelText("Studio map node");
    fireEvent.dragStart(localNode);
    fireEvent.dragOver(studioNode);
    fireEvent.drop(studioNode);

    const planRegion = screen.getByRole("region", { name: "Planned computer links" });
    expect(planRegion).toHaveTextContent("Mac mini ↔ Studio");
    await user.click(within(planRegion).getByRole("button", { name: "Pair with Studio" }));
    expect(onStartDirectPairing).toHaveBeenCalledWith(
      expect.objectContaining({ id: "member-studio", displayName: "Studio" }),
    );
  });

  it("keeps a direct pairing independent even on an existing hub", () => {
    const { hub, calls } = hubBridge();
    render(<MachineConnectionsMap fixture={FIXTURE} hub={hub} />);

    const localNode = screen.getByLabelText("Mac mini map node");
    const lanNode = screen.getByLabelText("Office Mac map node");
    fireEvent.dragStart(localNode);
    fireEvent.dragOver(lanNode);
    fireEvent.drop(lanNode);

    const planRegion = screen.getByRole("region", { name: "Planned computer links" });
    expect(planRegion).toHaveTextContent("already paired directly");
    expect(calls).toEqual([]);
  });

  it("never starts a remote join when dragging between two other computers", () => {
    const { hub, calls } = hubBridge();
    const onStartDirectPairing = vi.fn();
    render(
      <MachineConnectionsMap
        fixture={FIXTURE}
        hub={hub}
        onStartDirectPairing={onStartDirectPairing}
      />,
    );

    const studioNode = screen.getByLabelText("Studio map node");
    const lanNode = screen.getByLabelText("Office Mac map node");
    fireEvent.dragStart(studioNode);
    fireEvent.dragOver(lanNode);
    fireEvent.drop(lanNode);

    const planRegion = screen.getByRole("region", { name: "Planned computer links" });
    expect(planRegion).toHaveTextContent("Pair each computer directly to review this link.");
    expect(within(planRegion).queryByRole("button")).toBeNull();
    expect(calls).toEqual([]);
    expect(onStartDirectPairing).not.toHaveBeenCalled();
  });

  it("lists per-pair flows for multi-selected machines and offers a keyboard-accessible list equivalent", async () => {
    const user = userEvent.setup();
    render(<MachineConnectionsMap fixture={FIXTURE} />);

    await user.click(screen.getByRole("checkbox", { name: "Select Mac mini" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Studio" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Office Mac" }));
    await user.click(screen.getByRole("button", { name: "Link selected (3)" }));

    const planRegion = screen.getByRole("region", { name: "Planned computer links" });
    expect(planRegion).toHaveTextContent("Mac mini ↔ Office Mac");
    expect(planRegion).toHaveTextContent("Mac mini ↔ Studio");
    expect(planRegion).toHaveTextContent("Studio ↔ Office Mac");

    // Keyboard list equivalent reaches the same linking panel without dragging.
    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByRole("region", { name: "Planned computer links" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const list = screen.getByRole("list", { name: "Connections list" });
    await user.click(within(list).getByRole("button", { name: "Link Mac mini with Studio" }));
    expect(screen.getByRole("region", { name: "Planned computer links" })).toHaveTextContent(
      "Pair Mac mini directly with Studio",
    );
  });

  it("does not mark the hub as an unconfirmed peer on a spoke and reloads when hubRevision changes", async () => {
    let statusCalls = 0;
    const hub = {
      hubAdministrationRequest: async (operation: string) => {
        if (operation !== "status") return { status: 404, body: {} };
        statusCalls += 1;
        return {
          status: 200,
          body: {
            hub: { enabled: false },
            spoke: {
              membership: "member",
              acceptedMemberIds: ["member-peer-1"],
              heldMembers: [],
              roster: {
                roster: {
                  members: [
                    {
                      memberId: "member-hub",
                      name: "Main Hub",
                      role: "hub",
                      addresses: ["100.64.0.1"],
                      port: 49152,
                    },
                    {
                      memberId: "member-spoke",
                      name: "This Laptop",
                      role: "spoke",
                      addresses: ["100.64.0.2"],
                      port: 49152,
                    },
                    {
                      memberId: "member-peer-2",
                      name: "Unconfirmed Peer",
                      role: "spoke",
                      addresses: ["100.64.0.3"],
                      port: 49152,
                    },
                  ],
                },
              },
            },
          },
        };
      },
    };

    const { rerender } = render(
      <MachineConnectionsMap
        hub={hub}
        hubRevision={0}
        listenerStatus={{
          enabled: true,
          state: "ready",
          hostname: "100.64.0.2",
          port: 49152,
          origin: "https://100.64.0.2:49152",
          certificateSource: "self-made",
          exposureClass: "tailscale",
          certificateFingerprint: null,
          certificateReady: true,
          tlsPin: null,
        }}
      />,
    );
    // The view switch appears once the roster names another computer.
    fireEvent.click(await screen.findByRole("button", { name: "List" }));
    const list = screen.getByRole("list", { name: "Connections list" });
    await vi.waitFor(() => {
      const hubItem = within(list)
        .getAllByRole("listitem")
        .find((item) => item.textContent?.includes("Main Hub"));
      expect(hubItem).toBeDefined();
      expect(hubItem).not.toHaveTextContent("Unconfirmed member");
      const peerItem = within(list)
        .getAllByRole("listitem")
        .find((item) => item.textContent?.includes("Unconfirmed Peer"));
      expect(peerItem).toHaveTextContent("Unconfirmed member");
    });
    expect(statusCalls).toBe(1);

    rerender(
      <MachineConnectionsMap
        hub={hub}
        hubRevision={1}
        listenerStatus={{
          enabled: true,
          state: "ready",
          hostname: "100.64.0.2",
          port: 49152,
          origin: "https://100.64.0.2:49152",
          certificateSource: "self-made",
          exposureClass: "tailscale",
          certificateFingerprint: null,
          certificateReady: true,
          tlsPin: null,
        }}
      />,
    );
    await vi.waitFor(() => expect(statusCalls).toBe(2));
  });
});
