// What takes up the room on Octant Connect, and one artifact that a person
// deletes from there: on their computers as hosts have the library, and between
// computers with real keys where it stops half-way.

import { randomBytes, randomUUID } from "node:crypto";
import type { CanvasId, CanvasVersion } from "@octant/contracts/canvas";
import type { ConnectLibraryPiece } from "@octant/contracts/connect-library";
import { encodeReplicaEntry } from "@octant/contracts/replica-entry";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_REPLICA_ARTIFACT_ENTRY_TEXT_LENGTH } from "../../replica/replicaArtifactEvents";
import { replicaArtifactEntryFor } from "../../replica/replicaArtifactSyncService";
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
  stolen,
  stopTestHosts,
  TestHost,
  testHosts,
  type TestHost as Host,
} from "./connectLibraryService.test-support";

afterEach(async () => {
  vi.restoreAllMocks();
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

/** One more computer of theirs, which has not had the library on yet. */
async function joins({ hosts, service }: Awaited<ReturnType<typeof on>>, name: string) {
  const host = new TestHost(service, name);
  await hosts[0]?.listed.accept(host.listed);
  await host.listed.hear();
  return host;
}

const roomOf = async (host: Host) => {
  const { room } = await host.does({ kind: "list-room" });
  if (room === undefined) throw new Error("It says nothing of the room.");
  return room;
};
const titles = async (host: Host) => (await roomOf(host)).artifacts.map(({ title }) => title);
/** What a person answers yes to, about an artifact as it is on the list now. */
const picks = async (host: Host, canvasId: string) => {
  const { artifacts } = await roomOf(host);
  const { mark = "none" } = artifacts.find((each) => String(each.canvasId) === canvasId) ?? {};
  return { kind: "delete-artifact", canvasId: canvasId as never, mark } as const;
};
const deletes = async (host: Host, canvasId: string) =>
  (await host.does(await picks(host, canvasId))).deletion;
const HOUR_MS = 60 * 60_000;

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

  it("is no more than the service has, also where it lost some", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await studio.write("Notes");
    await settleHosts(studio, laptop);
    const putBack = service.backup();
    await studio.write("Launch", { shows: [madePicture(studio, picture(100_000)).block] });
    await settleHosts(studio, laptop);
    putBack();
    // Only the studio hands that back at once.
    const room = await roomOf(laptop);
    expect(room).toMatchObject({ artifacts: [{ title: "Notes" }], goingBytes: 0, shutBytes: 0 });
    const sum = room.artifacts.reduce((all, { bytes }) => all + bytes, room.ownBytes);
    expect(sum).toBe(service.bytes);
  });

  it("counts each version that goes with the artifact, also one that is to come back", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    const putBack = service.backup();
    await studio.write("Launch day", { canvasId });
    await settleHosts(studio, laptop);
    putBack();
    // The laptop has both, and what is deleted there is both.
    const room = await roomOf(laptop);
    expect(room.artifacts).toMatchObject([{ canvasId, title: "Launch day", versions: 2 }]);
    expect(room.ownBytes + (room.artifacts[0]?.bytes ?? 0)).toBe(service.bytes);
    const both = await picks(laptop, canvasId);
    await settleHosts(studio, laptop);
    expect((await laptop.does(both)).deletion).toBe("done");
  });

  it("has titles that stay on one line and turn nothing around them", async () => {
    const { hosts } = await on("Studio");
    const [studio] = hosts as [Host];
    await studio.write("Launch\u202Eyad\n\u0007 \u001B[2Jplan");
    expect(await titles(studio)).toEqual(["Launch yad [2Jplan"]);
    await studio.write("\u200E\u0007", { canvasId: randomUUID() });
    expect(await titles(studio)).toContain("Untitled");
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
    // However long that lasts, nothing of its own is missing.
    service.now += 25 * HOUR_MS;
    await settleHosts(studio);
    expect(studio.standing()).toBe("in-step");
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
    const { library } = await studio.does(await picks(studio, String(small.canvasId)));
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

  it("restores it however often it was deleted", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    for (let time = 1; time <= 18; time += 1) {
      expect(await deletes(laptop, canvasId)).toBe("done");
      expect(laptop.shownAs(canvasId)?.status).toBe("deleted");
      expect([time, await laptop.restore(canvasId)]).toEqual([time, "artifact-synced-published"]);
      expect(laptop.shownAs(canvasId)?.status).toBe("current");
      if (time % 6 === 0) await settleHosts(studio);
    }
    // It names the newest, by which a computer knows it that was away for no more than those.
    const all = laptop.artifacts.state().artifact(canvasId as CanvasId)?.versions ?? [];
    const order = all.map(({ versionId }) => String(versionId));
    const named = all.at(-1)?.parentVersionIds.map((each) => order.indexOf(String(each)));
    expect(named).toEqual(Array.from({ length: 16 }, (_, at) => 17 - at));
    // It stands in a thread there, as the version that all of them came from.
    await settleHosts(studio, laptop);
    expect(studio.shownAs(canvasId)?.status).toBe("current");
    expect((await roomOf(studio)).artifacts).toMatchObject([{ canvasId, versions: 1 }]);
  });

  it.each(["restored", "changed"] as const)(
    "goes on from what a computer has that was away until it was %s",
    async (what) => {
      const { hosts, service } = await on("Studio", "Laptop");
      const [studio, laptop] = hosts as [Host, Host];
      const canvasId = randomUUID();
      const first = await studio.write("Launch", { canvasId });
      await settleHosts(studio, laptop);
      laptop.canvases.set(canvasId, [first]);
      // None of these gets to the laptop, and the last not even to the service.
      await studio.write("Launch day", { canvasId });
      service.isFull = true;
      await studio.write("Launch week", { canvasId });
      service.isFull = false;
      expect(await deletes(studio, canvasId)).toBe("done");
      if (what === "changed") await studio.write("Launch month", { canvasId });
      else expect(await studio.restore(canvasId)).toBe("artifact-synced-published");
      await settleHosts(studio, laptop);
      for (const host of [studio, laptop]) {
        expect(host.shownAs(canvasId)).toEqual({ status: "current" });
      }
    },
  );

  it("goes on from that too where a computer that did not delete it changed it", async () => {
    const { hosts } = await on("Studio", "Mini", "Laptop");
    const [studio, mini, laptop] = hosts as [Host, Host, Host];
    const canvasId = randomUUID();
    const first = await studio.write("Launch", { canvasId });
    await settleHosts(...hosts);
    laptop.canvases.set(canvasId, [first]);
    mini.canvases.set(canvasId, [first, await studio.write("Launch day", { canvasId })]);
    await settleHosts(studio, mini);
    expect(await deletes(studio, canvasId)).toBe("done");
    await settleHosts(studio, mini);
    expect(mini.shownAs(canvasId)?.status).toBe("deleted");
    await mini.write("Launch month", { canvasId });
    await settleHosts(...hosts);
    for (const host of hosts) expect(host.shownAs(canvasId)).toEqual({ status: "current" });
  });

  it.each(["restored", "changed"] as const)(
    "goes on from before the version that it was opened with, where it was %s there",
    async (what) => {
      const { hosts } = await on("Studio", "Laptop", "Mini");
      const [studio, laptop, mini] = hosts as [Host, Host, Host];
      const canvasId = randomUUID();
      const first = await studio.write("Launch", { canvasId });
      await settleHosts(...hosts);
      mini.canvases.set(canvasId, [first]);
      await studio.write("Launch day", { canvasId });
      const last = await studio.write("Launch week", { canvasId });
      await settleHosts(studio, laptop);
      laptop.canvases.set(canvasId, [last]);
      expect(await deletes(laptop, canvasId)).toBe("done");
      if (what === "changed") await laptop.write("Launch month", { canvasId });
      else expect(await laptop.restore(canvasId)).toBe("artifact-synced-published");
      await settleHosts(...hosts);
      for (const host of hosts) expect(host.shownAs(canvasId)).toEqual({ status: "current" });
    },
  );

  it("goes on from what was deleted there for good as well, when it is restored", async () => {
    const { hosts } = await on("Studio", "Laptop", "Mini");
    const [studio, laptop, mini] = hosts as [Host, Host, Host];
    const canvasId = randomUUID();
    const first = await studio.write("Launch", { canvasId });
    await settleHosts(...hosts);
    mini.canvases.set(canvasId, [first]);
    await studio.write("Launch day", { canvasId });
    await settleHosts(studio, laptop);
    laptop.purge(canvasId);
    const last = await studio.write("Launch week", { canvasId });
    await settleHosts(studio, laptop);
    laptop.canvases.set(canvasId, [last]);
    expect(await deletes(laptop, canvasId)).toBe("done");
    await settleHosts(laptop);
    // Said once, however often it looks.
    expect(laptop.artifacts.state().artifact(canvasId as never)?.tombstones).toHaveLength(1);
    expect(await laptop.restore(canvasId)).toBe("artifact-synced-published");
    await settleHosts(...hosts);
    for (const host of hosts) expect(host.shownAs(canvasId)).toEqual({ status: "current" });
  });

  it("goes on from the last of those, where there were more than there is room to name", async () => {
    const { hosts } = await on("Studio", "Laptop", "Mini");
    const [studio, laptop, mini] = hosts as [Host, Host, Host];
    const canvasId = randomUUID();
    let draft = await studio.write("Draft 1", { canvasId });
    for (let at = 2; at <= 20; at += 1) {
      draft = await studio.write(`Draft ${String(at)}`, { canvasId });
    }
    await settleHosts(...hosts);
    mini.canvases.set(canvasId, [draft]);
    laptop.purge(canvasId);
    const last = await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    laptop.canvases.set(canvasId, [last]);
    expect(await deletes(laptop, canvasId)).toBe("done");
    expect(laptop.artifacts.state().artifact(canvasId as never)?.tombstones).toHaveLength(1);
    expect(await laptop.restore(canvasId)).toBe("artifact-synced-published");
    await settleHosts(...hosts);
    for (const host of hosts) expect(host.shownAs(canvasId)).toEqual({ status: "current" });
  });

  it("takes its pictures along where an older backup knows nothing of it", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const putBack = laptop.backup();
    const cover = madePicture(studio);
    const { canvasId } = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    expect(await deletes(studio, String(canvasId))).toBe("done");
    await settleHosts(studio, laptop);
    const isThere = () => laptop.enclosures.has(String(canvasId), digestOf(cover.bytes));
    expect(isThere()).toBe(true);
    // It does not come back from there, so nothing is kept for that.
    laptop.restart(putBack);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual([]);
    expect(isThere()).toBe(false);
  });

  it("shows nothing of a second time before that is there", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    expect(await deletes(studio, canvasId)).toBe("done");
    await studio.write("Launch, moved", { canvasId });
    await settleHosts(studio, laptop);
    service.sendsLeft = 0;
    expect(await deletes(studio, canvasId)).toBe("waits");
    expect(studio.shownAs(canvasId)?.status).toBe("current");
    // It stays so for as long as the person has it off here.
    await studio.does({ kind: "turn-off" });
    service.down = undefined;
    studio.restart();
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) expect(host.shownAs(canvasId)?.status).toBe("current");
    await studio.does({ kind: "turn-on", send: "new" });
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(host.shownAs(canvasId)).toEqual({ status: "deleted", deletedOn: "Studio" });
    }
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
    const launch = await picks(studio, canvasId);
    let goOn = () => undefined as void;
    service.holds = new Promise((resolve) => (goOn = resolve));
    const answer = studio.does(launch);
    const written = [
      studio.write("Launch, meanwhile", { canvasId }),
      studio.write("Another artifact"),
    ];
    goOn();
    expect((await answer).deletion).toBe("done");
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
    const launch = await picks(studio, canvasId);
    let goOn = () => undefined as void;
    service.holds = new Promise((resolve) => (goOn = resolve));
    const answer = studio.does(launch);
    const sent = studio.sync.drain();
    goOn();
    expect((await answer).deletion).toBe("done");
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
    const command = await picks(studio, randomUUID());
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
    const command = await picks(desk, String(canvasId));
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
    // Another of them may be at it at that moment, so it gives that an hour.
    expect(service.bytes).toBeGreaterThan(bytes + 100_000);
    service.now += HOUR_MS;
    await settleHosts(studio, laptop);
    expect(service.bytes).toBeLessThan(bytes + 10_000);
    expect(await titles(studio)).toEqual([]);
  });

  it("is done again with a note of its own where another computer handed its first one back", async () => {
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
    // The laptop is away for so long that the studio does it.
    await studio.look();
    service.now += 25 * HOUR_MS;
    await studio.look();
    expect(service.rows.get(String(laptop.row))?.newest).toBeGreaterThan(0);
    await laptop.look();
    service.now += HOUR_MS;
    await laptop.look();
    expect(service.bytes).toBeLessThan(bytes + 10_000);
    const room = await roomOf(laptop);
    expect(room).toMatchObject({ artifacts: [], goingBytes: 0, shutBytes: 0 });
    expect(room.keptBytes).toBeUndefined();
  });

  it("is done again where the files come back after the note", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await settleHosts(studio, laptop);
    const putBack = service.backup();
    const canvasId = randomUUID();
    const cover = madePicture(studio, picture(100_000));
    await studio.write("Launch", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    expect(await deletes(laptop, canvasId)).toBe("done");
    await settleHosts(studio, laptop);
    const { bytes } = service;
    putBack();
    // Its own note is there again first, and then the studio's whole row, that with it.
    await laptop.look();
    await studio.look();
    expect(service.bytes).toBeGreaterThan(bytes + 100_000);
    await laptop.look();
    service.now += HOUR_MS;
    await laptop.look();
    expect(service.bytes).toBeLessThan(bytes + 10_000);
    expect(laptop.standing()).toBe("in-step");
    expect((await roomOf(laptop)).keptBytes).toBeUndefined();
  });
});

