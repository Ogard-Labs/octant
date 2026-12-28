import { describe, expect, it } from "vitest";
import { numbersFrom } from "./connectLibrary.test-support";
import { countLibraryRows, LibraryTold } from "./connectLibraryCounting";
import { LIBRARY_FIRST } from "./connectLibraryForms";
import {
  LIBRARY_NOTHING,
  libraryEndAt,
  libraryExtentBefore,
  libraryExtentOf,
  libraryExtentWith,
  libraryReadingOf,
  libraryStretchesOf,
  type LibraryAcceptance,
  type LibraryExtent,
  type LibraryFile,
  type LibraryList,
  type LibraryPoint,
  type LibraryReach,
  type LibraryRow,
  type LibraryStretch,
} from "./connectLibraryRows";

// One small row, in which every file is named by a letter and its number. The
// letter `a` is what everybody else has. A `b` or a `j` for the same place is
// something else that the row's own computer signed, or that somebody made up.

const LIST: LibraryList = {
  id: "list",
  digests: ["list"],
  computers: new Map(
    ["x", "h", "i", "s"].map((entry): [string, LibraryAcceptance] => [
      entry,
      { entry, member: `the computer ${entry}`, publicKey: entry },
    ]),
  ),
};

const at = (digest: string): LibraryPoint =>
  digest === ""
    ? { number: 0, digest: LIBRARY_FIRST }
    : { number: Number(digest.slice(1)), digest };
const inPlace = (digest: string, previous: string) => ({
  ...at(digest),
  previous: at(previous).digest,
  list: { id: "list", entries: 1, last: "list" },
});
const change = (digest: string, previous: string): LibraryFile => ({
  ...inPlace(digest, previous),
  holds: { kind: "change", seen: [] },
});
const keyFile = (
  digest: string,
  previous = "",
  previousKeys = "",
  stopped: ReadonlyArray<LibraryStretch & { readonly row: string }> = [],
): LibraryFile => ({
  ...inPlace(digest, previous),
  holds: {
    kind: "keys",
    keys: {
      previousKeys: at(previousKeys),
      stopped: stopped.map((each) => ({ ...each, kind: "reading" })),
    } as never,
  },
});
/** `a5 a1` is the file and the newest key file up to there. */
const stretch = (names: string): LibraryStretch => {
  const [to = "", keys = ""] = names.split(" ");
  return { ...at(to), keys: at(keys) };
};
const extent = ([names = "", ...below]: ReadonlyArray<string>): LibraryExtent =>
  below.length === 0 ? stretch(names) : { ...stretch(names), below: below.map(stretch) };

/** What another says of the row. */
interface Says {
  /** Files that it had read, which it names in a change. */
  readonly seen?: string;
  /** Files that it says were deleted, each with the one before it: `a3<a2`. */
  readonly gone?: string;
  /** How far it had read it, as a key file says that. */
  readonly read?: string;
}

