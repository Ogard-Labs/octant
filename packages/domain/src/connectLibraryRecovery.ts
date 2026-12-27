// What a recovery code opens when no computer that can is left. The new
// computer starts from the one key file that the code itself signed when it was
// made, reads the library as somebody who knows that computer would, and
// follows it over every list that the person started since. Nothing the service
// says is taken for true on the way;
// docs/design/connect-artifact-library.md, "The recovery code", owns the rules.

import {
  libraryExtentOf,
  libraryExtentWith,
  libraryListPoint,
  type LibraryAcceptance,
  type LibraryExtent,
  type LibraryList,
  type LibraryReach,
  type LibraryRow,
  type LibraryRowStanding,
} from "./connectLibraryRows";
import { libraryStanding, type LibraryHeld, type LibraryStanding } from "./connectLibraryStanding";

export interface LibraryQuestion {
  /** The computer, by its host identity key. */
  readonly member: string;
  /** Where it was taken off, and by which acceptance there. */
  readonly list: string;
  readonly entry: string;
  readonly off: NonNullable<LibraryAcceptance["off"]>;
}

export interface LibraryRecovery {
  /** What the new computer brings along to its own list. */
  readonly standing: LibraryStanding;
  /**
   * Computers that somebody took off a list, where it makes a difference
   * whether the person had them afterwards. One may have been stolen or signed
   * out with all the rest, or a thief may have taken it off, and only the person
   * knows which.
   */
  readonly asks: ReadonlyArray<LibraryQuestion>;
}

interface Given {
  /** The code's signing half. */
  readonly signs: string;
  /** Every list of the account, each checked from its first entry to its last. */
  readonly lists: ReadonlyArray<LibraryList>;
  readonly rows: ReadonlyArray<LibraryRow>;
  /** Computers that the person says they had after somebody took them off. */
  readonly hadAfterwards: ReadonlySet<string>;
}

/** Nothing when no file is there that the code signed as the one it was made in. */
export function libraryByCode(given: Given): LibraryRecovery | undefined {
  const { hadAfterwards, lists, rows, signs } = given;
  const start = madeIn(given);
  if (start === undefined) return undefined;
  // Who was taken off shows only on the way, and changes the way, so it is
  // walked again until nobody new is found.
  let suspects: ReadonlySet<string> = new Set();
  for (;;) {
    const read = follow({ ...given, start, suspects });
    const more = new Set(suspects);
    for (const { list } of read) {
      for (const member of takenOffFor(list, suspects)) {
        if (!hadAfterwards.has(member)) more.add(member);
      }
    }
    if (more.size > suspects.size) {
      suspects = more;
      continue;
    }
    const reached = new Set(read.map(({ list }) => list.id));
    return {
      standing: together({ rows, read, signs }),
      asks: lists.flatMap((list) =>
        !reached.has(list.id) ? [] : asksOf(list, { suspects, lists, rows }),
      ),
    };
  }
}

/**
 * Whom another took off a list for good, by host identity key. Letting one in
 * again on the same list says that the person had it afterwards, unless whoever
 * did that may be stolen too.
 */
function takenOffFor(list: LibraryList, suspects: ReadonlySet<string>): ReadonlySet<string> {
  const off = new Set<string>();
  // In the order they were let in, so the last word on each comes last.
  for (const acceptance of list.computers.values()) {
    const by = list.computers.get(acceptance.by ?? "")?.member;
    if (by === undefined || !suspects.has(by)) off.delete(acceptance.member);
    if (acceptance.off !== undefined && acceptance.off.by !== acceptance.entry) {
      off.add(acceptance.member);
    }
  }
  return off;
}

/**
 * Whether a code that stands would bring back what this computer has. It opens
 * only what the computer it was made on knew of, or came to know of since, and
 * that one may have left before it ever knew this one. Then a new code is due.
 */
export function libraryCodeReaches(given: {
  /** With only the files that the service still has, as the code finds no others. */
  readonly held: LibraryHeld;
  readonly lists: ReadonlyArray<LibraryList>;
  readonly signs: string;
}): boolean {
  const { held, lists, signs } = given;
  const isIn = [...held.list.computers.values()].filter(({ off }) => off === undefined);
  const hadAfterwards = new Set(isIn.map(({ member }) => member));
  const found = libraryByCode({ signs, lists, rows: held.rows, hadAfterwards });
  return found?.standing.knows.has(held.own) === true;
}

/** The file that the code itself signed, and all before it, are sure from the start. */
interface Start {
  readonly list: LibraryList;
  readonly entry: string;
  readonly row: string;
  readonly to: LibraryExtent;
}

function madeIn({ lists, rows, signs }: Given): Start | undefined {
  for (const { entry, files, row } of rows) {
    const list = lists.find(({ computers }) => computers.has(entry));
    if (list === undefined) continue;
    for (const file of files.values()) {
      const { holds, list: point, number } = file;
      if (holds.kind !== "keys" || holds.code !== signs) continue;
      const here = holds.keys.codes.some(
        (code) => code.signs === signs && code.made.row === row && code.made.number === number,
      );
      if (here && libraryListPoint(list, point) === "held") {
        return { list, entry, row, to: libraryExtentOf([file]) };
      }
    }
  }
  return undefined;
}

interface Read {
  readonly list: LibraryList;
  readonly standing: LibraryStanding;
}