describe("deleting what arrived while the answer about it was lost", () => {
  type Step = (studio: Host, canvasId: string) => unknown;
  const nothing: Step = () => undefined;
  const cases: ReadonlyArray<readonly [when: string, first: Step, then: Step]> = [
    ["at once", nothing, nothing],
    [
      "while its thread is in Plan",
      (studio) => (studio.isPlan = true),
      (studio) => (studio.isPlan = false),
    ],
    [
      "while the library is off there",
      (studio) => studio.does({ kind: "turn-off" }),
      (studio) => studio.does(EVERYTHING),
    ],
    ["once it was deleted for good there", (studio, canvasId) => studio.purge(canvasId), nothing],
  ];
  it.each(cases)("leaves its computer in the row that it had, %s", async (_when, first, then) => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const { row } = studio;
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    service.losesAnswer = true;
    await studio.write("Launch, moved", { canvasId });
    await laptop.look();
    expect(laptop.synced()).toEqual(["Launch", "Launch, moved"]);
    expect(await deletes(laptop, canvasId)).toBe("done");
    await first(studio, canvasId);
    await settleHosts(studio, laptop);
    await then(studio, canvasId);
    await settleHosts(studio, laptop);

    const notes = await studio.write("Notes");
    await settleHosts(studio, laptop);
    expect(studio.row).toBe(row);
    expect(studio.waiting()).toBe(0);
    expect(laptop.shownAs(canvasId)).toEqual({ status: "deleted", deletedOn: "Laptop" });
    for (const host of [studio, laptop]) {
      expect(host.standing()).toBe("in-step");
      expect(host.shownAs(String(notes.canvasId))?.status).toBe("current");
      expect(await titles(host)).toEqual(["Notes"]);
    }
  });

  /** It shows as deleted on each, and does not come to one that they add after that. */
  const staysGone = async (
    theirs: Awaited<ReturnType<typeof on>>,
    canvasId: string,
    { hosts, others }: { readonly hosts: ReadonlyArray<Host>; readonly others: number },
  ) => {
    for (const host of hosts) {
      expect(host.shownAs(canvasId)?.status).toBe("deleted");
      expect(await titles(host)).toHaveLength(others);
    }
    const mini = await joins(theirs, "Mini");
    await mini.does(EVERYTHING);
    await settleHosts(...hosts, mini);
    expect(mini.shownAs(canvasId)).toBeUndefined();
    expect(mini.synced()).toHaveLength(others);
  };

  it.each([
    ["by another computer", 0, false],
    ["by another computer, with more to send", 3, false],
    ["there itself", 0, true],
    ["there itself, with more to send", 3, true],
  ])("does not go once more with all that was there before, deleted %s", async (...given) => {
    const [, others, isOwn] = given;
    const theirs = await on("Laptop");
    const { service } = theirs;
    const [laptop] = theirs.hosts as [Host];
    const studio = await joins(theirs, "Studio");
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    for (let at = 0; at < others; at += 1) await studio.write(`Notes ${String(at)}`);
    // It has its keys first, and then the answer about its first version is lost.
    await studio.does({ kind: "turn-on", send: "new" });
    await settleHosts(laptop, studio);
    service.losesAnswer = true;
    await studio.does(EVERYTHING);
    await studio.library.idle();
    await laptop.look();
    expect(laptop.synced()).toEqual(["Launch"]);
    expect(studio.synced()).toEqual([]);
    expect(await deletes(isOwn ? studio : laptop, canvasId)).toBe("done");
    await settleHosts(laptop, studio);
    await staysGone(theirs, canvasId, { hosts: [laptop, studio], others });
  });

  it("does not go once more either where the library was off there meanwhile", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    service.losesAnswer = true;
    await studio.write("Launch", { canvasId });
    // Nothing waits there from then on, so sync never hears that it had arrived.
    await studio.does({ kind: "turn-off" });
    await laptop.look();
    expect(await deletes(laptop, canvasId)).toBe("done");
    await settleHosts(studio, laptop);
    expect((await studio.does({ kind: "count" })).count).toEqual({ versions: 0, bytes: 0 });
    await studio.write("Notes");
    await studio.does(EVERYTHING);
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) expect(await titles(host)).toEqual(["Notes"]);
    expect(laptop.shownAs(canvasId)).toEqual({ status: "deleted", deletedOn: "Laptop" });
  });

  it.each([
    ["is told of it", true],
    ["looks again by itself", false],
  ])("does not go once more where a computer that still sends the rest %s", async (...given) => {
    const [, isTold] = given;
    const others = 25;
    const theirs = await on("Laptop");
    const { service } = theirs;
    const [laptop] = theirs.hosts as [Host];
    const studio = await joins(theirs, "Studio");
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    // More than it takes at once.
    for (let at = 0; at < others; at += 1) await studio.write(`Notes ${String(at)}`);
    const drain = studio.sync.drain.bind(studio.sync);
    const drains = vi.spyOn(studio.sync, "drain").mockImplementation(async () => {
      await drain();
      if (!studio.synced().includes("Launch")) return;
      drains.mockRestore();
      expect(studio.synced().length).toBeLessThan(others);
      await laptop.look();
      expect(await deletes(laptop, canvasId)).toBe("done");
      if (isTold) {
        studio.library.soon();
        expect(await titles(studio)).not.toContain("Launch");
      } else {
        service.now += 61_000;
      }
    });
    await studio.does(EVERYTHING);
    await settleHosts(laptop, studio);
    await staysGone(theirs, canvasId, { hosts: [laptop, studio], others });
  });

  it.each([
    ["", false],
    [", also where it was deleted there for good", true],
  ])("counts as sent where an older backup has it waiting again%s", async (_also, isPurged) => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    service.down = "unreachable";
    await studio.write("Launch", { canvasId });
    await studio.library.idle();
    const putBack = studio.backup();
    service.down = undefined;
    await settleHosts(studio, laptop);
    if (isPurged) studio.purge(canvasId);
    expect(await deletes(laptop, canvasId)).toBe("done");
    await settleHosts(studio, laptop);
    studio.restart(putBack);
    expect(studio.waiting()).toBe(1);
    await studio.look();
    expect(studio.waiting()).toBe(0);
    expect(studio.shownAs(canvasId)?.status).toBe("deleted");
    const notes = await studio.write("Notes");
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(host.standing()).toBe("in-step");
      expect(host.shownAs(canvasId)?.status).toBe("deleted");
      expect(host.shownAs(String(notes.canvasId))?.status).toBe("current");
      expect(await titles(host)).toEqual(["Notes"]);
    }
  });

  it("leaves it there also with a picture that arrived so", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as unknown as Two;
    const { row } = a;
    await a.write("One");
    const { canvasId } = artifactOf(a);
    const kept = a.enclosures.keepBytes(String(canvasId), randomBytes(5_000));
    const piece = { canvasId, ...kept, from: 0 } as unknown as ConnectLibraryPiece;
    const data = a.enclosures.pieces.read(row, piece);
    if (data === undefined) throw new Error("It was not kept.");
    service.losesAnswer = true;
    expect(await a.sync.enclose({ piece, data })).toBe("unreachable");
    await b.look();
    expect(await b.sync.delete(artifactOf(b), filesOf(b))).toMatchObject({ why: undefined });
    await settle(a, b);
    expect(a.row).toBe(row);
    expect(await a.write("Two")).toMatchObject({ row });
    await settle(a, b);
    expect(b.reads()).toEqual(["One", "Two"]);
  });

  it.each([
    ["", true],
    [", while the library is off there", false],
  ])("does so too when the note about it came after all was read%s", async (_where, isOn) => {
    const { computers, service } = await library(2);
    const [a, b] = computers as unknown as Two;
    const { row } = a;
    const queueId = randomUUID();
    service.losesAnswer = true;
    expect(await a.write("One", queueId)).toBe("unreachable");
    await b.look();
    const real = a.client.files;
    a.client.files = async (...asked) => {
      a.client.files = real;
      expect(await b.sync.delete(artifactOf(b), filesOf(b))).toMatchObject({ why: undefined });
      return await real(...asked);
    };
    a.isOn = isOn;
    expect(await a.look()).toBeUndefined();
    expect(a.row).toBe(row);
    expect(a.computer.written(queueId)?.sent).toBe(true);
  });

  it("has it go on in another row where something else was in that place", async () => {
    const { computers, service } = await library(2);
    const [a, thief] = computers as unknown as Two;
    const { row } = a;
    await a.write("One");
    await settle(thief);
    // As somebody can at a computer that is still in: a file for its next place, which they then
    // say is deleted, and it is gone.
    const place = { row, number: (service.rows.get(row)?.newest ?? 0) + 1 };
    const [first] = filesOf(thief);
    const file = first && thief.computer.outgoing(first);
    if (first === undefined || file === undefined) throw new Error("It has nothing to hand in.");
    await thief.client.send({ ...file, ...place }, () => true);
    const { digest } = first;
    const gone = { ...place, digest, previous: digest, text: digest };
    vi.spyOn(thief.computer, "heldAt").mockReturnValue({} as never);
    const queueId = randomUUID();
    await thief.sync.say(() => {
      thief.computer.writeNote({ queueId, artifact: artifactOf(thief), files: [gone] });
    });
    const note = { row: thief.row, number: thief.computer.written(queueId)?.number ?? 0 };
    const asked = { note, files: [place] };
    expect(await thief.client.drop(asked as never)).toMatchObject({ value: "done" });

    const two = randomUUID();
    expect(await a.write("Two", two)).toBe("new-row");
    expect(await a.look()).toBeUndefined();
    expect(a.computer.notes()).toMatchObject([{ gone: [place] }]);
    expect(a.row).not.toBe(row);
    expect(await a.write("Two", two)).toMatchObject({ row: a.row });
    await settle(thief, a);
    expect(thief.reads()).toEqual(["One", "Two"]);
  });
});

