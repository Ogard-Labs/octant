import { describe, expect, it } from "vitest";
import {
  Computer,
  SignedList,
  type StoredFile,
  type Withheld,
} from "./connectLibrary.test-support";
import { three, troubleIn } from "./connectLibraryLife.test-support";
import { libraryExtentOf, libraryRowOf, type LibraryFile } from "./connectLibraryRows";
import { libraryProgress, libraryStanding } from "./connectLibraryStanding";

const libraryOf = (computer: Computer) => [...computer.library()];
const texts = (computer: Computer, row: string | undefined) =>
  computer.stand().rows.get(row ?? "")?.counts.length ?? 0;

describe("whom a computer knows", () => {
  it("gives keys to those it matched, and to whom they know", () => {
    const home = three();
    const [a, b, c] = home.computers;
    expect(b?.knows).toEqual(a?.knows);
    expect(c?.write("one")).toBeDefined();
    home.settle();
    expect(texts(b as Computer, c?.row)).toBe(texts(c as Computer, c?.row));
    // They still know each other once the one that let both in is gone.
    b?.setEnd(a?.own ?? "");
    b?.takeOff(a?.own ?? "");
    home.settle([b as Computer, c as Computer]);
    expect(c?.write("two")).toBeDefined();
    home.sync("b", "c");
    expect(libraryOf(b as Computer)).toEqual(libraryOf(c as Computer));
  });

  it("neither gives to nor believes one that came in with six digits, or whom only that one knows", () => {
    const home = three();
    const stranger = home.accept("x", "a", 6);
    const friend = home.accept("y", "x");
    // It says that it knows everybody, itself included.
    for (const each of [stranger, friend]) {
      for (const { own } of home.computers) each.knows.add(own);
      each.beginRow();
    }
    home.settle();
    stranger.makeCode("code-x");
    expect(stranger.write("theirs")).toBeDefined();
    home.get("a").write("ours");
    home.settle();
    for (const name of ["a", "b", "c"]) {
      const each = home.get(name);
      expect(each.knows.has(stranger.own) || each.knows.has(friend.own)).toBe(false);
      expect([...each.stand().rows.keys()]).not.toContain(stranger.row);
      expect(each.stand().codes).toEqual([]);
      const mine = [...each.keys].filter((key) => !key.startsWith("x-") && !key.startsWith("y-"));
      for (const other of [stranger, friend]) {
        expect(mine.some((key) => other.couldOpenWith("with its codes").has(key))).toBe(false);
      }
    }
    // Matching eight digits after all lets it in on everything.
    home.get("a").knows.add(stranger.own);
    home.settle();
    expect(libraryOf(home.get("c"))).toEqual(libraryOf(stranger));
  });
});

