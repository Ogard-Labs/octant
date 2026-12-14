// A hub, a standby and a spoke in one process, each the real remote gateway
// behind a real TLS listener. The spoke's person ticks Public and Standby, so
// the spoke hands its webhook endpoint (the secret sealed to each recipient)
// and its visitor-link grants to the hub and to the standby. The standby's own
// person chose to serve the public entrance while it stands in. The test stops
// the hub; the standby stands in and serves both features; the hub returns and
// the standby hands back what it still queues. Every delivery runs once.

import { createHash, createHmac, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { HubMemberId, type HubGrant } from "@octant/contracts";
import { HOST_HELLO_CLIENT_NONCE_PARAMETER } from "@octant/contracts/remote-access";
import { createRelayedListenerFetch } from "@octant/client-runtime/remote-listener-tls-node";
import { visitorProofPayload } from "@octant/domain";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
import { startPublicEntrance, type PublicEntrance } from "./publicEntrance";
import { servesPublicEntrance, setServeWhileStandingIn } from "./publicStandIn";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;
const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);
const FAILOVER_AFTER_MS = 60;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const standbyGrant: HubGrant = {
  items: ["roster", "introduce", "owners", "standby"],
  actProjects: [],
};
const spokeGrant: HubGrant = {
  items: ["roster", "introduce", "owners", "standby", "public"],
  actProjects: [],
};

function start(network: HubTestNetwork, name: string, last: number) {
  return startHubTestHost({
    name,
    address: `100.101.103.${last}`,
    network,
    cleanups,
    failoverAfterMs: FAILOVER_AFTER_MS,
  });
}

async function startEntrance(host: HubTestHost): Promise<PublicEntrance> {
  const entrance = await startPublicEntrance({
    port: 0,
    role: () => {
      if (
        servesPublicEntrance({
          hubEnabled: host.hub.status().enabled,
          state: host.state.load(),
        })
      ) {
        return "serve";
      }
      return host.spoke.status().membership === "member" ? "forward" : "closed";
    },
    handlers: () => {
      const relay = host.relayHub.handler();
      return {
        webhook: (request) => host.webhooks.handle(request),
        ...host.visitors.handlers(),
        ...(relay === undefined ? {} : { relay }),
      };
    },
    forward: (envelope) => host.forwardPublicRequest(envelope),
    forwardRelay: host.forwardPublicRelay,
  });
  host.attachPublicEntrance(entrance);
  cleanups.push(() => entrance.close());
  return entrance;
}

async function join(hub: HubTestHost, member: HubTestHost) {
  const minted = hub.hub.mintJoinCode({ owner: false });
  if (minted.status !== "minted") throw new Error(minted.status);
  const started = await member.spoke.startJoin({ code: minted.code });
  if (started.status !== "awaiting-approval") throw new Error(JSON.stringify(started));
  const pending = hub.administration.listPendingPairings().at(-1);
  if (pending === undefined) throw new Error("The hub shows no pairing to approve.");
  hub.administration.approvePairing({ ticketId: pending.ticketId });
  const finished = await member.spoke.finishJoin(window);
  if (finished.status !== "joined") throw new Error(JSON.stringify(finished));
}

async function postDelivery(
  entrance: PublicEntrance,
  endpointId: string,
  secret: string,
  id: string,
): Promise<Response> {
  const body = `{"workflow":"nightly","run":"${id}"}`;
  const seconds = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64"))
    .update(`${id}.${seconds}.${body}`)
    .digest("base64");
  return fetch(`http://127.0.0.1:${entrance.port}/hooks/${endpointId}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": String(seconds),
      "webhook-signature": `v1,${signature}`,
    },
    body,
  });
}

/** One browser: its own P-256 key, which signs every request it makes. */
function browser() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  return (method: string, path: string): Record<string, string> => {
    const timestamp = String(Date.now());
    const nonce = randomBytes(12).toString("base64url");
    const signature = sign(
      "sha256",
      Buffer.from(visitorProofPayload({ method, path, timestamp, nonce })),
      { key: privateKey, dsaEncoding: "ieee-p1363" },
    ).toString("base64url");
    return {
      "octant-visitor-key": spki,
      "octant-visitor-proof": `${timestamp}.${nonce}.${signature}`,
    };
  };
}

async function openLink(
  entrance: PublicEntrance,
  linkId: string,
  secret: string,
  visitor: ReturnType<typeof browser>,
): Promise<Response> {
  const path = `/v/${linkId}/open`;
  return fetch(`http://127.0.0.1:${entrance.port}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...visitor("POST", path),
    },
    body: JSON.stringify({ secret }),
  });
}

