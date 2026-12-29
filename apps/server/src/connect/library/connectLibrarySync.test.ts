// What computers do with a library together, each with its own files and keys:
// what one sends the others read, and what goes wrong on the way or at the
// service is put right without anybody losing or gaining anything.

import { randomBytes, randomUUID } from "node:crypto";
import type { ConnectLibraryPiece } from "@octant/contracts/connect-library";
import { libraryPieceStarts } from "@octant/domain/connect-library-enclosures";
import { afterEach, describe, expect, it } from "vitest";
import { libraryCodeKeys, makeLibraryCode } from "./connectLibraryKeys";
import type { KeptLibraryFile } from "./connectLibraryStore";
import {
  forgetTestFolders,
  library,
  settle,
  TestComputer,
  TestService,
  type TestComputer as Computer,
} from "./connectLibrarySync.test-support";

afterEach(forgetTestFolders);

const DAY_MS = 24 * 60 * 60_000;
type Three = readonly [Computer, Computer, Computer];

describe("a library that computers keep in step", () => {
  it("has each read what the others wrote, and the service none of it", async () => {
    const { computers, service } = await library(3);
    const [a, b, c] = computers as Three;
    for (const [each, name] of [
      [a, "Lighthouse"],
      [b, "Orchard"],
      [c, "Windmill"],
    ] as const) {
      expect(await each.write(name)).toEqual({ row: each.row, number: expect.any(Number) });
    }
    await settle(a, b, c);
    for (const each of [a, b, c]) {
      expect(each.reads()).toEqual(["Lighthouse", "Orchard", "Windmill"]);
    }
    expect(service.searched()).not.toContain("Orchard");
    const before = service.asked;
    await a.look();
    // With nothing new it asks for the state and the list, and for nothing else.
    expect(service.asked - before).toBe(2);
  });

  it("goes on after a restart where it was", async () => {
    const { computers } = await library(2);
    const [a, b] = computers as Three;
    await a.write("Before");
    a.close();
    await a.open();
    await a.write("After");
    await settle(b);
    expect(b.reads()).toEqual(["After", "Before"]);
    expect(b.computer.stand().rows.get(a.row)?.copied).toBe(false);
  });

  it("gives one that comes later all there was", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    for (let number = 0; number < 8; number += 1) await a.write(`Note ${String(number)}`);
    const late = await TestComputer.make(service);
    await b.accept(late);
    await a.hear();
    // It cannot read them before the others have given it their keys.
    expect(await late.look()).toBeUndefined();
    expect(late.reads()).toEqual([]);
    await settle(b, a, late);
    expect(late.reads()).toHaveLength(8);
    await late.write("Mine");
    await settle(a);
    expect(a.reads()).toContain("Mine");
  }, 30_000);

  it("neither gives keys to one that came in with six digits, nor takes anything from it", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    await a.write("Private");
    const stranger = await TestComputer.make(service);
    await a.accept(stranger, 6);
    await b.hear();
    stranger.matched.add(a.computer.own?.entry ?? "");
    for (const each of [stranger, a, b, stranger, a, b]) await each.look();
    await stranger.write("Not from us");
    await settle(a, b);
    expect(stranger.reads()).toEqual(["Not from us"]);
    expect(a.reads()).toEqual(["Private"]);
    expect(b.reads()).toEqual(["Private"]);
    // Somebody matched the digits with it after all.
    a.matched.add(stranger.computer.own?.entry ?? "");
    await settle(a, b, stranger);
    expect(b.reads()).toEqual(["Not from us", "Private"]);
    expect(stranger.reads()).toEqual(["Not from us", "Private"]);
  });

  it("does not send twice what arrived without an answer", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const queueId = randomUUID();
    service.losesAnswer = true;
    expect(await a.write("Once", queueId)).toBe("unreachable");
    a.close();
    await a.open();
    expect(await a.write("Once", queueId)).toEqual({ row: a.row, number: expect.any(Number) });
    await settle(b);
    expect(b.reads()).toEqual(["Once"]);
    expect(b.computer.stand().rows.get(a.row)?.copied).toBe(false);
  });

  it("takes a change back that has no room, and still writes key files", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const queueId = randomUUID();
    service.isFull = true;
    expect(await a.write("Later", queueId)).toBe("full");
    const late = await TestComputer.make(service);
    await a.accept(late);
    await b.hear();
    await settle(a, b, late);
    expect(late.computer.stand().rows.get(a.row)?.missing).toEqual([]);
    service.isFull = false;
    expect(await a.write("Later", queueId)).toEqual({ row: a.row, number: expect.any(Number) });
    await settle(late);
    expect(late.reads()).toEqual(["Later"]);
  });
});

