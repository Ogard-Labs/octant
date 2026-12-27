// Hosts in one process, each the real remote gateway behind a real TLS listener
// serving a certificate it made itself. A spoke whose person ticked Push hands
// checked v2 push messages to the hub; the hub re-checks every free-text field
// and sends directly to Apple/Google using its own credentials. Older v1 spoke
// handoffs are refused with `update-member`.

import { generateKeyPairSync, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeEventActor } from "@octant/contracts";
import { decodeStableHostId, type HubGrant, type UtcTimestamp } from "@octant/contracts";
import { buildPushAlert, REMOTE_PUSH_RATE_LIMITS } from "@octant/domain/push-notification-policy";
import { createDirectPushSender, type DirectPushSender } from "@octant/push-sender";
import { createPushNotificationTokenStore } from "../remote/pushNotificationTokenStore";
import { ThreadNotificationDeliveryService } from "../remote/threadNotificationDeliveryService";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, signHubLinkRequest } from "./hubLink";
import { HUB_LINK_ROUTES } from "./hubLinkRoutes";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;
const FAILOVER_AFTER_MS = 60;
const pushGrant: HubGrant = { items: ["roster", "introduce", "owners", "push"], actProjects: [] };
const noPushGrant: HubGrant = { items: ["roster", "introduce", "owners"], actProjects: [] };

function makeClock() {
  const state = { offset: 0 };
  return { state, now: () => Date.now() + state.offset };
}
type Clock = ReturnType<typeof makeClock>;