describe("taking a computer off", () => {
  it("counts its row to the end that was set, whatever comes after it", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    c.write("before");
    home.settle();
    expect(b.setEnd(c.own)).toBe(true);
    const counted = texts(b, c.row);
    b.takeOff(c.own);
    b.sync();
    // The service hides it from c and a, and c goes on.
    const dark: Withheld = { entries: 3, files: ({ row }) => row === b.row };
    c.sync(dark);
    expect(c.write("after")).toBeDefined();
    a.sync(dark);
    expect(texts(a, c.row)).toBe(counted + 1);
    home.settle([a, b]);
    expect(texts(a, c.row)).toBe(counted);
    expect(libraryOf(a)).toEqual(libraryOf(b));
    // Nothing that a or b sends from here on opens with what c has.
    for (const each of [a, b]) {
      expect(each.write("secret")).toBeDefined();
      const last = [...(home.service.rows.get(each.row ?? "")?.values() ?? [])].at(-1);
      expect(c.couldOpenWith("with its codes").has(last?.locked ?? "")).toBe(false);
    }
  });

  it("waits for an end that is held back, and for nothing when none could be set", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    c.write("before");
    home.settle();
    b.setEnd(c.own);
    b.takeOff(c.own);
    b.sync();
    // The list shows that c is off, and what b wrote since is held back.
    const { length } = home.list.entries;
    a.sync({ files: ({ file, row }) => row === b.row && file.list.entries === length });
    expect(a.stand().rows.get(c.row ?? "")?.reach.kind).toBe("waits");
    a.sync();
    expect(a.stand().rows.get(c.row ?? "")?.reach.kind).toBe("end");

    // Newly accepted, d has not been given c's key when it takes b off.
    const d = home.accept("d", "a");
    d.beginRow();
    d.fetch();
    expect(d.setEnd(b.own)).toBe(false);
    d.takeOff(b.own);
    home.settle([a, d]);
    expect(a.stand().rows.get(b.row ?? "")?.reach.kind).toBe("reading");
    expect(libraryOf(a)).toEqual(libraryOf(d));
  });

  it("waits when all of the row of whoever set the end is held back from one that is new", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    c.write("before");
    home.settle();
    b.setEnd(c.own);
    b.takeOff(c.own);
    home.settle([a, b]);
    const d = home.accept("d", "a");
    d.fetch({ files: ({ row }) => row === b.row });
    // Not a word from b, and a says that there was an end.
    expect(d.stand().rows.get(c.row ?? "")?.reach.kind).toBe("waits");
    d.fetch();
    expect(d.stand().rows.get(c.row ?? "")?.reach.kind).toBe("end");
  });

  it("has its end from what was said right after, once the file that set it is lost", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    c.write("before");
    home.settle();
    b.setEnd(c.own);
    const set = Math.max(...(home.service.rows.get(b.row ?? "")?.keys() ?? []));
    b.takeOff(c.own);
    b.sync();
    home.service.rows.get(b.row ?? "")?.delete(set);
    a.sync();
    expect(a.stand().rows.get(c.row ?? "")?.reach.kind).toBe("end");
    expect(texts(a, c.row)).toBe(texts(b, c.row));
  });

  it("ends before a file that does not open, so sending something broken prevents nothing", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    const good = c.write("good") as LibraryFile;
    const broken = c.write("broken") as LibraryFile;
    const stored = home.service.rows.get(c.row ?? "");
    stored?.set(broken.number, { ...(stored.get(broken.number) as StoredFile), broken: true });
    c.write("later");
    home.sync("a", "b");
    expect(b.setEnd(c.own)).toBe(true);
    b.takeOff(c.own);
    home.settle([a, b]);
    const reach = a.stand().rows.get(c.row ?? "")?.reach;
    expect(reach).toMatchObject({ kind: "end", to: { number: good.number, digest: good.digest } });
  });

  it("passes over what was deleted for good, and never takes that for something held back", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    const old = c.write("old") as LibraryFile;
    const own = b.write("b's own") as LibraryFile;
    c.write("kept");
    home.settle();
    a.deleteForGood([
      { row: c.row ?? "", file: old },
      { row: b.row ?? "", file: own },
    ]);
    c.sync();
    c.write("newest");
    home.settle();
    // d comes later and never had the files that are gone.
    const d = home.accept("d", "a");
    d.beginRow();
    home.settle();
    expect(d.setEnd(c.own)).toBe(true);
    d.takeOff(c.own);
    home.settle([a, b, d]);
    const last = Math.max(...(home.service.rows.get(c.row ?? "")?.keys() ?? []));
    for (const each of [a, b, d]) {
      const { missing, reach } = each.stand().rows.get(c.row ?? "") ?? {};
      expect(missing).toEqual([]);
      expect(reach?.kind === "end" ? reach.to.number : 0).toBe(last);
    }
    expect(texts(d, c.row)).toBe(texts(a, c.row) - 1);
  });

  it("counts one that went itself as far as it said so, and nothing sent later", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    c.write("before");
    c.writeKeyFile({ leaving: true });
    const counted = home.service.rows.get(c.row ?? "")?.size;
    c.takeOff(c.own);
    // Whoever has it goes on, and the service shows that to one that is not told of the list.
    c.list = home.list.read(3);
    expect(c.write("after")).toBeDefined();
    b.sync({ entries: 3 });
    home.settle([a, b]);
    for (const each of [a, b]) {
      expect(each.stand().rows.get(c.row ?? "")?.reach.kind).toBe("left");
      expect(texts(each, c.row)).toBe(counted);
    }
  });

  it("reads the key files of a row that stopped, past files it has no key to", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    c.write("locked");
    home.accept("d", "a").beginRow();
    home.settle();
    expect(c.write("locked too")).toBeDefined();
    home.settle([a, b]);
    b.setEnd(c.own);
    b.takeOff(c.own);
    b.sync();
    const e = home.accept("e", "b");
    // It is handed nothing yet that opens the files in between.
    e.fetch({ files: ({ file, row }) => row !== c.row && file.holds.kind !== "keys" });
    const { counts = [], reach } = e.stand().rows.get(c.row ?? "") ?? {};
    const stored = [...(home.service.rows.get(c.row ?? "")?.values() ?? [])];
    const keyFiles = stored.filter(({ file }) => file.holds.kind === "keys");
    expect(stored.at(-1)?.file.holds.kind).toBe("change");
    expect(reach?.kind).toBe("end");
    expect(counts.map(({ number }) => number)).toEqual(keyFiles.map(({ file }) => file.number));
  });

  it("changes nothing when it stopped after the end was set", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    b.setEnd(c.own);
    home.settle();
    expect(c.write("still here")).toBeDefined();
    home.settle();
    expect(a.stand().rows.get(c.row ?? "")?.reach).toEqual({ kind: "whole" });
    expect(libraryOf(a)).toEqual(libraryOf(c));
  });

  it("takes no end from one that did not take it off, and none that came after", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    c.write("one");
    home.settle();
    // a sets one, and b is who does it, after another change.
    a.setEnd(c.own);
    c.sync();
    c.write("two");
    home.settle();
    b.setEnd(c.own);
    b.takeOff(c.own);
    home.settle([a, b]);
    expect(texts(a, c.row)).toBe(texts(b, c.row));
    const { reach } = a.stand().rows.get(c.row ?? "") ?? {};
    expect(reach?.kind === "end" ? reach.to.number : 0).toBe(
      Math.max(...(home.service.rows.get(c.row ?? "")?.keys() ?? [])),
    );
  });
});

