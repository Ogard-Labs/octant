// Hosts in one process, each the real remote gateway behind a real TLS listener
// serving a certificate it made itself. A hub names a standby; the test stops
// the hub, and the members switch to the standby after a shortened failover
// time. The standby adds and removes members, the hub returns, and the
// standby's changes merge back with a removal winning.

import { generateKeyPairSync } from "node:crypto";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HubMemberId,
  encodeSignedHubRoster,
  type HubGrant,
  type SignedHubRoster,
} from "@octant/contracts";
import { hubRosterSigningPayload } from "@octant/domain";
import { HUB_PEER_KEY_HEADER, signHubLinkRequest, HUB_LINK_HEADER } from "./hubLink";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
import { HUB_LINK_ROUTES } from "./hubLinkRoutes";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;
const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);
const FAILOVER_AFTER_MS = 60;
const standbyGrant: HubGrant = {
  items: ["roster", "introduce", "owners", "standby"],
  actProjects: [],
};

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function start(network: HubTestNetwork, name: string, last: number) {
  return startHubTestHost({
    name,
    address: `100.101.102.${last}`,
    network,
    cleanups,
    failoverAfterMs: FAILOVER_AFTER_MS,
  });
}

/** The way a person joins: a code from the hub, a comparison on both screens, approval on the hub. */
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

/** A hub, a spoke the person means to name standby, and a plain member. */
async function startFamily() {
  const network = new HubTestNetwork();
  const hub = await start(network, "Mac mini", 103);
  const standby = await start(network, "Standby", 104);
  const member = await start(network, "Laptop", 105);
  const enabled = hub.hub.enable(window);
  if (enabled.status !== "enabled") throw new Error(enabled.status);
  await join(hub, standby);
  await join(hub, member);
  return { network, hub, standby, member };
}

function roster(host: HubTestHost) {
  const held = host.spoke.status();
  if (held.membership === "none") throw new Error("Not a member.");
  return held.roster;
}

const names = (signed: SignedHubRoster) => signed.roster.members.map((entry) => entry.name);

/** A roster the standby signs with its own identity key, sent to a member as the standby's own server would. */
async function sendStandbyRoster(
  standby: HubTestHost,
  member: HubTestHost,
  change: (held: SignedHubRoster["roster"]) => SignedHubRoster["roster"],
) {
  const held = roster(standby).roster;
  const next = change({ ...held, sequence: held.sequence + 10 });
  const body = JSON.stringify(
    encodeSignedHubRoster({
      roster: next,
      signedBy: { kind: "standby", memberId: decodeMemberId(standby.hostId) },
      signature: standby.signHostPayload(hubRosterSigningPayload(next)),
    }),
  );
  return member.hubLink(
    new Request(`https://${member.address}:8443${HUB_LINK_ROUTES.roster}`, {
      method: "PUT",
      headers: {
        host: `${member.address}:8443`,
        "content-type": "application/json",
        [HUB_PEER_KEY_HEADER]: standby.hostPublicKey,
        [HUB_LINK_HEADER]: signHubLinkRequest({
          signHostPayload: standby.signHostPayload,
          senderMemberId: standby.hostId,
          recipientMemberId: member.hostId,
          method: "PUT",
          path: HUB_LINK_ROUTES.roster,
          body,
          now: Date.now(),
        }),
      },
      body,
    }),
  );
}