function start(
  network: HubTestNetwork,
  clock: Clock,
  name: string,
  last: number,
  extra: Partial<Parameters<typeof startHubTestHost>[0]> = {},
) {
  return startHubTestHost({
    name,
    address: `100.101.102.${last}`,
    network,
    cleanups,
    wakeClock: clock.now,
    failoverAfterMs: FAILOVER_AFTER_MS,
    ...extra,
  });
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

function signedRequest(input: {
  readonly signer: HubTestHost;
  readonly recipient: HubTestHost;
  readonly clock: Clock;
  readonly method: "POST" | "PUT";
  readonly path: string;
  readonly body: unknown;
}) {
  const body = JSON.stringify(input.body);
  return input.recipient.hubLink(
    new Request(`${input.recipient.origin}${input.path}`, {
      method: input.method,
      headers: {
        host: `${input.recipient.address}:8443`,
        "content-type": "application/json",
        [HUB_PEER_KEY_HEADER]: input.signer.hostPublicKey,
        [HUB_LINK_HEADER]: signHubLinkRequest({
          signHostPayload: input.signer.signHostPayload,
          senderMemberId: input.signer.hostId,
          recipientMemberId: input.recipient.hostId,
          method: input.method,
          path: input.path,
          body,
          now: input.clock.now(),
        }),
      },
      body,
    }),
  );
}

const sampleAlert = (hostId: string, threadTitle?: string) =>
  buildPushAlert({
    source: "thread",
    kind: "approval-needed",
    hostId: decodeStableHostId(hostId),
    threadId: "00000000-0000-4000-8000-000000000001",
    mode: "code",
    computerLabel: "Laptop",
    ...(threadTitle === undefined ? {} : { threadTitle }),
    threadTitles: threadTitle !== undefined,
    collapseId: "B".repeat(22),
    sequence: 1,
    occurredAt: "2026-11-28T12:00:00.000Z" as UtcTimestamp,
    heldSecrets: { status: "ready", values: [] },
  });

async function startPair(
  hubExtra: Partial<Parameters<typeof startHubTestHost>[0]> = {},
  laptopExtra: Partial<Parameters<typeof startHubTestHost>[0]> = {},
) {
  const network = new HubTestNetwork();
  const clock = makeClock();
  const hub = await start(network, clock, "Mac mini", 103, hubExtra);
  const laptop = await start(network, clock, "Laptop", 104, laptopExtra);
  const enabled = hub.hub.enable(window);
  if (enabled.status !== "enabled") throw new Error(enabled.status);
  await join(hub, laptop);
  hub.directPush.setEnabled(true, window);
  expect(await hub.push.setEnabled(true, window)).toEqual({ status: "changed", enabled: true });
  laptop.spoke.setGrant(pushGrant, window);
  return { network, clock, hub, laptop };
}

async function enableDirectSender(host: HubTestHost) {
  const privateKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  await host.directPush.storeCredential(
    {
      platform: "ios",
      keyId: "ABCDE12345",
      teamId: "TEAM123456",
      bundleId: "com.example.octant",
      privateKey,
    },
    window,
  );
  host.directPush.setEnabled(true, window);
}

describe("phone notifications via an independent computer", () => {
  const actor = decodeEventActor({ kind: "local-user", actorId: randomUUID() });
  const destination = { deviceId: "phone", platform: "ios", token: "fixture-phone-token" } as const;
  async function link(host: HubTestHost, other: HubTestHost, direction: "usePush" | "offerPush") {
    const peer = other.direct.endpoint();
    if (!peer) throw Error("Missing test listener.");
    return host.direct.change(
      {
        kind: "approve",
        peer,
        expectedVersion: 0,
        access: {
          incoming: "off",
          projects: [],
          outgoing: false,
          sendMoves: false,
          receiveMoves: false,
          [direction]: true,
        },
      },
      actor,
      () => true,
    );
  }
  it("uses one mutually approved sender without thread access, with direct fallback if the sender is offline", async () => {
    const network = new HubTestNetwork(),
      clock = makeClock();
    const offered: string[] = [];
    const owner = await start(network, clock, "Laptop", 61, {
      pushHandoffTransport: (transport) => (target) => async (url, init) => {
        if (url.endsWith("/api/computers/push") && init?.body) offered.push(init.body);
        return transport(target)(url, init);
      },
    });
    const repeatedClaims: number[] = [];
    const sender: HubTestHost = await start(network, clock, "Studio", 62, {
      pushHandoffTransport: (transport) => (target) => async (url, init) => {
        const reply = await transport(target)(url, init);
        const path = "/api/computers/push";
        if (url.endsWith(path) && init?.body && reply.ok) {
          // A new signed request for the same live offer must still be refused.
          const signature = signHubLinkRequest({
            signHostPayload: sender.signHostPayload,
            senderMemberId: sender.hostId,
            recipientMemberId: owner.hostId,
            method: "POST",
            path,
            body: init.body,
            now: clock.now(),
          });
          const retry = await transport(target)(url, {
            ...init,
            headers: { ...init.headers, [HUB_LINK_HEADER]: signature },
          });
          repeatedClaims.push(retry.status);
        }
        return reply;
      },
    });
    const other = await start(network, clock, "Other", 63);
    const message = sampleAlert(owner.hostId, "Review");
    const deliver = () => owner.pushDelivery.send({ destination, message });
    expect((await link(owner, sender, "usePush")).status).toBe("saved");
    expect((await link(owner, other, "usePush")).status).toBe("refused");
    expect(owner.direct.senders.listFullMembers()).toEqual([]);
    await enableDirectSender(sender);
    expect(await owner.phoneStatus()).toMatchObject({ status: "unavailable" });
    expect(await deliver()).toMatchObject({ kind: "failed" });
    expect(sender.directSent).toHaveLength(0);
    expect((await link(sender, owner, "offerPush")).status).toBe("saved");
    expect(await owner.phoneStatus()).toEqual({
      status: "available",
      platforms: { ios: true, android: false },
    });
    const refreshing = sender.directPush.pushStatusForPhone(false);
    sender.directPush.setEnabled(false, window);
    expect(await refreshing).toEqual({ status: "unavailable", reason: "off" });
    expect(await owner.phoneStatus()).toMatchObject({ status: "unavailable" });
    sender.directPush.setEnabled(true, window);
    expect(await deliver()).toEqual({ kind: "delivered" });
    expect(sender.directSent).toEqual([
      { platform: "ios", token: destination.token, message, requestCurrent: expect.any(Function) },
    ]);
    expect(repeatedClaims).toEqual([403]);
    expect(offered.length).toBeGreaterThan(0);
    expect(JSON.stringify(offered)).not.toMatch(/fixture-phone-token|Review/);
    expect(JSON.stringify(sender.records)).not.toContain(destination.token);
    // A computer that uses a notification service itself sends for no other one.
    const service = "https://connect.example";
    await sender.directPush.setRoute({ route: "service", address: service }, window);
    expect(await sender.directPush.pushStatusForPhone(false)).toMatchObject({ service });
    expect(await owner.phoneStatus()).toMatchObject({ status: "unavailable" });
    expect(await deliver()).toMatchObject({ kind: "failed" });
    expect(sender.directSent).toHaveLength(1);
    await sender.directPush.setRoute({ route: "own-key" }, window);
    await enableDirectSender(owner);
    network.stop(sender.address);
    expect(await deliver()).toEqual({ kind: "delivered" });
    expect(owner.directSent).toHaveLength(1);
    expect(sender.directSent).toHaveLength(1);
    network.start(sender.address);
    const peer = owner.direct.endpoint();
    if (!peer) throw new Error("Missing owner");
    expect(
      (
        await sender.direct.change(
          { kind: "revoke", id: peer.id, expectedVersion: 1 },
          actor,
          () => true,
        )
      ).status,
    ).toBe("saved");
    expect(await deliver()).toEqual({ kind: "delivered" });
    expect(owner.directSent).toHaveLength(2);
    expect(sender.directSent).toHaveLength(1);
  });
  it.each(["direct sender", "hub sender", "hub forwarding switch"])(
    "rechecks the %s during credential lookup and permits local fallback",
    async (route) => {
      const forward = vi.fn<DirectPushSender["send"]>();
      const { hub, laptop } = await startPair({ sendOutcome: forward });
      if (route === "direct sender") {
        expect((await link(laptop, hub, "usePush")).status).toBe("saved");
        expect((await link(hub, laptop, "offerPush")).status).toBe("saved");
      }
      const serviceAccount = JSON.stringify({
        client_email: "push@example.com",
        project_id: "demo-project",
        private_key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
          type: "pkcs8",
          format: "pem",
        }),
      });
      const credential = { platform: "android", serviceAccount } as const;
      expect(await hub.directPush.storeCredential(credential, window)).toEqual({
        status: "changed",
      });
      const platformFetch = vi.fn(async () => Response.json({ access_token: "test" }));
      const credentials = hub.directPush.credentialSource();
      forward.mockImplementation(
        createDirectPushSender({
          credentials: {
            ...credentials,
            google: async () => {
              if (route === "hub forwarding switch") await hub.push.setEnabled(false, window);
              else hub.directPush.setEnabled(false, window);
              return credentials.google();
            },
          },
          environment: () => "production",
          now: Date.now,
          fetch: Object.assign(platformFetch, { preconnect: () => undefined }),
        }).send,
      );
      const deliver = () =>
        laptop.pushDelivery.send({
          destination: { ...destination, platform: "android" },
          message: sampleAlert(laptop.hostId),
        });
      expect(await deliver()).toEqual({
        kind: "failed",
        category: "provider-unavailable",
        retryable: false,
      });
      expect(hub.requests).toContain(
        route === "direct sender" ? "POST /api/computers/push" : "POST /api/hub/push",
      );
      expect(await laptop.directPush.storeCredential(credential, window)).toEqual({
        status: "changed",
      });
      laptop.directPush.setEnabled(true, window);
      if (route === "hub forwarding switch") await hub.push.setEnabled(true, window);
      else hub.directPush.setEnabled(true, window);
      expect(await deliver()).toEqual({ kind: "delivered" });
      expect(forward).toHaveBeenCalledTimes(2);
      expect(platformFetch).not.toHaveBeenCalled();
      expect(laptop.directSent).toHaveLength(1);
      if (route === "hub forwarding switch") expect(hub.push.status().spokes).toEqual([]);
    },
  );

  it("never repeats a claimed delivery after a lost reply or discloses a phone registration withdrawn during the claim", async () => {
    const network = new HubTestNetwork(),
      clock = makeClock();
    let lose = true,
      fail = false,
      standing = true,
      withdraw = false;
    const owner = await start(network, clock, "Laptop", 64, {
      pushHandoffTransport: (transport) => (target) => async (url, init) => {
        const reply = await transport(target)(url, init);
        if (url.endsWith("/api/computers/push") && reply.ok) {
          if (lose) throw new Error("Lost reply after send");
          if (!fail) standing = false;
        }
        return reply;
      },
    });
    const sender = await start(network, clock, "Studio", 65, {
      sendOutcome: () => (fail ? "failed" : "accepted"),
      pushHandoffTransport: (transport) => (target) => async (url, init) => {
        if (url.endsWith("/api/computers/push") && withdraw) standing = false;
        return transport(target)(url, init);
      },
    });
    await enableDirectSender(owner);
    await enableDirectSender(sender);
    await link(owner, sender, "usePush");
    await link(sender, owner, "offerPush");
    const deliver = () =>
      owner.pushDelivery.send({
        destination,
        message: sampleAlert(owner.hostId),
        current: () => standing,
      });
    expect(await deliver()).toEqual({
      kind: "failed",
      category: "delivery-unconfirmed",
      retryable: false,
    });
    expect(sender.directSent).toHaveLength(1);
    expect(owner.directSent).toHaveLength(0);
    lose = false;
    expect(await deliver()).toEqual({ kind: "delivered" });
    expect(standing).toBe(false);
    standing = true;
    fail = true;
    expect(await deliver()).toMatchObject({
      kind: "failed",
      retryable: false,
      category: "delivery-unconfirmed",
    });
    withdraw = true;
    expect(await deliver()).toMatchObject({ kind: "failed", retryable: false });
    expect(sender.directSent).toHaveLength(3);
    expect(owner.directSent).toHaveLength(0);
  });
});