describe("taking a computer off", () => {
  it("keeps what it had written before, and nothing that it writes after", async () => {
    const { computers, service } = await library(3);
    const [a, b, c] = computers as Three;
    await c.write("Before");
    await settle(b);
    expect(await b.sync.end([c.member], { anyway: false })).toBeUndefined();
    await b.remove(c);
    await b.look();
    // It still writes in its own files, and a false service lets that in.
    const kept = service.rows.get(c.row);
    if (kept === undefined) throw new Error("It has no row.");
    const late = c.forge("Too late");
    kept.files.set(late.number, { kind: "locked", bytes: late.bytes, turn: 1_000, by: kept.entry });
    kept.newest = late.number;
    await a.hear();
    const after = await a.write("After");
    if (typeof after === "string") throw new Error(after);
    await settle(a, b);
    for (const each of [a, b]) expect(each.reads()).toEqual(["After", "Before"]);
    // What came after has a key that it was never given.
    const lockKeyOf = (each: Computer) => {
      const file = each.store.file(a.row, after.number);
      return file?.kind === "locked" ? file.lockKey : undefined;
    };
    expect(lockKeyOf(b)).toBeDefined();
    expect([...c.store.secrets(c.vault, "lock/").keys()]).not.toContain(lockKeyOf(b));
  });

  it("says when it can set no end", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const other = await TestComputer.make(service);
    await a.accept(other);
    other.isOn = false;
    await other.look();
    await b.write("Something");
    expect(await other.sync.end([b.member], { anyway: false })).toBe("none");
    expect(await other.sync.end([b.member], { anyway: true })).toBeUndefined();
    await other.remove(b);
    await a.hear();
    await a.look();
    // What had been read before still counts, by the furthest that anybody had come to.
    expect(a.reads()).toEqual([]);
  });
});

