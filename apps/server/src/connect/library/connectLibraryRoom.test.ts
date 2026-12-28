// What takes up the room on Octant Connect, and one artifact that a person
// deletes from there: on their computers as hosts have the library, and between
// computers with real keys where it stops half-way.

import { randomBytes, randomUUID } from "node:crypto";
import type { ConnectLibraryPiece } from "@octant/contracts/connect-library";
import { afterEach, describe, expect, it } from "vitest";
import { libraryFilesOf } from "./connectLibraryReplica";
import {
  forgetTestFolders,
  library,
  settle,
  type TestComputer as Computer,
} from "./connectLibrarySync.test-support";
import {
  digestOf,
  EVERYTHING,
  madePicture,
  madeVideo,
  picture,
  seen,
  settleHosts,
  stopTestHosts,
  TestHost,
  testHosts,
  type TestHost as Host,
} from "./connectLibraryService.test-support";

afterEach(async () => {
  await stopTestHosts();
  forgetTestFolders();
});

/** Computers that all have the library on, and nothing in it. */
async function on(...names: ReadonlyArray<string>) {
  const made = await testHosts(...names);
  for (const host of made.hosts) await host.does(EVERYTHING);
  await settleHosts(...made.hosts);
  return made;
}

const roomOf = async (host: Host) => {
  const { room } = await host.does({ kind: "list-room" });
  if (room === undefined) throw new Error("It says nothing of the room.");
  return room;
};
const titles = async (host: Host) => (await roomOf(host)).artifacts.map(({ title }) => title);
const deletes = async (host: Host, canvasId: string) =>
  (await host.does({ kind: "delete-artifact", canvasId: canvasId as never })).deletion;

