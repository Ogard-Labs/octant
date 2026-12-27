import { describe, expect, it } from "vitest";
import { countLibraryRows, LibraryTold } from "./connectLibraryCounting";
import { LIBRARY_FIRST } from "./connectLibraryForms";
import {
  LIBRARY_NOTHING,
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

  it("does not go on before a key file by the word of a note", () => {
    const said = { s: { seen: "a2", gone: "a2<a1" } };
    const { counts, missing } = counted({ files: [a1], reach: ["end", "a2 a2"], said });
    expect(counts).toBe("");
    expect(missing).toBe("1-2");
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

  it("is not before a file that was deleted, unless that is said of a key file", () => {
    const said = { h: { gone: "a3<a2" } };
    const locked = counted({ files: [a1, a2, change("a4", "a3")], said });
    expect(locked).toMatchObject({ breaks: [], beforeDeleted: [2], missing: "" });
    const keys = counted({ files: [a1, a2, keyFile("a4", "a3", "a3")], said });
    expect(keys).toMatchObject({ breaks: [2], beforeDeleted: [], missing: "3-3" });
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

  it("keeps what this one had read, also when a key file names another before it", () => {
    const files = [
      a1,
      keyFile("a2", "a1", "a1"),
      change("a3", "j2"),
      keyFile("a4", "a3", "a2"),
      change("a5", "a4"),
    ];
    expect(counted({ files, read: ["a5 a4"] }).counts).toBe("a1 a3 a4 a5");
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

  it("is said with the first of the breaks, when there are very many", () => {
    const breaks = Array.from({ length: 12 }, (_, index) => `a${String(24 - 2 * index)} a1`);
    const said = libraryReadingOf(extent(["a30 a1", ...breaks])).map(({ number }) => number);
    expect(said).toEqual([30, 16, 14, 12, 10, 8, 6, 4, 2]);
  });
});