describe("a person who deletes an artifact", () => {
  it("is asked again where another version came since they were shown it", async () => {
    const { hosts } = await on("Studio", "Laptop", "Desk");
    const [studio, laptop, desk] = hosts as [Host, Host, Host];
    const canvasId = randomUUID();
    const first = await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop, desk);
    const launch = await picks(studio, canvasId);
    laptop.canvases.set(canvasId, [first]);
    await laptop.write("Launch day", { canvasId });
    expect(await studio.refusal(launch)).toBe("library-artifact-changed");
    expect((await roomOf(studio)).artifacts).toMatchObject([{ canvasId, versions: 2 }]);

    expect(await deletes(studio, canvasId)).toBe("done");
    await settleHosts(studio, laptop, desk);
    for (const host of hosts) {
      expect(host.shownAs(canvasId)?.status).toBe("deleted");
      expect(await titles(host)).toEqual([]);
    }
    // Restoring it on either brings back the newest, also where the laptop is lost.
    for (const host of [studio, laptop]) {
      expect(host.synced()).toEqual(["Launch", "Launch day"]);
    }
  });

  it("has all of it on the computer that they delete it on", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    const canvasId = randomUUID();
    const notes = await studio.write("Notes");
    await studio.write("Launch", { canvasId });
    await studio.write("Launch day", { canvasId });
    await studio.comment(canvasId, "Which day is it?");
    await studio.look();
    const desk = new TestHost(service, "Desk");
    await studio.listed.accept(desk.listed);
    await desk.listed.hear();
    // What came before it in the same row does not get here, and the rest waits for that.
    const [lost] = [...(service.rows.get(String(studio.row))?.files ?? [])].filter(
      ([, { kind }]) => kind === "locked",
    );
    service.hides.add(`${String(studio.row)}/${String(lost?.[0])}`);
    await desk.does(EVERYTHING);
    await settleHosts(studio, desk);
    expect(desk.synced()).toEqual([]);
    expect(await deletes(desk, canvasId)).toBe("done");
    expect(desk.synced()).toEqual(["Launch", "Launch day"]);
    expect(desk.artifacts.state().commentsSeen(canvasId as never)).toHaveLength(1);
    expect(desk.shownAs(canvasId)).toEqual({ status: "deleted", deletedOn: "Desk" });
    service.hides.clear();
    service.now += HOUR_MS;
    await settleHosts(desk);
    expect(desk.synced()).toEqual(["Launch", "Launch day", "Notes"]);
    expect(desk.shownAs(String(notes.canvasId))?.status).toBe("current");
  });

  it("has nothing of it go where what waits could not be taken back", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    service.isFull = true;
    await studio.write("Launch day", { canvasId });
    service.isFull = false;
    const launch = await picks(studio, canvasId);
    studio.sync.withdraw = () => {
      throw new Error("It stops here.");
    };
    expect(await studio.refusal(launch)).toBe("library-failed");
    studio.restart();
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(host.shownAs(canvasId)?.status).toBe("current");
      expect(host.synced()).toEqual(["Launch", "Launch day"]);
      expect(await roomOf(host)).toMatchObject({ artifacts: [{ versions: 2 }], goingBytes: 0 });
    }
  });

  it("has not deleted it once more where it stopped before that began", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    expect(await deletes(studio, canvasId)).toBe("done");
    await studio.write("Launch, moved", { canvasId });
    await settleHosts(studio, laptop);
    const { bytes } = service;
    const launch = await picks(studio, canvasId);
    const { withdraw } = studio.sync;
    studio.sync.withdraw = (...given) => {
      withdraw.apply(studio.sync, given);
      throw new Error("It stops here.");
    };
    expect(await studio.refusal(launch)).toBe("library-failed");
    studio.restart();
    await settleHosts(studio, laptop);
    expect(service.bytes).toBe(bytes);
    for (const host of [studio, laptop]) {
      expect(host.shownAs(canvasId)?.status).toBe("current");
      expect(await titles(host)).toEqual(["Launch, moved"]);
    }
  });

  it("deletes what an older Octant kept too little of", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    laptop.purge(canvasId);
    await laptop.look();
    laptop.restartFromBefore();
    await laptop.look();
    const { bytes } = service;
    const launch = await picks(laptop, canvasId);
    // It asks for that once more, and nothing has begun where it gets no answer.
    const { files } = service.for(laptop.listed.member);
    expect((await files(String(studio.row), 0)).status).toBe("ok");
    expect((await laptop.does(launch)).deletion).toBe("done");
    expect(service.bytes).toBeLessThan(bytes + 3_000);
    await settleHosts(studio, laptop);
    expect(studio.shownAs(canvasId)?.status).toBe("deleted");
    expect(await roomOf(laptop)).toMatchObject({ artifacts: [], goingBytes: 0, shutBytes: 0 });
  });
});

