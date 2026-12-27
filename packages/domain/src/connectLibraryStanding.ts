// Which files of an artifact library count, for one computer. It goes by its
// own copy of the signed list and by whom it knows, and never by what Octant
// Connect says. Every file handed in here is genuine already: its signature
// holds with its row's writing key, and that key's statement with the host
// identity key of the acceptance it names. What counts is decided from the
// whole set, the same for any order the files came in.
// docs/design/connect-artifact-library.md, "Which files count", owns the rules.

import type {
  ConnectLibraryCodeGone,
  ConnectLibraryKeyFile,
  ConnectLibraryListPoint,
  ConnectLibraryNote,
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
      computers.set(digest, { entry: digest, member, publicKey });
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

/** How far a row counts, with its newest key file up to there. */
export interface LibraryExtent extends LibraryPoint {
  readonly keys: LibraryPoint;
}

interface LibrarySeen extends LibraryPoint {
  readonly row: string;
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
        readonly note: ConnectLibraryNote;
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
}

/**
 * A row, from its files that are genuine by themselves. The first key file
 * that is there says whose it is, and one that says otherwise is not right.
 * Nothing when no key file is there, or its computer is on none of the lists.
 */
export function libraryRowOf(given: {
  readonly row: string;
  readonly lists: ReadonlyArray<LibraryList>;
  readonly files: ReadonlyMap<number, LibraryFile>;
  readonly shut?: LibraryRow["shut"];
}): LibraryRow | undefined {
  const { lists, row } = given;
  const files = new Map([...given.files].sort(([one], [other]) => one - other));
  const shut = new Map(given.shut);
  let statement: ConnectLibraryKeyFile["statement"] | undefined;
  for (const [number, { holds }] of files) {
    if (holds.kind !== "keys") continue;
    statement ??= holds.keys.statement;
    if (holds.keys.statement.signature === statement.signature) continue;
    files.delete(number);
    shut.set(number, "broken");
  }
  if (statement === undefined) return undefined;
  const { entry, number } = statement;
  const member = lists.flatMap(({ computers }) => computers.get(entry)?.member ?? [])[0];
  return member === undefined ? undefined : { row, entry, statement: number, member, files, shut };
}

/** What one computer has to go by. */
export interface LibraryHeld extends LibraryView {
  /** Its own acceptance on that list. */
  readonly own: string;
}

/** What a library can be read from, also by one that is not on the list yet. */
export interface LibraryView {
  readonly list: LibraryList;
  readonly own?: string;
  /** Whom it matched eight digits with, and everyone it came to know since. */
  readonly knows: ReadonlySet<string>;
  readonly rows: ReadonlyArray<LibraryRow>;
  /** How far it had come in each row before it was handed these. */
  readonly read: ReadonlyMap<string, LibraryExtent>;
  /**
   * Computers that somebody took off another list of the same person, by host
   * identity key. Where one is still in here, it counts only as far as others
   * had read it, and one of them cannot vouch for another. Given only when
   * nobody is left who could still say more, so a row that waits for its end
   * goes as far as others had read it too.
   */
  readonly suspects?: ReadonlySet<string>;
}

export type LibraryReach =
  /** Its computer is in, so all of it counts. */
  | { readonly kind: "whole" }
  | { readonly kind: "end" | "reading"; readonly to: LibraryExtent }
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
  /** Not there, and no note says that they were deleted. */
  readonly missing: ReadonlyArray<LibraryGap>;
  /** Two files stand for one place, so its writing key was copied. Nothing more is taken from it. */
  readonly copied: boolean;
  /** It names more of the list than is held here. */
  readonly ahead: boolean;
}

export interface LibraryCode {
  readonly signs: string;
  readonly receives: string;
  readonly made: { readonly row: string; readonly number: number };
}

export interface LibraryStanding {
  readonly knows: ReadonlySet<string>;
  /** Of every row whose computer is known. */
  readonly rows: ReadonlyMap<string, LibraryRowStanding>;
  /** The recovery codes that stand. */
  readonly codes: ReadonlyArray<LibraryCode>;
  readonly codesGone: ReadonlyMap<string, ConnectLibraryCodeGone>;
}