describe("what takes up the room", () => {
  it("is each artifact with what it shows, the largest first, and adds up", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio, picture(200_000));
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId, shows: [cover.block] });
    await studio.write("Launch day", { canvasId, shows: [cover.block] });
    const notes = await laptop.write("Notes");
    await settleHosts(studio, laptop);

    for (const host of [studio, laptop]) {
      const room = await roomOf(host);
      expect(room.artifacts).toMatchObject([
        { canvasId, title: "Launch day", versions: 2 },
        { canvasId: notes.canvasId, title: "Notes", versions: 1 },
      ]);
      expect(room.artifacts[0]?.bytes).toBeGreaterThan(200_000);
      expect(room).toMatchObject({ goingBytes: 0, shutBytes: 0 });
      expect(room.others).toBeUndefined();
      const sum = room.artifacts.reduce((all, { bytes }) => all + bytes, room.ownBytes);
      expect(sum).toBe(service.bytes);
    }
  });

  it("names what this computer cannot read, and what it deleted itself", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const plan = await studio.write("Plan");
    await settleHosts(studio, laptop);
    laptop.purge(String(plan.canvasId));
    await laptop.look();
    const [artifact] = (await roomOf(laptop)).artifacts;
    expect(artifact).toMatchObject({ canvasId: plan.canvasId, isPurged: true, versions: 1 });
    expect(artifact?.title).toBeUndefined();

    // It never matched digits with the one that wrote this.
    const desk = new TestHost(service, "Desk");
    await studio.listed.accept(desk.listed, 6);
    for (const host of [laptop, desk]) await host.listed.hear();
    await desk.does(EVERYTHING);
    await settleHosts(studio, laptop, desk);
    const room = await roomOf(desk);
    expect(room.artifacts).toEqual([]);
    expect(room.shutBytes).toBeGreaterThan(0);
  });

  it("is only listed while the library is on", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    service.down = "unreachable";
    expect(await studio.refusal({ kind: "list-room" })).toBe("unreachable");
    service.down = undefined;
    await studio.does({ kind: "turn-off" });
    expect(await studio.refusal({ kind: "list-room" })).toBe("library-off");
    const never = await testHosts("Laptop");
    expect(await never.hosts[0]?.refusal({ kind: "list-room" })).toBe("library-off");
  });

  it("is told of from four fifths on, and once more when none is left", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    const space = () => studio.library.status().space;
    expect(space()).toEqual({ bytes: service.bytes, mostBytes: 100_000_000 });

    service.mostBytes = Math.floor((service.bytes / 82) * 100);
    await studio.look();
    expect(space()).toMatchObject({ level: "low" });
    expect(space()?.isSaid).toBeUndefined();
    await studio.does({ kind: "room-said", level: "low" });
    expect(space()).toMatchObject({ level: "low", isSaid: true });

    service.mostBytes = service.bytes;
    await studio.look();
    expect(space()).toMatchObject({ level: "full" });
    expect(space()?.isSaid).toBeUndefined();
    await studio.does({ kind: "room-said", level: "full" });
    studio.restart();
    await studio.look();
    expect(space()).toMatchObject({ level: "full", isSaid: true });

    // Back to low is no news, and after that it is told of again.
    service.mostBytes = Math.floor((service.bytes / 82) * 100);
    await studio.look();
    expect(space()).toMatchObject({ level: "low", isSaid: true });
    service.mostBytes = 100_000_000;
    await studio.look();
    expect(space()?.level).toBeUndefined();
    service.mostBytes = Math.floor((service.bytes / 82) * 100);
    await studio.look();
    expect(space()).toMatchObject({ level: "low" });
    expect(space()?.isSaid).toBeUndefined();
  });

  it("is full where a picture waits for room, though texts still have some", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    service.mostBytes = service.bytes + 300_000;
    await studio.write("Launch", { shows: [madePicture(studio, picture(400_000)).block] });
    await studio.look();
    expect(studio.library.status()).toMatchObject({
      enclosures: { withoutRoom: { things: 1 } },
      space: { level: "full" },
    });
    expect(service.bytes).toBeLessThan((service.mostBytes / 5) * 4);
    await studio.does({ kind: "turn-off" });
    expect(studio.library.status().space?.level).toBeUndefined();
  });

  it("is not told of as little right after a person made some", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    await studio.write("Film", { shows: [madePicture(studio, picture(400_000)).block] });
    const small = await studio.write("Card", {
      shows: [madePicture(studio, picture(30_000)).block],
    });
    await studio.look();
    service.mostBytes = service.bytes;
    await studio.look();
    await studio.does({ kind: "room-said", level: "full" });
    const { library } = await studio.does({ kind: "delete-artifact", canvasId: small.canvasId });
    expect(library.space).toMatchObject({ level: "low", isSaid: true });
  });
});