/** A row `x` with these files, by what the others say of it. One named `t` is on another list. */
function counted(given: {
  readonly files: ReadonlyArray<LibraryFile>;
  readonly shut?: number;
  readonly reach?: readonly ["end" | "left" | "reading" | "waits", ...ReadonlyArray<string>];
  readonly read?: ReadonlyArray<string>;
  readonly said?: Readonly<Record<string, Says>>;
}) {
  const { files, reach: [kind, ...to] = ["whole" as const], read, said = {}, shut } = given;
  const rowOf = (row: string, all: ReadonlyArray<LibraryFile>): LibraryRow => ({
    row,
    entry: row,
    statement: 1,
    member: `the computer ${row}`,
    files: new Map(all.map((file) => [file.number, file])),
    shut: new Map(row === "x" && shut !== undefined ? [[shut, "no-key"]] : []),
  });
  const reach: LibraryReach = kind === "whole" ? { kind } : { kind, to: extent(to) };
  const reaches = new Map([["x", reach]]);
  const others = Object.entries(said).map(([row, says]) => {
    const [gone = [], seen = []] = [says.gone, says.seen].map((all) => all?.split(" "));
    const theirs = [keyFile(`${row}1`)];
    if (gone.length + seen.length > 0) {
      const notes = gone.map((note) => note.split("<"));
      theirs.push({
        ...inPlace(`${row}2`, `${row}1`),
        holds: {
          kind: "note",
          seen: seen.map((name) => ({ ...at(name), row: "x" })),
          gone: notes.map(([name = "", previous = ""]) => ({
            ...at(name),
            row: "x",
            previous: at(previous).digest,
          })),
        },
      });
    }
    const last = `${row}${String(theirs.length)}`;
    const next = `${row}${String(theirs.length + 1)}`;
    if (says.read !== undefined) {
      theirs.push(keyFile(next, last, `${row}1`, [{ ...stretch(says.read), row: "x" }]));
    }
    const end = at(says.read === undefined ? last : next);
    const isIn = LIST.computers.has(row);
    reaches.set(row, isIn ? { kind: "whole" } : { kind: "end", to: { ...end, keys: at("") } });
    return rowOf(row, theirs);
  });
  const standing = countLibraryRows({
    list: LIST,
    lists: new Map([[LIST.id, LIST]]),
    rows: [rowOf("x", files), ...others],
    reaches,
    read: new Map([["x", read === undefined ? LIBRARY_NOTHING : extent(read)]]),
    told: new LibraryTold(),
  }).get("x");
  return {
    counts: standing?.counts.map(({ digest }) => digest).join(" "),
    missing: standing?.missing.map(({ from, to }) => `${String(from)}-${String(to)}`).join(" "),
    breaks: [...(standing?.breaks ?? [])],
    beforeDeleted: [...(standing?.beforeDeleted ?? [])],
    copied: standing?.copied,
  };
}

const [a1, a2, a3] = [keyFile("a1"), change("a2", "a1"), change("a3", "a2")];