const NONE: LibraryPoint = { number: 0, digest: LIBRARY_FIRST };
const NOTHING: LibraryExtent = { ...NONE, keys: NONE };

/** Up to the last of these files, which begin with the first of their row. */
export function libraryExtentOf(counts: ReadonlyArray<LibraryFile>): LibraryExtent {
  const last = counts.at(-1);
  if (last === undefined) return NOTHING;
  const { digest, number } = counts.findLast(({ holds }) => holds.kind === "keys") ?? NONE;
  return { number: last.number, digest: last.digest, keys: { number, digest } };
}

export function libraryStanding(held: LibraryView): LibraryStanding {
  const byEntry = new Map<string, LibraryRow[]>();
  for (const row of held.rows) byEntry.set(row.entry, [...(byEntry.get(row.entry) ?? []), row]);
  for (const rows of byEntry.values()) rows.sort(byStatement);
  let knows: ReadonlySet<string> = new Set([
    ...held.knows,
    ...(held.own === undefined ? [] : [held.own]),
  ]);
  let rows: ReadonlyMap<string, LibraryRowStanding> = new Map();
  let { read } = held;
  // Whom it knows only grows. What is told about files that are not there grows
  // with it, and settles within as many rounds as there are rows.
  for (let left = 2 * held.rows.length + 2; left > 0; left -= 1) {
    const now = readRows({ held, byEntry, knows, read, told: whatRowsTell(rows) });
    const more = new Set(knows);
    for (const { counts } of now.values()) {
      for (const { holds } of counts) {
        if (holds.kind === "keys") for (const entry of holds.keys.knows) more.add(entry);
      }
    }
    const further = held.suspects === undefined ? read : readByOthers(held, read, now);
    const settled = more.size === knows.size && further === read && sameRows(rows, now);
    if (further !== read) left = 2 * held.rows.length + 2;
    knows = more;
    rows = now;
    read = further;
    if (settled) break;
  }
  return { knows, rows, ...codesOf(held, rows) };
}

/**
 * With nobody left on the list, whoever is not a suspect says how far the others
 * were read, as far as its own row counts. It only grows, so the order in which
 * two that left speak for each other makes no difference.
 */
function readByOthers(
  { rows, suspects }: LibraryView,
  read: LibraryView["read"],
  now: ReadonlyMap<string, LibraryRowStanding>,
): LibraryView["read"] {
  const further = new Map(read);
  let grew = false;
  const take = (row: string, to: LibraryExtent) => {
    const had = further.get(row) ?? NOTHING;
    const more = to.number - had.number || to.keys.number - had.keys.number;
    if (more <= 0) return;
    further.set(row, to);
    grew = true;
  };
  for (const { member, row } of rows) {
    if (suspects?.has(member) === true) continue;
    for (const { holds } of now.get(row)?.counts ?? []) {
      if (holds.kind === "keys")
        for (const stopped of holds.keys.stopped) take(stopped.row, stopped);
      else for (const seen of holds.seen) take(seen.row, { ...seen, keys: NONE });
    }
  }
  return grew ? further : read;
}

/** Of a computer that began a row more than once by one acceptance, the last statement counts. */
const byStatement = (one: LibraryRow, other: LibraryRow): number =>
  one.statement - other.statement || (one.row < other.row ? -1 : 1);

function sameRows(
  one: ReadonlyMap<string, LibraryRowStanding>,
  other: ReadonlyMap<string, LibraryRowStanding>,
): boolean {
  const shape = (rows: ReadonlyMap<string, LibraryRowStanding>) =>
    JSON.stringify(
      [...rows].map(([row, { copied, counts, reach }]) => [row, reach, copied, counts.length]),
    );
  return shape(one) === shape(other);
}

/**
 * What files that count say about other files: the digests that fix them, and
 * which were deleted. All that is said of one place is kept, so a false word
 * from a stolen computer takes nothing away from a true one.
 */
interface LibraryTold {
  readonly digests: ReadonlyMap<string, ReadonlyMap<number, ReadonlySet<string>>>;
  readonly deleted: ReadonlyMap<
    string,
    ReadonlyMap<number, ReadonlyArray<{ readonly digest: string; readonly previous: string }>>
  >;
}