describe("deleting an artifact from Octant Connect", () => {
  it("makes room at once, and the others show it as deleted with what they have", async () => {
    const { hosts, service } = await on("Studio", "Laptop", "Desk");
    const [studio, laptop, desk] = hosts as [Host, Host, Host];
    const canvasId = randomUUID();
    const waves = madeVideo(studio, randomBytes(300_000));
    await studio.write("Launch", { canvasId });
    const launch = await studio.write("Launch day", { canvasId, shows: [waves.block] });
    const notes = await laptop.write("Notes");
    await settleHosts(studio, laptop, desk);
    const before = service.bytes;

    // On a computer that sent none of it.
    expect(await deletes(laptop, canvasId)).toBe("done");
    expect(service.bytes).toBeLessThan(before - 300_000);
    expect(laptop.library.status().space?.bytes).toBe(service.bytes);
    await settleHosts(studio, laptop, desk);

    for (const host of hosts) {
      expect(host.shownAs(canvasId)).toEqual({ status: "deleted", deletedOn: "Laptop" });
      expect(host.shownAs(String(notes.canvasId))).toMatchObject({ status: "current" });
      expect(host.standing()).toBe("in-step");
      expect(host.library.status().enclosures).toBeUndefined();
      expect(await titles(host)).toEqual(["Notes"]);
      expect(await roomOf(host)).toMatchObject({ goingBytes: 0, shutBytes: 0 });
    }
    // What a computer has stays until it is deleted there for good.
    expect(studio.canvases.has(canvasId)).toBe(true);
    expect(await seen(desk, launch, waves)).toBe(digestOf(waves.bytes));
    const kept = service.bytes;
    for (const host of hosts) host.restart();
    await settleHosts(studio, laptop, desk);
    expect(service.bytes).toBe(kept);
    for (const host of hosts) {
      expect(host.shownAs(canvasId)).toEqual({ status: "deleted", deletedOn: "Laptop" });
      expect(host.standing()).toBe("in-step");
    }
  });

  it("goes for what was deleted for good on this computer before", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const { canvasId } = await studio.write("Launch", { shows: [madePicture(studio).block] });
    await settleHosts(studio, laptop);
    laptop.purge(String(canvasId));
    await laptop.look();
    expect(await deletes(laptop, String(canvasId))).toBe("done");
    await settleHosts(studio, laptop);
    expect(await roomOf(laptop)).toMatchObject({ artifacts: [], goingBytes: 0, shutBytes: 0 });
    expect(laptop.shownAs(String(canvasId))).toBeUndefined();
    expect(studio.shownAs(String(canvasId))?.status).toBe("deleted");
  });

  it("sends it anew where somebody goes on with it, with all that it shows", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const cover = madePicture(studio);
    await studio.write("Launch", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    expect(await deletes(studio, canvasId)).toBe("done");
    await settleHosts(studio, laptop);
    expect(studio.shownAs(canvasId)).toEqual({ status: "deleted", deletedOn: "Studio" });
    expect(await titles(laptop)).toEqual([]);

    laptop.enclosures.forget([canvasId]);
    const later = await studio.write("Launch, moved", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(host.shownAs(canvasId)).toEqual({ status: "current" });
      expect((await roomOf(host)).artifacts).toMatchObject([{ canvasId, versions: 1 }]);
    }
    expect(laptop.synced()).toContain("Launch, moved");
    expect(await seen(studio, later, cover)).toBe(digestOf(cover.bytes));
  });

  it("leaves what was made meanwhile on another computer", async () => {
    const { hosts, service } = await on("Studio", "Laptop", "Desk");
    const [studio, laptop, desk] = hosts as [Host, Host, Host];
    const canvasId = randomUUID();
    const first = await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop, desk);
    laptop.canvases.set(canvasId, [first]);
    service.down = "unreachable";
    await laptop.write("Launch, on the train", { canvasId });
    service.down = undefined;
    expect(await deletes(studio, canvasId)).toBe("done");
    expect(studio.shownAs(canvasId)?.status).toBe("deleted");
    // The desk reads what was made and the note in one look.
    await settleHosts(laptop, studio, desk);
    for (const host of hosts) {
      expect(host.shownAs(canvasId)?.status).not.toBe("deleted");
      expect(await titles(host)).toEqual(["Launch, on the train"]);
    }
  });

  it("does not send what waited, and sends what is made after it", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    // One was signed and did not get there, and one waits for its turn.
    service.down = "unreachable";
    await studio.write("Signed", { canvasId });
    await studio.write("Queued", { canvasId });
    const other = await studio.write("Another artifact");
    service.down = undefined;
    expect(await deletes(studio, canvasId)).toBe("done");
    expect(studio.waiting()).toBe(1);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Another artifact", "Launch"]);
    expect(studio.shownAs(canvasId)).toEqual({ status: "deleted", deletedOn: "Studio" });
    expect(await titles(studio)).toEqual(["Another artifact"]);
    expect(laptop.shownAs(String(other.canvasId))?.status).toBe("current");

    await studio.write("Later", { canvasId });
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Another artifact", "Later", "Launch"].sort());
    expect(laptop.shownAs(canvasId)?.status).toBe("current");
  });

  it("does not send what is on its way out at that moment", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    let goOn = () => undefined as void;
    service.holds = new Promise((resolve) => (goOn = resolve));
    const answer = deletes(studio, canvasId);
    const written = [
      studio.write("Launch, meanwhile", { canvasId }),
      studio.write("Another artifact"),
    ];
    goOn();
    expect(await answer).toBe("done");
    await Promise.all(written);
    expect(studio.waiting()).toBe(0);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Another artifact", "Launch"]);
    expect(studio.shownAs(canvasId)?.status).toBe("deleted");
  });

  it("does not hold up the rest of what waited behind one of its versions", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    service.down = "unreachable";
    await studio.write("Launch, meanwhile", { canvasId });
    await studio.write("Another artifact");
    service.down = undefined;
    let goOn = () => undefined as void;
    service.holds = new Promise((resolve) => (goOn = resolve));
    const answer = deletes(studio, canvasId);
    const sent = studio.sync.drain();
    goOn();
    expect(await answer).toBe("done");
    await sent;
    expect(studio.waiting()).toBe(0);
    expect(studio.synced()).toContain("Another artifact");
  });

  it("goes on by itself where it did not get there, also after a restart", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const cover = madePicture(studio, picture(100_000));
    await studio.write("Launch", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    const before = service.bytes;

    // The note arrives, and what it asks for does not.
    service.dropDown = "unavailable";
    expect(await deletes(studio, canvasId)).toBe("waits");
    expect(await titles(studio)).toEqual([]);
    expect((await roomOf(studio)).goingBytes).toBeGreaterThan(100_000);
    expect(service.bytes).toBeGreaterThanOrEqual(before);
    // It is told of as any other change, and none of those waits for it.
    expect(studio.library.status()).toMatchObject({ standing: "sending", waiting: 1 });
    await studio.write("Notes");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toContain("Notes");
    studio.restart();
    service.dropDown = undefined;
    await studio.look();
    expect(service.bytes).toBeLessThan(before - 90_000);
    expect(await roomOf(studio)).toMatchObject({ goingBytes: 0, shutBytes: 0 });
    expect(studio.standing()).toBe("in-step");
    await laptop.look();
    expect(laptop.shownAs(canvasId)).toEqual({ status: "deleted", deletedOn: "Studio" });
  });

  it("does it once where only the answer was lost", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    const { canvasId } = await studio.write("Launch");
    service.losesDrop = true;
    expect(await deletes(studio, String(canvasId))).toBe("waits");
    const kept = service.bytes;
    await studio.look();
    expect(service.bytes).toBe(kept);
    expect(await roomOf(studio)).toMatchObject({ artifacts: [], goingBytes: 0, shutBytes: 0 });
    expect(studio.standing()).toBe("in-step");
  });

  it("makes room for what had none", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const old = await studio.write("Old", { shows: [madePicture(studio, picture(300_000)).block] });
    await settleHosts(studio, laptop);
    service.mostBytes = service.bytes + 1_000;
    const cover = madePicture(studio, picture(200_000));
    const launch = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    expect(studio.standing()).toBe("full");
    expect(studio.waiting()).toBe(1);

    expect(await deletes(studio, String(old.canvasId))).toBe("done");
    await settleHosts(studio, laptop);
    expect(studio.standing()).toBe("in-step");
    expect(await seen(laptop, launch, cover)).toBe(digestOf(cover.bytes));
    expect(laptop.shownAs(String(old.canvasId))?.status).toBe("deleted");
  });

  it("makes it with a later look too, when all of it was taken meanwhile", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const old = await studio.write("Old", { shows: [madePicture(studio, picture(300_000)).block] });
    await settleHosts(studio, laptop);
    service.sendsLeft = 0;
    expect(await deletes(studio, String(old.canvasId))).toBe("waits");
    service.down = undefined;
    service.mostBytes = service.bytes;
    await studio.write("Launch");
    expect(studio.standing()).toBe("full");
    await settleHosts(studio, laptop);
    expect(studio.standing()).toBe("in-step");
    expect(laptop.synced()).toContain("Launch");
    expect(laptop.shownAs(String(old.canvasId))?.status).toBe("deleted");
  });

  it("leaves nobody waiting for a picture that was still to come", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    service.mostBytes = service.bytes + 300_000;
    const cover = madePicture(studio, picture(400_000));
    const { canvasId } = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    expect(laptop.library.status().enclosures?.toCome).toMatchObject({ things: 1 });
    expect(await deletes(laptop, String(canvasId))).toBe("done");
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(host.library.status().enclosures).toBeUndefined();
      expect(host.standing()).toBe("in-step");
    }
  });

  it("says so where the service keeps some, which this computer has no right to", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const first = await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    laptop.canvases.set(canvasId, [first]);
    await laptop.write("Launch day", { canvasId });
    await settleHosts(studio, laptop);
    service.keepsApart.add(String(studio.row));
    expect(await deletes(laptop, canvasId)).toBe("partly");
    await settleHosts(studio, laptop);
    expect(studio.shownAs(canvasId)?.status).toBe("deleted");
    expect(laptop.standing()).toBe("in-step");
  });

  it("is refused where it is not there, and while the library is off", async () => {
    const { hosts } = await on("Studio");
    const [studio] = hosts as [Host];
    const command = { kind: "delete-artifact", canvasId: randomUUID() as never } as const;
    expect(await studio.refusal(command)).toBe("not-found");
    await studio.does({ kind: "turn-off" });
    expect(await studio.refusal(command)).toBe("library-off");
  });

  it("is refused while another computer keeps what it sent to itself", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const { canvasId } = await studio.write("Launch");
    await settleHosts(studio, laptop);
    const desk = new TestHost(service, "Desk");
    await studio.listed.accept(desk.listed);
    await desk.listed.hear();
    await desk.does(EVERYTHING);
    await desk.library.idle();
    expect(desk.standing()).toBe("needs-keys");
    const command = { kind: "delete-artifact", canvasId } as const;
    expect(await desk.refusal(command)).toBe("library-needs-keys");
    await settleHosts(studio, laptop, desk);
    expect(await deletes(desk, String(canvasId))).toBe("done");
  });

  it("comes to nothing on a computer that has the library only later", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await studio.write("Notes");
    await studio.look();
    expect(await deletes(studio, canvasId)).toBe("done");
    const laptop = new TestHost(service, "Laptop");
    await studio.listed.accept(laptop.listed);
    await laptop.listed.hear();
    await laptop.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Notes"]);
    expect(laptop.shownAs(canvasId)).toBeUndefined();
    expect(laptop.standing()).toBe("in-step");
  });

  it("waits while the library is off here, and then goes on", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    // Nothing more goes out, the note included.
    service.sendsLeft = 0;
    expect(await deletes(studio, canvasId)).toBe("waits");
    expect(studio.shownAs(canvasId)?.status).toBe("current");
    service.down = undefined;
    await studio.does({ kind: "turn-off" });
    await settleHosts(studio, laptop);
    expect(laptop.shownAs(canvasId)?.status).toBe("current");
    await studio.does({ kind: "turn-on", send: "new" });
    await settleHosts(studio, laptop);
    expect(laptop.shownAs(canvasId)).toEqual({ status: "deleted", deletedOn: "Studio" });
    expect(await titles(laptop)).toEqual([]);
  });

  it("is done again on a service that was put back to before it", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const cover = madePicture(studio, picture(100_000));
    await studio.write("Launch", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    const putBack = service.backup();
    expect(await deletes(laptop, canvasId)).toBe("done");
    await settleHosts(studio, laptop);
    const { bytes } = service;
    putBack();
    expect(service.bytes).toBeGreaterThan(bytes + 100_000);
    await settleHosts(studio, laptop);
    expect(service.bytes).toBeLessThan(bytes + 10_000);
    expect(await titles(studio)).toEqual([]);
  });
});