describe("what counts of a row that stopped", () => {
  it("is what others had read, whatever its computer says of itself when it goes", () => {
    const said = { h: { seen: "a3" } };
    const { counts } = counted({ files: [a1, a2, a3], reach: ["left", "a3 b2"], said });
    expect(counts).toBe("a1 a2 a3");
  });

  it("goes on before a file that was deleted, also when what came after that one is lost", () => {
    const said = { h: { seen: "a2", gone: "a2<a1" } };
    expect(counted({ files: [a1], reach: ["end", "a4"], said }).counts).toBe("a1");
  });

  it("loses nothing to a note about a file that nobody knows", () => {
    const said = { h: { seen: "a2" }, s: { seen: "b3", gone: "b3<j2" } };
    const reach = ["end", "a4 a1"] as const;
    expect(counted({ files: [a1, a2], reach, said }).counts).toBe("a1 a2");
  });

  it("loses nothing to a key file that nobody had read and that names another", () => {
    const [a4, a5] = [keyFile("a4", "a3", "j2"), change("a5", "a4")];
    const said = { h: { seen: "a2" } };
    const reach = ["end", "a5 a1"] as const;
    const { counts, missing } = counted({ files: [a1, a2, a4, a5], reach, said });
    expect(counts).toBe("a1 a2 a4 a5");
    expect(missing).toBe("3-3");
  });

  it("is what came before a deleted file that somebody had read, whoever spoke first", () => {
    const reach = ["left", "a2"] as const;
    const t = { seen: "a1 a2", gone: "a2<j1" };
    expect(counted({ files: [a1], reach, said: { t } }).counts).toBe("a1");
    expect(counted({ files: [a1], reach, said: { t, h: { seen: "b1 a2" } } }).counts).toBe("");
  });

  it("goes on before a key file that somebody says was deleted, and misses that one", () => {
    const said = { s: { seen: "a2", gone: "a2<a1" } };
    const { counts, missing } = counted({ files: [a1], reach: ["end", "a2 a2"], said });
    expect(counts).toBe("a1");
    expect(missing).toBe("2-2");
  });

  it("is no key file that those before the end pass over, though this one had read it", () => {
    const files = [a1, keyFile("b3", "a2", "a1"), keyFile("a5", "a4", "a1")];
    const said = { h: { seen: "a3" } };
    const all = counted({ files, reach: ["reading", "a5 a5"], read: ["a5 a5", "b3 b3"], said });
    expect(all.counts).toBe("a1 b3 a5");
    const ended = { files, read: ["a5 a5", "b3 b3"], said };
    expect(counted({ ...ended, reach: ["end", "a5 a5"] }).counts).toBe("a1 a5");
    // Unless whoever set the end had read it too, or nobody but its own computer says so.
    expect(counted({ ...ended, reach: ["end", "a5 a5", "b3 b3"] }).counts).toBe("a1 b3 a5");
    expect(counted({ ...ended, reach: ["left", "a5 a5"] }).counts).toBe("a1 b3 a5");
  });

  it("is each key file that the end names, though a later one says it comes after another", () => {
    const files = [a1, keyFile("a3", "a2", "a1"), keyFile("b5", "a4", "a3")];
    const last = keyFile("a7", "a6", "a1");
    const reach = ["end", "a7 a7", "a3 a3"] as const;
    const said = { h: { seen: "b5" } };
    expect(counted({ files: [...files, last], reach, said }).counts).toBe("a1 a3 a7");
  });

  it("is at each place the one that the end names, whoever names another there", () => {
    const [b2, a5] = [change("b2", "a1"), change("a5", "a4")];
    const read = { h: { seen: "b2" } };
    const reach = ["end", "a5 a1", "a2 a1"] as const;
    expect(counted({ files: [a1, b2, a5], reach, said: read }).counts).toBe("a1 a5");
    const files = [a1, keyFile("b3", "a2", "a1"), keyFile("a5", "a4", "b3")];
    expect(counted({ files, reach: ["end", "a5 a5", "a3 a1"] }).counts).toBe("a1 a5");
  });

  it("is no key file that those before the end pass over, whatever was signed past that", () => {
    const files = [
      a1,
      keyFile("a2", "a1", "a1"),
      keyFile("b3", "j2", "a2"),
      keyFile("a5", "a4", "a2"),
      keyFile("b8", "j7", "a5"),
    ];
    const said = { h: { seen: "b3" } };
    expect(counted({ files, reach: ["end", "a6 a5"], said }).counts).toBe("a1 a2 a5");
  });

  it("is not what a key file names that the end does not lead back to, where another was there", () => {
    const files = [
      a1,
      keyFile("b2", "a1", "a1"),
      change("a3", "a2"),
      keyFile("b5", "a4", "b2"),
      keyFile("a7", "a6", "a6"),
    ];
    const said = { h: { seen: "a1 a3 b5" } };
    expect(counted({ files, reach: ["end", "a7 a7"], said }).counts).toBe("a1 a3 b5 a7");
  });

  it("goes on before a file that was deleted, though a key file names another there", () => {
    const files = [a1, a2, keyFile("a5", "a4", "j3")];
    const said = { h: { seen: "a2 a3", gone: "a3<a2" }, s: { gone: "j3<j2" } };
    expect(counted({ files, reach: ["end", "a5 a5"], said }).counts).toBe("a1 a2 a5");
  });

  it("is what others had read, though a key file names another for that place", () => {
    const files = [a1, a2, keyFile("a4", "a3", "j2")];
    const said = { h: { seen: "a2" }, s: { gone: "j2<j1" } };
    expect(counted({ files, reach: ["end", "a4 a4"], said }).counts).toBe("a1 a2 a4");
    // Unless that is a key file too. The end leads back to one of the two at most.
    const two = [a1, keyFile("b2", "a1", "a1"), keyFile("a4", "a3", "j2")];
    const both = { h: { seen: "a1 b2" } };
    expect(counted({ files: two, reach: ["end", "a4 a4"], said: both }).counts).toBe("a1 a4");
  });

  it("is what others had read before a key file that is lost, whatever another there names", () => {
    const files = [
      a1,
      keyFile("a2", "a1", "a1"),
      keyFile("b4", "j3", ""),
      keyFile("a6", "a5", "a5"),
    ];
    const said = { h: { seen: "a2 b4" } };
    const { counts, missing } = counted({ files, reach: ["end", "a6 a6"], said });
    expect(counts).toBe("a1 a2 b4 a6");
    expect(missing).toBe("3-3 5-5");
  });

  it("is what a key file names that somebody had read, though the file after that names another", () => {
    const files = [a1, keyFile("a2", "a1", "a1"), change("a3", "j2"), keyFile("a5", "a4", "a2")];
    const reach = ["left", "a6 a1"] as const;
    const t = { seen: "a3 a5" };
    expect(counted({ files, reach, said: { t } }).counts).toBe("a1 a3 a5");
    // Whoever else says so may do that later, when the key file counts already.
    expect(counted({ files, reach, said: { t, h: t } }).counts).toBe("a1 a2 a3 a5");
  });

  it("is found however often the word on a place changes on the way", () => {
    const b2 = change("a2", "b1");
    const said = { h: { read: "a1 a1" }, t: { seen: "a2", read: "a1 a1" } };
    expect(counted({ files: [a1, b2], reach: ["left", "a2 b1"], said }).counts).toBe("a1 a2");
  });
});