describe("after a backup", () => {
  it("begins a new row on a computer that was put back, and writes no number twice", async () => {
    const { computers } = await library(2);
    const [a, b] = computers as Three;
    await a.write("One");
    const restore = await a.backup();
    await a.write("Two");
    const before = a.row;
    await settle(b);
    await restore();
    await a.write("Three");
    expect(a.row).not.toBe(before);
    await settle(a, b);
    for (const each of [a, b]) {
      expect(each.reads()).toEqual(["One", "Three", "Two"]);
      const { rows } = each.computer.stand();
      expect([...rows.values()].some(({ copied }) => copied)).toBe(false);
    }
  });

  it("begins only one, also when nothing could be sent in between", async () => {
    const { computers, service } = await library(2);
    const [a] = computers as Three;
    const restore = await a.backup();
    await a.write("One");
    await restore();
    service.down = "unreachable";
    await a.look();
    service.down = undefined;
    await a.look();
    const { row } = a;
    a.close();
    await a.open();
    await a.look();
    expect(a.row).toBe(row);
    expect(service.rows.size).toBe(3);
  });

  it("goes past its own statements when its credential store was put back too", async () => {
    const { computers, service } = await library(2);
    const [a] = computers as Three;
    const restore = await a.backup();
    const secrets = new Map(a.credentials);
    // Three rows later, each deleted, so that nothing at the service says how many there were.
    for (let time = 0; time < 3; time += 1) {
      await a.sync.deleteAll();
      a.sync.forgetDeleted();
      await a.look();
    }
    await a.sync.deleteAll();
    service.over = [];
    await restore();
    for (const [ref, secret] of secrets) a.credentials.set(ref, secret);
    a.close();
    await a.open();
    await a.look();
    a.sync.forgetDeleted();
    expect(await a.look()).toBeUndefined();
    expect(service.rows.has(a.row)).toBe(true);
  });

  it("hands the service back what it lost, its own at once and another's after a day", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const restore = service.backup();
    await a.write("From a");
    await b.write("From b");
    await settle(a, b);
    restore();
    await a.look();
    const numbers = (each: Computer) => [...(service.rows.get(each.row)?.files.keys() ?? [])];
    expect(numbers(a)).toHaveLength(a.store.last(a.row));
    expect(numbers(b).length).toBeLessThan(b.store.last(b.row));
    // b never comes back, so a does it for b.
    service.now += DAY_MS;
    await a.look();
    expect(numbers(b)).toHaveLength(b.store.last(b.row));
    const late = await TestComputer.make(service);
    await a.accept(late);
    await settle(a, late);
    expect(late.reads()).toEqual(["From a", "From b"]);
  });

  it("fills a place in the middle that a disk lost", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const wrote = await a.write("Lost");
    await a.write("After it");
    await settle(b);
    if (typeof wrote === "string") throw new Error(wrote);
    service.lose(a.row, wrote.number);
    await a.look();
    expect(service.rows.get(a.row)?.files.has(wrote.number)).toBe(true);
  });

  it("hands back no artifact while sync is off, and all of them once it is on", async () => {
    const { computers, service } = await library(3);
    const [a, b] = computers as Three;
    const restore = service.backup();
    const lost = await a.write("Lost by a disk");
    await b.write("From b");
    await a.write("After it");
    await settle(a, b);
    if (typeof lost === "string") throw new Error(lost);
    const { row } = a;
    const files = () => [...(service.rows.get(row)?.files.values() ?? [])];
    const changes = () => files().filter(({ kind }) => kind === "locked").length;
    for (const each of [a, b]) each.isOn = false;

    // A place in the middle, which is no news to a computer that has it off, a day later either.
    service.lose(row, 1, lost.number);
    for (let day = 0; day < 3; day += 1) {
      for (const each of [a, b]) expect(await each.look()).toBeUndefined();
      service.now += DAY_MS;
    }
    expect(service.rows.get(row)?.files.has(1)).toBe(true);
    expect(service.rows.get(row)?.files.has(lost.number)).toBe(false);
    a.isOn = true;
    await a.look();
    expect(service.rows.get(row)?.files.has(lost.number)).toBe(true);

    // The end of its row. It still says what it has to, and goes on in another row for that.
    restore();
    a.isOn = false;
    for (let day = 0; day < 2; day += 1) {
      for (const each of [a, b]) expect(await each.look()).toBeUndefined();
      service.now += DAY_MS;
    }
    expect(changes()).toBe(0);
    expect(a.row).not.toBe(row);
    expect(await a.sync.end([b.member], { anyway: true })).toBeUndefined();
    a.isOn = true;
    // Turned off again while the first one is told to wait, it is not tried again.
    service.whileItWaits = () => (a.isOn = false);
    await a.look();
    expect(changes()).toBe(0);
    a.isOn = true;
    await a.look();
    expect(changes()).toBe(2);
    const late = await TestComputer.make(service);
    await a.accept(late);
    await settle(a, late);
    expect(late.reads()).toEqual(expect.arrayContaining(["After it", "Lost by a disk"]));
  });
});

describe("what is kept on the computer", () => {
  it("finds the last file of a row with as many as an account may have", async () => {
    const { computers } = await library(1);
    const [a] = computers as Three;
    const files = a.store.rows.get(a.row) as Map<number, KeptLibraryFile>;
    const [some] = files.values();
    if (some === undefined) throw new Error("It has no file.");
    for (let number = 1; number <= 200_000; number += 1) files.set(number, some);
    expect(a.store.last(a.row)).toBe(200_000);
  });
});

