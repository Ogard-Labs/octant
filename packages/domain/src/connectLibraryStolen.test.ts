import { CONNECT_LIBRARY_MOST } from "@octant/contracts/connect-library";
import type { ConnectLibraryKeyFile } from "@octant/contracts/connect-library";
import { describe, expect, it } from "vitest";
import { type Computer, digestOf } from "./connectLibrary.test-support";
import { type Home, three } from "./connectLibraryLife.test-support";
import type { LibraryFile, LibraryRow } from "./connectLibraryRows";
import { libraryStanding } from "./connectLibraryStanding";
import { libraryEndsOf, libraryMustWaitFor, planLibraryKeyFile } from "./connectLibraryWriting";

// Somebody has c, and it is still on the list, so whatever it signs is genuine.

const countsOf = (computer: Computer, row: string | undefined) =>
  computer
    .stand()
    .rows.get(row ?? "")
    ?.counts.map(({ digest }) => digest) ?? [];
const numbersOf = (computer: Computer, row: string | undefined) =>
  computer
    .stand()
    .rows.get(row ?? "")
    ?.counts.map(({ number }) => number) ?? [];
const lastOf = (home: Home, computer: Computer) =>
  Math.max(...(home.service.rows.get(computer.row ?? "")?.keys() ?? []));
const junk = (count: number, what = "junk") =>
  Array.from({ length: count }, (_, at) => digestOf([what, at]));
const pointAt = (row: string | undefined, number: number) =>
  ({ row: row ?? "", number, digest: digestOf(["no", number]) }) as never;
type Lie = (keys: ConnectLibraryKeyFile) => ConnectLibraryKeyFile;
const says = (computer: Computer, keys: Lie) => computer.writeKeyFile({ lies: { keys } });
const stops = (
  row: string | undefined,
  kind: "end" | "reading",
  number: number,
): ConnectLibraryKeyFile["stopped"][number] => {
  const keys = { number: Math.min(1, number), digest: digestOf("no keys") };
  return { ...(pointAt(row, number) as object), kind, keys } as never;
};

/** The one that somebody has, and the two that the person has. */
function stolen(): { home: Home; a: Computer; b: Computer; c: Computer } {
  const home = three();
  const [a, b, c] = home.computers as [Computer, Computer, Computer];
  for (const text of ["one", "two", "three"]) a.write(text);
  home.settle();
  return { home, a, b, c };
}

/** On the list that a starts over, where both of the others are let in again. */
function startedOver() {
  const all = stolen();
  const { a, home } = all;
  const row = a.row;
  home.startOver("a");
  home.acceptAgain("b", "a");
  home.acceptAgain("c", "a");
  home.settle();
  return { ...all, row };
}

