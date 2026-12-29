// The pictures, videos and fonts of artifacts on their way from one computer of
// a person to the others, as each of them has it on. What finds and keeps them
// on one computer is tested with the store and the collector.

import { randomBytes, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import {
  CONNECT_LIBRARY_PIECE_BYTES,
  type ConnectLibraryPiece,
} from "@octant/contracts/connect-library";
import type { CanvasVersion } from "@octant/contracts/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LibraryEnclosing } from "./connectLibraryComputer";
import { libraryVersionWaiting } from "./connectLibraryEnclosures";
import { libraryFilesOf } from "./connectLibraryReplica";
import { LibraryStore } from "./connectLibraryStore";
import { LibrarySync } from "./connectLibrarySync";
import { forgetTestFolders, type TestComputer } from "./connectLibrarySync.test-support";
import {
  digestOf,
  EVERYTHING,
  madePicture,
  madeVideo,
  picture,
  projectFile,
  seen,
  settleHosts,
  stolen,
  stopTestHosts,
  TestHost,
  testHosts,
  type Shown,
  type TestHost as Host,
} from "./connectLibraryService.test-support";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** Each of these runs several whole computers, on a machine that has other work beside them. */
const SLOW = { timeout: 30_000 } as const;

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

/** Signs and sends that, whatever it has itself. */
async function forges(thief: TestComputer, what: LibraryEnclosing): Promise<void> {
  const data = "data" in what ? Buffer.from(what.data) : undefined;
  const reading = vi.spyOn(thief.enclosures.pieces, "read").mockReturnValue(data);
  expect(await thief.sync.enclose(what)).toBeUndefined();
  reading.mockRestore();
}

/** What somebody says that a version shows, by the names that it has. */
const listOf = (
  { canvasId, versionId }: CanvasVersion,
  ...shown: ReadonlyArray<Pick<Shown, "bytes" | "name">>
): LibraryEnclosing => ({
  shows: {
    canvasId,
    versionId,
    things: shown.map(({ bytes, name }) => {
      return { name, sha256: digestOf(bytes), bytes: bytes.byteLength };
    }),
  },
});

/** Has all go that came along with an artifact and none of its texts, so nobody is told. */
async function dropsWhatShows(thief: TestComputer, { canvasId }: CanvasVersion): Promise<void> {
  await thief.look();
  const files = libraryFilesOf(thief, String(canvasId)).filter(({ number, row }) => {
    const kept = thief.store.file(row, number);
    return kept?.kind === "locked" && kept.encloses !== undefined;
  });
  expect(files.length).toBeGreaterThan(0);
  const artifact = { canvasId, hostId: thief.row, projectName: "Launch" };
  const done = await thief.sync.delete(artifact as never, files);
  expect(done).toEqual({ why: undefined, isPart: false });
}

/** What a computer itself signed that a version shows. */
function saidBy(host: Host, { versionId }: CanvasVersion): ReadonlyArray<string> {
  const files = JSON.parse(host.libraryText()) as ReadonlyArray<[unknown, (string | null)?]>;
  return files.flatMap(([, text]) => {
    const { row, shows } = JSON.parse(text ?? "{}") as {
      readonly row?: string;
      readonly shows?: Extract<LibraryEnclosing, { readonly shows: unknown }>["shows"];
    };
    if (row !== host.row || shows?.versionId !== versionId) return [];
    return shows.things.map(({ name }) => name);
  });
}

/** Has them open there in a thread of another Project, as what came from elsewhere is. */
function opensElsewhere(host: Host, ...versions: ReadonlyArray<CanvasVersion>): void {
  const thread = { projectId: randomUUID(), threadId: randomUUID() };
  const opened = versions.map(({ definition, ...version }) => {
    const provenance = { ...definition.provenance, ...thread };
    return { ...version, definition: { ...definition, provenance } } as CanvasVersion;
  });
  host.canvases.set(String(versions[0]?.canvasId), opened);
}

/** One more computer of the person's, with all that it is given. */
async function comesLate(
  { service }: Awaited<ReturnType<typeof testHosts>>,
  ...hosts: readonly [Host, ...Host[]]
): Promise<Host> {
  const late = new TestHost(service, "Late");
  await hosts[0].listed.accept(late.listed);
  await late.does(EVERYTHING);
  await settleHosts(...hosts, late);
  return late;
}

/** Its disk does not take that the next time. */
const failsOnce = (host: Host, what: "came" | "tell") =>
  vi.spyOn(host.enclosures, what).mockImplementationOnce(() => {
    throw new Error("The disk is full.");
  });

/** Has it look for pictures right after it looked at the service, and sync only once that is so. */
async function looksBeforeSync(host: Host, isSo: () => void): Promise<void> {
  const sync = host.sync.sync.bind(host.sync);
  const goesOn = Promise.withResolvers<void>();
  vi.spyOn(host.sync, "sync").mockImplementationOnce(async () => {
    await goesOn.promise;
    return await sync();
  });
  host.library.soon();
  host.collector.sourcesChanged();
  await vi.waitFor(isSo);
  goesOn.resolve();
  await host.library.idle();
}

/** How many files all rows have. */
const filesOf = ({ service }: { readonly service: { readonly rows: Map<string, unknown> } }) =>
  [...(service.rows as Map<string, { files: Map<number, unknown> }>).values()].reduce(
    (sum, { files }) => sum + files.size,
    0,
  );

describe("what an artifact shows", SLOW, () => {
  it("comes to the other computers whole, and the service can tell nothing of it", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio);
    const waves = madeVideo(studio, randomBytes(2 * CONNECT_LIBRARY_PIECE_BYTES + 5_000));
    const hero = projectFile(studio, "assets/hero.png");
    const all = [cover, waves, hero];
    const version = await studio.write("Launch", { shows: all.map(({ block }) => block) });
    await settleHosts(studio, laptop);

    for (const each of all) {
      expect(await seen(laptop, version, each)).toBe(digestOf(each.bytes));
    }
    expect([studio.standing(), laptop.standing()]).toEqual(["in-step", "in-step"]);
    expect(studio.library.status().enclosures).toBeUndefined();
    expect(laptop.library.status().enclosures).toBeUndefined();

    const there = service.searched();
    for (const { bytes, name } of all) {
      expect(there).not.toContain(name);
      expect(there).not.toContain(digestOf(bytes));
      expect(there).not.toContain(Buffer.from(bytes.subarray(500, 540)).toString("latin1"));
    }
  });

  it("goes there once, however many versions show it, each with a list of its own", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const canvasId = randomUUID();
    const cover = madePicture(studio);
    await studio.write("First", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    const files = filesOf(made);
    const later = await studio.write("Second", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    // Its text, and which picture it is.
    expect(filesOf(made)).toBe(files + 2);
    expect(await seen(laptop, later, cover)).toBe(digestOf(cover.bytes));
    expect(studio.standing()).toBe("in-step");
  });

  it("is not asked for again by the computer that sent it", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    const asksWhenIdle = async () => {
      const { asked } = service;
      await studio.look();
      return service.asked - asked;
    };
    const before = await asksWhenIdle();
    const waves = madeVideo(studio, randomBytes(CONNECT_LIBRARY_PIECE_BYTES + 9));
    await studio.write("Launch", { shows: [waves.block, madePicture(studio).block] });
    await studio.look();
    expect(await asksWhenIdle()).toBe(before);
  });

  it("is what a file of the Project was when each version was made", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const before = projectFile(studio, "assets/hero.png");
    const first = await studio.write("First", { canvasId, shows: [before.block] });
    await studio.library.idle();
    const after = projectFile(studio, "assets/hero.png");
    const second = await studio.write("Second", { canvasId, shows: [after.block] });
    await settleHosts(studio, laptop);
    expect(await seen(laptop, first, before)).toBe(digestOf(before.bytes));
    expect(await seen(laptop, second, before)).toBe(digestOf(after.bytes));
  });

  it("is kept as it was, also while nothing can be sent", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    service.down = "unreachable";
    const canvasId = randomUUID();
    const before = projectFile(studio, "assets/hero.png");
    const first = await studio.write("First", { canvasId, shows: [before.block] });
    await studio.library.idle();
    projectFile(studio, "assets/hero.png");
    service.down = undefined;
    await settleHosts(studio, laptop);
    expect(await seen(laptop, first, before)).toBe(digestOf(before.bytes));
  });

  it("goes after all texts", async () => {
    const { hosts, service } = await testHosts("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    for (let at = 1; at <= 30; at += 1) {
      const cover = madePicture(studio);
      await studio.write(`Page ${String(at)}`, { shows: [cover.block] });
    }
    await studio.does(EVERYTHING);
    await studio.library.idle();
    const [row] = [...service.rows.values()];
    const sizes = [...(row?.files.values() ?? [])]
      .filter(({ kind }) => kind === "locked")
      .map(({ bytes }) => bytes.byteLength);
    // Each text, then each list and each picture. What was made last goes first.
    expect(sizes).toHaveLength(90);
    await laptop.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toHaveLength(30);
    expect(laptop.enclosures.coming(() => true).things).toBe(0);
    expect(laptop.enclosures.offers()).toHaveLength(30);
  });

  it("comes along with what was here before the library was turned on, and is counted", async () => {
    const { hosts } = await testHosts("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio, picture(50_000));
    const text = await studio.write("Without a picture");
    const { count: before } = await studio.does({ kind: "count" });
    const canvasId = randomUUID();
    const first = await studio.write("Old", { canvasId, shows: [cover.block] });
    const second = await studio.write("Newer", { canvasId, shows: [cover.block] });
    const { count } = await studio.does({ kind: "count" });
    expect(count?.versions).toBe(3);
    // Once, though two versions show it.
    expect(count?.bytes).toBeGreaterThan((before?.bytes ?? 0) + 50_000);
    expect(count?.bytes).toBeLessThan((before?.bytes ?? 0) + 60_000);
    for (const host of hosts) await host.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(await seen(laptop, first, cover)).toBe(digestOf(cover.bytes));
    expect(await seen(laptop, second, cover)).toBe(digestOf(cover.bytes));
    expect(await seen(laptop, text, cover)).toBeUndefined();
  });

  it("stays on this computer while its thread is in Plan", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    studio.isPlan = true;
    const { bytes } = service;
    await studio.write("Only a plan", { shows: [madePicture(studio).block] });
    await settleHosts(studio, laptop);
    expect(service.bytes).toBe(bytes);
    expect(studio.enclosures.offers()).toEqual([]);

    // One that was sent before its thread went to Plan sends nothing more either.
    studio.isPlan = false;
    service.down = "unreachable";
    const cover = madePicture(studio);
    studio.pictures.delete(cover.name.slice("generated-image:".length));
    const version = await studio.write("Sent", { shows: [cover.block] });
    service.down = undefined;
    await settleHosts(studio, laptop);
    studio.isPlan = true;
    studio.pictures.set(cover.name.slice("generated-image:".length), cover.bytes);
    studio.collector.sourcesChanged();
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Sent"]);
    expect(await seen(laptop, version, cover)).not.toBe(digestOf(cover.bytes));
  });

  it("goes along with what another computer makes of it", async () => {
    const { hosts } = await on("Studio", "Laptop", "Mini");
    const [studio, laptop, mini] = hosts as [Host, Host, Host];
    const canvasId = randomUUID();
    const cover = madePicture(studio);
    const first = await studio.write("From the studio", { canvasId, shows: [cover.block] });
    await settleHosts(...hosts);
    // It is open in a thread on the laptop, which has no such picture of its own.
    laptop.canvases.set(canvasId, [first]);
    const map = madePicture(laptop);
    const next = await laptop.write("From the laptop", {
      canvasId,
      shows: [cover.block, map.block],
    });
    await settleHosts(...hosts);
    for (const host of [studio, mini]) {
      expect(await seen(host, next, cover)).toBe(digestOf(cover.bytes));
      expect(await seen(host, next, map)).toBe(digestOf(map.bytes));
    }
  });

  it("goes along also with what another computer made of it before it was there", async () => {
    const { hosts } = await on("Studio", "Laptop", "Mini");
    const [studio, laptop, mini] = hosts as [Host, Host, Host];
    const canvasId = randomUUID();
    const waves = madeVideo(studio, randomBytes(9_000));
    const id = waves.name.slice("video:".length);
    studio.videos.delete(id);
    const first = await studio.write("Still being made", { canvasId, shows: [waves.block] });
    await settleHosts(...hosts);
    // This one goes by what the next version itself is said to show.
    mini.purge(canvasId);
    laptop.canvases.set(canvasId, [first]);
    const next = await laptop.write("From the laptop", { canvasId, shows: [waves.block] });
    await settleHosts(...hosts);
    expect(saidBy(laptop, next)).toEqual([]);

    studio.videos.set(id, waves.bytes);
    studio.collector.sourcesChanged();
    await settleHosts(...hosts);
    expect(saidBy(laptop, next)).toEqual([waves.name]);
    expect(await seen(mini, next, waves)).toBe(digestOf(waves.bytes));
    for (const host of hosts) expect(host.library.status().enclosures).toBeUndefined();
  });

  it.each([
    ["on", true],
    ["still off", false],
  ] as const)("goes on past a version that stays here, with the library %s", async (_, isOn) => {
    const { hosts } = await (isOn ? on : testHosts)("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const hero = projectFile(studio, "assets/hero.png");
    await studio.write("First", { canvasId, shows: [hero.block] });
    await studio.library.idle();
    if (isOn) studio.files.delete("assets/hero.png");
    // A path of this computer may not leave it, so this one goes to nobody.
    await studio.write("Logs are in /Users/me/octant.log", { canvasId, shows: [hero.block] });
    const { versionId } = await studio.write("Last", { canvasId, shows: [hero.block] });
    if (!isOn) for (const host of hosts) await host.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["First", "Last"]);
    // They are one after the other there, and what the first one showed is the last one's own.
    expect(laptop.shownAs(canvasId)).toEqual({ status: "current" });
    const what = { sha256: digestOf(hero.bytes), status: "here", isOfVersion: true };
    expect(laptop.enclosures.find(canvasId, versionId, hero.name)).toMatchObject(what);
  });

  it("is sent by another computer that has it where the first one sent something else", async () => {
    const { hosts } = await testHosts("Studio", "Laptop", "Mini");
    const [studio, laptop, mini] = hosts as [Host, Host, Host];
    const canvasId = randomUUID();
    const hero = projectFile(laptop, "assets/hero.png");
    const other = picture(hero.bytes.byteLength - 8);
    vi.spyOn(laptop.enclosures.pieces, "read").mockReturnValue(other);
    for (const host of hosts) await host.does(EVERYTHING);
    await settleHosts(...hosts);
    const first = await laptop.write("From the laptop", { canvasId, shows: [hero.block] });
    await settleHosts(...hosts);
    expect(await seen(mini, first, hero)).toBe("comes");
    const wrong = [digestOf(hero.bytes), laptop.row ?? ""] as const;
    expect(mini.enclosures.isWrong(canvasId, ...wrong)).toBe(true);
    // The studio has the same file in its own Project.
    studio.canvases.set(canvasId, [first]);
    projectFile(studio, "assets/hero.png", Buffer.from(hero.bytes));
    const second = await studio.write("From the studio", { canvasId, shows: [hero.block] });
    await settleHosts(...hosts);
    for (const version of [first, second]) {
      expect(await seen(mini, version, hero)).toBe(digestOf(hero.bytes));
    }
  });

  it("is passed on by what its maker says, also of a version from an earlier library", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const hero = projectFile(studio, "assets/hero.png");
    studio.files.delete("assets/hero.png");
    const first = await studio.write("From the studio", { canvasId, shows: [hero.block] });
    await settleHosts(studio, laptop);
    // All rows are new after that, and the laptop has that version already.
    await studio.does({ kind: "delete-everything" });
    await settleHosts(studio, laptop);
    studio.files.set("assets/hero.png", { bytes: hero.bytes, changedAt: 0 });
    studio.collector.sourcesChanged();
    for (const host of hosts) await host.does(EVERYTHING);
    await settleHosts(studio, laptop);
    laptop.canvases.set(canvasId, [first]);
    const next = await laptop.write("From the laptop", { canvasId, shows: [hero.block] });
    await settleHosts(studio, laptop);
    const what = { sha256: digestOf(hero.bytes), status: "here", isOfVersion: true };
    for (const { versionId } of [first, next]) {
      expect(studio.enclosures.find(canvasId, versionId, hero.name)).toMatchObject(what);
      expect(laptop.enclosures.find(canvasId, versionId, hero.name)).toMatchObject(what);
    }
  });

  it("comes later when it was not to be found at first", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const waves = madeVideo(studio, randomBytes(9_000));
    const id = waves.name.slice("video:".length);
    studio.videos.delete(id);
    const version = await studio.write("Still being made", { shows: [waves.block] });
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, waves)).toBe("comes");
    studio.videos.set(id, waves.bytes);
    studio.collector.sourcesChanged();
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, waves)).toBe(digestOf(waves.bytes));
  });

  it("comes by itself once a file of the Project is there that was not at first", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const path = "assets/hero.png";
    const hero = projectFile(studio, path);
    studio.files.delete(path);
    const version = await studio.write("Launch", { shows: [hero.block] });
    await settleHosts(studio, laptop);
    studio.files.set(path, { bytes: hero.bytes, changedAt: Date.parse(studio.now()) });
    for (const host of [studio, laptop]) await host.looksByItself();
    expect(await seen(laptop, version, hero)).toBe(digestOf(hero.bytes));
  });

  it.each([
    ["another text has no room there", "another"],
    ["its own text has no room there", "own"],
    ["nothing can be sent", "nothing"],
  ] as const)("keeps a file that comes late as it was then, also while %s", async (_, waits) => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const most = service.mostBytes;
    const path = "assets/hero.png";
    const hero = projectFile(studio, path);
    studio.files.delete(path);
    const isFull = () => (service.mostBytes = service.bytes);
    if (waits === "own") isFull();
    const canvasId = randomUUID();
    const version = await studio.write("Launch", { canvasId, shows: [hero.block] });
    await settleHosts(studio, laptop);
    if (waits === "another") isFull();
    if (waits === "another") await studio.write("Other");
    if (waits === "nothing") service.down = "unreachable";
    await studio.looksByItself();
    studio.files.set(path, { bytes: hero.bytes, changedAt: Date.parse(studio.now()) });
    await studio.looksByItself();
    // The next version shows it as it is by then.
    const later = projectFile(studio, path);
    const next = await studio.write("Later", { canvasId, shows: [later.block] });
    service.mostBytes = most;
    service.down = undefined;
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, hero)).toBe(digestOf(hero.bytes));
    expect(await seen(laptop, next, later)).toBe(digestOf(later.bytes));
  });

  it("is looked for once more where the disk lost it before it went, while a video is made", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const [cover, waves] = [madePicture(studio), madeVideo(studio, randomBytes(9_000))];
    studio.videos.delete(waves.name.slice("video:".length));
    const canvasId = randomUUID();
    service.down = "unreachable";
    const version = await studio.write("Launch", { canvasId, shows: [cover.block, waves.block] });
    await studio.library.idle();
    rmSync((await studio.enclosures.pathOf(canvasId, digestOf(cover.bytes))) ?? "");
    service.down = undefined;
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, cover)).toBe(digestOf(cover.bytes));
    expect(studio.library.status().enclosures).toBeUndefined();
  });

  it.each([
    ["", "sync"],
    [", and a video is finished before anything of that was read again", "look"],
    [", and the disk does not take at first what was read again", "fails"],
  ] as const)(
    "holds what was said once that is lost and the file is another%s",
    async (_, comes) => {
      const made = await on("Studio", "Laptop");
      const [studio, laptop] = made.hosts as [Host, Host];
      const path = "assets/hero.png";
      const hero = projectFile(studio, path);
      const version = await studio.write("Launch", { shows: [hero.block] });
      await settleHosts(studio, laptop);
      studio.restartWithoutPictures();
      studio.files.set(path, { bytes: picture(), changedAt: Date.parse(studio.now()) });
      made.service.now += MINUTE_MS;
      if (comes === "look") {
        const { canvasId, versionId } = version;
        const says = () => studio.enclosures.ownWord(canvasId, versionId, hero.name)?.sha256;
        await looksBeforeSync(studio, () => expect(says()).toBeDefined());
        expect(says()).toBe(digestOf(hero.bytes));
      }
      if (comes === "fails") {
        const tells = failsOnce(studio, "tell");
        await looksBeforeSync(studio, () => expect(tells).toHaveBeenCalled());
      }
      await settleHosts(studio, laptop);
      expect(saidBy(studio, version)).toEqual([hero.name]);
      const late = await comesLate(made, studio, laptop);
      for (const host of [studio, laptop, late]) {
        expect(await seen(host, version, hero)).toBe(digestOf(hero.bytes));
      }
    },
  );

  it.each([
    ["a video", "video"],
    ["a file of the Project", "file"],
    ["a picture that had no room", "picture"],
  ] as const)("comes later also where an older backup was put back before %s", async (_, kind) => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("First", { canvasId });
    await settleHosts(studio, laptop);
    const putBack = studio.backup();
    const path = "assets/hero.png";
    const waves = madeVideo(studio, randomBytes(9_000));
    const late = { video: waves, file: projectFile(studio, path), picture: madePicture(studio) };
    const id = waves.name.slice("video:".length);
    studio.videos.delete(id);
    studio.files.delete(path);
    studio.freeBytes = 0;
    const version = await studio.write("Second", { canvasId, shows: [late[kind].block] });
    await settleHosts(studio, laptop);
    studio.restart(putBack);
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, late[kind])).toBe("comes");
    // Sync takes it into its thread there again.
    studio.canvases.set(canvasId, [...(studio.canvases.get(canvasId) ?? []), version]);
    studio.videos.set(id, waves.bytes);
    if (kind === "video") studio.collector.sourcesChanged();
    studio.files.set(path, { bytes: late.file.bytes, changedAt: Date.parse(studio.now()) });
    studio.freeBytes = Number.MAX_SAFE_INTEGER;
    for (const host of [studio, laptop]) await host.looksByItself();
    expect(await seen(laptop, version, late[kind])).toBe(digestOf(late[kind].bytes));
  });

  it.each([
    ["", false],
    [", also while its version waits to go again", true],
  ] as const)(
    "is none of another Project or an earlier version, where an older backup was put back%s",
    async (_, waits) => {
      const { hosts, service } = await on("Studio", "Laptop");
      const [studio, laptop] = hosts as [Host, Host];
      const canvasId = randomUUID();
      const path = "assets/hero.png";
      const theirs = projectFile(laptop, path);
      const first = await laptop.write("From the laptop", { canvasId, shows: [theirs.block] });
      await settleHosts(studio, laptop);
      const putBack = studio.backup();
      // The studio goes on with it, and has no room for its own file by that path.
      studio.canvases.set(canvasId, [first]);
      const ours = projectFile(studio, path);
      studio.freeBytes = 0;
      const next = await studio.write("From the studio", { canvasId, shows: [ours.block] });
      await settleHosts(studio, laptop);
      studio.restart(putBack);
      await settleHosts(studio, laptop);
      const { mostBytes } = service;
      if (waits) {
        await laptop.does({ kind: "delete-everything" });
        await settleHosts(laptop, studio);
        service.mostBytes = 0;
        await studio.does(EVERYTHING);
        await studio.look();
      }
      expect(studio.waiting()).toBe(waits ? 2 : 0);
      const says = async () => {
        await settleHosts(studio, laptop);
        for (const host of hosts) await host.looksByItself();
        return studio.enclosures.ownWord(canvasId, String(next.versionId), ours.name);
      };
      expect(await says()).toBeUndefined();

      // Another Project has another file there.
      opensElsewhere(studio, first, next);
      studio.files.set(path, { bytes: picture(), changedAt: 0 });
      studio.freeBytes = Number.MAX_SAFE_INTEGER;
      expect(await says()).toBeUndefined();

      // In its own thread it is what is there.
      studio.canvases.set(canvasId, [first, next]);
      studio.files.set(path, { bytes: ours.bytes, changedAt: 0 });
      expect(await says()).toMatchObject({ sha256: digestOf(ours.bytes) });
      service.mostBytes = mostBytes;
      if (waits) await laptop.does(EVERYTHING);
      await settleHosts(studio, laptop);
      expect(await seen(laptop, next, ours)).toBe(digestOf(ours.bytes));
    },
  );

  it.each([
    ["", false],
    [", also once it is open in a thread there", true],
  ] as const)(
    "is told by its maker alone where another computer sends the version again%s",
    async (_, isOpened) => {
      const { hosts, service } = await on("Laptop", "Studio");
      const [laptop, studio] = hosts as [Host, Host];
      const canvasId = randomUUID();
      const path = "assets/hero.png";
      const hero = projectFile(laptop, path);
      const first = await laptop.write("First", { canvasId, shows: [hero.block] });
      await settleHosts(laptop, studio);
      // By the next one it is nothing that a design draws, so nothing is said of it.
      laptop.files.set(path, { bytes: Buffer.from("<svg/>"), changedAt: 0 });
      const next = await laptop.write("Next", { canvasId, shows: [hero.block] });
      await settleHosts(laptop, studio);
      await laptop.does({ kind: "delete-everything" });
      await settleHosts(laptop, studio);
      const { mostBytes } = service;
      service.mostBytes = 0;
      await studio.does(EVERYTHING);
      await studio.look();
      expect(studio.waiting()).toBe(2);
      if (isOpened) {
        opensElsewhere(studio, first, next);
        for (const { versionId } of [first, next]) studio.library.versionMade(String(versionId));
      }
      await studio.look();
      service.mostBytes = mostBytes;
      await laptop.does(EVERYTHING);
      await settleHosts(studio, laptop);
      expect(saidBy(studio, next)).toEqual([]);

      const right = picture();
      laptop.files.set(path, { bytes: right, changedAt: 0 });
      for (const host of hosts) await host.looksByItself();
      for (const host of hosts) {
        expect(await seen(host, first, hero)).toBe(digestOf(hero.bytes));
        expect(await seen(host, next, hero)).toBe(digestOf(right));
      }
    },
  );

  it.each([
    ["", false],
    [", also after an older backup was put back", true],
  ] as const)(
    "is kept as it was while the computer that made the version sends it again%s",
    async (_, isPutBack) => {
      const { hosts, service } = await on("Studio", "Laptop");
      const [studio, laptop] = hosts as [Host, Host];
      const putBack = studio.backup();
      const path = "assets/hero.png";
      const hero = projectFile(studio, path);
      studio.files.delete(path);
      const version = await studio.write("Launch", { shows: [hero.block] });
      await settleHosts(studio, laptop);
      if (isPutBack) studio.restart(putBack);
      await settleHosts(studio, laptop);
      studio.canvases.set(String(version.canvasId), [version]);
      await laptop.does({ kind: "delete-everything" });
      await settleHosts(laptop, studio);
      const { mostBytes } = service;
      service.mostBytes = 0;
      await studio.does(EVERYTHING);
      await studio.look();
      expect(studio.waiting()).toBe(1);
      for (const bytes of [hero.bytes, picture()]) {
        studio.files.set(path, { bytes, changedAt: Date.parse(studio.now()) });
        await studio.looksByItself();
      }
      service.mostBytes = mostBytes;
      await laptop.does(EVERYTHING);
      await settleHosts(studio, laptop);
      expect(await seen(laptop, version, hero)).toBe(digestOf(hero.bytes));
    },
  );

  it("is looked for here where a version that waits was made here, as far as anybody knows", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    service.down = "unreachable";
    const { canvasId, versionId } = await studio.write("Launch");
    const [queued] = studio.artifacts.state().outbox;
    if (queued === undefined) throw new Error("It does not wait.");
    const waits = (local: boolean | undefined, isMadeHere: boolean, kind = queued.kind) => {
      const versions = local === undefined ? [] : [{ versionId, local }];
      const state = { artifact: () => ({ canvasId, versions }) as never };
      return libraryVersionWaiting({ ...queued, kind }, state, { isMadeHere: () => isMadeHere });
    };
    // One that sync has not had before is new, and any other may come from another computer.
    expect(waits(undefined, false)).toMatchObject({ versionId, isLocal: true });
    expect(waits(true, false)).toMatchObject({ versionId, isLocal: true });
    expect(waits(false, true)).toMatchObject({ versionId, isLocal: false });
    expect(waits(false, false)).toBeUndefined();
    expect(waits(undefined, true, "artifact-tombstone")).toBeUndefined();
  });

  it("goes along with what another computer makes of it where the disk did not take at first whose it is", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const cover = madePicture(studio);
    const first = await studio.write("From the studio", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    laptop.restartWithoutPictures();
    const comes = failsOnce(laptop, "came");
    await looksBeforeSync(laptop, () => expect(comes).toHaveBeenCalled());
    await settleHosts(studio, laptop);
    laptop.canvases.set(canvasId, [first]);
    const next = await laptop.write("From the laptop", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    expect(saidBy(laptop, next)).toEqual([cover.name]);
  });

  it("goes also where another version cannot be looked at just then", async () => {
    const { hosts } = await testHosts("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const [first, last] = [madePicture(studio), madePicture(studio)];
    const old = await studio.write("Old", { shows: [first.block] });
    const later = await studio.write("New", { shows: [last.block] });
    const tell = studio.enclosures.tell.bind(studio.enclosures);
    const tells = vi.spyOn(studio.enclosures, "tell").mockImplementation((version, ...what) => {
      if (version.versionId === later.versionId) throw new Error("The disk does not answer.");
      tell(version, ...what);
    });
    for (const host of [studio, laptop]) await host.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(await seen(laptop, old, first)).toBe(digestOf(first.bytes));
    expect(await seen(laptop, later, last)).toBe("comes");
    tells.mockRestore();
    for (const host of [studio, laptop]) await host.looksByItself();
    expect(await seen(laptop, later, last)).toBe(digestOf(last.bytes));
  });

  it("is looked for once more at once where that failed after the text had gone", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const waves = madeVideo(studio, randomBytes(9_000));
    const failed = Promise.withResolvers<never>();
    vi.spyOn(studio.enclosures, "keepFile").mockReturnValueOnce(failed.promise);
    const looks = vi.spyOn(studio.collector, "collect");
    const version = await studio.write("Launch", { shows: [waves.block] });
    // What sends the rest waits for the same look by now.
    await vi.waitFor(() => expect(looks).toHaveBeenCalledTimes(2));
    failed.reject(new Error("The disk does not answer."));
    await studio.library.idle();
    await laptop.look();
    expect(await seen(laptop, version, waves)).toBe(digestOf(waves.bytes));
  });
});