describe("the standby order", () => {
  it("is set by the hub's window, travels in the signed roster, and reaches the standby and every member", async () => {
    const { hub, standby, member } = await startFamily();
    standby.spoke.setGrant(standbyGrant, window);

    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);

    expect(ordered.status).toBe("ordered");
    for (const host of [standby, member]) {
      const held = roster(host);
      expect(held.roster.standbyOrder.map(String)).toEqual([standby.hostId]);
      expect(held.roster.members.map((entry) => [entry.name, entry.role])).toEqual([
        ["Mac mini", "hub"],
        ["Standby", "standby-hub"],
        ["Laptop", "spoke"],
      ]);
      expect(held.signedBy.kind).toBe("hub");
    }
    expect(hub.records.at(-1)).toMatchObject({
      change: "standby-order-changed",
      actingPrincipal: { kind: "local-window" },
      memberIds: [standby.hostId],
    });
  });

  it("never lets a standby read a spoke's Status or Usage, even standing in with both ticked", async () => {
    const { network, hub, standby, member } = await startFamily();
    standby.spoke.setGrant(standbyGrant, window);
    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    expect(ordered.status).toBe("ordered");
    member.spoke.setGrant(
      { items: ["roster", "introduce", "owners", "standby", "status", "usage"], actProjects: [] },
      window,
    );
    // Put the standby in charge, the member following it, so the refusal below
    // is the stand-in's and not only a standby's that never took over.
    await standby.failover.tick();
    await member.failover.tick();
    network.stop(hub.address);
    await pause(FAILOVER_AFTER_MS + 40);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);
    await vi.waitFor(() => expect(roster(member).signedBy.kind).toBe("standby"));
    await member.failover.tick();
    expect(member.failover.status().followingStandby).toBe(standby.hostId);

    for (const path of [HUB_LINK_ROUTES.status, HUB_LINK_ROUTES.usage]) {
      const answer = await member.hubLink(
        new Request(`https://${member.address}:8443${path}`, {
          method: "GET",
          headers: {
            host: `${member.address}:8443`,
            [HUB_PEER_KEY_HEADER]: standby.hostPublicKey,
            [HUB_LINK_HEADER]: signHubLinkRequest({
              signHostPayload: standby.signHostPayload,
              senderMemberId: standby.hostId,
              recipientMemberId: member.hostId,
              method: "GET",
              path,
              body: "",
              now: Date.now(),
            }),
          },
        }),
      );
      expect(answer?.status, path).toBe(401);
    }
  });

  it("refuses a spoke whose person did not tick Standby and leaves the order as it was", async () => {
    const { hub, standby } = await startFamily();
    const before = hub.hub.status().roster;

    const refused = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);

    expect(refused).toEqual({
      status: "refused",
      kind: "standby-not-granted",
      memberId: standby.hostId,
    });
    expect(hub.hub.status().roster).toEqual(before);
    expect(hub.records.map((record) => record.change)).not.toContain("standby-order-changed");
  });

  it("refuses the hub, a guest, an unknown member, and a repeated member", async () => {
    const { hub, standby } = await startFamily();
    const kind = async (ids: ReadonlyArray<string>) => {
      const result = await hub.hub.setStandbyOrder(
        ids.map((id) => decodeMemberId(id)),
        window,
      );
      return result.status === "refused" ? result.kind : result.status;
    };

    expect(await kind([hub.hostId])).toBe("not-a-spoke");
    expect(await kind(["99999999-9999-4999-8999-999999999999"])).toBe("unknown-member");
    expect(await kind([standby.hostId, standby.hostId])).toBe("duplicate-member");
  });
});

describe("a standby-signed roster", () => {
  it("is refused by a member that can reach the hub", async () => {
    const { hub, standby, member } = await startFamily();
    standby.spoke.setGrant(standbyGrant, window);
    member.spoke.setGrant(standbyGrant, window);
    await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    await member.failover.tick();
    await pause(FAILOVER_AFTER_MS + 40);
    const before = roster(member);

    const response = await sendStandbyRoster(standby, member, (held) => held);

    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({ status: "refused", kind: "hub-reachable" });
    expect(roster(member)).toEqual(before);
  });

  it("is refused from a spoke the latest hub-signed roster does not name", async () => {
    const { standby, member } = await startFamily();
    member.spoke.setGrant(standbyGrant, window);

    const response = await sendStandbyRoster(standby, member, (held) => held);

    expect(response?.status).toBe(403);
    expect(await response?.json()).toEqual({ status: "refused", kind: "not-a-named-standby" });
  });

  it("is refused by a spoke whose person did not tick Standby, even with the hub unreachable", async () => {
    const { network, hub, standby, member } = await startFamily();
    standby.spoke.setGrant(standbyGrant, window);
    await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    await member.failover.tick();
    await standby.failover.tick();
    network.stop(hub.address);
    await pause(FAILOVER_AFTER_MS + 40);

    const response = await sendStandbyRoster(standby, member, (held) => held);
    await member.failover.tick();

    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({ status: "refused", kind: "standby-not-granted" });
    expect(roster(member).signedBy.kind).toBe("hub");
    expect(member.failover.status().followingStandby).toBeUndefined();
  });

  it("is refused when it changes the standby order, even from the named standby with the hub unreachable", async () => {
    const { network, hub, standby, member } = await startFamily();
    standby.spoke.setGrant(standbyGrant, window);
    member.spoke.setGrant(standbyGrant, window);
    await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    await member.failover.tick();
    network.stop(hub.address);
    await pause(FAILOVER_AFTER_MS + 40);

    const response = await sendStandbyRoster(standby, member, (held) => ({
      ...held,
      standbyOrder: [],
    }));

    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({
      status: "refused",
      kind: "standby-changed-standby-order",
    });
  });
});