describe("a stolen computer that is still in", () => {
  it("takes nothing from a row with false words about it", () => {
    const { a, b, c, home } = stolen();
    const before = countsOf(b, a.row);
    c.lockLies({
      kind: "change",
      seen: [pointAt(a.row, 2), pointAt(a.row, 3), pointAt(a.row, 9_000_000_000_000)],
    });
    const note = { artifact: {}, files: [{ ...(pointAt(a.row, 4) as object), previous: "" }] };
    c.lockLies({ kind: "note", seen: [], note: note as never });
    says(c, (keys) => ({ ...keys, stopped: [stops(a.row, "end", 1)] }));
    home.settle([a, b]);
    for (const each of [a, b]) {
      expect(countsOf(each, a.row)).toEqual(before);
      expect(each.stand().rows.get(a.row ?? "")).toMatchObject({
        reach: { kind: "whole" },
        copied: false,
      });
      expect(each.waitsFor()).toBeUndefined();
    }
    b.setEnd(c.own);
    b.takeOff(c.own);
    home.settle([a, b]);
    expect([...a.library()]).toEqual([...b.library()]);
  });

  it("takes nothing from a row of an earlier list either, and neither ends nor lengthens it", () => {
    const { a, b, c, home, row } = startedOver();
    const before = countsOf(b, row);
    expect(before.length).toBeGreaterThan(3);
    for (const [kind, number] of [
      ["reading", 2],
      ["reading", 9_000_000_000_000],
      ["end", 0],
      ["end", 2],
    ] as const) {
      says(c, (keys) => ({ ...keys, stopped: [stops(row, kind, number)] }));
      home.settle([a, b]);
      for (const each of [a, b]) expect(countsOf(each, row)).toEqual(before);
    }
    // Somebody who is in says that there is more, so it is missed until that one is off.
    const missing = () => a.stand().rows.get(row ?? "")?.missing;
    expect(missing()).toHaveLength(1);
    a.setEnd(c.own);
    a.takeOff(c.own);
    home.settle([a, b]);
    expect(missing()).toEqual([]);
  });

  it("does not move an end that another set", () => {
    const { a, b, c, home } = stolen();
    const d = home.accept("d", "a");
    d.beginRow();
    d.write("before the end");
    home.settle();
    b.setEnd(d.own);
    b.takeOff(d.own);
    home.settle([a, b, c]);
    const before = countsOf(a, d.row);
    for (const number of [0, 1, 900]) {
      says(c, (keys) => ({ ...keys, stopped: [stops(d.row, "end", number)] }));
      home.settle([a, b]);
      for (const each of [a, b]) expect(countsOf(each, d.row)).toEqual(before);
    }
    // Nor does it once everybody goes on on another list.
    home.startOver("a");
    home.acceptAgain("c", "a");
    says(c, (keys) => ({ ...keys, stopped: [stops(d.row, "end", 0)] }));
    home.settle([a]);
    expect(countsOf(a, d.row)).toEqual(before);
  });

  it("does not keep others from going on with a list that nobody else has seen", () => {
    const { a, b, c, home } = stolen();
    says(c, (keys) => ({ ...keys, list: { ...keys.list, entries: 1_000, last: digestOf("no") } }));
    a.sync();
    expect(a.waitsFor()).toBe("list");
    // The person may let it go on, as far as was said until then.
    const standing = a.stand();
    const waits = (entries: number) =>
      libraryMustWaitFor({ standing, plan: undefined, goesOn: new Map([[c.row ?? "", entries]]) });
    expect(waits(1_000)).toBeUndefined();
    expect(waits(999)).toBe("list");
    a.setEnd(c.own);
    a.takeOff(c.own);
    home.settle([a, b]);
    for (const each of [a, b]) expect(each.write("goes on")).toBeDefined();
  });

  it("makes nobody know or keep what is on no list and in no row", () => {
    const { a, b, c, home } = stolen();
    const [known, keys] = [a.knows.size, a.keys.size];
    c.writeKeyFile({
      lies: {
        ring: junk(CONNECT_LIBRARY_MOST.lockKeys - 100, "key"),
        keys: (each) => ({
          ...each,
          knows: [...each.knows, ...junk(CONNECT_LIBRARY_MOST.knows - 100)],
        }),
      },
    });
    home.settle([a, b]);
    expect(a.knows.size).toBe(known);
    expect(a.keys.size).toBe(keys);
    expect(a.write("goes on")).toBeDefined();
  });

  it("cannot have what a key file or a note says forgotten by saying that it was deleted", () => {
    const { a, b, c, home } = stolen();
    const { counts = [] } = b.stand().rows.get(a.row ?? "") ?? {};
    const change = counts.find(({ holds }) => holds.kind === "change") as LibraryFile;
    a.deleteForGood([{ row: a.row ?? "", file: change }]);
    home.settle();
    const row = home.service.rows.get(a.row ?? "");
    const kept = [...(row?.values() ?? [])].filter(({ file }) => file.holds.kind !== "change");
    expect(kept.map(({ file }) => file.holds.kind)).toContain("note");
    const files = kept.map(({ file: { digest, number } }) => ({
      row: a.row,
      number,
      digest,
      previous: digestOf("no"),
    }));
    c.lockLies({ kind: "note", seen: [], note: { artifact: {}, files } as never });
    for (const { file } of kept) row?.delete(file.number);
    b.sync();
    expect(kept.every(({ file }) => row?.has(file.number))).toBe(true);
    expect(row?.has(change.number)).toBe(false);
  });

  it("is ended in every row it began, also one that it gives nobody the key to", () => {
    const { a, b, c, home } = stolen();
    c.write("before");
    a.sync();
    const first = c.row;
    c.beginRow(undefined, { keys: (keys) => ({ ...keys, receivers: [] }) });
    c.lockLies({ kind: "change", seen: [] });
    a.sync();
    expect(a.stand().rows.get(c.row ?? "")?.counts).toHaveLength(1);
    expect(a.setEnd(c.own)).toBe(true);
    a.takeOff(c.own);
    home.settle([a, b]);
    for (const row of [first, c.row]) {
      expect(b.stand().rows.get(row ?? "")?.reach.kind).toBe("end");
      expect(countsOf(b, row)).toEqual(countsOf(a, row));
    }
    expect(countsOf(b, first).length).toBeGreaterThan(1);
    expect(countsOf(b, c.row).length).toBeLessThan(lastOf(home, c));
  });

  it("makes no recovery code stand that did not sign, and none that another took the place of", () => {
    const { a, b, c, home } = stolen();
    const codes = [
      {
        signs: "not at hand",
        receives: "not-receives",
        sealedBy: "",
        sealed: "",
        made: { row: c.row, number: lastOf(home, c) + 1 },
      },
    ];
    says(c, (keys) => ({ ...keys, codes }) as never);
    home.settle([a, b]);
    expect(a.stand().codes).toEqual([]);
    c.makeCode("first");
    c.writeKeyFile({
      newCode: "second",
      lies: { keys: (keys) => ({ ...keys, codesGone: [] }) },
    });
    home.settle([a, b]);
    expect(a.stand().codes.map(({ signs }) => signs)).toEqual(["second"]);
    expect(a.stand().codesGone.get("first")).toBe("replaced");
  });

  it("keeps no recovery code by signing itself out", () => {
    const { a, b, c, home } = stolen();
    c.makeCode("code");
    home.settle();
    expect(a.stand().codes.map(({ signs }) => signs)).toEqual(["code"]);
    c.writeKeyFile({ leaving: true });
    c.takeOff(c.own);
    home.settle([a, b]);
    for (const each of [a, b]) {
      expect(each.stand().codes).toEqual([]);
      expect(each.stand().codesGone.get("code")).toBe("taken-off");
    }
  });

  it("crowds nothing of the others' out of what they hand on", () => {
    const { a, b, c, home } = stolen();
    a.makeCode("ours");
    home.settle([a, b]);
    for (let more = 0; more < CONNECT_LIBRARY_MOST.codes + 3; more += 1) {
      c.beginRow();
      const code = `theirs-${String(more)}`;
      // It says of no code that it is gone.
      c.writeKeyFile({
        newCode: code,
        lies: { keys: (keys) => ({ ...keys, codesGone: [], stopped: [] }) },
      });
      a.sync();
    }
    const standing = a.stand();
    expect(standing.codes.length).toBeGreaterThan(CONNECT_LIBRARY_MOST.codes);
    const plan = (more: Partial<typeof standing> = {}) =>
      planLibraryKeyFile({
        held: a.held(),
        standing: { ...standing, ...more },
        lockKeys: new Set([...junk(9_000), ...a.keys]),
      });
    // Only what some row is locked with.
    expect(new Set(plan()?.ring)).toEqual(new Set(a.keys));
    expect(plan()?.codes).toHaveLength(CONNECT_LIBRARY_MOST.codes);
    expect(plan()?.codes.map(({ signs }) => signs)).toContain("ours");

    const gone = new Map([...junk(2_000), "ours"].map((signs) => [signs, "used" as const]));
    const said = plan({ codesGone: gone })?.codesGone ?? [];
    expect(said.length).toBeLessThanOrEqual(CONNECT_LIBRARY_MOST.codesGone);
    expect(said).toContainEqual({ signs: "ours", why: "used" });

    const knows = plan({ knows: new Set([...junk(5_000), ...standing.knows]) })?.knows;
    expect(knows).toHaveLength(CONNECT_LIBRARY_MOST.knows);
    expect(knows).toEqual(expect.arrayContaining([a.own, b.own]));

    const rows = new Map(standing.rows);
    const reach = { number: 1, digest: digestOf(1), keys: { number: 1, digest: digestOf(1) } };
    for (const row of [...junk(3_000), b.row ?? ""]) {
      const reading = { kind: "reading" as const, to: reach };
      rows.set(row, { reach: reading, counts: [], missing: [], copied: false, ahead: 0 });
    }
    // It read nothing of this one, and that says nothing.
    const none = { number: 0, digest: "", keys: { number: 0, digest: "" } };
    const nothing = { reach: { kind: "reading" as const, to: none }, counts: [], missing: [] };
    rows.set(a.row ?? "", { ...nothing, copied: false, ahead: 0 });
    const stopped = plan({ rows })?.stopped.map(({ row }) => row);
    expect(stopped).not.toContain(a.row);
    expect(stopped).toHaveLength(CONNECT_LIBRARY_MOST.rows);
    expect(stopped).toContain(b.row);
  });
});