describe("a thread that is put in Plan while something of it goes out", SLOW, () => {
  it.each([
    ["the list", 1],
    ["the first piece", 2],
    ["the second piece", 3],
  ] as const)("sends nothing from %s on, and goes on once it is out of Plan", async (_, before) => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const waves = madeVideo(studio, randomBytes(2 * CONNECT_LIBRARY_PIECE_BYTES + 9));
    const row = () => service.rows.get(studio.row ?? "")?.files.size ?? 0;
    const files = row();
    // The next one is signed, and does not get there.
    service.sendsLeft = before;
    const version = await studio.write("Launch", { shows: [waves.block] });
    await studio.library.idle();
    expect(row()).toBe(files + before);
    studio.isPlan = true;
    service.down = undefined;
    await settleHosts(studio, laptop);
    expect(row()).toBe(files + before);
    expect(await seen(laptop, version, waves)).toBe("comes");
    // Nothing waits: it is not to go out for as long as this lasts.
    expect(studio.library.status().enclosures).toBeUndefined();
    expect(studio.standing()).toBe("in-step");

    studio.isPlan = false;
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, waves)).toBe(digestOf(waves.bytes));
    // Its text, the list and three pieces, each of them once.
    expect(row()).toBe(files + 5);
  });
});

describe("a computer that somebody else has", SLOW, () => {
  it("keeps nothing from going out by what it says that a version shows", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const thief = await stolen(made);
    const [old, cover] = [madePicture(studio), madePicture(studio)];
    const id = old.name.slice("generated-image:".length);
    studio.pictures.delete(id);
    const first = await studio.write("Old", { shows: [old.block] });
    const { canvasId, versionId } = await studio.write("New", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    await thief.look();
    // As if there were more of it than there is, by a name that the version has and one that it
    // has not.
    const what = { sha256: digestOf(cover.bytes), bytes: 2 * CONNECT_LIBRARY_PIECE_BYTES + 1 };
    const things = [cover.name, `generated-image:${randomUUID()}`].map((name) => ({
      name,
      ...what,
    }));
    await forges(thief, { shows: { canvasId, versionId, things } });
    await settleHosts(studio, laptop);
    studio.pictures.set(id, old.bytes);
    studio.collector.sourcesChanged();
    await settleHosts(studio, laptop);
    expect(await seen(laptop, first, old)).toBe(digestOf(old.bytes));
    for (const host of [studio, laptop]) {
      expect(host.library.status().enclosures).toBeUndefined();
      expect([...host.enclosures.namesOf(String(canvasId))]).toEqual([cover.name]);
    }
  });

  it("does not make another let go of a file that is right", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const thief = await stolen(made);
    const hero = projectFile(studio, "assets/hero.png");
    const version = await studio.write("Launch", { shows: [hero.block] });
    await settleHosts(studio, laptop);
    await thief.look();
    // The file of the Project is another now, and the service hands out nothing of the old one.
    projectFile(studio, "assets/hero.png");
    for (const [row, { files }] of made.service.rows) {
      for (const number of files.keys()) made.service.hides.add(`${row}/${String(number)}`);
    }
    const { canvasId } = version;
    const sha256 = digestOf(hero.bytes);
    const piece = {
      canvasId,
      sha256,
      bytes: CONNECT_LIBRARY_PIECE_BYTES + 9,
      from: CONNECT_LIBRARY_PIECE_BYTES,
    } as ConnectLibraryPiece;
    await forges(thief, { piece, data: randomBytes(9) });
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(host.enclosures.isWrong(String(canvasId), sha256, thief.row)).toBe(true);
      expect(await seen(host, version, hero)).toBe(sha256);
    }
  });

  it.each([
    ["once", 1, false],
    ["and once more", 2, false],
    ["and saying that it is there", 1, true],
  ] as const)("takes no picture from the others by having it go %s", async (_, times, isSaid) => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const thief = await stolen(made);
    const cover = madePicture(studio);
    const version = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    for (let turn = 0; turn < times; turn += 1) {
      await dropsWhatShows(thief, version);
      if (isSaid) await forges(thief, listOf(version, cover));
      await settleHosts(studio, laptop);
    }
    const late = await comesLate(made, studio, laptop);
    expect(await seen(late, version, cover)).toBe(digestOf(cover.bytes));
  });

  it("does not keep the list of the one that made a version from going out by saying the same first", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const { service } = made;
    const thief = await stolen(made);
    const cover = madePicture(studio);
    // The text gets there, and its list does not go into what is left for texts.
    service.mostBytes = service.bytes + 2 * 4_096;
    await studio.look();
    const version = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch"]);
    expect(laptop.enclosures.namesOf(String(version.canvasId)).size).toBe(0);
    await thief.look();
    service.mostBytes = 100_000_000;
    await forges(thief, listOf(version, cover));
    await settleHosts(studio, laptop);
    const late = await comesLate(made, studio, laptop);
    expect(await seen(late, version, cover)).toBe(digestOf(cover.bytes));
  });

  it.each([
    ["at first", false],
    ["after what it sent before was right", true],
  ] as const)(
    "is not taken at its word for what came while the library was off, %s",
    async (_, wasRight) => {
      const made = await on("Studio", "Laptop");
      const [studio, laptop] = made.hosts as [Host, Host];
      const thief = await stolen(made);
      const cover = madePicture(studio);
      const version = await studio.write("Launch", { shows: [cover.block] });
      await settleHosts(studio, laptop);
      const { bytes } = cover;
      const { canvasId } = version;
      const of = { canvasId, sha256: digestOf(bytes), bytes: bytes.byteLength, from: 0 };
      const piece = of as ConnectLibraryPiece;
      if (wasRight) await forges(thief, { piece, data: bytes });
      await settleHosts(studio, laptop);
      await studio.does({ kind: "turn-off" });
      await dropsWhatShows(thief, version);
      await forges(thief, { piece, data: picture() });
      await settleHosts(studio, laptop);
      await studio.does(EVERYTHING);
      await settleHosts(studio, laptop);
      const late = await comesLate(made, studio, laptop);
      expect(await seen(late, version, cover)).toBe(digestOf(bytes));
    },
  );

  it.each([
    ["nothing", false],
    ["the rest", true],
  ] as const)(
    "has the last word of nothing in a version whose maker found %s of it",
    async (_, hasRest) => {
      const made = await on("Studio", "Laptop");
      const [studio, laptop] = made.hosts as [Host, Host];
      const thief = await stolen(made);
      const hero = projectFile(studio, "assets/hero.png");
      studio.files.delete("assets/hero.png");
      const rest = hasRest ? [madePicture(studio).block] : [];
      const version = await studio.write("Launch", { shows: [hero.block, ...rest] });
      await settleHosts(studio, laptop);
      await thief.look();
      const { canvasId, versionId } = version;
      const data = picture();
      const what = { sha256: digestOf(data), bytes: data.byteLength };
      const things = [{ name: hero.name, ...what }];
      await forges(thief, { shows: { canvasId, versionId, things } });
      await forges(thief, { piece: { canvasId, ...what, from: 0 } as ConnectLibraryPiece, data });
      await settleHosts(studio, laptop);
      expect(await seen(laptop, version, hero)).toBe(what.sha256);
      // The studio looks for it again, as after each font and each video, and still has none.
      for (let turn = 0; turn < 2; turn += 1) {
        made.service.now += DAY_MS;
        studio.collector.sourcesChanged();
        await settleHosts(studio, laptop);
      }
      studio.files.set("assets/hero.png", { bytes: hero.bytes, changedAt: 0 });
      studio.collector.sourcesChanged();
      await settleHosts(studio, laptop);
      for (const host of [studio, laptop]) {
        expect(await seen(host, version, hero)).toBe(digestOf(hero.bytes));
      }
    },
  );

  it("does not become the word of the computer that made it once that lost its copies", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const { service } = made;
    const thief = await stolen(made);
    const hero = projectFile(studio, "assets/hero.png");
    studio.files.delete("assets/hero.png");
    const version = await studio.write("Launch", { shows: [hero.block] });
    await settleHosts(studio, laptop);
    await thief.look();
    const { canvasId } = version;
    const data = picture();
    const what = { sha256: digestOf(data), bytes: data.byteLength };
    await forges(thief, listOf(version, { name: hero.name, bytes: data }));
    await forges(thief, { piece: { canvasId, ...what, from: 0 } as ConnectLibraryPiece, data });
    await settleHosts(studio, laptop);
    studio.restartWithoutPictures();
    service.now += DAY_MS;
    // A text that has no room goes first, so the studio looks for no picture meanwhile.
    service.mostBytes = service.bytes;
    await studio.write("Notes");
    await settleHosts(studio, laptop);
    await dropsWhatShows(thief, version);
    await settleHosts(studio, laptop);
    service.mostBytes = 100_000_000;
    service.now += DAY_MS;
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch", "Notes"]);
    // Had the studio said it too, no later word of its own would change that any more.
    studio.files.set("assets/hero.png", { bytes: hero.bytes, changedAt: 0 });
    studio.collector.sourcesChanged();
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, hero)).toBe(digestOf(hero.bytes));
  });

  it.each([
    ["an older backup was put back there", false],
    ["its copies were lost as well", true],
  ])("does not become its word either once %s", async (_, losesCopies) => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const thief = await stolen(made);
    const hero = projectFile(studio, "assets/hero.png");
    studio.files.delete("assets/hero.png");
    const rest = madePicture(studio);
    const putBack = studio.backup();
    const version = await studio.write("Launch", { shows: [hero.block, rest.block] });
    await settleHosts(studio, laptop);
    await thief.look();
    const { canvasId } = version;
    const data = picture();
    const what = { sha256: digestOf(data), bytes: data.byteLength };
    await forges(thief, listOf(version, { name: hero.name, bytes: data }));
    await forges(thief, { piece: { canvasId, ...what, from: 0 } as ConnectLibraryPiece, data });
    await settleHosts(studio, laptop);
    if (losesCopies) studio.restartWithoutPictures(putBack);
    else studio.restart(putBack);
    await settleHosts(studio, laptop);
    expect(studio.synced()).toEqual(["Launch"]);
    await dropsWhatShows(thief, version);
    for (let turn = 0; turn < 2; turn += 1) {
      made.service.now += DAY_MS;
      await settleHosts(studio, laptop);
    }
    // Its own word of the rest went with what the thief dropped, so that was said once more.
    expect([...new Set(saidBy(studio, version))]).toEqual([rest.name]);
    for (const host of [studio, laptop]) {
      expect(await seen(host, version, rest)).toBe(digestOf(rest.bytes));
    }
  });
});