describe("a row that nobody adds to", () => {
  it("is read by its key files, past files that a new computer has no key to", () => {
    const home = three();
    const [a, , c] = home.computers as [Computer, Computer, Computer];
    c.write("locked");
    home.accept("d", "a").beginRow();
    home.settle();
    expect(c.write("locked too")).toBeDefined();
    home.settle();
    const { row } = c;
    home.startOver("a");
    a.sync();
    const e = home.accept("e", "a");
    e.fetch({ files: (stored) => stored.row !== row && stored.file.holds.kind !== "keys" });
    const { counts = [], reach } = e.stand().rows.get(row ?? "") ?? {};
    const stored = [...(home.service.rows.get(row ?? "")?.values() ?? [])];
    const keyFiles = stored.filter(({ file }) => file.holds.kind === "keys");
    expect(keyFiles.length).toBeGreaterThan(1);
    expect(reach?.kind).toBe("reading");
    expect(counts.map(({ number }) => number)).toEqual(keyFiles.map(({ file }) => file.number));
  });

  it("is of the computer that its first key file states, and of no other", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    const held = a.held();
    const [theirs, ours] = [c, b].map(({ row }) => held.rows.find((each) => each.row === row));
    const files = new Map(theirs?.files);
    const [other] = [...(ours?.files.values() ?? [])];
    if (other?.holds.kind !== "keys") throw new Error("A row begins with a key file.");
    const statement = { ...other.holds.keys.statement, signature: "another" };
    const keys = { ...other.holds.keys, statement };
    files.set(9, { ...other, number: 9, holds: { kind: "keys", keys } });
    const row = libraryRowOf({ row: c.row ?? "", lists: [held.list], files });
    expect(row?.entry).toBe(c.own);
    expect(row?.files.has(9)).toBe(false);
    expect(row?.shut?.get(9)).toBe("broken");

    // Nor is one right that names a later one as the one before it.
    const [own] = [...(theirs?.files.values() ?? [])];
    if (own?.holds.kind !== "keys") throw new Error("A row begins with a key file.");
    const later = { ...own.holds.keys, previousKeys: { number: 12, digest: "later" } };
    files.set(11, { ...own, number: 11, holds: { kind: "keys", keys: later } });
    const again = libraryRowOf({ row: c.row ?? "", lists: [held.list], files });
    expect([...(again?.shut ?? [])]).toEqual([
      [9, "broken"],
      [11, "broken"],
    ]);
  });
});