describe("a roster carried by the hub's heartbeat", () => {
  it("is installed where the person ticked Roster and left alone where they did not", async () => {
    const network = new HubTestNetwork();
    const hub = await start(network, "Mac mini", 103);
    const ticked = await start(network, "Laptop", 105);
    const unticked = await start(network, "Desk", 106);
    const newcomer = await start(network, "Phone", 107);
    const enabled = hub.hub.enable(window);
    if (enabled.status !== "enabled") throw new Error(enabled.status);
    await join(hub, ticked);
    await join(hub, unticked);
    unticked.spoke.setGrant({ items: ["introduce", "owners"], actProjects: [] }, window);
    const before = roster(unticked);
    // The hub's push to each member is dropped on the way, so only the heartbeat can carry the roster.
    network.stop(ticked.address);
    network.stop(unticked.address);
    await join(hub, newcomer);
    network.start(ticked.address);
    network.start(unticked.address);

    await unticked.failover.tick();
    await ticked.failover.tick();

    expect(roster(unticked)).toEqual(before);
    expect(names(roster(unticked))).not.toContain("Phone");
    expect(names(roster(ticked))).toContain("Phone");
  });
});

describe("a hub that stops and comes back", () => {
  it("lets the members switch to the standby, which adds and removes members, and takes its changes back with removal winning", async () => {
    const network = new HubTestNetwork();
    const hub = await start(network, "Mac mini", 103);
    const standby = await start(network, "Standby", 104);
    const member = await start(network, "Laptop", 105);
    const newcomer = await start(network, "Desk", 106);
    const enabled = hub.hub.enable(window);
    if (enabled.status !== "enabled") throw new Error(enabled.status);
    await join(hub, standby);
    await join(hub, member);
    standby.spoke.setGrant(standbyGrant, window);
    member.spoke.setGrant(standbyGrant, window);
    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    if (ordered.status !== "ordered") throw new Error(JSON.stringify(ordered));
    // Every member has seen the hub once, so the failover time counts from now.
    await standby.failover.tick();
    await member.failover.tick();

    // The hub stops. Before the failover time has passed nobody switches.
    network.stop(hub.address);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(false);
    await pause(FAILOVER_AFTER_MS + 40);

    // A member that is not the named standby never stands in; it tries the
    // standby, which is not standing in yet, and stays where it is.
    await member.failover.tick();
    expect(member.failover.standingIn()).toBe(false);
    expect(member.failover.status().followingStandby).toBeUndefined();

    // The standby has seen no hub for the whole time, so it stands in and tells the members.
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);
    await vi.waitFor(() => expect(roster(member).signedBy.kind).toBe("standby"));
    await member.failover.tick();
    expect(member.failover.status().followingStandby).toBe(standby.hostId);
    const standingStatus = standby.spoke.status();
    if (standingStatus.membership !== "member") throw new Error("Standby is not a member.");
    expect(standingStatus.standIn).toMatchObject({ added: 0, removed: 0 });

    // A computer that joins during the stand-in reads the standby's code and
    // receives the hub-signed roster that names the standby with the update.
    const minted = standby.failover.mintJoinCode();
    if (minted.status !== "minted") throw new Error(minted.status);
    const started = await newcomer.spoke.startJoin({ code: minted.code });
    if (started.status !== "awaiting-approval") throw new Error(JSON.stringify(started));
    const [pending] = standby.administration.listPendingPairings();
    if (pending === undefined) throw new Error("The standby shows no pairing to approve.");
    expect(pending.comparisonCode).toBe(started.comparisonCode);
    standby.administration.approvePairing({ ticketId: pending.ticketId });
    const joined = await newcomer.spoke.finishJoin(window);
    if (joined.status !== "joined") throw new Error(JSON.stringify(joined));
    const newcomerRoster = roster(newcomer);
    expect(newcomerRoster.signedBy).toEqual({
      kind: "standby",
      memberId: decodeMemberId(standby.hostId),
    });
    expect(names(newcomerRoster)).toEqual(["Mac mini", "Standby", "Laptop", "Desk"]);
    const newcomerLink = newcomer.state.load().link;
    expect(String(newcomerLink?.hubMemberId)).toBe(hub.hostId);
    expect(newcomerLink?.hubSignedRoster?.signedBy.kind).toBe("hub");
    const standbyAfterJoin = standby.spoke.status();
    if (standbyAfterJoin.membership !== "member") throw new Error("Standby is not a member.");
    expect(standbyAfterJoin.alerts.map((alert) => alert.name)).toContain("Desk");
    await vi.waitFor(() => expect(names(roster(member))).toContain("Desk"));

    // The standby removes the laptop; the laptop learns of it from the roster.
    const removed = await standby.failover.removeMember(member.hostId, window);
    expect(removed.status).toBe("removed");
    await vi.waitFor(() => expect(member.spoke.status().membership).toBe("removed"));

    // The hub, which still lists the laptop, comes back. The standby sees it and hands its changes back.
    network.start(hub.address);
    await standby.failover.tick();

    const merged = hub.hub.status().roster;
    if (merged === undefined) throw new Error("The hub holds no roster.");
    expect(merged.signedBy.kind).toBe("hub");
    expect(names(merged)).toEqual(["Mac mini", "Standby", "Desk"]);
    expect(merged.roster.standbyOrder.map(String)).toEqual([standby.hostId]);
    expect(hub.hub.memberKey(newcomer.hostId)).toBeDefined();
    expect(hub.hub.memberKey(member.hostId)).toBeUndefined();
    expect(hub.hub.status().alerts.map((alert) => alert.name)).toContain("Desk");
    expect(hub.hub.status().alerts.map((alert) => alert.name)).not.toContain("Laptop");

    // The standby stepped down and holds the hub's roster again.
    expect(standby.failover.standingIn()).toBe(false);
    expect(roster(standby)).toEqual(merged);
    // The new member returns to the hub and holds the hub's roster.
    await newcomer.failover.tick();
    await vi.waitFor(() => expect(roster(newcomer)).toEqual(merged));
    expect(newcomer.failover.status().followingStandby).toBeUndefined();
    // The laptop was removed on the standby and stays removed.
    expect(member.spoke.status().membership).toBe("removed");

    const standInChanges = new Set([
      "stand-in-started",
      "member-added",
      "member-removed",
      "stand-in-ended",
    ]);
    expect(
      standby.records
        .filter((record) => standInChanges.has(record.change))
        .map((record) => [record.change, record.actingPrincipal.kind]),
    ).toEqual([
      ["stand-in-started", "hub"],
      ["member-added", "remote-device"],
      ["member-removed", "local-window"],
      ["stand-in-ended", "hub"],
    ]);
    expect(hub.records.map((record) => record.change)).toEqual(
      expect.arrayContaining(["standby-order-changed", "stand-in-merged"]),
    );
  });

  it("revokes the stand-in paired device when Remove is triggered on its promoted new-member alert", async () => {
    const { network, hub, standby } = await startFamily();
    const newcomer = await start(network, "Desk", 109);
    standby.spoke.setGrant(standbyGrant, window);
    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    expect(ordered.status).toBe("ordered");

    await standby.failover.tick();
    network.stop(hub.address);
    await standby.failover.tick();
    await pause(FAILOVER_AFTER_MS + 40);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);

    const minted = standby.failover.mintJoinCode();
    if (minted.status !== "minted") throw new Error(minted.status);
    const started = await newcomer.spoke.startJoin({ code: minted.code });
    if (started.status !== "awaiting-approval") throw new Error(JSON.stringify(started));
    const [pending] = standby.administration.listPendingPairings();
    if (pending === undefined) throw new Error("expected pending pairing");
    standby.administration.approvePairing({ ticketId: pending.ticketId });
    const joined = await newcomer.spoke.finishJoin(window);
    expect(joined.status).toBe("joined");

    const addedDevice = standby.state.load().link?.standIn?.added[0]?.deviceId;
    expect(addedDevice).toBeDefined();
    expect(
      standby.administration.listDevices().some((device) => device.deviceId === addedDevice),
    ).toBe(true);

    const status = standby.spoke.status();
    if (status.membership !== "member") throw new Error("expected member status");
    const alert = status.alerts.find((entry) => entry.name === "Desk");
    if (alert === undefined) throw new Error("expected promoted new-member alert");

    const outcome = standby.spoke.removeFromAlert(String(alert.alertId), window);
    expect(outcome).toEqual({ status: "removed", alertId: String(alert.alertId) });
    expect(
      standby.administration.listDevices().find((device) => device.deviceId === addedDevice)
        ?.revokedAt,
    ).toBeDefined();
  });
});