describe("when the list is started over", () => {
  it("brings everything along, and leaves behind who does not come", async () => {
    const { computers, service } = await library(3);
    const [a, b, c] = computers as Three;
    await a.write("From a");
    await b.write("From b");
    await c.write("From c");
    await settle(a, b, c);
    const before = a.row;
    await a.start();
    await a.look();
    expect(a.row).not.toBe(before);
    await a.accept(b);
    await settle(a, b);
    await a.write("Since");
    await settle(b);
    for (const each of [a, b]) {
      expect(each.reads()).toEqual(["From a", "From b", "From c", "Since"]);
    }
    // It keeps to its own list, and the service gives it nothing more.
    expect(await c.look()).toBe("not-allowed");
    const late = await TestComputer.make(service);
    await b.accept(late);
    await settle(b, late);
    expect(late.reads()).toHaveLength(4);
  });
});

describe("the recovery code", () => {
  const typed = (written: string) => {
    const code = libraryCodeKeys(written);
    if (code === undefined) throw new Error("The code was not taken.");
    return code;
  };

  it("brings a library back on a new computer, and is used up by that", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    await a.write("Before the code");
    const written = makeLibraryCode();
    const why = await a.sync.say(() => void a.computer.writeKeyFile({ newCode: typed(written) }));
    expect(why).toBeUndefined();
    await settle(b, a);
    await b.write("After the code");
    expect(a.computer.isReachedByCode(() => true)).toBe(true);

    const found = await TestComputer.make(service);
    await found.start();
    found.isOn = false;
    expect(await found.look()).toBeUndefined();
    expect(await found.sync.fetchEverything()).toBeUndefined();
    const read = await found.computer.readWithCode(typed(written), new Set());
    expect(read?.asks).toEqual([]);
    if (read === undefined) throw new Error("The code opens nothing.");
    found.computer.recover(typed(written), read.standing);
    found.isOn = true;
    await settle(found);
    expect(found.reads()).toEqual(["After the code", "Before the code"]);
    expect(found.computer.stand().codes).toEqual([]);
    expect(await found.write("On the new computer")).toEqual({
      row: found.row,
      number: expect.any(Number),
    });
  });

  it("opens nothing on a list where nobody made it", async () => {
    const { computers, service } = await library(2);
    const [a] = computers as Three;
    await a.write("Something");
    const found = await TestComputer.make(service);
    await found.start();
    await found.look();
    await found.sync.fetchEverything();
    expect(await found.computer.readWithCode(typed(makeLibraryCode()), new Set())).toBeUndefined();
    expect(found.reads()).toEqual([]);
  });
});