describe("what is missing of a row", () => {
  it("is a file that somebody had read, when a note names only another for its place", () => {
    const said = { h: { seen: "a2" }, s: { seen: "b2", gone: "b2<a1" } };
    const reach = ["reading", "a1 a1"] as const;
    expect(counted({ files: [a1], reach, said }).missing).toBe("2-2");
  });

  it("is nothing where files that follow one another were deleted", () => {
    const files = [a1, change("a4", "a3")];
    const said = { h: { gone: "a2<a1 a3<a2" } };
    expect(counted({ files, said }).missing).toBe("");
  });

  it("is what was before a file that is lost too, whatever somebody says was deleted there", () => {
    const files = [a1, change("a4", "a3")];
    const said = { s: { seen: "j2", gone: "j2<a1" } };
    expect(counted({ files, said }).missing).toBe("2-3");
    // Of a file after the last that is here, others can say what it was.
    expect(counted({ files: [a1], said: { h: { gone: "a2<a1", seen: "a2" } } }).missing).toBe("");
  });

  it("is no file that was deleted at the end of the row, though somebody names another there", () => {
    const said = { h: { seen: "a2", gone: "a2<a1" }, s: { seen: "b2" } };
    expect(counted({ files: [a1], reach: ["end", "a2 a1"], said }).missing).toBe("");
  });
});

describe("where nothing leads back to a file", () => {
  it("is at a key file that no later one names, as some may have no key to what is between", () => {
    const files = [a1, keyFile("a2", "a1", "a1"), a3, keyFile("a4", "a3", "a1")];
    expect(counted({ files }).breaks).toEqual([2]);
    const reach = ["end", "a4 a4"] as const;
    const without = files.filter((file) => file !== a3);
    expect(counted({ files: without, shut: 3, reach }).counts).toBe("a1 a4");
    const both = ["end", "a4 a4", "a2 a2"] as const;
    expect(counted({ files: without, shut: 3, reach: both }).counts).toBe("a1 a2 a4");
  });

  it("is not before a file that was deleted, and that one is missing if it was a key file", () => {
    const said = { h: { gone: "a3<a2" } };
    const locked = counted({ files: [a1, a2, change("a4", "a3")], said });
    expect(locked).toMatchObject({ breaks: [], beforeDeleted: [2], missing: "" });
    const keys = counted({ files: [a1, a2, keyFile("a4", "a3", "a3")], said });
    expect(keys).toMatchObject({ breaks: [1], beforeDeleted: [2], missing: "3-3" });
  });

  it("is at a file that is no key file, though a later key file says it is one", () => {
    const files = [a1, a2, a3, keyFile("a5", "a4", "a3")];
    expect(counted({ files }).breaks).toEqual([3]);
  });

  it("is nowhere else for key files that say many a deleted file was one", () => {
    const said = { h: { gone: "a3<a2 a5<a4 a7<a6" } };
    const files = [
      a1,
      a2,
      change("a4", "a3"),
      change("a6", "a5"),
      change("a8", "a7"),
      keyFile("a9", "a8", "a3"),
      keyFile("a10", "a9", "a5"),
      keyFile("a11", "a10", "a7"),
    ];
    // Only the first of them can come after one of those. The others come after another of theirs.
    expect(counted({ files, said })).toMatchObject({ breaks: [10, 9, 1], missing: "3-3" });
  });
});