function whatRowsTell(rows: ReadonlyMap<string, LibraryRowStanding>): LibraryTold {
  const digests = new Map<string, Map<number, Set<string>>>();
  const deleted = new Map<string, Map<number, Array<{ digest: string; previous: string }>>>();
  const tell = ({ digest, number, row }: LibrarySeen) => {
    const numbers = digests.get(row) ?? new Map<number, Set<string>>();
    digests.set(row, numbers.set(number, (numbers.get(number) ?? new Set()).add(digest)));
  };
  for (const { counts } of rows.values()) {
    for (const { holds } of counts) {
      if (holds.kind === "keys") {
        for (const stopped of holds.keys.stopped) {
          tell(stopped);
          tell({ row: stopped.row, ...stopped.keys });
        }
        continue;
      }
      holds.seen.forEach(tell);
      if (holds.kind !== "note") continue;
      for (const { digest, number, previous, row } of holds.note.files) {
        const numbers = deleted.get(row) ?? new Map();
        numbers.set(number, [...(numbers.get(number) ?? []), { digest, previous }]);
        deleted.set(row, numbers);
      }
    }
  }
  return { digests, deleted };
}

interface Reading {
  readonly held: LibraryView;
  readonly byEntry: ReadonlyMap<string, ReadonlyArray<LibraryRow>>;
  readonly knows: ReadonlySet<string>;
  readonly told: LibraryTold;
  /** How far each row was read, as far as this computer can tell by itself. */
  readonly read: LibraryView["read"];
}

function readRows(input: Reading): ReadonlyMap<string, LibraryRowStanding> {
  const { byEntry, held, knows } = input;
  const standing = new Map<string, LibraryRowStanding>();
  const place = (row: LibraryRow, reach: LibraryReach) =>
    standing.set(row.row, countRow({ row, reach, list: held.list, told: input.told }));
  const isSuspect = (member: string) => held.suspects?.has(member) === true;
  const onList = [...held.list.computers.values()].filter(({ entry }) => knows.has(entry));
  // Whose word counts for how far others had read: the computers that are in.
  for (const { entry, member, off } of onList) {
    const last = byEntry.get(entry)?.at(-1);
    if (off !== undefined || isSuspect(member)) continue;
    if (last !== undefined) place(last, { kind: "whole" });
  }
  const readings = [...standing.values()].flatMap(({ counts }) => counts);
  const furthest = (row: string): LibraryExtent => {
    let to = input.read.get(row) ?? NOTHING;
    for (const { holds } of readings) {
      if (holds.kind !== "keys") continue;
      for (const { digest, keys, kind, number, row: stopped } of holds.keys.stopped) {
        if (stopped === row && kind === "reading" && number > to.number) {
          to = { number, digest, keys };
        }
      }
    }
    return to;
  };
  // One begun again by the same acceptance.
  for (const { entry, member, off } of onList) {
    if (off !== undefined || isSuspect(member)) continue;
    for (const row of (byEntry.get(entry) ?? []).slice(0, -1)) {
      place(row, { kind: "reading", to: furthest(row.row) });
    }
  }
  for (const { entry, off } of onList) {
    if (off?.by !== entry) continue;
    for (const row of byEntry.get(entry) ?? []) {
      place(row, reachOfOneThatLeft(row, off.after, furthest));
    }
  }
  for (const { entry, member, off } of onList) {
    if (off !== undefined || !isSuspect(member)) continue;
    for (const row of byEntry.get(entry) ?? []) {
      place(row, { kind: "reading", to: furthest(row.row) });
    }
  }
  // Whoever took one off was in then, so the ones that went last are read first.
  const gone = onList
    .filter(({ entry, off }) => off !== undefined && off.by !== entry)
    .sort((one, other) => (other.off?.after ?? 0) - (one.off?.after ?? 0));
  for (const acceptance of gone) {
    for (const row of byEntry.get(acceptance.entry) ?? []) {
      place(row, reachOfOneTakenOff({ row, acceptance, input, standing, furthest }));
    }
  }
  // Rows begun on an earlier list count as far as somebody who brings them along says.
  const stopsIn = (rows: ReadonlyArray<LibraryRow>) =>
    rows.flatMap(({ row }) =>
      (standing.get(row)?.counts ?? []).flatMap(({ holds }) =>
        holds.kind === "keys" ? holds.keys.stopped : [],
      ),
    );
  const brought = stopsIn(held.rows);
  const broughtForSure = stopsIn(held.rows.filter(({ member }) => !isSuspect(member)));
  for (const row of held.rows) {
    if (held.list.computers.has(row.entry) || !knows.has(row.entry)) continue;
    const said = (isSuspect(row.member) ? broughtForSure : brought).filter(
      (stopped) => stopped.row === row.row,
    );
    const ends = said.filter(({ kind }) => kind === "end");
    const end = ends.reduce<LibraryExtent | undefined>(
      (least, { digest, keys, number }) =>
        least === undefined || number < least.number ? { number, digest, keys } : least,
      undefined,
    );
    if (end !== undefined) place(row, { kind: "end", to: end });
    else if (said.length > 0) place(row, { kind: "reading", to: furthest(row.row) });
  }
  return standing;
}