describe("what is held back", () => {
  it("is asked for again, and told of after ten minutes", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const wrote = await a.write("Held back");
    await a.write("After it");
    if (typeof wrote === "string") throw new Error(wrote);
    service.hides.add(`${a.row}/${String(wrote.number)}`);
    await b.look();
    expect(b.reads()).toEqual(["After it"]);
    expect(b.sync.heldBack()).toEqual([]);
    service.now += 11 * 60_000;
    await b.look();
    expect(b.sync.heldBack()).toEqual([a.row]);
    service.hides.clear();
    service.now += 61 * 60_000;
    await b.look();
    expect(b.sync.heldBack()).toEqual([]);
    expect(b.reads()).toEqual(["After it", "Held back"]);
  });

  it("asks for the start of a row that came without it", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const late = await TestComputer.make(service);
    await a.accept(late);
    await b.hear();
    await settle(a, b);
    await b.write("Something");
    service.hides.add(`${b.row}/1`);
    for (let number = 2; number < b.store.last(b.row); number += 1) {
      service.hides.add(`${b.row}/${String(number)}`);
    }
    await settle(late, a, late);
    expect(late.reads()).toEqual([]);
    service.hides.clear();
    service.now += 2 * 60_000;
    await settle(late);
    expect(late.reads()).toEqual(["Something"]);
  });

  it("is nothing that a computer took back for want of room", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    await a.write("One");
    service.sendsLeft = 0;
    expect(await a.write("Two")).toBe("unreachable");
    // Asked how it stands, it goes by all that it has signed.
    const last = a.computer.stand().rows.get(a.row)?.counts.at(-1)?.number;
    expect(last).toBe(a.computer.waiting()[0]?.number);
    service.down = undefined;
    service.isFull = true;
    expect(await a.look()).toBe("full");
    for (const hours of [0, 1, 25]) {
      service.now += hours * 60 * 60_000;
      await settle(a, b);
      a.close();
      await a.open();
      expect(a.sync.heldBack()).toEqual([]);
      expect(a.computer.stand().rows.get(a.row)).toMatchObject({ missing: [], copied: false });
    }
    service.isFull = false;
    await a.write("Three");
    await settle(a, b);
    for (const each of [a, b]) {
      expect(each.reads()).toEqual(["One", "Three"]);
      expect(each.computer.stand().rows.get(a.row)).toMatchObject({ missing: [], copied: false });
    }
  });

  it("is nothing that never got into the row that a computer had before", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const { row } = a;
    const putBack = service.backup();
    await a.write("One");
    service.sendsLeft = 0;
    expect(await a.write("Two")).toBe("unreachable");
    service.down = undefined;
    // Its row cannot go on there: it may not hand back an artifact while sync is off.
    putBack();
    a.isOn = false;
    await settle(a, b);
    expect(a.row).not.toBe(row);
    a.isOn = true;
    for (const hours of [0, 1, 25, 1]) {
      service.now += hours * 60 * 60_000;
      await settle(a, b);
    }
    for (const each of [a, b]) {
      expect(each.sync.heldBack()).toEqual([]);
      expect(each.reads()).toEqual(["One"]);
    }
  });
});

