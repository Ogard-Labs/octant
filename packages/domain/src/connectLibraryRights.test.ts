import { describe, expect, it } from "vitest";
import {
  libraryListsThatCount,
  libraryRightsOf,
  type LibraryRowFacts,
} from "./connectLibraryRights";
import type { LibraryAcceptance, LibraryList } from "./connectLibraryRows";

/** One computer let in, and by whom it was taken off when it was. */
type In = readonly [entry: string, member: string, offBy?: string];

const listOf = (id: string, ...computers: ReadonlyArray<In>): LibraryList => ({
  id,
  digests: [],
  computers: new Map(
    computers.map(([entry, member, by]): [string, LibraryAcceptance] => [
      entry,
      {
        entry,
        member,
        publicKey: member,
        ...(by === undefined ? {} : { off: { after: 1, entry: `${entry}-off`, by } }),
      },
    ]),
  ),
});

type Said = Partial<
  Record<"gives" | "codesMade" | "codesGiven" | "codesEnded", Readonly<Record<string, number>>>
> & { readonly begunWith?: LibraryRowFacts["begunWith"] };

const rowOf = (row: string, entry: string, said: Said = {}): LibraryRowFacts => {
  const by = (found: Readonly<Record<string, number>> = {}) => new Map(Object.entries(found));
  return {
    row,
    entry,
    gives: by(said.gives),
    codesMade: by(said.codesMade),
    codesGiven: by(said.codesGiven),
    codesEnded: by(said.codesEnded),
    ...(said.begunWith === undefined ? {} : { begunWith: said.begunWith }),
  };
};

const rights = (
  lists: ReadonlyArray<LibraryList>,
  rows: ReadonlyArray<LibraryRowFacts>,
  entry: string,
) => [...libraryRightsOf({ lists, rows }, entry)].sort();