/** A file that whoever has the row's writing key made for the place of another. */
function putAnother(
  home: Home,
  { row }: Computer,
  number: number,
  previous?: string,
): string | undefined {
  const files = home.service.rows.get(row ?? "");
  const stored = files?.get(number) ?? [...(files?.values() ?? [])].at(-1);
  if (stored === undefined) return undefined;
  const digest = digestOf(["another", number]);
  const holds = { kind: "change" as const, seen: [] };
  const file = { ...stored.file, number, digest, holds };
  files?.set(number, { ...stored, file: previous === undefined ? file : { ...file, previous } });
  return digest;
}

describe("a computer whose data somebody copied", () => {
  it("is found out by two files for one place, and nothing after them is taken", () => {
    const { a, b, home } = stolen();
    const number = lastOf(home, a);
    const before = countsOf(b, a.row);
    putAnother(home, a, number + 1, digestOf("another one before it"));
    b.sync();
    expect(b.stand().rows.get(a.row ?? "")).toMatchObject({ copied: true, missing: [] });
    expect(countsOf(b, a.row)).toEqual(before);
  });

  it("takes nothing from one that had read what comes after", () => {
    const { a, b, home } = stolen();
    a.write("four");
    a.write("five");
    const number = lastOf(home, a);
    b.sync({ files: ({ file, row }) => row === a.row && file.number === number - 1 });
    const read = countsOf(b, a.row);
    expect(read).toHaveLength(number - 1);
    // Now the service has another in the place of the one that it kept back.
    putAnother(home, a, number - 1);
    b.sync();
    expect(countsOf(b, a.row)).toEqual(read);
    expect(b.stand().rows.get(a.row ?? "")?.copied).toBe(false);
  });

  it("goes on in the row that it began last, and no older one gets longer", () => {
    const { a, b, c, home } = stolen();
    const { row } = c;
    c.write("before");
    home.settle();
    c.beginRow();
    home.settle();
    const before = countsOf(b, row);
    c.row = row;
    c.lockLies({ kind: "change", seen: [] });
    home.settle([a, b]);
    expect(countsOf(b, row)).toEqual(before);
    expect(b.stand().rows.get(row ?? "")?.reach.kind).toBe("reading");
  });
});

