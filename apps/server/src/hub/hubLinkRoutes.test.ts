// What the hub may and may not do on a spoke, and what a stranger may not do
// on either. Host A is the hub, host B a spoke that joined it; A's identity key
// signs the requests, as A's own server would.

import { PERSONAL_MOVE_PATH } from "@octant/contracts/thread-move-requests";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { createHubMemberSenders } from "./memberSenders";
import { personalMoveTransport } from "./personalMoveTransport";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HUB_WAKE_MAX_SPOKES,
  HUB_WAKE_MAX_TIMES_PER_SPOKE,
  HubMemberId,
  PairedDeviceAlert,
  decodeComputerLinkCommand,
  decodeEventActor,
  decodeHubStandInHandback,
  decodeHubWakeCopy,
  encodeSignedHubRoster,
  type SignedHubRoster,
} from "@octant/contracts";
import { hubRosterSigningPayload } from "@octant/domain";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, signHubLinkRequest } from "./hubLink";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
import { createPinnedHubTransport } from "./pinnedHubTransport";
import { REMOTE_HUB_LINK_ROUTE_IDS, createRemoteRoutePolicy } from "../remoteRoutePolicy";
import { HUB_LINK_ROUTES, HUB_RELAY_TUNNEL_PREFIX } from "./hubLinkRoutes";
import { PEER_CREDENTIAL_ROUTE } from "./ownerCredentialCopy";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;
const decodeHubMemberId = Schema.decodeUnknownSync(HubMemberId);
const LISTENER_HOST = "100.101.102.103:8443";

async function joinedPair() {
  const network = new HubTestNetwork();
  const a = await startHubTestHost({
    name: "Mac mini",
    address: "100.101.102.103",
    network,
    cleanups,
  });
  const b = await startHubTestHost({
    name: "Laptop",
    address: "100.101.102.104",
    network,
    cleanups,
  });
  a.hub.enable(window);
  const minted = a.hub.mintJoinCode({ owner: false });
  if (minted.status !== "minted") throw new Error(minted.status);
  await b.spoke.startJoin({ code: minted.code });
  const [pending] = a.administration.listPendingPairings();
  if (pending === undefined) throw new Error("No pairing to approve.");
  a.administration.approvePairing({ ticketId: pending.ticketId });
  const joined = await b.spoke.finishJoin(window);
  if (joined.status !== "joined") throw new Error(JSON.stringify(joined));
  return { network, a, b };
}

/** A request to B's route handler, signed with `signer`'s identity key as `senderId`. */
function signedRequest(input: {
  readonly signer: HubTestHost;
  readonly senderId?: string;
  readonly recipient: HubTestHost;
  readonly method: "GET" | "PUT" | "POST";
  readonly path: string;
  readonly body?: string;
  readonly signedBody?: string;
  readonly now?: number;
}): Request {
  const body = input.body ?? "";
  const header = signHubLinkRequest({
    signHostPayload: input.signer.signHostPayload,
    senderMemberId: input.senderId ?? input.signer.hostId,
    recipientMemberId: input.recipient.hostId,
    method: input.method,
    path: input.path,
    body: input.signedBody ?? body,
    now: input.now ?? Date.now(),
  });
  return new Request(`${input.recipient.origin}${input.path}`, {
    method: input.method,
    headers: { [HUB_LINK_HEADER]: header, "content-type": "application/json" },
    ...(input.method === "GET" ? {} : { body }),
  });
}

/** A roster signed by the hub's own roster key, one sequence further on. */
function nextRoster(
  hub: HubTestHost,
  change: (roster: SignedHubRoster["roster"]) => SignedHubRoster["roster"],
) {
  const current = hub.hub.status().roster;
  if (current === undefined) throw new Error("The hub holds no roster.");
  return change({ ...current.roster, sequence: current.roster.sequence + 1 });
}

