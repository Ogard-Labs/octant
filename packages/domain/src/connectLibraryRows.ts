// What an artifact library is read from: the signed lists, and each computer's
// row of files, as genuine as each of them shows by itself. Which of them
// count is decided from there.
// docs/design/connect-artifact-library.md owns the rules.

import type {
  ConnectLibraryKeyFile,
  ConnectLibraryListPoint,
} from "@octant/contracts/connect-library";
import { LIBRARY_FIRST } from "./connectLibraryForms";
import type { ConnectCircle } from "./octantConnectCircle";

// The signed list, as the library reads it.

/** One time a computer was let in. A computer that comes back has another. */
export interface LibraryAcceptance {
  /** The digest of the list entry that let it in: what everything here calls it by. */
  readonly entry: string;
  /** Its host identity key, by fingerprint and whole. */
  readonly member: string;
  readonly publicKey: string;
  /** The acceptance of the computer that let it in. The first on a list has none. */
  readonly by?: string;
  readonly off?: {
    /** How many entries the list had before it. */
    readonly after: number;
    readonly entry: string;
    /** The acceptance of the computer that did it, which may be its own. */
    readonly by: string;
  };
}

export interface LibraryList {
  readonly id: string;
  readonly digests: ReadonlyArray<string>;
  /** Every computer that was ever let in, by entry. Phones have no part in a library. */
  readonly computers: ReadonlyMap<string, LibraryAcceptance>;
}

/** Reads a list that was checked already. */
export function libraryListOf(
  circle: Pick<ConnectCircle, "id" | "entries" | "digests">,
  fingerprintOf: (publicKey: string) => string,
): LibraryList {
  const computers = new Map<string, LibraryAcceptance>();
  /** Who is in at this point, by key. */
  const current = new Map<string, string>();
  for (const [index, entry] of circle.entries.entries()) {
    const digest = circle.digests[index] ?? LIBRARY_FIRST;
    if (entry.kind === "remove") {
      const acceptance = computers.get(current.get(entry.member) ?? "");
      const by = current.get(entry.by);
      current.delete(entry.member);
      if (acceptance === undefined || by === undefined) continue;
      computers.set(acceptance.entry, { ...acceptance, off: { after: index, entry: digest, by } });
    } else if (entry.member.role === "computer") {
      const { publicKey } = entry.member;
      const member = fingerprintOf(publicKey);
      const by = entry.kind === "accept" ? current.get(entry.by) : undefined;
      const acceptance = { entry: digest, member, publicKey };
      computers.set(digest, by === undefined ? acceptance : { ...acceptance, by });
      current.set(member, digest);
    }
  }
  return { id: circle.id, digests: circle.digests, computers };
}

/** `ahead` names more of the list than is held here; `other` parts from it. */
export function libraryListPoint(
  list: LibraryList,
  point: ConnectLibraryListPoint,
): "held" | "ahead" | "other" {
  if (point.id !== list.id) return "other";
  if (point.entries > list.digests.length) return "ahead";
  return list.digests[point.entries - 1] === point.last ? "held" : "other";
}

// The rows.

export interface LibraryPoint {
  readonly number: number;
  readonly digest: string;
}

/** The last of some files that lead back to one another, with their row's newest key file up to there. */
export interface LibraryStretch extends LibraryPoint {
  readonly keys: LibraryPoint;
}

/** How far a row counts. */
export interface LibraryExtent extends LibraryStretch {
  /**
   * Where a file before that is missing, nothing leads back past it. So this
   * names the last file before each such place too, highest first.
   */
  readonly below?: ReadonlyArray<LibraryStretch>;
}

export interface LibrarySeen extends LibraryPoint {
  readonly row: string;
}

/** A file that was deleted for good, as a note gives it. */
export interface LibraryGone extends LibrarySeen {
  /** The one before it. Its digest is made of this too, so nobody can say another. */
  readonly previous: string;
}

export interface LibraryFile extends LibraryPoint {
  readonly previous: string;
  readonly list: ConnectLibraryListPoint;
  readonly holds:
    | {
        readonly kind: "keys";
        readonly keys: ConnectLibraryKeyFile;
        /** The recovery code that signed it too, by its signing half. */
        readonly code?: string | undefined;
      }
    | { readonly kind: "change"; readonly seen: ReadonlyArray<LibrarySeen> }
    | {
        readonly kind: "note";
        readonly seen: ReadonlyArray<LibrarySeen>;
        readonly gone: ReadonlyArray<LibraryGone>;
      };
}

export interface LibraryRow {
  readonly row: string;
  /** The acceptance its statement names, and the statement's number. */
  readonly entry: string;
  readonly statement: number;
  /** The computer itself, which stays the same over every acceptance and list. */
  readonly member: string;
  readonly files: ReadonlyMap<number, LibraryFile>;
  /** Files that are there and did not open: for want of a key, or because they are not right. */
  readonly shut?: ReadonlyMap<number, "no-key" | "broken">;
  /** The lock keys that its locked files say they take, which stands in the open. */
  readonly locks?: ReadonlySet<string>;
}

/**
 * A row, from its files that are genuine by themselves. The first key file
 * that is there says whose it is, and one that says otherwise is not right.
 * Neither is one that names a later key file as the one before it.
 * Nothing when no key file is there, or its computer is on none of the lists.
 */