describe("a right to rows of a library", () => {
  it("is to one's own, to each that gave it keys, and to what those have a right to", () => {
    const lists = [listOf("list", ["a", "A"], ["b", "B"], ["c", "C"], ["d", "D"])];
    const rows = [
      rowOf("row-a", "a", { gives: { b: 1 } }),
      rowOf("row-b", "b", { gives: { c: 2 } }),
      rowOf("row-c", "c"),
      rowOf("row-d", "d"),
    ];
    expect(rights(lists, rows, "a")).toEqual(["row-a"]);
    expect(rights(lists, rows, "b")).toEqual(["row-a", "row-b"]);
    expect(rights(lists, rows, "c")).toEqual(["row-a", "row-b", "row-c"]);
    expect(rights(lists, rows, "d")).toEqual(["row-d"]);
  });

  it("comes along from an earlier list, and not past the time another took it off", () => {
    const rows = [
      rowOf("mine-1", "a1"),
      rowOf("theirs-1", "b1", { gives: { a1: 1 } }),
      rowOf("mine-2", "a2"),
      rowOf("mine-3", "a3"),
    ];
    const on = (offBy?: string) => [
      listOf("one", ["a1", "A"], ["b1", "B"]),
      listOf("two", offBy === undefined ? ["a2", "A"] : ["a2", "A", offBy], ["b2", "B"]),
      listOf("three", ["a3", "A"]),
    ];
    const all = ["mine-1", "mine-2", "mine-3", "theirs-1"];
    expect(rights(on(), rows, "a3")).toEqual(all);
    // That it signed out by itself is no reason to doubt it.
    expect(rights(on("a2"), rows, "a3")).toEqual(all);
    expect(rights(on("b2"), rows, "a3")).toEqual(["mine-3"]);
  });

  it("is had by a list that was put back, whatever the one in between said", () => {
    // Somebody in the person's mail let their computer in and took it off again.
    const lists = [listOf("theirs", ["x", "X"], ["a9", "A", "x"]), listOf("own", ["a1", "A"])];
    expect(rights(lists, [rowOf("row-a", "a1")], "a1")).toEqual(["row-a"]);
  });

  describe("by a recovery code", () => {
    const lists = [
      listOf("one", ["a", "A"], ["b", "B"], ["s", "S", "a"]),
      listOf("two", ["n", "N"], ["x", "X"]),
    ];
    const made = rowOf("row-a", "a", {
      gives: { b: 1 },
      codesMade: { code: 1 },
      codesGiven: { code: 1 },
    });
    const other = rowOf("row-b", "b", { gives: { a: 2 }, codesGiven: { code: 2 } });
    const recovered = rowOf("row-n", "n", { begunWith: { code: "code", at: 10 } });

    it("is to all that it opens", () => {
      expect(rights(lists, [made, other, recovered], "n")).toEqual(["row-a", "row-b", "row-n"]);
    });

    it("is none when somebody with a right had said before that the code is gone", () => {
      const said = (at: number) => rowOf("row-b", "b", { codesEnded: { code: at } });
      expect(rights(lists, [made, said(9), recovered], "n")).toEqual(["row-n"]);
      expect(rights(lists, [made, said(11), recovered], "n")).toContain("row-a");
    });

    it("is not touched by what somebody without a right says of it", () => {
      const stranger = rowOf("row-x", "x", {
        gives: { a: 3, b: 3 },
        codesGiven: { code: 3 },
        codesMade: { another: 3 },
        codesEnded: { code: 3 },
      });
      const found = rights(lists, [made, other, stranger, recovered], "n");
      expect(found).toEqual(expect.arrayContaining(["row-a", "row-b", "row-n"]));
      expect(rights(lists, [made, other, stranger, recovered], "x")).toEqual(["row-x"]);
    });

    it("is none for a computer that another had taken off", () => {
      const again = [...lists.slice(0, 1), listOf("two", ["s2", "S"])];
      const thief = rowOf("row-s", "s2", { begunWith: { code: "code", at: 10 } });
      expect(rights(again, [made, other, thief], "s2")).toEqual(["row-s"]);
    });

    it("is none for one that was made by nobody", () => {
      const alone = rowOf("row-b", "b", { codesGiven: { code: 2 } });
      expect(rights(lists, [alone, recovered], "n")).toEqual(["row-n"]);
    });

    it("goes on from one code to the next", () => {
      const third = listOf("three", ["m", "M"]);
      const second = rowOf("row-n", "n", {
        begunWith: { code: "code", at: 10 },
        codesMade: { next: 12 },
        codesGiven: { next: 12 },
        codesEnded: { code: 12 },
      });
      const last = rowOf("row-m", "m", { begunWith: { code: "next", at: 20 } });
      expect(rights([...lists, third], [made, other, second, last], "m")).toEqual([
        "row-a",
        "row-b",
        "row-m",
        "row-n",
      ]);
    });
  });

  it("comes from no list that an earlier one was put back in the place of", () => {
    const [one, two, three, four] = ["one", "two", "three", "four"].map((id) => listOf(id));
    if (!one || !two || !three || !four) throw new Error("Not there.");
    const begun = ["one", "two", "three", "four"];
    const counts = (...stood: ReadonlyArray<LibraryList>) =>
      libraryListsThatCount(stood, begun).map(({ id }) => id);
    expect(counts(one, two, three)).toEqual(["one", "two", "three"]);
    // The second was put back after the third, and the fourth was begun after that.
    expect(counts(one, three, two)).toEqual(["one", "two"]);
    expect(counts(one, three, two, four)).toEqual(["one", "two", "four"]);
    expect(counts(three, two, four, one)).toEqual(["one"]);
  });

  it("is worked out at once, whatever an account put there", () => {
    const names = Array.from({ length: 290 }, (_, at) => String(at));
    const lists = ["one", "two", "three", "four"].map((id) =>
      listOf(id, ...names.map((name): In => [`${id}-${name}`, `m${name}`])),
    );
    const entries = lists.flatMap(({ computers }) => [...computers.keys()]);
    const codes = Array.from({ length: 20 }, (_, at) => `code-${String(at)}`);
    const all = Object.fromEntries(codes.map((code) => [code, 1]));
    const rows = Array.from({ length: 1_000 }, (_, at) => {
      const gives = entries.filter((_entry, each) => (each * 7 + at) % 130 === 0);
      return rowOf(`row-${String(at)}`, entries[at] ?? "", {
        gives: Object.fromEntries(gives.map((entry) => [entry, 1])),
        codesMade: all,
        codesGiven: all,
        ...(at < 980 ? {} : { begunWith: { code: `code-${String(at - 980)}`, at } }),
      });
    });
    const began = performance.now();
    expect(rights(lists, rows, entries[999] ?? "")).toHaveLength(1_000);
    // It takes a few hundredths of a second. Asked for each computer and code by itself, half a minute.
    expect(performance.now() - began).toBeLessThan(3_000);
  });
});