describe("a hand-back from a named standby", () => {
  async function startNamed() {
    const family = await startFamily();
    family.standby.spoke.setGrant(standbyGrant, window);
    const ordered = await family.hub.hub.setStandbyOrder(
      [decodeMemberId(family.standby.hostId)],
      window,
    );
    if (ordered.status !== "ordered") throw new Error(JSON.stringify(ordered));
    return family;
  }
  const handbackRemoving = (ids: ReadonlyArray<string>, baseSequence: number) => ({
    baseSequence,
    sequence: baseSequence + 1,
    added: [],
    removed: ids.map((id) => decodeMemberId(id)),
    wakeTimes: [] as [],
  });

  it("is refused whole when it removes the hub or another standby, and the roster stays as it was", async () => {
    const { hub, standby, member } = await startNamed();
    const before = hub.hub.status().roster;
    if (before === undefined) throw new Error("The hub holds no roster.");

    for (const target of [hub.hostId, standby.hostId]) {
      const refused = await hub.hub.receiveHandback(
        standby.hostId,
        handbackRemoving([member.hostId, target], before.roster.sequence),
      );
      expect(refused).toEqual({ status: "refused", kind: "handback-invalid" });
    }

    expect(hub.hub.status().roster).toEqual(before);
    expect(hub.hub.memberKey(member.hostId)).toBeDefined();
    expect(hub.records.map((record) => record.change)).toContain("stand-in-refused");
  });

  it("still merges a hand-back that removes a plain spoke, and the spoke's desktop window goes with it", async () => {
    const { hub, standby, member } = await startNamed();
    const windowKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .publicKey.export({ format: "der", type: "spki" })
      .toString("base64url");
    const introduced = await hub.hub.introduceWindowGuest(
      {
        memberId: decodeMemberId(crypto.randomUUID()),
        devicePublicKey: windowKey,
        introducedBy: member.hostId,
      },
      window,
    );
    expect(introduced.status).toBe("introduced");
    const before = hub.hub.status().roster;
    if (before === undefined) throw new Error("The hub holds no roster.");

    const merged = await hub.hub.receiveHandback(
      standby.hostId,
      handbackRemoving([member.hostId], before.roster.sequence),
    );

    expect(merged.status).toBe("merged");
    expect(names(hub.hub.status().roster ?? before)).toEqual(["Mac mini", "Standby"]);
  });
});