describe("what a computer had read", () => {
  it("opens for one that is new, also when the key file that began its lock key is lost", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    b.takeOff(c.own);
    home.settle([a, b]);
    const last = a.write("one");
    home.settle([a, b]);
    const files = home.service.rows.get(a.row ?? "");
    const lockKey = files?.get(last?.number ?? 0)?.locked;
    const e = home.accept("e", "b");
    e.beginRow();
    b.fetch();
    b.writeKeyFile();
    for (const [number, { file }] of files ?? []) {
      if (file.holds.kind === "keys" && file.holds.keys.lockKey === lockKey) files?.delete(number);
    }
    e.fetch();
    const { counts, missing } = e.stand().rows.get(a.row ?? "") ?? {};
    expect(missing).not.toEqual([]);
    expect(counts?.at(-1)?.digest).toBe(last?.digest);
  });

  it("is not forgotten when files are lost or less of a row counts", () => {
    const home = three();
    const [a, b] = home.computers as [Computer, Computer];
    for (const text of ["one", "two", "three"]) b.write(text);
    a.sync();
    const standing = a.stand();
    const row = b.row ?? "";
    const { counts = [] } = standing.rows.get(row) ?? {};
    const extent = libraryExtentOf(counts);
    expect(a.read.get(row)).toEqual(extent);
    const less = new Map(standing.rows);
    less.set(row, { ...less.get(row)!, counts: counts.slice(0, 2) });
    const next = libraryProgress(a.read, { ...standing, rows: less });
    // Should those between be lost as well, nothing but this leads to the first two.
    expect(next.get(row)).toEqual({ ...extent, below: [libraryExtentOf(counts.slice(0, 2))] });
    expect(libraryProgress(next, standing).get(row)).toEqual(extent);
  });

  it("says itself which files were there in a row that has stopped", () => {
    const home = three();
    const [a, b] = home.computers as [Computer, Computer];
    b.write("one");
    a.sync();
    const row = b.row ?? "";
    const { list } = b;
    home.startOver("a");
    b.list = list;
    b.makeCode("code");
    const { file } = [...(home.service.rows.get(row)?.values() ?? [])].at(-1) ?? {};
    b.write("two");
    a.fetch();
    if (file === undefined) throw new Error("The code was made in a file.");
    // It had come to the change after the code. That file is not to be had any more.
    const { digest, number } = file;
    const last = { number: number + 1, digest: "gone", keys: { number, digest } };
    const held = a.held();
    const rows = held.rows.map((each) => {
      const files = new Map(each.files);
      if (each.row === row) files.delete(number + 1);
      return { ...each, files };
    });
    const standing = libraryStanding({ ...held, rows, read: new Map([[row, last]]) });
    const has = standing.rows.get(row)?.counts.map((each) => each.number);
    expect(has).toEqual(Array.from({ length: number }, (_, at) => at + 1));
  });
});

describe("a key that went further than its maker knows", () => {
  it("is not used again once somebody whom a third computer gave it to is off", () => {
    const home = three();
    const [a, b] = home.computers as [Computer, Computer];
    const d = home.accept("d", "b");
    d.beginRow();
    home.sync("b", "d");
    expect(a.write("before it heard of d")).toBeDefined();
    d.fetch();
    d.stand();
    const lockOf = (computer: Computer) =>
      [...(home.service.rows.get(computer.row ?? "")?.values() ?? [])].at(-1)?.locked ?? "";
    // b gave it a's key, and a gave it nothing.
    expect(d.keys.has(lockOf(a))).toBe(true);
    b.takeOff(d.own);
    expect(a.write("before it heard that d is off")).toBeDefined();
    a.fetch();
    expect(a.waitsFor()).toBe("key-file");
    a.sync();
    expect(a.write("after")).toBeDefined();
    expect(d.couldOpenWith("with its codes").has(lockOf(a))).toBe(false);
  });

  it("is not used again once a code that another sealed it to is gone", () => {
    const home = three();
    const [a, b] = home.computers as [Computer, Computer];
    b.makeCode("first");
    b.makeCode("second");
    const key = [...a.keys].find((each) => each.startsWith("a-lock")) ?? "";
    expect(home.service.sealedTo("first-receives").has(key)).toBe(true);
    // a hears of both at once, and never sealed anything to the first.
    a.sync();
    expect(a.write("after")).toBeDefined();
    const locked = [...(home.service.rows.get(a.row ?? "")?.values() ?? [])].at(-1)?.locked;
    expect(home.service.sealedTo("first-receives").has(locked ?? "")).toBe(false);
  });
});