describe("a service that does not let go of it at once", () => {
  /** What the studio wrote, once it is on both. */
  const launched = async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const canvasId = randomUUID();
    const cover = madePicture(studio, picture(100_000));
    await studio.write("Launch", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    return { ...made, studio, laptop, canvasId, before: made.service.bytes };
  };

  it.each(["not-connect", "not-found", "unavailable"] as const)(
    "is asked again where the answer is %s, which says nothing of a right",
    async (kind) => {
      const { before, canvasId, laptop, service } = await launched();
      service.dropDown = kind;
      expect(await deletes(laptop, canvasId)).toBe("waits");
      await laptop.look();
      let room = await roomOf(laptop);
      expect(room.goingBytes).toBeGreaterThan(100_000);
      expect(room.keptBytes).toBeUndefined();
      service.dropDown = undefined;
      laptop.restart();
      await laptop.look();
      expect(service.bytes).toBeLessThan(before - 90_000);
      room = await roomOf(laptop);
      expect(room).toMatchObject({ artifacts: [], goingBytes: 0, shutBytes: 0 });
    },
  );

  it("has no more notes about it each day while something else stays there", async () => {
    const { hosts, service } = await on("Studio", "Laptop", "Desk", "Attic");
    const [studio, laptop, desk, attic] = hosts as [Host, Host, Host, Host];
    const all = [await studio.write("One"), await studio.write("Two"), await studio.write("Three")];
    const kept = await attic.write("Launch");
    await settleHosts(...hosts);
    for (const { canvasId } of all) expect(await deletes(laptop, String(canvasId))).toBe("done");
    // It was taken off and let in again, so the service goes by none of those notes any more.
    const earlier = String(laptop.row);
    await studio.listed.remove(laptop.listed);
    await settleHosts(studio, desk);
    await studio.listed.accept(laptop.listed);
    for (const host of hosts) await host.listed.hear();
    await settleHosts(...hosts);
    expect(String(laptop.row)).not.toBe(earlier);
    // Another computer deleted what it has no right to, which stays there.
    service.keepsApart.add(String(attic.row));
    expect(await deletes(desk, String(kept.canvasId))).toBe("partly");
    await settleHosts(laptop, desk);
    const notes: number[] = [];
    for (let day = 0; day < 5; day += 1) {
      service.now += 25 * HOUR_MS;
      await settleHosts(laptop, desk);
      const { files } = service.rows.get(String(laptop.row)) ?? { files: new Map() };
      notes.push([...files.values()].filter(({ kind }) => kind === "locked").length);
    }
    expect(notes).toEqual([3, 3, 3, 3, 3]);
  });

  it("is told of on another computer as something that goes", async () => {
    const { canvasId, laptop, service, studio } = await launched();
    service.dropDown = "unavailable";
    expect(await deletes(laptop, canvasId)).toBe("waits");
    await studio.look();
    const room = await roomOf(studio);
    expect(room).toMatchObject({ artifacts: [], shutBytes: 0 });
    expect(room.goingBytes).toBeGreaterThan(100_000);
    expect(room.goingBytes + room.ownBytes).toBe(service.bytes);
  });

  it("is told of where this computer has no right to it, however late that is known", async () => {
    const { before, canvasId, laptop, service, studio } = await launched();
    service.dropDown = "unavailable";
    expect(await deletes(laptop, canvasId)).toBe("waits");
    service.keepsApart.add(String(studio.row));
    service.dropDown = undefined;
    for (let turn = 0; turn < 3; turn += 1) {
      await laptop.look();
      const room = await roomOf(laptop);
      expect(room).toMatchObject({ artifacts: [], goingBytes: 0, shutBytes: 0 });
      expect(room.keptBytes).toBeGreaterThan(100_000);
      expect(room.ownBytes + (room.keptBytes ?? 0)).toBe(service.bytes);
      expect(laptop.library.status()).toMatchObject({ standing: "in-step", waiting: 0 });
      laptop.restart();
    }
    // A right to it can come later, so it asks again each day.
    service.keepsApart.clear();
    await laptop.look();
    expect((await roomOf(laptop)).keptBytes).toBeGreaterThan(100_000);
    service.now += 24 * HOUR_MS;
    await laptop.look();
    expect((await roomOf(laptop)).keptBytes).toBeUndefined();
    expect(service.bytes).toBeLessThan(before - 90_000);
  });
});