describe("a key file that says what was not", () => {
  /** A row that somebody took, with files that were deleted or lost, and what they signed after that. */
  const taken = (seed: number) => {
    const pick = numbersFrom(seed);
    const last = 2 + pick(9);
    const files: LibraryFile[] = [];
    const gone: string[] = [];
    const seen: string[] = [];
    let keys = "";
    for (let number = 1; number <= last; number += 1) {
      const [name, before] = [`a${String(number)}`, number === 1 ? "" : `a${String(number - 1)}`];
      if (pick(2) === 0) seen.push(name);
      const [isKeyFile, what] = [number === 1 || pick(4) === 0, number === 1 ? 2 : pick(4)];
      const file = isKeyFile ? keyFile(name, before, keys) : change(name, before);
      if (isKeyFile) keys = name;
      if (what > 1) files.push(file);
      else if (what === 1 && !isKeyFile) gone.push(`${name}<${before}`);
    }
    const theirs = { true: [] as LibraryFile[], false: [] as LibraryFile[] };
    for (let more = 1 + pick(12), number = last + 2; more > 0; more -= 1, number += 2) {
      const [name, before] = [`b${String(number)}`, `j${String(number - 1)}`];
      const lie = pick(3) > 0 ? `a${String(1 + pick(last))}` : `j${String(1 + pick(number - 1))}`;
      theirs.true.push(keyFile(name, before, keys));
      theirs.false.push(keyFile(name, before, lie));
      keys = name;
    }
    const said = {
      h: {
        ...(gone.length > 0 && { gone: gone.join(" ") }),
        ...(seen.length > 0 && { seen: seen.join(" ") }),
      },
    };
    return { files, lost: pick(last + 1), said, theirs };
  };

  it("takes nothing away that counted, neither before an end nor after it", () => {
    for (let seed = 1; seed <= 3000; seed += 1) {
      const { files, lost, said, theirs } = taken(seed);
      const [honest, lying] = [theirs.true, theirs.false].map((more) => {
        const all = [...files, ...more];
        const { breaks, counts } = counted({ files: all, said });
        expect(counts, `seed ${String(seed)}`).toBe(all.map(({ digest }) => digest).join(" "));
        const end = libraryEndAt(libraryStretchesOf(libraryExtentOf(all, new Set(breaks))));
        const to = libraryStretchesOf(end).map(({ digest, keys }) => `${digest} ${keys.digest}`);
        // The service loses one more file, so that nothing leads past its place any more.
        const left = all.filter(({ number }) => number !== lost);
        const ended = counted({ files: left, reach: ["end", ...to], said });
        const isOurs = (digest: string) => digest.startsWith("a");
        return {
          breaks: breaks.filter((number) => files.some((file) => file.number === number)).length,
          counts: new Set((ended.counts ?? "").split(" ").filter(isOurs)),
        };
      });
      const gone = [...(honest?.counts ?? [])].filter((each) => lying?.counts.has(each) !== true);
      expect(gone, `seed ${String(seed)}`).toEqual([]);
      expect(lying?.breaks, `seed ${String(seed)}`).toBeLessThanOrEqual((honest?.breaks ?? 0) + 1);
    }
  });
});

