import { describe, expect, it } from "vitest";
import {
  Computer,
  digestOf,
  SignedList,
  type StoredFile,
  type Withheld,
} from "./connectLibrary.test-support";
import { Home, troubleIn } from "./connectLibraryLife.test-support";
import type { LibraryFile } from "./connectLibraryStanding";

const libraryOf = (computer: Computer) => [...computer.library()];
const texts = (computer: Computer, row: string | undefined) =>
  computer.stand().rows.get(row ?? "")?.counts.length ?? 0;

/** Three computers that know each other and have the library: b and c came in on a. */
function three(): Home {
  const home = new Home();
  home.accept("b", "a");
  home.accept("c", "a");
  for (const each of home.computers) each.beginRow();
  home.settle();
  return home;
}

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
      expect(each.stand().rows.get(c.row ?? "")?.reach.kind).toBe("end");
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

describe("a stolen computer that is still in", () => {
  it("takes nothing from an honest row with false words about it", () => {
    const home = three();
    const [a, b, c] = home.computers as [Computer, Computer, Computer];
    for (const text of ["one", "two", "three"]) expect(a.write(text)).toBeDefined();
    home.settle();
    const row = c.row ?? "";
    const last = Math.max(...(home.service.rows.get(row)?.keys() ?? []));
    const lie = (number: number) => ({
      row: a.row ?? "",
      number,
      digest: digestOf(["no", number]),
    });
    const [genuine] = [...(home.service.rows.get(row)?.values() ?? [])].slice(-1);
    const holds = { kind: "change" as const, seen: [lie(2), lie(3), lie(9_000_000_000_000)] };
    const file = { ...(genuine?.file as LibraryFile), number: last + 1, holds };
    home.service.put({
      row,
      locked: c.stand() && [...c.keys].find((key) => key.startsWith("c-lock"))!,
      file: { ...file, previous: genuine?.file.digest ?? "", digest: digestOf(["lies"]) },
    });
    home.settle([a, b]);
    expect(texts(b, a.row)).toBe(texts(a, a.row));
    b.setEnd(c.own);
    b.takeOff(c.own);
    home.settle([a, b]);
    expect(libraryOf(a)).toEqual(libraryOf(b));
    expect(b.stand().rows.get(a.row ?? "")?.copied).toBe(false);
    expect(b.waitsFor()).toBeUndefined();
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
  it.each(["honest", "lies"] as const)(
    "all end on one library, nobody waits and no key goes astray, with a service that is %s",
    (service) => {
      for (let seed = 1; seed <= 25; seed += 1) expect(troubleIn(seed, service)).toEqual([]);
    },
  );
});