describe("a computer that was taken off and let in again", () => {
  it("has gone what it deleted before that, also where its note is gone with the rest", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio, picture(100_000));
    const notes = await studio.write("Notes", { shows: [cover.block] });
    const launch = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    // The service has the first note, and neither what it asks for nor the second.
    service.dropDown = "unavailable";
    expect(await deletes(laptop, String(notes.canvasId))).toBe("waits");
    const putBack = service.backup();
    service.dropDown = undefined;
    await laptop.look();
    expect(await deletes(laptop, String(launch.canvasId))).toBe("done");
    await settleHosts(studio, laptop);
    const { bytes } = service;
    const earlier = String(laptop.row);
    await studio.listed.remove(laptop.listed);
    await settleHosts(studio);
    await studio.listed.accept(laptop.listed);
    for (const host of hosts) await host.listed.hear();
    putBack();
    // Nobody has a right to hand back what is missing there.
    service.keepsApart.add(earlier);
    await settleHosts(laptop, studio);
    expect(String(laptop.row)).not.toBe(earlier);
    expect(service.bytes).toBeGreaterThan(bytes + 200_000);
    service.now += 25 * HOUR_MS;
    await settleHosts(laptop, studio);
    expect(service.bytes).toBeLessThan(bytes + 20_000);
    expect(laptop.library.status()).toMatchObject({ standing: "in-step", waiting: 0 });
  });
});