/** It writes nothing after it said that it goes, so the first time it did is it. */
function reachOfOneThatLeft(
  { files, row }: LibraryRow,
  after: number,
  furthest: (row: string) => LibraryExtent,
): LibraryReach {
  const [left] = [...files.values()]
    .filter(
      ({ holds, list }) => holds.kind === "keys" && holds.keys.leaving && list.entries <= after,
    )
    .sort((one, other) => one.number - other.number);
  return left === undefined
    ? { kind: "reading", to: furthest(row) }
    : { kind: "end", to: libraryExtentOf([left]) };
}

/** How far a row counts whose computer another took off the list. */
function reachOfOneTakenOff(given: {
  readonly row: LibraryRow;
  readonly acceptance: LibraryAcceptance;
  readonly input: Reading;
  /** Of every computer that was still in when this one went. */
  readonly standing: ReadonlyMap<string, LibraryRowStanding>;
  readonly furthest: (row: string) => LibraryExtent;
}): LibraryReach {
  const { acceptance, furthest, input, row, standing } = given;
  const { byEntry, held, knows } = input;
  const reading: LibraryReach = { kind: "reading", to: furthest(row.row) };
  const waits: LibraryReach = { kind: "waits", to: input.read.get(row.row) ?? NOTHING };
  const { off } = acceptance;
  if (off === undefined) return reading;
  if (!knows.has(off.by)) return reading;
  const remover = byEntry.get(off.by) ?? [];
  if (remover.length === 0) {
    // It may never have had a row. Where somebody who is in found an end after
    // the removal, its row is what is held back.
    const hasEnd = [...standing.values()].some(
      ({ counts, reach: { kind } }) =>
        kind === "whole" &&
        counts.some(
          ({ holds, list }) =>
            holds.kind === "keys" &&
            list.entries > off.after &&
            holds.keys.stopped.some((each) => each.row === row.row && each.kind === "end"),
        ),
    );
    return hasEnd ? waits : reading;
  }
  const rows = remover.flatMap((each) => {
    const read = standing.get(each.row);
    return read === undefined ? [] : [read];
  });
  if (rows.some(({ reach }) => reach.kind === "waits")) return waits;
  const keyFiles = rows.flatMap(({ counts }) =>
    counts.flatMap(({ holds, list }) =>
      holds.kind === "keys" ? [{ list, keys: holds.keys }] : [],
    ),
  );
  const endIn = (keys: ConnectLibraryKeyFile): LibraryReach | undefined => {
    const end = keys.stopped.find((each) => each.row === row.row && each.kind === "end");
    if (end === undefined) return undefined;
    return { kind: "end", to: { number: end.number, digest: end.digest, keys: end.keys } };
  };
  // What it said right after counts before what it wrote ahead of doing it.
  const said = keyFiles.find(({ keys }) => keys.tookOff.some(({ entry }) => entry === off.entry));
  const ended = said?.keys.tookOff.some(({ ended, entry }) => ended && entry === off.entry);
  if (said !== undefined && ended === true) return endIn(said.keys) ?? reading;
  const before = keyFiles.filter(({ list }) => list.entries <= off.after);
  const end = before.flatMap(({ keys }) => endIn(keys) ?? []).at(-1);
  // One that is in says so as soon as it can. It goes by its own word itself.
  const isIn = held.list.computers.get(off.by)?.off === undefined;
  if (said === undefined && isIn && off.by !== held.own) {
    const begun = before.length > 0 || rows.some(({ missing }) => missing.length > 0);
    return begun ? waits : reading;
  }
  return end ?? reading;
}