describe("a computer that comes late, stops or is gone", SLOW, () => {
  it("gives a new computer everything", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    const cover = madePicture(studio);
    const waves = madeVideo(studio, randomBytes(CONNECT_LIBRARY_PIECE_BYTES + 1));
    const version = await studio.write("Launch", { shows: [cover.block, waves.block] });
    await settleHosts(studio);
    const late = new TestHost(service, "Late");
    await studio.listed.accept(late.listed);
    await late.does(EVERYTHING);
    await settleHosts(studio, late);
    expect(await seen(late, version, cover)).toBe(digestOf(cover.bytes));
    expect(await seen(late, version, waves)).toBe(digestOf(waves.bytes));
  });

  it("goes on with a video where the connection was lost, also after a restart", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const waves = madeVideo(studio, randomBytes(3 * CONNECT_LIBRARY_PIECE_BYTES));
    const sent = () => {
      const row = service.rows.get(studio.row ?? "");
      return [...(row?.files.values() ?? [])].filter(
        ({ bytes }) => bytes.byteLength > CONNECT_LIBRARY_PIECE_BYTES,
      ).length;
    };
    // Its text, the list, and one piece.
    service.sendsLeft = 3;
    const version = await studio.write("Launch", { shows: [waves.block] });
    await studio.library.idle();
    expect(sent()).toBe(1);
    service.down = undefined;
    studio.restart();
    await settleHosts(studio, laptop);
    expect(sent()).toBe(3);
    expect(await seen(laptop, version, waves)).toBe(digestOf(waves.bytes));
  });

  it.each([
    ["otherwise each time", (length: number) => randomBytes(length)],
    ["not at all", () => undefined],
  ] as const)("passes over what its disk gives back %s, and sends the rest", async (_, gives) => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const { read } = studio.enclosures.pieces;
    const [bad, good] = [madePicture(studio), madePicture(studio)];
    vi.spyOn(studio.enclosures.pieces, "read").mockImplementation(
      (row, piece): Uint8Array | undefined =>
        piece.sha256 === digestOf(bad.bytes) ? gives(piece.bytes) : read(row, piece),
    );
    // What was made last goes first, so the good one waits behind the other.
    const second = await studio.write("Good", { shows: [good.block] });
    const first = await studio.write("Bad", { shows: [bad.block] });
    const { row } = studio;
    await settleHosts(studio, laptop);
    expect(await seen(laptop, second, good)).toBe(digestOf(good.bytes));
    expect(await seen(laptop, first, bad)).toBe("comes");
    // It goes on in its row, and does not try again before Octant starts the next time.
    expect([studio.row, service.rows.size]).toEqual([row, 2]);
    expect([studio.standing(), studio.library.status().enclosures]).toEqual(["in-step", undefined]);
    studio.restart();
    await settleHosts(studio, laptop);
    expect(await seen(laptop, first, bad)).toBe(digestOf(bad.bytes));
  });

  it("is sent once where it counts for nothing there, and not for ever", async () => {
    const { hosts } = await on("Studio");
    const [studio] = hosts as [Host];
    // As if both got there, and this computer cannot find them in what it goes by.
    const sending = vi
      .spyOn(LibrarySync.prototype, "enclose")
      .mockImplementation(async () => (sending.mock.calls.length > 9 ? "waits" : undefined));
    await studio.write("Launch", { shows: [madePicture(studio).block] });
    await settleHosts(studio);
    expect(sending.mock.calls.map(([what]) => Object.keys(what))).toEqual([
      ["shows"],
      ["piece", "data"],
    ]);
    expect(studio.library.status().enclosures).toBeUndefined();
  });

  it("sends what it made again also once it had all of that back from there", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const thief = await stolen(made);
    const cover = madePicture(studio);
    const version = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    studio.restartWithoutPictures();
    await settleHosts(studio, laptop);
    expect(await seen(studio, version, cover)).toBe(digestOf(cover.bytes));
    await dropsWhatShows(thief, version);
    await settleHosts(studio, laptop);
    const late = await comesLate(made, studio, laptop);
    expect(await seen(late, version, cover)).toBe(digestOf(cover.bytes));
  });

  it("leaves a video to the computer that made it for a day", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const waves = madeVideo(laptop, randomBytes(3 * CONNECT_LIBRARY_PIECE_BYTES));
    await laptop.write("From the laptop", { shows: [waves.block] });
    await settleHosts(studio, laptop);
    // Both have all of it when the library is begun anew.
    await laptop.does({ kind: "delete-everything" });
    await settleHosts(studio, laptop);
    const pieces = () =>
      [...service.rows].flatMap(([row, { files }]) =>
        [...files.values()].flatMap(({ bytes }) =>
          bytes.byteLength > CONNECT_LIBRARY_PIECE_BYTES ? [row] : [],
        ),
      );
    // Its keys, the text, the list and one piece, and then it cannot read the rest.
    service.sendsLeft = 4;
    await laptop.does(EVERYTHING);
    await laptop.library.idle();
    service.down = undefined;
    const reading = vi.spyOn(laptop.enclosures.pieces, "read").mockReturnValue(undefined);
    expect(pieces()).toEqual([laptop.row]);
    // The studio cannot open any of it before the laptop hands on its keys.
    await studio.does(EVERYTHING);
    await studio.library.idle();
    expect(pieces()).toEqual([laptop.row]);
    // Two days later it can, and knows whose turn it is.
    await settleHosts(studio, laptop);
    service.now += 48 * 60 * 60_000;
    await settleHosts(studio, laptop);
    expect(pieces()).not.toContain(studio.row);
    expect(pieces().length).toBeLessThan(3);
    // Its disk is well again when Octant starts there the next time.
    reading.mockRestore();
    laptop.restart();
    await settleHosts(studio, laptop);
    expect(pieces()).toEqual([laptop.row, laptop.row, laptop.row]);
  });

  it("sends it for a computer that is in, once nothing more came of it for a day", async () => {
    const { hosts, service } = await on("Studio", "Laptop", "Mini");
    const [studio, laptop, mini] = hosts as [Host, Host, Host];
    const [one, two] = [picture(100_000), picture(100_000)].map((bytes) =>
      madePicture(laptop, bytes),
    ) as [Shown, Shown];
    const version = await laptop.write("From the laptop", { shows: [one.block, two.block] });
    await settleHosts(...hosts);
    // All of them have both when the library is begun anew, and the laptop reads neither.
    await laptop.does({ kind: "delete-everything" });
    await settleHosts(...hosts);
    const unread = (...some: ReadonlyArray<Shown>) => {
      const { read } = laptop.enclosures.pieces;
      const digests = some.map(({ bytes }) => digestOf(bytes));
      vi.spyOn(laptop.enclosures.pieces, "read").mockImplementation((row, piece) =>
        digests.includes(piece.sha256) ? undefined : read(row, piece),
      );
    };
    unread(one, two);
    for (const host of hosts) await host.does(EVERYTHING);
    await settleHosts(...hosts);
    // Each is one piece, and larger than anything else there.
    const pieces = () =>
      hosts.map(({ row = "" }) => {
        const files = [...(service.rows.get(row)?.files.values() ?? [])];
        return files.filter(({ bytes }) => bytes.byteLength > 100_000).length;
      });
    service.now += 2 * DAY_MS;
    await settleHosts(...hosts);
    expect(pieces()).toEqual([0, 0, 0]);
    // It sends one of them a little later, so it has a day again for the other.
    service.now += 20 * HOUR_MS;
    laptop.restart();
    unread(two);
    await settleHosts(...hosts);
    expect(pieces()).toEqual([0, 1, 0]);
    service.now += 20 * HOUR_MS;
    // How long that is goes on where it was when Octant starts anew.
    for (const host of [studio, mini]) host.restart();
    await settleHosts(...hosts);
    expect(pieces()).toEqual([0, 1, 0]);
    service.now += 5 * HOUR_MS;
    await settleHosts(...hosts);
    // Whoever looks first sends it, and nobody else does after that.
    expect(pieces()).toEqual([1, 1, 0]);
    const late = await comesLate({ hosts, service }, studio, laptop, mini);
    for (const each of [one, two]) {
      expect(await seen(late, version, each)).toBe(digestOf(each.bytes));
    }
  });

  it("does the rest for a computer that was taken off", async () => {
    const { hosts, service } = await on("Studio", "Laptop", "Mini");
    const [studio, laptop, mini] = hosts as [Host, Host, Host];
    const cover = madePicture(laptop);
    const version = await laptop.write("From the laptop", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    // The service lost it before the third computer read it.
    const row = laptop.row ?? "";
    for (const [number, { bytes, kind }] of service.rows.get(row)?.files ?? []) {
      if (kind === "locked" && bytes.byteLength > 0 && number > 2) service.lose(row, number);
    }
    const members = [laptop.listed.member];
    await studio.library.takingOff(members, { anyway: true });
    await studio.listed.remove(laptop.listed);
    await mini.listed.hear();
    await settleHosts(studio, mini);
    // Files of a row that goes no further are handed back after a day.
    service.now += 25 * 60 * 60_000;
    await settleHosts(studio, mini);
    expect(await seen(mini, version, cover)).toBe(digestOf(cover.bytes));
  });
});