describe("a deletion by somebody at a stolen computer that is still in", () => {
  /** Whatever the note says that it is about. */
  const deletesFor = async (thief: Computer, about: CanvasVersion, all = [about]) => {
    await thief.look();
    const files = all.flatMap(({ canvasId }) => libraryFilesOf(thief, String(canvasId)));
    const artifact = { canvasId: about.canvasId, hostId: thief.row, projectName: "Launch" };
    const done = await thief.sync.delete(artifact as never, files);
    expect(done).toEqual({ why: undefined, isPart: false });
  };
  /** One more version of an artifact, made from that one, as only a changed Octant sends it. */
  const forges = async (thief: Computer, host: Host, from: CanvasVersion, isLong = false) => {
    const artifact = host.artifacts.state().artifact(from.canvasId);
    const [version] = artifact?.versions ?? [];
    if (artifact === undefined || version === undefined) throw new Error("It is not here.");
    const { bundle } = version;
    const versionId = randomUUID();
    const sent = await thief.sync.publish({
      queueId: randomUUID(),
      displayName: "Laptop",
      build: (origin) => {
        const entryOf = (name: string) => {
          const hostId = name as typeof artifact.originHostId;
          const octant = { ...bundle.octant, versionId, hostId } as typeof bundle.octant;
          return replicaArtifactEntryFor(
            {
              kind: "artifact-version",
              artifact: { canvasId: from.canvasId, hostId, projectName: "Launch" },
              parents: [{ versionId: from.versionId }],
              bundle: { ...bundle, octant },
            },
            origin,
          );
        };
        if (!isLong) return entryOf(String(artifact.originHostId));
        // An entry names its computer twice, so this one is as long as one may be.
        const { length } = encodeReplicaEntry(entryOf("h"));
        const more = Math.floor((MAX_REPLICA_ARTIFACT_ENTRY_TEXT_LENGTH - length) / 2);
        return entryOf("h".repeat(1 + more));
      },
    });
    expect(sent).toMatchObject({ row: thief.row });
  };
  const isDeletedOn = (host: Host, { canvasId }: CanvasVersion) =>
    expect(host.shownAs(String(canvasId))?.status).toBe("deleted");

  it("shows of each artifact that it names files of", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const bait = await studio.write("Bait");
    const contract = await studio.write("Contract", { shows: [madePicture(studio).block] });
    const thief = await stolen(made);
    await deletesFor(thief, bait, [bait, contract]);
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop, studio, laptop]) {
      for (const version of [bait, contract]) isDeletedOn(host, version);
      expect(await titles(host)).toEqual([]);
      // It is as well when all that is read from the journal again.
      host.restart();
    }
    // Restored, it stands again, and none of that comes back over it.
    await studio.write("Contract", { canvasId: String(contract.canvasId) });
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(host.shownAs(String(contract.canvasId))).toEqual({ status: "current" });
      isDeletedOn(host, bait);
    }
  });

  it("shows however many versions stood beside each other", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const contract = await studio.write("Contract");
    const thief = await stolen(made);
    for (let at = 0; at < 20; at += 1) await forges(thief, studio, contract);
    await settleHosts(studio, laptop);
    expect(laptop.shownAs(String(contract.canvasId))?.status).toBe("two-versions");
    await deletesFor(thief, contract);
    await settleHosts(studio, laptop);
    isDeletedOn(laptop, contract);
    // One version can be made from sixteen at most.
    const canvasId = String(contract.canvasId);
    expect(await laptop.restore(canvasId)).toBe("artifact-synced-published");
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(host.shownAs(canvasId)?.status).toBe("current");
      expect((await roomOf(host)).artifacts).toMatchObject([{ canvasId, versions: 1 }]);
    }
  });

  it("shows at once, whatever came before it", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const contract = await studio.write("Contract");
    const thief = await stolen(made);
    const { number } = (await thief.write("Something")) as { readonly number: number };
    made.service.hides.add(`${thief.row}/${String(number)}`);
    await deletesFor(thief, contract);
    await laptop.look();
    isDeletedOn(laptop, contract);
  });

  it("shows where they made the newest version too long to be told of", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const contract = await studio.write("Contract");
    const thief = await stolen(made);
    await forges(thief, laptop, contract, true);
    await settleHosts(laptop);
    await deletesFor(thief, contract);
    await settleHosts(laptop);
    isDeletedOn(laptop, contract);
  });
});