export function libraryRowOf(given: {
  readonly row: string;
  readonly lists: ReadonlyArray<LibraryList>;
  readonly files: ReadonlyMap<number, LibraryFile>;
  readonly shut?: LibraryRow["shut"];
  readonly locks?: LibraryRow["locks"];
}): LibraryRow | undefined {
  const { lists, locks = new Set(), row } = given;
  const files = new Map([...given.files].sort(([one], [other]) => one - other));
  const shut = new Map(given.shut);
  let statement: ConnectLibraryKeyFile["statement"] | undefined;
  for (const [number, { holds }] of files) {
    if (holds.kind !== "keys") continue;
    const { previousKeys, statement: its } = holds.keys;
    statement ??= its;
    if (its.signature === statement.signature && previousKeys.number < number) continue;
    files.delete(number);
    shut.set(number, "broken");
  }
  if (statement === undefined) return undefined;
  const { entry, number } = statement;
  const member = lists.flatMap(({ computers }) => computers.get(entry)?.member ?? [])[0];
  if (member === undefined) return undefined;
  return { row, entry, statement: number, member, files, shut, locks };
}

// How far a row counts.

export type LibraryReach =
  /** Its computer is in, so all of it counts. */
  | { readonly kind: "whole" }
  /**
   * To where another ended it, or where it said itself that it goes, or as far
   * as somebody had read it.
   */
  | { readonly kind: "end" | "left" | "reading"; readonly to: LibraryExtent }
  /** An end was set or may have been, and is not here. It stays where this computer had come to. */
  | { readonly kind: "waits"; readonly to: LibraryExtent };

export interface LibraryGap {
  readonly from: number;
  readonly to: number;
}

export interface LibraryRowStanding {
  readonly reach: LibraryReach;
  /** What counts, first to last. */
  readonly counts: ReadonlyArray<LibraryFile>;
  /** Those of them that nothing after them leads back to, by number. */
  readonly breaks: ReadonlySet<number>;
  /** Those that only a note about a deleted file leads back to, which may turn out not to count. */
  readonly beforeDeleted: ReadonlySet<number>;
  /** Not there, and no note says that they were deleted. */
  readonly missing: ReadonlyArray<LibraryGap>;
  /**
   * Two files stand for one place, so its writing key was copied. Nothing more is
   * taken from it than this computer had come to.
   */
  readonly copied: boolean;
  /** The most entries that it names of a list, when that is more than are held here. */
  readonly ahead: number;
}

const NONE: LibraryPoint = { number: 0, digest: LIBRARY_FIRST };
/** A row that nothing counts of. */
export const LIBRARY_NOTHING: LibraryExtent = { ...NONE, keys: NONE };

/** Up to the last of these files, which begin with the first of their row. */
export function libraryExtentOf(
  counts: ReadonlyArray<LibraryFile>,
  breaks: ReadonlySet<number> = new Set(),
): LibraryExtent {
  const last = counts.at(-1);
  const stretches: LibraryStretch[] = [];
  let keys = NONE;
  for (const file of counts) {
    const { digest, holds, number } = file;
    if (holds.kind === "keys") keys = { number, digest };
    if (file === last || breaks.has(number)) stretches.push({ number, digest, keys });
  }
  const [to = LIBRARY_NOTHING, ...below] = stretches.reverse();
  return below.length === 0 ? to : { ...to, below };
}

/** Every file that an extent names, highest first. */
export const libraryStretchesOf = (extent: LibraryExtent): ReadonlyArray<LibraryStretch> => {
  const { below = [], ...to } = extent;
  return [to, ...below];
};

/** The same without what it names from that place on. */
export function libraryExtentBefore(extent: LibraryExtent, number: number): LibraryExtent {
  const [to = LIBRARY_NOTHING, ...below] = libraryStretchesOf(extent).filter(
    (each) => each.number < number,
  );
  return below.length === 0 ? to : { ...to, below };
}

/**
 * How far these files of a row go, and every file that somebody had come to
 * before and that is not one of them. Of two for one place it is the one from before.
 */
export function libraryExtentWith(
  come: LibraryExtent,
  counts: ReadonlyArray<LibraryFile>,
  before: LibraryExtent,
): LibraryExtent {
  const digests = new Map(counts.map(({ digest, number }) => [number, digest]));
  const isGone = ({ digest, number }: LibraryPoint) => number > 0 && digests.get(number) !== digest;
  const others = libraryStretchesOf(before).flatMap((each) => {
    if (isGone(each)) return [each];
    // A key file is one of its files too, and may be gone by itself.
    return isGone(each.keys) ? [{ ...each.keys, keys: each.keys }] : [];
  });
  const points = come.number === 0 ? others : [...libraryStretchesOf(come), ...others];
  const stretches = new Map(points.map((each) => [each.number, each]));
  const [to = LIBRARY_NOTHING, ...below] = [...stretches.values()].sort(
    (one, other) => other.number - one.number,
  );
  return below.length === 0 ? to : { ...to, below };
}

/** How many files an end or a reading names of one row, beside the one that it goes to. */
const MOST_BELOW = 8;

/**
 * Where a row ends that is said to end there. With very many breaks it ends
 * before the last of them. Whoever has its computer can make as many as they
 * like, and what was there before they had it comes first.
 */
export function libraryEndAt(stretches: ReadonlyArray<LibraryStretch>): LibraryExtent {
  const [to = LIBRARY_NOTHING, ...below] = [...stretches]
    .sort((one, other) => other.number - one.number)
    .slice(-(MOST_BELOW + 1));
  return below.length === 0 ? to : { ...to, below };
}

/** What a computer says that it read of a row: how far, and the first of the breaks before that. */
export function libraryReadingOf(extent: LibraryExtent): ReadonlyArray<LibraryStretch> {
  const [to, ...below] = libraryStretchesOf(extent);
  return to === undefined ? [] : [to, ...below.slice(-MOST_BELOW)];
}