describe("a row whose computer is in", () => {
  it("keeps what follows from the files that this one had read, past those that are lost", () => {
    const files = [
      a1,
      change("b2", "a1"),
      keyFile("a3", "a2", "a1"),
      keyFile("a5", "a4", "a3"),
      change("a7", "a6"),
    ];
    expect(counted({ files, read: ["a7 a5"] })).toMatchObject({
      counts: "a1 a3 a5 a7",
      missing: "2-2 4-4 6-6",
    });
  });

  it("keeps both where its files name two for one place, once this one had read past them", () => {
    const files = [
      a1,
      keyFile("a2", "a1", "a1"),
      change("a3", "j2"),
      keyFile("a4", "a3", "a2"),
      change("a5", "a4"),
    ];
    const all = { counts: "a1 a2 a3 a4 a5", copied: true };
    expect(counted({ files, read: ["a5 a4"] })).toMatchObject(all);
    // Nothing more is taken of it then, since somebody has a copy of its key.
    expect(counted({ files, read: ["a4 a4"] })).toMatchObject({ ...all, counts: "a1 a2 a3 a4" });
    expect(counted({ files, read: ["a2 a2"] })).toMatchObject({ ...all, counts: "a1 a2" });
  });

  it("keeps none that was put in the place of one before what this one had read", () => {
    const files = [a1, change("b2", "a1"), a3, change("a4", "a3")];
    const kept = { counts: "a1 a3 a4", copied: false, missing: "2-2" };
    expect(counted({ files, read: ["a3 a1"] })).toMatchObject(kept);
    // What such a one says came before it takes nothing either.
    const [b3, a4] = [change("b3", "b2"), change("a4", "a3")];
    const one = { counts: "a1 a2 a4", copied: false, missing: "3-3" };
    expect(counted({ files: [a1, a2, b3, a4], read: ["a4 a1"] })).toMatchObject(one);
    const other = { counts: "a1 a2", copied: true };
    expect(counted({ files: [a1, a2, b3], read: ["a3 a1"] })).toMatchObject(other);
  });

  it("goes no further than a file that names another list than the one that is signed", () => {
    const parted = { ...a2, list: { id: "list", entries: 1, last: "another" } };
    const stops = { counts: "a1", copied: true };
    expect(counted({ files: [a1, parted, a3] })).toMatchObject(stops);
  });
});

describe("a row that waits for its end", () => {
  it("is read in a moment, however many places this one had come to", () => {
    const names = Array.from({ length: 40_000 }, (_, index) => `a${String(index + 1)}`);
    const files = names.map((name, index) => {
      const before = names[index - 1] ?? "";
      return keyFile(name, before, before);
    });
    const reach = names.map((name) => `${name} ${name}`).reverse();
    const { counts } = counted({ files, reach: ["waits", ...reach], read: reach });
    expect(counts).toBe(names.join(" "));
  });
});

describe("how far a computer had come in a row", () => {
  it("is what it came to first, where it is handed another file for one place", () => {
    const now = [a1, change("b2", "a1")];
    const with2 = libraryExtentWith(stretch("b2 a1"), now, extent(["a4 a1", "a2 a1"]));
    expect(libraryStretchesOf(with2).map(({ digest }) => digest)).toEqual(["a4", "a2"]);
  });

  it("keeps the newest key file too, when only the file after it is still there", () => {
    const now = [change("a4", "a3")];
    const kept = libraryStretchesOf(libraryExtentWith(stretch("a4"), now, stretch("a4 a3")));
    expect(kept).toEqual([stretch("a4"), stretch("a3 a3")]);
  });

  it("goes back to the last break before what was taken back", () => {
    const far = extent(["a6 a5", "a4 a1", "a2 a1"]);
    expect(libraryExtentBefore(far, 6)).toEqual(extent(["a4 a1", "a2 a1"]));
    expect(libraryExtentBefore(far, 4)).toEqual(stretch("a2 a1"));
    expect(libraryExtentBefore(far, 7)).toEqual(far);
    expect(libraryExtentBefore(far, 1)).toEqual(LIBRARY_NOTHING);
  });

  it("is said with the first of the breaks, when there are very many", () => {
    const breaks = Array.from({ length: 12 }, (_, index) => `a${String(24 - 2 * index)} a1`);
    const said = libraryReadingOf(extent(["a30 a1", ...breaks])).map(({ number }) => number);
    expect(said).toEqual([30, 16, 14, 12, 10, 8, 6, 4, 2]);
  });
});