describe("a note about files that are deleted", () => {
  type Two = readonly [Computer, Computer];
  /** What a TestComputer writes is all of one artifact. */
  const artifactOf = (computer: Computer) => {
    const [text] = [...computer.store.rows.keys()].flatMap((row) =>
      [...(computer.store.rows.get(row) ?? [])].flatMap(([, kept]) =>
        kept.kind === "locked" && kept.about !== undefined ? [kept.about.canvasId] : [],
      ),
    );
    if (text === undefined) throw new Error("It has no artifact.");
    return { canvasId: text, hostId: computer.row, projectName: "Launch" } as never as Parameters<
      Computer["sync"]["delete"]
    >[0];
  };
  const filesOf = (computer: Computer) =>
    libraryFilesOf(computer, String(artifactOf(computer).canvasId));
  const locked = (service: { rows: Map<string, { files: Map<number, { kind: string }> }> }) =>
    [...service.rows.values()].flatMap(({ files }) =>
      [...files.values()].flatMap(({ kind }) => (kind === "locked" ? [kind] : [])),
    ).length;

  it("is said once more where a picture before it had no room and took it along", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as unknown as Two;
    await a.write("One");
    await b.write("Two");
    await settle(a, b);
    // A picture was signed, and its row cannot go on before that is there or taken back.
    const { canvasId } = artifactOf(a);
    const kept = a.enclosures.keepBytes(String(canvasId), randomBytes(5_000));
    if (kept === undefined) throw new Error("There was no room for it.");
    const piece = { canvasId, ...kept, from: 0 } as unknown as ConnectLibraryPiece;
    const data = a.enclosures.pieces.read(a.row, piece);
    if (data === undefined) throw new Error("It was not kept.");
    service.sendsLeft = 0;
    expect(await a.sync.enclose({ piece, data })).toBe("unreachable");
    service.down = undefined;
    service.isFull = true;
    expect(filesOf(a)).toHaveLength(3);
    expect(await a.sync.delete(artifactOf(a), filesOf(a))).toEqual({
      why: undefined,
      isPart: false,
    });
    expect(a.computer.waiting()).toEqual([]);
    // The note is all that is left that is no key file.
    expect(locked(service)).toBe(1);
    await settle(b, a);
    expect(filesOf(b)).toEqual([]);
    expect(b.computer.stand().rows.get(a.row)?.copied).toBe(false);
  });

  it("is not even signed while the library is off, nor once everything was deleted", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as unknown as Two;
    await a.write("One");
    await settle(a, b);
    service.sendsLeft = 0;
    await a.sync.delete(artifactOf(a), filesOf(a));
    service.down = undefined;
    a.isOn = false;
    await a.look();
    await a.look();
    expect(a.computer.waiting()).toEqual([]);
    expect(a.sync.going).toHaveLength(1);
    expect(await b.sync.deleteAll()).toBeUndefined();
    await a.look();
    expect(a.sync.deleted).toMatchObject({ by: b.member });
    expect(a.sync.going).toEqual([]);
  });

  it("goes in the look in which a text before it had no room", async () => {
    const { computers, service } = await library(1);
    const [a] = computers as unknown as readonly [Computer];
    await a.write("One");
    const files = filesOf(a);
    service.sendsLeft = 0;
    expect(await a.write("Two")).toBe("unreachable");
    expect((await a.sync.delete(artifactOf(a), files)).why).toBe("unreachable");
    service.down = undefined;
    service.isFull = true;
    expect(await a.look()).toBeUndefined();
    expect(a.sync.going).toEqual([]);
    // The note, and no text at all.
    expect(locked(service)).toBe(1);
  });

  it("goes for no other file that came to one of those places since", async () => {
    const { computers, service } = await library(1);
    const [a] = computers as unknown as readonly [Computer];
    await a.write("One");
    service.isFull = true;
    expect(await a.write("Two")).toBe("full");
    service.isFull = false;
    const artifact = artifactOf(a);
    // It was signed when the person deleted it, and taken back after that.
    const [first] = filesOf(a);
    const other = { ...first, number: (first?.number ?? 0) + 1 } as NonNullable<typeof first>;
    service.dropDown = "unavailable";
    await a.sync.delete(artifact, [other]);
    expect(a.sync.isGoing(String(artifact.canvasId))).toBe(false);
    await a.write("Two");
    service.dropDown = undefined;
    await a.look();
    expect(a.reads()).toEqual(["One", "Two"]);
    expect(locked(service)).toBe(2);
  });
});