/** Which files of a row count, once it is clear how far it does. */
function countRow(given: {
  readonly row: LibraryRow;
  readonly reach: LibraryReach;
  readonly list: LibraryList;
  readonly told: LibraryTold;
}): LibraryRowStanding {
  const { list, reach, row, told } = given;
  const digests = told.digests.get(row.row);
  const deleted = told.deleted.get(row.row);
  const { files, shut } = row;
  const counts: LibraryFile[] = [];
  const missing: LibraryGap[] = [];
  let copied = false;
  // A number may be as large as whoever wrote it liked, so only places that
  // something is known about are walked, and what lies between is one gap.
  const places = [
    ...new Set([
      ...files.keys(),
      ...(shut?.keys() ?? []),
      ...(deleted?.keys() ?? []),
      ...(digests?.keys() ?? []),
      ...(reach.kind === "whole" ? [] : [reach.to.number, reach.to.keys.number]),
    ]),
  ]
    .filter((number) => number > 0 && (reach.kind === "whole" || number <= reach.to.number))
    .sort((one, other) => one - other);
  const top = places.at(-1) ?? 0;
  if (reach.kind === "whole") {
    for (const file of places.flatMap((number) => files.get(number) ?? [])) {
      const before = counts.at(-1);
      const from = before === undefined ? 0 : before.number;
      // Back over what is not there, as far as notes tell the digests.
      let expected: string | undefined = file.previous;
      let number = file.number - 1;
      while (number > from && expected !== undefined) {
        const gone = deleted?.get(number)?.find(({ digest }) => digest === expected);
        expected = gone?.previous;
        if (gone !== undefined) number -= 1;
      }
      copied =
        (expected !== undefined && expected !== (before?.digest ?? LIBRARY_FIRST)) ||
        (file.list.id === list.id && libraryListPoint(list, file.list) === "other");
      if (copied) break;
      if (number > from) missing.push({ from: from + 1, to: number });
      counts.push(file);
    }
    const last = Math.max(counts.at(-1)?.number ?? 0, ...(shut?.keys() ?? []));
    if (!copied && top > last && deleted?.has(top) !== true) {
      missing.push({ from: last + 1, to: top });
    }
  } else {
    // A point fixes every file before it, as long as each is there to name the
    // one before. Key files name each other too, past those that do not open.
    let fixed: LibraryPoint | undefined = reach.to;
    let fixedKeys: LibraryPoint = reach.to.keys;
    let above = top + 1;
    for (const number of places.toReversed()) {
      if (above - number > 1) missing.push({ from: number + 1, to: above - 1 });
      above = number;
      const chained: string | undefined = fixed?.number === number ? fixed.digest : undefined;
      const stands = (digest: string): boolean =>
        chained === undefined
          ? digests?.get(number)?.has(digest) === true ||
            (fixedKeys.number === number && fixedKeys.digest === digest)
          : digest === chained;
      const file = files.get(number);
      const gone: { readonly digest: string; readonly previous: string } | undefined = deleted
        ?.get(number)
        ?.find(({ digest }) => chained === undefined || digest === chained);
      if (file !== undefined && (stands(file.digest) || gone?.digest === file.digest)) {
        counts.push(file);
        fixed = { number: number - 1, digest: file.previous };
        if (file.holds.kind === "keys") fixedKeys = file.holds.keys.previousKeys;
      } else {
        fixed = gone === undefined ? undefined : { number: number - 1, digest: gone.previous };
        if (gone === undefined && shut?.has(number) !== true) {
          missing.push({ from: number, to: number });
        }
      }
    }
    if (above > 1) missing.push({ from: 1, to: above - 1 });
    counts.reverse();
    missing.reverse();
  }
  return { reach, counts, missing: joined(missing, shut), copied, ahead: isAhead(counts, list) };
}