describe("room", SLOW, () => {
  it("lets texts through where pictures have no room, and sends those once there is some", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    service.mostBytes = service.bytes + 200_000;
    const large = madePicture(studio, picture(400_000));
    const small = madePicture(studio, picture(20_000));
    const first = await studio.write("Large", { shows: [large.block] });
    const second = await studio.write("Small", { shows: [small.block] });
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Large", "Small"]);
    expect(await seen(laptop, second, small)).toBe(digestOf(small.bytes));
    expect(await seen(laptop, first, large)).toBe("comes");
    expect(studio.library.status().enclosures?.withoutRoom).toMatchObject({ things: 1 });
    expect(studio.library.status().enclosures?.toSend).toBeUndefined();
    expect(laptop.library.status().enclosures?.toCome).toEqual({
      things: 1,
      bytes: large.bytes.byteLength,
    });

    service.mostBytes *= 10;
    await settleHosts(studio, laptop);
    expect(await seen(laptop, first, large)).toBe(digestOf(large.bytes));
    expect(studio.library.status().enclosures).toBeUndefined();
  });

  it("sends it then by itself, where nobody says that there is some", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    service.mostBytes = service.bytes + 200_000;
    const large = madePicture(studio, picture(400_000));
    const version = await studio.write("Launch", { shows: [large.block] });
    await settleHosts(studio, laptop);
    // Whoever runs the service gives the account more, which is nothing new in its library.
    service.mostBytes *= 10;
    for (const host of [studio, laptop]) await host.looksByItself();
    expect(await seen(laptop, version, large)).toBe(digestOf(large.bytes));
  });

  it("sends it then also where an older backup knows nothing of its version", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const putBack = studio.backup();
    service.mostBytes = service.bytes + 200_000;
    const large = madePicture(studio, picture(400_000));
    const version = await studio.write("Launch", { shows: [large.block] });
    await settleHosts(studio, laptop);
    studio.restart(putBack);
    await studio.library.idle();
    // It stays there for as long as its version is still to come back.
    studio.restart();
    await settleHosts(studio, laptop);
    service.mostBytes *= 10;
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(await seen(host, version, large)).toBe(digestOf(large.bytes));
      expect(host.library.status().enclosures).toBeUndefined();
    }
  });

  it.each([
    ["took nothing", false],
    ["did not say which libraries there are", true],
  ] as const)("keeps it there too where the disk %s as Octant started", async (_, isHidden) => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const putBack = studio.backup();
    service.mostBytes = service.bytes + 200_000;
    const large = madePicture(studio, picture(400_000));
    const version = await studio.write("Launch", { shows: [large.block] });
    await settleHosts(studio, laptop);
    const starts = async () => {
      studio.restart(putBack);
      await studio.library.idle();
    };
    if (isHidden) await studio.whileLibrariesHide(starts);
    else {
      const forgets = vi.spyOn(LibraryStore.prototype, "forgetArtifacts").mockImplementation(() => {
        throw new Error("The disk is full.");
      });
      await starts();
      forgets.mockRestore();
    }
    service.mostBytes *= 10;
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(await seen(host, version, large)).toBe(digestOf(large.bytes));
      expect(host.library.status().enclosures).toBeUndefined();
    }
  });

  it("sends what an earlier version shows while that of a later one has none", async () => {
    const { hosts, service } = await testHosts("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const small = madePicture(studio);
    const large = madePicture(studio, picture(400_000));
    const old = await studio.write("Old", { shows: [small.block] });
    await studio.write("New", { shows: [large.block] });
    await laptop.does(EVERYTHING);
    await settleHosts(laptop);
    service.mostBytes = service.bytes + 200_000;
    await studio.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(await seen(laptop, old, small)).toBe(digestOf(small.bytes));
    expect(studio.library.status().enclosures).toMatchObject({ withoutRoom: { things: 1 } });
  });

  it("keeps what every version shows as it is now while nothing of it has room", async () => {
    const { hosts, service } = await testHosts("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const hero = projectFile(studio, "assets/hero.png");
    const old = await studio.write("Old", { shows: [hero.block] });
    await studio.write("New", { shows: [madePicture(studio).block] });
    await laptop.does(EVERYTHING);
    await settleHosts(laptop);
    service.mostBytes = service.bytes + 20_000;
    await studio.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["New", "Old"]);
    expect(studio.library.status().enclosures).toMatchObject({ withoutRoom: { things: 2 } });
    studio.files.set("assets/hero.png", { bytes: picture(), changedAt: service.now });
    service.mostBytes = 100_000_000;
    await settleHosts(studio, laptop);
    expect(await seen(laptop, old, hero)).toBe(digestOf(hero.bytes));
  });

  it("sends what is small while the list of another version has no room", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio);
    const many = Array.from({ length: 64 }, () => madePicture(studio, picture(10)));
    // Both texts go in, and 16,000 bytes beside what is left for more of those. The long list
    // takes 20,000, and each of its pictures 4,000.
    service.mostBytes = service.bytes + 28_000;
    service.down = "unreachable";
    const small = await studio.write("Small", { shows: [cover.block] });
    const large = await studio.write("Large", { shows: many.map(({ block }) => block) });
    // It has found all of them, so they are all to go at the same time.
    await studio.library.idle();
    service.down = undefined;
    const files = filesOf({ service });
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Large", "Small"]);
    expect(await seen(laptop, small, cover)).toBe(digestOf(cover.bytes));
    // Nothing goes of what nobody could tell the name of.
    expect(filesOf({ service })).toBe(files + 4);
    expect(laptop.enclosures.namesOf(String(large.canvasId)).size).toBe(0);
    expect(studio.library.status().enclosures).toMatchObject({ withoutRoom: { things: 64 } });
    expect(studio.library.status().enclosures?.toSend).toBeUndefined();
    service.mostBytes = 100_000_000;
    await settleHosts(studio, laptop);
    expect(await seen(laptop, large, many[0]!)).toBe(digestOf(many[0]!.bytes));
    expect(studio.library.status().enclosures).toBeUndefined();
  });

  it("waits an hour when it was refused although there seemed to be room", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio);
    service.down = "unreachable";
    const version = await studio.write("Launch", { shows: [cover.block] });
    service.down = undefined;
    // Texts go through, and then somebody else took what was left.
    await studio.sync.sync();
    service.isFull = true;
    await studio.look();
    const { asked } = service;
    await studio.look();
    // It looks again, and does not try to send the picture each time.
    expect(service.asked - asked).toBeLessThan(6);
    service.isFull = false;
    service.now += 61 * 60_000;
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, cover)).toBe(digestOf(cover.bytes));
  });

  it("takes none in while this computer has none to spare, and says so", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    laptop.freeBytes = 1_000_000;
    const cover = madePicture(studio);
    const version = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch"]);
    expect(await seen(laptop, version, cover)).toBe("comes");
    expect(laptop.library.status().enclosures).toEqual({
      toCome: { things: 1, bytes: cover.bytes.byteLength },
      isDiskFull: true,
    });
    // It is there for as long as it takes.
    service.now += 40 * DAY_MS;
    await settleHosts(studio, laptop);
    expect(laptop.library.status().enclosures).toMatchObject({ isDiskFull: true });
    laptop.freeBytes = Number.MAX_SAFE_INTEGER;
    await laptop.look();
    expect(await seen(laptop, version, cover)).toBe(digestOf(cover.bytes));
  });

  it("sends none that this computer has too little free space to keep, and says so", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const path = "assets/hero.png";
    await studio.write("Before", { canvasId, shows: [projectFile(studio, path).block] });
    await settleHosts(studio, laptop);

    studio.freeBytes = 1_000_000;
    const [hero, cover] = [projectFile(studio, path), madePicture(studio)];
    const version = await studio.write("Launch", { canvasId, shows: [hero.block, cover.block] });
    const deleted = await studio.write("Deleted", { shows: [madePicture(studio).block] });
    studio.purge(String(deleted.canvasId));
    await settleHosts(studio, laptop);
    const bytes = hero.bytes.byteLength + cover.bytes.byteLength;
    expect(studio.library.status()).toMatchObject({
      standing: "in-step",
      enclosures: { unkept: { things: 2, bytes } },
    });
    // What the file was before is nothing that this version shows.
    expect(saidBy(studio, version)).toEqual([]);
    // Nothing of a thread in Plan is to go anywhere.
    studio.isPlan = true;
    expect(studio.library.status().enclosures).toBeUndefined();
    studio.isPlan = false;

    studio.freeBytes = Number.MAX_SAFE_INTEGER;
    for (const host of [studio, laptop]) await host.looksByItself();
    for (const each of [hero, cover]) {
      expect(await seen(laptop, version, each)).toBe(digestOf(each.bytes));
    }
    expect(studio.library.status().enclosures).toBeUndefined();
  });

  it("says nothing of that for what was in a library that is there no more", async () => {
    const { hosts } = await on("Studio");
    const [studio] = hosts as [Host];
    studio.freeBytes = 1_000_000;
    await studio.write("Launch", { shows: [madePicture(studio).block] });
    await studio.look();
    expect(studio.library.status().enclosures).toMatchObject({ unkept: { things: 1 } });
    await studio.does({ kind: "delete-everything" });
    await studio.does({ kind: "turn-on", send: "new" });
    await studio.look();
    expect(studio.library.status()).toMatchObject({ standing: "in-step" });
    expect(studio.library.status().enclosures).toBeUndefined();
  });

  it("is not waited for by the computer that made it, where that lost it before it went", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const path = "assets/hero.png";
    const hero = projectFile(studio, path);
    service.down = "unreachable";
    const { canvasId } = await studio.write("Launch", { shows: [hero.block] });
    await studio.library.idle();
    rmSync((await studio.enclosures.pathOf(String(canvasId), digestOf(hero.bytes))) ?? "");
    studio.files.set(path, { bytes: picture(), changedAt: Date.parse(studio.now()) });
    service.down = undefined;
    await settleHosts(studio, laptop);
    expect(studio.library.status().enclosures).toBeUndefined();
    // The others cannot know that nobody has it.
    const toCome = { things: 1, bytes: hero.bytes.byteLength };
    expect(laptop.library.status().enclosures).toEqual({ toCome });
    // It would come to the studio too, had anybody sent it.
    studio.files.set(path, { bytes: hero.bytes, changedAt: Date.parse(studio.now()) });
    studio.collector.sourcesChanged();
    await settleHosts(studio, laptop);
    for (const host of hosts) expect(host.library.status().enclosures).toBeUndefined();
  });

  it("is waited for a month where the rest of it is never sent", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const waves = madeVideo(studio, randomBytes(3 * CONNECT_LIBRARY_PIECE_BYTES));
    // Its text, the list and one piece, and then the person deletes it there for good.
    service.sendsLeft = 3;
    const { canvasId } = await studio.write("Launch", { shows: [waves.block] });
    await studio.library.idle();
    studio.purge(String(canvasId));
    service.down = undefined;
    await settleHosts(studio, laptop);
    service.now += 29 * DAY_MS;
    await settleHosts(studio, laptop);
    const bytes = 2 * CONNECT_LIBRARY_PIECE_BYTES;
    expect(laptop.library.status().enclosures).toEqual({ toCome: { things: 1, bytes } });
    service.now += 2 * DAY_MS;
    await settleHosts(studio, laptop);
    expect(laptop.library.status().enclosures).toBeUndefined();
    expect(laptop.synced()).toEqual(["Launch"]);
  });
});