describe("a note about files that are deleted", () => {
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

  it.each([
    ["", 1],
    [", also one that it names", 2],
  ])("goes in the look in which a text before it had no room%s", async (_which, count) => {
    const { computers, service } = await library(1);
    const [a] = computers as unknown as readonly [Computer];
    await a.write("One");
    service.sendsLeft = 0;
    expect(await a.write("Two")).toBe("unreachable");
    const files = filesOf(a).slice(0, count);
    expect(files).toHaveLength(count);
    expect(await a.sync.delete(artifactOf(a), files)).toMatchObject({ why: "unreachable" });
    service.down = undefined;
    service.isFull = true;
    expect(await a.look()).toBeUndefined();
    expect(a.sync.going).toEqual([]);
    // The note, and no text at all.
    expect(locked(service)).toBe(1);
  });

  it("goes also while the service has lost the one before it", async () => {
    const { computers, service } = await library(1);
    const [a] = computers as unknown as readonly [Computer];
    await a.write("One");
    await a.write("Two");
    const all = filesOf(a);
    service.dropDown = "unavailable";
    for (const file of all) await a.sync.delete(artifactOf(a), [file]);
    // The note about the first. It is handed back once, and after that only a day later.
    const note = service.rows.get(a.row)?.newest ?? 0;
    service.lose(a.row, note);
    await a.look();
    service.lose(a.row, note);
    service.dropDown = undefined;
    expect(a.sync.going).toHaveLength(2);
    await a.look();
    expect(a.sync.going).toMatchObject([{ files: [{ number: all[0]?.number }] }]);
    service.now += 24 * HOUR_MS;
    await a.look();
    expect(a.sync.going).toEqual([]);
    expect(locked(service)).toBe(2);
  });

  it("is said once more in the row that its computer goes on in, also about what is in another", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as unknown as Two;
    await a.write("One");
    await settle(a, b);
    const putBack = service.backup();
    await b.sync.delete(artifactOf(b), filesOf(b));
    const earlier = b.row;
    // Its files are from a copy, so that it begins another row.
    const copied = await b.backup();
    await b.write("Two");
    await copied();
    await settle(b, a);
    expect(b.row).not.toBe(earlier);
    expect(b.sync.undeleted).toBe(0);
    putBack();
    // Nothing that the service has shows which of them deleted what it has too much of.
    await b.look();
    service.now += 24 * HOUR_MS;
    // The note is handed back with the first, and the second finds it there.
    await b.look();
    await b.look();
    expect(b.sync.undeleted).toBe(1);
    service.now += HOUR_MS;
    await b.look();
    await b.look();
    expect(b.sync.undeleted).toBe(0);
    expect(b.sync.going).toEqual([]);
  });

  it("asks for nothing by what one says of a file that never was", async () => {
    const { computers } = await library(2);
    const [a, b] = computers as unknown as Two;
    await a.write("One");
    await settle(a, b);
    const files = filesOf(b).map((file) => ({ ...file, previous: file.digest, text: file.digest }));
    b.computer.writeNote({ queueId: randomUUID(), artifact: artifactOf(b), files });
    await settle(b, a);
    expect(a.computer.notes().map(({ gone, isOwn }) => [gone.length, isOwn])).toEqual([[1, false]]);
    expect(a.reads()).toEqual(["One"]);
    expect([a.sync.undeleted, b.sync.undeleted]).toEqual([0, 0]);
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
