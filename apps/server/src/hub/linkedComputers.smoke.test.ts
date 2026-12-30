// What one linked computer may and may not do on another, and what a stranger
// may not do on either. B's person decides about A, and A's identity key signs
// its requests, as A's own server would.

import { PERSONAL_MOVE_PATH } from "@octant/contracts/thread-move-requests";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { personalMoveTransport } from "./personalMoveTransport";
import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeComputerLinkCommand, decodeEventActor } from "@octant/contracts";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, signHubLinkRequest } from "./hubLink";
import {
  allowComputer,
  HubTestNetwork,
  linkForThreads,
  startHubTestHost,
  type HubTestHost,
} from "./hubHost.test-support";
import { createPinnedHubTransport } from "./pinnedHubTransport";
import { REMOTE_HUB_LINK_ROUTE_IDS, createRemoteRoutePolicy } from "../remoteRoutePolicy";
import { LINKED_COMPUTER_USAGE_PATH } from "./linkedComputerUsage";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const LISTENER_HOST = "100.101.102.103:8443";

async function pair() {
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
  return { network, a, b };
}

/** The headers a computer signs its request to another with, as `senderId`. */
function signedHeaders(input: {
  readonly signer: HubTestHost;
  readonly senderId?: string;
  readonly recipient: HubTestHost;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly signedBody?: string;
  readonly now?: number;
}): Record<string, string> {
  return {
    [HUB_LINK_HEADER]: signHubLinkRequest({
      signHostPayload: input.signer.signHostPayload,
      senderMemberId: input.senderId ?? input.signer.hostId,
      recipientMemberId: input.recipient.hostId,
      method: input.method,
      path: input.path,
      body: input.signedBody ?? "",
      now: input.now ?? Date.now(),
    }),
    [HUB_PEER_KEY_HEADER]: input.signer.hostPublicKey,
    "content-type": "application/json",
  };
}

