// Computers in one process, each the real remote gateway behind a real TLS
// listener serving a certificate it made itself. A computer whose person allowed
// it tells a linked one when its routines are next due, and a clock the test
// moves brings an occurrence into the lead time. The Wake-on-LAN socket is a
// fake that records what it was given; everything else is the real path.

import { Schema } from "effect";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { decodeEventActor, type ComputerLinkAccess, UtcTimestamp } from "@octant/contracts";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const MINUTE = 60_000;

/** One clock for every computer in a test, so the signatures agree with the checks. */
function makeClock() {
  const state = { offset: 0 };
  return { state, now: () => Date.now() + state.offset };
}

function start(
  network: HubTestNetwork,
  clock: ReturnType<typeof makeClock>,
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
    ...extra,
  });
}

const iso = (ms: number) => decodeTimestamp(new Date(ms).toISOString());

describe("routine reminders between independent computers", () => {
  const actor = decodeEventActor({ kind: "local-user", actorId: randomUUID() });
  async function allow(
    host: HubTestHost,
    other: HubTestHost,
    access: Partial<ComputerLinkAccess>,
    expectedVersion = 0,
  ) {
    const peer = other.direct.endpoint();
    if (!peer) throw new Error("Missing listener.");
    return host.direct.change(
      {
        kind: "approve",
        expectedVersion,
        peer,
        access: {
          incoming: "off",
          outgoing: false,
          sendMoves: false,
          receiveMoves: false,
          projects: [],
          ...access,
        },
      },
      actor,
      () => true,
    );
  }

  it("wakes only for the current reported time, including after restart, without thread access", async () => {
    const network = new HubTestNetwork();
    const clock = makeClock();
    const bodies: string[] = [];
    const owner = await start(network, clock, "Laptop", 51, {
      now: clock.now,
      lanAddresses: ["192.168.1.12"],
      wakeTransport: (transport) => (target) => async (url, init) => {
        if (url.endsWith("/api/computers/wake") && init?.body) bodies.push(init.body);
        return transport(target)(url, init);
      },
    });
    const sender = await start(network, clock, "Studio", 52, { now: clock.now });
    const other = await start(network, clock, "Other", 53, { now: clock.now });
    const due = decodeTimestamp(new Date(clock.now() + 3 * MINUTE).toISOString());
    owner.routines.push({ id: "private-routine", enabled: true, nextDueAt: due });
    expect((await allow(owner, sender, { useWake: "lan" })).status).toBe("saved");
    expect((await allow(owner, other, { useWake: "lan" })).status).toBe("refused");
    expect(owner.direct.senders.listFullMembers()).toEqual([]);
    await owner.reminders.report();
    expect(bodies.join("")).not.toContain(due);
    expect((await allow(sender, owner, { offerWake: "lan" })).status).toBe("saved");
    await owner.reminders.report();
    expect(bodies.join("")).toContain(due);
    expect(bodies.join("")).not.toContain("private-routine");
    const count = bodies.length;
    await owner.reminders.report();
    expect(bodies).toHaveLength(count);
    await sender.reminders.tick();
    expect(sender.magicPackets).toHaveLength(0);
    clock.state.offset += MINUTE + 500;
    network.stop(owner.address);
    network.stop("192.168.1.12");
    sender.restartReminders();
    await sender.reminders.tick();
    expect(sender.magicPackets).toHaveLength(1);
    expect(owner.schedulerPokes.count).toBe(0);
    network.start(owner.address);
    sender.restartReminders();
    await Promise.all([sender.reminders.tick(), sender.reminders.tick()]);
    expect(owner.schedulerPokes.count).toBe(1);
    expect(sender.magicPackets).toHaveLength(1);
    sender.restartReminders();
    await sender.reminders.tick();
    expect(owner.schedulerPokes.count).toBe(1);
    expect(owner.state.load().link).toBeUndefined();
    expect(sender.state.load().hub).toBeUndefined();
  });

  it("retries early reminders and lost replies without nudging twice", async () => {
    const network = new HubTestNetwork();
    const clock = makeClock();
    const owner = await start(network, clock, "Laptop", 56, { now: clock.now });
    let attempts = 0;
    const sender = await start(network, clock, "Studio", 57, {
      wakeClock: () => clock.now() + 4000,
      now: () => clock.now() + 4000,
      wakeTransport: (transport) => (target) => async (url, init) => {
        const reply = await transport(target)(url, init);
        if (url.endsWith("/api/computers/wake") && ++attempts === 2)
          throw new Error("Lost reminder reply");
        return reply;
      },
    });
    await allow(owner, sender, { useWake: "nudge" });
    await allow(sender, owner, { offerWake: "nudge" });
    owner.routines.push({ id: "local", enabled: true, nextDueAt: iso(clock.now() + 122_000) });
    await owner.reminders.report();
    await sender.reminders.tick();
    expect(owner.schedulerPokes.count).toBe(0);
    clock.state.offset += 15_000;
    await sender.reminders.tick();
    expect(owner.schedulerPokes.count).toBe(1);
    await sender.reminders.tick();
    expect(attempts).toBe(3);
    expect(owner.schedulerPokes.count).toBe(1);
  });

  it("starts nothing for a routine turned off or removed since it was reported, and withdraws its time", async () => {
    for (const change of ["off", "removed"] as const) {
      const network = new HubTestNetwork();
      const clock = makeClock();
      const owner = await start(network, clock, "Laptop", 62, { now: clock.now });
      const sender = await start(network, clock, "Studio", 63, { now: clock.now });
      await allow(owner, sender, { useWake: "nudge" });
      await allow(sender, owner, { offerWake: "nudge" });
      const routine = { id: "local", enabled: true, nextDueAt: iso(clock.now() + 45_000) };
      owner.routines.push(routine);
      await owner.reminders.report();
      if (change === "off") owner.routines[0] = { ...routine, enabled: false };
      else owner.routines.length = 0;
      await sender.reminders.tick();
      expect(owner.schedulerPokes.count, change).toBe(0);
      await owner.reminders.report();
      const held = sender.connection.prepare("SELECT * FROM direct_wake_report").all();
      expect(held, change).toEqual([]);
    }
  });

  it("restores unchanged times after a new sender grant and withdraws them on owner revocation", async () => {
    const network = new HubTestNetwork();
    const clock = makeClock();
    const owner = await start(network, clock, "Laptop", 58, {
      now: clock.now,
      lanAddresses: ["192.168.1.12"],
    });
    const sender = await start(network, clock, "Studio", 59, { now: clock.now });
    await allow(owner, sender, { useWake: "lan" });
    await allow(sender, owner, { offerWake: "nudge" });
    owner.routines.push({ id: "local", enabled: true, nextDueAt: iso(clock.now() + 7 * MINUTE) });
    await owner.reminders.report();
    await allow(sender, owner, { offerWake: "lan" }, 1);
    clock.state.offset += 5 * MINUTE + 500;
    await owner.reminders.report();
    await sender.reminders.tick();
    expect(sender.magicPackets).toHaveLength(1);
    expect(owner.schedulerPokes.count).toBe(1);
    owner.routines[0] = { id: "local", enabled: true, nextDueAt: iso(clock.now() + 4 * MINUTE) };
    await owner.reminders.report();
    owner.restartReminders();
    const peer = sender.direct.endpoint();
    if (!peer) throw new Error("Missing sender");
    await owner.direct.change(
      { kind: "revoke", id: peer.id, expectedVersion: 1 },
      actor,
      () => true,
    );
    sender.restartReminders();
    clock.state.offset += 3 * MINUTE;
    await sender.reminders.tick();
    expect(sender.magicPackets).toHaveLength(1);
  });

  it("never wakes a sleeping computer after its own inactivity limit", async () => {
    const network = new HubTestNetwork();
    const clock = makeClock();
    const owner = await start(network, clock, "Laptop", 60, {
      now: clock.now,
      lanAddresses: ["192.168.1.12"],
    });
    const sender = await start(network, clock, "Studio", 61, { now: clock.now });
    await allow(owner, sender, { useWake: "lan", inactivityDays: 1 });
    await allow(sender, owner, { offerWake: "lan" });
    owner.routines.push({
      id: "local",
      enabled: true,
      nextDueAt: iso(clock.now() + 1442 * MINUTE),
    });
    await owner.reminders.report();
    network.stop(owner.address);
    clock.state.offset += 1441 * MINUTE;
    await sender.reminders.tick();
    expect(sender.magicPackets).toHaveLength(0);
  });

  it("keeps the hardware address private under narrower access and ignores changed schedules and revoked links", async () => {
    const network = new HubTestNetwork();
    const clock = makeClock();
    const sent: string[] = [];
    const owner = await start(network, clock, "Laptop", 54, {
      now: clock.now,
      lanAddresses: ["192.168.1.12"],
      wakeTransport: (transport) => (target) => async (url, init) => {
        if (init?.body) sent.push(init.body);
        return transport(target)(url, init);
      },
    });
    const sender = await start(network, clock, "Studio", 55, { now: clock.now });
    expect((await allow(owner, sender, { useWake: "lan" })).status).toBe("saved");
    expect((await allow(sender, owner, { offerWake: "nudge" })).status).toBe("saved");
    const nextAt = (seconds: number) =>
      decodeTimestamp(new Date(clock.now() + seconds * 1000).toISOString());
    owner.routines.push({ id: "local", enabled: true, nextDueAt: nextAt(45) });
    await owner.reminders.report();
    expect(sent.join("")).not.toContain("hardwareAddress");
    owner.routines[0] = { id: "local", enabled: true, nextDueAt: nextAt(90) };
    await sender.reminders.tick();
    expect(owner.schedulerPokes.count).toBe(0);
    await owner.reminders.report();
    await sender.reminders.tick();
    expect(owner.schedulerPokes.count).toBe(1);
    expect(sender.magicPackets).toHaveLength(0);
    owner.routines[0] = { id: "local", enabled: true, nextDueAt: nextAt(100) };
    await owner.reminders.report();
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
    expect((await allow(sender, owner, { offerWake: "lan" }, 2)).status).toBe("saved");
    sender.restartReminders();
    await sender.reminders.tick();
    expect(owner.schedulerPokes.count).toBe(1);
    expect(sender.magicPackets).toHaveLength(0);
  });
});