describe("pictures and videos", () => {
  const canvasId = randomUUID();
  /** Keeps some bytes and sends them, and answers their digest, or why the rest did not go. */
  async function sends(computer: Computer, bytes = 3_000): Promise<string | undefined> {
    const kept = computer.enclosures.keepBytes(canvasId, randomBytes(bytes));
    if (kept === undefined) throw new Error("There was no room for it.");
    for (const from of libraryPieceStarts(bytes)) {
      const piece = { canvasId, ...kept, from } as unknown as ConnectLibraryPiece;
      const data = computer.enclosures.pieces.read(computer.row, piece);
      if (data === undefined) throw new Error("It was not kept.");
      const why = await computer.sync.enclose({ piece, data });
      if (why !== undefined) return why;
    }
    return kept.sha256;
  }
  /** Which of them are whole on a computer. */
  const hasOf = async (computer: Computer, all: ReadonlyArray<string | undefined>) => {
    await computer.enclosures.whenIdle();
    return all.filter((each) => computer.enclosures.has(canvasId, each ?? "")).length;
  };

  it("are read in turns, so that whatever else waits gets its own", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const sent: Array<string | undefined> = [];
    for (let at = 0; at < 14; at += 1) sent.push(await sends(a));
    service.takesMs = 7_000;
    const { asked } = service;
    let turns = 0;
    let had = 0;
    for (let why = await b.look(); why !== undefined; why = await b.look()) {
      expect(why).toBe("reading");
      turns += 1;
      const has = await hasOf(b, sent);
      expect(has).toBeGreaterThan(had);
      had = has;
    }
    expect(turns).toBeGreaterThan(2);
    expect(await hasOf(b, sent)).toBe(14);
    // Each time the state and the list, and no file twice.
    expect(service.asked - asked).toBeLessThanOrEqual((turns + 1) * 2 + 5 + 1);
  });

  it("are all asked for again where they are gone, however many there are", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const sent: Array<string | undefined> = [];
    b.freeBytes = 0;
    for (let at = 0; at < 20; at += 1) {
      sent.push(await sends(a));
      // So that they do not lie one behind the other.
      if (at % 4 === 0) await a.write(`Note ${String(at)}`);
    }
    await settle(b);
    expect(b.reads()).toHaveLength(5);
    expect(await hasOf(b, sent)).toBe(0);
    b.freeBytes = Number.MAX_SAFE_INTEGER;
    service.now += 60_000;
    service.takesMs = 7_000;
    const { asked } = service;
    let turns = 0;
    while ((await b.look()) === "reading") turns += 1;
    expect(await hasOf(b, sent)).toBe(20);
    expect(turns).toBeGreaterThan(1);
    expect(service.asked - asked).toBeLessThanOrEqual((turns + 1) * 2 + 25);
  });

  it("are not asked for all the time where the service has them no more", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    b.freeBytes = 0;
    const sent = [await sends(a), await sends(a)];
    await settle(b);
    b.freeBytes = Number.MAX_SAFE_INTEGER;
    for (const [number, { kind }] of service.rows.get(a.row)?.files ?? []) {
      if (kind === "locked") service.hides.add(`${a.row}/${String(number)}`);
    }
    service.takesMs = 7_000;
    service.now += 60_000;
    for (let turn = 0; turn < 3; turn += 1) expect(await b.look()).toBeUndefined();
    service.takesMs = 0;
    const { asked } = service;
    await b.look();
    // It was asked for within the minute.
    expect(service.asked - asked).toBe(2);
    expect(b.sync.heldBack()).toEqual([]);
    service.hides.clear();
    service.now += 60_000;
    await b.look();
    expect(await hasOf(b, sent)).toBe(2);
  });

  it("wait without room, and what is said after them goes through", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    service.isFull = true;
    expect(await sends(a)).toBe("full");
    expect(a.computer.waiting()).toEqual([]);
    expect(a.sync.hasRoomFor(10)).toBe(false);
    // A computer that comes now is given the keys all the same.
    const late = await TestComputer.make(service);
    await a.accept(late);
    await b.hear();
    await settle(a, b, late);
    service.isFull = false;
    await a.write("Afterwards");
    await settle(a, b, late);
    expect(late.reads()).toEqual(["Afterwards"]);
    expect(b.computer.stand().rows.get(a.row)?.copied).toBe(false);
    // An hour later it is tried again, and at once when there is more room than there was.
    expect(a.sync.hasRoomFor(10)).toBe(false);
    service.now += 60 * 60_000;
    expect(a.sync.hasRoomFor(10)).toBe(true);
    service.isFull = true;
    expect(await sends(a)).toBe("full");
    service.isFull = false;
    service.mostBytes += 1;
    await a.look();
    expect(a.sync.hasRoomFor(10)).toBe(true);
  });

  it("are handed back by the computer that sent them, and by another after a day", async () => {
    const { computers, service } = await library(3);
    const [a, b, c] = computers as Three;
    const sent = [await sends(a), await sends(a, 9_000_000)];
    await settle(a, b);
    const locked = () =>
      [...(service.rows.get(a.row)?.files ?? [])].flatMap(([number, { kind }]) =>
        kind === "locked" ? [number] : [],
      );
    const all = locked();
    expect(all).toHaveLength(4);
    service.lose(a.row, ...all.slice(0, 2));
    await a.look();
    expect(locked().sort()).toEqual(all);
    service.lose(a.row, ...all);
    a.close();
    await b.look();
    expect(locked()).toEqual([]);
    service.now += DAY_MS;
    await b.look();
    expect(locked()).toEqual(all);
    await settle(c);
    expect(await hasOf(c, sent)).toBe(2);
    await a.open();
  });
});