describe("what a stolen computer says was deleted", () => {
  /** The file at a place of a row, as a note names it. */
  const named = (home: Home, row: string | undefined, number: number, previous?: string) => {
    const file = home.service.rows.get(row ?? "")?.get(number)?.file;
    if (file === undefined) throw new Error("Nothing is there.");
    return { row, number, digest: file.digest, previous: previous ?? file.previous };
  };
  const note = (files: ReadonlyArray<object>) =>
    ({ kind: "note", seen: [], note: { artifact: {}, files } }) as never;

  it("is never a key file, so one that is lost is missed", () => {
    const { a, b, c, home } = stolen();
    c.write("before");
    b.writeKeyFile({ ends: [] });
    home.accept("d", "a").beginRow();
    home.settle();
    // One row that goes on, and one that has stopped.
    for (const row of [b.row, c.row]) {
      const files = [...(home.service.rows.get(row ?? "")?.values() ?? [])];
      const keyFiles = files.filter(({ file }) => file.holds.kind === "keys");
      const { number } = (keyFiles.at(-2) ?? { file: { number: 0 } }).file;
      expect(number).toBeGreaterThan(1);
      c.lockLies(note([named(home, row, number, digestOf("no"))]));
      home.settle([a, b]);
      // One that comes now is given every key, and that file is not there any more.
      const e = home.accept(`e${String(number)}${row ?? ""}`, "a");
      home.service.rows.get(row ?? "")?.delete(number);
      e.beginRow();
      a.fetch();
      a.writeKeyFile();
      e.fetch();
      expect(
        e
          .stand()
          .rows.get(c.row ?? "")
          ?.counts.at(-1)?.holds.kind,
      ).toBe("note");
      const isMissed = () =>
        e
          .stand()
          .rows.get(row ?? "")
          ?.missing.some(({ from, to }) => from <= number && number <= to);
      expect(isMissed()).toBe(true);
      if (row !== c.row) continue;
      a.setEnd(c.own);
      a.takeOff(c.own);
      a.sync();
      home.service.rows.get(row ?? "")?.delete(number);
      e.fetch();
      expect(e.stand().rows.get(row ?? "")?.reach.kind).toBe("end");
      expect(isMissed()).toBe(true);
    }
  });

  it("does not take away what came before it, where others had read that", () => {
    const { a, b, c, home, row } = startedOver();
    const files = [...(home.service.rows.get(row ?? "")?.values() ?? [])];
    const last = files.findLast(({ file }) => file.holds.kind === "change")?.file.number ?? 0;
    expect(last).toBeGreaterThan(3);
    const number = last - 1;
    b.lockLies({ kind: "change", seen: [named(home, row, number - 1)] as never });
    home.settle();
    // It deletes the one that comes next, with false words of what was before that.
    c.lockLies(note([named(home, row, number, digestOf("no"))]));
    home.service.drop(row ?? "", named(home, row, number));
    const d = home.accept("d", "a");
    d.beginRow();
    home.settle([a, b, d]);
    const all = files.map(({ file }) => file.number);
    expect(numbersOf(d, row)).toEqual(all.filter((each) => each !== number));
  });

  it("is waited for by nobody, and neither is what it says of its own row", () => {
    const { a, b, c, home } = stolen();
    const files = [{ ...(pointAt(a.row, 999) as object), previous: digestOf("no") }];
    c.lockLies(note(files));
    c.lockLies({ kind: "change", seen: [pointAt(c.row, 999)] });
    home.settle([a, b]);
    for (const row of [a.row, c.row]) {
      expect(b.stand().rows.get(row ?? "")?.missing).toEqual([]);
    }
  });

  it("does not bring another file in, where the end of the row says which it was", () => {
    const { a, b, c, home } = stolen();
    for (const text of ["one", "two", "three"]) c.write(text);
    home.settle();
    const number = lastOf(home, c) - 1;
    const { file } = home.service.rows.get(c.row ?? "")?.get(number) ?? {};
    // b was shown another file before that one, and says so.
    b.lockLies({
      kind: "change",
      seen: [{ row: c.row ?? "", number: number - 1, digest: digestOf(["another", number - 1]) }],
    } as never);
    a.setEnd(c.own);
    a.takeOff(c.own);
    a.sync();
    a.deleteForGood([{ row: c.row ?? "", file: file as LibraryFile }]);
    expect(home.service.rows.get(c.row ?? "")?.has(number)).toBe(false);
    const another = putAnother(home, c, number - 1);
    const d = home.accept("d", "a");
    d.beginRow();
    a.sync();
    d.sync();
    const { missing, reach } = d.stand().rows.get(c.row ?? "") ?? {};
    expect(reach?.kind).toBe("end");
    expect(missing).toEqual([{ from: number - 1, to: number - 1 }]);
    expect(countsOf(d, c.row)).not.toContain(another);
  });
});