describe("v2 hub direct push forwarding", () => {
  const destination = { deviceId: "phone", platform: "ios", token: "fixture-phone-token" } as const;
  const withdrawn = { kind: "failed", retryable: false, category: "destination-without-standing" };

  it("withdraws an answered approval while checking failover and forwards a pending one once", async () => {
    const handoffs: string[] = [];
    const { network, clock, hub, laptop } = await startPair(
      {},
      {
        failoverAfterMs: 0,
        pushHandoffTransport: (transport) => (target) => (url, init) => {
          if (init?.body) handoffs.push(init.body);
          return transport(target)(url, init);
        },
      },
    );
    const standby = await start(network, clock, "Standby", 105, { failoverAfterMs: 0 });
    await join(hub, standby);
    const id = standby.state.load().link?.selfMemberId;
    if (!id) throw new Error("Missing standby membership.");
    const grant: HubGrant = { ...pushGrant, items: [...pushGrant.items, "standby"] };
    standby.spoke.setGrant(grant, window);
    laptop.spoke.setGrant(grant, window);
    expect((await hub.hub.setStandbyOrder([id], window)).status).toBe("ordered");
    await hub.push.tick();
    standby.directPush.setEnabled(true, window);
    network.stop(hub.address);
    await standby.failover.tick();
    await vi.waitFor(() =>
      expect(laptop.spoke.status()).toMatchObject({ rosterSignedBy: "standby" }),
    );

    await enableDirectSender(laptop);
    const message = sampleAlert(laptop.hostId);
    let pending = true;
    const deliver = () =>
      laptop.pushDelivery.send({
        destination,
        message,
        pendingRequest: true,
        current: () => pending,
      });
    const probe = vi.spyOn(laptop.failover, "hubUnreachable");
    const first = deliver();
    expect(probe).toHaveBeenCalledOnce();
    pending = false;
    expect(await first).toEqual(withdrawn);
    expect(handoffs).toHaveLength(0);
    expect(standby.directSent).toHaveLength(0);

    pending = true;
    expect(await deliver()).toEqual({ kind: "delivered" });
    const { platform, token } = destination;
    expect(handoffs.map((body) => JSON.parse(body))).toEqual([
      { version: 2, platform, token, message },
    ]);
    expect(standby.directSent).toEqual([
      { platform, token, message, requestCurrent: expect.any(Function) },
    ]);
    expect(standby.directSent[0]?.requestCurrent?.()).toBe(true);
    expect(laptop.directSent).toHaveLength(0);
  });

  it("withdraws during the pinned dial but keeps an accepted delivery when the approval settles after dispatch", async () => {
    let pending = true;
    const { network, hub, laptop } = await startPair({
      sendOutcome: () => {
        pending = false;
        return "accepted";
      },
    });
    await enableDirectSender(laptop);
    const message = sampleAlert(laptop.hostId);
    const deliver = () =>
      laptop.pushDelivery.send({
        destination,
        message,
        pendingRequest: true,
        current: () => pending,
      });
    const dial = network.network.dial;
    vi.spyOn(network.network, "dial").mockImplementationOnce(async (...args) => {
      const socket = await dial(...args);
      pending = false;
      return socket;
    });
    expect(await deliver()).toEqual(withdrawn);
    expect(hub.directSent).toHaveLength(0);

    pending = true;
    expect(await deliver()).toEqual({ kind: "delivered" });
    expect(pending).toBe(false);
    expect(hub.directSent).toHaveLength(1);
    expect(laptop.directSent).toHaveLength(0);
  });

  it("never repeats or withdraws a push whose hub reply was lost after dispatch", async () => {
    let pending = true;
    let settle = false;
    const { network, hub, laptop } = await startPair(
      {},
      {
        pushHandoffTransport: (transport) => (target) => async (url, init) => {
          const reply = await transport(target)(url, init);
          if (url.endsWith(HUB_LINK_ROUTES.push) && reply.ok) {
            if (settle) pending = false;
            throw new Error("Lost hub reply");
          }
          return reply;
        },
      },
    );
    await enableDirectSender(laptop);
    const deliver = () =>
      laptop.pushDelivery.send({
        destination,
        message: sampleAlert(laptop.hostId),
        pendingRequest: true,
        current: () => pending,
      });
    const unconfirmed = { kind: "failed", retryable: false, category: "delivery-unconfirmed" };
    expect(await deliver()).toEqual(unconfirmed);
    settle = true;
    expect(await deliver()).toEqual(unconfirmed);
    expect(pending).toBe(false);
    expect(hub.directSent).toHaveLength(2);
    expect(laptop.directSent).toHaveLength(0);

    // A failed dial still permits a direct send for a pending request.
    network.stop(hub.address);
    pending = true;
    expect(await deliver()).toEqual({ kind: "delivered" });
    expect(laptop.directSent).toHaveLength(1);
  });

  it("counts unconfirmed sends when the hub fails to save after dispatch and the approval settles", async () => {
    let pending = true;
    const replies: number[] = [];
    const { hub, laptop } = await startPair(
      {},
      {
        pushHandoffTransport: (transport) => (target) => async (url, init) => {
          const reply = await transport(target)(url, init);
          if (url.endsWith(HUB_LINK_ROUTES.push)) {
            replies.push(reply.status);
            pending = false;
          }
          return reply;
        },
      },
    );
    await enableDirectSender(laptop);
    vi.spyOn(hub.state, "save").mockImplementation(() => {
      throw new Error("Cannot persist the forwarding count");
    });
    const now = new Date().toISOString();
    const host = { journal: laptop.journal, hostActorId: randomUUID(), uuid: randomUUID };
    const registrations = createPushNotificationTokenStore({
      ...host,
      dataDirectory: laptop.directory,
    });
    registrations.register({
      ...destination,
      hostId: laptop.hostId,
      deviceId: randomUUID(),
      preferences: {
        approvalNeeded: true,
        waiting: true,
        failure: true,
        completion: true,
        threadTitles: false,
      },
      now,
    });
    const createService = () =>
      new ThreadNotificationDeliveryService({
        ...host,
        registrations,
        transport: laptop.pushDelivery,
        hasStanding: () => true,
        observeCommittedEvent: () => undefined,
        openOnDesktop: () => false,
        readThread: () => ({ mode: "code", title: "Review" }),
        readHeldSecrets: async () => ({ status: "ready", values: [] }),
        computerLabel: () => laptop.name,
        clock: () => now,
        schedule: (run) => run(),
      });
    const ask = async (service: ThreadNotificationDeliveryService, askId: string) => {
      pending = true;
      service.notifyWaitingAsk({ threadId, askId }, () => pending);
      // The first pass checks arrival and queues the delayed dispatch.
      await service.flush();
      await service.flush();
    };
    const threadId = randomUUID();
    const limit = REMOTE_PUSH_RATE_LIMITS.urgent.maximum;
    const service = createService();
    for (let i = 0; i <= limit; i++) await ask(service, `approval-${i}`);
    service.stop();
    // Even with a fresh rate window the saved receipt prevents a duplicate.
    await ask(createService(), "approval-0");
    expect(replies).toEqual(Array(limit).fill(503));
    expect(hub.directSent).toHaveLength(limit);
    expect(laptop.directSent).toHaveLength(0);
    const receipts = laptop.connection
      .prepare(
        `SELECT json_extract(payload_json, '$.outcome') AS outcome,
                json_extract(payload_json, '$.failureCategory') AS category
         FROM event_journal WHERE event_name = 'remote.push-delivery-recorded@1'
         ORDER BY global_sequence`,
      )
      .all();
    expect(receipts).toEqual([
      ...Array.from({ length: limit }, () => ({
        outcome: "failed",
        category: "delivery-unconfirmed",
      })),
      { outcome: "rate-limited", category: null },
    ]);
  });

  it("allows fallback only for an explicit refusal, never an ambiguous hub error", async () => {
    let error: Response | undefined;
    const { hub, laptop } = await startPair(
      {},
      {
        pushHandoffTransport: (transport) => (target) => async (url, init) =>
          error ?? transport(target)(url, init),
      },
    );
    await enableDirectSender(laptop);
    const deliver = () =>
      laptop.pushDelivery.send({ destination, message: sampleAlert(laptop.hostId) });
    const unconfirmed = { kind: "failed", category: "delivery-unconfirmed", retryable: false };
    error = Response.json({ status: "refused", kind: "sender-off" }, { status: 503 });
    expect(await deliver()).toEqual(unconfirmed);
    error = Response.json({ kind: "sender-off" }, { status: 403 });
    expect(await deliver()).toEqual(unconfirmed);
    error = new Response(null, { status: 403 });
    expect(await deliver()).toEqual(unconfirmed);
    expect(laptop.directSent).toHaveLength(0);
    error = undefined;
    hub.directPush.setEnabled(false, window);
    expect(await deliver()).toEqual({ kind: "delivered" });
    expect(laptop.directSent).toHaveLength(1);
    expect(hub.directSent).toHaveLength(0);
  });

  it("forwards a spoke's checked v2 message directly through the hub's own sender", async () => {
    const { hub, laptop } = await startPair();
    const message = sampleAlert(laptop.hostId, "Ship release");

    expect(laptop.pushDelivery.providerDelivery()).toBe("available");
    await expect(
      laptop.pushDelivery.send({
        destination: { deviceId: "device-1", platform: "ios", token: "apns-token-1" },
        message,
      }),
    ).resolves.toEqual({ kind: "delivered" });

    expect(hub.directSent).toHaveLength(1);
    expect(hub.directSent[0]?.platform).toBe("ios");
    expect(hub.directSent[0]?.token).toBe("apns-token-1");
    expect(hub.directSent[0]?.message).toMatchObject({
      type: "alert",
      alert: {
        version: 2,
        kind: "approval-needed",
        title: "Approval needed: Ship release",
      },
    });
  });

  it("refuses a spoke that has not granted Push, refuses when hub sender is off, and enforces per-spoke rate limits", async () => {
    const { hub, laptop } = await startPair({ pushMaxPerMinute: 3 });
    const message = sampleAlert(laptop.hostId);

    laptop.spoke.setGrant(noPushGrant, window);
    expect(laptop.pushDelivery.providerDelivery()).toBe("unavailable");

    laptop.spoke.setGrant(pushGrant, window);
    hub.directPush.setEnabled(false, window);
    await expect(
      laptop.pushDelivery.send({
        destination: { deviceId: "device-1", platform: "ios", token: "apns-token-1" },
        message,
      }),
    ).resolves.toMatchObject({ kind: "failed", retryable: false, category: "hub-refused" });

    hub.directPush.setEnabled(true, window);
    for (let i = 0; i < 2; i += 1) {
      await expect(
        laptop.pushDelivery.send({
          destination: { deviceId: "device-1", platform: "ios", token: "apns-token-1" },
          message,
        }),
      ).resolves.toEqual({ kind: "delivered" });
    }
    await expect(
      laptop.pushDelivery.send({
        destination: { deviceId: "device-1", platform: "ios", token: "apns-token-1" },
        message,
      }),
    ).resolves.toMatchObject({ kind: "failed", retryable: true, category: "hub-refused" });
  });

  it("refuses a legacy v1 sealed handoff from an older spoke with update-member", async () => {
    const { clock, hub, laptop } = await startPair();
    const response = await signedRequest({
      signer: laptop,
      recipient: hub,
      clock,
      method: "POST",
      path: HUB_LINK_ROUTES.push,
      body: {
        body: '{"capability":"v1.k1.legacy","envelope":{}}',
        hostKey: laptop.hostPublicKey,
        timestamp: new Date(clock.now()).toISOString(),
        signature: "legacy-sig",
      },
    });
    expect(response?.status).toBe(403);
    expect(await response?.json()).toEqual({ status: "refused", kind: "update-member" });
    expect(hub.directSent).toHaveLength(0);
  });
});
