import { CONNECT_LIBRARY_MOST } from "@octant/contracts/connect-library";
import type { ConnectLibraryKeyFile } from "@octant/contracts/connect-library";
import { describe, expect, it } from "vitest";
import { type Computer, digestOf } from "./connectLibrary.test-support";
import { type Home, three } from "./connectLibraryLife.test-support";
import type { LibraryFile, LibraryGone, LibraryRow } from "./connectLibraryRows";
import { libraryProgress, libraryStanding } from "./connectLibraryStanding";
import {
  libraryEndsOf,
  libraryMustWaitFor,
  librarySeenOf,
  planLibraryKeyFile,
} from "./connectLibraryWriting";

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
/** A file that never was, as a note names it. */
const never = (row: string | undefined, number: number) => ({
  row: row ?? "",
  number,
  digest: digestOf(["no", number]),
  previous: digestOf(["no", number - 1]),
});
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
    c.lockLies({ kind: "note", seen: [], gone: [never(a.row, 4)] });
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
    const gone = kept.map(({ file: { digest, number, previous } }) => ({
      row: a.row ?? "",
      number,
      digest,
      previous,
    }));
    c.lockLies({ kind: "note", seen: [], gone });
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

  it("crowds no recovery code out by letting others in", () => {
    const { a, b, home } = stolen();
    b.makeCode("ours");
    home.settle();
    for (let more = 0; more < CONNECT_LIBRARY_MOST.codes + 3; more += 1) {
      const theirs = home.accept(`0-${String(more)}`, "c");
      home.sync("c");
      theirs.beginRow();
      theirs.writeKeyFile({
        newCode: `theirs-${String(more)}`,
        lies: { keys: (keys) => ({ ...keys, codesGone: [] }) },
      });
    }
    home.sync("a");
    expect(a.stand().codes.length).toBeGreaterThan(CONNECT_LIBRARY_MOST.codes);
    const again = planLibraryKeyFile({ held: a.held(), standing: a.stand(), lockKeys: a.keys });
    expect(again?.codes).toHaveLength(CONNECT_LIBRARY_MOST.codes);
    expect(again?.codes.map(({ signs }) => signs)).toContain("ours");
  });

  it("crowds out none either of one that began a second row, and had others before", () => {
    const { a, b, home } = stolen();
    for (const code of ["first", "second"]) b.makeCode(code);
    home.settle();
    b.beginRow();
    for (const code of ["third", "ours"]) b.makeCode(code);
    home.settle();
    expect(a.stand().codes.map(({ signs }) => signs)).toEqual(["ours"]);
    for (let more = 0; more < CONNECT_LIBRARY_MOST.codes + 3; more += 1) {
      const theirs = home.accept(`0-${String(more)}`, "c");
      home.sync("c");
      theirs.beginRow();
      theirs.writeKeyFile({
        newCode: `theirs-${String(more)}`,
        lies: { keys: (keys) => ({ ...keys, codesGone: [] }) },
      });
    }
    home.sync("a");
    const plan = planLibraryKeyFile({ held: a.held(), standing: a.stand(), lockKeys: a.keys });
    expect(a.stand().codes.length).toBeGreaterThan(CONNECT_LIBRARY_MOST.codes);
    expect(plan?.codes.map(({ signs }) => signs)).toContain("ours");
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
    const none = new Set<number>();
    const bare = { counts: [], breaks: none, beforeDeleted: none, missing: [], ahead: 0 };
    for (const row of [...junk(3_000), b.row ?? ""]) {
      const reading = { kind: "reading" as const, to: reach };
      rows.set(row, { ...bare, copied: false, reach: reading });
    }
    // It read nothing of this one, and that says nothing.
    const nothing = { number: 0, digest: "", keys: { number: 0, digest: "" } };
    rows.set(a.row ?? "", { ...bare, copied: false, reach: { kind: "reading", to: nothing } });
    const stopped = plan({ rows })?.stopped.map(({ row }) => row);
    expect(stopped).not.toContain(a.row);
    expect(stopped).toHaveLength(CONNECT_LIBRARY_MOST.rows);
    expect(stopped).toContain(b.row);

    const counts = standing.rows.get(b.row ?? "")?.counts ?? [];
    for (const [row, each] of rows) rows.set(row, { ...each, counts });
    const seen = librarySeenOf({ held: a.held(), standing: { ...standing, rows }, row: "" });
    expect(seen).toHaveLength(CONNECT_LIBRARY_MOST.rows);
    expect(seen.map(({ row }) => row)).toContain(b.row);
  });

  it("crowds nothing out by breaks in its rows, and no end is said by half", () => {
    const { a, b } = stolen();
    const standing = a.stand();
    const stretch = (number: number) => ({
      number,
      digest: digestOf(number),
      keys: { number: 1, digest: digestOf(1) },
    });
    const below = Array.from({ length: 8 }, (_, index) => stretch(9 - index));
    const reading = (row: string, statement: number, more: Partial<LibraryRow> = {}) => {
      const files = new Map();
      return { row, statement, entry: row, member: row, files, ...more };
    };
    // Each by another computer, and then the second row of one of the person's.
    const theirs = Array.from({ length: 200 }, (_, at) => reading(`theirs ${String(at)}`, 1));
    const held = a.held();
    const [ours] = held.rows.filter(({ row }) => row === b.row);
    const second = reading("ours", 2, { entry: ours?.entry ?? "", member: ours?.member ?? "" });
    const none = { breaks: new Set<number>(), beforeDeleted: new Set<number>(), missing: [] };
    const reach = { kind: "reading" as const, to: { ...stretch(10), below } };
    const plan = (more: Partial<Parameters<typeof planLibraryKeyFile>[0]>) =>
      planLibraryKeyFile({ held, standing, lockKeys: a.keys, ...more })?.stopped ?? [];
    const rows = new Map(standing.rows);
    for (const { row } of [...theirs, second]) {
      rows.set(row, { ...none, counts: [], ahead: 0, copied: false, reach });
    }
    const said = plan({
      held: { ...held, rows: [...held.rows, ...theirs, second] },
      standing: { ...standing, rows },
    });
    expect(said).toHaveLength(CONNECT_LIBRARY_MOST.rows);
    expect(said.filter(({ row }) => row === "ours").length).toBeGreaterThan(0);
    for (const { row } of theirs) {
      expect(said.find((each) => each.row === row)).toMatchObject(stretch(10));
    }

    for (const room of [9, 8]) {
      const ends = [
        { row: "ours", ...stretch(10), below },
        ...junk(CONNECT_LIBRARY_MOST.rows - room).map((row) => ({ row, ...stretch(20) })),
      ];
      const half = plan({ ends }).filter(({ row }) => row === "ours");
      expect(half).toHaveLength(room === 9 ? 9 : 0);
    }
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

describe("a stolen computer that signs that another file came before its own", () => {
  const reading = (home: Home, computer: Computer, others: ReadonlyArray<Computer>) => {
    for (const text of ["four", "five", "six"]) computer.write(text);
    home.settle(others);
    return countsOf(others[0] as Computer, computer.row);
  };
  /** One that nobody else gets to see, and then one that says something else was there. */
  const parts = (home: Home, computer: Computer, how: "a change" | "a key file") => {
    computer.lockLies({ kind: "change", seen: [] });
    const lost = lastOf(home, computer);
    home.service.rows.get(computer.row ?? "")?.delete(lost);
    const previous = digestOf(["another", lost]);
    if (how === "a change") computer.lockLies({ kind: "change", seen: [] }, undefined, previous);
    else {
      const previousKeys = { number: lost - 2, digest: digestOf("no key file") };
      says(computer, (keys) => ({ ...keys, previous, previousKeys }));
    }
    return lost;
  };

  it.each([
    ["is ended", "a change"],
    ["is ended", "a key file"],
    ["goes itself", "a change"],
    ["goes itself", "a key file"],
    ["has no end", "a change"],
    ["has no end", "a key file"],
  ] as const)("takes nothing with it that others had read, when it %s after %s", (goes, how) => {
    const { a, b, c, home } = stolen();
    const read = reading(home, c, [a, b]);
    const lost = parts(home, c, how);
    home.settle([a, b]);
    if (goes === "goes itself") {
      c.writeKeyFile({ leaving: true });
      c.takeOff(c.own);
    } else {
      if (goes === "is ended") expect(a.setEnd(c.own)).toBe(true);
      a.takeOff(c.own);
    }
    home.settle([a, b]);
    const d = home.accept("d", "b");
    d.beginRow();
    home.settle([a, b, d]);
    for (const each of [a, b, d]) {
      expect(countsOf(each, c.row)).toEqual(expect.arrayContaining(read));
      expect(numbersOf(each, c.row)).toContain(lost + 1);
      expect(each.stand().rows.get(c.row ?? "")?.missing).toEqual([{ from: lost, to: lost }]);
    }
  });

  it("loses what it wrote after very many of them, and nothing from before", () => {
    const { a, b, c, home } = stolen();
    const read = reading(home, c, [a, b]);
    for (let more = 0; more < 12; more += 1) parts(home, c, "a change");
    home.settle([a, b]);
    const all = numbersOf(a, c.row);
    const acceptance = a.list.computers.get(c.own);
    if (acceptance === undefined) throw new Error("c is on the list.");
    const given = { held: a.held(), standing: a.stand(), lockKeys: a.keys, acceptance };
    expect(libraryEndsOf(given)?.leftOut).toBe(all.length - read.length - 8);
    a.setEnd(c.own);
    a.takeOff(c.own);
    home.settle([a, b]);
    const { file } = [...(a.cache.get(a.row ?? "")?.values() ?? [])].at(-1) ?? {};
    const said = file?.holds.kind === "keys" ? file.holds.keys.stopped : [];
    expect(said.filter(({ row }) => row === c.row)).toHaveLength(9);
    for (const each of [a, b]) {
      expect(countsOf(each, c.row)).toEqual(expect.arrayContaining(read));
      expect(numbersOf(each, c.row)).toEqual(all.slice(0, read.length + 8));
    }
  });

  it("takes nothing from who had read further back past a file that it had no key to", () => {
    const { a, b, c, home } = stolen();
    const read = reading(home, c, [a, b]);
    const number = lastOf(home, c) + 1;
    c.lockLies({ kind: "change", seen: [] }, undefined, digestOf("another"));
    c.writeKeyFile({ leaving: true });
    a.sync({ files: ({ file, row }) => row === c.row && file.number === number });
    expect(numbersOf(a, c.row)).toContain(number + 1);
    home.settle([a, b]);
    // Two that do not fit are what shows that somebody has a copy of its key.
    expect(numbersOf(a, c.row)).toEqual([...numbersOf(b, c.row), number, number + 1]);
    expect(countsOf(b, c.row)).toEqual(read);
    for (const each of [a, b]) expect(each.stand().rows.get(c.row ?? "")?.copied).toBe(true);
  });
});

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
  const named = (home: Home, row: string | undefined, number: number): LibraryGone => {
    const file = home.service.rows.get(row ?? "")?.get(number)?.file;
    if (file === undefined) throw new Error("Nothing is there.");
    return { row: row ?? "", number, digest: file.digest, previous: file.previous };
  };
  const note = (gone: ReadonlyArray<LibraryGone>) => ({ kind: "note", seen: [], gone }) as const;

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
      c.lockLies(note([named(home, row, number)]));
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

  it("is not believed of another file than the one that is gone, so those who have that hand it back", () => {
    const { a, b, c, home, row } = startedOver();
    const files = [...(home.service.rows.get(row ?? "")?.values() ?? [])];
    const last = files.findLast(({ file }) => file.holds.kind === "change")?.file.number ?? 0;
    expect(last).toBeGreaterThan(3);
    const number = last - 1;
    b.lockLies({ kind: "change", seen: [named(home, row, number - 1)] as never });
    home.settle();
    // It drops the one that comes next, and says something else in its note than what was there.
    c.lockLies(note([never(row, number)]));
    home.service.rows.get(row ?? "")?.delete(number);
    const d = home.accept("d", "a");
    d.beginRow();
    // It is given the keys before anybody hands something back.
    a.fetch();
    a.writeKeyFile();
    const all = files.map(({ file }) => file.number);
    d.fetch();
    expect(numbersOf(d, row)).toEqual(all.filter((each) => each !== number));
    expect(d.stand().rows.get(row ?? "")?.missing).toEqual([{ from: number, to: number }]);
    home.settle([a, b, d]);
    expect(numbersOf(d, row)).toEqual(all);
  });

  it("does not hide that a file of a row that goes on is lost", () => {
    const { a, b, c, home } = stolen();
    const number = lastOf(home, a);
    a.write("after it");
    c.lockLies(note([never(a.row, number)]));
    home.service.rows.get(a.row ?? "")?.delete(number);
    const d = home.accept("d", "b");
    d.beginRow();
    b.fetch();
    b.writeKeyFile();
    d.fetch();
    expect(d.stand().rows.get(a.row ?? "")?.missing).toEqual([{ from: number, to: number }]);
  });

  it("does not hide that the newest is lost, or two after one another", () => {
    for (const isNewest of [true, false]) {
      const { a, b, c, home } = stolen();
      for (const text of ["four", "five", "six"]) b.write(text);
      a.sync();
      a.write("had read them");
      const last = lastOf(home, b);
      const lost = isNewest ? [last] : [last - 2, last - 1];
      for (const number of lost) home.service.rows.get(b.row ?? "")?.delete(number);
      for (const number of lost) c.lockLies(note([never(b.row, number)]));
      c.lockLies(note(lost.map((number) => never(b.row, number))));
      const d = home.accept("d", "a");
      d.beginRow();
      a.fetch();
      a.writeKeyFile();
      c.sync();
      d.fetch();
      const gap = { from: lost[0], to: lost.at(-1) };
      expect(d.stand().rows.get(b.row ?? "")?.missing).toEqual([gap]);
    }
  });

  it("does not hide it either beside one that really was deleted", () => {
    const { a, b, c, home } = stolen();
    const number = lastOf(home, a) - 1;
    const gone = named(home, a.row, number + 1);
    a.write("after them");
    c.lockLies(note([gone, never(a.row, number)]));
    for (const each of [number, number + 1]) home.service.rows.get(a.row ?? "")?.delete(each);
    const d = home.accept("d", "b");
    d.beginRow();
    b.fetch();
    b.writeKeyFile();
    d.fetch();
    expect(d.stand().rows.get(a.row ?? "")?.missing).toEqual([{ from: number, to: number }]);
  });

  it("takes away nothing before it, in a row that another ended or that ended itself", () => {
    for (const goesItself of [false, true]) {
      const { a, b, c, home } = stolen();
      const d = home.accept("d", "a");
      d.beginRow();
      for (const text of ["one", "two", "three"]) b.write(text);
      home.settle();
      const read = numbersOf(d, b.row);
      // d is away while b writes one more, which the stolen one then deletes.
      const { number = 0 } = b.write("four") ?? {};
      home.settle([a, b, c]);
      const gone = named(home, b.row, number);
      c.lockLies(note([gone]));
      home.service.drop(b.row ?? "", gone);
      if (goesItself) {
        b.writeKeyFile({ leaving: true });
        b.takeOff(b.own);
      } else {
        a.setEnd(b.own);
        a.takeOff(b.own);
      }
      home.settle([a, c, d]);
      const e = home.accept("e", "a");
      e.beginRow();
      home.settle([a, c, d, e]);
      for (const each of [d, e]) {
        expect(each.stand().rows.get(b.row ?? "")).toMatchObject({
          reach: { kind: goesItself ? "left" : "end" },
          missing: [],
        });
        expect(numbersOf(each, b.row).filter((at) => at < number)).toEqual(read);
      }
    }
  });

  it("is waited for by nobody, and neither is what it says of its own row", () => {
    const { a, b, c, home } = stolen();
    c.lockLies(note([never(a.row, 999)]));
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

describe("an end that there was no more room for", () => {
  /** Rows of c that a reads all at once, the last of them with something in it, and some of b. */
  const many = (count: number) => {
    const all = stolen();
    const { a, b, c, home } = all;
    for (let more = 0; more < 5; more += 1) {
      b.beginRow();
      a.sync();
    }
    const files = home.service.rows.get(c.row ?? "");
    const first = files?.get(1);
    if (first?.file.holds.kind !== "keys") throw new Error("A row begins with a key file.");
    const { keys } = first.file.holds;
    for (let number = 2; number <= count; number += 1) {
      const row = `a-more-${String(number)}` as typeof keys.row;
      const statement = { ...keys.statement, number, signature: row };
      const holds = { kind: "keys" as const, keys: { ...keys, row, statement } };
      home.service.put({ ...first, row, file: { ...first.file, digest: digestOf(row), holds } });
    }
    c.statement = count;
    c.beginRow(undefined, { keys: (each) => ({ ...each, stopped: [] }) });
    for (const text of ["one", "two"]) c.lockLies({ kind: "change", seen: [] }, undefined, text);
    a.sync();
    return all;
  };

  it("is the one of the row that has least in it", () => {
    const { a, b, c } = many(CONNECT_LIBRARY_MOST.rows + 2);
    const before = countsOf(a, c.row);
    a.setEnd(c.own);
    a.takeOff(c.own);
    a.sync();
    b.sync();
    const newest = [...(a.cache.get(a.row ?? "")?.values() ?? [])].at(-1)?.file.holds;
    const said = newest?.kind === "keys" ? newest.keys.stopped : [];
    expect(said).toHaveLength(CONNECT_LIBRARY_MOST.rows);
    expect(said).toContainEqual(expect.objectContaining({ row: c.row, kind: "end" }));
    expect(b.stand().rows.get(c.row ?? "")?.reach.kind).toBe("end");
    expect(countsOf(b, c.row)).toEqual(before);
  });

  it("still stands as it was said before the removal", () => {
    const { a, b, c } = stolen();
    c.write("before");
    a.sync();
    const before = countsOf(a, c.row);
    a.setEnd(c.own);
    // b reads one more, which came after the end.
    c.lockLies({ kind: "change", seen: [] });
    b.sync();
    b.write("had read it");
    a.takeOff(c.own);
    says(a, (keys) => ({ ...keys, stopped: keys.stopped.filter(({ row }) => row !== c.row) }));
    b.sync();
    expect(b.stand().rows.get(c.row ?? "")?.reach.kind).toBe("end");
    expect(countsOf(b, c.row)).toEqual(before);
  });
});

/** What one computer holds, with rows more that c signed, each of them on the list of its row. */
function holdingWith(
  { a, c }: { readonly a: Computer; readonly c: Computer },
  make: (
    first: LibraryFile,
  ) => ReadonlyArray<
    Pick<LibraryRow, "row" | "statement"> &
      Partial<LibraryRow> & { readonly made: ReadonlyArray<Made> }
  >,
) {
  const held = a.held();
  const theirs = held.rows.find(({ row }) => row === c.row) as LibraryRow;
  const [first] = theirs.files.values() as Iterable<LibraryFile>;
  if (first === undefined) throw new Error("c has a row.");
  const rows = make(first).map(({ made, row, ...of }): LibraryRow => {
    const files = made.map(({ holds, number, previous }) => ({
      number,
      digest: `${row} ${String(number)}`,
      previous: previous ?? `${row} ${String(number - 1)}`,
      list: first.list,
      holds,
    }));
    const begins = { ...first, digest: `${row} 1` };
    return {
      ...theirs,
      row,
      ...of,
      files: new Map([begins, ...files].map((file) => [file.number, file])),
    };
  });
  return { ...held, rows: [...held.rows, ...rows] };
}
const heldWith = (...given: Parameters<typeof holdingWith>) =>
  libraryStanding(holdingWith(...given)).rows;
interface Made {
  readonly number: number;
  readonly previous?: string;
  readonly holds: LibraryFile["holds"];
}
const at = (row: string, number: number, digest = `${row} ${String(number)}`) => ({
  row,
  number,
  digest,
});
const seen = (...points: ReadonlyArray<ReturnType<typeof at>>): LibraryFile["holds"] => ({
  kind: "change",
  seen: points,
});

describe("how far back a row goes that has stopped", () => {
  const made = [2, 3].map((number): Made => ({ number, holds: seen() }));
  const counted = (rows: ReturnType<typeof heldWith>, row: string) =>
    rows.get(row)?.counts.map(({ number }) => number);
  const wasGone = (row: string, number: number, digest?: string, previous?: string) => ({
    ...at(row, number, digest),
    previous: previous ?? `${row} ${String(number - 1)}`,
  });

  it("is told by the notes of files that somebody had read, and by no other note", () => {
    const gone = [wasGone("one", 5), wasGone("one", 4)];
    for (const isRead of [true, false]) {
      const points = isRead ? [at("one", 5)] : [];
      const rows = heldWith(stolen(), () => [
        { row: "one", statement: 7, made },
        {
          row: "two",
          statement: 9,
          made: [{ number: 2, holds: { kind: "note", seen: points, gone } }],
        },
      ]);
      expect(counted(rows, "one") ?? []).toEqual(isRead ? [1, 2, 3] : []);
    }
  });

  it("is not told by a note that stands beside one that somebody had read", () => {
    const gone = [wasGone("one", 5), wasGone("one", 5, "no 5", "no 4"), wasGone("one", 4)];
    const rows = heldWith(stolen(), () => [
      { row: "one", statement: 7, made },
      {
        row: "two",
        statement: 9,
        made: [{ number: 2, holds: { kind: "note", seen: [at("one", 5, "no 5")], gone } }],
      },
    ]);
    expect(counted(rows, "one") ?? []).toEqual([]);
  });

  it("is told by whoever had read a file, also where the one after it names another", () => {
    const wasRead = [at("one", 5), at("one", 6)];
    const more = [4, 5].map((number): Made => ({ number, holds: seen() }));
    const last: Made = { number: 6, previous: "another 5", holds: seen() };
    for (const isDeleted of [false, true]) {
      const holds: LibraryFile["holds"] = isDeleted
        ? {
            kind: "note",
            seen: wasRead,
            gone: [wasGone("one", 5, "another 5", "another 4"), wasGone("one", 5)],
          }
        : seen(...wasRead);
      const rows = heldWith(stolen(), () => [
        {
          row: "one",
          statement: 7,
          made: [...made, ...more.filter(({ number }) => number === 4 || !isDeleted), last],
        },
        { row: "two", statement: 9, made: [{ number: 2, holds }] },
      ]);
      expect(counted(rows, "one")).toEqual(isDeleted ? [1, 2, 3, 4, 6] : [1, 2, 3, 4, 5, 6]);
    }
  });

  it("is as far as its key files say, whatever somebody says was read and deleted between them", () => {
    const keys = (number: number, before: number): Made => ({
      number,
      holds: {
        kind: "keys",
        keys: {
          previousKeys: { number: before, digest: `one ${String(before)}` },
          knows: [],
          codes: [],
          codesGone: [],
          tookOff: [],
          stopped: [],
        } as unknown as ConnectLibraryKeyFile,
      },
    });
    const rows = heldWith(stolen(), () => [
      {
        row: "one",
        statement: 7,
        made: [{ number: 2, holds: seen() }, keys(3, 1), keys(5, 3)],
      },
      {
        row: "two",
        statement: 9,
        made: [
          {
            number: 2,
            holds: {
              kind: "note",
              seen: [at("one", 5), at("one", 4, "never was")],
              gone: [wasGone("one", 4, "never was", "nor this")],
            },
          },
        ],
      },
    ]);
    expect(counted(rows, "one")).toEqual([1, 2, 3, 5]);
  });

  it("is told by whoever had read a deleted file, also when that comes to light last", () => {
    const rows = heldWith(stolen(), () => [
      {
        row: "one",
        statement: 7,
        made: [
          ...made,
          { number: 4, holds: seen() },
          { number: 6, previous: "another 5", holds: seen() },
        ],
      },
      {
        row: "two",
        statement: 8,
        made: [
          { number: 2, holds: { kind: "note", seen: [at("one", 5)], gone: [wasGone("one", 5)] } },
          // First to last is the way back, so it says that after a while.
          { number: 3, holds: seen() },
        ],
      },
      {
        row: "three",
        statement: 9,
        made: [
          {
            number: 2,
            holds: {
              kind: "note",
              seen: [at("one", 6), at("two", 3)],
              gone: [wasGone("one", 5, "another 5", "another 4")],
            },
          },
        ],
      },
    ]);
    expect(counted(rows, "one")).toEqual([1, 2, 3, 4, 6]);
  });

  it("is told by a note, however many false ones come to light after it", () => {
    const rows = heldWith(stolen(), () => [
      { row: "one", statement: 7, made: [...made, { number: 4, holds: seen() }] },
      {
        row: "two",
        statement: 8,
        made: Array.from({ length: 20 }, (_, index) => {
          const digest = `no ${String(index)}`;
          const gone = [wasGone("one", 5, digest, `nor ${String(index)}`)];
          return { number: index + 2, holds: { kind: "note", seen: [at("one", 5, digest)], gone } };
        }),
      },
      {
        row: "three",
        statement: 9,
        made: [
          {
            number: 2,
            holds: {
              kind: "note",
              seen: [at("one", 5), at("two", 21)],
              gone: [wasGone("one", 5)],
            },
          },
        ],
      },
    ]);
    expect(counted(rows, "two")).toHaveLength(21);
    expect(counted(rows, "one")).toEqual([1, 2, 3, 4]);
  });

  it("is remembered past a deleted file, also when the note of that counts no more", () => {
    const held = holdingWith(stolen(), () => [
      { row: "one", statement: 7, made: [...made, { number: 5, holds: seen() }] },
      {
        row: "two",
        statement: 9,
        made: [
          { number: 2, holds: { kind: "note", seen: [at("one", 5)], gone: [wasGone("one", 4)] } },
        ],
      },
    ]);
    const before = libraryStanding(held);
    expect(counted(before.rows, "one")).toEqual([1, 2, 3, 5]);
    // The note is lost.
    const rowOf = (row: LibraryRow) =>
      row.row === "two" ? { ...row, files: new Map([...row.files].slice(0, 1)) } : row;
    const less = { ...held, rows: held.rows.map(rowOf) };
    const read = libraryProgress(held.read, before);
    const { rows } = libraryStanding({ ...less, read });
    expect(rows.get("one")?.reach.kind).toBe("reading");
    expect(counted(rows, "one")).toEqual([1, 2, 3, 5]);
  });

  it("is told by what comes to light last, also where something else was said first", () => {
    const rows = heldWith(stolen(), () => [
      { row: "one", statement: 7, made },
      {
        row: "two",
        statement: 8,
        made: [
          {
            number: 2,
            holds: {
              kind: "note",
              seen: [at("one", 5)],
              gone: [wasGone("one", 5), wasGone("one", 4)],
            },
          },
        ],
      },
      {
        row: "three",
        statement: 9,
        made: [
          {
            number: 2,
            holds: {
              kind: "note",
              seen: [at("one", 5, "no 5"), at("two", 2)],
              gone: [wasGone("one", 5, "no 5", "no 4")],
            },
          },
        ],
      },
    ]);
    expect(counted(rows, "one")).toEqual([1, 2, 3]);
  });

  it("is told by one that was let in on an earlier list only, as far as one on this list had read", () => {
    for (const furthest of [6, 10]) {
      const home = three();
      const [a, b, c] = home.computers as [Computer, Computer, Computer];
      home.startOver("a");
      home.acceptAgain("c", "a");
      home.settle([a, c]);
      const places = [9, 3, 7, 5];
      const rows = heldWith({ a, c }, () => [
        {
          row: "one",
          statement: 7,
          made: places.map((number) => ({ number, previous: "another", holds: seen() })),
        },
        // b is on no list but the first.
        {
          row: "b more",
          entry: b.own,
          statement: 7,
          made: [{ number: 2, holds: seen(...places.map((number) => at("one", number))) }],
        },
        {
          row: "two",
          statement: 8,
          made: [
            // First to last is the way back, so it says more after a while.
            { number: 2, holds: seen(at("one", furthest, "nowhere")) },
            { number: 3, holds: seen() },
            { number: 4, holds: seen(at("one", 6, "nowhere")) },
            { number: 5, holds: seen() },
          ],
        },
        {
          row: "last",
          statement: 9,
          made: [
            {
              number: 2,
              holds: {
                kind: "keys",
                keys: {
                  previousKeys: { number: 1, digest: "last 1" },
                  knows: [],
                  codes: [],
                  codesGone: [],
                  tookOff: [],
                  stopped: [at("b more", 2), at("two", 5)].map((to) => ({
                    ...to,
                    kind: "reading",
                    keys: { number: 0, digest: "" },
                  })),
                } as unknown as ConnectLibraryKeyFile,
              },
            },
          ],
        },
      ]);
      expect(counted(rows, "b more")).toEqual([1, 2]);
      expect(counted(rows, "one")).toEqual([3, 5, 7, 9].filter((number) => number <= furthest));
    }
  });
});

describe("rows that are made to take long", () => {
  const COUNT = 60_000;
  const many = (holds: (number: number) => LibraryFile["holds"], previous?: string) =>
    Array.from({ length: COUNT }, (_, index): Made => {
      const file = { number: index + 2, holds: holds(index + 2) };
      return previous === undefined ? file : { ...file, previous };
    });

  it("are read in a moment when a recovery code signed every file", () => {
    const all = stolen();
    all.c.makeCode("code");
    all.a.sync();
    const rows = heldWith(all, ({ holds }) => [
      {
        row: "long",
        statement: 9,
        made: many(() => ({ ...holds, code: "code" }) as LibraryFile["holds"]),
      },
    ]);
    expect(rows.get("long")?.counts).toHaveLength(COUNT + 1);
  });

  it("are read in a moment when they name each other by turns and none fits the one before it", () => {
    const rows = heldWith(stolen(), () => [
      { row: "one", statement: 7, made: many((number) => seen(at("two", number)), "another") },
      { row: "two", statement: 8, made: many((number) => seen(at("one", number + 1)), "another") },
      { row: "last", statement: 9, made: many(() => seen(at("one", 2))) },
    ]);
    expect(rows.get("last")?.counts).toHaveLength(COUNT + 1);
  });

  it("are read in a moment when they say thousands of things about one place", () => {
    const rows = heldWith(stolen(), () => [
      { row: "none", statement: 7, made: [] },
      {
        row: "told",
        statement: 8,
        made: many((number) => {
          const gone = at("none", 900, `gone ${String(number)}`);
          return {
            kind: "note",
            seen: [gone],
            gone: [{ ...gone, previous: `before ${String(number)}` }],
          };
        }),
      },
      {
        row: "last",
        statement: 9,
        made: [{ number: 2, holds: seen(at("told", COUNT + 1)) }],
      },
    ]);
    expect(rows.get("told")?.counts).toHaveLength(COUNT + 1);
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