describe("a computer linked to this one", () => {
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
    const read = () => a.usage.read();
    await allowComputer(a, b, { useUsage: true });
    await allowComputer(b, a, { incoming: "view" });
    expect(await read()).toMatchObject({ status: "read", members: [{ freshness: "refused" }] });
    expect(a.direct.inventory().links[0]).not.toHaveProperty("lastUsedAt");
    await allowComputer(b, a, { offerUsage: true });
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
    expect(await b.usage.read()).toMatchObject({ status: "refused" });
    network.stop(b.address);
    expect(await read()).toMatchObject({
      members: [{ freshness: "stale", limits: { entries: [expect.any(Object)] } }],
    });
    network.start(b.address);
    await allowComputer(b, a, { incoming: "view" });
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
    await allowComputer(a, b, { useUsage: true });
    await allowComputer(b, a, { offerUsage: true });
    expect(await a.usage.read()).toMatchObject({ members: [{ freshness: "ready" }] });
    await startHubTestHost({ name: "Replacement", address: b.address, network, cleanups });
    const expected = {
      status: "read",
      members: [
        { memberId: b.hostId, name: "Laptop", through: "direct", freshness: "unavailable" },
      ],
    };
    expect(await a.usage.read()).toEqual(expected);
    network.stop(b.address);
    expect(await a.usage.read()).toEqual(expected);
  });

  it("discards a verified reading when the local usage permission changes in flight", async () => {
    const network = new HubTestNetwork();
    let afterReply: (() => Promise<void>) | undefined;
    const a = await startHubTestHost({
      name: "Studio",
      address: "100.101.102.103",
      network,
      cleanups,
      directTransport: (transport) => (target) => async (url, init) => {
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
    await allowComputer(a, b, { useUsage: true });
    await allowComputer(b, a, { offerUsage: true });
    afterReply = () => allowComputer(a, b, { incoming: "view" });
    expect(await a.usage.read()).toEqual({ status: "read", members: [] });
    expect(a.direct.inventory().links[0]).not.toHaveProperty("lastUsedAt");
    await allowComputer(a, b, { useUsage: true });
    network.stop(b.address);
    expect(await a.usage.read()).toMatchObject({
      members: [{ freshness: "unavailable" }],
    });
  });

  it("is refused when its request is signed by another key, replayed, stale, changed in flight or unsigned", async () => {
    const { a, b } = await pair();
    await allowComputer(b, a, { offerUsage: true });
    const stranger = await startHubTestHost({
      name: "Stranger",
      address: "100.101.102.105",
      network: new HubTestNetwork(),
      cleanups,
    });
    const ask = (headers: Record<string, string>) =>
      new Request(`${b.origin}${LINKED_COMPUTER_USAGE_PATH}`, { method: "GET", headers });
    const base = {
      signer: a,
      recipient: b,
      method: "GET",
      path: LINKED_COMPUTER_USAGE_PATH,
    } as const;

    const genuine = ask(signedHeaders(base));
    const answered = await b.hubLink(genuine.clone());
    expect(answered?.status).toBe(200);
    const body = (await answered?.json()) as { readonly limits: { readonly entries: unknown[] } };
    expect(Object.keys(body)).toEqual(["limits"]);
    expect(body.limits.entries).toHaveLength(1);

    for (const [why, request] of [
      ["replayed", genuine],
      ["forged", ask(signedHeaders({ ...base, signer: stranger, senderId: a.hostId }))],
      ["unknown", ask(signedHeaders({ ...base, signer: stranger }))],
      ["stale", ask(signedHeaders({ ...base, now: Date.now() - 10 * 60_000 }))],
      ["changed", ask(signedHeaders({ ...base, signedBody: "{}" }))],
      ["unsigned", ask({})],
    ] as const)
      expect((await b.hubLink(request))?.status, why).toBe(403);
  });

  it("reaches no product route and no window's administration with its signature", async () => {
    const { network, a, b } = await pair();
    await linkForThreads(a, b);
    const fetch = createPinnedHubTransport(network.network)({
      origin: b.origin,
      pin: b.listener.tlsPin ?? "",
    });
    const before = b.direct.inventory().links[0]?.version;
    for (const [method, path] of [
      ["POST", "/api/desktop/hub/public"],
      ["POST", "/api/desktop/hub/provision"],
      ["POST", "/api/code/board"],
      ["GET", "/api/host/resources"],
      ["POST", "/api/work/board"],
    ] as const) {
      const response = await fetch(`${b.origin}${path}`, {
        method,
        headers: signedHeaders({
          signer: a,
          recipient: b,
          method,
          path,
          ...(method === "GET" ? {} : { signedBody: "{}" }),
        }),
        ...(method === "GET" ? {} : { body: "{}" }),
      });
      expect(response.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
    }
    expect(b.direct.inventory().links[0]?.version).toBe(before);
  });
});

describe("the routes between computers the private listener serves", () => {
  it("registers every route on the pre-auth surface with its own method and no query", () => {
    const policy = createRemoteRoutePolicy({ origin: `https://${LISTENER_HOST}` });
    const inspect = (method: string, path: string) =>
      policy.inspect(
        new Request(`https://${LISTENER_HOST}${path}`, {
          method,
          headers: {
            host: LISTENER_HOST,
            [HUB_LINK_HEADER]: "v1.x",
            ...(method === "GET" ? {} : { "content-type": "application/json" }),
          },
          ...(method === "GET" ? {} : { body: "{}" }),
        }),
      );

    for (const [id, method, path] of [
      [REMOTE_HUB_LINK_ROUTE_IDS.computerUsage, "GET", LINKED_COMPUTER_USAGE_PATH],
      [REMOTE_HUB_LINK_ROUTE_IDS.computerWake, "POST", "/api/computers/wake"],
      [REMOTE_HUB_LINK_ROUTE_IDS.computerSetup, "POST", "/api/computers/setup"],
      [REMOTE_HUB_LINK_ROUTE_IDS.computerSignIn, "POST", "/api/computers/sign-in"],
      [REMOTE_HUB_LINK_ROUTE_IDS.computerPush, "POST", "/api/computers/push"],
      [REMOTE_HUB_LINK_ROUTE_IDS.endedGroup, "PUT", "/api/hub/roster"],
      [REMOTE_HUB_LINK_ROUTE_IDS.endedGroup, "GET", "/api/hub/status"],
      [REMOTE_HUB_LINK_ROUTE_IDS.endedGroup, "POST", "/api/hub/join"],
    ] as const)
      expect(inspect(method, path), `${method} ${path}`).toMatchObject({
        kind: "allow",
        surface: "pre-auth",
        route: { id },
      });
    expect(inspect("PUT", "/api/computers/wake").kind).toBe("reject");
    expect(inspect("POST", "/api/computers/wake?x=1").kind).toBe("reject");
  });

  it("refuses the whole administration prefix to anything that arrives over the listener", () => {
    const policy = createRemoteRoutePolicy({ origin: `https://${LISTENER_HOST}` });
    for (const path of [
      "/api/desktop/hub/status",
      "/api/desktop/hub/enable",
      "/api/desktop/hub/public",
      "/api/desktop/hub/webhooks/create",
      "/api/desktop/hub/visitors",
      "/api/desktop/hub/relay",
      "/api/desktop/hub/provision",
      "/api/desktop/hub/provision/offers",
      "/api/desktop/hub/provision/apply",
    ])
      expect(
        policy.inspect(
          new Request(`https://${LISTENER_HOST}${path}`, {
            method: "POST",
            headers: { host: LISTENER_HOST, "content-type": "application/json" },
            body: "{}",
          }),
        ).kind,
        path,
      ).toBe("reject");
  });
});

it("admits a signed move only on its own private route and after explicit permission on both computers", async () => {
  const { a, b } = await pair();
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
  const receive = vi.fn(async () => ({
    status: "ready" as const,
    receiveVersion: 3,
    provider: randomUUID(),
    providerName: "Local provider",
    model: "model-a",
  }));
  await linkForThreads(a, b);
  await allowComputer(a, b, { outgoing: true, sendMoves: true });
  const target = personalMoveTransport({
    senders: b.direct.senders,
    identity: identity(b),
    transport: () => async () => new Response(null, { status: 503 }),
  });
  const policy = createRemoteRoutePolicy({ origin: b.origin });
  const sender = personalMoveTransport({
    senders: a.direct.senders,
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
  await allowComputer(b, a, { incoming: "ask", receiveMoves: true });
  expect(await sender.send(b.hostId, { kind: "check" })).toMatchObject({ status: "ready" });
  expect(receive).toHaveBeenCalledExactlyOnceWith(a.hostId, { kind: "check" });
});