describe("deleting everything", () => {
  it("takes the library from every computer, and says who did it", async () => {
    const { computers, service } = await library(3);
    const [a, b, c] = computers as Three;
    await a.write("Something");
    await settle(b, c);
    expect(await b.sync.deleteAll()).toBeUndefined();
    expect(service.rows.size).toBe(0);
    for (const each of [a, c]) {
      expect(await each.look()).toBe("over");
      expect(each.sync.deleted).toEqual({ at: expect.any(String), by: b.member });
      expect(each.computer.row).toBeUndefined();
    }
    // Begun again, it takes a row that the others go by as before.
    for (const each of [a, b, c]) each.sync.forgetDeleted();
    await settle(a, b, c);
    await a.write("Anew");
    await settle(b, c);
    for (const each of [a, b, c]) expect(each.reads()).toEqual(["Anew"]);
  });

  it("is said again to a service that was put back to before it", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const restore = service.backup();
    await a.sync.deleteAll();
    await b.look();
    restore();
    b.close();
    await b.open();
    await b.look();
    expect(service.rows.size).toBe(0);
  });

  it("is doubted when it was somebody who has been taken off", async () => {
    const { computers } = await library(3);
    const [a, b, c] = computers as Three;
    await c.sync.deleteAll();
    await b.remove(c);
    await a.hear();
    expect(await a.look()).toBe("over");
    expect(a.sync.deleted).toEqual({ at: expect.any(String), doubted: true });
  });

  it("is noticed when somebody without a computer ordered it", async () => {
    const { computers, service } = await library(2);
    const [a] = computers as Three;
    for (const row of service.rows.keys()) service.forget(row);
    expect(await a.look()).toBe("over");
    expect(a.sync.deleted).toEqual({ at: expect.any(String) });
  });
});

describe("a service that is not there", () => {
  it("is not taken for one that has nothing", async () => {
    const { computers, service } = await library(2);
    const [a] = computers as Three;
    service.down = "unavailable";
    expect(await a.look()).toBe("unavailable");
    expect(await a.write("Later")).toBe("unavailable");
    service.down = undefined;
    expect(await a.look()).toBeUndefined();
    expect(service.rows.size).toBe(2);
  });

  it("reads no further than it says that a row goes", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    for (let at = 1; at <= 7; at += 1) await a.write(`Note ${String(at)}`);
    const newest = service.rows.get(a.row)?.newest ?? 0;
    const real = b.client.files;
    let asked = 0;
    b.client.files = async (row, after) => {
      asked += 1;
      if (asked > 50) throw new Error("It never stops asking.");
      const reply = await real(row, after);
      if (reply.status === "refused" || row !== a.row) return reply;
      const parts = reply.value.filter(({ kind }) => kind !== "end" && kind !== "more");
      const last = after + 3;
      const endless = { kind: "dropped", number: Math.max(last, newest + 1) } as const;
      return { status: "ok", value: [...parts, endless, { kind: "more", number: last }] };
    };
    await b.look();
    expect(b.reads()).toHaveLength(7);
    expect(b.store.last(a.row)).toBe(newest);
  });

  it("reads on when somebody has it say that a row goes very far", async () => {
    const { computers, service } = await library(3);
    const [a, b, c] = computers as Three;
    await a.write("Before");
    // As a computer that is in can have it with a few small files, handed back far ahead.
    const row = service.rows.get(a.row);
    if (row !== undefined) row.newest = 900_000_000;
    await settle(b, c);
    expect(b.reads()).toEqual(["Before"]);
    await b.write("After");
    await c.look();
    expect(c.reads()).toEqual(["After", "Before"]);
  });

  it("stops reading when more comes than an account can have", async () => {
    const { computers, service } = await library(2);
    const [a, b] = computers as Three;
    const row = service.rows.get(a.row);
    if (row !== undefined) row.newest = Number.MAX_SAFE_INTEGER;
    b.close();
    b.mostParts = 100;
    await b.open();
    let asked = 0;
    b.client.files = async (_row, after) => {
      asked += 1;
      if (asked > 200) throw new Error("It never stops asking.");
      const number = after + 1;
      return {
        status: "ok",
        value: [
          { kind: "dropped", number },
          { kind: "more", number },
        ],
      };
    };
    expect(await b.look()).toBe("not-connect");
    expect(asked).toBe(51);
  });

  it("begins nothing where the operator does not offer it", async () => {
    const service = new TestService();
    service.takes = false;
    const a = await TestComputer.make(service);
    await a.start();
    expect(await a.look()).toBe("off");
    expect(a.sync.isOffered).toBe(false);
    expect(a.computer.row).toBeUndefined();
  });
});