describe("a recovery code", () => {
  it("is sealed to by everybody, and by nobody once another was made in its place", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    a.makeCode("first");
    home.settle();
    expect(b.stand().codes.map(({ signs }) => signs)).toEqual(["first"]);
    const opens = (code: string, key: string | undefined) =>
      home.service.sealedTo(`${code}-receives`).has(key ?? "");
    const lockOf = (computer: Computer) =>
      [...(home.service.rows.get(computer.row ?? "")?.values() ?? [])].at(-1)?.locked;
    c.write("under the first");
    expect(opens("first", lockOf(c))).toBe(true);
    b.makeCode("second");
    home.settle();
    for (const each of [a, b, c]) {
      expect(each.stand().codes.map(({ signs }) => signs)).toEqual(["second"]);
      expect(each.write("under the second")).toBeDefined();
      expect(opens("first", lockOf(each))).toBe(false);
      expect(opens("second", lockOf(each))).toBe(true);
    }
  });

  it("goes with a computer that had it at hand, and once it signs a second time", () => {
    for (const how of ["taken-off", "used"] as const) {
      const home = three();
      const [a, b, c] = home.computers as [Computer, Computer, Computer];
      c.makeCode("code");
      home.settle();
      if (how === "used") {
        // On a list of somebody's own, by one that nobody here knows.
        const theirs = new SignedList();
        const own = theirs.start("thief");
        home.service.startList(theirs);
        const thief = new Computer(home.service, "thief", theirs, own);
        thief.beginRow();
        thief.writeKeyFile({ code: "code" });
      } else {
        a.setEnd(c.own);
        a.takeOff(c.own);
      }
      home.settle(how === "used" ? [a, b, c] : [a, b]);
      for (const each of [a, b]) {
        expect(each.stand().codes).toEqual([]);
        expect(each.stand().codesGone.get("code")).toBe(how);
        expect(each.write("after")).toBeDefined();
      }
      const opened = [...home.service.rows.get(b.row ?? "")!.values()].at(-1)?.locked ?? "";
      expect(home.service.sealedTo("code-receives").has(opened)).toBe(false);
    }
  });
});

describe("when the list is started over", () => {
  it("brings the library along for everybody that is accepted there again", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    c.write("on the first list");
    home.settle();
    b.setEnd(c.own);
    b.takeOff(c.own);
    home.settle([a, b]);
    const before = texts(a, c.row);
    const list = new SignedList();
    const own = list.start("b");
    home.service.startList(list);
    b.moveTo(list, own);
    const again = list.accept("a", "b");
    b.knows.add(again);
    a.knows.add(own);
    a.moveTo(list, again);
    home.settle([a, b]);
    expect(texts(a, c.row)).toBe(before);
    expect(a.stand().rows.get(c.row ?? "")?.reach.kind).toBe("end");
    expect(libraryOf(a)).toEqual(libraryOf(b));
    // Somebody new gets all of it too.
    const newest = list.accept("d", "a");
    a.fetch();
    a.knows.add(newest);
    const d = new Computer(home.service, "d", list, newest);
    d.knows.add(again);
    d.beginRow();
    home.settle([a, b, d]);
    expect(libraryOf(d)).toEqual(libraryOf(b));
    expect(d.stand().rows.get(c.row ?? "")?.counts.length).toBe(before);
  });
});

describe("every order of steps", () => {
  /** Orders that no rule here was right for at first, among very many more. */
  const HARD = [
    1216, 2323, 4971, 12072, 12809, 100082, 801274, 801861, 802153, 802495, 802851, 814172, 814960,
    815335, 831092, 1118175, 1501799, 1504337, 1702007, 2000891, 2002054, 2002257, 2002290, 2002761,
    2031480, 3040176, 3050271,
  ];

  it.each([
    ["honest", "alone"],
    ["lies", "alone"],
    ["honest", "with a thief"],
    ["lies", "with a thief"],
  ] as const)(
    "all end on one library, nobody waits and no key goes astray: the service %s, the person %s",
    (service, who) => {
      for (let seed = 1; seed <= 25; seed += 1) expect(troubleIn(seed, service, who)).toEqual([]);
      for (const seed of HARD) expect(troubleIn(seed, service, who)).toEqual([]);
    },
  );
});