describe("what somebody signs with the key of a row that has stopped", () => {
  it("names no key file after itself, so it takes nothing from the one that read it", () => {
    const { a, c, home } = stolen();
    const { list, row } = c;
    c.write("read by a");
    a.sync();
    const read = countsOf(a, row);
    home.startOver("a");
    c.list = list;
    for (const text of ["one more", "and one more"]) c.write(text);
    a.fetch();
    const held = a.held();
    const theirs = held.rows.find((each) => each.row === row) as LibraryRow;
    const [first, ...files] = [...theirs.files.values()];
    const [other, last] = files.slice(-2);
    if (first?.holds.kind !== "keys" || other === undefined || last === undefined) {
      throw new Error("A row begins with a key file.");
    }
    // In the place of the last but one, and all that a was shown.
    const digest = digestOf("another");
    const previousKeys = { number: last.number, digest: last.digest };
    const keys = { ...first.holds.keys, previousKeys };
    const another: LibraryFile = { ...other, digest, holds: { kind: "keys", keys } };
    const rows = held.rows.map((each) =>
      each === theirs ? { ...each, files: new Map(each.files).set(another.number, another) } : each,
    );
    const point = { number: another.number, digest };
    const standing = libraryStanding({
      ...held,
      rows,
      read: new Map([[row ?? "", { ...point, keys: point }]]),
    });
    const has = standing.rows.get(row ?? "")?.counts.map((each) => each.digest);
    expect(has).toEqual([...read, digest]);
  });
});