describe("turning it off, and deleting", SLOW, () => {
  it("takes up no room on a computer where it is off, and comes when that turns it on again", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await laptop.does({ kind: "turn-off" });
    const cover = madePicture(studio);
    const version = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    expect(laptop.enclosures.offers()).toEqual([]);
    expect(await seen(laptop, version, cover)).toBeUndefined();
    await laptop.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, cover)).toBe(digestOf(cover.bytes));
  });

  it("stays on a computer when everything on Octant Connect is deleted", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio);
    const version = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    await studio.does({ kind: "delete-everything" });
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, cover)).toBe(digestOf(cover.bytes));
  });

  it("goes with an artifact that a person deletes here for good, and does not come back", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio);
    const version = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    laptop.purge(String(version.canvasId));
    await settleHosts(studio, laptop);
    laptop.restart();
    await settleHosts(studio, laptop);
    expect(await seen(laptop, version, cover)).toBeUndefined();
    expect(laptop.library.status().enclosures).toBeUndefined();
    expect(await seen(studio, version, cover)).toBe(digestOf(cover.bytes));
  });

  it.each([
    ["while it is signed in", {}, false],
    ["while it is signed out", { isSignedIn: false }, false],
    ["while another account is signed in", { email: "you@example.com" }, false],
    ["while another account is signed in that has one too", { email: "you@example.com" }, true],
  ] as const)("leaves no name of it in the library, deleted %s", async (_, account, isOn) => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const hero = projectFile(studio, "secret-plans/merger.png");
    const { canvasId } = await studio.write("Merger", { shows: [hero.block] });
    const kept = await studio.write("Notes", { shows: [madePicture(studio).block] });
    await settleHosts(studio, laptop);
    expect(laptop.libraryText()).toContain("secret-plans");
    const isGone = () => {
      expect(laptop.libraryText()).not.toContain("secret-plans");
      expect(laptop.libraryText()).not.toContain("Merger");
    };
    const { email, isSignedIn } = laptop;
    Object.assign(laptop, account);
    if (isOn) await laptop.does({ kind: "turn-on", send: "new" });
    laptop.hasDamagedLibrary();
    laptop.purge(String(canvasId));
    await laptop.library.idle();
    isGone();
    Object.assign(laptop, { email, isSignedIn });
    await settleHosts(studio, laptop);
    isGone();
    // Of what is still here, all of it stays.
    expect(laptop.libraryText()).toContain("Notes");
    expect(laptop.synced()).toEqual(["Notes"]);
    expect(laptop.enclosures.offers()).toMatchObject([{ versionId: kept.versionId }]);
  });

  it("leaves no name of it that was deleted just before Octant stopped, but what came since", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const old = projectFile(studio, "secret-plans/merger.png");
    await studio.write("Merger", { canvasId, shows: [old.block] });
    await settleHosts(studio, laptop);
    // The next one is read, and Octant stops before sync takes it in.
    const hero = projectFile(studio, "assets/hero.png");
    const next = await studio.write("Launch", { canvasId, shows: [hero.block] });
    await studio.library.idle();
    vi.spyOn(laptop.sync, "sync").mockResolvedValue(undefined);
    await laptop.look();
    expect(laptop.synced()).toEqual(["Merger"]);
    laptop.library.stop();
    laptop.purge(canvasId);
    expect(laptop.libraryText()).toContain("Merger");
    laptop.restart();
    await laptop.library.idle();
    expect(laptop.libraryText()).not.toContain("secret-plans");
    expect(laptop.libraryText()).not.toContain("Merger");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch"]);
    expect(await seen(laptop, next, hero)).toBe(digestOf(hero.bytes));
  });

  it("goes when Octant starts where that stopped before it could", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio);
    const { canvasId } = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    const isThere = () => laptop.enclosures.has(String(canvasId), digestOf(cover.bytes));
    expect(isThere()).toBe(true);
    vi.spyOn(laptop.enclosures, "forget").mockReturnValue(undefined);
    laptop.purge(String(canvasId));
    laptop.restart();
    await laptop.library.idle();
    expect(isThere()).toBe(false);
  });

  it.each([
    ["at once", false],
    ["after a restart", true],
  ] as const)("leaves no name of it that comes only then, %s", async (_, restarts) => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const path = "secret-plans/merger.png";
    const hero = projectFile(studio, path);
    studio.files.delete(path);
    const { canvasId } = await studio.write("Merger", { shows: [hero.block] });
    await settleHosts(studio, laptop);
    laptop.purge(String(canvasId));
    await laptop.library.idle();
    if (restarts) laptop.restart();
    await laptop.library.idle();
    studio.files.set(path, { bytes: hero.bytes, changedAt: 0 });
    studio.collector.sourcesChanged();
    await settleHosts(studio, laptop);
    expect(studio.libraryText()).toContain("secret-plans");
    expect(laptop.libraryText()).not.toContain("secret-plans");
    expect(laptop.synced()).toEqual([]);
  });

  it.each([
    ["its text", 0],
    ["the list", 1],
    ["the picture", 2],
  ] as const)("goes on in its row where %s was signed and did not get there", async (_, before) => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const { row } = studio;
    service.sendsLeft = before;
    const version = await studio.write("Launch", { shows: [madePicture(studio).block] });
    await studio.library.idle();
    studio.purge(String(version.canvasId));
    await studio.library.idle();
    service.down = undefined;
    await studio.write("Notes");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toContain("Notes");
    expect([studio.row, service.rows.size]).toEqual([row, 2]);
    expect(studio.standing()).toBe("in-step");
  });

  it.each([
    ["its text", 0],
    ["the list", 1],
    ["the picture", 2],
  ] as const)("does not go out where %s was to go at that moment", async (_, before) => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const { row } = studio;
    const newest = () => service.rows.get(String(row))?.newest ?? 0;
    const had = newest();
    const canvasId = randomUUID();
    const purgeAt = (turn: number) => {
      service.whileItWaits = () => (turn === 0 ? studio.purge(canvasId) : purgeAt(turn - 1));
    };
    purgeAt(before);
    await studio.write("Launch", { canvasId, shows: [madePicture(studio).block] });
    await settleHosts(studio, laptop);
    expect(newest()).toBe(had + before);
    await studio.write("Notes");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(before === 0 ? ["Notes"] : ["Launch", "Notes"]);
    expect([studio.row, studio.standing()]).toEqual([row, "in-step"]);
  });

  it("comes again with a later version that shows it", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const waves = madeVideo(studio, randomBytes(CONNECT_LIBRARY_PIECE_BYTES + 9));
    await studio.write("One", { canvasId, shows: [waves.block] });
    await settleHosts(studio, laptop);
    laptop.purge(canvasId);
    await settleHosts(studio, laptop);
    expect(laptop.enclosures.offers()).toEqual([]);
    const two = await studio.write("Two", { canvasId, shows: [waves.block] });
    await settleHosts(studio, laptop);
    expect(await seen(laptop, two, waves)).toBe(digestOf(waves.bytes));
    expect(laptop.library.status().enclosures).toBeUndefined();
    expect(laptop.standing()).toBe("in-step");
  });

  it("goes out with what the person makes there of a later version of it", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("One", { canvasId, shows: [madePicture(studio).block] });
    await settleHosts(studio, laptop);
    laptop.purge(canvasId);
    await settleHosts(studio, laptop);
    await studio.write("Two", { canvasId });
    await settleHosts(studio, laptop);
    const cover = madePicture(laptop);
    const three = await laptop.write("Three", { canvasId, shows: [cover.block] });
    await settleHosts(studio, laptop);
    expect(await seen(studio, three, cover)).toBe(digestOf(cover.bytes));
    expect(laptop.standing()).toBe("in-step");
  });

  it("comes again as the same version too, with a library that was begun anew", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio);
    const version = await studio.write("Launch", { shows: [cover.block] });
    await settleHosts(studio, laptop);
    laptop.purge(String(version.canvasId));
    await studio.does({ kind: "delete-everything" });
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) await host.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch"]);
    expect(await seen(laptop, version, cover)).toBe(digestOf(cover.bytes));
  });

  it("stays with a version that was read at the moment that a person deleted it", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId, shows: [madePicture(studio).block] });
    await settleHosts(studio, laptop);
    const cover = madePicture(studio);
    const next = await studio.write("Launch day", { canvasId, shows: [cover.block] });
    await studio.library.idle();
    service.now += 6_000;
    let goOn = () => undefined as void;
    service.holds = new Promise((resolve) => (goOn = resolve));
    const syncing = laptop.sync.sync();
    laptop.purge(canvasId);
    goOn();
    await syncing;
    // It came only after that, so it is taken in like any other, and at once.
    expect(laptop.synced()).toEqual(["Launch day"]);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch day"]);
    expect(laptop.libraryText()).toContain("Launch day");
    laptop.restartWithoutPictures();
    await settleHosts(studio, laptop);
    expect(await seen(laptop, next, cover)).toBe(digestOf(cover.bytes));
  });

  it("goes with one that was read before that, also where sync was about to take it in", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId, shows: [madePicture(studio).block] });
    await settleHosts(studio, laptop);
    const cover = madePicture(studio);
    const next = await studio.write("Launch day", { canvasId, shows: [cover.block] });
    await studio.library.idle();
    const syncing = vi.spyOn(laptop.sync, "sync").mockResolvedValue(undefined);
    await laptop.look();
    syncing.mockRestore();
    let goOn = () => undefined as void;
    service.holds = new Promise((resolve) => (goOn = resolve));
    laptop.library.soon();
    const synced = laptop.sync.sync();
    await new Promise((resolve) => setImmediate(resolve));
    laptop.purge(canvasId);
    goOn();
    await synced;
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual([]);
    expect(laptop.libraryText()).not.toContain("Launch day");
    expect(await seen(laptop, next, cover)).toBeUndefined();
    expect(laptop.standing()).toBe("in-step");
  });

  it("comes back from the library where only an older backup knows nothing of it", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const putBack = studio.backup();
    const canvasId = randomUUID();
    const cover = madePicture(studio);
    const version = await studio.write("Launch", { canvasId, shows: [cover.block] });
    await laptop.write("Notes");
    await settleHosts(studio, laptop);
    // Not sent when Octant stops, so nothing but the backup would know of that one.
    service.down = "unreachable";
    await studio.write("Launch day", { canvasId });
    await studio.library.idle();
    studio.restart(putBack);
    service.down = undefined;
    await settleHosts(studio, laptop);
    expect(studio.synced()).toEqual(["Launch", "Notes"]);
    expect(await seen(studio, version, cover)).toBe(digestOf(cover.bytes));
    expect(studio.standing()).toBe("in-step");
  });

  it("comes back too where such a backup is put back to have it again", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const [first, next] = [madePicture(studio), madePicture(studio)];
    const old = await studio.write("Launch", { canvasId, shows: [first.block] });
    await settleHosts(studio, laptop);
    const putBack = laptop.backup();
    const later = await studio.write("Launch day", { canvasId, shows: [next.block] });
    await studio.comment(canvasId, "At nine");
    await settleHosts(studio, laptop);
    laptop.purge(canvasId);
    await settleHosts(studio, laptop);
    laptop.restart();
    service.now += HOUR_MS;
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual([]);

    laptop.restart(putBack);
    expect(laptop.synced()).toEqual(["Launch"]);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch", "Launch day"]);
    expect(laptop.shownAs(canvasId)).toEqual({ status: "current" });
    service.now += MINUTE_MS;
    await settleHosts(studio, laptop);
    expect(await seen(laptop, old, first)).toBe(digestOf(first.bytes));
    expect(await seen(laptop, later, next)).toBe(digestOf(next.bytes));
    await studio.write("Launch week", { canvasId });
    await settleHosts(studio, laptop);
    expect(laptop.shownAs(canvasId)).toEqual({ status: "current" });
    expect(laptop.artifacts.state().commentsSeen(canvasId as never)).toHaveLength(1);
    expect(laptop.library.status()).toMatchObject({ standing: "in-step" });
    expect(laptop.library.status().enclosures).toBeUndefined();

    // Deleted once more, it is gone.
    laptop.purge(canvasId);
    await settleHosts(studio, laptop);
    laptop.restart();
    service.now += HOUR_MS;
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual([]);
    expect(laptop.libraryText()).not.toContain("At nine");
  });

  it("is shown again there also where the service does not hand out its text", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const cover = madePicture(studio);
    service.sendsLeft = 1;
    const version = await studio.write("Launch", { shows: [cover.block] });
    await studio.library.idle();
    const text = service.rows.get(String(studio.row))?.newest;
    service.down = undefined;
    await settleHosts(studio, laptop);
    const putBack = laptop.backup();
    laptop.purge(String(version.canvasId));
    await laptop.look();
    service.hides.add(`${String(studio.row)}/${String(text)}`);
    laptop.restart(putBack);
    await settleHosts(studio, laptop);
    service.now += MINUTE_MS;
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch"]);
    expect(await seen(laptop, version, cover)).toBe(digestOf(cover.bytes));
  });

  it("is not looked for once more where that was about to begin", async () => {
    const { hosts } = await testHosts("Studio");
    const [studio] = hosts as [Host];
    const [first, last] = [madePicture(studio), madePicture(studio)];
    const old = await studio.write("Old", { shows: [first.block] });
    await studio.write("New", { shows: [last.block] });
    const { pictures } = studio;
    const read = pictures.get.bind(pictures);
    vi.spyOn(pictures, "get").mockImplementation((id) => {
      if (studio.canvases.has(String(old.canvasId))) studio.purge(String(old.canvasId));
      return read(id);
    });
    await studio.does(EVERYTHING);
    await settleHosts(studio);
    expect(studio.enclosures.offers()).toMatchObject([{ things: [{ name: last.name }] }]);
    // It is still known to be deleted here, so nothing is taken in for it.
    expect(studio.enclosures.keepBytes(String(old.canvasId), first.bytes)).toBeUndefined();
  });
});