async function share(spoke: HubTestHost) {
  const link = await spoke.spokeVisitors.share({ mode: "code", threadId: "t-1", scope: "read" });
  if (link.status !== "shared") throw new Error(link.kind);
  return { linkId: link.linkId, secret: link.url.split("#k=")[1] ?? "" };
}

describe("the public entrance during failover", () => {
  it("serves only its own signed deliveries and read-only links without joining a group", async () => {
    const network = new HubTestNetwork();
    const host = await start(network, "Laptop", 82);
    expect(
      await host.spokeWebhooks.create({ scheme: "standard-webhooks", label: "CI" }),
    ).toMatchObject({ status: "refused" });
    host.state.save({
      ...host.state.load(),
      publicEntrance: {
        enabled: true,
        localHostId: decodeMemberId(host.hostId),
        ownFrontOrigin: "https://work.example.test",
      },
    });
    const entrance = await startEntrance(host);
    const created = await host.spokeWebhooks.create({ scheme: "standard-webhooks", label: "CI" });
    if (created.status !== "created") throw Error(JSON.stringify(created.status));
    expect(created.published).toBe(true);
    vi.spyOn(host.spokeWebhooks, "receive").mockReturnValueOnce({
      status: "refused",
      kind: "busy",
    });
    expect(
      (await postDelivery(entrance, created.endpointId, created.secret, "local-1")).status,
    ).toBe(202);
    const entranceSettings = host.state.load().publicEntrance;
    if (!entranceSettings) throw Error("Missing entrance");
    host.state.save({
      ...host.state.load(),
      publicEntrance: { ...entranceSettings, localHostId: "74000000-0000-4000-8000-000000000002" },
    });
    expect(await host.spokeWebhooks.publish()).toBe(false);
    await host.webhooks.tick();
    expect(host.webhooks.status()).toMatchObject({ queued: 1, forwarded: 0, endpoints: 1 });
    host.state.save({ ...host.state.load(), publicEntrance: entranceSettings });
    await host.webhooks.tick();
    expect(host.webhooks.status()).toMatchObject({ queued: 0, forwarded: 1 });
    expect(
      await host.spokeVisitors.share({ mode: "code", threadId: "t-1", scope: "read" }),
    ).toMatchObject({ status: "refused" });
    await host.visitors.setEnabled(true, window);
    const link = await host.spokeVisitors.share({ mode: "code", threadId: "t-1", scope: "read" });
    if (link.status !== "shared") throw Error(link.kind);
    expect(link.url.startsWith("https://work.example.test/v/")).toBe(true);
    const key = link.url.split("#k=")[1] ?? "";
    expect((await openLink(entrance, link.linkId, key, browser())).status).toBe(200);
    await host.spokeVisitors.stop(link.linkId);
    expect((await openLink(entrance, link.linkId, key, browser())).status).not.toBe(200);
    expect(host.state.load().link).toBeUndefined();
    expect(host.state.load().hub).toBeUndefined();
  }, 60000);
  it("a standing-in standby serves webhooks and visitor links through its public entrance, and hand-back loses and repeats no delivery", async () => {
    const network = new HubTestNetwork();
    const hub = await start(network, "Mac mini", 10);
    const standby = await start(network, "Standby", 11);
    const spoke = await start(network, "Laptop", 12);
    expect(hub.hub.enable(window).status).toBe("enabled");
    await join(hub, standby);
    await join(hub, spoke);
    standby.spoke.setGrant(standbyGrant, window);
    spoke.spoke.setGrant(spokeGrant, window);
    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    if (ordered.status !== "ordered") throw new Error(JSON.stringify(ordered));
    await vi.waitFor(() =>
      expect(spoke.state.load().link?.roster.roster.standbyOrder ?? []).toHaveLength(1),
    );
    await hub.visitors.setEnabled(true, window);
    expect(
      setServeWhileStandingIn({
        state: standby.state,
        enabled: true,
        principal: window,
        record: (change) => standby.records.push(change),
      }),
    ).toEqual({ status: "changed", enabled: true });
    await standby.failover.tick();
    await spoke.failover.tick();

    const hubEntrance = await startEntrance(hub);
    const standbyEntrance = await startEntrance(standby);

    // The spoke hands both the hub and the standby a copy, each sealed to its own key.
    const created = await spoke.spokeWebhooks.create({ scheme: "standard-webhooks", label: "CI" });
    if (created.status !== "created") throw new Error(created.status);
    expect(created.published).toBe(true);
    expect(hub.webhooks.status().endpoints).toBe(1);
    expect(standby.webhooks.status().endpoints).toBe(1);
    const kept = await share(spoke);
    const revoked = await share(spoke);
    expect(standby.visitors.heldGrants()).toHaveLength(2);

    // Through the hub's public entrance, as on any day. While the hub is up, an enabled standby
    // forwards webhooks to the acting hub (never serving locally) and refuses forwarded visitor opens.
    expect((await postDelivery(hubEntrance, created.endpointId, created.secret, "m1")).status).toBe(
      202,
    );
    await hub.webhooks.tick();
    const visitor = browser();
    expect((await openLink(hubEntrance, kept.linkId, kept.secret, visitor)).status).toBe(200);
    expect(
      (await postDelivery(standbyEntrance, created.endpointId, created.secret, "m0")).status,
    ).toBe(202);
    expect(standby.webhooks.status()).toMatchObject({ queued: 0, forwarded: 0 });
    await hub.webhooks.tick();
    expect((await openLink(standbyEntrance, kept.linkId, kept.secret, visitor)).status).toBe(501);
    expect(standby.visitors.handlers()).toEqual({});

    // The hub stops; after the failover time the standby stands in and serves both through its public listener.
    network.stop(hub.address);
    await pause(FAILOVER_AFTER_MS + 40);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);

    expect(
      (await postDelivery(standbyEntrance, created.endpointId, created.secret, "m2")).status,
    ).toBe(202);
    await standby.webhooks.tick();
    expect(standby.webhooks.status()).toMatchObject({ queued: 0, forwarded: 1 });
    expect((await openLink(standbyEntrance, kept.linkId, kept.secret, visitor)).status).toBe(200);
    // A second browser is still refused: the binding is the spoke's, not the hub's.
    expect((await openLink(standbyEntrance, kept.linkId, kept.secret, browser())).status).toBe(403);
    // Stopped on the spoke while the hub is down: the standby drops the grant at
    // once, and would the withdrawal be lost, the spoke still refuses the link.
    await spoke.spokeVisitors.stop(revoked.linkId);
    expect(standby.visitors.heldGrants()).toHaveLength(1);
    expect(
      (await openLink(standbyEntrance, revoked.linkId, revoked.secret, browser())).status,
    ).toBe(404);

    // The spoke goes to sleep; deliveries wait on the standby.
    network.stop(spoke.address);
    expect(
      (await postDelivery(standbyEntrance, created.endpointId, created.secret, "m3")).status,
    ).toBe(202);
    expect(
      (await postDelivery(standbyEntrance, created.endpointId, created.secret, "m4")).status,
    ).toBe(202);
    await standby.webhooks.tick();
    expect(standby.webhooks.status().queued).toBe(2);

    // The hub returns while the spoke still sleeps. In the split, the sender also
    // reached the hub with m3, and redelivered m2, which the standby already handed on.
    network.start(hub.address);
    expect((await postDelivery(hubEntrance, created.endpointId, created.secret, "m3")).status).toBe(
      202,
    );
    expect((await postDelivery(hubEntrance, created.endpointId, created.secret, "m2")).status).toBe(
      202,
    );
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(false);
    expect(standby.webhooks.status().queued).toBe(0);
    // m3 was already queued on the hub, so only m4 is added: three wait, each once.
    expect(hub.webhooks.status().queued).toBe(3);
    expect(hub.records.map((record) => record.change)).toContain("webhook-deliveries-handed-back");
    // Back to forwarding: after hand-back, the standby forwards webhooks to the returned hub rather
    // than queuing or serving them locally.
    expect(
      (await postDelivery(standbyEntrance, created.endpointId, created.secret, "m5")).status,
    ).toBe(202);
    expect(standby.webhooks.status().queued).toBe(0);
    expect(hub.webhooks.status().queued).toBe(4);

    network.start(spoke.address);
    await hub.webhooks.tick();
    expect(hub.webhooks.status()).toMatchObject({ queued: 0 });
    const view = spoke.spokeWebhooks.view();
    // m0, m1..m5 each ran once; m2's second arrival is a duplicate the spoke's own claim stopped.
    expect(view.endpoints[0]?.deliveries).toBe(6);
    expect(view.log.filter((entry) => entry.outcome === "accepted")).toHaveLength(6);
    expect(view.log.filter((entry) => entry.outcome === "duplicate")).toHaveLength(1);
  });

  it("refuses copies on a standby for a spoke whose person did not tick Standby, and a standby without its own choice serves nothing", async () => {
    const network = new HubTestNetwork();
    const hub = await start(network, "Mac mini", 20);
    const standby = await start(network, "Standby", 21);
    const spoke = await start(network, "Laptop", 22);
    expect(hub.hub.enable(window).status).toBe("enabled");
    await join(hub, standby);
    await join(hub, spoke);
    standby.spoke.setGrant(standbyGrant, window);
    spoke.spoke.setGrant(
      { items: ["roster", "introduce", "owners", "public"], actProjects: [] },
      window,
    );
    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    if (ordered.status !== "ordered") throw new Error(JSON.stringify(ordered));
    await standby.failover.tick();

    const standbyEntrance = await startEntrance(standby);

    const created = await spoke.spokeWebhooks.create({ scheme: "github", label: "Pushes" });
    if (created.status !== "created") throw new Error(created.status);
    expect(hub.webhooks.status().endpoints).toBe(1);
    expect(standby.webhooks.status().endpoints).toBe(0);

    network.stop(hub.address);
    await pause(FAILOVER_AFTER_MS + 40);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);
    expect(standby.visitors.handlers()).toEqual({});
    expect(
      (await postDelivery(standbyEntrance, created.endpointId, created.secret, "x")).status,
    ).toBe(503);
    expect(standby.webhooks.status()).toMatchObject({ queued: 0, forwarded: 0 });
  });

  it("a standby serves its own webhook endpoint and visitor link through its public entrance while it stands in", async () => {
    const network = new HubTestNetwork();
    const hub = await start(network, "Mac mini", 30);
    const standby = await start(network, "Standby", 31);
    expect(hub.hub.enable(window).status).toBe("enabled");
    await join(hub, standby);
    standby.spoke.setGrant(spokeGrant, window);
    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    if (ordered.status !== "ordered") throw new Error(JSON.stringify(ordered));
    await vi.waitFor(() =>
      expect(standby.state.load().link?.roster.roster.standbyOrder ?? []).toHaveLength(1),
    );
    await hub.visitors.setEnabled(true, window);
    setServeWhileStandingIn({
      state: standby.state,
      enabled: true,
      principal: window,
      record: (change) => standby.records.push(change),
    });
    await standby.failover.tick();

    const standbyEntrance = await startEntrance(standby);

    // The standby is a spoke too: its own copies stay on it, beside the hub's.
    const created = await standby.spokeWebhooks.create({
      scheme: "standard-webhooks",
      label: "CI",
    });
    if (created.status !== "created") throw new Error(created.status);
    expect(created.published).toBe(true);
    expect(hub.webhooks.status().endpoints).toBe(1);
    expect(standby.webhooks.status().endpoints).toBe(1);
    const own = await share(standby);
    expect(standby.visitors.heldGrants()).toHaveLength(1);

    network.stop(hub.address);
    await pause(FAILOVER_AFTER_MS + 40);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);
    expect(
      (await postDelivery(standbyEntrance, created.endpointId, created.secret, "own-1")).status,
    ).toBe(202);
    await standby.webhooks.tick();
    expect(standby.webhooks.status()).toMatchObject({ queued: 0, forwarded: 1 });
    expect((await openLink(standbyEntrance, own.linkId, own.secret, browser())).status).toBe(200);
  });

  it("on a split network, a delivery the spoke refuses from a standing-in standby waits there and runs once after hand-back", async () => {
    const network = new HubTestNetwork();
    const hub = await start(network, "Mac mini", 40);
    const standby = await start(network, "Standby", 41);
    const spoke = await start(network, "Laptop", 42);
    expect(hub.hub.enable(window).status).toBe("enabled");
    await join(hub, standby);
    await join(hub, spoke);
    standby.spoke.setGrant(standbyGrant, window);
    spoke.spoke.setGrant(spokeGrant, window);
    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    if (ordered.status !== "ordered") throw new Error(JSON.stringify(ordered));
    await vi.waitFor(() =>
      expect(spoke.state.load().link?.roster.roster.standbyOrder ?? []).toHaveLength(1),
    );
    setServeWhileStandingIn({
      state: standby.state,
      enabled: true,
      principal: window,
      record: (change) => standby.records.push(change),
    });
    await standby.failover.tick();
    await spoke.failover.tick();

    const standbyEntrance = await startEntrance(standby);

    const created = await spoke.spokeWebhooks.create({ scheme: "standard-webhooks", label: "CI" });
    if (created.status !== "created") throw new Error(created.status);
    expect(standby.webhooks.status().endpoints).toBe(1);

    // Only the standby loses the hub; the spoke still reaches it.
    network.split(hub.address, standby.address);
    await pause(FAILOVER_AFTER_MS + 40);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);
    expect(
      (await postDelivery(standbyEntrance, created.endpointId, created.secret, "s1")).status,
    ).toBe(202);
    await standby.webhooks.tick();
    // The spoke can reach its hub, so it refuses the standby, and nothing runs yet.
    expect(standby.webhooks.status()).toMatchObject({ queued: 1, forwarded: 0 });
    expect(spoke.spokeWebhooks.view().endpoints[0]?.deliveries ?? 0).toBe(0);

    // The split heals: the standby steps down and hands the delivery to the hub.
    network.heal(hub.address, standby.address);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(false);
    expect(standby.webhooks.status().queued).toBe(0);
    expect(hub.webhooks.status().queued).toBe(1);
    await hub.webhooks.tick();
    const view = spoke.spokeWebhooks.view();
    expect(view.endpoints[0]?.deliveries).toBe(1);
    expect(view.log.filter((entry) => entry.outcome === "accepted")).toHaveLength(1);
  });

  it("carries paired device relays through a standing-in standby while the hub is down and tears them down on step-down", async () => {
    const network = new HubTestNetwork();
    const hub = await start(network, "Mac mini", 50);
    const standby = await start(network, "Standby", 51);
    const spoke = await start(network, "Laptop", 52);
    expect(hub.hub.enable(window).status).toBe("enabled");
    await join(hub, standby);
    await join(hub, spoke);
    standby.spoke.setGrant(
      { items: ["roster", "introduce", "owners", "standby", "relay"], actProjects: [] },
      window,
    );
    spoke.spoke.setGrant(
      { items: ["roster", "introduce", "owners", "standby", "relay"], actProjects: [] },
      window,
    );
    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    if (ordered.status !== "ordered") throw new Error(JSON.stringify(ordered));
    await vi.waitFor(() =>
      expect(spoke.state.load().link?.roster.roster.standbyOrder ?? []).toHaveLength(1),
    );
    hub.relayHub.setEnabled(true, window);
    setServeWhileStandingIn({
      state: standby.state,
      enabled: true,
      principal: window,
      record: (change) => standby.records.push(change),
    });
    await standby.failover.tick();
    await spoke.failover.tick();

    const makeDevice = () => {
      const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
      const der = publicKey.export({ format: "der", type: "spki" });
      return {
        pem: String(publicKey.export({ format: "pem", type: "spki" })).trim(),
        spki: der.toString("base64url"),
        fingerprint: createHash("sha256").update(der).digest("hex"),
        sign: (payload: string) =>
          sign("sha256", Buffer.from(payload), {
            key: privateKey,
            dsaEncoding: "ieee-p1363",
          }).toString("base64url"),
      };
    };

    const spokeDevice = makeDevice();
    const spokeReg = spoke.gateway.admitIntroducedDevice({
      devicePublicKey: spokeDevice.pem,
      deviceLabel: "Phone",
      origin: spoke.origin,
      sourceClass: "tailscale",
    });
    await spoke.spokeRelay.allow(String(spokeReg.deviceId), true, window);

    const standbyDevice = makeDevice();
    const standbyReg = standby.gateway.admitIntroducedDevice({
      devicePublicKey: standbyDevice.pem,
      deviceLabel: "Standby Phone",
      origin: standby.origin,
      sourceClass: "tailscale",
    });
    await standby.spokeRelay.allow(String(standbyReg.deviceId), true, window);

    // Standby received copies of both the spoke's and its own relay device keys.
    expect(standby.relayHub.status().hosts).toBe(2);

    const standbyEntrance = await startEntrance(standby);
    const spokePin = spoke.listener.tlsPin;
    const standbyPin = standby.listener.tlsPin;
    if (spokePin === null || standbyPin === null) throw new Error("Missing listener pin.");

    const relayTo = (
      target: HubTestHost,
      pin: string,
      key: ReturnType<typeof makeDevice>,
      port: number,
    ) =>
      createRelayedListenerFetch({
        origin: target.origin,
        trust: { current: { kind: "pinned", pin } },
        relay: {
          url: `ws://127.0.0.1:${port}/relay/v1`,
          targetMemberId: target.hostId,
          hubMemberId: hub.hostId,
          admit: async (payload) => ({ signature: key.sign(payload), deviceSpki: key.spki }),
          timeoutMs: 5_000,
        },
      });

    // While the hub is up, standby's entrance forwards /relay/v1 to the acting hub.
    const beforeMarker = randomBytes(16).toString("base64url");
    const beforeUrl = new URL("/api/remote/hello", spoke.origin);
    beforeUrl.searchParams.set(HOST_HELLO_CLIENT_NONCE_PARAMETER, beforeMarker);
    const beforeRes = await relayTo(spoke, spokePin, spokeDevice, standbyEntrance.port)(beforeUrl);
    expect(beforeRes.status).toBe(200);
    expect(JSON.stringify(await beforeRes.json())).toContain(beforeMarker);

    // Hub stops; after failover time the standby stands in and serves device relays directly.
    network.stop(hub.address);
    await pause(FAILOVER_AFTER_MS + 40);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);

    // Paired device reaches the spoke through the standing-in standby (same hubMemberId!).
    const spokeMarker = randomBytes(16).toString("base64url");
    const spokeUrl = new URL("/api/remote/hello", spoke.origin);
    spokeUrl.searchParams.set(HOST_HELLO_CLIENT_NONCE_PARAMETER, spokeMarker);
    const spokeRes = await relayTo(spoke, spokePin, spokeDevice, standbyEntrance.port)(spokeUrl);
    expect(spokeRes.status).toBe(200);
    expect(JSON.stringify(await spokeRes.json())).toContain(spokeMarker);

    // Paired device also reaches the standby itself via in-process local relay tunnel.
    const selfMarker = randomBytes(16).toString("base64url");
    const selfUrl = new URL("/api/remote/hello", standby.origin);
    selfUrl.searchParams.set(HOST_HELLO_CLIENT_NONCE_PARAMETER, selfMarker);
    const selfRes = await relayTo(
      standby,
      standbyPin,
      standbyDevice,
      standbyEntrance.port,
    )(selfUrl);
    expect(selfRes.status).toBe(200);
    expect(JSON.stringify(await selfRes.json())).toContain(selfMarker);

    // Unauthorized device key is refused by the standing-in standby.
    await expect(
      relayTo(
        spoke,
        spokePin,
        makeDevice(),
        standbyEntrance.port,
      )(new URL("/api/remote/hello", spoke.origin)),
    ).rejects.toThrow("could not be reached");

    // Hub returns: standby steps down, demotes cleanly, and forwards again.
    network.start(hub.address);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(false);
    expect(standby.relayHub.status().tunnels).toBe(0);
  }, 30_000);

  it("refuses standby relay admission on a split network when the spoke can still reach its hub", async () => {
    const network = new HubTestNetwork();
    const hub = await start(network, "Mac mini", 60);
    const standby = await start(network, "Standby", 61);
    const spoke = await start(network, "Laptop", 62);
    expect(hub.hub.enable(window).status).toBe("enabled");
    await join(hub, standby);
    await join(hub, spoke);
    standby.spoke.setGrant(standbyGrant, window);
    spoke.spoke.setGrant(
      { items: ["roster", "introduce", "owners", "standby", "relay"], actProjects: [] },
      window,
    );
    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    if (ordered.status !== "ordered") throw new Error(JSON.stringify(ordered));
    await vi.waitFor(() =>
      expect(spoke.state.load().link?.roster.roster.standbyOrder ?? []).toHaveLength(1),
    );
    hub.relayHub.setEnabled(true, window);
    setServeWhileStandingIn({
      state: standby.state,
      enabled: true,
      principal: window,
      record: (change) => standby.records.push(change),
    });
    await standby.failover.tick();
    await spoke.failover.tick();

    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const der = publicKey.export({ format: "der", type: "spki" });
    const reg = spoke.gateway.admitIntroducedDevice({
      devicePublicKey: String(publicKey.export({ format: "pem", type: "spki" })).trim(),
      deviceLabel: "Phone",
      origin: spoke.origin,
      sourceClass: "tailscale",
    });
    await spoke.spokeRelay.allow(String(reg.deviceId), true, window);
    const standbyEntrance = await startEntrance(standby);
    const spokePin = spoke.listener.tlsPin;
    if (spokePin === null) throw new Error("Missing listener pin.");

    // Split ONLY hub <-> standby; spoke still reaches hub.
    network.split(hub.address, standby.address);
    await pause(FAILOVER_AFTER_MS + 40);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);

    const relayed = createRelayedListenerFetch({
      origin: spoke.origin,
      trust: { current: { kind: "pinned", pin: spokePin } },
      relay: {
        url: `ws://127.0.0.1:${standbyEntrance.port}/relay/v1`,
        targetMemberId: spoke.hostId,
        hubMemberId: hub.hostId,
        admit: async (payload) => ({
          signature: sign("sha256", Buffer.from(payload), {
            key: privateKey,
            dsaEncoding: "ieee-p1363",
          }).toString("base64url"),
          deviceSpki: der.toString("base64url"),
        }),
        timeoutMs: 5_000,
      },
    });
    // Spoke probes hub, sees hub is reachable, and refuses the standby's tunnel (no split-brain).
    await expect(relayed(new URL("/api/remote/hello", spoke.origin))).rejects.toThrow();
    expect(standby.relayHub.status().tunnels).toBe(0);
  }, 30_000);
});