describe("what a stolen computer says of an end", () => {
  it("does not change where it ended one that it took off before", () => {
    const { a, b, c, home } = stolen();
    b.write("read by all");
    home.settle();
    const before = countsOf(a, b.row);
    // Whoever took b off could set no end then.
    c.takeOff(b.own);
    c.sync();
    a.sync();
    says(c, (keys) => ({
      ...keys,
      stopped: [{ ...stops(b.row, "end", 1), digest: before[0] ?? "" }],
    }));
    a.sync();
    expect(countsOf(a, b.row)).toEqual(before);
  });

  it("does not make its row longer than others had read it, once it went", () => {
    for (const isOnAnother of [false, true]) {
      const { a, b, c, home } = stolen();
      c.write("read by all");
      home.settle();
      const { list, row } = c;
      const before = countsOf(a, row);
      c.takeOff(c.own);
      if (isOnAnother) {
        home.settle([a, b]);
        home.startOver("a");
        a.sync();
        // It says that this was while it was still in.
        c.list = list;
      }
      c.lockLies({ kind: "change", seen: [] });
      c.writeKeyFile({ leaving: true });
      a.sync();
      expect(countsOf(a, row)).toEqual(before);
    }
  });
});

describe("a row that is as long as somebody likes", () => {
  it("is read, ended and found to have gaps in a moment", () => {
    const { a, c } = stolen();
    const held = a.held();
    const theirs = held.rows.find(({ row }) => row === c.row) as LibraryRow;
    const [last] = [...theirs.files.values()].slice(-1) as [LibraryFile];
    const files = new Map(theirs.files);
    const shut = new Map<number, "no-key" | "broken">();
    let previous = last.digest;
    for (let number = last.number + 1; number < 150_000; number += 1) {
      const digest = String(number);
      const file: LibraryFile = {
        number,
        digest,
        previous,
        list: last.list,
        holds: { kind: "change", seen: [] },
      };
      if (number % 2 === 0) shut.set(number, "no-key");
      else files.set(number, file);
      previous = digest;
    }
    const long = held.rows.map((row) => (row === theirs ? { ...row, files, shut } : row));
    const now = { ...held, rows: long };
    const standing = libraryStanding(now);
    expect(standing.rows.get(theirs.row)?.counts.length).toBe(files.size);
    const acceptance = held.list.computers.get(c.own);
    if (acceptance === undefined) throw new Error("c is on the list.");
    const found = libraryEndsOf({ held: now, standing, lockKeys: a.keys, acceptance });
    expect(found?.leftOut).toBe(shut.size);
    expect(found?.ends.map(({ number }) => number)).toEqual([last.number + 1]);
  });
});