/** Every list that a computer known on one of them has a row on, and what counts there. */
function follow(
  given: Given & { readonly start: Start; readonly suspects: ReadonlySet<string> },
): ReadonlyArray<Read> {
  const { hadAfterwards, lists, rows, start, suspects } = given;
  const known = new Map<string, Set<string>>([[start.list.id, new Set([start.entry])]]);
  const sureOf = new Map([[start.row, start.to]]);
  for (;;) {
    const read = lists.flatMap((list): ReadonlyArray<Read> => {
      const knows = known.get(list.id);
      if (knows === undefined) return [];
      const seen = asSeenBy(list, { hadAfterwards, suspects });
      const earlier = lists.flatMap((each) =>
        each === list ? [] : [asSeenBy(each, { hadAfterwards, suspects })],
      );
      const view = { list: seen, earlier, knows, rows, read: sureOf, suspects };
      return [{ list, standing: libraryStanding(view) }];
    });
    const sure = new Set(
      read.flatMap(({ list, standing }) =>
        [...standing.knows].flatMap((entry) => list.computers.get(entry)?.member ?? []),
      ),
    );
    let grew = false;
    // Its statement names the entry that let it in there, and only it can sign that.
    for (const { entry, member } of rows) {
      if (!sure.has(member) || suspects.has(member)) continue;
      const on = lists.find(({ computers }) => computers.has(entry));
      if (on === undefined || known.get(on.id)?.has(entry) === true) continue;
      known.set(on.id, new Set([...(known.get(on.id) ?? []), entry]));
      grew = true;
    }
    if (!grew) return read;
  }
}

/** A removal by one that may be stolen is nothing, where the person had the other afterwards. */
function asSeenBy(
  list: LibraryList,
  given: { readonly hadAfterwards: ReadonlySet<string>; readonly suspects: ReadonlySet<string> },
): LibraryList {
  const computers = new Map(
    [...list.computers].map(([entry, acceptance]) => {
      const { off, ...onIt } = acceptance;
      const by = list.computers.get(off?.by ?? "")?.member ?? "";
      const isNothing = given.hadAfterwards.has(onIt.member) && given.suspects.has(by);
      return [entry, isNothing ? onIt : acceptance];
    }),
  );
  return { ...list, computers };
}

/** To its end where one of the lists has one, and otherwise all that counts on any of them. */
function together(given: {
  readonly rows: ReadonlyArray<LibraryRow>;
  readonly read: ReadonlyArray<Read>;
  readonly signs: string;
}): LibraryStanding {
  const { read, rows, signs } = given;
  const chosen = new Map<string, LibraryRowStanding>();
  for (const { row } of rows) {
    const [first, ...more] = read
      .flatMap(({ standing }) => standing.rows.get(row) ?? [])
      .sort((one, other) => (goesBefore(one, other) ? -1 : goesBefore(other, one) ? 1 : 0));
    if (first !== undefined) chosen.set(row, more.reduce(withFilesOf, first));
  }
  return {
    knows: new Set(read.flatMap(({ standing }) => [...standing.knows])),
    rows: chosen,
    codes: [],
    codesGone: new Map([
      ...read.flatMap(({ standing }) => [...standing.codesGone]),
      [signs, "used"] as const,
    ]),
  };
}

const ORDER = { end: 0, whole: 1, left: 1, reading: 2, waits: 2 } satisfies Record<
  LibraryReach["kind"],
  number
>;

function goesBefore(one: LibraryRowStanding, other: LibraryRowStanding): boolean {
  const [a, b] = [one.reach, other.reach];
  if (ORDER[a.kind] !== ORDER[b.kind]) return ORDER[a.kind] < ORDER[b.kind];
  if (a.kind === "whole" || b.kind === "whole") return false;
  return a.kind === "end" ? a.to.number < b.to.number : a.to.number > b.to.number;
}

/** Somebody may have read on one list what nobody on the other says anything of. */
function withFilesOf(one: LibraryRowStanding, other: LibraryRowStanding): LibraryRowStanding {
  if (one.reach.kind === "end") return one;
  const most = one.reach.kind === "left" ? one.reach.to.number : Infinity;
  const has = new Set(one.counts.map(({ number }) => number));
  const theirs = other.counts.filter(({ number }) => number <= most);
  const more = theirs.filter(({ number }) => !has.has(number));
  if (more.length === 0) return one;
  const to = libraryExtentWith(
    libraryExtentOf(one.counts, one.breaks),
    one.counts,
    libraryExtentOf(theirs, other.breaks),
  );
  return {
    ...one,
    reach: { kind: "reading", to },
    counts: [...one.counts, ...more].sort((a, b) => a.number - b.number),
    breaks: new Set((to.below ?? []).map(({ number }) => number)),
  };
}

/** About one that has a row from another time it was in, or that a suspect took off. */
function asksOf(
  list: LibraryList,
  given: {
    readonly suspects: ReadonlySet<string>;
    readonly lists: ReadonlyArray<LibraryList>;
    readonly rows: ReadonlyArray<LibraryRow>;
  },
): ReadonlyArray<LibraryQuestion> {
  const { lists, rows, suspects } = given;
  return [...list.computers.values()].flatMap(({ entry, member, off }) => {
    if (off === undefined || off.by === entry || !suspects.has(member)) return [];
    const elsewhere = rows.some(
      (row) =>
        row.member === member &&
        row.entry !== entry &&
        lists.some(({ computers }) => computers.has(row.entry)),
    );
    const bySuspect = suspects.has(list.computers.get(off.by)?.member ?? "");
    return elsewhere || bySuspect ? [{ member, list: list.id, entry, off }] : [];
  });
}