/** One gap for places that follow each other, without the files that are there and did not open. */
function joined(
  gaps: ReadonlyArray<LibraryGap>,
  shut: LibraryRow["shut"],
): ReadonlyArray<LibraryGap> {
  const within = [...(shut?.keys() ?? [])].sort((one, other) => one - other);
  const result: LibraryGap[] = [];
  for (const gap of gaps) {
    let { from } = gap;
    for (const number of within) {
      if (number < from || number > gap.to) continue;
      if (number > from) result.push({ from, to: number - 1 });
      from = number + 1;
    }
    if (from > gap.to) continue;
    const last = result.at(-1);
    if (last?.to === from - 1) result[result.length - 1] = { from: last.from, to: gap.to };
    else result.push({ from, to: gap.to });
  }
  return result;
}

const isAhead = (counts: ReadonlyArray<LibraryFile>, list: LibraryList): boolean =>
  counts.some((file) => file.list.id === list.id && libraryListPoint(list, file.list) === "ahead");

// Recovery codes.

function codesOf(
  held: LibraryView,
  rows: ReadonlyMap<string, LibraryRowStanding>,
): Pick<LibraryStanding, "codes" | "codesGone"> {
  const made = new Map<string, LibraryCode>();
  const gone = new Map<string, ConnectLibraryCodeGone>();
  for (const [row, { counts }] of rows) {
    for (const { holds, number } of counts) {
      if (holds.kind !== "keys") continue;
      for (const { signs, why } of holds.keys.codesGone) gone.set(signs, gone.get(signs) ?? why);
      for (const code of holds.keys.codes) {
        const here = code.made.row === row && code.made.number === number;
        // Anyone can write a code's public halves. Only the code signs.
        if (here && holds.code === code.signs) {
          made.set(code.signs, {
            signs: code.signs,
            receives: code.receives,
            made: { row, number },
          });
        }
      }
    }
  }
  // The code signs, whoever's row it is in, so this holds for rows nobody here knows.
  for (const { files, row } of held.rows) {
    for (const { holds, number } of files.values()) {
      const code = holds.kind === "keys" ? made.get(holds.code ?? "") : undefined;
      if (code === undefined || (code.made.row === row && code.made.number === number)) continue;
      gone.set(code.signs, gone.get(code.signs) ?? "used");
    }
  }
  // Whoever has a computer that another took off may have every code that it ever
  // had at hand, also from a list before this one or from when it was in before.
  for (const { entry, member, off } of held.list.computers.values()) {
    if (off === undefined || off.by === entry) continue;
    for (const { entry: by, files, member: of } of held.rows) {
      if (of !== member || held.list.digests.indexOf(by) > off.after) continue;
      for (const { holds } of files.values()) {
        const signs = holds.kind === "keys" ? holds.code : undefined;
        if (signs !== undefined) gone.set(signs, gone.get(signs) ?? "taken-off");
      }
    }
  }
  // One from an earlier list whose computer never came to this one: that computer
  // may be why the list was started over.
  const cameAlong = new Set([...held.list.computers.values()].map(({ member }) => member));
  for (const { member, row } of held.rows) {
    if (cameAlong.has(member)) continue;
    for (const { made: at, signs } of made.values()) {
      if (at.row === row) gone.set(signs, gone.get(signs) ?? "taken-off");
    }
  }
  return {
    codes: [...made.values()].filter(({ signs }) => !gone.has(signs)).sort(bySigns),
    codesGone: gone,
  };
}

const bySigns = (one: LibraryCode, other: LibraryCode): number =>
  one.signs < other.signs ? -1 : 1;

/** How far this computer has come in each row, to go by next time. */
export function libraryProgress(
  read: ReadonlyMap<string, LibraryExtent>,
  standing: LibraryStanding,
): ReadonlyMap<string, LibraryExtent> {
  const next = new Map(read);
  for (const [row, { counts, reach }] of standing.rows) {
    if (reach.kind === "waits") continue;
    // An end that lies before what was read stands, so nobody is told of more.
    next.set(row, reach.kind === "whole" ? libraryExtentOf(counts) : reach.to);
  }
  return next;
}