describe("the hub principal on a spoke", () => {
  it("resolves a request signed with the hub's key to the hub and nothing wider", async () => {
    const { a, b } = await joinedPair();

    const outcome = b.spoke.authenticateHub({
      header: signHubLinkRequest({
        signHostPayload: a.signHostPayload,
        senderMemberId: a.hostId,
        recipientMemberId: b.hostId,
        method: "GET",
        path: "/api/hub/status",
        body: "",
        now: Date.now(),
      }),
      method: "GET",
      path: "/api/hub/status",
      body: "",
    });

    expect(outcome).toEqual({ status: "hub", principal: { kind: "hub", memberId: a.hostId } });
  });

  it("accepts a newer roster only while the hub's Roster item is ticked", async () => {
    const { a, b } = await joinedPair();
    const roster = a.hub.status().roster;
    if (roster === undefined) throw new Error("No roster.");
    const body = JSON.stringify(encodeSignedHubRoster(roster));
    // The same roster the spoke already holds is not newer.
    const stale = await b.hubLink(
      signedRequest({ signer: a, recipient: b, method: "PUT", path: "/api/hub/roster", body }),
    );
    expect(stale?.status).toBe(409);
    expect(await stale?.json()).toEqual({ status: "refused", kind: "stale-sequence" });

    b.spoke.setGrant({ items: ["introduce", "owners"], actProjects: [] }, window);
    const refused = await b.hubLink(
      signedRequest({ signer: a, recipient: b, method: "PUT", path: "/api/hub/roster", body }),
    );
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toEqual({ status: "refused", kind: "item-not-granted" });

    b.spoke.setGrant({ items: ["roster"], actProjects: [] }, window);
    const removed = await a.hub.removeMember({ memberId: b.hostId }, window);
    expect(removed.status).toBe("removed");
    expect(b.spoke.status().membership).toBe("removed");
  });

  it("reads status only while the hub's Status item is ticked", async () => {
    const { a, b } = await joinedPair();
    const read = () =>
      b.hubLink(signedRequest({ signer: a, recipient: b, method: "GET", path: "/api/hub/status" }));

    const unticked = await read();
    expect(unticked?.status).toBe(403);
    expect(await unticked?.json()).toEqual({ status: "refused", kind: "item-not-granted" });

    b.spoke.setGrant({ items: ["roster", "status"], actProjects: [] }, window);
    const ticked = await read();
    expect(ticked?.status).toBe(200);
    expect(await ticked?.json()).toEqual({
      status: {
        memberId: b.hostId,
        name: "Laptop",
        serverBuildVersion: "0.1.0",
        rosterSequence: 2,
      },
    });
  });

  it("requires local opt-in, sends to one computer and keeps from several without phone confirmation", async () => {
    const network = new HubTestNetwork();
    const phone = { id: randomUUID(), name: "My phone" };
    const host = (name: string, address: string) =>
      startHubTestHost({ network, cleanups, name, address, movePhones: () => [phone] });
    const a = await host("Laptop", "100.101.102.103");
    const b = await host("Desktop", "100.101.102.104");
    const c = await host("Office", "100.101.102.105");
    const change = (peer: HubTestHost, extra: Record<string, unknown>, remote = false) => {
      const command = decodeComputerLinkCommand({
        kind: "approve",
        peer: peer.direct.endpoint(),
        expectedVersion: a.direct.permissionVersion(peer.hostId),
        access: {
          projects: "all",
          incoming: "view",
          outgoing: true,
          sendMoves: true,
          receiveMoves: true,
          ...extra,
        },
      });
      if (command.kind !== "approve") throw Error("Expected approval");
      return a.direct.change(
        command,
        decodeEventActor(
          remote
            ? { kind: "remote-device", actorId: phone.id, deviceId: phone.id }
            : { kind: "local-user", actorId: randomUUID() },
        ),
        () => true,
      );
    };
    expect((await change(b, {})).status).toBe("saved");
    expect(a.moves.canCheckpoint(b.hostId, "send")).toBe(false);
    expect(a.moves.canCheckpoint(b.hostId, "receive")).toBe(false);
    const both = { sendCheckpoints: true, receiveCheckpoints: true };
    expect(await change(b, both, true)).toMatchObject({
      status: "refused",
      message: "Change checkpoints from a window on this computer.",
    });
    for (const invalid of [
      { movePhone: phone.id },
      { incoming: "off" },
      { outgoing: false, sendMoves: false, sendCheckpoints: undefined },
      { sendMoves: false },
      { receiveMoves: false },
    ])
      expect((await change(b, { ...both, ...invalid })).status).toBe("refused");
    expect((await change(b, both)).status).toBe("saved");
    expect((await change(b, {}, true)).status).toBe("refused");
    expect((await change(c, both)).status).toBe("refused");
    expect((await change(c, { receiveCheckpoints: true })).status).toBe("saved");
    const restored = a.reopenLinks();
    expect(restored.senders.canCheckpoint(b.hostId, "send")).toBe(true);
    expect(restored.senders.canCheckpoint(c.hostId, "send")).toBe(false);
    for (const peer of [b, c])
      expect(restored.senders.canCheckpoint(peer.hostId, "receive")).toBe(true);
  });

  it("keeps the chosen phone across restart and lets only the destination window change it", async () => {
    const network = new HubTestNetwork();
    const phone = { id: randomUUID(), name: "My phone" };
    const target = await startHubTestHost({
      network,
      cleanups,
      name: "Desktop",
      address: "100.101.102.103",
      movePhones: () => [phone],
    });
    const source = await startHubTestHost({
      network,
      cleanups,
      name: "Laptop",
      address: "100.101.102.104",
    });
    const change = async (
      expectedVersion: number,
      movePhone: string | undefined,
      remote = false,
    ) => {
      const command = decodeComputerLinkCommand({
        kind: "approve",
        peer: source.direct.endpoint(),
        expectedVersion,
        access: {
          projects: "all",
          incoming: "off",
          outgoing: false,
          sendMoves: false,
          receiveMoves: true,
          ...(movePhone ? { movePhone } : {}),
        },
      });
      if (command.kind !== "approve") throw Error("Expected approval");
      return target.direct.change(
        command,
        decodeEventActor(
          remote
            ? { kind: "remote-device", actorId: phone.id, deviceId: phone.id }
            : { kind: "local-user", actorId: randomUUID() },
        ),
        () => true,
      );
    };
    expect(target.direct.inventory()).not.toHaveProperty("movePhones");
    expect(target.direct.inventory(true, true, true).movePhones).toEqual([phone]);
    expect((await change(0, randomUUID())).status).toBe("refused");
    expect((await change(0, phone.id, true)).status).toBe("refused");
    expect((await change(0, phone.id)).status).toBe("saved");
    expect((await change(1, undefined, true)).status).toBe("refused");
    for (let i = 0; i < 2; i++)
      expect(target.reopenLinks().movePhone(source.hostId)).toBe(phone.id);
    expect((await change(1, undefined)).status).toBe("saved");
    expect(target.reopenLinks().movePhone(source.hostId)).toBeUndefined();
  });

  async function approveUsage(
    host: HubTestHost,
    peer: HubTestHost,
    access: {
      readonly useUsage?: boolean;
      readonly offerUsage?: boolean;
      readonly incoming?: "view";
    },
  ) {
    const command = decodeComputerLinkCommand({
      kind: "approve",
      peer: peer.direct.endpoint(),
      expectedVersion: host.direct.inventory().links[0]?.version ?? 0,
      access: {
        incoming: "off",
        outgoing: false,
        projects: access.incoming ? "all" : [],
        sendMoves: false,
        receiveMoves: false,
        ...access,
      },
    });
    if (command.kind !== "approve") throw new Error("Missing link approval.");
    expect(
      await host.direct.change(
        command,
        decodeEventActor({ kind: "local-user", actorId: randomUUID() }),
        () => true,
      ),
    ).toMatchObject({ status: "saved" });
  }

  it("shares plan limits between independent computers only in the chosen direction and drops revoked readings", async () => {
    const network = new HubTestNetwork();
    const a = await startHubTestHost({
      name: "Studio",
      address: "100.101.102.103",
      network,
      cleanups,
    });
    const b = await startHubTestHost({
      name: "Laptop",
      address: "100.101.102.104",
      network,
      cleanups,
    });
    const read = () => a.hub.readMembersUsage();
    await approveUsage(a, b, { useUsage: true });
    await approveUsage(b, a, { incoming: "view" });
    expect(await read()).toMatchObject({ status: "read", members: [{ freshness: "refused" }] });
    expect(a.direct.inventory().links[0]).not.toHaveProperty("lastUsedAt");
    await approveUsage(b, a, { offerUsage: true });
    expect(await read()).toMatchObject({
      status: "read",
      members: [
        {
          memberId: b.hostId,
          name: "Laptop",
          through: "direct",
          freshness: "ready",
          limits: { entries: [expect.any(Object)] },
        },
      ],
    });
    for (const host of [a, b]) {
      expect(host.reopenLinks().inventory().links[0]).toHaveProperty("lastUsedAt");
      expect(host.direct.senders.listFullMembers()).toEqual([]);
    }
    expect(await b.hub.readMembersUsage()).toMatchObject({ status: "refused" });
    network.stop(b.address);
    expect(await read()).toMatchObject({
      members: [{ freshness: "stale", limits: { entries: [expect.any(Object)] } }],
    });
    network.start(b.address);
    await approveUsage(b, a, { incoming: "view" });
    expect(await read()).toMatchObject({ members: [{ freshness: "refused" }] });
    network.stop(b.address);
    expect(await read()).toEqual({
      status: "read",
      members: [
        { memberId: b.hostId, name: "Laptop", through: "direct", freshness: "unavailable" },
      ],
    });
  });

  it("drops cached plan limits when a different computer answers at the saved address", async () => {
    const network = new HubTestNetwork();
    const a = await startHubTestHost({
      name: "Studio",
      address: "100.101.102.103",
      network,
      cleanups,
    });
    const b = await startHubTestHost({
      name: "Laptop",
      address: "100.101.102.104",
      network,
      cleanups,
    });
    await approveUsage(a, b, { useUsage: true });
    await approveUsage(b, a, { offerUsage: true });
    expect(await a.hub.readMembersUsage()).toMatchObject({ members: [{ freshness: "ready" }] });
    await startHubTestHost({ name: "Replacement", address: b.address, network, cleanups });
    const expected = {
      status: "read",
      members: [
        { memberId: b.hostId, name: "Laptop", through: "direct", freshness: "unavailable" },
      ],
    };
    expect(await a.hub.readMembersUsage()).toEqual(expected);
    network.stop(b.address);
    expect(await a.hub.readMembersUsage()).toEqual(expected);
  });

  it("keeps an earlier membership grant from restoring usage after a direct decision", async () => {
    const { a, b } = await joinedPair();
    b.spoke.setGrant({ items: ["roster", "usage"], actProjects: [] }, window);
    expect(await a.hub.readMembersUsage()).toMatchObject({ members: [{ freshness: "ready" }] });
    await approveUsage(b, a, { incoming: "view" });
    expect(await a.hub.readMembersUsage()).toMatchObject({ members: [{ freshness: "refused" }] });
    await approveUsage(a, b, { incoming: "view" });
    expect(await a.hub.readMembersUsage()).toEqual({ status: "read", members: [] });
  });

  it("discards a verified reading when the local usage permission changes in flight", async () => {
    const network = new HubTestNetwork();
    let afterReply: (() => Promise<void>) | undefined;
    const a = await startHubTestHost({
      name: "Studio",
      address: "100.101.102.103",
      network,
      cleanups,
      hubTransport: (transport) => (target) => async (url, init) => {
        const response = await transport(target)(url, init);
        if (new URL(url).pathname === "/api/computers/usage") await afterReply?.();
        return response;
      },
    });
    const b = await startHubTestHost({
      name: "Laptop",
      address: "100.101.102.104",
      network,
      cleanups,
    });
    await approveUsage(a, b, { useUsage: true });
    await approveUsage(b, a, { offerUsage: true });
    afterReply = () => approveUsage(a, b, { incoming: "view" });
    expect(await a.hub.readMembersUsage()).toEqual({ status: "read", members: [] });
    expect(a.direct.inventory().links[0]).not.toHaveProperty("lastUsedAt");
    await approveUsage(a, b, { useUsage: true });
    network.stop(b.address);
    expect(await a.hub.readMembersUsage()).toMatchObject({
      members: [{ freshness: "unavailable" }],
    });
  });

  it("reads plan-limit readings only while the hub's Usage item is ticked, which no default grant ticks", async () => {
    const { a, b } = await joinedPair();
    const read = () =>
      b.hubLink(signedRequest({ signer: a, recipient: b, method: "GET", path: "/api/hub/usage" }));

    const byDefault = await read();
    expect(byDefault?.status).toBe(403);
    expect(await byDefault?.json()).toEqual({ status: "refused", kind: "item-not-granted" });

    b.spoke.setGrant({ items: ["roster", "status"], actProjects: [] }, window);
    expect((await read())?.status).toBe(403);

    b.spoke.setGrant({ items: ["roster", "usage"], actProjects: [] }, window);
    const ticked = await read();
    expect(ticked?.status).toBe(200);
    const body = (await ticked?.json()) as { readonly limits: { readonly entries: unknown[] } };
    expect(Object.keys(body)).toEqual(["limits"]);
    expect(body.limits.entries).toHaveLength(1);

    // A stranger's signature never reaches the readings, whatever the grant.
    const stranger = await startHubTestHost({
      name: "Stranger",
      address: "100.101.102.105",
      network: new HubTestNetwork(),
      cleanups,
    });
    const refused = await b.hubLink(
      signedRequest({ signer: stranger, recipient: b, method: "GET", path: "/api/hub/usage" }),
    );
    expect(refused?.status).toBe(401);
  });

  it("is refused a spoke's own administration and every product route over the listener", async () => {
    const { network, a, b } = await joinedPair();
    b.spoke.setGrant({ items: ["roster", "status", "act", "provision"], actProjects: [] }, window);
    const fetch = createPinnedHubTransport(network.network)({
      origin: b.origin,
      pin: b.listener.tlsPin ?? "",
    });
    const signed = (method: "GET" | "POST", path: string, body: string) => ({
      method,
      headers: {
        [HUB_LINK_HEADER]: signHubLinkRequest({
          signHostPayload: a.signHostPayload,
          senderMemberId: a.hostId,
          recipientMemberId: b.hostId,
          method,
          path,
          body,
          now: Date.now(),
        }),
        "content-type": "application/json",
      },
      ...(method === "GET" ? {} : { body }),
    });

    for (const [method, path] of [
      ["POST", "/api/desktop/hub/grant"],
      ["POST", "/api/desktop/hub/leave"],
      ["POST", "/api/desktop/hub/members/remove"],
      ["POST", "/api/desktop/hub/enable"],
      ["POST", "/api/code/board"],
      ["GET", "/api/host/resources"],
      ["POST", "/api/work/board"],
    ] as const) {
      const response = await fetch(`${b.origin}${path}`, signed(method, path, "{}"));
      expect(response.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
    }
    // None of it changed what the hub may do or whether it is still a member.
    expect(b.spoke.status().membership).toBe("member");
  });

  it("is refused once the spoke leaves, because it no longer holds the hub's key", async () => {
    const { a, b } = await joinedPair();
    await b.spoke.leave(window);

    const response = await b.hubLink(
      signedRequest({ signer: a, recipient: b, method: "GET", path: "/api/hub/status" }),
    );

    expect(response?.status).toBe(401);
    expect(await response?.json()).toEqual({ status: "refused", kind: "not-a-spoke" });
  });

  it("keeps a directly paired device's alert when the spoke leaves its hub", async () => {
    const { b } = await joinedPair();
    const alert = Schema.decodeUnknownSync(PairedDeviceAlert)({
      alertId: randomUUID(),
      deviceId: randomUUID(),
      name: "Ada's phone",
      deviceKeyFingerprint: "d".repeat(64),
      raisedAt: "2026-11-21T12:00:00.000Z",
    });
    b.state.save({ ...b.state.load(), pairedDeviceAlerts: [alert] });

    await b.spoke.leave(window);

    expect(b.state.load().link).toBeUndefined();
    expect(b.state.load().pairedDeviceAlerts).toEqual([alert]);
  });

  it("is not the hub when signed by another key, replayed, stale, or changed in flight", async () => {
    const { a, b } = await joinedPair();
    b.spoke.setGrant({ items: ["roster", "status"], actProjects: [] }, window);
    const stranger = await startHubTestHost({
      name: "Stranger",
      address: "100.101.102.105",
      network: new HubTestNetwork(),
      cleanups,
    });

    const forged = await b.hubLink(
      signedRequest({
        signer: stranger,
        senderId: a.hostId,
        recipient: b,
        method: "GET",
        path: "/api/hub/status",
      }),
    );
    expect(await forged?.json()).toEqual({ status: "refused", kind: "signature-invalid" });

    const unknown = await b.hubLink(
      signedRequest({ signer: stranger, recipient: b, method: "GET", path: "/api/hub/status" }),
    );
    expect(await unknown?.json()).toEqual({ status: "refused", kind: "unknown-sender" });

    const genuine = signedRequest({
      signer: a,
      recipient: b,
      method: "GET",
      path: "/api/hub/status",
    });
    expect((await b.hubLink(genuine.clone()))?.status).toBe(200);
    const replayed = await b.hubLink(genuine);
    expect(await replayed?.json()).toEqual({ status: "refused", kind: "replayed" });

    const stale = await b.hubLink(
      signedRequest({
        signer: a,
        recipient: b,
        method: "GET",
        path: "/api/hub/status",
        now: Date.now() - 10 * 60_000,
      }),
    );
    expect(await stale?.json()).toEqual({ status: "refused", kind: "stale" });

    const roster = a.hub.status().roster;
    if (roster === undefined) throw new Error("No roster.");
    const changed = await b.hubLink(
      signedRequest({
        signer: a,
        recipient: b,
        method: "PUT",
        path: "/api/hub/roster",
        body: JSON.stringify(encodeSignedHubRoster(roster)),
        signedBody: "{}",
      }),
    );
    expect(await changed?.json()).toEqual({ status: "refused", kind: "signature-invalid" });

    const unsigned = await b.hubLink(new Request(`${b.origin}/api/hub/status`, { method: "GET" }));
    expect(await unsigned?.json()).toEqual({ status: "refused", kind: "missing" });
  });

  it("never lets an older or equal roster replace a newer one", async () => {
    const { a, b } = await joinedPair();
    const base = a.hub.status().roster;
    if (base === undefined) throw new Error("No roster.");
    expect(b.spoke.receiveRoster(base)).toEqual({ status: "refused", kind: "stale-sequence" });

    // A newer roster signed with some other key is not the hub's.
    const newer = nextRoster(a, (roster) => roster);
    const forged = {
      roster: newer,
      signedBy: base.signedBy,
      signature: a.signHostPayload(hubRosterSigningPayload(newer)),
    };
    expect(b.spoke.receiveRoster(forged)).toEqual({ status: "refused", kind: "signature-invalid" });
    const held = b.spoke.status();
    if (held.membership !== "member") throw new Error("B left.");
    expect(held.roster.roster.sequence).toBe(base.roster.sequence);
  });

  it("drops the grants a spoke gave to a member a newer roster no longer lists", async () => {
    const { network, a, b } = await joinedPair();
    const c = await startHubTestHost({
      name: "Desktop",
      address: "100.101.102.106",
      network,
      cleanups,
    });
    const minted = a.hub.mintJoinCode({ owner: false });
    if (minted.status !== "minted") throw new Error(minted.status);
    await c.spoke.startJoin({ code: minted.code });
    const [pending] = a.administration.listPendingPairings();
    if (pending === undefined) throw new Error("No pairing to approve.");
    a.administration.approvePairing({ ticketId: pending.ticketId });
    expect((await c.spoke.finishJoin(window)).status).toBe("joined");
    // The hub sent B the roster that lists C, and B gave C a peer grant.
    await vi.waitFor(() => {
      const held = b.spoke.status();
      expect(held.membership === "member" && held.roster.roster.members.length).toBe(3);
    });
    const link = b.state.load().link;
    if (link === undefined) throw new Error("B holds no link.");
    b.state.save({
      link: { ...link, peerGrants: [{ memberId: decodeHubMemberId(c.hostId), readStatus: true }] },
    });
    expect(b.spoke.peerGrantCount()).toBe(1);

    await a.hub.removeMember({ memberId: c.hostId }, window);

    expect(b.spoke.peerGrantCount()).toBe(0);
    expect(b.spoke.status().membership).toBe("member");
  });
});

describe("the largest wake copy and hand-back the schemas allow", () => {
  const worstSpokes = Array.from({ length: HUB_WAKE_MAX_SPOKES }, () => ({
    memberId: randomUUID(),
    hardwareAddress: "aa:bb:cc:dd:ee:ff",
    times: Array.from({ length: HUB_WAKE_MAX_TIMES_PER_SPOKE }, (_, index) => ({
      routineId: `${"a".repeat(60)}${String(index).padStart(4, "0")}`,
      nextAt: "2026-10-29T10:00:00.000Z",
    })),
  }));
  const copy = JSON.stringify(
    decodeHubWakeCopy({ enabled: true, revision: Number.MAX_SAFE_INTEGER, spokes: worstSpokes }),
  );
  const handback = JSON.stringify(
    decodeHubStandInHandback({
      baseSequence: Number.MAX_SAFE_INTEGER,
      sequence: Number.MAX_SAFE_INTEGER,
      added: [],
      removed: [],
      wakeTimes: worstSpokes.map((spoke) => ({ ...spoke, reportedAt: 9_999_999_999_999 })),
    }),
  );

  it("fits both under their route limits, which stay bounded", () => {
    const policy = createRemoteRoutePolicy({ origin: "https://100.101.102.103:8443" });
    const limitOf = (method: "POST" | "PUT", path: string) => {
      const decision = policy.inspect(
        new Request(`https://100.101.102.103:8443${path}`, {
          method,
          headers: {
            host: LISTENER_HOST,
            [HUB_LINK_HEADER]: "v1.x",
            "content-type": "application/json",
          },
          body: "{}",
        }),
      );
      if (decision.kind !== "allow") throw new Error(JSON.stringify(decision));
      return decision.route?.maxBodyBytes ?? 0;
    };

    const handbackLimit = limitOf("POST", HUB_LINK_ROUTES.handback);
    const copyLimit = limitOf("PUT", HUB_LINK_ROUTES.wakeCopy);

    expect(Buffer.byteLength(handback)).toBeLessThanOrEqual(handbackLimit);
    expect(Buffer.byteLength(copy)).toBeLessThanOrEqual(copyLimit);
    expect(Math.max(handbackLimit, copyLimit)).toBeLessThanOrEqual(16 * 1_048_576);
  });

  it("is read by the member-link listener instead of answering 413", async () => {
    const { a, b } = await joinedPair();
    for (const [method, path, body] of [
      ["PUT", HUB_LINK_ROUTES.wakeCopy, copy],
      ["POST", HUB_LINK_ROUTES.handback, handback],
    ] as const) {
      const answer = await b.hubLink(
        signedRequest({ signer: a, recipient: b, method, path, body }),
      );
      expect(answer?.status, path).not.toBe(413);
    }
  }, 60_000);
});

describe("the hub-link routes the private listener serves", () => {
  it("registers every route on the pre-auth surface with its own method and no query", () => {
    const policy = createRemoteRoutePolicy({ origin: "https://100.101.102.103:8443" });

    for (const [id, method, path] of [
      [REMOTE_HUB_LINK_ROUTE_IDS.join, "POST", HUB_LINK_ROUTES.join],
      [REMOTE_HUB_LINK_ROUTE_IDS.leave, "POST", HUB_LINK_ROUTES.leave],
      [REMOTE_HUB_LINK_ROUTE_IDS.roster, "PUT", HUB_LINK_ROUTES.roster],
      [REMOTE_HUB_LINK_ROUTE_IDS.status, "GET", HUB_LINK_ROUTES.status],
      [REMOTE_HUB_LINK_ROUTE_IDS.usage, "GET", HUB_LINK_ROUTES.usage],
      [REMOTE_HUB_LINK_ROUTE_IDS.computerUsage, "GET", HUB_LINK_ROUTES.computerUsage],
      [REMOTE_HUB_LINK_ROUTE_IDS.computerWake, "POST", "/api/computers/wake"],
      [REMOTE_HUB_LINK_ROUTE_IDS.computerSetup, "POST", "/api/computers/setup"],
      [REMOTE_HUB_LINK_ROUTE_IDS.computerSignIn, "POST", "/api/computers/sign-in"],
      [REMOTE_HUB_LINK_ROUTE_IDS.computerPush, "POST", "/api/computers/push"],
      [REMOTE_HUB_LINK_ROUTE_IDS.guestRoster, "GET", HUB_LINK_ROUTES.guestRoster],
      [REMOTE_HUB_LINK_ROUTE_IDS.guest, "POST", HUB_LINK_ROUTES.guest],
      [REMOTE_HUB_LINK_ROUTE_IDS.standby, "PUT", HUB_LINK_ROUTES.standby],
      [REMOTE_HUB_LINK_ROUTE_IDS.heartbeat, "GET", HUB_LINK_ROUTES.heartbeat],
      [REMOTE_HUB_LINK_ROUTE_IDS.handback, "POST", HUB_LINK_ROUTES.handback],
      [REMOTE_HUB_LINK_ROUTE_IDS.wakeTimes, "POST", HUB_LINK_ROUTES.wakeTimes],
      [REMOTE_HUB_LINK_ROUTE_IDS.wakeNudge, "POST", HUB_LINK_ROUTES.wakeNudge],
      [REMOTE_HUB_LINK_ROUTE_IDS.wakeCopy, "PUT", HUB_LINK_ROUTES.wakeCopy],
      [REMOTE_HUB_LINK_ROUTE_IDS.push, "POST", HUB_LINK_ROUTES.push],
      [REMOTE_HUB_LINK_ROUTE_IDS.pushGrant, "POST", HUB_LINK_ROUTES.pushGrant],
      [REMOTE_HUB_LINK_ROUTE_IDS.pushCopy, "PUT", HUB_LINK_ROUTES.pushCopy],
      [REMOTE_HUB_LINK_ROUTE_IDS.publicForward, "POST", HUB_LINK_ROUTES.publicForward],
      [REMOTE_HUB_LINK_ROUTE_IDS.publicForwardRelay, "GET", HUB_LINK_ROUTES.publicForwardRelay],
      [REMOTE_HUB_LINK_ROUTE_IDS.publicSealingKey, "POST", HUB_LINK_ROUTES.publicSealingKey],
      [
        REMOTE_HUB_LINK_ROUTE_IDS.publicWebhookEndpoints,
        "POST",
        HUB_LINK_ROUTES.publicWebhookEndpoints,
      ],
      [
        REMOTE_HUB_LINK_ROUTE_IDS.publicWebhookDelivery,
        "POST",
        HUB_LINK_ROUTES.publicWebhookDelivery,
      ],
      [REMOTE_HUB_LINK_ROUTE_IDS.publicVisitorGrants, "POST", HUB_LINK_ROUTES.publicVisitorGrants],
      [REMOTE_HUB_LINK_ROUTE_IDS.publicVisitorFetch, "POST", HUB_LINK_ROUTES.publicVisitorFetch],
      [
        REMOTE_HUB_LINK_ROUTE_IDS.publicWebhookHandback,
        "POST",
        HUB_LINK_ROUTES.publicWebhookHandback,
      ],
      [REMOTE_HUB_LINK_ROUTE_IDS.publicRelayDevices, "POST", HUB_LINK_ROUTES.publicRelayDevices],
      [REMOTE_HUB_LINK_ROUTE_IDS.relayTunnel, "GET", `${HUB_RELAY_TUNNEL_PREFIX}${"a".repeat(64)}`],
      [REMOTE_HUB_LINK_ROUTE_IDS.provisionOffer, "POST", HUB_LINK_ROUTES.provisionOffer],
      [REMOTE_HUB_LINK_ROUTE_IDS.provisionMirror, "POST", HUB_LINK_ROUTES.provisionMirror],
      [REMOTE_HUB_LINK_ROUTE_IDS.credentialTransfer, "POST", PEER_CREDENTIAL_ROUTE],
    ] as const) {
      const decision = policy.inspect(
        new Request(`https://100.101.102.103:8443${path}`, {
          method,
          headers: {
            host: LISTENER_HOST,
            [HUB_LINK_HEADER]: "v1.x",
            "content-type": "application/json",
          },
          ...(method === "GET" ? {} : { body: "{}" }),
        }),
      );
      expect(decision, `${method} ${path}`).toMatchObject({
        kind: "allow",
        surface: "pre-auth",
        route: { id },
      });
    }
    const wrongMethod = policy.inspect(
      new Request(`https://100.101.102.103:8443${HUB_LINK_ROUTES.roster}`, {
        method: "POST",
        headers: { host: LISTENER_HOST },
      }),
    );
    expect(wrongMethod.kind).toBe("reject");
    const peerWithQuery = policy.inspect(
      new Request(`https://100.101.102.103:8443${PEER_CREDENTIAL_ROUTE}?x=1`, {
        method: "POST",
        headers: { host: LISTENER_HOST, "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(peerWithQuery.kind).toBe("reject");
  });

  it("refuses the whole administration prefix to anything that arrives over the listener", () => {
    const policy = createRemoteRoutePolicy({ origin: "https://100.101.102.103:8443" });

    for (const path of [
      "/api/desktop/hub/enable",
      "/api/desktop/hub/disable",
      "/api/desktop/hub/join-codes",
      "/api/desktop/hub/members/remove",
      "/api/desktop/hub/join",
      "/api/desktop/hub/join/finish",
      "/api/desktop/hub/grant",
      "/api/desktop/hub/leave",
      "/api/desktop/hub/status",
      "/api/desktop/hub/standby-order",
      "/api/desktop/hub/promote",
      "/api/desktop/hub/accept-new-hub",
      "/api/desktop/hub/stand-in/join-codes",
      "/api/desktop/hub/stand-in/members/remove",
      "/api/desktop/hub/wake",
      "/api/desktop/hub/wake/hardware-address",
      "/api/desktop/hub/push",
      "/api/desktop/hub/provision",
      "/api/desktop/hub/provision/offers",
      "/api/desktop/hub/provision/offers/withdraw",
      "/api/desktop/hub/provision/apply",
      "/api/desktop/hub/provision/dismiss",
      "/api/desktop/hub/provision/auto-apply",
    ]) {
      const decision = policy.inspect(
        new Request(`https://100.101.102.103:8443${path}`, {
          method: "POST",
          headers: { host: LISTENER_HOST, "content-type": "application/json" },
          body: "{}",
        }),
      );
      expect(decision.kind, path).toBe("reject");
    }
  });
});

describe("a public request forwarded to the acting hub", () => {
  const envelope = JSON.stringify({ method: "GET", path: "/healthz", headers: {}, body: "" });

  it("refuses a forwarded request that carries no member signature", async () => {
    const { a } = await joinedPair();
    const response = await a.hubLink(
      new Request(`${a.origin}${HUB_LINK_ROUTES.publicForward}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: envelope,
      }),
    );
    expect(response?.status).toBe(401);
  });

  it("refuses a forwarded request signed by a host the roster does not list", async () => {
    const { network, a } = await joinedPair();
    const stranger = await startHubTestHost({
      name: "Stranger",
      address: "100.101.102.105",
      network,
      cleanups,
    });
    const response = await a.hubLink(
      signedRequest({
        signer: stranger,
        recipient: a,
        method: "POST",
        path: HUB_LINK_ROUTES.publicForward,
        body: envelope,
      }),
    );
    expect(response?.status).toBe(401);
  });

  it("refuses forwarding to a host whose hub role is off", async () => {
    const { a, b } = await joinedPair();
    const response = await b.hubLink(
      signedRequest({
        signer: a,
        recipient: b,
        method: "POST",
        path: HUB_LINK_ROUTES.publicForward,
        body: envelope,
      }),
    );
    expect(response?.status).toBe(403);
    expect(await response?.json()).toEqual({ status: "refused", kind: "hub-role-off" });
  });

  it("reads a forwarded request with the largest body, headers and query its entrance takes", async () => {
    const { a, b } = await joinedPair();
    // Quotes in header values double when the envelope is JSON, so this is the
    // longest the entrance's 16 KiB of headers becomes on the link.
    const quoted = '"'.repeat(4_000);
    const largest = JSON.stringify({
      method: "POST",
      path: `/webhooks/${"a".repeat(22)}`,
      query: "q".repeat(4_096),
      headers: { "x-a": quoted, "x-b": quoted, "x-c": quoted, "x-d": quoted },
      body: Buffer.alloc(1024 * 1024).toString("base64"),
    });
    const response = await b.hubLink(
      signedRequest({
        signer: a,
        recipient: b,
        method: "POST",
        path: HUB_LINK_ROUTES.publicForward,
        body: largest,
      }),
    );
    // Read in full, it reaches the hub-role check rather than the size bound.
    expect(response?.status).toBe(403);
  });
});

const FAILOVER_AFTER_MS = 60;

/** A hub, a standby named first in its order, and a spoke that ticked Standby and Public. */
async function standbyFamily() {
  const network = new HubTestNetwork();
  const start = (name: string, last: number) =>
    startHubTestHost({
      name,
      address: `100.101.102.${last}`,
      network,
      cleanups,
      failoverAfterMs: FAILOVER_AFTER_MS,
    });
  const hub = await start("Mac mini", 103);
  const standby = await start("Standby", 104);
  const spoke = await start("Laptop", 105);
  hub.hub.enable(window);
  for (const member of [standby, spoke]) {
    const minted = hub.hub.mintJoinCode({ owner: false });
    if (minted.status !== "minted") throw new Error(minted.status);
    await member.spoke.startJoin({ code: minted.code });
    const pending = hub.administration.listPendingPairings().at(-1);
    if (pending === undefined) throw new Error("No pairing to approve.");
    hub.administration.approvePairing({ ticketId: pending.ticketId });
    const joined = await member.spoke.finishJoin(window);
    if (joined.status !== "joined") throw new Error(JSON.stringify(joined));
  }
  standby.spoke.setGrant(
    { items: ["roster", "introduce", "owners", "standby"], actProjects: [] },
    window,
  );
  spoke.spoke.setGrant(
    { items: ["roster", "introduce", "owners", "standby", "public"], actProjects: [] },
    window,
  );
  const ordered = await hub.hub.setStandbyOrder([decodeHubMemberId(standby.hostId)], window);
  if (ordered.status !== "ordered") throw new Error(JSON.stringify(ordered));
  /** A route on the spoke, signed by `signer` with its host key presented. */
  const sendAs = (signer: HubTestHost, path: string, body: string) =>
    spoke.hubLink(
      new Request(`${spoke.origin}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [HUB_PEER_KEY_HEADER]: signer.hostPublicKey,
          [HUB_LINK_HEADER]: signHubLinkRequest({
            signHostPayload: signer.signHostPayload,
            senderMemberId: signer.hostId,
            recipientMemberId: spoke.hostId,
            method: "POST",
            path,
            body,
            now: Date.now(),
          }),
        },
        body,
      }),
    );
  return { network, hub, standby, spoke, sendAs };
}

describe("a visitor link shared on a spoke", () => {
  it("is a whole link once the hub it joined serves visitor links on a known address", async () => {
    const { hub, spoke } = await standbyFamily();
    const share = async () => {
      const shared = await spoke.spokeVisitors.share({
        mode: "code",
        threadId: "t-1",
        scope: "read",
      });
      if (shared.status !== "shared") throw new Error(JSON.stringify(shared));
      return shared;
    };
    expect((await share()).url.startsWith("/v/")).toBe(true);
    hub.state.save({
      ...hub.state.load(),
      publicEntrance: { enabled: true, ownFrontOrigin: "https://octant.example.com" },
    });
    await hub.visitors.setEnabled(true, window);
    const whole = await share();
    expect(whole.published).toBe(true);
    expect(whole.url.startsWith(`https://octant.example.com/v/${whole.linkId}#k=`)).toBe(true);
  });
});

describe("a visitor fetch from a named standby", () => {
  async function family() {
    const { sendAs, ...hosts } = await standbyFamily();
    const shared = await hosts.spoke.spokeVisitors.share({
      mode: "code",
      threadId: "t-1",
      scope: "read",
    });
    if (shared.status !== "shared") throw new Error(JSON.stringify(shared));
    const secret = shared.url.split("#k=")[1] ?? "";
    // A browser that has not opened the link yet, so the fetch needs only a valid link.
    const open = JSON.stringify({
      linkId: shared.linkId,
      revision: 1,
      binding: "a".repeat(64),
      kind: "open",
      secret,
    });
    const fetchAs = (signer: HubTestHost) =>
      sendAs(signer, HUB_LINK_ROUTES.publicVisitorFetch, open);
    return { ...hosts, fetchAs };
  }

  it("is refused while the hub is still reachable, and answered once the standby stands in", async () => {
    const { network, hub, standby, spoke, fetchAs } = await family();
    await standby.failover.tick();
    await spoke.failover.tick();

    const early = await fetchAs(standby);
    expect(early?.status).toBe(403);
    expect(await early?.json()).toEqual({ status: "refused", kind: "hub-reachable" });
    // The refusal bound nothing, so the link still opens once the standby may serve it.
    expect(spoke.spokeVisitors.view().links[0]?.opened).toBe(false);

    network.stop(hub.address);
    await new Promise((resolve) => setTimeout(resolve, FAILOVER_AFTER_MS + 40));
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);

    const standingIn = await fetchAs(standby);
    expect(standingIn?.status).toBe(200);
    expect(await standingIn?.json()).toMatchObject({ status: "ok", scope: "read" });
  });

  it("is refused from a standby when the spoke's person did not tick Standby, even with the hub out of reach", async () => {
    const { network, hub, standby, spoke, fetchAs } = await family();
    spoke.spoke.setGrant(
      { items: ["roster", "introduce", "owners", "public"], actProjects: [] },
      window,
    );
    network.stop(hub.address);
    await new Promise((resolve) => setTimeout(resolve, FAILOVER_AFTER_MS + 40));

    const refused = await fetchAs(standby);
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toEqual({ status: "refused", kind: "item-not-granted" });
  });
});

describe("a webhook delivery from a named standby", () => {
  async function family() {
    const { sendAs, ...hosts } = await standbyFamily();
    const created = await hosts.spoke.spokeWebhooks.create({
      scheme: "github",
      label: "Repository pushes",
    });
    if (created.status !== "created") throw new Error(created.status);
    const deliverAs = (signer: HubTestHost, guid: string) => {
      const payload = `{"ref":"refs/heads/main","n":"${guid}"}`;
      const envelope = JSON.stringify({
        endpointId: created.endpointId,
        deliveryId: guid,
        receivedAt: Date.now(),
        headers: {
          "x-hub-signature-256": `sha256=${createHmac("sha256", created.secret).update(payload).digest("hex")}`,
          "x-github-delivery": guid,
          "x-github-event": "push",
        },
        body: Buffer.from(payload).toString("base64"),
      });
      return sendAs(signer, HUB_LINK_ROUTES.publicWebhookDelivery, envelope);
    };
    return { ...hosts, deliverAs };
  }

  it("is refused while the hub is still reachable, and accepted once the standby stands in", async () => {
    const { network, hub, standby, spoke, deliverAs } = await family();
    await standby.failover.tick();
    await spoke.failover.tick();

    const early = await deliverAs(standby, "guid-early");
    expect(early?.status).toBe(403);
    expect(await early?.json()).toEqual({ status: "refused", kind: "hub-reachable" });

    network.stop(hub.address);
    await new Promise((resolve) => setTimeout(resolve, FAILOVER_AFTER_MS + 40));
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);

    const standingIn = await deliverAs(standby, "guid-standing-in");
    expect(standingIn?.status).toBe(200);
    expect(await standingIn?.json()).toEqual({ status: "accepted" });
  });

  it("is still taken from the hub itself while the hub is reachable", async () => {
    const { hub, deliverAs } = await family();
    const fromHub = await deliverAs(hub, "guid-hub");
    expect(fromHub?.status).toBe(200);
    expect(await fromHub?.json()).toEqual({ status: "accepted" });
  });
});

describe("the hub sealing-key endpoint negotiates hybrid support for rolling upgrades", () => {
  it("omits hybrid for legacy spokes sending an empty object and includes it when requested", async () => {
    const { a: hub, b: spoke } = await joinedPair();

    const legacyResponse = await hub.hubLink(
      signedRequest({
        signer: spoke,
        recipient: hub,
        method: "POST",
        path: HUB_LINK_ROUTES.publicSealingKey,
        body: "{}",
      }),
    );
    expect(legacyResponse?.status).toBe(200);
    const legacyBody = (await legacyResponse?.json()) as Readonly<Record<string, unknown>>;
    expect(Object.keys(legacyBody).sort()).toEqual([
      "memberId",
      "sealingPublicKey",
      "signature",
      "signerPublicKey",
    ]);

    const hybridResponse = await hub.hubLink(
      signedRequest({
        signer: spoke,
        recipient: hub,
        method: "POST",
        path: HUB_LINK_ROUTES.publicSealingKey,
        body: JSON.stringify({ acceptHybrid: true }),
      }),
    );
    expect(hybridResponse?.status).toBe(200);
    const hybridBody = (await hybridResponse?.json()) as Readonly<Record<string, unknown>>;
    expect(Object.keys(hybridBody).sort()).toEqual([
      "hybrid",
      "memberId",
      "sealingPublicKey",
      "signature",
      "signerPublicKey",
    ]);

    const invalidResponse = await hub.hubLink(
      signedRequest({
        signer: spoke,
        recipient: hub,
        method: "POST",
        path: HUB_LINK_ROUTES.publicSealingKey,
        body: JSON.stringify({ acceptHybrid: "yes" }),
      }),
    );
    expect(invalidResponse?.status).toBe(400);
    expect(await invalidResponse?.json()).toEqual({ status: "refused", kind: "invalid" });
  });
});

it("admits a signed move only on its own private route and after explicit permission on both computers", async () => {
  const { a, b } = await joinedPair();
  const identity = (host: HubTestHost) => () => ({
    hostId: decodeStableHostId(host.hostId),
    displayName: host.name,
    signing: {
      signHostPayload: host.signHostPayload,
      hostPublicKey: host.hostPublicKey,
      hostKeyFingerprint: createHash("sha256")
        .update(Buffer.from(host.hostPublicKey, "base64url"))
        .digest("hex"),
    },
  });
  const senders = (host: HubTestHost) =>
    createHubMemberSenders({ hub: host.hub, spoke: host.spoke, now: Date.now });
  const receive = vi.fn(async () => ({
    status: "ready" as const,
    receiveVersion: 3,
    provider: randomUUID(),
    providerName: "Local provider",
    model: "model-a",
  }));
  let permission = false;
  const target = personalMoveTransport({
    senders: {
      ...senders(b),
      canMoveThreads: (id, direction) => permission && id === a.hostId && direction === "receive",
    },
    identity: identity(b),
    transport: () => async () => new Response(null, { status: 503 }),
  });
  const policy = createRemoteRoutePolicy({ origin: b.origin });
  const sender = personalMoveTransport({
    senders: {
      ...senders(a),
      canMoveThreads: (id, direction) => id === b.hostId && direction === "send",
    },
    identity: identity(a),
    transport: () => async (url, init) => {
      const request = new Request(url, {
        ...init,
        headers: { ...init?.headers, host: new URL(url).host },
      });
      const decision = policy.inspect(request);
      if (
        decision.kind !== "allow" ||
        decision.route?.id !== REMOTE_HUB_LINK_ROUTE_IDS.peerThreadsMove
      )
        throw new Error("Move route unavailable.");
      return (await target.route(request, { receive })) ?? new Response(null, { status: 404 });
    },
  });
  const unsigned = new Request(b.origin + PERSONAL_MOVE_PATH, {
    method: "POST",
    body: '{"kind":"check"}',
  });
  expect((await target.route(unsigned, { receive }))?.status).toBe(401);
  expect(await sender.send(b.hostId, { kind: "check" })).toBeUndefined();
  expect(receive).not.toHaveBeenCalled();
  permission = true;
  expect(await sender.send(b.hostId, { kind: "check" })).toMatchObject({ status: "ready" });
  expect(receive).toHaveBeenCalledExactlyOnceWith(a.hostId, { kind: "check" });
});