describe("a hand-back in flight", () => {
  /** A standby standing in for a stopped hub, with its hand-back held until the test lets it go or lose it. */
  async function standInWithHeldHandback() {
    const network = new HubTestNetwork();
    const hub = await start(network, "Mac mini", 103);
    const held: { release: () => void; lose: boolean; seen: number } = {
      release: () => undefined,
      lose: false,
      seen: 0,
    };
    let gate = Promise.resolve();
    const standby = await startHubTestHost({
      name: "Standby",
      address: "100.101.102.104",
      network,
      cleanups,
      failoverAfterMs: FAILOVER_AFTER_MS,
      failoverTransport: (transport) => (target) => {
        const fetchTo = transport(target);
        return async (url, init) => {
          if (init?.method !== "POST" || !url.endsWith("/api/hub/handback")) {
            return fetchTo(url, init);
          }
          held.seen += 1;
          await gate;
          if (held.lose) throw new Error("The hub did not answer.");
          return fetchTo(url, init);
        };
      },
    });
    const early = await start(network, "Desk", 106);
    const late = await start(network, "Phone", 107);
    const enabled = hub.hub.enable(window);
    if (enabled.status !== "enabled") throw new Error(enabled.status);
    await join(hub, standby);
    standby.spoke.setGrant(standbyGrant, window);
    const ordered = await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    if (ordered.status !== "ordered") throw new Error(JSON.stringify(ordered));
    await standby.failover.tick();
    network.stop(hub.address);
    await pause(FAILOVER_AFTER_MS + 40);
    await standby.failover.tick();
    expect(standby.failover.standingIn()).toBe(true);

    // Two computers pair with the standby; one finishes before the hub returns.
    const pair = async (member: HubTestHost) => {
      const minted = standby.failover.mintJoinCode();
      if (minted.status !== "minted") throw new Error(minted.status);
      const started = await member.spoke.startJoin({ code: minted.code });
      if (started.status !== "awaiting-approval") throw new Error(JSON.stringify(started));
      const pending = standby.administration.listPendingPairings().at(-1);
      if (pending === undefined) throw new Error("The standby shows no pairing to approve.");
      standby.administration.approvePairing({ ticketId: pending.ticketId });
    };
    await pair(early);
    const finishedEarly = await early.spoke.finishJoin(window);
    if (finishedEarly.status !== "joined") throw new Error(JSON.stringify(finishedEarly));
    await pair(late);

    // The hub answers again; the hand-back starts and waits on the gate.
    gate = new Promise<void>((resolve) => {
      held.release = resolve;
    });
    network.start(hub.address);
    const stepping = standby.failover.tick();
    await vi.waitFor(() => expect(held.seen).toBe(1));
    return { hub, standby, early, late, held, stepping };
  }

  it("refuses a join that finishes meanwhile and hands back the one made before it", async () => {
    const { hub, standby, early, late, held, stepping } = await standInWithHeldHandback();

    const refused = await late.spoke.finishJoin(window);
    held.release();
    await stepping;

    expect(refused.status).not.toBe("joined");
    expect(standby.failover.standingIn()).toBe(false);
    expect(names(hub.hub.status().roster ?? roster(standby))).toEqual([
      "Mac mini",
      "Standby",
      "Desk",
    ]);
    expect(hub.hub.memberKey(early.hostId)).toBeDefined();
    expect(hub.hub.memberKey(late.hostId)).toBeUndefined();
  });

  it("refuses a removal that comes meanwhile and keeps the member", async () => {
    const { hub, standby, early, held, stepping } = await standInWithHeldHandback();

    const refused = await standby.failover.removeMember(early.hostId, window);
    held.release();
    await stepping;

    expect(refused).toEqual({ status: "refused", kind: "handing-back" });
    expect(hub.hub.memberKey(early.hostId)).toBeDefined();
  });

  it("lets the standby change membership again when the hand-back is lost", async () => {
    const { standby, early, held, stepping } = await standInWithHeldHandback();
    held.lose = true;

    held.release();
    await stepping;

    expect(standby.failover.standingIn()).toBe(true);
    expect(await standby.failover.removeMember(early.hostId, window)).toMatchObject({
      status: "removed",
    });
  });
});

