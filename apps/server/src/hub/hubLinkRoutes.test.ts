// What the hub may and may not do on a spoke, and what a stranger may not do
// on either. Host A is the hub, host B a spoke that joined it; A's identity key
// signs the requests, as A's own server would.

import { createHmac, randomUUID } from "node:crypto";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HUB_WAKE_MAX_SPOKES,
  HUB_WAKE_MAX_TIMES_PER_SPOKE,
  HubMemberId,
  MAX_QUESTIONNAIRE_ANSWER_LENGTH,
  PairedDeviceAlert,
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
import { THREAD_MOVE_ROUTES } from "./threadMoveService";
import { PEER_DELEGATION_ROUTES } from "./peerDelegationRoutes";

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

describe("the answer a member takes for a delegated helper's question", () => {
  it("fits the longest answer a sender takes, however its characters encode, under the route's limit", () => {
    const policy = createRemoteRoutePolicy({ origin: "https://100.101.102.103:8443" });
    const decision = policy.inspect(
      new Request(`https://100.101.102.103:8443${PEER_DELEGATION_ROUTES.answer}`, {
        method: "POST",
        headers: {
          host: LISTENER_HOST,
          [HUB_LINK_HEADER]: "v1.x",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );
    if (decision.kind !== "allow") throw new Error(JSON.stringify(decision));
    const limit = decision.route?.maxBodyBytes ?? 0;
    // A control character is six bytes once escaped, the most any one
    // character takes; a quote or backslash two, a CJK character three.
    for (const character of ["\u0001", '"', "調"]) {
      const body = JSON.stringify({
        requestId: randomUUID(),
        questionId: randomUUID(),
        answer: character.repeat(MAX_QUESTIONNAIRE_ANSWER_LENGTH),
      });
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(limit);
    }
  });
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
      [REMOTE_HUB_LINK_ROUTE_IDS.delegate, "POST", PEER_DELEGATION_ROUTES.create],
      [REMOTE_HUB_LINK_ROUTE_IDS.delegationStatus, "POST", PEER_DELEGATION_ROUTES.status],
      [REMOTE_HUB_LINK_ROUTE_IDS.delegationCancel, "POST", PEER_DELEGATION_ROUTES.cancel],
      [REMOTE_HUB_LINK_ROUTE_IDS.delegationRead, "POST", PEER_DELEGATION_ROUTES.read],
      [REMOTE_HUB_LINK_ROUTE_IDS.delegationFollowUp, "POST", PEER_DELEGATION_ROUTES.followUp],
      [REMOTE_HUB_LINK_ROUTE_IDS.delegationAnswer, "POST", PEER_DELEGATION_ROUTES.answer],
      [REMOTE_HUB_LINK_ROUTE_IDS.credentialTransfer, "POST", PEER_CREDENTIAL_ROUTE],
      [REMOTE_HUB_LINK_ROUTE_IDS.threadMoveOffer, "POST", THREAD_MOVE_ROUTES.offer],
      [REMOTE_HUB_LINK_ROUTE_IDS.threadMoveChunk, "POST", THREAD_MOVE_ROUTES.chunk],
      [REMOTE_HUB_LINK_ROUTE_IDS.threadMoveFinish, "POST", THREAD_MOVE_ROUTES.finish],
      [REMOTE_HUB_LINK_ROUTE_IDS.threadMoveCommit, "POST", THREAD_MOVE_ROUTES.commit],
      [REMOTE_HUB_LINK_ROUTE_IDS.threadMoveStatus, "POST", THREAD_MOVE_ROUTES.status],
      [REMOTE_HUB_LINK_ROUTE_IDS.threadMoveDiscard, "POST", THREAD_MOVE_ROUTES.discard],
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
    const delegationWithQuery = policy.inspect(
      new Request(`https://100.101.102.103:8443${PEER_DELEGATION_ROUTES.create}?x=1`, {
        method: "POST",
        headers: { host: LISTENER_HOST, "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(delegationWithQuery.kind).toBe("reject");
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