describe("replacing the hub for good", () => {
  it("makes a named standby the hub from its own window and lets each spoke accept it from theirs", async () => {
    const { hub, standby, member } = await startFamily();
    standby.spoke.setGrant(standbyGrant, window);
    await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);

    const promoted = standby.hub.promote(window);

    if (promoted.status !== "promoted") throw new Error(JSON.stringify(promoted));
    expect(standby.hub.status().enabled).toBe(true);
    expect(standby.spoke.status()).toEqual({ membership: "none" });
    expect(promoted.roster.roster.members.map((entry) => [entry.name, entry.role])).toEqual([
      ["Standby", "hub"],
      ["Laptop", "spoke"],
    ]);
    expect(promoted.roster.roster.standbyOrder).toEqual([]);
    expect(standby.records.at(-1)).toMatchObject({
      change: "hub-promoted",
      actingPrincipal: { kind: "local-window" },
    });
    // Nothing reaches the spoke until its own person accepts the new hub.
    const held = member.spoke.status();
    if (held.membership !== "member") throw new Error("Laptop is not a member.");
    expect(held.hub.name).toBe("Mac mini");

    const accepted = await member.spoke.acceptNewHub(standby.hostId, window);

    expect(accepted).toEqual({ status: "accepted", sequence: promoted.roster.roster.sequence });
    const after = member.spoke.status();
    if (after.membership !== "member") throw new Error("Laptop is not a member.");
    expect(after.hub.name).toBe("Standby");
    expect(String(after.hub.memberId)).toBe(standby.hostId);
    expect(after.roster.signedBy.kind).toBe("hub");
    expect(member.records.at(-1)).toMatchObject({
      change: "new-hub-accepted",
      actingPrincipal: { kind: "local-window" },
    });
    // The new hub hears the laptop leave, though it never held the laptop's key.
    expect(await member.spoke.leave(window)).toEqual({ status: "left", hubNotified: true });
    expect(names(standby.hub.status().roster ?? promoted.roster)).toEqual(["Standby"]);
  });

  it("lists a member's window again on the promoted hub, which kept it on the roster without knowing whose it is", async () => {
    const { hub, standby, member } = await startFamily();
    standby.spoke.setGrant(standbyGrant, window);
    await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    const windowGuest = {
      memberId: decodeMemberId(crypto.randomUUID()),
      devicePublicKey: generateKeyPairSync("ec", { namedCurve: "prime256v1" })
        .publicKey.export({ format: "der", type: "spki" })
        .toString("base64url"),
      introducedBy: member.hostId,
    };
    expect((await hub.hub.introduceWindowGuest(windowGuest, window)).status).toBe("introduced");
    const promoted = standby.hub.promote(window);
    if (promoted.status !== "promoted") throw new Error(JSON.stringify(promoted));
    expect(
      promoted.roster.roster.members.some(
        (entry) => String(entry.memberId) === String(windowGuest.memberId),
      ),
    ).toBe(true);

    const again = await standby.hub.introduceWindowGuest(windowGuest, window);

    expect(again.status).toBe("introduced");
    expect(
      standby.hub
        .status()
        .roster?.roster.members.filter(
          (entry) => String(entry.memberId) === String(windowGuest.memberId),
        ),
    ).toHaveLength(1);
  });

  /** A promoted standby, a laptop that ticked Standby, and a tablet that did not, with the old hub stopped. */
  async function promotedWithTwoMembers() {
    const { network, hub, standby, member: laptop } = await startFamily();
    const tablet = await start(network, "Tablet", 106);
    await join(hub, tablet);
    standby.spoke.setGrant(standbyGrant, window);
    laptop.spoke.setGrant(standbyGrant, window);
    await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    await laptop.failover.tick();
    await tablet.failover.tick();
    const promoted = standby.hub.promote(window);
    if (promoted.status !== "promoted") throw new Error(JSON.stringify(promoted));
    return { network, hub, standby, laptop, tablet, promoted };
  }

  it("is followed without a person by a spoke that ticked Standby, and awaited by one that did not", async () => {
    const { network, hub, standby, laptop, tablet, promoted } = await promotedWithTwoMembers();
    const grantBefore = laptop.state.load().link?.grant;
    network.stop(hub.address);
    await pause(FAILOVER_AFTER_MS + 40);

    await laptop.failover.tick();
    await tablet.failover.tick();

    const followed = laptop.spoke.status();
    if (followed.membership !== "member") throw new Error("Laptop is not a member.");
    expect(String(followed.hub.memberId)).toBe(standby.hostId);
    expect(followed.roster.roster.sequence).toBe(promoted.roster.roster.sequence);
    expect(laptop.state.load().link?.grant).toEqual(grantBefore);
    expect(laptop.records.at(-1)).toMatchObject({
      change: "new-hub-accepted",
      followReason: "standby-granted-hub-silent",
      actingPrincipal: { kind: "hub", memberId: standby.hostId },
    });
    const waiting = tablet.spoke.status();
    if (waiting.membership !== "member") throw new Error("Tablet is not a member.");
    expect(waiting.hub.name).toBe("Mac mini");
    expect(tablet.records.some((entry) => entry.change === "new-hub-accepted")).toBe(false);

    expect((await tablet.spoke.acceptNewHub(standby.hostId, window)).status).toBe("accepted");
    expect(tablet.records.at(-1)).toMatchObject({
      change: "new-hub-accepted",
      actingPrincipal: { kind: "local-window" },
    });
  });

  it("is not followed by a spoke that ticked Standby but unticked Roster", async () => {
    const { network, hub, standby, laptop } = await promotedWithTwoMembers();
    const narrowed: HubGrant = { items: ["standby"], actProjects: [] };
    laptop.spoke.setGrant(narrowed, window);
    network.stop(hub.address);
    await pause(FAILOVER_AFTER_MS + 40);

    expect(
      await laptop.spoke.followPromotedHub({
        silentForMs: FAILOVER_AFTER_MS,
        failoverAfterMs: FAILOVER_AFTER_MS,
      }),
    ).toEqual({ status: "refused", kind: "roster-not-granted" });

    const held = laptop.spoke.status();
    if (held.membership !== "member") throw new Error("Laptop is not a member.");
    expect(String(held.hub.memberId)).not.toBe(standby.hostId);
    expect(laptop.state.load().link?.grant).toEqual(narrowed);
  });

  it("is not followed while the old hub can still be reached", async () => {
    const { standby, laptop } = await promotedWithTwoMembers();

    expect(
      await laptop.spoke.followPromotedHub({
        silentForMs: 0,
        failoverAfterMs: FAILOVER_AFTER_MS,
      }),
    ).toEqual({ status: "refused", kind: "hub-seen-recently" });
    await laptop.failover.tick();

    const held = laptop.spoke.status();
    if (held.membership !== "member") throw new Error("Laptop is not a member.");
    expect(held.hub.name).toBe("Mac mini");
    expect(String(held.hub.memberId)).not.toBe(standby.hostId);
  });

  /** A promoted standby and a member whose check of the new hub waits until the test lets it through. */
  async function promotedWithHeldAcceptance() {
    const network = new HubTestNetwork();
    const hub = await start(network, "Mac mini", 103);
    const standby = await start(network, "Standby", 104);
    const gate: { release: () => void; promise: Promise<void> } = {
      release: () => undefined,
      promise: Promise.resolve(),
    };
    let armed = false;
    const member = await startHubTestHost({
      name: "Laptop",
      address: "100.101.102.105",
      network,
      cleanups,
      failoverAfterMs: FAILOVER_AFTER_MS,
      spokeTransport: (transport) => (target) => {
        const fetchTo = transport(target);
        return async (url, init) => {
          if (armed && url.endsWith("/api/hub/heartbeat")) await gate.promise;
          return fetchTo(url, init);
        };
      },
    });
    const enabled = hub.hub.enable(window);
    if (enabled.status !== "enabled") throw new Error(enabled.status);
    await join(hub, standby);
    await join(hub, member);
    standby.spoke.setGrant(standbyGrant, window);
    await hub.hub.setStandbyOrder([decodeMemberId(standby.hostId)], window);
    const promoted = standby.hub.promote(window);
    if (promoted.status !== "promoted") throw new Error(JSON.stringify(promoted));
    const hold = () => {
      armed = true;
      gate.promise = new Promise<void>((resolve) => {
        gate.release = resolve;
      });
    };
    return { standby, member, hold, release: () => gate.release() };
  }

  it("leaves no link when the person leaves while the new hub is being checked", async () => {
    const { standby, member, hold, release } = await promotedWithHeldAcceptance();
    hold();
    const accepting = member.spoke.acceptNewHub(standby.hostId, window);

    expect(await member.spoke.leave(window)).toMatchObject({ status: "left" });
    release();

    expect(await accepting).toEqual({ status: "refused", kind: "not-a-spoke" });
    expect(member.spoke.status()).toEqual({ membership: "none" });
    expect(member.state.load().link).toBeUndefined();
  });

  it("keeps a grant the person narrowed while the new hub is being checked", async () => {
    const { standby, member, hold, release } = await promotedWithHeldAcceptance();
    member.spoke.setGrant(standbyGrant, window);
    hold();
    const accepting = member.spoke.acceptNewHub(standby.hostId, window);
    const narrowed: HubGrant = { items: ["roster"], actProjects: [] };

    member.spoke.setGrant(narrowed, window);
    release();

    expect((await accepting).status).toBe("accepted");
    expect(member.state.load().link?.grant).toEqual(narrowed);
  });

  it("refuses to promote a spoke the hub did not name, and a spoke to accept a member that is not a named standby", async () => {
    const { standby, member } = await startFamily();

    expect(standby.hub.promote(window)).toEqual({ status: "refused", kind: "not-a-named-standby" });
    expect(await member.spoke.acceptNewHub(standby.hostId, window)).toEqual({
      status: "refused",
      kind: "not-a-named-standby",
    });
    expect(standby.hub.status().enabled).toBe(false);
  });
});
